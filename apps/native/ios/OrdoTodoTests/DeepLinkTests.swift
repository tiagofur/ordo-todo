import Foundation
import Testing
@testable import OrdoTodo

/// Deep links `ordo://` (ODD 053 S5, portado del harness SHARE/DEEPLINK de
/// ODD 052 T8).
@Suite("Deep links")
struct DeepLinkTests {
    private func router(_ url: String) -> DeepLinkRouter {
        let router = DeepLinkRouter()
        router.open(url: URL(string: url)!)
        return router
    }

    @Test("ordo://hoy selecciona Hoy (default)")
    func hoy() {
        #expect(router("ordo://hoy").selectedTab == .hoy)
    }

    @Test("Navegación por tab")
    func tabs() {
        #expect(router("ordo://tareas").selectedTab == .tareas)
        #expect(router("ordo://habitos").selectedTab == .habitos)
    }

    @Test("ordo://captura abre la hoja de captura")
    func capture() {
        let router = router("ordo://captura")
        #expect(router.showCapture)
        #expect(router.captureText == nil)
        #expect(!router.capturePlansToday)
    }

    @Test("ordo://foco aterriza en Hoy con la pantalla de foco")
    func focus() {
        let router = router("ordo://foco")
        #expect(router.selectedTab == .hoy)
        #expect(router.showFocus)
    }

    @Test("Esquemas y hosts desconocidos se ignoran")
    func unknowns() {
        #expect(!router("https://ordotodo.app").showCapture)
        #expect(!router("ordo://desconocido").showFocus)
        #expect(router("mailto:hola@x.test").selectedTab == .hoy)
    }

    @Test("openCapture con texto (share extension / intents)")
    func openCaptureWithText() {
        let router = DeepLinkRouter()
        router.openCapture(text: "Idea compartida", plansToday: false)
        #expect(router.showCapture)
        #expect(router.captureText == "Idea compartida")
    }

    @Test("Captura desde Hoy planifica para hoy (brief 050, S2)")
    func plansTodayFlag() {
        let router = DeepLinkRouter()
        router.openCapture(plansToday: true)
        #expect(router.capturePlansToday)
    }
}
