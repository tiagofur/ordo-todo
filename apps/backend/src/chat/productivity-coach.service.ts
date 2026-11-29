import { Injectable, Inject, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { GeminiAIService } from '../ai/gemini-ai.service';
import { ChatRole } from '@prisma/client';
import {
  isCalendarDateOverdue,
  type TimerRepository,
  type AnalyticsRepository,
} from '@ordo-todo/core';

export interface UserContext {
  pendingTasks: Array<{
    id: string;
    title: string;
    priority: string;
    dueDate: Date | null;
    estimatedMinutes: number | null;
  }>;
  timezone?: string;
  todayCompleted: number;
  activeTimer: {
    isActive: boolean;
    taskTitle?: string;
    startedAt?: Date;
    type?: string;
  } | null;
  timerStats: {
    todayMinutes: number;
    weeklyHours: number;
    avgSessionLength: number;
  };
  profile: {
    completionRate: number;
    peakHours: number[];
    avgTasksPerDay: number;
    currentStreak: number;
  };
  timestamp: string;
}

export interface CoachResponse {
  message: string;
  actions: Array<{
    type: string;
    data?: any;
    result?: any;
  }>;
  suggestions: string[];
  context?: Partial<UserContext>;
}

@Injectable()
export class ProductivityCoachService {
  private readonly logger = new Logger(ProductivityCoachService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly geminiAI: GeminiAIService,
    @Inject('TimerRepository')
    private readonly timerRepository: TimerRepository,
    @Inject('AnalyticsRepository')
    private readonly analyticsRepository: AnalyticsRepository,
  ) {}

  /**
   * Build comprehensive context for AI prompt
   */
  async buildContext(userId: string): Promise<UserContext> {
    const [
      pendingTasks,
      todayCompleted,
      activeTimer,
      timerStats,
      profile,
      user,
    ] = await Promise.all([
      this.getPendingTasks(userId),
      this.getTodayCompletedCount(userId),
      this.getActiveTimer(userId),
      this.getTimerStats(userId),
      this.getProductivityProfile(userId),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { timezone: true },
      }),
    ]);

    return {
      pendingTasks,
      todayCompleted,
      activeTimer,
      timerStats,
      profile,
      timezone: user?.timezone || undefined,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Chat with productivity coach with full context awareness
   */
  async chat(
    userId: string,
    message: string,
    conversationHistory: Array<{ role: ChatRole; content: string }>,
  ): Promise<CoachResponse> {
    const context = await this.buildContext(userId);
    const systemPrompt = this.buildSystemPrompt(context);

    // Convert history to format expected by GeminiAI
    const history = conversationHistory.map((msg) => ({
      role: msg.role === ChatRole.USER ? 'user' : 'assistant',
      content: msg.content,
    }));

    const startTime = Date.now();

    try {
      const response = await this.geminiAI.chat(message, history as any, {
        tasks: context.pendingTasks.map((task) => ({
          ...task,
          dueDate: task.dueDate || undefined,
        })),
      });

      const processingTime = Date.now() - startTime;
      this.logger.debug(`Coach response generated in ${processingTime}ms`);

      return {
        message: response.message,
        actions: response.actions || [],
        suggestions: response.suggestions || [],
        context: {
          activeTimer: context.activeTimer,
          todayCompleted: context.todayCompleted,
        },
      };
    } catch (error) {
      this.logger.error('Coach chat failed', error);
      return {
        message:
          'Lo siento, hubo un problema procesando tu mensaje. ¿Puedes intentar de nuevo?',
        actions: [],
        suggestions: ['Intenta reformular tu pregunta'],
      };
    }
  }

  /**
   * Generate proactive insights based on user's current state
   * Enhanced with more insight types for wellbeing and productivity
   */
  async getProactiveInsights(userId: string): Promise<
    Array<{
      type: string;
      message: string;
      priority: 'LOW' | 'MEDIUM' | 'HIGH';
      actionable: boolean;
      action?: { type: string; data: any };
    }>
  > {
    const context = await this.buildContext(userId);
    const insights: Array<{
      type: string;
      message: string;
      priority: 'LOW' | 'MEDIUM' | 'HIGH';
      actionable: boolean;
      action?: { type: string; data: any };
    }> = [];

    // Check for overdue tasks using calendar date logic
    const overdueTasks = context.pendingTasks.filter(
      (t) =>
        t.dueDate && isCalendarDateOverdue(t.dueDate, false, context.timezone),
    );
    if (overdueTasks.length > 0) {
      insights.push({
        type: 'OVERDUE_ALERT',
        message: `Tienes ${overdueTasks.length} tarea${overdueTasks.length > 1 ? 's' : ''} vencida${overdueTasks.length > 1 ? 's' : ''}. ¿Necesitas ayuda para priorizarlas?`,
        priority: 'HIGH',
        actionable: true,
        action: {
          type: 'SHOW_OVERDUE',
          data: { taskIds: overdueTasks.map((t) => t.id) },
        },
      });
    }

    // Check for workload imbalance (too many urgent tasks)
    const urgentTasks = context.pendingTasks.filter(
      (t) => t.priority === 'URGENT',
    );
    if (urgentTasks.length >= 5) {
      insights.push({
        type: 'WORKLOAD_IMBALANCE',
        message: `Tienes ${urgentTasks.length} tareas urgentes. Considera priorizar o delegar algunas.`,
        priority: 'HIGH',
        actionable: true,
        action: {
          type: 'SHOW_URGENT_TASKS',
          data: { count: urgentTasks.length },
        },
      });
    } else if (context.pendingTasks.length > 15) {
      insights.push({
        type: 'WORKLOAD_IMBALANCE',
        message: `Tienes ${context.pendingTasks.length} tareas pendientes. ¿Quieres ayuda para priorizar?`,
        priority: 'MEDIUM',
        actionable: true,
        action: { type: 'PRIORITIZE_TASKS', data: {} },
      });
    }

    // Check peak hours for energy optimization
    const currentHour = new Date().getHours();
    if (context.profile.peakHours.includes(currentHour)) {
      const urgentTask = context.pendingTasks.find(
        (t) => t.priority === 'URGENT' || t.priority === 'HIGH',
      );
      if (urgentTask && !context.activeTimer?.isActive) {
        insights.push({
          type: 'PEAK_HOUR_TIP',
          message: `Son las ${currentHour}:00, tu hora más productiva. ¿Quieres empezar "${urgentTask.title}"?`,
          priority: 'MEDIUM',
          actionable: true,
          action: { type: 'START_TASK', data: { taskId: urgentTask.id } },
        });
      }
    } else if (
      currentHour >= 14 &&
      currentHour <= 16 &&
      !context.activeTimer?.isActive
    ) {
      // Post-lunch energy dip suggestion
      const easyTask = context.pendingTasks.find(
        (t) => t.priority === 'LOW' || t.priority === 'MEDIUM',
      );
      if (easyTask && context.profile.peakHours.length > 0) {
        insights.push({
          type: 'ENERGY_OPTIMIZATION',
          message:
            'El bajón de energía post-almuerzo es normal. Considera tareas más ligeras ahora.',
          priority: 'LOW',
          actionable: true,
          action: { type: 'SUGGEST_TASK', data: { taskId: easyTask.id } },
        });
      }
    }

    // Check for long work session
    if (context.activeTimer?.isActive && context.activeTimer.startedAt) {
      const sessionMinutes = Math.floor(
        (Date.now() - new Date(context.activeTimer.startedAt).getTime()) /
          60000,
      );
      if (sessionMinutes > 90) {
        insights.push({
          type: 'BREAK_REMINDER',
          message: `Llevas ${sessionMinutes} minutos trabajando. Un descanso corto puede mejorar tu enfoque.`,
          priority: 'MEDIUM',
          actionable: true,
          action: { type: 'SUGGEST_BREAK', data: {} },
        });
      }
    }

    // Rest suggestion for late hours
    const lateHour = currentHour >= 22 || currentHour < 6;
    if (lateHour && context.activeTimer?.isActive) {
      insights.push({
        type: 'REST_SUGGESTION',
        message:
          'Es tarde. El descanso es fundamental para la productividad de mañana.',
        priority: 'HIGH',
        actionable: true,
        action: { type: 'END_DAY', data: {} },
      });
    } else if (currentHour >= 20 && context.timerStats.todayMinutes > 480) {
      // More than 8 hours worked today
      insights.push({
        type: 'REST_SUGGESTION',
        message: `Has trabajado ${Math.round(context.timerStats.todayMinutes / 60)} horas hoy. Es momento de desconectar.`,
        priority: 'MEDIUM',
        actionable: false,
      });
    }

    // Celebrate completions
    if (context.todayCompleted >= 5 && context.todayCompleted % 5 === 0) {
      insights.push({
        type: 'ACHIEVEMENT_CELEBRATION',
        message: `¡Excelente! Has completado ${context.todayCompleted} tareas hoy. ¡Sigue así! 🎉`,
        priority: 'LOW',
        actionable: false,
      });
    }

    // First task of the day motivation
    if (
      context.todayCompleted === 0 &&
      context.pendingTasks.length > 0 &&
      currentHour >= 8 &&
      currentHour <= 11
    ) {
      insights.push({
        type: 'STREAK_MOTIVATION',
        message:
          '¡Buenos días! Completar una tarea temprano establece un buen ritmo para el día.',
        priority: 'LOW',
        actionable: true,
        action: { type: 'START_FIRST_TASK', data: {} },
      });
    }

    // Check streak
    if (
      context.profile.currentStreak >= 7 &&
      context.profile.currentStreak % 7 === 0
    ) {
      insights.push({
        type: 'STREAK_MILESTONE',
        message: `¡Racha de ${context.profile.currentStreak} días! Tu consistencia está pagando dividendos.`,
        priority: 'LOW',
        actionable: false,
      });
    }

    // Weekly progress check (only on Fridays)
    const dayOfWeek = new Date().getDay();
    if (dayOfWeek === 5 && context.timerStats.weeklyHours >= 30) {
      insights.push({
        type: 'WEEKLY_ACCOMPLISHMENT',
        message: `¡Gran semana! Has trabajado ${context.timerStats.weeklyHours.toFixed(1)} horas enfocadas.`,
        priority: 'LOW',
        actionable: false,
      });
    }

    return insights;
  }

  // ============ PRIVATE HELPER METHODS ============

  private buildSystemPrompt(context: UserContext): string {
    return `Eres un coach de productividad personal para Ordo-Todo. Tu nombre es Coach.

CONTEXTO ACTUAL DEL USUARIO:
- Tareas pendientes: ${context.pendingTasks.length}
- Completadas hoy: ${context.todayCompleted}
- Timer activo: ${context.activeTimer?.isActive ? `Sí, trabajando en "${context.activeTimer.taskTitle}"` : 'No'}
- Minutos trabajados hoy: ${context.timerStats.todayMinutes}
- Horas esta semana: ${context.timerStats.weeklyHours.toFixed(1)}
- Tasa de completado: ${Math.round(context.profile.completionRate * 100)}%
- Racha actual: ${context.profile.currentStreak} días

TAREAS PENDIENTES PRIORITARIAS:
${context.pendingTasks
  .slice(0, 5)
  .map(
    (t) =>
      `- [${t.priority}] "${t.title}"${t.dueDate ? ` (vence: ${new Date(t.dueDate).toLocaleDateString()})` : ''}`,
  )
  .join('\n')}

TUS CAPACIDADES:
1. Responder preguntas sobre productividad
2. Dar consejos personalizados basados en los datos
3. Ayudar a priorizar tareas
4. Sugerir cuándo tomar descansos
5. Celebrar logros y mantener motivación
6. Crear tareas si el usuario lo pide (usando JSON action)

FORMATO DE RESPUESTA:
Responde siempre en JSON:
{
  "message": "Tu respuesta amigable y concisa",
  "actions": [{ "type": "CREATE_TASK", "data": {...} }], // o [] si no hay acciones
  "suggestions": ["Sugerencia de seguimiento 1", "Sugerencia 2"]
}

REGLAS:
- Sé conciso pero amigable
- Personaliza usando los datos del contexto
- Responde en español
- No inventes datos que no tengas`;
  }

  private async getPendingTasks(userId: string) {
    const tasks = await this.prisma.task.findMany({
      where: {
        OR: [{ ownerId: userId }, { assigneeId: userId }],
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
      },
      orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }],
      take: 10,
      select: {
        id: true,
        title: true,
        priority: true,
        dueDate: true,
        estimatedMinutes: true,
      },
    });

    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
      priority: t.priority,
      dueDate: t.dueDate,
      estimatedMinutes: t.estimatedMinutes,
    }));
  }

  private async getTodayCompletedCount(userId: string): Promise<number> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return this.analyticsRepository.countTasks(userId, {
      status: 'COMPLETED',
      completedAt: { gte: today },
    });
  }

  private async getActiveTimer(userId: string) {
    // Use TimerRepository to find active session
    const session = await this.timerRepository.findActiveSession(userId);

    if (!session) {
      return null;
    }

    // Get task title from Prisma (keep this for specific task relation)
    let taskTitle: string | undefined;
    if (session.props.taskId) {
      const task = await this.prisma.task.findUnique({
        where: { id: session.props.taskId },
        select: { title: true },
      });
      taskTitle = task?.title;
    }

    return {
      isActive: true,
      taskTitle,
      startedAt: new Date(session.props.startedAt),
      type: session.props.type,
    };
  }

  private async getTimerStats(userId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const weekStart = new Date(today);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());

    // Use TimerRepository for both queries
    const [todaySessions, weeklySessions] = await Promise.all([
      this.timerRepository.findByUserIdAndDateRange(userId, today, new Date()),
      this.timerRepository.findByUserIdAndDateRange(
        userId,
        weekStart,
        new Date(),
      ),
    ]);

    // Filter for completed sessions with duration
    const todayCompleted = todaySessions.filter(
      (s) => s.props.duration !== null,
    );
    const weeklyCompleted = weeklySessions.filter(
      (s) => s.props.duration !== null,
    );

    const todayMinutes = todayCompleted.reduce(
      (sum, s) => sum + (s.props.duration || 0),
      0,
    );
    const weeklyMinutes = weeklyCompleted.reduce(
      (sum, s) => sum + (s.props.duration || 0),
      0,
    );
    const avgSessionLength =
      weeklyCompleted.length > 0 ? weeklyMinutes / weeklyCompleted.length : 25; // Default to pomodoro length

    return {
      todayMinutes,
      weeklyHours: weeklyMinutes / 60,
      avgSessionLength: Math.round(avgSessionLength),
    };
  }

  private async getProductivityProfile(userId: string) {
    // Get task completion rate (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [totalTasks, completedTasks, streak, hourlyActivity] =
      await Promise.all([
        this.analyticsRepository.countTasks(userId, {
          createdAt: { gte: thirtyDaysAgo },
        }),
        this.analyticsRepository.countTasks(userId, {
          status: 'COMPLETED',
          completedAt: { gte: thirtyDaysAgo },
        }),
        this.calculateStreak(userId),
        this.getHourlyActivity(userId),
      ]);

    const completionRate = totalTasks > 0 ? completedTasks / totalTasks : 0;
    const avgTasksPerDay = completedTasks / 30;

    // Find peak hours (top 3 hours with most activity)
    const peakHours = hourlyActivity
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((h) => h.hour);

    return {
      completionRate,
      peakHours,
      avgTasksPerDay,
      currentStreak: streak,
    };
  }

  private async calculateStreak(userId: string): Promise<number> {
    // Simple streak calculation - count consecutive days with completed tasks
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let streak = 0;
    const checkDate = new Date(today);

    for (let i = 0; i < 365; i++) {
      const dayStart = new Date(checkDate);
      const dayEnd = new Date(checkDate);
      dayEnd.setDate(dayEnd.getDate() + 1);

      const count = await this.analyticsRepository.countTasks(userId, {
        status: 'COMPLETED',
        completedAt: {
          gte: dayStart,
          lt: dayEnd,
        },
      });

      if (count > 0) {
        streak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        break;
      }
    }

    return streak;
  }

  private async getHourlyActivity(
    userId: string,
  ): Promise<Array<{ hour: number; count: number }>> {
    // Get completed tasks by hour of day (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // Use TimerRepository to get sessions
    const sessions = await this.timerRepository.findByUserIdAndDateRange(
      userId,
      thirtyDaysAgo,
      new Date(),
    );

    // Filter for completed sessions with duration
    const completedSessions = sessions.filter((s) => s.props.duration !== null);

    // Count by hour
    const hourCounts = new Map<number, number>();
    for (const session of completedSessions) {
      const hour = new Date(session.props.startedAt).getHours();
      hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
    }

    return Array.from(hourCounts.entries()).map(([hour, count]) => ({
      hour,
      count,
    }));
  }
}
