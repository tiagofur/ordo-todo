import Testing
@testable import OrdoTodo

/// Seccionado de Hoy (ODD 053 S5, portado del harness HOY-LOGIC de ODD 052).
@Suite("Secciones de Hoy")
struct DaySectioningTests {
    private func response(overdue: [TodayTask] = [],
                          dueToday: [TodayTask] = [],
                          scheduledToday: [TodayTask] = [],
                          available: [TodayTask] = [],
                          notYetAvailable: [TodayTask] = [])
        -> TodayResponse {
        TodayResponse(overdue: overdue, dueToday: dueToday,
                      scheduledToday: scheduledToday, available: available,
                      notYetAvailable: notYetAvailable)
    }

    private func allTasks(_ r: TodayResponse) -> [TodayTask] {
        r.overdue + r.dueToday + r.scheduledToday + r.available
    }

    @Test("Vencidas abren el día")
    func overdueFirst() {
        let sections = sectionToday(response(
            overdue: [TodayTask(id: "v", title: "v")]))
        #expect(sections.first?.kind == .overdue)
    }

    @Test("Las hechas cierran el día, vengan de donde vengan")
    func doneAlwaysLast() {
        let r = response(
            overdue: [TodayTask(id: "a", title: "a", status: "COMPLETED")],
            available: [TodayTask(id: "b", title: "b", status: "COMPLETED")])
        #expect(sectionToday(r).map(\.kind) == [.done])
    }

    @Test("Hora decide la sección: mañana / tarde / noche / cuando sea")
    func placementByTime() {
        func kindFor(_ time: String?) -> DaySectionKind? {
            sectionToday(response(available: [
                TodayTask(id: "t", title: "t", scheduledTime: time)
            ])).first?.kind
        }
        #expect(kindFor("08:00") == .morning)
        #expect(kindFor("12:00") == .afternoon)
        #expect(kindFor("19:30") == .afternoon)
        #expect(kindFor("21:00") == .evening)
        #expect(kindFor(nil) == .anytime)
    }

    @Test("Las secciones vacías se omiten")
    func emptySectionsOmitted() {
        #expect(sectionToday(TodayResponse()).isEmpty)
    }

    @Test("notYetAvailable nunca sale en Hoy")
    func notYetAvailableHidden() {
        let r = response(notYetAvailable: [TodayTask(id: "n", title: "n")])
        #expect(sectionToday(r).isEmpty)
    }

    @Test("doneFraction: avance real del anillo (ODD 053 S1)")
    func fraction() {
        #expect(doneFraction([]) == 0)
        let r = response(available: [
            TodayTask(id: "1", title: "1"),
            TodayTask(id: "2", title: "2", status: "COMPLETED"),
            TodayTask(id: "3", title: "3", status: "CANCELLED"),
        ])
        #expect(doneFraction(allTasks(r)) == 2.0 / 3.0)
    }

    @Test("formatMinutes con unidades localizadas")
    func minutes() {
        #expect(formatMinutes(0) == "0m")
        #expect(formatMinutes(45) == "45m")
        #expect(formatMinutes(60) == "1h")
        #expect(formatMinutes(90) == "1h 30m")
    }
}
