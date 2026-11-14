import ActivityKit
import SwiftUI
import WidgetKit

/// Foco en la Isla Dinámica y la pantalla de bloqueo (ODD 052 + ODD 053 S4):
/// fase + cuenta atrás autónoma (`Text(timerInterval:)`, sigue corriendo con
/// la app suspendida) + tarea. Solo lectura en esta versión.
struct FocusLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FocusAttributes.self) { context in
            FocusLockScreen(state: context.state)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.state.phaseLabel)
                        .font(.caption)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    FocusCountdownText(state: context.state)
                        .font(.caption)
                        .monospacedDigit()
                        .frame(width: 44, alignment: .trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let title = context.state.taskTitle {
                        Text(title)
                            .font(.caption)
                            .lineLimit(1)
                    }
                }
            } compactLeading: {
                Image(systemName: "timer")
            } compactTrailing: {
                FocusCountdownText(state: context.state)
                    .monospacedDigit()
            } minimal: {
                Image(systemName: "timer")
            }
        }
    }
}

/// Cuenta atrás de la Live Activity: con `endsAt` se auto-avanza sin
/// depender de la app; en pausa (nil) muestra el número congelado.
struct FocusCountdownText: View {
    let state: FocusAttributes.ContentState

    var body: some View {
        if let endsAt = state.endsAt, endsAt > .now {
            Text(timerInterval: Date.now.addingTimeInterval(-1)...endsAt,
                 countsDown: true)
        } else {
            Text(FocusCountdownText.text(seconds: state.remainingSeconds))
        }
    }

    static func text(seconds: Int) -> String {
        String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

private struct FocusLockScreen: View {
    let state: FocusAttributes.ContentState

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "timer")
                .font(.title2)
                .foregroundStyle(Color.ordoAction)
            VStack(alignment: .leading, spacing: 2) {
                Text(state.phaseLabel)
                    .font(.headline)
                if let title = state.taskTitle {
                    Text(title)
                        .font(.subheadline)
                        .lineLimit(1)
                }
            }
            Spacer()
            FocusCountdownText(state: state)
                .font(.title2)
                .monospacedDigit()
        }
        .padding()
    }
}
