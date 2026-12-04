package dev.creapolis.ordotodo.data

import dev.creapolis.ordotodo.focus.PomodoroConfig
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class TimerRepositoryTest {

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun decodesTimerSessionPayloadWithType() {
        val raw = """
            {
                "id": "sess-123",
                "taskId": "task-abc",
                "startedAt": "2026-11-10T15:00:00Z",
                "totalPauseTime": 30,
                "isPaused": false,
                "type": "WORK",
                "duration": 25
            }
        """.trimIndent()
        val payload = json.decodeFromString<TimerSessionPayload>(raw)
        assertEquals("sess-123", payload.id)
        assertEquals("task-abc", payload.taskId)
        assertEquals("WORK", payload.type)
        // Backend serializes TimeSession.props as `duration` (planned minutes).
        assertEquals(25, payload.durationMinutes)
    }

    @Test
    fun decodesSwitchTaskResponse() {
        val raw = """
            {
                "sessionId": "sess-123",
                "previousTaskId": "task-old",
                "newTaskId": "task-new",
                "switchedAt": "2026-11-10T15:15:00Z"
            }
        """.trimIndent()
        val response = json.decodeFromString<SwitchTaskResponse>(raw)
        assertEquals("sess-123", response.sessionId)
        assertEquals("task-old", response.previousTaskId)
        assertEquals("task-new", response.newTaskId)
    }

    @Test
    fun decodesTimerStatsResponse() {
        // Real backend field names (GET /timers/stats response).
        val raw = """
            {
                "totalSessions": 5,
                "totalWorkSessions": 4,
                "totalBreakSessions": 1,
                "totalMinutesWorked": 100,
                "totalPauseMinutes": 10,
                "pomodorosCompleted": 4,
                "avgSessionDuration": 25,
                "avgFocusScore": 0.92,
                "totalPauses": 7,
                "avgPausesPerSession": 1,
                "completionRate": 0.8
            }
        """.trimIndent()
        val stats = json.decodeFromString<TimerStatsResponse>(raw)
        assertEquals(100, stats.totalMinutesWorked)
        assertEquals(100, stats.totalWorkMinutes)
        assertEquals(4, stats.pomodorosCompleted)
        assertEquals(4, stats.completedPomodoros)
        assertEquals(25, stats.avgSessionDuration)
        assertEquals(0.92, stats.avgFocusScore, 0.001)
    }

    @Test
    fun mapsUserPreferencesToPomodoroConfig() {
        val config = PomodoroConfig(
            workDurationMinutes = 30,
            shortBreakMinutes = 6,
            longBreakMinutes = 20,
            pomodorosUntilLongBreak = 3,
        )
        assertEquals(30, config.workDurationMinutes)
        assertEquals(6, config.shortBreakMinutes)
        assertEquals(20, config.longBreakMinutes)
        assertEquals(3, config.pomodorosUntilLongBreak)
    }

    /** B3-1: local-day stats range in UTC — no raw `+` in the query. */
    @Test
    fun statsRangeCoversLocalDayInUtc() {
        val zone = ZoneId.of("Europe/Madrid")
        val (start, end) = statsRangeUtc("2026-12-04", zone)
        assertTrue(start.startsWith("2026-12-03T23:00:00Z"))
        assertTrue(end.startsWith("2026-12-04T23:00:00Z"))
        // No `+` ever reaches the query string (OkHttp does not encode it).
        assertFalse(start.contains("+"))
        assertFalse(end.contains("+"))
    }
}
