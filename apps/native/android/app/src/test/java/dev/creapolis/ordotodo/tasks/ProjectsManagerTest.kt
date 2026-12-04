package dev.creapolis.ordotodo.tasks

import dev.creapolis.ordotodo.data.ApiException
import dev.creapolis.ordotodo.data.NativeProject
import dev.creapolis.ordotodo.data.WorkspaceInfo
import dev.creapolis.ordotodo.data.isPlanLimitError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** B3 project manager: workspace split, archive split, plan-limit mapping. */
class ProjectsManagerTest {

    private fun project(id: String, workspaceId: String?, archived: Boolean = false) =
        NativeProject(id = id, name = "P$id", workspaceId = workspaceId, archived = archived)

    private fun workspace(id: String) = WorkspaceInfo(id = id, name = id)

    @Test
    fun activeProjectsFilterArchivedAndWorkspace() {
        val projects = listOf(
            project("p1", "w1"),
            project("p2", "w2"),
            project("p3", "w1", archived = true),
        )
        val active = activeProjects(projects, "w1")
        assertEquals(listOf("p1"), active.map { it.id })
    }

    @Test
    fun archivedProjectsCollectPerWorkspace() {
        val projects = listOf(
            project("p1", "w1"),
            project("p3", "w1", archived = true),
            project("p4", "w2", archived = true),
        )
        val archived = archivedProjects(projects, "w1")
        assertEquals(listOf("p3"), archived.map { it.id })
    }

    @Test
    fun nullWorkspaceShowsEverything() {
        val projects = listOf(
            project("p1", "w1"),
            project("p3", "w1", archived = true),
        )
        assertEquals(listOf("p1"), activeProjects(projects, null).map { it.id })
        assertEquals(listOf("p3"), archivedProjects(projects, null).map { it.id })
    }

    @Test
    fun defaultWorkspacePrefersSavedWhenStillValid() {
        val workspaces = listOf(workspace("w1"), workspace("w2"))
        assertEquals("w2", defaultWorkspaceId(workspaces, "w2"))
    }

    @Test
    fun defaultWorkspaceFallsBackToFirstOnStaleSaved() {
        val workspaces = listOf(workspace("w1"), workspace("w2"))
        assertEquals("w1", defaultWorkspaceId(workspaces, "w9"))
        assertNull(defaultWorkspaceId(emptyList(), "w1"))
        assertEquals("w1", defaultWorkspaceId(workspaces, null))
    }

    @Test
    fun planLimitErrorIsExactly402() {
        assertTrue(isPlanLimitError(ApiException(402, "PLAN_LIMIT_REACHED")))
        assertFalse(isPlanLimitError(ApiException(400, "validation")))
        assertFalse(isPlanLimitError(ApiException(500, "boom")))
    }
}
