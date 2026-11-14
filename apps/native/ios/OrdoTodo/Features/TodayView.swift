import SwiftUI
import WidgetKit

/// Vista Hoy (ODD 052 T2 + ODD 053 S1): large title que colapsa a inline con
/// el scroll, secciones Vencidas/Mañana/Tarde/Noche/Cuando sea/Hechas, anillo
/// de avance y pull-to-refresh. Traducción HIG de `HoyScreen.kt`.
struct TodayView: View {
    @Environment(HoyViewModel.self) private var vm
    @Environment(FocusViewModel.self) private var focus
    @Environment(HabitsViewModel.self) private var habitsVM
    @Environment(SessionStore.self) private var session
    @Environment(DeepLinkRouter.self) private var router
    @State private var ritualVM: RitualViewModel?
    /// Vencidas plegadas por defecto cuando pasan de 5 (ODD 053 S1).
    @State private var overdueExpanded = false

    var body: some View {
        Group {
            if vm.isLoading && vm.response == nil {
                ProgressView("Cargando tu día…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let message = vm.errorMessage, vm.response == nil {
                ContentUnavailableView(
                    "Sin conexión",
                    systemImage: "wifi.slash",
                    description: Text(LocalizedStringKey(message))
                )
                .overlay(alignment: .bottom) {
                    Button("Reintentar") { Task { await vm.load() } }
                        .buttonStyle(.borderedProminent)
                        .padding(.bottom, 32)
                }
            } else {
                List {
                    DayProgressHeader()
                    if let message = vm.errorMessage {
                        // Visible también con datos cargados: el aviso de
                        // "hay cambios pendientes" ya no se pierde.
                        Label(LocalizedStringKey(message),
                              systemImage: "wifi.slash")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }
                    if let ritualVM, ritualVM.phase != .none {
                        RitualBanner(ritual: ritualVM,
                                     todayTasks: vm.allTasks)
                    }
                    ForEach(vm.sections, id: \.kind) { section in
                        Section {
                            ForEach(visibleTasks(section)) { task in
                                row(task)
                            }
                            if isCollapsible(section) {
                                Button(overdueExpanded
                                       ? L("Mostrar menos")
                                       : L("Ver todas (%d)",
                                           section.tasks.count)) {
                                    withAnimation { overdueExpanded.toggle() }
                                }
                                .font(.subheadline)
                            }
                        } header: {
                            if section.kind == .overdue {
                                HStack {
                                    Text(section.kind.titleKey)
                                    Spacer()
                                    Button(L("Pasar a hoy")) {
                                        vm.bringOverdueToToday()
                                    }
                                    .font(.caption)
                                    .textCase(nil)
                                    .accessibilityHint(
                                        "Planifica todas las vencidas para hoy")
                                }
                            } else {
                                Text(section.kind.titleKey)
                            }
                        }
                    }
                    if !habitsVM.habits.isEmpty {
                        Section("Hábitos") {
                            ForEach(habitsVM.habits) { habit in
                                HabitRowView(
                                    habit: habit,
                                    showsStations: false,
                                    onToggle: { habitsVM.toggle(habit) }
                                )
                            }
                        }
                    }
                    if vm.sections.isEmpty,
                       habitsVM.habits.isEmpty,
                       !vm.isLoading, vm.response != nil {
                        ContentUnavailableView(
                            "Día despejado",
                            systemImage: "sun.max",
                            description: Text(
                                "Añade tu primera tarea del día."))
                        .overlay(alignment: .bottom) {
                            Button("Empezar foco") {
                                router.showFocus = true
                            }
                            .buttonStyle(.bordered)
                            .padding(.bottom, 40)
                        }
                    }
                }
                .refreshable {
                    await vm.load()
                    await habitsVM.load()
                    await ritualVM?.load()
                    reschedule()
                }
                .overlay(alignment: .bottom) {
                    if vm.undoTaskId != nil {
                        UndoBar { withAnimation { vm.undoRemove() } }
                            .padding(.bottom, 12)
                            .transition(.move(edge: .bottom)
                                .combined(with: .opacity))
                    }
                }
                .animation(.default, value: vm.undoTaskId)
            }
        }
        .navigationTitle("Hoy")
        .navigationDestination(for: TodayTask.self) { task in
            TaskDetailView(taskId: task.id)
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Añadir tarea", systemImage: "plus") {
                    router.openCapture(plansToday: true)
                }
                .accessibilityLabel("Añadir tarea")
            }
        }
        .task {
            await drainWidgetToggles()
            await vm.load()
            await habitsVM.load()
            if ritualVM == nil {
                let ritual = RitualViewModel(session: session)
                ritualVM = ritual
                await ritual.load()
            }
            reschedule()
        }
    }

    private func isCollapsible(_ section: DaySection) -> Bool {
        section.kind == .overdue && section.tasks.count > 5
    }

    /// Toggles hechos desde el Widget (ODD 054 T2): pasan a la cola offline
    /// de la app y suben con el siguiente drenaje (offline-first).
    private func drainWidgetToggles() async {
        let ops = WidgetOps.takeAll()
        guard !ops.isEmpty else { return }
        for op in ops {
            Outbox.shared.enqueue(.statusFlip(taskId: op.taskId,
                                              done: op.done,
                                              at: op.at))
        }
    }

    private func visibleTasks(_ section: DaySection) -> [TodayTask] {
        isCollapsible(section) && !overdueExpanded
            ? Array(section.tasks.prefix(3)) : section.tasks
    }

    private func row(_ task: TodayTask) -> some View {
        let top3 = ritualVM?.morning.ritual?.morningTop3 ?? []
        return NavigationLink(value: task) {
            TaskRow(
                task: task,
                onToggle: { vm.toggle(task) },
                onDelete: { vm.remove(task) },
                onFocus: {
                    focus.start(taskId: task.id, title: task.title)
                },
                onTomorrow: { vm.moveToTomorrow(task) },
                isTop: top3.contains(task.id)
            )
        }
        .buttonStyle(.plain)
    }

    /// Reprograma hábitos + planning + avisos de tareas tras cada pull
    /// (self-heal) y guarda la foto del día para el Widget.
    private func reschedule() {
        NotificationScheduler.reschedule(habits: habitsVM.habits,
                                         day: vm.response,
                                         tasks: vm.allTasks)
        let open = vm.allTasks.filter { !$0.isDone }.prefix(3).map {
            DaySnapshotTask(title: $0.title, time: $0.scheduledTime,
                            done: $0.isDone, id: $0.id)
        }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        DaySnapshot(dateKey: f.string(from: Date()), done: vm.doneCount,
                    total: vm.allTasks.count,
                    focusMinutes: vm.capacity.estimatedMinutes,
                    tasks: Array(open)).save()
        WidgetCenter.shared.reloadTimelines(
            ofKind: "dev.creapolis.ordotodo.today")
    }
}

/// Cabecera: fecha del día (contrato del boceto `lista-del-dia.html`) +
/// anillo de AVANCE (hechas/total) + texto con la carga de foco.
private struct DayProgressHeader: View {
    @Environment(HoyViewModel.self) private var vm

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Date.now,
                 format: .dateTime.weekday(.wide).day().month(.abbreviated))
                .font(.caption)
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
            HStack(spacing: 12) {
                Gauge(value: vm.doneProgress) {
                    Text("Avance del día")
                } currentValueLabel: {
                    Text(L("%d/%d", vm.doneCount, vm.allTasks.count))
                }
                .gaugeStyle(.accessoryCircularCapacity)
                .tint(Color.ordoAction)
                .accessibilityLabel("Avance del día")
                Text(vm.progressText)
                    .font(.subheadline)
                    .foregroundStyle(vm.capacity.isOverloaded
                                     ? Color.orange : Color.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Barra flotante de deshacer tras eliminar (HIG: deshacer antes que
/// confirmar). Vive 5 s, lo que tarda en salir el DELETE al servidor.
private struct UndoBar: View {
    let onUndo: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text("Tarea eliminada")
                .font(.subheadline)
            Button("Deshacer", action: onUndo)
                .font(.subheadline.weight(.semibold))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .glassEffect(.regular, in: .capsule)
    }
}

/// Fila compartida en `TaskRow.swift` (Hoy y Tareas usan la misma).
