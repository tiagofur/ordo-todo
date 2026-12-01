package dev.creapolis.ordotodo.capture

import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

enum class OAuthProvider(val path: String) {
    GOOGLE("google"),
    GITHUB("github"),
}

sealed class OrdoDeepLink {
    data class OAuthTokens(val accessToken: String, val refreshToken: String) : OrdoDeepLink()

    data class OAuthError(val reason: String) : OrdoDeepLink()

    data object Capture : OrdoDeepLink()

    data object Today : OrdoDeepLink()

    data object Tasks : OrdoDeepLink()

    data object Habits : OrdoDeepLink()

    data object Focus : OrdoDeepLink()
}

fun buildMobileOAuthUrl(apiBaseUrl: String, provider: OAuthProvider): String =
    "${apiBaseUrl.trimEnd('/')}/auth/${provider.path}?platform=mobile"

/**
 * Pure JVM parser for `ordo://` deep links (navigation + OAuth callback).
 *
 * Security (ODD 026 D5): ONLY `ordo://auth/callback` is allowed to deliver
 * OAuth tokens. Any other host/path carrying `access_token` is ignored so an
 * arbitrary deep link cannot perform session fixation.
 */
fun parseOrdoDeepLink(rawUrl: String?): OrdoDeepLink? {
    val trimmed = rawUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
    if (!uri.scheme.equals("ordo", ignoreCase = true)) return null

    val host = uri.host?.lowercase() ?: return null
    val path = (uri.rawPath ?: "").trimEnd('/')

    if (host == "auth") {
        if (path != "/callback") return null
        val params = parseQueryParams(uri.rawQuery)
        val error = params["error"]?.takeIf { it.isNotBlank() }
        if (error != null) return OrdoDeepLink.OAuthError(error)
        val access = params["access_token"]?.takeIf { it.isNotBlank() }
        val refresh = params["refresh_token"]?.takeIf { it.isNotBlank() }
        return if (access != null && refresh != null) {
            OrdoDeepLink.OAuthTokens(accessToken = access, refreshToken = refresh)
        } else {
            OrdoDeepLink.OAuthError("missing_tokens")
        }
    }

    return when (host) {
        "captura" -> OrdoDeepLink.Capture
        "hoy" -> OrdoDeepLink.Today
        "tareas" -> OrdoDeepLink.Tasks
        "habitos" -> OrdoDeepLink.Habits
        "foco" -> OrdoDeepLink.Focus
        else -> null
    }
}

private fun parseQueryParams(rawQuery: String?): Map<String, String> {
    if (rawQuery.isNullOrBlank()) return emptyMap()
    val out = LinkedHashMap<String, String>()
    for (pair in rawQuery.split('&')) {
        if (pair.isEmpty()) continue
        val eq = pair.indexOf('=')
        val rawKey = if (eq >= 0) pair.substring(0, eq) else pair
        val rawVal = if (eq >= 0) pair.substring(eq + 1) else ""
        val key = decodePart(rawKey) ?: continue
        val value = decodePart(rawVal) ?: ""
        out[key] = value
    }
    return out
}

private fun decodePart(part: String): String? =
    runCatching { URLDecoder.decode(part, StandardCharsets.UTF_8.name()) }.getOrNull()
