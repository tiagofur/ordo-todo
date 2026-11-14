import AppIntents
import WidgetKit

/// Intents del Widget (ODD 054 T2). `ToggleTaskIntent` alimenta los botones
/// interactivos (iOS 17+): completa/reabre SIN abrir la app, offline-first
/// (flip local + cola que la app drena). Compila en la extensión.
struct ToggleTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "Completar tarea"
    static var description = IntentDescription(
        "Marca una tarea de hoy como hecha desde el widget.")

    @Parameter(title: "Tarea")
    var taskID: String

    init() {}

    init(taskID: String) {
        self.taskID = taskID
    }

    func perform() async throws -> some IntentResult {
        _ = WidgetOps.toggle(taskId: taskID)
        WidgetCenter.shared.reloadTimelines(
            ofKind: "dev.creapolis.ordotodo.today")
        return .result()
    }
}
