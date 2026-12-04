package dev.creapolis.ordotodo.data

import dev.creapolis.ordotodo.focus.PomodoroConfig
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId

/**
 * Wire mirror of the web timer client (timer endpoints).
 * Dates arrive as ISO strings; pauses are seconds (see service).
 */
@Serializable
data class TimerSessionPayload(
    val id: String,
    val taskId: String? = null,
    val startedAt: String,
    val totalPauseTime: Long = 0,
    val currentPauseStart: String? = null,
    val elapsedSeconds: Long = 0,
    val isPaused: Boolean = false,
    val type: String? = null,
    // Planned minutes; the backend serializes TimeSession.props as `duration`.
    @SerialName("duration")
    val durationMinutes: Int? = null,
)

@Serializable
data class SwitchTaskResponse(
    val sessionId: String,
    val previousTaskId: String? = null,
    val newTaskId: String,
    val switchedAt: String,
)

/**
 * Wire mirror of `GET /timers/stats` (real backend field names — the old
 * guessed names decoded to silent zeros forever).
 */
@Serializable
data class TimerStatsResponse(
    val totalSessions: Int = 0,
    val totalWorkSessions: Int = 0,
    val totalBreakSessions: Int = 0,
    val totalMinutesWorked: Int = 0,
    val totalBreakMinutes: Int = 0,
    val pomodorosCompleted: Int = 0,
    val avgSessionDuration: Int = 0,
    val avgFocusScore: Double = 0.0,
    val totalPauses: Int = 0,
    val avgPausesPerSession: Int = 0,
    val totalPauseMinutes: Int = 0,
    val completionRate: Double = 0.0,
) {
    /** Names the UI actually renders (kept stable across wire changes). */
    val totalWorkMinutes: Int get() = totalMinutesWorked
    val completedPomodoros: Int get() = pomodorosCompleted
}

@Serializable
private data class UserPreferencesWire(
    val pomodoroDuration: Int? = null,
    val shortBreakDuration: Int? = null,
    val longBreakDuration: Int? = null,
    val pomodorosUntilLongBreak: Int? = null,
)


/**
 * UTC instants covering the LOCAL day `date`. The endpoint only accepts
 * startDate/endDate (the documented `date` query does not exist → 400) and
 * compares raw instants; a bare YYYY-MM-DD pair collapses to one UTC
 * midnight and matches nothing. UTC (`Z`) output also avoids a raw `+` in
 * the query string, which OkHttp leaves unencoded and the server reads as
 * a space (positive-offset users got 400s).
 */
fun statsRangeUtc(
    date: String,
    zone: ZoneId = ZoneId.systemDefault(),
): Pair<String, String> {
    val day = LocalDate.parse(date)
    val start = day.atStartOfDay(zone).toInstant().toString()
    val end = day.plusDays(1).atStartOfDay(zone).toInstant().toString()
    return start to end
}

class TimerRepository(
    private val api: ApiClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    suspend fun start(
        taskId: String?,
        type: String = "WORK",
        durationMinutes: Int? = null,
    ): TimerSessionPayload {
        val body =
            buildJsonObject {
                put("type", type)
                if (taskId != null) put("taskId", taskId)
                if (durationMinutes != null) put("durationMinutes", durationMinutes)
            }
        return json.decodeFromString(api.post("/timers/start", encode(body)))
    }

    suspend fun pause(): TimerSessionPayload =
        json.decodeFromString(api.post("/timers/pause", "{}"))

    suspend fun resume(pauseStartedAtIso: String): TimerSessionPayload {
        val body = buildJsonObject { put("pauseStartedAt", pauseStartedAtIso) }
        return json.decodeFromString(api.post("/timers/resume", encode(body)))
    }

    suspend fun stop(completed: Boolean) {
        val body = buildJsonObject { put("wasCompleted", completed) }
        api.post("/timers/stop", encode(body))
    }

    suspend fun switchTask(taskId: String): SwitchTaskResponse {
        val body = buildJsonObject { put("taskId", taskId) }
        return json.decodeFromString(api.post("/timers/switch-task", encode(body)))
    }

    suspend fun stats(date: String): TimerStatsResponse {
        val (start, end) = statsRangeUtc(date)
        val text = api.get("/timers/stats?startDate=$start&endDate=$end")
        if (text.isBlank()) return TimerStatsResponse()
        return json.decodeFromString(text)
    }

    suspend fun getPreferences(): PomodoroConfig {
        return try {
            val text = api.get("/users/me/preferences")
            if (text.isBlank()) return PomodoroConfig()
            val prefs = json.decodeFromString<UserPreferencesWire>(text)
            PomodoroConfig(
                workDurationMinutes = prefs.pomodoroDuration ?: 25,
                shortBreakMinutes = prefs.shortBreakDuration ?: 5,
                longBreakMinutes = prefs.longBreakDuration ?: 15,
                pomodorosUntilLongBreak = prefs.pomodorosUntilLongBreak ?: 4,
            )
        } catch (_: Exception) {
            PomodoroConfig()
        }
    }

    /**
     * The backend answers 200 + `null` with no session; anything else
     * non-2xx still throws through [ApiClient].
     */
    suspend fun active(): TimerSessionPayload? {
        val text = api.get("/timers/active")
        if (text.isBlank()) return null
        return json.decodeFromString<TimerSessionPayload?>(text)
    }

    private fun encode(body: JsonObject): String =
        json.encodeToString(JsonObject.serializer(), body)
}
