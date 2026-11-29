import { Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../database/prisma.service';
import { BaseResourceGuard } from './base-resource.guard';

/**
 * Resolves the workspace for a workflow request: from the workflow
 * itself on :id routes, otherwise from body/query (POST /workflows and
 * GET /workflows?workspaceId). Default-deny when neither is present —
 * listing without a workspace used to return EVERY workflow of every
 * workspace (cross-tenant metadata leak).
 */
@Injectable()
export class WorkflowGuard extends BaseResourceGuard {
  constructor(reflector: Reflector, prisma: PrismaService) {
    super(reflector, prisma);
  }

  protected async getWorkspaceId(request: any): Promise<string | null> {
    const workflowId = request.params?.id;
    if (workflowId) {
      const workflow = await this.prisma.workflow.findUnique({
        where: { id: workflowId },
        select: { workspaceId: true },
      });
      if (!workflow) {
        throw new NotFoundException('Workflow not found');
      }
      return workflow.workspaceId;
    }
    return request.body?.workspaceId ?? request.query?.workspaceId ?? null;
  }
}
