import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../database/prisma.service';
import { CreateProjectDto } from '../projects/dto/create-project.dto';
import { UpdateProjectDto } from '../projects/dto/update-project.dto';

/**
 * Public `/v1` project operations.
 *
 * Thin adapter over {@link ProjectsService}. Authorization mirrors the
 * internal {@link ProjectGuard} (the app's own semantics): reads for
 * any workspace member, writes for MEMBER and above, destructive
 * deletes for ADMIN and above. The previous owner-only rule never
 * worked in practice — `Project.ownerId` was never written by the app,
 * so every mutation 403'd (see the #544 review); it now does get written
 * on create, but the role of the caller in the workspace is what gates.
 */
@Injectable()
export class V1ProjectsService {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly prisma: PrismaService,
  ) {}

  list(userId: string) {
    return this.projectsService.findAllByUser(userId);
  }

  /**
   * Read access = owner or member of the workspace that owns the
   * project. This used to ignore `userId` entirely — any token could
   * read any project by id (issue #408, reviewer finding on PR #407).
   */
  async get(userId: string, id: string) {
    await this.assertCanAccess(userId, id);
    return this.projectsService.findOne(id);
  }

  async create(userId: string, dto: CreateProjectDto) {
    // UI parity: members create projects (OWNER/ADMIN/MEMBER — the
    // internal controller denies VIEWERs), and only in workspaces they
    // belong to. This endpoint ignored the user entirely before #408.
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: dto.workspaceId, userId },
      },
      select: { role: true },
    });
    if (!member) {
      throw new ForbiddenException(
        'You can only create projects in workspaces you belong to',
      );
    }
    if (member.role === 'VIEWER') {
      throw new ForbiddenException(
        'VIEWERs cannot create projects; ask a workspace OWNER or ADMIN for a member role',
      );
    }
    // The creator becomes the project owner (was always null before).
    return this.projectsService.create(dto, userId);
  }

  async update(userId: string, id: string, dto: UpdateProjectDto) {
    await this.assertRole(userId, id, ['OWNER', 'ADMIN', 'MEMBER'], 'modify');
    return this.projectsService.update(id, dto);
  }

  async remove(userId: string, id: string) {
    await this.assertRole(userId, id, ['OWNER', 'ADMIN'], 'delete');
    return this.projectsService.remove(id);
  }

  private async assertCanAccess(userId: string, id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        ownerId: true,
        workspaceId: true,
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.ownerId !== userId) {
      const member = await this.prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: project.workspaceId,
            userId,
          },
        },
        select: { id: true },
      });
      if (!member) {
        throw new ForbiddenException('You do not have access to this project');
      }
    }
    return project;
  }

  /**
   * Workspace-role gate with the same roles the internal ProjectGuard
   * enforces for the matching operation. Replaces the owner-only rule,
   * which rejected every real request because `ownerId` was never set.
   */
  private async assertRole(
    userId: string,
    id: string,
    allowed: Array<'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER'>,
    action: string,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, workspaceId: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: project.workspaceId, userId },
      },
      select: { role: true },
    });
    if (!member || !allowed.includes(member.role)) {
      throw new ForbiddenException(
        `Only workspace ${allowed.join('/')}s can ${action} projects in it`,
      );
    }
    return project;
  }
}
