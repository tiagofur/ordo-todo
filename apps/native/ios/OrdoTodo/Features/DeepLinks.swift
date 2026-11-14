import Foundation
import Observation

/// Pestañas seleccionables por enlace (la `Tab(role: .search)` del sistema
/// no es programable; ODD 053 S4: 4 tabs, la búsqueda vive dentro de Tareas).
enum OrdoTab: Hashable {
    case hoy
    case tareas
    case habitos
    case ajustes
}

/// Consume `SharedInbox` y `ordo://…` y los convierte en navegación
/// (ODD 052 T8). Vive en el entorno desde `OrdoTodoApp`.
@Observable
final class DeepLinkRouter {
    var selectedTab = OrdoTab.hoy
    var showCapture = false
    var captureText: String?
    /// Captura abierta desde Hoy: sin fecha explícita se planifica para hoy
    /// (regla del brief ODD 050). ODD 053 S2.
    var capturePlansToday = false
    var showFocus = false

    /// Abre la captura (única presentación, ODD 053 S2).
    func openCapture(text: String? = nil, plansToday: Bool = false) {
        captureText = text
        capturePlansToday = plansToday
        showCapture = true
    }

    /// Esquema `ordo://captura|hoy|tareas|habitos|foco`.
    func open(url: URL) {
        guard url.scheme == "ordo" else { return }
        switch url.host {
        case "captura":
            openCapture()
        case "hoy":
            selectedTab = .hoy
        case "tareas":
            selectedTab = .tareas
        case "habitos":
            selectedTab = .habitos
        case "foco":
            selectedTab = .hoy
            showFocus = true
        default:
            break
        }
    }

    /// Llamar en `scenePhase == .active`: trae lo que dejaron la Share
    /// extension o los intents y limpia el buzón.
    func consumeSharedInbox() {
        let pending = SharedInbox.take()
        if let destination = pending.destination {
            switch destination {
            case .captura:
                openCapture(text: pending.text)
            case .hoy:
                selectedTab = .hoy
            case .tareas:
                selectedTab = .tareas
            case .habitos:
                selectedTab = .habitos
            case .foco:
                selectedTab = .hoy
                showFocus = true
            }
        } else if let text = pending.text {
            openCapture(text: text)
        }
    }
}
