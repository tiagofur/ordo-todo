import { Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../database/prisma.service';
import { BaseResourceGuard } from './base-resource.guard';

/**
 * Resolves the workspace for a template request: from the template on
 * :id routes, otherwise from body/query. Default-deny — the templates
 * API used to allow reading/editing/deleting any workspace's templates
 * with a bare JWT (the service takes no userId at all).
 */
@Injectable()
export class TemplateGuard extends BaseResourceGuard {
  constructor(reflector: Reflector, prisma: PrismaService) {
    super(reflector, prisma);
  }

  protected async getWorkspaceId(request: any): Promise<string | null> {
    const templateId = request.params?.id;
    if (templateId) {
      const template = await this.prisma.taskTemplate.findUnique({
        where: { id: templateId },
        select: { workspaceId: true },
      });
      if (!template) {
        throw new NotFoundException('Template not found');
      }
      return template.workspaceId;
    }
    return request.body?.workspaceId ?? request.query?.workspaceId ?? null;
  }
}
