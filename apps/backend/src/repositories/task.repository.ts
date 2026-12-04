import { Injectable } from '@nestjs/common';
import {
  Task as PrismaTask,
  TaskStatus as PrismaTaskStatus,
  Priority as PrismaPriority,
} from '@prisma/client';
import {
  Task,
  TaskRepository,
  TaskStatus,
  TaskPriority,
} from '@ordo-todo/core';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class PrismaTaskRepository implements TaskRepository {
  constructor(private readonly prisma: PrismaService) {}

  private toDomain(
    prismaTask: PrismaTask & {
      subTasks?: PrismaTask[];
      project?: any;
      assignee?: any;
      owner?: any;
      recurrence?: any;
    },
  ): Task {
    const taskData: any = {
      id: prismaTask.id,
      title: prismaTask.title,
      description: prismaTask.description ?? undefined,
      status: this.mapStatusToDomain(prismaTask.status),
      priority: this.mapPriorityToDomain(prismaTask.priority),
      dueDate: prismaTask.dueDate ?? undefined,
      doDate: prismaTask.doDate ?? undefined,
      startDate: prismaTask.startDate ?? undefined,
      scheduledDate: prismaTask.scheduledDate ?? undefined,
      scheduledTime: prismaTask.scheduledTime ?? undefined,
      scheduledEndTime: prismaTask.scheduledEndTime ?? undefined,
      isTimeBlocked: prismaTask.isTimeBlocked,
      projectId: prismaTask.projectId,
      ownerId: (prismaTask as any).ownerId,
      assigneeId: prismaTask.assigneeId ?? undefined,
      parentTaskId: prismaTask.parentTaskId ?? undefined,
      subTasks: prismaTask.subTasks?.map((st) => this.toDomain(st)) || [],
      tags:
        (prismaTask as any).tags
          ?.map((t: any) => {
            if (!t.tag) return null;
            return {
              id: t.tag.id,
              name: t.tag.name,
              color: t.tag.color,
              workspaceId: t.tag.workspaceId,
            };
          })
          .filter((t: any) => t !== null) || [],
      completedAt: prismaTask.completedAt ?? undefined,
      estimatedMinutes: prismaTask.estimatedMinutes ?? undefined,
      actualMinutes: prismaTask.actualMinutes ?? undefined,
      isDeleted: prismaTask.isDeleted,
      deletedAt: prismaTask.deletedAt ?? undefined,
      createdAt: prismaTask.createdAt,
      updatedAt: prismaTask.updatedAt,
      recurrence: prismaTask.recurrence
        ? {
            pattern: prismaTask.recurrence.pattern,
            interval: prismaTask.recurrence.interval,
            daysOfWeek: prismaTask.recurrence.daysOfWeek,
            dayOfMonth: prismaTask.recurrence.dayOfMonth,
            endDate: prismaTask.recurrence.endDate,
          }
        : undefined,
    };

    // Include project information if available
    if ((prismaTask as any).project) {
      taskData.project = {
        id: (prismaTask as any).project.id,
        name: (prismaTask as any).project.name,
        color: (prismaTask as any).project.color,
        // B3-1: workspace scoping for the native clients (they filter
        // tasks by workspace client-side).
        workspaceId: (prismaTask as any).project.workspaceId ?? null,
      };
    }

    // Include assignee information if available
    if ((prismaTask as any).assignee) {
      taskData.assignee = {
        id: (prismaTask as any).assignee.id,
        name: (prismaTask as any).assignee.name,
        image: (prismaTask as any).assignee.image,
      };
    }

    // Include owner information if available
    if ((prismaTask as any).owner) {
      taskData.owner = {
        id: (prismaTask as any).owner.id,
        name: (prismaTask as any).owner.name,
        image: (prismaTask as any).owner.image,
      };
    }

    return new Task(taskData);
  }

  private mapStatusToDomain(status: PrismaTaskStatus): TaskStatus {
    switch (status) {
      case 'TODO':
        return 'TODO';
      case 'IN_PROGRESS':
        return 'IN_PROGRESS';
      case 'COMPLETED':
        return 'COMPLETED';
      case 'CANCELLED':
        return 'CANCELLED';
      default:
        return 'TODO';
    }
  }

  private mapPriorityToDomain(priority: PrismaPriority): TaskPriority {
    switch (priority) {
      case 'LOW':
        return 'LOW';
      case 'MEDIUM':
        return 'MEDIUM';
      case 'HIGH':
        return 'HIGH';
      case 'URGENT':
        return 'URGENT';
      default:
        return 'MEDIUM';
    }
  }

  private mapStatusToPrisma(status: TaskStatus): PrismaTaskStatus {
    switch (status) {
      case 'TODO':
        return 'TODO';
      case 'IN_PROGRESS':
        return 'IN_PROGRESS';
      case 'COMPLETED':
        return 'COMPLETED';
      case 'CANCELLED':
        return 'CANCELLED';
      default:
        return 'TODO';
    }
  }

  private mapPriorityToPrisma(priority: TaskPriority): PrismaPriority {
    switch (priority) {
      case 'LOW':
        return 'LOW';
      case 'MEDIUM':
        return 'MEDIUM';
      case 'HIGH':
        return 'HIGH';
      case 'URGENT':
        return 'URGENT';
      default:
        return 'MEDIUM';
    }
  }

  async save(task: Task): Promise<void> {
    const data: any = {
      id: task.id,
      title: task.props.title,
      description: task.props.description,
      status: this.mapStatusToPrisma(task.props.status),
      priority: this.mapPriorityToPrisma(task.props.priority),
      dueDate: task.props.dueDate,
      doDate: task.props.doDate,
      startDate: task.props.startDate,
      scheduledDate: task.props.scheduledDate,
      scheduledTime: task.props.scheduledTime,
      scheduledEndTime: task.props.scheduledEndTime,
      isTimeBlocked: task.props.isTimeBlocked,
      estimatedMinutes: task.props.estimatedMinutes,
      projectId: task.props.projectId,
      ownerId: task.props.ownerId,
      assigneeId: task.props.assigneeId ?? null,
      parentTaskId: task.props.parentTaskId ?? null,
      isDeleted: task.props.isDeleted ?? false,
      deletedAt: task.props.deletedAt ?? null,
    };

    if (task.props.recurrence) {
      data.recurrence = {
        create: {
          pattern: task.props.recurrence.pattern,
          interval: task.props.recurrence.interval,
          daysOfWeek: task.props.recurrence.daysOfWeek,
          dayOfMonth: task.props.recurrence.dayOfMonth,
          endDate: task.props.recurrence.endDate
            ? new Date(task.props.recurrence.endDate)
            : null,
        },
      };
    }

    await this.prisma.task.upsert({
      where: { id: task.id },
      create: data,
      update: {
        ...data,
        recurrence: task.props.recurrence
          ? {
              upsert: {
                create: {
                  pattern: task.props.recurrence.pattern,
                  interval: task.props.recurrence.interval,
                  daysOfWeek: task.props.recurrence.daysOfWeek,
                  dayOfMonth: task.props.recurrence.dayOfMonth,
                  endDate: task.props.recurrence.endDate
                    ? new Date(task.props.recurrence.endDate)
                    : null,
                },
                update: {
                  pattern: task.props.recurrence.pattern,
                  interval: task.props.recurrence.interval,
                  daysOfWeek: task.props.recurrence.daysOfWeek,
                  dayOfMonth: task.props.recurrence.dayOfMonth,
                  endDate: task.props.recurrence.endDate
                    ? new Date(task.props.recurrence.endDate)
                    : null,
                },
              },
            }
          : undefined,
      },
    });

    if (task.props.recurrence === null) {
      await this.prisma.recurrence.deleteMany({
        where: { taskId: task.id },
      });
    }
  }

  async findById(id: string): Promise<Task | null> {
    const task = await this.prisma.task.findFirst({
      where: { id, isDeleted: false },
      include: {
        subTasks: true,
        recurrence: true,
        // ODD 005 S5 (T4a): DurationLearningService matches query.category
        // against tag names — tags must load here (same include as find*).
        tags: { include: { tag: true } },
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    if (!task) return null;
    return this.toDomain(task);
  }

  async findByIds(ids: string[]): Promise<Map<string, Task>> {
    const grouped = new Map<string, Task>();
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return grouped;
    }
    const tasks = await this.prisma.task.findMany({
      where: { id: { in: uniqueIds }, isDeleted: false },
      include: {
        subTasks: true,
        recurrence: true,
        tags: { include: { tag: true } },
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    for (const task of tasks) {
      grouped.set(task.id, this.toDomain(task));
    }
    return grouped;
  }

  async findByIdIncludeDeleted(id: string): Promise<Task | null> {
    const task = await this.prisma.task.findFirst({
      where: { id },
      include: {
        subTasks: true,
        recurrence: true,
        // Same as findById (symmetry): category matching needs tags.
        tags: { include: { tag: true } },
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    if (!task) return null;
    return this.toDomain(task);
  }

  async findByOwnerId(
    ownerId: string,
    filters?: { projectId?: string; tags?: string[] },
  ): Promise<Task[]> {
    const where: any = {
      ownerId,
      isDeleted: false,
    };

    if (filters?.projectId) {
      where.projectId = filters.projectId;
    }

    if (filters?.tags && filters.tags.length > 0) {
      where.tags = {
        some: {
          tagId: {
            in: filters.tags,
          },
        },
      };
    }

    const tasks = await this.prisma.task.findMany({
      where,
      include: {
        subTasks: true,
        recurrence: true,
        tags: {
          include: { tag: true },
        },
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async findByWorkspaceMemberships(
    userId: string,
    filters?: {
      projectId?: string;
      tags?: string[];
      withoutProject?: boolean;
      assigneeId?: string;
      take?: number;
      skip?: number;
    },
  ): Promise<Task[]> {
    const where: any = {
      isDeleted: false,
      // Main tasks only: subtasks were previously dropped in memory after a
      // full fetch; filtering here keeps pages correct once take applies.
      parentTaskId: null,
      OR: [
        { ownerId: userId },
        { assigneeId: userId },
        {
          project: {
            workspace: {
              members: {
                some: {
                  userId,
                  workspace: {
                    isDeleted: false,
                  },
                },
              },
            },
          },
        },
      ],
    };

    if (filters?.projectId) {
      where.projectId = filters.projectId;
    } else if (filters?.withoutProject) {
      // ODD 021: solo tareas express (sin proyecto)
      where.projectId = null;
    }

    if (filters?.tags && filters.tags.length > 0) {
      where.tags = {
        some: {
          tagId: {
            in: filters.tags,
          },
        },
      };
    }

    if (filters?.assigneeId) {
      where.assigneeId = filters.assigneeId;
    }

    const tasks = await this.prisma.task.findMany({
      where,
      // Deterministic order is required for correct pagination: without
      // ORDER BY, Postgres returns rows in unspecified order and pages can
      // overlap or miss rows between requests.
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      ...(filters?.take !== undefined ? { take: filters.take } : {}),
      ...(filters?.skip !== undefined ? { skip: filters.skip } : {}),
      include: {
        subTasks: true,
        recurrence: true,
        tags: {
          include: { tag: true },
        },
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
            workspace: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async update(task: Task): Promise<void> {
    const data: any = {
      title: task.props.title,
      description: task.props.description,
      status: this.mapStatusToPrisma(task.props.status),
      priority: this.mapPriorityToPrisma(task.props.priority),
      dueDate: task.props.dueDate,
      doDate: task.props.doDate,
      startDate: task.props.startDate,
      scheduledDate: task.props.scheduledDate,
      scheduledTime: task.props.scheduledTime,
      scheduledEndTime: task.props.scheduledEndTime,
      isTimeBlocked: task.props.isTimeBlocked,
      estimatedMinutes: task.props.estimatedMinutes,
      projectId: task.props.projectId,
      ownerId: task.props.ownerId,
      parentTaskId: task.props.parentTaskId ?? null,
    };

    // Handle assigneeId - only include if explicitly set (even if null to unassign)
    if (task.props.assigneeId !== undefined) {
      data.assigneeId = task.props.assigneeId;
    }

    await this.prisma.task.update({
      where: { id: task.id },
      data: {
        ...data,
        recurrence: task.props.recurrence
          ? {
              upsert: {
                create: {
                  pattern: task.props.recurrence.pattern,
                  interval: task.props.recurrence.interval,
                  daysOfWeek: task.props.recurrence.daysOfWeek,
                  dayOfMonth: task.props.recurrence.dayOfMonth,
                  endDate: task.props.recurrence.endDate
                    ? new Date(task.props.recurrence.endDate)
                    : null,
                },
                update: {
                  pattern: task.props.recurrence.pattern,
                  interval: task.props.recurrence.interval,
                  daysOfWeek: task.props.recurrence.daysOfWeek,
                  dayOfMonth: task.props.recurrence.dayOfMonth,
                  endDate: task.props.recurrence.endDate
                    ? new Date(task.props.recurrence.endDate)
                    : null,
                },
              },
            }
          : undefined,
      },
    });

    if (task.props.recurrence === null) {
      await this.prisma.recurrence.deleteMany({
        where: { taskId: task.id },
      });
    }
  }

  async delete(id: string): Promise<void> {
    await this.prisma.task.delete({ where: { id } });
  }

  async softDelete(id: string): Promise<void> {
    await this.prisma.task.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });
  }

  async restore(id: string): Promise<void> {
    await this.prisma.task.update({
      where: { id },
      data: {
        isDeleted: false,
        deletedAt: null,
      },
    });
  }

  async permanentDelete(id: string): Promise<void> {
    await this.prisma.task.delete({ where: { id } });
  }

  /**
   * Lists soft-deleted tasks. With `projectId`, scoped to that project
   * (access already authorized via its workspace). With `null`, scoped to the
   * requesting user's own express tasks (ODD 021) — `userId` is required.
   */
  async findDeleted(
    projectId: string | null,
    userId?: string,
  ): Promise<Task[]> {
    if (!projectId && !userId) {
      throw new Error('findDeleted: userId is required when projectId is null');
    }

    const where: {
      projectId?: string | null;
      isDeleted: boolean;
      OR?: Array<Record<string, unknown>>;
    } = {
      isDeleted: true,
    };

    if (projectId) {
      where.projectId = projectId;
    } else {
      where.projectId = null;
      where.OR = [{ ownerId: userId }, { assigneeId: userId }];
    }

    const tasks = await this.prisma.task.findMany({
      where,
      include: {
        subTasks: true,
        recurrence: true,
        project: {
          select: {
            id: true,
            name: true,
            color: true,
            workspaceId: true,
          },
        },
        assignee: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            image: true,
          },
        },
      },
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async findTodayTasks(
    userId: string,
    today: Date,
    tomorrow: Date,
  ): Promise<Task[]> {
    const tasks = await this.prisma.task.findMany({
      where: {
        ownerId: userId,
        status: { not: 'COMPLETED' },
        parentTaskId: null,
        isDeleted: false,
      },
      include: {
        project: {
          select: { id: true, name: true, color: true, workspaceId: true },
        },
        assignee: { select: { id: true, name: true, image: true } },
        tags: { include: { tag: true } },
        recurrence: true,
      },
      orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }],
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async findScheduledTasks(
    userId: string,
    startOfDay: Date,
    endOfDay: Date,
  ): Promise<Task[]> {
    const tasks = await this.prisma.task.findMany({
      where: {
        ownerId: userId,
        scheduledDate: {
          gte: startOfDay,
          lte: endOfDay,
        },
        isDeleted: false,
      },
      include: {
        project: {
          select: { id: true, name: true, color: true, workspaceId: true },
        },
        assignee: { select: { id: true, name: true, image: true } },
        tags: { include: { tag: true } },
        recurrence: true,
      },
      orderBy: [{ scheduledTime: 'asc' }, { priority: 'desc' }],
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async findAvailableTasks(
    userId: string,
    today: Date,
    projectId?: string,
  ): Promise<Task[]> {
    const tasks = await this.prisma.task.findMany({
      where: {
        ownerId: userId,
        status: { not: 'COMPLETED' },
        parentTaskId: null,
        isTimeBlocked: { not: true },
        isDeleted: false,
        OR: [{ startDate: null }, { startDate: { lte: today } }],
        ...(projectId ? { projectId } : {}),
      },
      include: {
        project: {
          select: { id: true, name: true, color: true, workspaceId: true },
        },
        assignee: { select: { id: true, name: true, image: true } },
        tags: { include: { tag: true } },
        recurrence: true,
      },
      orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }],
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async findTimeBlockedTasks(
    userId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<Task[]> {
    const tasks = await this.prisma.task.findMany({
      where: {
        ownerId: userId,
        isTimeBlocked: true,
        scheduledDate: {
          gte: startDate,
          lte: endDate,
        },
        scheduledTime: { not: null },
        isDeleted: false,
      },
      include: {
        project: {
          select: { id: true, name: true, color: true, workspaceId: true },
        },
        tags: { include: { tag: true } },
        recurrence: true,
      },
      orderBy: [{ scheduledDate: 'asc' }, { scheduledTime: 'asc' }],
    });
    return tasks.map((t) => this.toDomain(t));
  }

  async groupByStatus(
    userId: string,
  ): Promise<Array<{ status: string; count: number }>> {
    // FIX: Include both owned AND assigned tasks
    // Get tasks owned by user
    const ownedTasks = await this.prisma.task.groupBy({
      by: ['status'],
      where: {
        ownerId: userId,
        isDeleted: false,
      },
      _count: { id: true },
    });

    // Get tasks assigned to user
    const assignedTasks = await this.prisma.task.groupBy({
      by: ['status'],
      where: {
        assigneeId: userId,
        isDeleted: false,
      },
      _count: { id: true },
    });

    // Combine results: sum counts for each status
    const combined = new Map<string, number>();

    [...ownedTasks, ...assignedTasks].forEach(({ status, _count }) => {
      const current = combined.get(status) || 0;
      combined.set(status, current + _count.id);
    });

    // Convert map back to array
    return Array.from(combined.entries()).map(([status, count]) => ({
      status,
      count,
    }));
  }
}
