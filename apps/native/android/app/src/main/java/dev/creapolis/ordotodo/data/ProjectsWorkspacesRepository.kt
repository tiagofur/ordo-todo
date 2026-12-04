package dev.creapolis.ordotodo.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Project mutations (B3): create, rename/re-color, archive toggle. Listing
 * stays on [TasksRepository.projects] (`GET /projects/all`, non-deleted
 * including archived) so pickers and the manager share one source.
 */
class ProjectsRepository(
    private val api: ApiClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    /** Backend `CreateProjectDto`: name + workspaceId required. */
    suspend fun create(
        name: String,
        workspaceId: String,
        color: String? = null,
    ): NativeProject {
        val body =
            buildJsonObject {
                put("name", name.trim())
                put("workspaceId", workspaceId)
                if (color != null) put("color", color)
            }
        return json.decodeFromString(api.post("/projects", encode(body)))
    }

    /** Backend `UpdateProjectDto`: partial; only sent keys change. Route is PUT. */
    suspend fun update(
        id: String,
        name: String? = null,
        color: String? = null,
    ): NativeProject {
        val body =
            buildJsonObject {
                if (name != null) put("name", name.trim())
                if (color != null) put("color", color)
            }
        return json.decodeFromString(api.put("/projects/$id", encode(body)))
    }

    /** Server-side toggle (`PATCH /projects/:id/archive`, no body). */
    suspend fun toggleArchive(id: String): NativeProject =
        json.decodeFromString(api.patch("/projects/$id/archive", ""))

    private fun encode(body: JsonObject): String =
        json.encodeToString(JsonObject.serializer(), body)
}

@Serializable
data class WorkspaceInfo(
    val id: String,
    val name: String,
    val slug: String = "",
    val color: String? = null,
    val icon: String? = null,
    val ownerId: String = "",
    val isArchived: Boolean = false,
    val stats: WorkspaceStats = WorkspaceStats(),
)

@Serializable
data class WorkspaceStats(
    val projectCount: Int = 0,
    val taskCount: Int = 0,
    val memberCount: Int = 0,
)

/** Workspace listing + creation (`GET/POST /workspaces`). */
class WorkspacesRepository(
    private val api: ApiClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    suspend fun all(): List<WorkspaceInfo> =
        json.decodeFromString(
            ListSerializer(WorkspaceInfo.serializer()),
            api.get("/workspaces"),
        )

    /** FREE plan allows one workspace; a 4xx/402 surfaces through [ApiException]. */
    suspend fun create(name: String): WorkspaceInfo {
        val body =
            buildJsonObject {
                put("name", name.trim())
            }
        return json.decodeFromString(api.post("/workspaces", json.encodeToString(JsonObject.serializer(), body)))
    }
}

/** True when the API rejected the call for the workspace plan (HTTP 402). */
fun isPlanLimitError(e: Exception): Boolean = e is ApiException && e.status == 402
