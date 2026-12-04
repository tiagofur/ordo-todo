package dev.creapolis.ordotodo.tasks

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MediumTopAppBar
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.creapolis.ordotodo.R
import dev.creapolis.ordotodo.data.NativeProject
import dev.creapolis.ordotodo.data.QuickResult
import dev.creapolis.ordotodo.data.shouldSearchServer
import dev.creapolis.ordotodo.hoy.HoyViewModel
import dev.creapolis.ordotodo.hoy.TaskRow

private enum class TasksFilter {
    UPCOMING,
    UNDATED,
    PROJECTS,
}

/** Preset palette for new/edited projects (same family as task tags). */
private val PROJECT_COLORS =
    listOf(
        "#EF4444", "#F97316", "#F59E0B", "#10B981", "#06B6D4",
        "#3B82F6", "#6366F1", "#8B5CF6", "#EC4899", "#6B7280",
    )

/** Create-or-edit dialog state for a project (project == null → create). */
private data class ProjectDialogState(
    val project: NativeProject?,
    val name: String,
    val color: String,
)

/**
 * Tareas tab (F3b): Próximas · Sin fecha · Proyectos with search.
 * Rows and detail come from the Hoy machinery ([TaskRow] + shared
 * [HoyViewModel.openDetail]); the shell hosts the detail overlay.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun TasksScreen(tasksViewModel: TasksViewModel, hoyViewModel: HoyViewModel) {
    val state by tasksViewModel.state.collectAsState()
    val refreshing by tasksViewModel.refreshing.collectAsState()
    val query by tasksViewModel.query.collectAsState()
    val serverResults by tasksViewModel.serverResults.collectAsState()
    val searching by tasksViewModel.searching.collectAsState()
    val projectFilter by tasksViewModel.projectFilter.collectAsState()
    val projects by tasksViewModel.projects.collectAsState()
    val snackbar = remember { SnackbarHostState() }
    val doneText = stringResource(R.string.today_marked_done)
    val pendingText = stringResource(R.string.today_marked_pending)
    val errorText = stringResource(R.string.auth_error_network)
    val pendingSyncText = stringResource(R.string.today_pending_sync)
    var filter by remember { mutableStateOf(TasksFilter.UPCOMING) }
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()

    // Project manager (B3): workspace pick, create/edit/archive.
    val workspaces by tasksViewModel.workspaces.collectAsState()
    val activeWorkspaceId by tasksViewModel.activeWorkspaceId.collectAsState()
    val projectBusy by tasksViewModel.projectBusy.collectAsState()
    var projectMenuFor by remember { mutableStateOf<NativeProject?>(null) }
    var projectDialog by remember { mutableStateOf<ProjectDialogState?>(null) }
    var showArchived by remember { mutableStateOf(false) }
    var workspaceMenuOpen by remember { mutableStateOf(false) }
    var showCreateWorkspace by remember { mutableStateOf(false) }
    val wsId = activeWorkspaceId
    val activeProjectList = remember(projects, wsId) { activeProjects(projects, wsId) }
    val archivedProjectList = remember(projects, wsId) { archivedProjects(projects, wsId) }

    LaunchedEffect(tasksViewModel) {
        tasksViewModel.events.collect { snack ->
            val text =
                when (snack.message) {
                    R.string.today_marked_pending -> pendingText
                    R.string.today_pending_sync -> pendingSyncText
                    R.string.auth_error_network -> errorText
                    else -> doneText
                }
            snackbar.showSnackbar(message = text)
        }
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            // Capture from Tareas too: the sheet lives on the shell (B2).
            FloatingActionButton(onClick = { hoyViewModel.requestCapture("") }) {
                Icon(
                    imageVector = Icons.Default.Add,
                    contentDescription = stringResource(R.string.actions_add_task),
                )
            }
        },
        topBar = {
            MediumTopAppBar(
                title = {
                    Text(
                        text = stringResource(R.string.tasks_title),
                        style = MaterialTheme.typography.headlineSmall,
                    )
                },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner).padding(horizontal = 16.dp)) {
            OutlinedTextField(
                value = query,
                onValueChange = tasksViewModel::setQuery,
                placeholder = { Text(stringResource(R.string.tasks_search_hint)) },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { tasksViewModel.setQuery("") }) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                },
                shape = CircleShape,
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(12.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                SegmentedButton(
                    selected = filter == TasksFilter.UPCOMING,
                    onClick = {
                        filter = TasksFilter.UPCOMING
                        // A project pick under Proyectos used to leak into the
                        // other segments as a silent filter.
                        if (projectFilter != null) tasksViewModel.setProject(null)
                    },
                    shape = SegmentedButtonDefaults.itemShape(index = 0, count = 3),
                ) {
                    Text(stringResource(R.string.tasks_upcoming))
                }
                SegmentedButton(
                    selected = filter == TasksFilter.UNDATED,
                    onClick = {
                        filter = TasksFilter.UNDATED
                        if (projectFilter != null) tasksViewModel.setProject(null)
                    },
                    shape = SegmentedButtonDefaults.itemShape(index = 1, count = 3),
                ) {
                    Text(stringResource(R.string.tasks_undated))
                }
                SegmentedButton(
                    selected = filter == TasksFilter.PROJECTS,
                    onClick = { filter = TasksFilter.PROJECTS },
                    shape = SegmentedButtonDefaults.itemShape(index = 2, count = 3),
                ) {
                    Text(stringResource(R.string.tasks_projects))
                }
            }
            Spacer(Modifier.height(8.dp))
            when (val current = state) {
                is TasksUiState.Loading -> {
                    Column(
                        Modifier.fillMaxWidth().padding(vertical = 48.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        CircularProgressIndicator()
                    }
                }
                is TasksUiState.Offline -> {
                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp)) {
                        Text(
                            text = errorText,
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        Spacer(Modifier.height(16.dp))
                        Button(onClick = tasksViewModel::refresh) {
                            Text(stringResource(R.string.today_empty_retry))
                        }
                    }
                }
                is TasksUiState.Content -> {
                    val visible =
                        when (filter) {
                            TasksFilter.UPCOMING ->
                                current.sections.filter { it.kind == TasksSectionKind.UPCOMING }
                            TasksFilter.UNDATED ->
                                current.sections.filter { it.kind == TasksSectionKind.UNDATED }
                            TasksFilter.PROJECTS -> current.sections
                        }
                    PullToRefreshBox(
                        isRefreshing = refreshing,
                        onRefresh = tasksViewModel::pullToRefresh,
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (filter == TasksFilter.PROJECTS) {
                                item(key = "project-manager") {
                                    Column {
                                        // Workspace context + project creation (B3).
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Box {
                                                FilterChip(
                                                    selected = true,
                                                    onClick = { workspaceMenuOpen = true },
                                                    label = {
                                                        Text(
                                                            workspaces
                                                                .firstOrNull {
                                                                    it.id == activeWorkspaceId
                                                                }?.name
                                                                ?: stringResource(
                                                                    R.string.projects_workspace,
                                                                ),
                                                            maxLines = 1,
                                                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                                            modifier = Modifier.padding(end = 4.dp),
                                                        )
                                                    },
                                                )
                                                DropdownMenu(
                                                    expanded = workspaceMenuOpen,
                                                    onDismissRequest = { workspaceMenuOpen = false },
                                                ) {
                                                    workspaces.forEach { workspace ->
                                                        DropdownMenuItem(
                                                            text = { Text(workspace.name) },
                                                            leadingIcon = {
                                                                if (workspace.id == activeWorkspaceId) {
                                                                    Icon(
                                                                        imageVector = Icons.Default.Check,
                                                                        contentDescription = null,
                                                                        modifier = Modifier.size(16.dp),
                                                                    )
                                                                }
                                                            },
                                                            onClick = {
                                                                tasksViewModel.setActiveWorkspace(workspace.id)
                                                                workspaceMenuOpen = false
                                                            },
                                                        )
                                                    }
                                                    HorizontalDivider()
                                                    DropdownMenuItem(
                                                        text = {
                                                            Text(stringResource(R.string.projects_create_workspace))
                                                        },
                                                        onClick = {
                                                            workspaceMenuOpen = false
                                                            showCreateWorkspace = true
                                                        },
                                                    )
                                                }
                                            }
                                            Spacer(Modifier.weight(1f))
                                            TextButton(
                                                onClick = {
                                                    projectDialog =
                                                        ProjectDialogState(
                                                            project = null,
                                                            name = "",
                                                            color = PROJECT_COLORS.first(),
                                                        )
                                                },
                                                enabled = workspaces.isNotEmpty() && !projectBusy,
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Default.Add,
                                                    contentDescription = null,
                                                    modifier = Modifier.size(16.dp),
                                                )
                                                Spacer(Modifier.width(4.dp))
                                                Text(stringResource(R.string.projects_new))
                                            }
                                        }

                                        if (workspaces.isEmpty()) {
                                            // New account: no workspace yet — a
                                            // project needs one to exist (B3).
                                            Spacer(Modifier.height(8.dp))
                                            Card(
                                                shape = CircleShape,
                                                colors = androidx.compose.material3.CardDefaults.cardColors(
                                                    containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
                                                ),
                                                modifier = Modifier.fillMaxWidth(),
                                            ) {
                                                TextButton(
                                                    onClick = { showCreateWorkspace = true },
                                                    modifier = Modifier.fillMaxWidth(),
                                                ) {
                                                    Text(stringResource(R.string.projects_create_workspace))
                                                }
                                            }
                                        }

                                        Spacer(Modifier.height(8.dp))
                                        androidx.compose.foundation.lazy.LazyRow(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            item(key = "all") {
                                                FilterChip(
                                                    selected = projectFilter == null,
                                                    onClick = { tasksViewModel.setProject(null) },
                                                    label = { Text(stringResource(R.string.tasks_all_projects)) },
                                                )
                                            }
                                            items(activeProjectList, key = { "proj-${it.id}" }) { project ->
                                                Box {
                                                    ProjectChip(
                                                        project = project,
                                                        selected = projectFilter == project.id,
                                                        onClick = { tasksViewModel.setProject(project.id) },
                                                        onLongClick = { projectMenuFor = project },
                                                    )
                                                    ProjectChipMenu(
                                                        project = project,
                                                        expanded = projectMenuFor?.id == project.id,
                                                        onDismiss = { projectMenuFor = null },
                                                        onRename = {
                                                            projectDialog =
                                                                ProjectDialogState(
                                                                    project = project,
                                                                    name = project.name,
                                                                    color = project.color ?: PROJECT_COLORS.first(),
                                                                )
                                                            projectMenuFor = null
                                                        },
                                                        onArchive = {
                                                            tasksViewModel.toggleArchiveProject(project.id)
                                                            projectMenuFor = null
                                                        },
                                                    )
                                                }
                                            }
                                        }
                                        if (activeProjectList.isEmpty() && workspaces.isNotEmpty()) {
                                            Spacer(Modifier.height(4.dp))
                                            Text(
                                                text = stringResource(R.string.projects_empty_hint),
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }

                                        // Archived projects: one tap away, never gone.
                                        if (archivedProjectList.isNotEmpty()) {
                                            Spacer(Modifier.height(8.dp))
                                            TextButton(onClick = { showArchived = !showArchived }) {
                                                Text(
                                                    stringResource(
                                                        R.string.projects_archived_section,
                                                        archivedProjectList.size,
                                                    ),
                                                )
                                            }
                                            if (showArchived) {
                                                androidx.compose.foundation.lazy.LazyRow(
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                ) {
                                                    items(archivedProjectList, key = { "arch-${it.id}" }) { project ->
                                                        Box {
                                                            ProjectChip(
                                                                project = project,
                                                                selected = false,
                                                                onClick = {},
                                                                onLongClick = { projectMenuFor = project },
                                                            )
                                                            ProjectChipMenu(
                                                                project = project,
                                                                expanded = projectMenuFor?.id == project.id,
                                                                onDismiss = { projectMenuFor = null },
                                                                onRename = {
                                                                    projectDialog =
                                                                        ProjectDialogState(
                                                                            project = project,
                                                                            name = project.name,
                                                                            color = project.color
                                                                                ?: PROJECT_COLORS.first(),
                                                                        )
                                                                    projectMenuFor = null
                                                                },
                                                                onArchive = {
                                                                    tasksViewModel.toggleArchiveProject(project.id)
                                                                    projectMenuFor = null
                                                                },
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            if (visible.flatMap { it.tasks }.isEmpty()) {
                                item(key = "empty") {
                                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp)) {
                                        Text(
                                            text = stringResource(R.string.tasks_empty),
                                            style = MaterialTheme.typography.titleLarge,
                                        )
                                    }
                                }
                            }
                            for (section in visible) {
                                if (section.tasks.isEmpty()) continue
                                item(key = "header-${section.kind}") {
                                    Text(
                                        text =
                                            when (section.kind) {
                                                TasksSectionKind.UPCOMING ->
                                                    stringResource(R.string.tasks_upcoming)
                                                TasksSectionKind.UNDATED ->
                                                    stringResource(R.string.tasks_undated)
                                                TasksSectionKind.DONE ->
                                                    stringResource(R.string.today_sections_done, section.tasks.size)
                                            },
                                        style = MaterialTheme.typography.labelLarge,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(top = 12.dp, bottom = 2.dp),
                                    )
                                }
                                items(section.tasks, key = { "task-${it.id}" }) { task ->
                                    TaskRow(
                                        task = task,
                                        onToggle = tasksViewModel::toggle,
                                        onOpen = hoyViewModel::openDetail,
                                        onRescheduleTomorrow = hoyViewModel::rescheduleTaskToTomorrow,
                                        onChangePriority = hoyViewModel::updateTaskPriority,
                                        onMoveProject = hoyViewModel::moveTaskToProject,
                                        onDelete = hoyViewModel::deleteTaskWithUndo,
                                        projects = projects,
                                    )
                                }
                            }
                            if (shouldSearchServer(query)) {
                                item(key = "header-server") {
                                    Text(
                                        text = stringResource(R.string.tasks_server_title),
                                        style = MaterialTheme.typography.labelLarge,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(top = 12.dp, bottom = 2.dp),
                                    )
                                }
                                if (searching) {
                                    item(key = "server-loading") {
                                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                                    }
                                } else if (serverResults.isEmpty()) {
                                    item(key = "server-empty") {
                                        Text(
                                            text = stringResource(R.string.tasks_server_empty),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.padding(vertical = 4.dp),
                                        )
                                    }
                                } else {
                                    items(serverResults, key = { "server-${it.id}" }) { hit ->
                                        ServerHitRow(
                                            hit = hit,
                                            onClick = {
                                                tasksViewModel.openServerResult(
                                                    hit,
                                                    hoyViewModel::openDetail,
                                                )
                                            },
                                        )
                                    }
                                }
                            }
                            if (current.isOffline) {
                                item(key = "offline-note") {
                                    Text(
                                        text = stringResource(R.string.tasks_offline),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(vertical = 8.dp),
                                    )
                                }
                            }
                            item { Spacer(Modifier.height(24.dp)) }
                        }
                    }
                }
            }
        }
    }

    // Project + workspace dialogs (B3), hosted at tab level.
    projectDialog?.let { dialog ->
        ProjectDialog(
            state = dialog,
            busy = projectBusy,
            onConfirm = { name, color ->
                val editing = dialog.project
                if (editing == null) {
                    tasksViewModel.createProject(name, color)
                } else {
                    tasksViewModel.updateProject(editing.id, name, color)
                }
                projectDialog = null
            },
            onDismiss = { projectDialog = null },
        )
    }
    if (showCreateWorkspace) {
        CreateWorkspaceDialog(
            busy = projectBusy,
            onConfirm = {
                tasksViewModel.createWorkspace(it)
                showCreateWorkspace = false
            },
            onDismiss = { showCreateWorkspace = false },
        )
    }
}

/** One server-wide hit: tasks open the detail, projects become the tab filter. */
@Composable
private fun ServerHitRow(hit: QuickResult, onClick: () -> Unit) {
    val isProject = hit.type == "project"
    ListItem(
        headlineContent = { Text(hit.title) },
        supportingContent = { hit.subtitle?.let { Text(it) } },
        leadingContent = {
            Icon(
                imageVector = if (isProject) Icons.Default.Info else Icons.Default.CheckCircle,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        },
        modifier = Modifier.clickable(onClick = onClick),
    )
}

/** Long-press menu on a project chip: rename or (un)archive (B3). */
@Composable
private fun ProjectChipMenu(
    project: NativeProject,
    expanded: Boolean,
    onDismiss: () -> Unit,
    onRename: () -> Unit,
    onArchive: () -> Unit,
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        DropdownMenuItem(
            text = { Text(stringResource(R.string.projects_rename)) },
            onClick = {
                onDismiss()
                onRename()
            },
        )
        DropdownMenuItem(
            text = {
                Text(
                    stringResource(
                        if (project.archived) R.string.projects_unarchive else R.string.projects_archive,
                    ),
                )
            },
            onClick = {
                onDismiss()
                onArchive()
            },
        )
    }
}

/**
 * FilterChip look with a real long-press: FilterChip's own clickable swallows
 * parent gestures, so the manager menu needs a chip that owns both actions.
 */
@Composable
private fun ProjectChip(
    project: NativeProject,
    selected: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
) {
    androidx.compose.material3.Surface(
        shape = RoundedCornerShape(8.dp),
        color =
            if (selected) MaterialTheme.colorScheme.secondaryContainer
            else MaterialTheme.colorScheme.surface,
        border = androidx.compose.foundation.BorderStroke(
            1.dp,
            if (selected) MaterialTheme.colorScheme.primary
            else MaterialTheme.colorScheme.outlineVariant,
        ),
        modifier = Modifier.combinedClickable(
            onClick = onClick,
            onLongClick = onLongClick,
        ),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 9.dp, bottom = 9.dp),
        ) {
            project.color?.let { hex ->
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(parseHexColor(hex)),
                )
                Spacer(Modifier.width(6.dp))
            }
            Text(
                text = project.name,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.padding(end = 4.dp),
            )
        }
    }
}

/** Create-or-edit project dialog: name + compact color palette (B3). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectDialog(
    state: ProjectDialogState,
    busy: Boolean,
    onConfirm: (name: String, color: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember { mutableStateOf(state.name) }
    var color by remember { mutableStateOf(state.color) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = {
            Text(
                stringResource(
                    if (state.project == null) R.string.projects_new else R.string.projects_rename,
                ),
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text(stringResource(R.string.projects_name)) },
                    singleLine = true,
                    enabled = !busy,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (hex in PROJECT_COLORS) {
                        val picked = color == hex
                        Box(
                            modifier = Modifier
                                .size(28.dp)
                                .clip(CircleShape)
                                .background(parseHexColor(hex))
                                .clip(CircleShape)
                                .clickable { color = hex },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (picked) {
                                Icon(
                                    imageVector = Icons.Default.Check,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.surface,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onConfirm(name.trim(), color)
                },
                enabled = !busy && name.isNotBlank(),
            ) {
                Text(stringResource(R.string.actions_save))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) {
                Text(stringResource(R.string.actions_cancel))
            }
        },
    )
}

@Composable
private fun CreateWorkspaceDialog(
    busy: Boolean,
    onConfirm: (name: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(stringResource(R.string.projects_create_workspace)) },
        text = {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text(stringResource(R.string.projects_workspace)) },
                singleLine = true,
                enabled = !busy,
            )
        },
        confirmButton = {
            Button(onClick = { onConfirm(name.trim()) }, enabled = !busy && name.isNotBlank()) {
                Text(stringResource(R.string.actions_save))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) {
                Text(stringResource(R.string.actions_cancel))
            }
        },
    )
}

private fun parseHexColor(hex: String): Color =
    try {
        Color(android.graphics.Color.parseColor(hex))
    } catch (_: IllegalArgumentException) {
        Color(0xFF6B7280)
    }
