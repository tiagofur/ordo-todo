package dev.creapolis.ordotodo.data

import android.content.Context
import dev.creapolis.ordotodo.focus.FocusAlarms
import dev.creapolis.ordotodo.focus.FocusNotifications
import dev.creapolis.ordotodo.focus.FocusService
import dev.creapolis.ordotodo.focus.FocusStore
import dev.creapolis.ordotodo.reminders.HabitReminders
import dev.creapolis.ordotodo.reminders.TaskReminders
import dev.creapolis.ordotodo.widget.refreshOrdoWidget

/**
 * Full local wipe on sign-out / account deletion. Session-only clearing used
 * to leak the previous user's cached day, queued outbox ops, active focus
 * session, reminders, alarms and widget snapshot to the next login.
 */
suspend fun clearAccountData(context: Context) {
    val app = context.applicationContext
    val session = SessionStore.from(app)
    val day = DayStore.from(app)
    val focusStore = FocusStore.from(app)

    // Cancel alarms and the foreground service while the ids are still known.
    focusStore.load()?.let { FocusAlarms(app).cancel(it.sessionId) }
    FocusService.stop(app)
    FocusNotifications(app).cancelOngoing()
    TaskReminders(app).cancelAll()
    HabitReminders(app).cancelAll()

    day.clearAll()
    focusStore.save(null)
    refreshOrdoWidget(app)
    // Last: the null-token flow flips the shell to AuthScreen.
    session.clear()
}
