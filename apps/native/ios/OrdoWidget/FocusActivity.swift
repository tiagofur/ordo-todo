import ActivityKit
import Foundation

/// Foco en vivo (ODD 052 + ODD 053 S4): la app abre/actualiza/cierra la
/// actividad al cambiar de fase; el Widget la dibuja en la Isla Dinámica y
/// la pantalla de bloqueo. `endsAt` alimenta `Text(timerInterval:)` para que
/// la cuenta SIGA corriendo con la app suspendida (antes: Int actualizado
/// por la app cada minuto → congelado). Sin botones: informativa.
struct FocusAttributes: ActivityAttributes {
    struct ContentState: Codable & Hashable {
        var remainingSeconds: Int
        /// Fin de la fase en curso; `nil` = en pausa (texto estático).
        var endsAt: Date?
        var phaseLabel: String
        var taskTitle: String?
    }

    var sessionId: String
}
