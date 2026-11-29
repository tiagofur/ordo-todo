import { ForbiddenException, Injectable, Inject, Logger } from '@nestjs/common';
import type {
  ICollaborationRepository,
  TeamWorkloadSummary,
  MemberWorkload,
  WorkloadSuggestion,
} from '@ordo-todo/core';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class TeamWorkloadService {
  private readonly logger = new Logger(TeamWorkloadService.name);

  constructor(
    @Inject('CollaborationRepository')
    private readonly collaborationRepository: ICollaborationRepository,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Workload data includes other members' emails and current task, so
   * every read is gated on the requester belonging to the workspace.
   * The repository layer never checked this (requesterId was ignored).
   */
  private async assertRequesterIsMember(
    requesterId: string,
    workspaceId: string,
  ): Promise<void> {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: requesterId },
      },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException('You are not a member of this workspace');
    }
  }

  /**
   * Get workload summary for a workspace
   */
  async getWorkspaceWorkload(
    workspaceId: string,
    requesterId: string,
  ): Promise<TeamWorkloadSummary> {
    this.logger.log(`Getting workload for workspace ${workspaceId}`);
    await this.assertRequesterIsMember(requesterId, workspaceId);
    return this.collaborationRepository.getWorkspaceWorkload(workspaceId);
  }

  /**
   * Get workload for a specific team member. A workspaceId is required
   * and the requester must belong to it (their own data is always
   * allowed).
   */
  async getMemberWorkload(
    userId: string,
    requesterId: string,
    workspaceId?: string,
  ): Promise<MemberWorkload> {
    // Reading your own workload needs no workspace context; viewing
    // ANOTHER member's does (email + current task leak otherwise).
    if (userId === requesterId) {
      if (
        workspaceId &&
        !(await this.prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId, userId: requesterId },
          },
          select: { id: true },
        }))
      ) {
        // You can look at your own work, but not scoped to a workspace
        // you don't belong to (tasks you can reach there are an
        // implementation detail of that workspace).
        workspaceId = undefined;
      }
      return this.collaborationRepository.getMemberWorkload(
        userId,
        workspaceId,
      );
    }
    if (!workspaceId) {
      throw new ForbiddenException(
        'workspaceId is required to view another member workload',
      );
    }
    await this.assertRequesterIsMember(requesterId, workspaceId);
    return this.collaborationRepository.getMemberWorkload(userId, workspaceId);
  }

  /**
   * Get suggestions for balancing workload
   */
  async getBalancingSuggestions(
    workspaceId: string,
    requesterId: string,
  ): Promise<WorkloadSuggestion[]> {
    await this.assertRequesterIsMember(requesterId, workspaceId);
    return this.collaborationRepository.getBalancingSuggestions(workspaceId);
  }
}
