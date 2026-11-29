import {
  Injectable,
  Inject,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import type {
  WorkspaceRepository,
  UserRepository,
  WorkspaceSettingsRepository,
  WorkspaceAuditLogRepository,
  WorkflowRepository,
  WorkspaceMemberRepository,
  HashService,
} from '@ordo-todo/core';
import {
  CreateWorkspaceUseCase,
  AddMemberToWorkspaceUseCase,
  RemoveMemberFromWorkspaceUseCase,
  SoftDeleteWorkspaceUseCase,
  RestoreWorkspaceUseCase,
  PermanentDeleteWorkspaceUseCase,
  GetDeletedWorkspacesUseCase,
  ArchiveWorkspaceUseCase,
  InviteMemberUseCase,
  AcceptInvitationUseCase,
  ChangeMemberRoleUseCase,
  CancelInvitationUseCase,
  LeaveWorkspaceUseCase,
  UpdateWorkspaceSettingsUseCase,
  GetWorkspaceSettingsUseCase,
  CreateAuditLogUseCase,
  GetWorkspaceAuditLogsUseCase,
  CreateWorkflowUseCase,
  MemberRole,
} from '@ordo-todo/core';
import type { WorkspaceInvitationRepository } from '@ordo-todo/core';
import type { Workspace } from '@ordo-todo/core';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { PrismaService } from '../database/prisma.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { EmailService } from '../email/email.service';

@Injectable()
export class WorkspacesService {
  constructor(
    @Inject('WorkspaceRepository')
    private readonly workspaceRepository: WorkspaceRepository,
    @Inject('WorkspaceInvitationRepository')
    private readonly invitationRepository: WorkspaceInvitationRepository,
    @Inject('UserRepository')
    private readonly userRepository: UserRepository,
    @Inject('WorkspaceSettingsRepository')
    private readonly settingsRepository: WorkspaceSettingsRepository,
    @Inject('WorkspaceAuditLogRepository')
    private readonly auditLogRepository: WorkspaceAuditLogRepository,
    @Inject('WorkflowRepository')
    private readonly workflowRepository: WorkflowRepository,
    @Inject('WorkspaceMemberRepository')
    private readonly workspaceMemberRepository: WorkspaceMemberRepository,
    @Inject('HashService')
    private readonly hashService: HashService,
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  /**
   * Creates a new workspace with the user as owner
   *
   * The workspace is created with a default workflow named "General".
   * The creator is automatically added as a WorkspaceMember with OWNER role
   * within the same transaction (handled by the repository).
   *
   * @param createWorkspaceDto - Workspace creation data
   * @param userId - ID of the user creating the workspace
   * @returns The created workspace
   * @throws ForbiddenException if user already has a workspace with the same slug
   */
  async create(createWorkspaceDto: CreateWorkspaceDto, userId: string) {
    // ODD 012 S4: el plan del dueño gobierna cuántos espacios puede crear
    await this.planLimits.assertWithinWorkspaceLimit(userId);

    // Get user to retrieve username for slug generation
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const username = user.props.username;

    // The CreateWorkspaceUseCase will generate slug automatically as username/workspace-name
    const createWorkspaceUseCase = new CreateWorkspaceUseCase(
      this.workspaceRepository,
      username,
    );

    const workspace = await createWorkspaceUseCase.execute(
      {
        ...createWorkspaceDto,
        tier: 'FREE',
        color: createWorkspaceDto.color ?? '#2563EB',
        ownerId: userId,
      },
      username,
    );

    // Note: The workspace repository already adds the creator as a WorkspaceMember with OWNER role
    // in the same transaction during workspace creation (see PrismaWorkspaceRepository.create)
    // So we don't need to call AddMemberToWorkspaceUseCase here

    // Create default workflow
    const createWorkflowUseCase = new CreateWorkflowUseCase(
      this.workflowRepository,
    );
    await createWorkflowUseCase.execute({
      name: 'General',
      workspaceId: workspace.id as string,
      description: 'Default workflow for general projects',
    });

    // Log workspace creation
    await this.createAuditLog(
      workspace.id as string,
      'WORKSPACE_CREATED',
      userId,
      {
        name: workspace.props.name,
        color: workspace.props.color,
      },
    );

    return {
      ...workspace.props,
      id: workspace.id,
      owner: {
        id: user.id,
        username: user.props.username,
        name: user.props.name,
        email: user.props.email,
      },
    };
  }

  /**
   * Lists all workspaces accessible to the user
   *
   * Returns workspaces where the user is either the owner or a member.
   * Includes statistics like project count, member count, and task count.
   *
   * @param userId - ID of the user
   * @returns Array of workspaces with statistics
   */
  async findAll(userId: string) {
    const workspaces = await this.workspaceRepository.findByUserId(userId);

    // One query for every distinct owner (no N+1)
    const ownerIds = [
      ...new Set(
        workspaces
          .map((workspace) => workspace.props.ownerId as string)
          .filter(Boolean),
      ),
    ];
    const owners = ownerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ownerIds } },
          select: {
            id: true,
            username: true,
            name: true,
            email: true,
          },
        })
      : [];
    const ownersById = new Map(owners.map((owner) => [owner.id, owner]));

    const results = workspaces.map((workspace) => {
      const owner = ownersById.get(workspace.props.ownerId as string);

      return {
        id: workspace.id,
        name: workspace.props.name,
        slug: workspace.props.slug,
        description: workspace.props.description,
        tier: workspace.props.tier,
        color: workspace.props.color,
        icon: workspace.props.icon,
        ownerId: workspace.props.ownerId,
        owner: owner
          ? {
              id: owner.id,
              username: owner.username,
              name: owner.name,
              email: owner.email,
            }
          : null,
        isArchived: workspace.props.isArchived,
        createdAt: workspace.props.createdAt,
        updatedAt: workspace.props.updatedAt,
        stats: workspace.props.stats,
      };
    });

    return results;
  }

  /**
   * Gets a workspace by ID
   *
   * @param id - Workspace ID
   * @returns Workspace data
   * @throws NotFoundException if workspace not found or deleted
   */
  async findOne(id: string) {
    const workspace = await this.workspaceRepository.findById(id);
    if (!workspace || workspace.props.isDeleted) {
      throw new NotFoundException('Workspace not found');
    }
    return workspace.props;
  }

  async findByUserAndSlug(username: string, slug: string) {
    // Fetch user by username using UserRepository
    const user = await this.userRepository.findByUsername(username);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Fetch workspace by ownerId and slug using WorkspaceRepository
    const workspace =
      await this.workspaceRepository.findByOwnerAndSlugWithStats(user.id, slug);

    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    return workspace;
  }

  async findBySlug(slug: string, userId: string) {
    const workspace = await this.workspaceRepository.findBySlug(slug, userId);
    if (!workspace || workspace.props.isDeleted) {
      throw new NotFoundException('Workspace not found');
    }
    return workspace.props;
  }

  async update(id: string, updateWorkspaceDto: UpdateWorkspaceDto) {
    const workspace = await this.workspaceRepository.findById(id);
    if (!workspace || workspace.props.isDeleted) {
      throw new NotFoundException('Workspace not found');
    }

    const updatedWorkspace = workspace.update(updateWorkspaceDto);
    await this.workspaceRepository.update(updatedWorkspace);

    // Log workspace update
    await this.createAuditLog(id, 'WORKSPACE_UPDATED', undefined, {
      changes: updateWorkspaceDto,
    });

    return updatedWorkspace.props;
  }

  async remove(id: string, userId: string) {
    const softDeleteUseCase = new SoftDeleteWorkspaceUseCase(
      this.workspaceRepository,
    );

    try {
      await softDeleteUseCase.execute(id, userId);

      // Log workspace deletion
      await this.createAuditLog(id, 'WORKSPACE_DELETED', userId);

      return { success: true };
    } catch (error) {
      if (error.message === 'Workspace not found') {
        throw new NotFoundException(error.message);
      }
      if (error.message === 'Unauthorized') {
        throw new ForbiddenException(
          'No tienes permisos para eliminar este workspace',
        );
      }
      throw error;
    }
  }

  async getDeleted(userId: string) {
    const getDeletedUseCase = new GetDeletedWorkspacesUseCase(
      this.workspaceRepository,
    );

    try {
      const workspaces = await getDeletedUseCase.execute(userId);
      return workspaces.map((w: Workspace) => ({
        ...w.props,
        id: w.id,
      }));
    } catch (error) {
      throw error;
    }
  }

  async restore(id: string, userId: string) {
    const restoreUseCase = new RestoreWorkspaceUseCase(
      this.workspaceRepository,
    );

    try {
      await restoreUseCase.execute(id, userId);

      // Log workspace restoration
      await this.createAuditLog(id, 'WORKSPACE_RESTORED', userId);

      return { success: true };
    } catch (error) {
      if (error.message === 'Workspace not found') {
        throw new NotFoundException(error.message);
      }
      if (error.message === 'Unauthorized') {
        throw new ForbiddenException(
          'No tienes permisos para restaurar este workspace',
        );
      }
      throw error;
    }
  }

  async permanentDelete(id: string, userId: string) {
    const permanentDeleteUseCase = new PermanentDeleteWorkspaceUseCase(
      this.workspaceRepository,
    );

    try {
      await permanentDeleteUseCase.execute(id, userId);

      return { success: true };
    } catch (error) {
      if (error.message === 'Workspace not found') {
        throw new NotFoundException(error.message);
      }
      if (error.message === 'Unauthorized') {
        throw new ForbiddenException(
          'No tienes permisos para eliminar este workspace permanentemente',
        );
      }
      if (error.message === 'Workspace must be soft deleted first') {
        throw new ForbiddenException(
          'El workspace debe ser eliminado temporalmente primero',
        );
      }
      throw error;
    }
  }

  async archive(id: string, userId: string) {
    const archiveUseCase = new ArchiveWorkspaceUseCase(
      this.workspaceRepository,
    );

    try {
      const workspace = await archiveUseCase.execute(id, userId);

      // Log workspace archive
      await this.createAuditLog(id, 'WORKSPACE_ARCHIVED', userId);

      return workspace.props;
    } catch (error) {
      if (error.message === 'Workspace not found') {
        throw new NotFoundException(error.message);
      }
      if (error.message === 'Unauthorized') {
        throw new ForbiddenException(
          'No tienes permisos para archivar este workspace',
        );
      }
      throw error;
    }
  }

  /**
   * Adds a member to a workspace
   *
   * This operation is idempotent - if the user is already a member,
   * their existing membership is returned without changes.
   *
   * @param workspaceId - ID of the workspace
   * @param addMemberDto - Member data (userId and optional role)
   * @returns The created or existing workspace member
   */

  /**
   * Soft-deleted workspaces are hidden from the app; administering
   * them (members, invitations, settings, audit) from either transport
   * was possible because no layer checked isDeleted (#545).
   */
  private async assertNotDeleted(workspaceId: string): Promise<void> {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { isDeleted: true },
    });
    if (workspace?.isDeleted) {
      throw new NotFoundException(
        'Workspace is in the trash; restore it first',
      );
    }
  }

  async addMember(workspaceId: string, addMemberDto: AddMemberDto) {
    await this.assertNotDeleted(workspaceId);

    const addMemberToWorkspaceUseCase = new AddMemberToWorkspaceUseCase(
      this.workspaceRepository,
    );
    const member = await addMemberToWorkspaceUseCase.execute(
      workspaceId,
      addMemberDto.userId,
      this.mapStringToMemberRole(addMemberDto.role) ?? MemberRole.MEMBER,
    );

    // Log member addition
    await this.createAuditLog(workspaceId, 'MEMBER_ADDED', undefined, {
      userId: addMemberDto.userId,
      role: addMemberDto.role ?? 'MEMBER',
    });

    return member.props;
  }

  /**
   * Removes a member from a workspace
   *
   * The workspace owner cannot be removed.
   *
   * @param workspaceId - ID of the workspace
   * @param userId - ID of the user to remove
   * @returns Success indicator
   * @throws Error if workspace not found, user not a member, or attempting to remove owner
   */
  async removeMember(workspaceId: string, userId: string) {
    await this.assertNotDeleted(workspaceId);
    const removeMemberFromWorkspaceUseCase =
      new RemoveMemberFromWorkspaceUseCase(this.workspaceRepository);
    await removeMemberFromWorkspaceUseCase.execute(workspaceId, userId);

    // Log member removal
    await this.createAuditLog(workspaceId, 'MEMBER_REMOVED', undefined, {
      userId,
    });

    return { success: true };
  }

  /**
   * Changes a member's role (W5, ODD 018 S3)
   *
   * OWNER/ADMIN reach this via the controller guard. The domain rules
   * (no OWNER assignment, owner untouchable, no self-changes) live in
   * the use case; every rule violation surfaces as 400.
   *
   * @param workspaceId - ID of the workspace
   * @param requesterId - ID of the user performing the change
   * @param dto - Target userId and the new role (ADMIN | MEMBER | VIEWER)
   */
  async changeMemberRole(
    workspaceId: string,
    requesterId: string,
    targetUserId: string,
    role: 'ADMIN' | 'MEMBER' | 'VIEWER',
  ) {
    await this.assertNotDeleted(workspaceId);
    const newRole = this.mapStringToMemberRole(role);
    if (!newRole) {
      throw new BadRequestException(`Invalid role: ${role}`);
    }

    const changeMemberRoleUseCase = new ChangeMemberRoleUseCase(
      this.workspaceRepository,
      this.workspaceMemberRepository,
    );
    try {
      await changeMemberRoleUseCase.execute(
        workspaceId,
        requesterId,
        targetUserId,
        newRole,
      );
    } catch (error) {
      if (
        error.message === 'Workspace not found' ||
        error.message === 'Member not found'
      ) {
        throw new NotFoundException(error.message);
      }
      throw new BadRequestException(error.message);
    }

    await this.createAuditLog(workspaceId, 'MEMBER_ROLE_CHANGED', requesterId, {
      userId: targetUserId,
      role,
    });

    return { success: true };
  }

  /**
   * Cancels a pending invitation (W5, ODD 018 S3)
   *
   * OWNER/ADMIN via controller guard. Only PENDING invitations can be
   * cancelled; accepted/expired ones keep their historical status.
   */
  async cancelInvitation(
    workspaceId: string,
    requesterId: string,
    invitationId: string,
  ) {
    await this.assertNotDeleted(workspaceId);
    const cancelInvitationUseCase = new CancelInvitationUseCase(
      this.invitationRepository,
    );
    try {
      await cancelInvitationUseCase.execute(workspaceId, invitationId);
    } catch (error) {
      if (error.message === 'Invitation not found') {
        throw new NotFoundException(error.message);
      }
      if (error.message === 'Invitation is not pending') {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    await this.createAuditLog(
      workspaceId,
      'INVITATION_CANCELLED',
      requesterId,
      { invitationId },
    );

    return { success: true };
  }

  /**
   * Leaves a workspace (W6, ODD 018 S3)
   *
   * Any member except the owner may leave. The owner gets a 400 until an
   * ownership-transfer flow exists.
   */
  async leaveWorkspace(workspaceId: string, userId: string) {
    await this.assertNotDeleted(workspaceId);
    const leaveWorkspaceUseCase = new LeaveWorkspaceUseCase(
      this.workspaceRepository,
    );
    try {
      await leaveWorkspaceUseCase.execute(workspaceId, userId);
    } catch (error) {
      if (
        error.message === 'Workspace not found' ||
        error.message === 'User is not a member of this workspace'
      ) {
        throw new NotFoundException(error.message);
      }
      if (error.message.startsWith('The workspace owner cannot leave')) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    await this.createAuditLog(workspaceId, 'MEMBER_LEFT', userId);

    return { success: true };
  }

  /**
   * Creates an invitation for a user to join a workspace
   *
   * Generates a secure token, hashes it, and stores the invitation.
   * The plain token is returned for development/testing (in production, this would be sent via email).
   *
   * @param workspaceId - ID of the workspace
   * @param userId - ID of the user creating the invitation
   * @param email - Email address of the user to invite
   * @param role - Role to assign when invitation is accepted
   * @returns Invitation data with dev token (for testing only)
   * @throws NotFoundException if workspace not found
   */
  async inviteMember(
    workspaceId: string,
    userId: string,
    email: string,
    role: Exclude<MemberRole, MemberRole.OWNER>,
  ) {
    await this.assertNotDeleted(workspaceId);
    const inviteMemberUseCase = new InviteMemberUseCase(
      this.workspaceRepository,
      this.invitationRepository,
      this.hashService,
    );

    try {
      const result = await inviteMemberUseCase.execute(
        workspaceId,
        email,
        role,
        userId,
      );

      // Log member invitation
      await this.createAuditLog(workspaceId, 'MEMBER_INVITED', userId, {
        email,
        role,
      });

      // Fetch workspace and inviter user details for email template
      const workspace = await this.workspaceRepository.findById(workspaceId);
      const inviter = await this.userRepository.findById(userId);

      // Dispatch invitation email via transactional EmailService
      await this.emailService.sendWorkspaceInvitation({
        to: email,
        inviterName:
          inviter?.props?.name || inviter?.props?.username || 'A team member',
        workspaceName: workspace?.props?.name || 'Workspace',
        workspaceColor: workspace?.props?.color,
        token: result.token,
      });

      return {
        success: true,
        message: 'Invitation created',
        invitationId: result.invitation.id,
        // Retain devToken for non-production environments to support automated tests
        ...(process.env.NODE_ENV !== 'production'
          ? { devToken: result.token }
          : {}),
      };
    } catch (error) {
      if (error.message === 'Workspace not found') {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }

  /**
   * Accepts a workspace invitation
   *
   * Validates the token, adds the user as a workspace member with the invited role,
   * and marks the invitation as accepted. This operation is idempotent - if the user
   * is already a member, the invitation is simply marked as accepted.
   *
   * @param token - Plain invitation token (from email)
   * @param userId - ID of the user accepting the invitation
   * @returns Success indicator
   * @throws NotFoundException if token is invalid or invitation expired
   */
  async acceptInvitation(token: string, userId: string) {
    const acceptInvitationUseCase = new AcceptInvitationUseCase(
      this.workspaceRepository,
      this.invitationRepository,
      this.hashService,
    );

    try {
      // 1. Fast path: Direct O(1) lookup using deterministic hash
      let matchedInvitation: Awaited<
        ReturnType<typeof this.invitationRepository.findByToken>
      > | null = null;

      try {
        const hashedToken = await this.hashService.hash(token);
        matchedInvitation =
          await this.invitationRepository.findByToken(hashedToken);
      } catch {
        // Fallback to legacy scan
      }

      // 2. Slow path: Fallback for legacy bcrypt hashes
      if (!matchedInvitation) {
        const pendingInvitations =
          await this.invitationRepository.findPendingInvitations();

        for (const invitation of pendingInvitations) {
          const isValid = await this.hashService.compare(
            token,
            invitation.props.tokenHash,
          );
          if (isValid) {
            matchedInvitation = invitation;
            break;
          }
        }
      }

      if (!matchedInvitation) {
        throw new NotFoundException('Invalid invitation token');
      }

      // T4: replay/cancelled guard — the fast-path lookup does not filter
      // by status, so an already-accepted or cancelled token must be
      // rejected here, before anything is mutated.
      if (matchedInvitation.props.status !== 'PENDING') {
        throw new NotFoundException('Invitation is not pending');
      }

      // W4 (ODD 018 S4): only the invited account may redeem the token.
      // Compared case-insensitively — providers and people capitalize
      // addresses freely, and the token itself is already the secret.
      const acceptingUser = await this.userRepository.findById(userId);
      const invitedEmail = (matchedInvitation.props.email ?? '')
        .trim()
        .toLowerCase();
      const acceptingEmail = acceptingUser?.email?.trim().toLowerCase();
      if (!acceptingEmail || acceptingEmail !== invitedEmail) {
        throw new ForbiddenException(
          'This invitation was sent to a different email address',
        );
      }

      const workspaceId = matchedInvitation.props.workspaceId;

      // Joining a workspace that is sitting in the trash must fail —
      // the invitation stays pending and works again after a restore.
      const target = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { isDeleted: true },
      });
      if (target?.isDeleted) {
        throw new NotFoundException('This workspace is currently unavailable');
      }

      await acceptInvitationUseCase.execute(token, userId);

      // Log invitation acceptance
      await this.createAuditLog(workspaceId, 'INVITATION_ACCEPTED', userId);

      return { success: true, message: 'Invitation accepted' };
    } catch (error) {
      if (
        error.message === 'Invalid invitation token' ||
        error.message === 'Invitation expired' ||
        error.message === 'Invitation is not pending'
      ) {
        throw new NotFoundException(error.message); // Or BadRequest
      }
      throw error;
    }
  }

  /**
   * Gets all members of a workspace, including the owner
   *
   * This method handles both regular workspaces (where owner is in the members table)
   * and legacy workspaces (where owner exists only in workspace.ownerId).
   *
   * For legacy workspaces, it creates a virtual owner entry and attempts auto-repair
   * by adding the owner to the members table asynchronously.
   *
   * @param workspaceId - The workspace ID
   * @returns Array of workspace members with user information
   */
  async getMembers(workspaceId: string) {
    await this.assertNotDeleted(workspaceId);
    // Get workspace to find owner
    const workspace = await this.workspaceRepository.findById(workspaceId);
    if (!workspace) {
      return [];
    }

    const ownerId = workspace.props.ownerId;

    // Get members from database
    const members = await this.workspaceRepository.listMembers(workspaceId);

    // Check if owner is in the members list
    const ownerInMembers = members.find((m) => m.props.userId === ownerId);

    // Build the result list
    const result: Array<{
      id: string;
      workspaceId: string;
      userId: string;
      role: string;
      joinedAt: Date;
      user: {
        id: string;
        name: string;
        email: string;
        image?: string | null;
      } | null;
    }> = [];

    // If owner exists but is NOT in members table, add them as a virtual OWNER member
    // This ensures backwards compatibility for workspaces created before the fix
    if (ownerId && !ownerInMembers) {
      const ownerUser = await this.userRepository.findById(ownerId);
      if (ownerUser) {
        result.push({
          id: `owner-${ownerId}`,
          workspaceId,
          userId: ownerId,
          role: 'OWNER',
          joinedAt: workspace.props.createdAt || new Date(),
          user: {
            id: ownerUser.id,
            name: ownerUser.props.name || ownerUser.props.username || 'Usuario',
            email: ownerUser.props.email || '',
            image: ownerUser.props.image,
          },
        });

        // Also try to persist the owner as member (non-blocking, fire and forget)
        this.ensureOwnerIsMember(workspaceId, ownerId).catch(() => {
          // Silently ignore errors - the virtual member will still show
        });
      }
    }

    // Add all members from the database
    for (const member of members) {
      const user = await this.userRepository.findById(member.props.userId);

      const memberData = {
        id: member.id as string,
        workspaceId: member.props.workspaceId,
        userId: member.props.userId,
        role: member.props.role,
        joinedAt: member.props.joinedAt,
        user: user
          ? {
              id: user.id,
              name: user.props.name || user.props.username || 'Usuario',
              email: user.props.email || '',
              image: user.props.image,
            }
          : null,
      };
      result.push(memberData);
    }

    return result;
  }

  /**
   * Helper to persist owner as workspace member (for legacy workspaces)
   * This is fire-and-forget to not block the getMembers response
   */
  private async ensureOwnerIsMember(
    workspaceId: string,
    ownerId: string,
  ): Promise<void> {
    try {
      const existingMember = await this.workspaceRepository.findMember(
        workspaceId,
        ownerId,
      );
      if (!existingMember) {
        const addMemberUseCase = new AddMemberToWorkspaceUseCase(
          this.workspaceRepository,
        );
        await addMemberUseCase.execute(workspaceId, ownerId, MemberRole.OWNER);
      }
    } catch {
      // Ignore errors - the owner will still appear via virtual member
    }
  }

  async getInvitations(workspaceId: string) {
    await this.assertNotDeleted(workspaceId);
    const invitations =
      await this.invitationRepository.findByWorkspaceId(workspaceId);
    return invitations.map((i) => i.props);
  }

  // ============ WORKSPACE SETTINGS ============

  async getSettings(workspaceId: string) {
    await this.assertNotDeleted(workspaceId);
    const getSettingsUseCase = new GetWorkspaceSettingsUseCase(
      this.settingsRepository,
    );

    const settings = await getSettingsUseCase.execute({ workspaceId });
    return settings ? settings.props : null;
  }

  async updateSettings(
    workspaceId: string,
    settingsDto: {
      defaultView?: 'LIST' | 'KANBAN' | 'CALENDAR' | 'TIMELINE' | 'FOCUS';
      defaultDueTime?: number;
      timezone?: string;
      locale?: string;
    },
  ) {
    await this.assertNotDeleted(workspaceId);
    const updateSettingsUseCase = new UpdateWorkspaceSettingsUseCase(
      this.settingsRepository,
    );

    const settings = await updateSettingsUseCase.execute({
      workspaceId,
      ...settingsDto,
    });

    // Log the settings update
    await this.createAuditLog(workspaceId, 'SETTINGS_UPDATED', undefined, {
      changes: settingsDto,
    });

    return settings.props;
  }

  // ============ AUDIT LOGS ============

  async getAuditLogs(workspaceId: string, limit?: number, offset?: number) {
    await this.assertNotDeleted(workspaceId);
    const getAuditLogsUseCase = new GetWorkspaceAuditLogsUseCase(
      this.auditLogRepository,
    );

    const result = await getAuditLogsUseCase.execute({
      workspaceId,
      limit,
      offset,
    });

    return {
      logs: result.logs.map((log) => log.props),
      total: result.total,
    };
  }

  async createAuditLog(
    workspaceId: string,
    action: string,
    actorId?: string,
    payload?: Record<string, any>,
  ) {
    const createAuditLogUseCase = new CreateAuditLogUseCase(
      this.auditLogRepository,
    );

    const log = await createAuditLogUseCase.execute({
      workspaceId,
      actorId,
      action: action as any, // Type assertion for flexibility
      payload,
    });

    return log.props;
  }

  private mapStringToMemberRole(
    role?: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER',
  ): MemberRole | undefined {
    if (!role) return undefined;
    switch (role) {
      case 'OWNER':
        return MemberRole.OWNER;
      case 'ADMIN':
        return MemberRole.ADMIN;
      case 'MEMBER':
        return MemberRole.MEMBER;
      case 'VIEWER':
        return MemberRole.VIEWER;
    }
  }
}
