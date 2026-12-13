import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BaseResourceGuard } from './base-resource.guard';

@Injectable()
export class TaskGuard extends BaseResourceGuard {
  private readonly logger = new Logger(TaskGuard.name);

  protected async getWorkspaceId(request: any): Promise<string | null> {
    // SECURITY: la detección del endpoint de papelera usa SOLO el patrón de
    // ruta (request.route.path) — jamás request.url (incluye la query string)
    // ni la mera presencia de ?projectId= (hallazgo P1 de revisión #431:
    // permitir ?projectId en rutas de tarea autorizaba por el workspace del
    // proyecto consultado sin verificar que la tarea le perteneciera — IDOR).
    const isDeletedListRoute =
      request.route?.path?.endsWith('/deleted') && !request.params?.id;
    const projectId = request.query?.projectId;

    // Log for debugging
    this.logger.debug(`[TaskGuard] Request URL: ${request.url}`);
    this.logger.debug(`[TaskGuard] Route path: ${request.route?.path}`);
    this.logger.debug(
      `[TaskGuard] Query params: ${JSON.stringify(request.query)}`,
    );
    this.logger.debug(`[TaskGuard] ProjectId from query: ${projectId}`);

    if (isDeletedListRoute && projectId) {
      this.logger.debug(
        `[TaskGuard] Detected /deleted endpoint with projectId: ${projectId}`,
      );

      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { workspaceId: true },
      });

      if (!project) {
        this.logger.warn(`[TaskGuard] Project not found: ${projectId}`);
        return null;
      }

      this.logger.debug(
        `[TaskGuard] Found workspaceId: ${project.workspaceId} for project: ${projectId}`,
      );
      return project.workspaceId;
    }

    const taskId = request.params.id;
    if (!taskId) return null;

    // Cache optimization: If we already have the task (e.g. from a middleware), use it.
    // Otherwise, fetch it.

    // We fetch the task to get the project, to get the workspace.
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { project: { select: { workspaceId: true } } },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // ODD 021: task without project ("express") has no workspace context;
    // falls through to authorizeWithoutWorkspace (owner/assignee check).
    return task.project?.workspaceId ?? null;
  }

  /**
   * ODD 021: authorization fallback when no workspace can be resolved.
   *
   * - `GET /tasks/deleted` without `?projectId=`: allowed for any
   *   authenticated user; the service only ever returns the caller's own
   *   deleted express tasks.
   * - Task-scoped routes on a task without project ("express"): owner or
   *   assignee only — express tasks never inherit workspace memberships.
   *
   * SECURITY: la detección usa solo el patrón de ruta, nunca `request.url`
   * (que incluye la query string: `?x=/deleted` en una ruta de tarea NO
   * autoriza — hallazgo P0 de revisión #431).
   */
  protected async authorizeWithoutWorkspace(
    request: any,
    user: { id: string },
  ): Promise<boolean> {
    const isDeletedListRoute =
      request.route?.path?.endsWith('/deleted') && !request.params?.id;
    if (isDeletedListRoute && request.query?.projectId === undefined) {
      return true;
    }

    const taskId = request.params?.id;
    if (!taskId) return false;

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { ownerId: true, assigneeId: true },
    });
    if (!task) return false;

    return task.ownerId === user.id || task.assigneeId === user.id;
  }
}

/**
 * TaskGuard para rutas que nombran el parámetro `:taskId` en vez de `:id`
 * (p. ej. GET /timers/task/:taskId). Mismas reglas: miembro del workspace
 * del proyecto, u owner/assignee si la tarea es express.
 */
@Injectable()
export class TaskIdParamGuard extends TaskGuard {
  private asTaskRequest(request: any) {
    return {
      url: request.url,
      query: {},
      route: undefined,
      params: { id: request.params?.taskId },
    };
  }

  protected async getWorkspaceId(request: any): Promise<string | null> {
    return super.getWorkspaceId(this.asTaskRequest(request));
  }

  protected async authorizeWithoutWorkspace(
    request: any,
    user: { id: string },
  ): Promise<boolean> {
    return super.authorizeWithoutWorkspace(this.asTaskRequest(request), user);
  }
}
