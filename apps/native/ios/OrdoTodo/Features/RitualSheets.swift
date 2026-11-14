import SwiftUI

/// Ritual en Hoy (ODD 052 + ODD 053 S3): pancarta según fase + hojas de
/// mañana y noche. Mañana = top 3 del día en 60 s (sugerencias tappable);
/// noche = cierre con UNA acción primaria (mañana) + menú secundario.
struct RitualBanner: View {
    @Bindable var ritual: RitualViewModel
    let todayTasks: [TodayTask]
    @State private var sheet: RitualSheet?

    var body: some View {
        Group {
            switch ritual.phase {
            case .morning:
                Button {
                    sheet = .morning
                } label: {
                    RitualBannerLabel(
                        icon: "sunrise",
                        title: "Ritual de mañana",
                        subtitle: "Elige tu top 3 en 60 segundos",
                        streak: ritual.streak.label)
                }
                .buttonStyle(.plain)
            case .evening:
                Button {
                    sheet = .evening
                } label: {
                    RitualBannerLabel(
                        icon: "moon",
                        title: "Cierre del día",
                        subtitle: "Mueve lo pendiente y descansa",
                        streak: ritual.streak.label)
                }
                .buttonStyle(.plain)
            case .none:
                EmptyView()
            }
        }
        .sheet(item: $sheet) { mode in
            switch mode {
            case .morning:
                MorningSheet(ritual: ritual, todayTasks: todayTasks)
            case .evening:
                EveningSheet(ritual: ritual)
            }
        }
    }
}

private enum RitualSheet: Identifiable {
    case morning, evening
    var id: String { self == .morning ? "morning" : "evening" }
}

private struct RitualBannerLabel: View {
    let icon: String
    /// `LocalizedStringKey` para que el banner localice (un `String` plano
    /// mostraba español con la app en EN — cazado en la verificación S1).
    let title: LocalizedStringKey
    let subtitle: LocalizedStringKey
    let streak: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.title2)
                .foregroundStyle(Color.ordoAction)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.headline)
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Text(streak)
                    .font(.caption)
                    .foregroundStyle(.green)
            }
            Spacer()
            Image(systemName: "chevron.right")
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

private struct MorningSheet: View {
    @Bindable var ritual: RitualViewModel
    let todayTasks: [TodayTask]
    @Environment(\.dismiss) private var dismiss
    @State private var top3: [String] = []

    /// Las sugerencias llegan como ids de tarea: se resuelven contra las
    /// tareas de Hoy (ODD 053 S3; antes se pintaban ids crudos).
    private var titleById: [String: String] {
        Dictionary(uniqueKeysWithValues: todayTasks.map { ($0.id, $0.title) })
    }

    private var suggestions: [(id: String, title: String)] {
        ritual.morning.suggestedTop3.compactMap { id in
            guard let title = titleById[id] else { return nil }
            return (id, title)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if !suggestions.isEmpty {
                    Section("Sugeridas") {
                        ForEach(suggestions, id: \.id) { suggestion in
                            Button {
                                top3 = toggleTop3(current: top3,
                                                  taskId: suggestion.id)
                            } label: {
                                HStack {
                                    Text(suggestion.title).lineLimit(1)
                                    Spacer()
                                    if top3.contains(suggestion.id) {
                                        Image(systemName:
                                            "checkmark.circle.fill")
                                            .foregroundStyle(Color.ordoAction)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                        Text("Toca una sugerencia para añadirla al top 3")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                Section(L("Tu top 3 (%d/3)", top3.count)) {
                    ForEach(todayTasks.filter { !$0.isDone }) { task in
                        Button {
                            top3 = toggleTop3(current: top3, taskId: task.id)
                        } label: {
                            HStack {
                                Text(task.title).lineLimit(1)
                                Spacer()
                                if top3.contains(task.id) {
                                    Image(systemName:
                                        "checkmark.circle.fill")
                                        .foregroundStyle(Color.ordoAction)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(top3Label(task))
                    }
                }
                if !ritual.morning.overdue.isEmpty {
                    Section("Vencidas") {
                        ForEach(ritual.morning.overdue, id: \.taskId) { over in
                            Text(over.title)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("Ritual de mañana")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Omitir") {
                        Task {
                            await ritual.skipMorning()
                            dismiss()
                        }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Empezar el día") {
                        Task {
                            if await ritual.completeMorning(top3: top3) {
                                dismiss()
                            }
                        }
                    }
                }
            }
            .task { top3 = ritual.morning.ritual?.morningTop3 ?? [] }
        }
    }

    private func top3Label(_ task: TodayTask) -> String {
        let state = top3.contains(task.id)
            ? NSLocalizedString("en el top 3", comment: "")
            : NSLocalizedString("fuera del top 3", comment: "")
        return L("%@, %@", task.title, state)
    }
}

/// Cierre del día (ODD 053 S3): una acción primaria implícita por tarea
/// (quedará para mañana); archivar u otra fecha viven en un menú secundario.
private struct EveningSheet: View {
    @Bindable var ritual: RitualViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var moves: [String: EveningChoice] = [:]
    @State private var dates: [String: Date] = [:]

    private enum EveningChoice {
        case tomorrow, archived, date
    }

    var body: some View {
        NavigationStack {
            List {
                Section(L("Hechas (%d)",
                            ritual.evening.completed.count)) {
                    ForEach(ritual.evening.completed) { task in
                        Label(task.title, systemImage: "checkmark.circle")
                            .foregroundStyle(.secondary)
                    }
                }
                Section("Pendientes") {
                    ForEach(ritual.evening.pending) { task in
                        pendingRow(task)
                        if choice(task.taskId) == .date {
                            DatePicker("Fecha", selection: Binding(
                                get: {
                                    dates[task.taskId] ?? Calendar.current
                                        .date(byAdding: .day, value: 1,
                                               to: Date()) ?? Date()
                                },
                                set: { dates[task.taskId] = $0 }
                            ), displayedComponents: .date)
                        }
                    }
                }
            }
            .navigationTitle("Cierre del día")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Omitir") {
                        Task {
                            await ritual.skipEvening()
                            dismiss()
                        }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Cerrar el día") {
                        Task {
                            if await ritual.completeEvening(moves:
                                ritual.evening.pending.map {
                                    moveFor($0.taskId)
                                }) {
                                dismiss()
                            }
                        }
                    }
                }
            }
        }
    }

    private func choice(_ id: String) -> EveningChoice {
        moves[id] ?? .tomorrow
    }

    @ViewBuilder
    private func pendingRow(_ task: RitualEveningView.EveningTask)
        -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(task.title).lineLimit(2)
                if choice(task.taskId) != .tomorrow {
                    Text(destinationCaption(task.taskId))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            Menu {
                Button {
                    moves[task.taskId] = .tomorrow
                } label: {
                    Label("Dejar en mañana",
                          systemImage: "sunrise")
                }
                Button {
                    moves[task.taskId] = .archived
                } label: {
                    Label("Archivar", systemImage: "archivebox")
                }
                Button {
                    moves[task.taskId] = .date
                } label: {
                    Label("Otra fecha", systemImage: "calendar")
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.title3)
            }
            .accessibilityLabel(L("Destino de %@", task.title))
        }
        .padding(.vertical, 2)
    }

    private func destinationCaption(_ id: String) -> String {
        switch choice(id) {
        case .tomorrow: return L("Mañana")
        case .archived: return NSLocalizedString("Se archivará", comment: "")
        case .date:
            let f = DateFormatter()
            f.dateStyle = .medium
            let fallback = Calendar.current.date(byAdding: .day, value: 1,
                                                 to: Date()) ?? Date()
            return L("Va al %@", f.string(from: dates[id] ?? fallback))
        }
    }

    private func moveFor(_ id: String) -> RitualEveningMove {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        switch choice(id) {
        case .tomorrow:
            return RitualEveningMove(taskId: id, destination: "tomorrow")
        case .archived:
            return RitualEveningMove(taskId: id, destination: "archived")
        case .date:
            let fallback = Calendar.current.date(byAdding: .day, value: 1,
                                                 to: Date()) ?? Date()
            return RitualEveningMove(taskId: id, destination: "date",
                                     date: f.string(from: dates[id]
                                        ?? fallback))
        }
    }
}
