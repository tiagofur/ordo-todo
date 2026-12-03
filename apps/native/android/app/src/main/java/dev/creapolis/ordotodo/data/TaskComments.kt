package dev.creapolis.ordotodo.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** A task comment in read-only form (`GET /tasks/:id/comments`). */
data class TaskComment(
    val id: String,
    val content: String,
    val author: String,
    val date: String,
)

@Serializable
private data class CommentAuthor(
    val name: String? = null,
    val email: String = "",
)

@Serializable
private data class CommentPayload(
    val id: String = "",
    val content: String = "",
    val author: CommentAuthor = CommentAuthor(),
    val createdAt: String = "",
)

private val commentsJson = Json { ignoreUnknownKeys = true }

/** Parses task comments; anything unexpected is no comments, never a crash. */
fun parseTaskComments(raw: String): List<TaskComment> =
    try {
        val element = commentsJson.parseToJsonElement(raw)
        val array =
            when {
                element is kotlinx.serialization.json.JsonArray -> element
                element is kotlinx.serialization.json.JsonObject -> return emptyList()
                else -> return emptyList()
            }
        commentsJson.decodeFromJsonElement(
            kotlinx.serialization.builtins.ListSerializer(CommentPayload.serializer()),
            array,
        ).filter { it.id.isNotEmpty() && it.content.isNotEmpty() }
            .map(::toComment)
    } catch (_: Exception) {
        emptyList()
    }

/** Parses one created comment (`POST /comments`); null when unexpected. */
fun parseCreatedComment(raw: String): TaskComment? =
    try {
        val payload = commentsJson.decodeFromString(CommentPayload.serializer(), raw)
        if (payload.id.isNotEmpty() && payload.content.isNotEmpty()) toComment(payload) else null
    } catch (_: Exception) {
        null
    }

private fun toComment(payload: CommentPayload): TaskComment =
    TaskComment(
        id = payload.id,
        content = payload.content,
        author = payload.author.name?.takeIf { name -> name.isNotBlank() } ?: payload.author.email,
        date = payload.createdAt.take(10),
    )
