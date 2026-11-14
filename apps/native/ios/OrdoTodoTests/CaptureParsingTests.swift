import Foundation
import Testing
@testable import OrdoTodo

/// Parser de captura trilingüe (ODD 053 S5, portado del harness
/// CAPTURE-LOGIC de ODD 052). `today` fijo para fechas deterministas.
@Suite("Parser de captura")
struct CaptureParsingTests {
    /// 2026-11-14, 12:00 zona fija (los casos no dependen de la hora).
    private var today: Date {
        var components = DateComponents()
        components.year = 2026; components.month = 11; components.day = 14
        components.hour = 12
        return Calendar(identifier: .gregorian).date(from: components)!
    }

    @Test("Solo título no inventa nada")
    func titleOnly() {
        let parsed = parseCapture("Comprar leche", today: today)
        #expect(parsed.title == "Comprar leche")
        #expect(parsed.scheduledDate == nil)
        #expect(parsed.scheduledTime == nil)
        #expect(parsed.priority == nil)
        #expect(parsed.projectHint == nil)
    }

    @Test("mañana/tomorrow/amanhã suman un día (ES/EN/PT)")
    func relativeDays() {
        #expect(parseCapture("Comprar leche mañana", today: today)
            .scheduledDate == "2026-11-15")
        #expect(parseCapture("Buy milk tomorrow", today: today)
            .scheduledDate == "2026-11-15")
        #expect(parseCapture("Comprar leite amanhã", today: today)
            .scheduledDate == "2026-11-15")
        #expect(parseCapture("Comprar leche hoy", today: today)
            .scheduledDate == "2026-11-14")
    }

    @Test("pasado mañana suma dos")
    func dayAfterTomorrow() {
        #expect(parseCapture("Pagar renta pasado mañana", today: today)
            .scheduledDate == "2026-11-16")
    }

    @Test("Fecha ISO y numérica dd/MM")
    func explicitDates() {
        #expect(parseCapture("Cita 2026-12-01", today: today)
            .scheduledDate == "2026-12-01")
        #expect(parseCapture("Cita 20/11", today: today)
            .scheduledDate == "2026-11-20")
    }

    @Test("Horas: 24h, sufijo h y a.m./p.m.")
    func times() {
        #expect(parseCapture("Llamar a las 15:30", today: today)
            .scheduledTime == "15:30")
        #expect(parseCapture("Llamar 9h", today: today)
            .scheduledTime == "09:00")
        #expect(parseCapture("Call at 5pm", today: today)
            .scheduledTime == "17:00")
    }

    @Test("p1-p4 mapean prioridad; #tag nombra proyecto y no es prioridad")
    func priorityAndProject() {
        #expect(parseCapture("Enviar informe p1", today: today)
            .priority == "URGENT")
        #expect(parseCapture("Enviar informe p4", today: today)
            .priority == "LOW")
        let hash = parseCapture("Idea #p1", today: today)
        #expect(hash.projectHint == "p1")
        #expect(hash.priority == nil)
    }

    @Test("Cierre con ! y !! = alta y urgente")
    func bangs() {
        #expect(parseCapture("Enviar informe!", today: today)
            .priority == "HIGH")
        #expect(parseCapture("Enviar informe!!", today: today)
            .priority == "URGENT")
    }

    @Test("Las marcas salen del título")
    func cleanTitle() {
        let parsed = parseCapture("Llamar banco mañana a las 15:00 p2",
                                  today: today)
        #expect(parsed.title == "Llamar banco")
        #expect(parsed.scheduledDate == "2026-11-15")
        #expect(parsed.scheduledTime == "15:00")
        #expect(parsed.priority == "HIGH")
    }

    @Test("Combinado trilingüe PT con proyecto")
    func combined() {
        let parsed = parseCapture("Pagar contas amanhã às 9h #casa p1",
                                  today: today)
        #expect(parsed.title == "Pagar contas")
        #expect(parsed.scheduledDate == "2026-11-15")
        #expect(parsed.scheduledTime == "09:00")
        #expect(parsed.priority == "URGENT")
        #expect(parsed.projectHint == "casa")
    }
}
