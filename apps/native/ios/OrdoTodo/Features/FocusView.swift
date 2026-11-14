import SwiftUI

/// Foco a pantalla completa (ODD 052 + ODD 053 S2): numerales grandes, anillo
/// de avance, la tarea con controles pausar/reanudar · terminar · saltar
/// descanso. Sin sesión activa ofrece arranque libre por duración (aquí
/// aterrizan `ordo://foco`, Siri y el intent, antes controles fantasma a 0:00).
struct FocusView: View {
    @Bindable var vm: FocusViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var confirmStop = false

    var body: some View {
        NavigationStack {
            if vm.isActive {
                activeSession
            } else {
                freeStart
            }
        }
    }

    private var activeSession: some View {
        VStack(spacing: 20) {
            Text(vm.phaseLabel)
                .font(.headline)
                .foregroundStyle(.secondary)
            ZStack {
                Gauge(value: vm.progress) { Text(vm.phaseLabel) }
                    .gaugeStyle(.accessoryCircular)
                    .tint(vm.mode == .work ? Color.ordoAction : .green)
                    .scaleEffect(3)
                    .frame(width: 200, height: 200)
                Text(vm.remainingText)
                    .font(.system(size: 54, weight: .bold, design: .rounded))
                    .monospacedDigit()
            }
            .padding(.vertical, 24)
            if let title = vm.taskTitle {
                Text(title)
                    .font(.title3)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
            }
            Text(vm.pomodoroLine)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            controls
            Spacer()
        }
        .padding()
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cerrar") { dismiss() }
            }
            ToolbarItem(placement: .destructiveAction) {
                Button("Detener", role: .destructive) {
                    confirmStop = true
                }
                .alert("Detener el foco", isPresented: $confirmStop) {
                    Button("Cancelar", role: .cancel) {}
                    Button("Detener", role: .destructive) {
                        vm.stopToIdle()
                        dismiss()
                    }
                }
            }
        }
    }

    /// Arranque libre (ODD 053 S2): foco sin tarea, con la duración a elegir.
    private var freeStart: some View {
        VStack(spacing: 16) {
            ContentUnavailableView {
                Label("Sin foco activo", systemImage: "timer")
            } description: {
                Text("Elige una duración para empezar")
            }
            HStack(spacing: 12) {
                ForEach([15, 25, 45, 60], id: \.self) { minutes in
                    Button {
                        vm.start(minutes: minutes)
                    } label: {
                        Text(L("%d min", minutes))
                            .font(.headline)
                            .padding(.horizontal, 6)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
            }
            .padding(.horizontal, 24)
            if vm.starting {
                ProgressView()
            }
            if let message = vm.errorMessage {
                Text(LocalizedStringKey(message))
                    .font(.caption)
                    .foregroundStyle(.red)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cerrar") { dismiss() }
            }
        }
    }

    @ViewBuilder
    private var controls: some View {
        HStack(spacing: 28) {
            if vm.pausedRemaining != nil {
                Button("Reanudar", systemImage: "play.fill") { vm.resume() }
                    .buttonStyle(.borderedProminent)
            } else {
                Button("Pausar", systemImage: "pause.fill") { vm.pause() }
                    .buttonStyle(.borderedProminent)
            }
            Button("Terminar", systemImage: "stop.fill") { vm.finish() }
                .buttonStyle(.bordered)
            if vm.mode != .work {
                Button("Saltar", systemImage: "forward.fill") { vm.skipBreak() }
                    .buttonStyle(.bordered)
            }
        }
        .font(.title3)
        .labelStyle(.iconOnly)
    }
}
