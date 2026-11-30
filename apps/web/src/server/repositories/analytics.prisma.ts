import {
  PrismaClient,
  DailyMetrics as PrismaDailyMetrics,
} from "@prisma/client";
import {
  DailyMetrics,
  AnalyticsRepository,
  DailyMetricsDeltas,
} from "@ordo-todo/core";

export class PrismaAnalyticsRepository implements AnalyticsRepository {
  constructor(private readonly prisma: PrismaClient) { }

  private toDomain(prismaMetrics: PrismaDailyMetrics): DailyMetrics {
    return new DailyMetrics({
      id: prismaMetrics.id,
      userId: prismaMetrics.userId,
      date: prismaMetrics.date,
      tasksCreated: prismaMetrics.tasksCreated,
      tasksCompleted: prismaMetrics.tasksCompleted,
      subtasksCompleted: (prismaMetrics as any).subtasksCompleted ?? 0,
      minutesWorked: prismaMetrics.minutesWorked,
      pomodorosCompleted: prismaMetrics.pomodorosCompleted,
      shortBreaksCompleted: (prismaMetrics as any).shortBreaksCompleted ?? 0,
      longBreaksCompleted: (prismaMetrics as any).longBreaksCompleted ?? 0,
      breakMinutes: (prismaMetrics as any).breakMinutes ?? 0,
      focusScore: prismaMetrics.focusScore ?? undefined,
      createdAt: prismaMetrics.createdAt,
    });
  }

  async save(metrics: DailyMetrics): Promise<void> {
    const data = {
      userId: metrics.props.userId,
      date: metrics.props.date,
      tasksCreated: metrics.props.tasksCreated,
      tasksCompleted: metrics.props.tasksCompleted,
      subtasksCompleted: metrics.props.subtasksCompleted,
      minutesWorked: metrics.props.minutesWorked,
      pomodorosCompleted: metrics.props.pomodorosCompleted,
      shortBreaksCompleted: metrics.props.shortBreaksCompleted,
      longBreaksCompleted: metrics.props.longBreaksCompleted,
      breakMinutes: metrics.props.breakMinutes,
      focusScore: metrics.props.focusScore,
    };

    // Upsert based on userId + date unique constraint
    await this.prisma.dailyMetrics.upsert({
      where: {
        userId_date: {
          userId: metrics.props.userId,
          date: metrics.props.date,
        },
      },
      create: data,
      update: data,
    });
  }

  async incrementMetrics(
    userId: string,
    date: Date,
    deltas: DailyMetricsDeltas,
  ): Promise<void> {
    const increments = {
      tasksCreated: deltas.tasksCreated ?? 0,
      tasksCompleted: deltas.tasksCompleted ?? 0,
      subtasksCompleted: deltas.subtasksCompleted ?? 0,
      minutesWorked: deltas.minutesWorked ?? 0,
      pomodorosCompleted: deltas.pomodorosCompleted ?? 0,
      shortBreaksCompleted: deltas.shortBreaksCompleted ?? 0,
      longBreaksCompleted: deltas.longBreaksCompleted ?? 0,
      breakMinutes: deltas.breakMinutes ?? 0,
    };
    const focusScore =
      deltas.focusScore !== undefined
        ? Math.max(0, Math.min(1, deltas.focusScore))
        : undefined;

    const update = {
      tasksCreated: { increment: increments.tasksCreated },
      tasksCompleted: { increment: increments.tasksCompleted },
      subtasksCompleted: { increment: increments.subtasksCompleted },
      minutesWorked: { increment: increments.minutesWorked },
      pomodorosCompleted: { increment: increments.pomodorosCompleted },
      shortBreaksCompleted: { increment: increments.shortBreaksCompleted },
      longBreaksCompleted: { increment: increments.longBreaksCompleted },
      breakMinutes: { increment: increments.breakMinutes },
      ...(focusScore !== undefined ? { focusScore } : {}),
    };

    try {
      await this.prisma.dailyMetrics.upsert({
        where: { userId_date: { userId, date } },
        create: {
          userId,
          date,
          ...increments,
          ...(focusScore !== undefined ? { focusScore } : {}),
        },
        update,
      });
    } catch (error: any) {
      // Dos primeros-writes del día concurrentes corren el create (P2002);
      // la fila ya existe → aplicar como update puro.
      if (error?.code === "P2002") {
        await this.prisma.dailyMetrics.update({
          where: { userId_date: { userId, date } },
          data: update,
        });
      } else {
        throw error;
      }
    }

    // Clamp de la entidad: contadores decrementables nunca < 0.
    if (increments.tasksCompleted < 0) {
      await this.prisma.dailyMetrics.updateMany({
        where: { userId, date, tasksCompleted: { lt: 0 } },
        data: { tasksCompleted: 0 },
      });
    }
    if (increments.subtasksCompleted < 0) {
      await this.prisma.dailyMetrics.updateMany({
        where: { userId, date, subtasksCompleted: { lt: 0 } },
        data: { subtasksCompleted: 0 },
      });
    }
  }

  async findByDate(userId: string, date: Date): Promise<DailyMetrics | null> {
    // Ensure we are querying by just the date part if the DB stores it as Date type but we pass DateTime.
    // Prisma `DateTime @db.Date` maps to Date object in JS but strips time in DB.
    // We should probably strip time here to be safe or rely on Prisma.
    // Let's assume strict date matching for now.

    const metrics = await this.prisma.dailyMetrics.findUnique({
      where: {
        userId_date: {
          userId,
          date: date,
        },
      },
    });

    if (!metrics) return null;
    return this.toDomain(metrics);
  }

  async getRange(
    userId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<DailyMetrics[]> {
    const metrics = await this.prisma.dailyMetrics.findMany({
      where: {
        userId,
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      orderBy: {
        date: "asc",
      },
    });

    return metrics.map((m) => this.toDomain(m));
  }

  async getRangeDescending(
    userId: string,
    limit: number,
  ): Promise<DailyMetrics[]> {
    const metrics = await this.prisma.dailyMetrics.findMany({
      where: { userId },
      orderBy: { date: "desc" },
      take: limit,
    });

    return metrics.map((m) => this.toDomain(m));
  }

  async countTasks(
    userId: string,
    options?: {
      status?: string | string[];
      priority?: string;
      dueDate?: { lt?: Date; lte?: Date; gte?: Date };
      completedAt?: { lt?: Date; lte?: Date; gte?: Date };
      createdAt?: { lt?: Date; lte?: Date; gte?: Date };
      assigneeId?: string;
    },
  ): Promise<number> {
    const where: Record<string, unknown> = {
      OR: [{ ownerId: userId }, { assigneeId: userId }],
    };

    if (options) {
      if (options.status) {
        where.status = Array.isArray(options.status)
          ? { in: options.status }
          : options.status;
      }

      if (options.priority) {
        where.priority = options.priority;
      }

      if (options.dueDate) {
        where.dueDate = options.dueDate;
      }

      if (options.completedAt) {
        where.completedAt = options.completedAt;
      }

      if (options.createdAt) {
        where.createdAt = options.createdAt;
      }

      if (options.assigneeId) {
        where.assigneeId = options.assigneeId;
      }
    }

    return this.prisma.task.count({ where });
  }
}
