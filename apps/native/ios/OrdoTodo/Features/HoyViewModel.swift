import Foundation

/// Configuración compartida: mismo backend NestJS que Android (`/api/v1`).
enum OrdoConfig {
    static let baseURL = URL(string: "https://api.ordotodo.app/api/v1")!
    /// Web app: destino de los enlaces honestos ("esto se gestiona en la
    /// web") según el brief de PRODUCT.md (ODD 053 S4).
    static let webURL = URL(string: "https://ordotodo.app")!
}

/// Estado de Hoy (ODD 052 T2): espejo de `HoyViewModel`/`HoyUiState` de Android.
/// Carga `GET /tasks/today`, agrupa en secciones y alterna completar/reabrir
/// con cola offline (`Outbox`): 4xx descarta, red espera y reintenta.
@Observable
final class HoyViewModel {
    private let client: ApiClient
    private let session: SessionStore
    private let settings: AppSettings

    private(set) var response: TodayResponse?
    private(set) var isLoading = false
    private(set) var errorMessage: String?
    private(set) var isStale = false
    /// Ventana de deshacer del último eliminado (ODD 053 S1).
    private(set) var undoTaskId: String?
    private(set) var undoSnapshot: TodayResponse?

    init(session: SessionStore, baseURL: URL = OrdoConfig.baseURL,
         settings: AppSettings = .shared) {
        self.session = session
        self.settings = settings
        self.client = ApiClient(baseURL: baseURL, session: session)
    }

    var sections: [DaySection] {
        guard let response else { return [] }
        return sectionToday(response)
    }

    var allTasks: [TodayTask] {
        guard let response else { return [] }
        return response.overdue + response.dueToday
            + response.scheduledToday + response.available
    }

    var doneCount: Int { allTasks.filter(\.isDone).count }
    var capacity: DayCapacity {
        calculateDayCapacity(allTasks,
                             availableMinutes: settings.availableMinutes)
    }
    /// Fracción completada: lo que dibuja el anillo (ODD 053 S1).
    var doneProgress: Double { doneFraction(allTasks) }

    /// Vencidas sin hacer: la sección que se pliega y admite "Pasar a hoy".
    var openOverdue: [TodayTask] {
        guard let response else { return [] }
        return response.overdue.filter { !$0.isDone }
    }

    var progressText: String {
        let total = allTasks.count
        guard total > 0 else { return NSLocalizedString("Día despejado",
                                                        comment: "") }
        return L("%d de %d · %@ de foco", doneCount, total,
                 formatMinutes(capacity.estimatedMinutes))
    }

    @MainActor
    func load() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        // La cola manda primero: los cambios offline suben al abrir.
        await drain()
        if session.accessToken == nil { return }
        do {
            let fresh: TodayResponse = try await client.get("/tasks/today")
            response = fresh
            isStale = false
            DayCache.shared.save(today: fresh)
            mergePendingOps()
        } catch {
            if response == nil {
                let cached = DayCache.shared.load()
                if let today = cached.today {
                    response = today
                    isStale = true
                    errorMessage = "Sin conexión: mostrando copia guardada"
                    // Sin red la captura reciente también debe verse con su
                    // chip "Pendiente" (P2 revisión #529).
                    mergePendingOps()
                } else {
                    errorMessage = "No se pudo cargar el día"
                }
            } else {
                errorMessage = "Sin conexión"
                mergePendingOps()
            }
        }
    }

    /// Refleja la cola offline sobre el día: lo capturado sin red aparece con
    /// el chip "Pendiente" y los flips pendientes se aplican localmente.
    @MainActor
    private func mergePendingOps() {
        for op in Outbox.shared.pending {
            switch op {
            case .createTask(let localId, let title, let date, let time,
                             let priority, _, _):
                let task = TodayTask(
                    id: localId, title: title, priority: priority ?? "MEDIUM",
                    doDate: date, scheduledTime: time, pendingSync: true)
                appendLocal(task)
            case .statusFlip(let id, let done, _):
                if allTasks.contains(where: { $0.id == id }) {
                    applyLocal(id: id, done: done)
                }
            case .habitCheck:
                break
            }
        }
    }

    /// Drena la cola; 401 cierra sesión, red deja pendiente y avisa.
    @MainActor
    func drain() async {
        switch await Outbox.shared.drain(client: client) {
        case .unauthorized:
            session.clear()
        case .network:
            if !(Outbox.shared.pending.isEmpty) {
                errorMessage = "Sin conexión: hay cambios pendientes"
            }
        case nil:
            break
        }
    }

    /// Alterna completar/reabrir: optimista + cola (4xx descarta, red espera).
    @MainActor
    func toggle(_ task: TodayTask) {
        let targetDone = !task.isDone
        applyLocal(id: task.id, done: targetDone)
        Outbox.shared.enqueue(.statusFlip(taskId: task.id, done: targetDone,
                                           at: Date().timeIntervalSince1970))
        Task { @MainActor in await self.drain() }
    }

    /// Elimina con deshacer (ODD 053 S1): la ida al servidor espera 5 s para
    /// dar ventana a "Deshacer"; si la red falla, se recarga y se avisa.
    /// Borrar otra tarea durante la ventana confirma la anterior al momento
    /// (corrección P2 revisión #529: antes el primer DELETE se perdía).
    @MainActor
    func remove(_ task: TodayTask) {
        if let pending = undoTaskId, pending != task.id {
            // Ventana previa sustituida: su DELETE sale ya, sin esperar.
            undoTaskId = nil
            undoSnapshot = nil
            let previous = pending
            Task { @MainActor in
                _ = try? await self.client.delete("/tasks/\(previous)")
            }
        }
        undoSnapshot = response
        undoTaskId = task.id
        removeLocal(id: task.id)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(5))
            guard self.undoTaskId == task.id else { return } // deshecho
            self.undoTaskId = nil
            self.undoSnapshot = nil
            await self.commitDelete(task.id)
        }
    }

    @MainActor
    private func commitDelete(_ id: String) async {
        do {
            try await self.client.delete("/tasks/\(id)")
        } catch {
            await self.load()
            self.errorMessage = "Sin conexión: no se eliminó"
        }
    }

    /// Restaura la tarea eliminada dentro de la ventana de deshacer.
    @MainActor
    func undoRemove() {
        guard let snapshot = undoSnapshot, undoTaskId != nil else { return }
        undoTaskId = nil
        undoSnapshot = nil
        response = snapshot
    }

    /// Posponer a mañana (ODD 053 S1, swipe "Mañana"). Parchea el campo que
    /// puso la tarea en Hoy — `dueDate` vencida → mañana, `scheduledDate` de
    /// hoy → mañana — y SIEMPRE `startDate=mañana`, la única forma de que el
    /// backend la saque de Hoy (`available` incluye lo planificado para otro
    /// día; `notYetAvailable` no se muestra). `doDate` es invisible para
    /// `GET /tasks/today` (P1 #529, verificado contra dev con curl).
    @MainActor
    func moveToTomorrow(_ task: TodayTask) {
        let todayKey = isoDay(Date())
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1,
                                             to: Date()) ?? Date()
        let tomorrowKey = isoDay(tomorrow)
        var patch: [String: String] = ["startDate": tomorrowKey]
        if let due = task.dueDate.map({ String($0.prefix(10)) }),
           due <= todayKey {
            patch["dueDate"] = tomorrowKey
        }
        if task.scheduledDate.map({ String($0.prefix(10)) }) == todayKey {
            patch["scheduledDate"] = tomorrowKey
        }
        removeLocal(id: task.id)
        Task { @MainActor in
            do {
                let body = try JSONSerialization.data(withJSONObject: patch)
                try await self.client.patch("/tasks/\(task.id)", body: body)
            } catch {
                await self.load()
                self.errorMessage = "Sin conexión: no se pospuso"
            }
        }
    }

    /// "Pasar a hoy": trae todas las vencidas abiertas al día (ODD 053 S1).
    /// Vencidas = `dueDate` pasada → la fecha límite pasa a hoy (P1 #529:
    /// es el campo que el backend clasifica, no `doDate`).
    @MainActor
    func bringOverdueToToday() {
        let overdue = openOverdue
        guard !overdue.isEmpty else { return }
        let body = try? JSONSerialization.data(
            withJSONObject: ["dueDate": isoDay(Date())])
        guard let body else { return }
        Task { @MainActor in
            for task in overdue {
                _ = try? await self.client.patch("/tasks/\(task.id)",
                                                 body: body)
            }
            await self.load()
        }
    }

    private func isoDay(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: date)
    }

    // MARK: - Local

    @MainActor
    private func applyLocal(id: String, done: Bool) {
        guard var response else { return }
        func flip(_ tasks: [TodayTask]) -> [TodayTask] {
            tasks.map { $0.id == id
                ? TodayTask(id: $0.id, title: $0.title,
                            status: done ? "COMPLETED" : "TODO",
                            priority: $0.priority, dueDate: $0.dueDate,
                            doDate: $0.doDate, scheduledDate: $0.scheduledDate,
                            scheduledTime: $0.scheduledTime,
                            estimatedMinutes: $0.estimatedMinutes,
                            project: $0.project, subTasks: $0.subTasks)
                : $0 }
        }
        response = TodayResponse(
            overdue: flip(response.overdue), dueToday: flip(response.dueToday),
            scheduledToday: flip(response.scheduledToday),
            available: flip(response.available),
            notYetAvailable: response.notYetAvailable)
        self.response = response
    }

    @MainActor
    private func removeLocal(id: String) {
        guard let response else { return }
        func drop(_ tasks: [TodayTask]) -> [TodayTask] {
            tasks.filter { $0.id != id }
        }
        self.response = TodayResponse(
            overdue: drop(response.overdue), dueToday: drop(response.dueToday),
            scheduledToday: drop(response.scheduledToday),
            available: drop(response.available),
            notYetAvailable: response.notYetAvailable)
    }

    /// Añade una tarea local (captura pendiente de sincronizar) a "Cuando sea".
    @MainActor
    private func appendLocal(_ task: TodayTask) {
        guard var response,
              !allTasks.contains(where: { $0.id == task.id }) else { return }
        response.available.append(task)
        self.response = response
    }
}
