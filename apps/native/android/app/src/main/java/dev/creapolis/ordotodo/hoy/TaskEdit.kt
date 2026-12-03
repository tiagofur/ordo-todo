package dev.creapolis.ordotodo.hoy

import dev.creapolis.ordotodo.data.NativeProject
import dev.creapolis.ordotodo.data.RecurrenceConfig
import dev.creapolis.ordotodo.data.SubtaskItem
import dev.creapolis.ordotodo.data.TaskComment
import dev.creapolis.ordotodo.data.TaskDetailResponse
import dev.creapolis.ordotodo.data.TaskTag
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Editable copy of a task. Date fields hold `yyyy-MM-dd` or blank;
 * `projectId = null` means express (no project).
 */
data class EditedTask(
    val title: String,
    val description: String,
    val scheduledDate: String,
    val scheduledTime: String,
    val dueDate: String,
    val priority: String,
    val projectId: String?,
    val estimatedMinutes: Int? = null,
    val recurrence: RecurrenceConfig? = null,
)

data class TaskEditState(
    val taskId: String,
    val loading: Boolean = true,
    val loadError: Boolean = false,
    val original: TaskDetailResponse? = null,
    /** Snapshot of a still-offline local capture; dirty diffs against it (no server original). */
    val localBaseline: EditedTask? = null,
    val title: String = "",
    val description: String = "",
    val scheduledDate: String = "",
    val scheduledTime: String = "",
    val dueDate: String = "",
    val priority: String = "MEDIUM",
    val projectId: String? = null,
    val estimatedMinutes: Int? = null,
    val recurrence: RecurrenceConfig? = null,
    val subTasks: List<SubtaskItem> = emptyList(),
    val tags: List<TaskTag> = emptyList(),
    val comments: List<TaskComment> = emptyList(),
    val saving: Boolean = false,
    val deleting: Boolean = false,
) {
    fun edited(): EditedTask =
        EditedTask(
            title = title,
            description = description,
            scheduledDate = scheduledDate,
            scheduledTime = scheduledTime,
            dueDate = dueDate,
            priority = priority,
            projectId = projectId,
            estimatedMinutes = estimatedMinutes,
            recurrence = recurrence,
        )
}

/**
 * Rules the simplified mobile editor cannot represent honestly (interval
 * > 1, day-of-month). The detail screen renders them read-only with a web
 * link instead of pretending they are "None" (B2, mirrors iOS ODD 053).
 */
fun isAdvancedRecurrence(recurrence: RecurrenceConfig?): Boolean =
    recurrence != null && (recurrence.interval > 1 || recurrence.dayOfMonth != null)

/**
 * Project hint (`#tag`) to id, mirroring the web quick-add: exact slug
 * first, then name-contains, case-insensitive. No match (or no hint)
 * means express — never a fallback project (ODD 021).
 */
fun resolveProjectId(hint: String?, projects: List<NativeProject>): String? {
    val needle = hint?.trim()?.lowercase().orEmpty()
    if (needle.isEmpty()) return null
    projects.firstOrNull { it.slug.lowercase() == needle }?.let { return it.id }
    return projects.firstOrNull { it.name.lowercase().contains(needle) }?.id
}

private fun datePart(iso: String?): String = iso?.substringBefore('T').orEmpty()

/**
 * Diff for `PATCH /tasks/:id`: only changed fields, so absent means
 * "leave it" per the backend contract. Blank date/time/project clear
 * the field with explicit null; priority always carries a value.
 * Returns null when nothing changed.
 */
fun buildTaskPatch(original: TaskDetailResponse, edited: EditedTask): JsonObject? {
    var changed = false
    val body =
        buildJsonObject {
            if (edited.title != original.title) {
                put("title", edited.title)
                changed = true
            }
            if (edited.description != original.description.orEmpty()) {
                put("description", edited.description)
                changed = true
            }
            if (edited.scheduledDate != datePart(original.scheduledDate)) {
                if (edited.scheduledDate.isBlank()) put("scheduledDate", JsonNull)
                else put("scheduledDate", edited.scheduledDate)
                changed = true
            }
            if (edited.scheduledTime != original.scheduledTime.orEmpty()) {
                if (edited.scheduledTime.isBlank()) put("scheduledTime", JsonNull)
                else put("scheduledTime", edited.scheduledTime)
                changed = true
            }
            if (edited.dueDate != datePart(original.dueDate)) {
                if (edited.dueDate.isBlank()) put("dueDate", JsonNull)
                else put("dueDate", edited.dueDate)
                changed = true
            }
            if (edited.priority != original.priority) {
                put("priority", edited.priority)
                changed = true
            }
            val originalProject = original.projectId ?: original.project?.id
            if (edited.projectId != originalProject) {
                if (edited.projectId == null) put("projectId", JsonNull)
                else put("projectId", edited.projectId)
                changed = true
            }
            if (edited.estimatedMinutes != original.estimatedMinutes) {
                if (edited.estimatedMinutes == null) put("estimatedMinutes", JsonNull)
                else put("estimatedMinutes", edited.estimatedMinutes)
                changed = true
            }
            if (edited.recurrence != original.recurrence) {
                if (edited.recurrence == null) {
                    put("recurrence", JsonNull)
                } else {
                    put(
                        "recurrence",
                        buildJsonObject {
                            put("pattern", edited.recurrence.pattern)
                            put("interval", edited.recurrence.interval)
                            edited.recurrence.daysOfWeek?.let { days ->
                                put("daysOfWeek", JsonArray(days.map { JsonPrimitive(it) }))
                            }
                            edited.recurrence.dayOfMonth?.let { put("dayOfMonth", it) }
                        },
                    )
                }
                changed = true
            }
        }
    return if (changed) body else null
}
