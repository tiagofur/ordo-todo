package dev.creapolis.ordotodo

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkRequest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.creapolis.ordotodo.auth.AuthScreen
import dev.creapolis.ordotodo.auth.AuthViewModel
import dev.creapolis.ordotodo.data.ApiClient
import dev.creapolis.ordotodo.data.AuthSession
import dev.creapolis.ordotodo.data.DayStore
import dev.creapolis.ordotodo.data.SessionStore
import dev.creapolis.ordotodo.data.HabitsRepository
import dev.creapolis.ordotodo.data.TasksRepository
import dev.creapolis.ordotodo.data.TimerRepository
import dev.creapolis.ordotodo.focus.FocusAlarms
import dev.creapolis.ordotodo.focus.FocusMiniPlayer
import dev.creapolis.ordotodo.focus.FocusNotifications
import dev.creapolis.ordotodo.focus.FocusScreen
import dev.creapolis.ordotodo.focus.FocusStore
import dev.creapolis.ordotodo.focus.FocusSwitchTaskSheet
import dev.creapolis.ordotodo.focus.FocusTaskItem
import dev.creapolis.ordotodo.focus.FocusViewModel
import dev.creapolis.ordotodo.R
import dev.creapolis.ordotodo.habits.HabitSheet
import dev.creapolis.ordotodo.capture.OrdoDeepLink
import dev.creapolis.ordotodo.capture.extractSharedText
import dev.creapolis.ordotodo.capture.parseOrdoDeepLink
import dev.creapolis.ordotodo.habits.HabitsScreen
import dev.creapolis.ordotodo.hoy.CaptureSheet
import dev.creapolis.ordotodo.hoy.HoyScreen
import dev.creapolis.ordotodo.hoy.HoyUiState
import dev.creapolis.ordotodo.hoy.HoyViewModel
import dev.creapolis.ordotodo.reminders.HabitReminders
import dev.creapolis.ordotodo.reminders.TaskReminders
import dev.creapolis.ordotodo.widget.refreshOrdoWidget
import dev.creapolis.ordotodo.hoy.TaskDetailScreen
import dev.creapolis.ordotodo.settings.AppSettings
import dev.creapolis.ordotodo.settings.SettingsLogic
import dev.creapolis.ordotodo.settings.SettingsScreen
import dev.creapolis.ordotodo.tasks.TasksScreen
import dev.creapolis.ordotodo.tasks.TasksViewModel
import dev.creapolis.ordotodo.ui.theme.OrdoTheme
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    companion object {
        /** Keep in sync with shortcuts.xml and the tile (F4a). */
        const val ACTION_CAPTURE = "ordo.action.CAPTURE"
    }

    private val launchIntents = MutableStateFlow<Intent?>(null)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        launchIntents.value = intent
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        val session = SessionStore.from(applicationContext)
        val api = ApiClient(BuildConfig.API_BASE_URL, session)
        val auth = AuthSession(api, session)
        val tasks = TasksRepository(api)
        val habits = HabitsRepository(api)
        val day = DayStore.from(applicationContext)
        val timers = TimerRepository(api)
        val focusStore = FocusStore.from(applicationContext)
        val focusNotifs = FocusNotifications(applicationContext)
        val focusAlarms = FocusAlarms(applicationContext)
        val appSettings = AppSettings.from(applicationContext)

        // Seed external intents (tile, shortcut, share, widget) only on a fresh
        // start: getIntent() returns the ORIGINAL intent after a config change
        // (rotation, font scale), and re-seeding would reopen capture and drop
        // the typed text. ViewModels survive recreation, so nothing is lost.
        if (savedInstanceState == null) launchIntents.value = intent
        setContent {
            // Pre-051 builds stored tokens in plaintext; seal them once (ODD 051 S3).
            LaunchedEffect(session) { session.migrateLegacy() }
            val themeMode by appSettings.themeMode.collectAsStateWithLifecycle(
                initialValue = SettingsLogic.THEME_SYSTEM,
            )
            val dynamicColor by appSettings.dynamicColor.collectAsStateWithLifecycle(initialValue = false)
            OrdoTheme(
                darkTheme = SettingsLogic.resolveDarkTheme(themeMode, isSystemInDarkTheme()),
                dynamicColor = dynamicColor,
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background,
                ) {
                    OrdoRoot(session, auth, tasks, habits, day, timers, focusStore, focusNotifs, focusAlarms, launchIntents, appSettings)
                }
            }
        }
    }
}

@Suppress("UNCHECKED_CAST")
private fun <T : ViewModel> factory(create: () -> T): ViewModelProvider.Factory =
    object : ViewModelProvider.Factory {
        override fun <M : ViewModel> create(modelClass: Class<M>): M = create() as M
    }

/**
 * Signed in when tokens exist. The flow also drives sign-out: a failed
 * refresh clears the store and this root falls back to [AuthScreen].
 */
@Composable
private fun OrdoRoot(
    session: SessionStore,
    auth: AuthSession,
    tasks: TasksRepository,
    habits: HabitsRepository,
    day: DayStore,
    timers: TimerRepository,
    focusStore: FocusStore,
    focusNotifs: FocusNotifications,
    focusAlarms: FocusAlarms,
    launchIntents: MutableStateFlow<Intent?>,
    settings: AppSettings,
) {
    val tokens by session.tokens.collectAsStateWithLifecycle(initialValue = null)
    var ready by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        session.tokens.first()
        ready = true
    }
    if (!ready) {
        Box(Modifier.fillMaxSize())
        return
    }
    if (tokens != null) {
        val appContext = LocalContext.current.applicationContext
        val hoy: HoyViewModel =
            viewModel(factory = factory { HoyViewModel(tasks, habits, day, session, settings = settings) })
        val focus: FocusViewModel =
            viewModel(
                factory =
                    factory {
                        FocusViewModel(timers, focusStore, focusNotifs, focusAlarms, session, appContext)
                    },
            )
        val taskList: TasksViewModel =
            viewModel(factory = factory { TasksViewModel(tasks, session, day, settings) { hoy.refresh() } })
        SideEffect { hoy.onQueueChanged = taskList::reloadQuietly }
        // Connectivity back → sync at once: the outbox used to wait for the
        // next manual pull even after the network returned.
        val syncScope = rememberCoroutineScope()
        DisposableEffect(session, hoy) {
            val cm = appContext.getSystemService(ConnectivityManager::class.java)
            if (cm == null) return@DisposableEffect onDispose { }
            var pending: Job? = null
            val callback =
                object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) {
                        pending?.cancel()
                        pending =
                            syncScope.launch {
                                delay(500) // coalesce the wifi+cell pair of callbacks
                                hoy.pullToRefresh()
                            }
                    }
                }
            cm.registerNetworkCallback(NetworkRequest.Builder().build(), callback)
            onDispose {
                pending?.cancel()
                runCatching { cm.unregisterNetworkCallback(callback) }
            }
        }
        OrdoNav(hoy = hoy, focus = focus, taskList = taskList, session = session, launchIntents = launchIntents, settings = settings, timers = timers, day = day)
    } else {
        val login: AuthViewModel = viewModel(factory = factory { AuthViewModel(auth) })
        val pendingIntent by launchIntents.collectAsStateWithLifecycle()
        LaunchedEffect(pendingIntent) {
            val incoming = pendingIntent ?: return@LaunchedEffect
            if (incoming.action != Intent.ACTION_VIEW) return@LaunchedEffect
            when (val link = parseOrdoDeepLink(incoming.dataString)) {
                is OrdoDeepLink.OAuthTokens -> {
                    launchIntents.value = null
                    login.completeOAuth(link.accessToken, link.refreshToken)
                }
                is OrdoDeepLink.OAuthError -> {
                    launchIntents.value = null
                    login.failOAuth()
                }
                else -> Unit
            }
        }
        AuthScreen(login)
    }
}

private enum class OrdoTab {
    HOY,
    TAREAS,
    HABITOS,
    AJUSTES,
}

/**
 * App shell (F3b): Material 3 navigation — bar on compact width, rail
 * on expanded width — over the four day-companion destinations.
 * The task detail overlay lives here so rows from Hoy and Tareas open
 * the same screen; starting focus always hands off to the Hoy tab.
 */
@Composable
private fun OrdoNav(
    hoy: HoyViewModel,
    focus: FocusViewModel,
    taskList: TasksViewModel,
    session: SessionStore,
    launchIntents: MutableStateFlow<Intent?>,
    settings: AppSettings,
    timers: TimerRepository,
    day: DayStore,
) {
    var tab by remember { mutableStateOf(OrdoTab.HOY) }
    val context = LocalContext.current
    val dayState by hoy.state.collectAsStateWithLifecycle()
    val habitsUi by hoy.habitsState.collectAsStateWithLifecycle()
    val reminderLead by settings.reminderLeadMinutes.collectAsStateWithLifecycle(initialValue = 0)
    // Push the cached snapshot to the Glance widget and rebuild the
    // reminder alarms on every fresh load.
    LaunchedEffect(dayState, habitsUi, reminderLead) {
        val app = context.applicationContext
        if (dayState is HoyUiState.Content) {
            refreshOrdoWidget(context)
            val hoyTasks = (dayState as HoyUiState.Content).sections.flatMap { it.tasks }
            // Merge the cached whole list so tasks scheduled for later days
            // keep their alarms, not only today's rows.
            val cachedAll = day.loadTasks().orEmpty()
            val allTasks = (hoyTasks + cachedAll).distinctBy { it.id }
            TaskReminders(app).rescheduleAll(allTasks, reminderLead)
        }
        if (habitsUi.canScheduleReminders) HabitReminders(app).rescheduleAll(habitsUi.habits)
    }
    val detail by hoy.detail.collectAsStateWithLifecycle()
    val habitEdit by hoy.habitEdit.collectAsStateWithLifecycle()
    val commentSending by hoy.commentSending.collectAsStateWithLifecycle()
    val projects by hoy.projects.collectAsStateWithLifecycle()
    val availableTags by hoy.availableTags.collectAsStateWithLifecycle()
    val focusState by focus.focus.collectAsStateWithLifecycle()
    val focusTick by focus.tick.collectAsStateWithLifecycle()
    val todayStats by focus.todayStats.collectAsStateWithLifecycle()
    val creating by hoy.creating.collectAsStateWithLifecycle()
    val enhancing by hoy.enhancing.collectAsStateWithLifecycle()
    val enhanced by hoy.enhanced.collectAsStateWithLifecycle()
    val captureRequest by hoy.captureRequest.collectAsStateWithLifecycle()
    // Saveable: rotation must not close the full-screen focus surface (the
    // session keeps running; the UI should stay with it).
    var showFocusScreen by rememberSaveable { mutableStateOf(false) }
    var showSwitchTaskSheet by rememberSaveable { mutableStateOf(false) }
    // Shell-level feedback (reviewer P2): stop/skip/switch and comment
    // failures happen from any tab now; collecting only on Hoy left them
    // silent (or stale) everywhere else.
    val shellSnackbar = remember { SnackbarHostState() }
    val launchIntent by launchIntents.collectAsStateWithLifecycle()
    LaunchedEffect(launchIntent) {
        val incoming = launchIntent ?: return@LaunchedEffect
        launchIntents.value = null
        when {
            incoming.action == MainActivity.ACTION_CAPTURE -> {
                tab = OrdoTab.HOY
                hoy.requestCapture("")
            }
            incoming.action == Intent.ACTION_SEND -> {
                val shared =
                    extractSharedText(
                        incoming.action,
                        incoming.type,
                        incoming.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString(),
                    )
                if (shared != null) {
                    tab = OrdoTab.HOY
                    hoy.requestCapture(shared)
                }
            }
            incoming.action == Intent.ACTION_VIEW -> {
                when (parseOrdoDeepLink(incoming.dataString)) {
                    OrdoDeepLink.Capture -> {
                        tab = OrdoTab.HOY
                        hoy.requestCapture("")
                    }
                    OrdoDeepLink.Today -> tab = OrdoTab.HOY
                    // `ordo://foco`: the focus surface with a live session,
                    // otherwise the free-focus sheet on Hoy.
                    OrdoDeepLink.Focus ->
                        if (focusState != null) {
                            showFocusScreen = true
                        } else {
                            tab = OrdoTab.HOY
                            hoy.requestFreeFocus()
                        }
                    OrdoDeepLink.Tasks -> tab = OrdoTab.TAREAS
                    OrdoDeepLink.Habits -> tab = OrdoTab.HABITOS
                    else -> Unit
                }
            }
        }
    }

    val wasOpen = remember { mutableStateOf(false) }
    LaunchedEffect(detail) {
        if (detail != null) {
            wasOpen.value = true
            if (tab != OrdoTab.HOY) hoy.ensureProjects()
        } else if (wasOpen.value) {
            wasOpen.value = false
            if (tab != OrdoTab.HOY) taskList.refresh()
        }
    }

    // Moved from HoyScreen: these events fire from every tab now.
    val undoLabel = stringResource(R.string.actions_undo)
    val doneText = stringResource(R.string.today_marked_done)
    val pendingText = stringResource(R.string.today_marked_pending)
    val createdText = stringResource(R.string.today_task_created)
    val deletedText = stringResource(R.string.today_task_deleted)
    val restoredText = stringResource(R.string.today_task_restored)
    val rescheduledTomorrowText = stringResource(R.string.today_rescheduled_tomorrow)
    val savedOfflineText = stringResource(R.string.today_saved_offline)
    val pendingSyncText = stringResource(R.string.today_pending_sync)
    val updatedText = stringResource(R.string.detail_updated)
    val errorText = stringResource(R.string.auth_error_network)
    val habitDoneText = stringResource(R.string.habits_done)
    val habitUndoneText = stringResource(R.string.habits_undone)
    val habitCreatedText = stringResource(R.string.habits_created)
    val habitUpdatedText = stringResource(R.string.habits_updated)
    val habitDeletedText = stringResource(R.string.habits_deleted)
    val focusCompletedText = stringResource(R.string.timer_completed)
    val focusStoppedText = stringResource(R.string.timer_stopped)
    val focusSwitchedText = stringResource(R.string.timer_switch_task)
    val overdueTriagedText = stringResource(R.string.overdue_triaged)
    val overdueAllTriagedText = stringResource(R.string.overdue_all_triaged)
    val replanAppliedText = stringResource(R.string.replan_applied)
    val ritualMorningDoneText = stringResource(R.string.ritual_morning_completed)
    val ritualEveningDoneText = stringResource(R.string.ritual_evening_completed)
    LaunchedEffect(focus) {
        focus.events.collect { snack ->
            val text =
                when (snack.message) {
                    R.string.timer_completed -> focusCompletedText
                    R.string.timer_stopped -> focusStoppedText
                    R.string.timer_switch_task -> focusSwitchedText
                    else -> errorText
                }
            shellSnackbar.showSnackbar(message = text)
        }
    }
    LaunchedEffect(hoy) {
        hoy.events.collect { snack ->
            val text =
                when (snack.message) {
                    R.string.today_marked_pending -> pendingText
                    R.string.today_task_created -> createdText
                    R.string.today_task_deleted -> deletedText
                    R.string.today_task_restored -> restoredText
                    R.string.today_rescheduled_tomorrow -> rescheduledTomorrowText
                    R.string.today_saved_offline -> savedOfflineText
                    R.string.today_pending_sync -> pendingSyncText
                    R.string.detail_updated -> updatedText
                    R.string.habits_done -> habitDoneText
                    R.string.habits_undone -> habitUndoneText
                    R.string.habits_created -> habitCreatedText
                    R.string.habits_updated -> habitUpdatedText
                    R.string.habits_deleted -> habitDeletedText
                    R.string.overdue_triaged -> overdueTriagedText
                    R.string.overdue_all_triaged -> overdueAllTriagedText
                    R.string.replan_applied -> replanAppliedText
                    R.string.ritual_morning_completed -> ritualMorningDoneText
                    R.string.ritual_evening_completed -> ritualEveningDoneText
                    R.string.auth_error_network -> errorText
                    else -> doneText
                }
            val hasUndo = snack.undoTaskId != null || snack.undoDeleteTaskId != null || snack.undoReschedule != null
            val result =
                shellSnackbar.showSnackbar(
                    message = text,
                    actionLabel = if (hasUndo) undoLabel else null,
                )
            if (result == SnackbarResult.ActionPerformed) {
                if (snack.undoDeleteTaskId != null) {
                    hoy.restoreTask(snack.undoDeleteTaskId)
                } else if (snack.undoReschedule != null) {
                    hoy.undoReschedule(snack.undoReschedule.first, snack.undoReschedule.second)
                } else if (snack.undoTaskId != null) {
                    hoy.toggle(snack.undoTaskId)
                }
            }
        }
    }

    val labels =
        listOf(
            stringResource(R.string.tabs_today),
            stringResource(R.string.tabs_tasks),
            stringResource(R.string.tabs_habits),
            stringResource(R.string.tabs_settings),
        )
    val tabs = OrdoTab.entries
    // Live on the shell, not on Hoy: the mini-player follows the user across
    // all four tabs and tapping it opens the full focus screen.
    val miniPlayer: @Composable () -> Unit = {
        val running = focusState
        if (running != null) {
            FocusMiniPlayer(
                state = running,
                nowEpoch = focusTick,
                todayStats = todayStats,
                onPause = focus::pause,
                onResume = focus::resume,
                onSkip = focus::skip,
                onSwitchTask = { showSwitchTaskSheet = true },
                onStop = focus::stopFromUi,
                onClick = { showFocusScreen = true },
            )
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val expanded = maxWidth >= 600.dp
        if (expanded) {
            Row(Modifier.fillMaxSize()) {
                NavigationRail {
                    tabs.forEachIndexed { index, entry ->
                        NavigationRailItem(
                            selected = tab == entry,
                            onClick = { tab = entry },
                            icon = { NavIcon(entry) },
                            label = { Text(labels[index]) },
                        )
                    }
                }
                Box(Modifier.weight(1f)) {
                    // Reserve room above the floating mini-player so the last
                    // list rows scroll clear on tablets (reviewer P2).
                    OrdoContent(
                        tab,
                        hoy,
                        focus,
                        taskList,
                        session,
                        settings,
                        timers,
                        Modifier
                            .fillMaxSize()
                            .padding(bottom = if (focusState != null) 96.dp else 0.dp),
                    )
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth(),
                    ) {
                        miniPlayer()
                        SnackbarHost(
                            shellSnackbar,
                            modifier = Modifier.padding(bottom = 96.dp),
                        )
                    }
                }
            }
        } else {
            Scaffold(
                snackbarHost = { SnackbarHost(shellSnackbar) },
                bottomBar = {
                    Column {
                        miniPlayer()
                        NavigationBar {
                            tabs.forEachIndexed { index, entry ->
                                NavigationBarItem(
                                    selected = tab == entry,
                                    onClick = { tab = entry },
                                    icon = { NavIcon(entry) },
                                    label = { Text(labels[index]) },
                                )
                            }
                        }
                    }
                },
            ) { inner ->
                OrdoContent(tab, hoy, focus, taskList, session, settings, timers, Modifier.fillMaxSize().padding(inner))
            }
        }
        val open = detail
        val decomposing by hoy.decomposing.collectAsStateWithLifecycle()
        val suggestions by hoy.suggestions.collectAsStateWithLifecycle()
        if (open != null) {
            TaskDetailScreen(
                state = open,
                projects = projects,
                availableTags = availableTags,
                focusActive = focusState != null,
                onEdit = hoy::updateDetail,
                onSave = hoy::saveDetail,
                onRetry = hoy::retryDetail,
                onClose = hoy::closeDetail,
                onStartFocus = {
                    hoy.requestFocusSheet(open.taskId, open.title)
                    hoy.closeDetail()
                    tab = OrdoTab.HOY
                },
                onAddSubtask = hoy::addSubtask,
                onToggleSubtask = hoy::toggleSubtask,
                onDeleteSubtask = hoy::deleteSubtask,
                onAssignTag = hoy::assignTag,
                onRemoveTag = hoy::removeTag,
                onCreateTag = hoy::createAndAssignTag,
                onDeleteTask = {
                    hoy.deleteTaskWithUndo(open.taskId)
                    hoy.closeDetail()
                },
                onAddComment = hoy::addComment,
                commentSending = commentSending,
                decomposing = decomposing,
                suggestions = suggestions,
                onSuggestSubtasks = hoy::suggestSubtasks,
                onAcceptSuggestion = hoy::acceptSuggestion,
                onDismissSuggestions = hoy::dismissSuggestions,
            )
        }
        val habitForm = habitEdit
        if (habitForm != null) {
            HabitSheet(
                state = habitForm,
                onEdit = hoy::updateHabitEdit,
                onSave = hoy::saveHabitEdit,
                onDelete = hoy::deleteHabit,
                onDismiss = hoy::closeHabitEdit,
            )
        }
        // Capture lives on the shell so the + button works from any tab (B2).
        val capture = captureRequest
        if (capture != null) {
            CaptureSheet(
                creating = creating,
                projects = projects,
                initialText = capture.prefill,
                enhancing = enhancing,
                enhanced = enhanced,
                onEnhance = hoy::enhanceCapture,
                onConsumeEnhanced = hoy::consumeEnhanced,
                onSave = hoy::createTask,
                onDismiss = hoy::consumeCaptureRequest,
            )
        }
        val running = focusState
        if (showFocusScreen && running != null) {
            FocusScreen(
                state = running,
                nowEpoch = focusTick,
                todayStats = todayStats,
                onPause = focus::pause,
                onResume = focus::resume,
                onSkip = focus::skip,
                onStop = focus::stopFromUi,
                onSwitchTask = { showSwitchTaskSheet = true },
                onClose = { showFocusScreen = false },
            )
        }
        if (showSwitchTaskSheet && dayState is HoyUiState.Content) {
            val pendingTasks =
                (dayState as HoyUiState.Content).sections
                    .flatMap { it.tasks }
                    .filter { !it.isDone }
                    .map { FocusTaskItem(it.id, it.title) }
            FocusSwitchTaskSheet(
                tasks = pendingTasks,
                onSelectTask = { taskId, taskTitle ->
                    focus.switchTask(taskId, taskTitle)
                    showSwitchTaskSheet = false
                },
                onDismiss = { showSwitchTaskSheet = false },
            )
        }
    }
}

@Composable
private fun OrdoContent(
    tab: OrdoTab,
    hoy: HoyViewModel,
    focus: FocusViewModel,
    taskList: TasksViewModel,
    session: SessionStore,
    settings: AppSettings,
    timers: TimerRepository,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    AnimatedContent(
        targetState = tab,
        transitionSpec = { fadeIn() togetherWith fadeOut() },
        modifier = modifier,
        label = "TabContentAnimation",
    ) { currentTab ->
        when (currentTab) {
            OrdoTab.HOY -> HoyScreen(hoy, focus)
            OrdoTab.TAREAS -> TasksScreen(taskList, hoy)
            OrdoTab.HABITOS -> HabitsScreen(hoy)
            OrdoTab.AJUSTES ->
                SettingsScreen(
                    session = session,
                    settings = settings,
                    timers = timers,
                    onPomodoroSaved = { scope.launch { focus.loadConfig() } },
                )
        }
    }
}

/**
 * Material 3 destination icons (S20): Hoy = día, Tareas = check,
 * Hábitos = check-in con racha (nunca Refresh: eso promete sincronizar),
 * Ajustes = tuercas. La firma Ordo por área vive en el contenido
 * (DayRing violeta, estaciones esmeralda, bloques azules); la barra
 * queda 100% M3 con sus colores por defecto accesibles.
 */
@Composable
private fun NavIcon(tab: OrdoTab) {
    val icon = when (tab) {
        OrdoTab.HOY -> Icons.Default.DateRange
        OrdoTab.TAREAS -> Icons.Default.Check
        OrdoTab.HABITOS -> Icons.Default.CheckCircle
        OrdoTab.AJUSTES -> Icons.Default.Settings
    }
    Icon(
        imageVector = icon,
        contentDescription = null,
        modifier = Modifier.size(24.dp),
    )
}
