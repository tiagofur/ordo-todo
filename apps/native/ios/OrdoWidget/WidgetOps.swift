import Foundation

/// Cola de toggles hechos desde el Widget (ODD 054 T2), offline-first como
/// Android: el Widget cambia la foto localmente y encola la op; la app la
/// drena al abrirse (el token de sesión nunca sale del Keychain de la app).
/// Este archivo compila en la app y en la extensión (como SharedSnapshot).
struct WidgetToggleOp: Codable, Equatable {
    var taskId: String
    var title: String
    var done: Bool
    var at: Double
}

enum WidgetOps {
    static let suiteID = "group.dev.creapolis.ordotodo"
    private static let key = "widgetToggleOps"

    private static var defaults: UserDefaults {
        UserDefaults(suiteName: suiteID) ?? .standard
    }

    static func pending() -> [WidgetToggleOp] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([WidgetToggleOp].self,
                                          from: data)) ?? []
    }

    /// Saca y limpina la cola (la app lo llama al abrirse/activarse).
    static func takeAll() -> [WidgetToggleOp] {
        let ops = pending()
        if !ops.isEmpty { defaults.removeObject(forKey: key) }
        return ops
    }

    /// Flip optimista del Widget: actualiza la foto del día (done y
    /// contador) y encola la op para que la app la sincronice.
    @discardableResult
    static func toggle(taskId: String) -> Bool {
        guard var snapshot = DaySnapshot.load(),
              let index = snapshot.tasks.firstIndex(where: { $0.id == taskId })
        else { return false }
        let nowDone = !snapshot.tasks[index].done
        snapshot.tasks[index].done = nowDone
        snapshot.done += nowDone ? 1 : -1
        snapshot.save()
        var ops = pending()
        ops.removeAll { $0.taskId == taskId } // el último toggle gana
        ops.append(WidgetToggleOp(taskId: taskId,
                                  title: snapshot.tasks[index].title,
                                  done: nowDone,
                                  at: Date().timeIntervalSince1970))
        if let data = try? JSONEncoder().encode(ops) {
            defaults.set(data, forKey: key)
        }
        return true
    }
}
