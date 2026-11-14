import Foundation
import Testing
@testable import OrdoTodo

/// Lógica de avisos y posponer (ODD 054 T1). El mapeo de posponer es el
/// contrato verificado contra el backend en la corrección del PR #529.
@Suite("Avisos y posponer")
struct TaskReminderLogicTests {
    private func date(_ h: Int, _ m: Int) -> Date {
        var components = DateComponents()
        components.year = 2026; components.month = 11; components.day = 14
        components.hour = h; components.minute = m
        return Calendar(identifier: .gregorian).date(from: components)!
    }

    @Test("Hora futura dispara a la hora menos la antelación")
    func fireDate() {
        let fire = taskReminderFireDate(scheduledTime: "15:00",
                                        now: date(12, 0), leadMinutes: 10)
        let comps = fire.map { Calendar.current.dateComponents(
            [.hour, .minute], from: $0) }
        #expect(comps?.hour == 14 && comps?.minute == 50)
    }

    @Test("La antelación cruza la hora con aritmética real (09:05 con 30 → 08:35)")
    func leadCrossesHour() {
        let fire = taskReminderFireDate(scheduledTime: "09:05",
                                        now: date(8, 0), leadMinutes: 30)
        let comps = fire.map { Calendar.current.dateComponents(
            [.hour, .minute], from: $0) }
        #expect(comps?.hour == 8 && comps?.minute == 35)
    }

    @Test("Antelación que cae en el pasado pero bloque no llegado → a la hora")
    func leadInPastFiresAtBlock() {
        // Ahora 08:50, bloque 09:00, antelación 30: 08:30 ya pasó → 09:00.
        let fire = taskReminderFireDate(scheduledTime: "09:00",
                                        now: date(8, 50), leadMinutes: 30)
        let comps = fire.map { Calendar.current.dateComponents(
            [.hour, .minute], from: $0) }
        #expect(comps?.hour == 9 && comps?.minute == 0)
    }

    @Test("Hora pasada o inválida nunca dispara")
    func pastOrInvalid() {
        #expect(taskReminderFireDate(scheduledTime: "08:00",
                                     now: date(12, 0), leadMinutes: 0) == nil)
        #expect(taskReminderFireDate(scheduledTime: "12:00",
                                     now: date(12, 0), leadMinutes: 0) == nil)
        #expect(taskReminderFireDate(scheduledTime: "25:99",
                                     now: date(8, 0), leadMinutes: 0) == nil)
        #expect(taskReminderFireDate(scheduledTime: "sin hora",
                                     now: date(8, 0), leadMinutes: 0) == nil)
    }

    @Test("Posponer una vencida: startDate + dueDate a mañana")
    func patchOverdue() {
        let patch = postponeToTomorrowPatch(
            dueDate: "2026-11-12", scheduledDate: nil,
            todayKey: "2026-11-14", tomorrowKey: "2026-11-15")
        #expect(patch == ["startDate": "2026-11-15",
                          "dueDate": "2026-11-15"])
    }

    @Test("Posponer una planificada de hoy: startDate + scheduledDate")
    func patchScheduledToday() {
        let patch = postponeToTomorrowPatch(
            dueDate: nil, scheduledDate: "2026-11-14T10:00:00.000Z",
            todayKey: "2026-11-14", tomorrowKey: "2026-11-15")
        #expect(patch == ["startDate": "2026-11-15",
                          "scheduledDate": "2026-11-15"])
    }

    @Test("Vencida y planificada: los tres campos")
    func patchBoth() {
        let patch = postponeToTomorrowPatch(
            dueDate: "2026-11-13", scheduledDate: "2026-11-14",
            todayKey: "2026-11-14", tomorrowKey: "2026-11-15")
        #expect(patch == ["startDate": "2026-11-15",
                          "dueDate": "2026-11-15",
                          "scheduledDate": "2026-11-15"])
    }

    @Test("Cuando sea (sin fechas): solo startDate, la única salida de Hoy")
    func patchAvailable() {
        let patch = postponeToTomorrowPatch(
            dueDate: nil, scheduledDate: nil,
            todayKey: "2026-11-14", tomorrowKey: "2026-11-15")
        #expect(patch == ["startDate": "2026-11-15"])
    }

    @Test("Fecha límite futura (no es por ella que está en Hoy): no se toca")
    func patchFutureDueUntouched() {
        let patch = postponeToTomorrowPatch(
            dueDate: "2026-11-20", scheduledDate: "2026-11-14",
            todayKey: "2026-11-14", tomorrowKey: "2026-11-15")
        #expect(patch == ["startDate": "2026-11-15",
                          "scheduledDate": "2026-11-15"])
    }
}
