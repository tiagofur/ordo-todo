import Foundation
import Testing
@testable import OrdoTodo

/// Estaciones de hábitos y validación del formulario (ODD 053 S5, portado
/// del harness HABITS de ODD 052: compara días calendario, no instantes).
@Suite("Estaciones de hábitos")
struct HabitsStationsTests {
    private func date(_ y: Int, _ m: Int, _ d: Int,
                      hour: Int = 12) -> Date {
        var components = DateComponents()
        components.year = y; components.month = m; components.day = d
        components.hour = hour
        return Calendar(identifier: .gregorian).date(from: components)!
    }

    @Test("7 estaciones viejo→hoy; hoy a la derecha")
    func sevenSlots() {
        let today = date(2026, 11, 14)
        let stations = last7Stations(dates: [], today: today)
        #expect(stations.count == 7)
    }

    @Test("Días cumplidos marcan su estación; ISO completo se recorta a día")
    func marksByCalendarDay() {
        let today = date(2026, 11, 14)
        let dates = ["2026-11-12", "2026-11-14T23:59:59.999Z", "2026-11-08"]
        let stations = last7Stations(dates: dates, today: today)
        // Índices 0...6 = 8,9,10,11,12,13,14 de noviembre.
        // El 8 entra (hace 6 días), el 12 y el hoy (de ISO completo).
        #expect(stations == [true, false, false, false, true, false, true])
    }

    @Test("El futuro se ignora (nunca marca estaciones venideras)")
    func futureIgnored() {
        let today = date(2026, 11, 14)
        let stations = last7Stations(dates: ["2026-11-20"], today: today)
        #expect(stations == [false, false, false, false, false, false, false])
    }

    @Test("parseHabitTime: HH:mm 24h o nada")
    func habitTime() {
        #expect(parseHabitTime("09:30") == "09:30")
        #expect(parseHabitTime("23:59") == "23:59")
        #expect(parseHabitTime("24:00") == nil)
        #expect(parseHabitTime("9:30") == nil)
        #expect(parseHabitTime("") == nil)
        #expect(parseHabitTime("  ") == nil)
    }

    @Test("parseHabitCount: 1...10 o nada")
    func habitCount() {
        #expect(parseHabitCount("1") == 1)
        #expect(parseHabitCount("10") == 10)
        #expect(parseHabitCount("0") == nil)
        #expect(parseHabitCount("11") == nil)
        #expect(parseHabitCount("") == nil)
    }
}
