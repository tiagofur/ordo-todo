package dev.creapolis.ordotodo.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OrdoDeepLinkTest {
    @Test
    fun `parses valid OAuth callback tokens`() {
        val link =
            parseOrdoDeepLink(
                "ordo://auth/callback?access_token=at_123&refresh_token=rt_456%2Babc",
            )
        assertEquals(
            OrdoDeepLink.OAuthTokens(accessToken = "at_123", refreshToken = "rt_456+abc"),
            link,
        )
    }

    @Test
    fun `parses OAuth callback error`() {
        val link = parseOrdoDeepLink("ordo://auth/callback?error=access_denied")
        assertEquals(OrdoDeepLink.OAuthError("access_denied"), link)
    }

    @Test
    fun `returns OAuthError when callback misses refresh_token`() {
        val link = parseOrdoDeepLink("ordo://auth/callback?access_token=only_access")
        assertEquals(OrdoDeepLink.OAuthError("missing_tokens"), link)
    }

    @Test
    fun `rejects session fixation on non-callback paths carrying tokens`() {
        assertNull(
            parseOrdoDeepLink("ordo://auth/other?access_token=evil&refresh_token=evil"),
        )
        assertNull(
            parseOrdoDeepLink("ordo://unknown?access_token=evil&refresh_token=evil"),
        )
        assertNull(
            parseOrdoDeepLink("https://auth/callback?access_token=evil&refresh_token=evil"),
        )
    }

    @Test
    fun `parses navigation deep links matching iOS scheme`() {
        assertEquals(OrdoDeepLink.Capture, parseOrdoDeepLink("ordo://captura"))
        assertEquals(OrdoDeepLink.Today, parseOrdoDeepLink("ordo://hoy"))
        assertEquals(OrdoDeepLink.Tasks, parseOrdoDeepLink("ordo://tareas"))
        assertEquals(OrdoDeepLink.Habits, parseOrdoDeepLink("ordo://habitos"))
        assertEquals(OrdoDeepLink.Focus, parseOrdoDeepLink("ordo://foco"))
    }

    @Test
    fun `builds normalized mobile OAuth URLs`() {
        assertEquals(
            "https://api.ordotodo.app/api/v1/auth/google?platform=mobile",
            buildMobileOAuthUrl("https://api.ordotodo.app/api/v1/", OAuthProvider.GOOGLE),
        )
        assertEquals(
            "https://api.ordotodo.app/api/v1/auth/github?platform=mobile",
            buildMobileOAuthUrl("https://api.ordotodo.app/api/v1", OAuthProvider.GITHUB),
        )
    }
}
