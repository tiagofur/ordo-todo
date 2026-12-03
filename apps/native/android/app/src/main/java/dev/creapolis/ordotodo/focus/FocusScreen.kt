package dev.creapolis.ordotodo.focus

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.creapolis.ordotodo.R
import dev.creapolis.ordotodo.data.TimerStatsResponse
import dev.creapolis.ordotodo.ui.theme.OrdoNumerals

/**
 * Full-screen focus (B2, the iOS `FocusView` counterpart): one calm surface
 * with the big countdown, phase controls, task switch and today's summary.
 * Opened by tapping the mini-player or `ordo://foco` with a live session.
 */
@Composable
fun FocusScreen(
    state: FocusState,
    nowEpoch: Long,
    todayStats: TimerStatsResponse? = null,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onSkip: () -> Unit,
    onStop: () -> Unit,
    onSwitchTask: () -> Unit,
    onClose: () -> Unit,
) {
    BackHandler(onBack = onClose)
    var showSkipDialog by remember { mutableStateOf(false) }
    var showStopDialog by remember { mutableStateOf(false) }

    val modeLabel =
        when (state.mode) {
            PomodoroMode.WORK -> stringResource(R.string.timer_mode_work)
            PomodoroMode.SHORT_BREAK -> stringResource(R.string.timer_mode_short_break)
            PomodoroMode.LONG_BREAK -> stringResource(R.string.timer_mode_long_break)
        }
    val elapsed = elapsedMs(state, nowEpoch)
    val left = remainingMs(state, nowEpoch)
    val countdown = if (left == null) formatElapsed(elapsed) else formatElapsed(left)
    val fraction =
        state.plannedDurationMs?.takeIf { it > 0 }?.let { planned ->
            (elapsed.toFloat() / planned.toFloat()).coerceIn(0f, 1f)
        }

    if (showSkipDialog) {
        AlertDialog(
            onDismissRequest = { showSkipDialog = false },
            title = { Text(stringResource(R.string.timer_skip)) },
            text = { Text(stringResource(R.string.timer_skip_confirm_no_credit)) },
            confirmButton = {
                TextButton(onClick = {
                    showSkipDialog = false
                    onSkip()
                }) { Text(stringResource(R.string.timer_skip)) }
            },
            dismissButton = {
                TextButton(onClick = { showSkipDialog = false }) {
                    Text(stringResource(R.string.actions_cancel))
                }
            },
        )
    }
    if (showStopDialog) {
        AlertDialog(
            onDismissRequest = { showStopDialog = false },
            title = { Text(stringResource(R.string.timer_stop)) },
            text = { Text(stringResource(R.string.timer_skip_confirm_no_credit)) },
            confirmButton = {
                TextButton(onClick = {
                    showStopDialog = false
                    onStop()
                }) { Text(stringResource(R.string.timer_stop)) }
            },
            dismissButton = {
                TextButton(onClick = { showStopDialog = false }) {
                    Text(stringResource(R.string.actions_cancel))
                }
            },
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.timer_title)) },
                navigationIcon = {
                    IconButton(onClick = onClose) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = stringResource(R.string.detail_back),
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface,
                ),
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(inner)
                .padding(horizontal = 24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = modeLabel,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
            )
            Spacer(Modifier.height(24.dp))

            Box(contentAlignment = Alignment.Center) {
                val ring = MaterialTheme.colorScheme.primary
                val track = MaterialTheme.colorScheme.primaryContainer
                Canvas(Modifier.size(220.dp)) {
                    val strokeW = 10.dp.toPx()
                    drawCircle(
                        color = track,
                        style = Stroke(width = strokeW),
                    )
                    if (fraction != null && fraction > 0f) {
                        drawArc(
                            color = ring,
                            startAngle = -90f,
                            sweepAngle = 360f * fraction,
                            useCenter = false,
                            style = Stroke(width = strokeW, cap = StrokeCap.Round),
                        )
                    }
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = countdown,
                        style = OrdoNumerals.Inline,
                        fontSize = 52.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Spacer(Modifier.height(4.dp))
                    val leftLabel =
                        if (left != null) {
                            "−${formatElapsed(elapsed)}" + if (state.isPaused) " · " +
                                stringResource(R.string.timer_paused) else ""
                        } else {
                            formatElapsed(elapsed)
                        }
                    Text(
                        text = leftLabel,
                        style = OrdoNumerals.Inline,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Spacer(Modifier.height(16.dp))
            Text(
                text = state.taskTitle,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 12.dp),
            )

            Spacer(Modifier.height(28.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                // Skip phase: same 80% credit rule as the notification action.
                IconButton(onClick = {
                    if (PomodoroCycle.isCredited(elapsed, state.plannedDurationMs)) {
                        onSkip()
                    } else {
                        showSkipDialog = true
                    }
                }) {
                    Icon(
                        imageVector = Icons.Default.PlayArrow,
                        contentDescription = stringResource(R.string.timer_skip),
                        modifier = Modifier.size(28.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                FilledIconButton(
                    onClick = if (state.isPaused) onResume else onPause,
                    modifier = Modifier.size(72.dp),
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary,
                    ),
                ) {
                    if (state.isPaused) {
                        Icon(
                            imageVector = Icons.Default.PlayArrow,
                            contentDescription = stringResource(R.string.timer_resume),
                            modifier = Modifier.size(32.dp),
                        )
                    } else {
                        // Pause glyph drawn in-place: Icons.Pause is not in the
                        // core icon set the app ships.
                        val onPrimary = MaterialTheme.colorScheme.onPrimary
                        Canvas(Modifier.size(32.dp)) {
                            val barW = 6.dp.toPx()
                            val barH = 20.dp.toPx()
                            val gap = 8.dp.toPx()
                            val cy = size.height / 2f
                            val radius = CornerRadius(2.dp.toPx(), 2.dp.toPx())
                            drawRoundRect(
                                color = onPrimary,
                                topLeft = Offset(size.width / 2f - gap / 2f - barW, cy - barH / 2f),
                                size = Size(barW, barH),
                                cornerRadius = radius,
                            )
                            drawRoundRect(
                                color = onPrimary,
                                topLeft = Offset(size.width / 2f + gap / 2f, cy - barH / 2f),
                                size = Size(barW, barH),
                                cornerRadius = radius,
                            )
                        }
                    }
                }
                IconButton(onClick = {
                    // Same rule as skip: a credited session stops without the
                    // scary dialog (the dialog would lie half the time —
                    // reviewer P3).
                    if (PomodoroCycle.isCredited(elapsed, state.plannedDurationMs)) {
                        onStop()
                    } else {
                        showStopDialog = true
                    }
                }) {
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = stringResource(R.string.timer_stop),
                        modifier = Modifier.size(28.dp),
                        tint = MaterialTheme.colorScheme.error,
                    )
                }
            }

            Spacer(Modifier.height(20.dp))
            if (state.taskId != null) {
                TextButton(onClick = onSwitchTask) {
                    Text(stringResource(R.string.timer_switch_task))
                }
            }

            val stats = todayStats
            if (stats != null && (stats.completedPomodoros > 0 || stats.totalWorkMinutes > 0)) {
                Spacer(Modifier.height(8.dp))
                val pomodoros = pluralStringResource(
                    R.plurals.timer_stats_pomodoros,
                    stats.completedPomodoros,
                    stats.completedPomodoros,
                )
                Text(
                    text = "$pomodoros · " + stringResource(R.string.focus_minutes_today, stats.totalWorkMinutes),
                    style = OrdoNumerals.Inline,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.height(32.dp))
        }
    }
}
