import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpProtocolService } from './mcp-protocol.service';
import { MCP_TOOL_SCOPES } from './mcp-tool-scopes';
import { mcpContext } from './mcp-context';
import { AuthAuditService } from '../auth/auth-audit.service';
import { AuthEventType } from '../auth/types/auth-event.types';
import { V1TasksService } from '../v1/v1-tasks.service';
import { V1ProjectsService } from '../v1/v1-projects.service';
import { V1CommentsService } from '../v1/v1-comments.service';
import { TasksService } from '../tasks/tasks.service';
import { DayPlanService } from '../tasks/day-plan.service';
import type { CreateRecurrenceDto } from '../tasks/dto/create-task.dto';
import { RiskAlertService } from '../scheduling/risk-alert.service';
import { SemanticSearchService } from '../search/semantic-search.service';
import { HabitsService } from '../habits/habits.service';
import { ObjectivesService } from '../objectives/objectives.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { ProjectsService } from '../projects/projects.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { CustomFieldType } from '../custom-fields/dto/custom-field.dto';
import type { MeetingAnalysis } from '../meetings/meeting-assistant.service';
import { TimersService } from '../timers/timers.service';
import { NotesService } from '../notes/notes.service';
import { TagsService } from '../tags/tags.service';
import { MeetingAssistantService } from '../meetings/meeting-assistant.service';
import { PrismaService } from '../database/prisma.service';
import { MemberRole } from '@ordo-todo/core';

function text(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function toolError(message: string, extra?: Record<string, unknown>) {
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ error: message, ...extra }),
      },
    ],
  };
}

/**
 * MCP tool annotations: let clients classify calls before running them
 * (ChatGPT asks for less confirmation on reads and more on destructive
 * operations). Mutating-but-reversible tools (create/update/complete)
 * keep the spec defaults.
 */
const READ_ONLY = { annotations: { readOnlyHint: true } } as const;
const DESTRUCTIVE = {
  annotations: { readOnlyHint: false, destructiveHint: true },
} as const;

/** Roles that may administer a workspace (mirrors the REST @Roles). */
const WORKSPACE_ADMIN_ROLES: MemberRole[] = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
];

/**
 * Zod string → core enum for services typed against MemberRole (the
 * core and Prisma enums hold the same strings but are nominal types).
 */
function toMemberRole(
  role: 'ADMIN' | 'MEMBER' | 'VIEWER',
): Exclude<MemberRole, MemberRole.OWNER> {
  if (role === 'ADMIN') return MemberRole.ADMIN;
  if (role === 'VIEWER') return MemberRole.VIEWER;
  return MemberRole.MEMBER;
}

/** UTC-day boundaries for the due filters (prod runs UTC; see specs). */
function utcDayBounds(reference = new Date()) {
  const startOfToday = new Date(
    Date.UTC(
      reference.getUTCFullYear(),
      reference.getUTCMonth(),
      reference.getUTCDate(),
    ),
  );
  return {
    startOfToday,
    endOfToday: new Date(startOfToday.getTime() + 86_400_000),
  };
}

interface TaskDueFilter {
  due?: 'today' | 'overdue' | 'week';
}

function matchesDueFilter(
  task: { dueDate?: Date | null; doDate?: Date | null; status?: string },
  filter: TaskDueFilter,
  now = new Date(),
): boolean {
  if (!filter.due) return true;
  const { startOfToday, endOfToday } = utcDayBounds(now);
  const due = task.dueDate ?? task.doDate ?? null;
  if (filter.due === 'overdue') {
    return (
      task.status !== 'COMPLETED' &&
      task.status !== 'CANCELLED' &&
      task.dueDate !== null &&
      task.dueDate !== undefined &&
      task.dueDate.getTime() < startOfToday.getTime()
    );
  }
  if (!due) return false;
  const time = new Date(due).getTime();
  if (filter.due === 'today')
    return time >= startOfToday.getTime() && time < endOfToday.getTime();
  // week: due (or planned) from the start of the UTC day through +7 days
  // (includes tasks due earlier today).
  const start = startOfToday.getTime();
  return time >= start && time < start + 7 * 86_400_000;
}

/**
 * Registers the `ordo_*` domain tools on the MCP server (S3).
 *
 * Every tool resolves the token owner from the ambient {@link mcpContext}
 * (populated per-request by the controller after {@link McpAuthGuard}),
 * enforces its required scope from {@link MCP_TOOL_SCOPES}, and delegates
 * to the public `/v1` services — the same contract external REST clients
 * use, so behavior stays identical across transports.
 */
@Injectable()
export class McpCatalogService implements OnModuleInit {
  private readonly logger = new Logger(McpCatalogService.name);

  /**
   * Tools that mutate state. Every successful call is audit-logged
   * (S5); read tools are not logged to keep the audit signal clean.
   */
  private static readonly MUTATING_TOOLS = new Set([
    'ordo_task_create',
    'ordo_task_update',
    'ordo_task_complete',
    'ordo_task_delete',
    'ordo_project_create',
    'ordo_project_update',
    'ordo_comment_add',
    'ordo_habit_complete',
    'ordo_day_plan_apply',
    'ordo_timer_start',
    'ordo_timer_stop',
    'ordo_timer_pause',
    'ordo_timer_resume',
    'ordo_note_create',
    'ordo_habit_create',
    'ordo_tag_add_to_task',
    'ordo_task_assign',
    'ordo_workspace_create',
    'ordo_workspace_update',
    'ordo_workspace_archive',
    'ordo_workspace_delete',
    'ordo_workspace_restore',
    'ordo_workspace_member_add',
    'ordo_workspace_member_remove',
    'ordo_workspace_member_role',
    'ordo_workspace_leave',
    'ordo_workspace_invite',
    'ordo_workspace_invitation_cancel',
    'ordo_workspace_settings_update',
    'ordo_project_archive',
    'ordo_project_complete',
    'ordo_project_delete',
    'ordo_project_restore',
    'ordo_objective_create',
    'ordo_objective_update',
    'ordo_objective_delete',
    'ordo_key_result_create',
    'ordo_key_result_update',
    'ordo_key_result_task_add',
    'ordo_key_result_task_remove',
    'ordo_subtask_create',
    'ordo_task_dependency_add',
    'ordo_task_dependency_remove',
    'ordo_meeting_save',
    'ordo_meeting_tasks_convert',
    'ordo_note_update',
    'ordo_note_delete',
    'ordo_notification_read',
    'ordo_notification_read_all',
    'ordo_custom_field_create',
    'ordo_task_custom_values_set',
  ]);

  constructor(
    private readonly protocol: McpProtocolService,
    private readonly v1Tasks: V1TasksService,
    private readonly v1Projects: V1ProjectsService,
    private readonly v1Comments: V1CommentsService,
    private readonly tasksService: TasksService,
    private readonly dayPlanService: DayPlanService,
    // ODD 005 S6+T4b: risks ride along with the plan. McpModule imports
    // SchedulingModule directly; no cycle (Scheduling never imports Mcp).
    private readonly riskAlerts: RiskAlertService,
    private readonly searchService: SemanticSearchService,
    private readonly habitsService: HabitsService,
    private readonly objectivesService: ObjectivesService,
    private readonly workspacesService: WorkspacesService,
    private readonly projectsService: ProjectsService,
    private readonly workflowsService: WorkflowsService,
    private readonly analyticsService: AnalyticsService,
    private readonly notificationsService: NotificationsService,
    private readonly customFieldsService: CustomFieldsService,
    private readonly timersService: TimersService,
    private readonly notesService: NotesService,
    private readonly tagsService: TagsService,
    private readonly meetingsService: MeetingAssistantService,
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(AuthAuditService)
    private readonly audit?: AuthAuditService,
  ) {}

  onModuleInit(): void {
    const server = this.protocol.getServer();
    this.registerSearchTools(server);
    this.registerWorkspaceTools(server);
    this.registerTaskTools(server);
    this.registerProjectTools(server);
    this.registerCommentTools(server);
    this.registerHabitTools(server);
    this.registerObjectiveTools(server);
    this.registerUserTools(server);
    this.registerDayPlanTools(server);
    this.registerTimerTools(server);
    this.registerNoteTools(server);
    this.registerTagTools(server);
    this.registerMeetingTools(server);
    this.registerAnalyticsTools(server);
    this.registerNotificationTools(server);
    this.registerCustomFieldTools(server);
    this.registerTeamTools(server);
    this.logger.log(
      `MCP catalog registered (${Object.keys(MCP_TOOL_SCOPES).length} tools)`,
    );
  }

  /**
   * Effective role of the token owner in a workspace. Workspaces
   * predating the member table have an `ownerId` without a member row —
   * WorkspaceGuard auto-repairs that on the fly over REST (creating the
   * OWNER row); here the owner fallback is computed without the
   * write-side repair so the same user keeps the same effective powers
   * on both transports.
   */
  private async effectiveWorkspaceRole(
    userId: string,
    workspaceId: string,
  ): Promise<MemberRole | null> {
    const [member, workspace] = await Promise.all([
      this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { role: true },
      }),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { ownerId: true },
      }),
    ]);
    return (
      (member?.role as MemberRole | undefined) ??
      (workspace?.ownerId === userId ? MemberRole.OWNER : null)
    );
  }

  /**
   * Role gate for the workspace admin surface (update, archive, members,
   * invitations, settings, audit). The REST controller enforces these
   * roles through WorkspaceGuard, but the service layer predates that,
   * so the catalog is the gate on the MCP transport.
   */
  private async assertWorkspaceRole(
    userId: string,
    workspaceId: string,
    allowed: MemberRole[],
  ): Promise<void> {
    const effective = await this.effectiveWorkspaceRole(userId, workspaceId);
    if (!effective) {
      throw new ForbiddenException('Not a member of this workspace');
    }
    if (!allowed.includes(effective)) {
      throw new ForbiddenException(
        `Requires role: ${allowed.join(' or ')} (yours: ${effective})`,
      );
    }
  }

  /**
   * Workspace membership gate for the workspace-scoped services (notes,
   * tags) whose own layer predates user checks. TagsService and the tag
   * repository take no userId at all, so the catalog is the gate.
   */
  private async assertWorkspaceMember(
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    await this.assertWorkspaceRole(userId, workspaceId, [
      MemberRole.OWNER,
      MemberRole.ADMIN,
      MemberRole.MEMBER,
      MemberRole.VIEWER,
    ]);
  }

  private requireScope(tool: string, scopes: string[]): void {
    const required = MCP_TOOL_SCOPES[tool];
    if (required && !scopes.includes(required)) {
      throw Object.assign(
        new Error(
          `Tool ${tool} requires scope "${required}" (granted: ${scopes.join(', ') || 'none'})`,
        ),
        { code: 'MCP_INSUFFICIENT_SCOPE', missingScopes: [required] },
      );
    }
  }

  private async guarded<T>(
    tool: string,
    fn: (userId: string) => Promise<T>,
  ): Promise<ReturnType<typeof text> | ReturnType<typeof toolError>> {
    try {
      const { userId, scopes } = mcpContext();
      this.requireScope(tool, scopes);
      const result = await fn(userId);
      if (McpCatalogService.MUTATING_TOOLS.has(tool)) {
        await this.audit?.logEvent({
          type: AuthEventType.MCP_TOOL_CALL,
          userId,
          timestamp: new Date(),
          metadata: { tool },
        });
      }
      return text(result);
    } catch (error) {
      const err = error as Error & {
        code?: string;
        missingScopes?: string[];
      };
      if (err.code === 'MCP_UNAUTHENTICATED') {
        return toolError('Not authenticated: call within an MCP request');
      }
      if (err.code === 'MCP_INSUFFICIENT_SCOPE') {
        return toolError(err.message, { missingScopes: err.missingScopes });
      }
      this.logger.warn(`Tool ${tool} failed: ${err.message}`);
      return toolError(err.message);
    }
  }

  /**
   * projectId → { name, workspaceId, workspaceName } for every project
   * the token owner can see. One round-trip per call, reused by the
   * task/project tools so agents always see human-readable names and
   * can disambiguate same-named projects across workspaces.
   */
  private async projectContext(
    userId: string,
  ): Promise<
    Map<
      string,
      { name: string; workspaceId: string; workspaceName: string | null }
    >
  > {
    const [projects, workspaces] = await Promise.all([
      this.v1Projects.list(userId),
      this.workspacesService.findAll(userId),
    ]);
    // Workspace entity ids are loosely typed upstream; every caller here
    // (and every project.workspaceId) is a DB cuid string.
    const workspaceNames = new Map(
      workspaces.map((workspace) => [String(workspace.id), workspace.name]),
    );
    return new Map(
      projects.map((project) => [
        String(project.id),
        {
          name: project.name,
          workspaceId: project.workspaceId,
          workspaceName: workspaceNames.get(project.workspaceId) ?? null,
        },
      ]),
    );
  }

  private registerSearchTools(server: McpServer): void {
    server.registerTool(
      'ordo_search',
      {
        title: 'Search Ordo',
        description:
          'Semantic search across tasks, projects and habits. Returns matching items with titles and ids.',
        ...READ_ONLY,
        inputSchema: z.object({
          query: z.string().min(1).describe('Natural language query'),
          limit: z.number().int().min(1).max(50).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_search', async (userId) => {
          const result = await this.searchService.search(userId, args.query, {
            limit: args.limit ?? 10,
          });
          return {
            results: result.results,
            totalCount: result.totalCount,
          };
        }),
    );

    server.registerTool(
      'ordo_search_ask',
      {
        title: 'Ask about my work',
        description:
          'Natural-language question over my data (AI-generated; answers in Spanish). Use for questions, not for exhaustive listings.',
        ...READ_ONLY,
        inputSchema: z.object({ question: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_search_ask', (userId) =>
          this.searchService.ask(userId, args.question),
        ),
    );
  }

  /**
   * Project tools. Read/create/update/delete delegate to the `/v1`
   * service (whose role checks now mirror ProjectGuard: MEMBER+ writes,
   * ADMIN+ deletes); archive/complete/restore/trash delegate to the
   * internal ProjectsService with the catalog as the role gate — the
   * same pattern as the workspace admin tools.
   */
  private registerProjectTools(server: McpServer): void {
    server.registerTool(
      'ordo_project_list',
      {
        title: 'List projects',
        description:
          'List my projects with their workspace id and name (disambiguates same-named projects across workspaces). Flags: archived, completed.',
        ...READ_ONLY,
        inputSchema: z.object({
          workspaceId: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_list', async (userId) => {
          const [projects, workspaces] = await Promise.all([
            this.v1Projects.list(userId),
            this.workspacesService.findAll(userId),
          ]);
          const workspaceNames = new Map(
            workspaces.map((workspace) => [
              String(workspace.id),
              workspace.name,
            ]),
          );
          // Projects of soft-deleted workspaces are gone for the app;
          // hide them from agents too (their names resolve to null).
          const enriched = projects
            .filter((project) => workspaceNames.has(project.workspaceId))
            .filter(
              (project) =>
                !args.workspaceId || project.workspaceId === args.workspaceId,
            )
            .map((project) => ({
              ...project,
              workspaceName: workspaceNames.get(project.workspaceId) ?? null,
            }));
          return { projects: enriched, totalCount: enriched.length };
        }),
    );

    server.registerTool(
      'ordo_project_get',
      {
        title: 'Get project',
        description:
          'Get a project by id with its workspace name and owner id. Use ordo_project_list to find ids.',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_get', async (userId) => {
          const project = await this.v1Projects.get(userId, args.id);
          const context = await this.projectContext(userId);
          return {
            ...project,
            workspaceName: context.get(args.id)?.workspaceName ?? null,
          };
        }),
    );

    server.registerTool(
      'ordo_project_create',
      {
        title: 'Create project',
        description:
          'Create a project in one of my workspaces (I must be MEMBER or above). The workflow groups it (get candidates with ordo_workflow_list); it defaults to the workspace first workflow.',
        inputSchema: z.object({
          name: z.string().min(1),
          workspaceId: z.string().min(1),
          description: z.string().optional(),
          color: z.string().optional().describe('Hex color, e.g. #7C3AED'),
          icon: z.string().optional(),
          workflowId: z
            .string()
            .optional()
            .describe('Grouping workflow; see ordo_workflow_list'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_create', async (userId) => {
          const project = await this.v1Projects.create(userId, {
            name: args.name,
            workspaceId: args.workspaceId,
            description: args.description,
            ...(args.color !== undefined && { color: args.color }),
            ...(args.icon !== undefined && { icon: args.icon }),
            ...(args.workflowId !== undefined && {
              workflowId: args.workflowId,
            }),
          });
          const context = await this.projectContext(userId);
          return {
            ...project,
            workspaceName:
              context.get(String(project.id))?.workspaceName ?? null,
          };
        }),
    );

    server.registerTool(
      'ordo_project_update',
      {
        title: 'Update project',
        description:
          "Update a project's name/description/color/icon (workspace MEMBER or above).",
        inputSchema: z.object({
          id: z.string().min(1),
          name: z.string().min(1).optional(),
          description: z.string().optional(),
          color: z.string().optional().describe('Hex color, e.g. #7C3AED'),
          icon: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_update', async (userId) => {
          const project = await this.v1Projects.update(userId, args.id, {
            ...(args.name !== undefined && { name: args.name }),
            ...(args.description !== undefined && {
              description: args.description,
            }),
            ...(args.color !== undefined && { color: args.color }),
            ...(args.icon !== undefined && { icon: args.icon }),
          });
          const context = await this.projectContext(userId);
          return {
            ...project,
            workspaceName: context.get(args.id)?.workspaceName ?? null,
          };
        }),
    );

    server.registerTool(
      'ordo_project_archive',
      {
        title: 'Archive project',
        description:
          'Toggle a project between archived and active (hidden from the daily flow, not deleted). Requires workspace OWNER or ADMIN.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_archive', async (userId) => {
          const workspaceId = await this.assertProjectAccess(
            userId,
            args.id,
            WORKSPACE_ADMIN_ROLES,
            'archive',
          );
          const project = await this.projectsService.archive(args.id);
          return {
            id: args.id,
            name: project.name,
            archived: project.isArchived,
            workspaceId,
          };
        }),
    );

    server.registerTool(
      'ordo_project_complete',
      {
        title: 'Complete project',
        description:
          'Mark a project completed (one-way; the app has no un-complete). Requires workspace MEMBER or above.',
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_complete', async (userId) => {
          const workspaceId = await this.assertProjectAccess(
            userId,
            args.id,
            [MemberRole.OWNER, MemberRole.ADMIN, MemberRole.MEMBER],
            'complete',
          );
          const project = await this.projectsService.complete(args.id);
          return {
            id: args.id,
            name: project.name,
            completed: true,
            completedAt: project.completedAt,
            workspaceId,
          };
        }),
    );

    server.registerTool(
      'ordo_project_delete',
      {
        title: 'Delete project',
        description:
          'Soft-delete a project (recoverable with ordo_project_restore; permanent deletion is only available in the web UI). Tasks are kept but orphaned from the board. Requires workspace OWNER or ADMIN.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_delete', async (userId) => {
          const workspaceId = await this.assertProjectAccess(
            userId,
            args.id,
            WORKSPACE_ADMIN_ROLES,
            'delete',
          );
          await this.projectsService.remove(args.id);
          return { success: true, projectId: args.id, workspaceId };
        }),
    );

    server.registerTool(
      'ordo_project_restore',
      {
        title: 'Restore project',
        description:
          'Restore a soft-deleted project. Requires workspace OWNER or ADMIN. Use ordo_project_deleted to find candidates.',
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_restore', async (userId) => {
          const workspaceId = await this.assertProjectAccess(
            userId,
            args.id,
            WORKSPACE_ADMIN_ROLES,
            'restore',
          );
          await this.projectsService.restore(args.id);
          return { success: true, projectId: args.id, workspaceId };
        }),
    );

    server.registerTool(
      'ordo_project_deleted',
      {
        title: 'List deleted projects',
        description:
          'List the soft-deleted projects (the trash) of a workspace I belong to.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_project_deleted', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          const projects = await this.projectsService.getDeleted(
            args.workspaceId,
          );
          return {
            projects: projects.map((project) => ({
              id: project.id,
              name: project.props.name,
              slug: project.props.slug,
              deletedAt: project.props.deletedAt ?? null,
            })),
            totalCount: projects.length,
          };
        }),
    );

    server.registerTool(
      'ordo_workflow_list',
      {
        title: 'List workflows',
        description:
          'List the project groups (workflows) of a workspace I belong to. Their ids are accepted by ordo_project_create.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workflow_list', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          const workflows = await this.workflowsService.findAll(
            args.workspaceId,
          );
          return {
            workflows: workflows.map((workflow) => ({
              id: workflow.id,
              name: workflow.name,
              description: workflow.description ?? null,
              color: workflow.color,
              position: workflow.position,
            })),
            totalCount: workflows.length,
          };
        }),
    );
  }

  /**
   * 404-first gate for project-id tools: resolves the workspace and
   * enforces the caller's workspace role before the service runs, so a
   * MEMBER cannot archive/delete. A stranger gets the same
   * not-a-member error as over REST (ids are unguessable cuids).
   */
  private async assertProjectAccess(
    userId: string,
    projectId: string,
    allowed: MemberRole[],
    action: string,
  ): Promise<string> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { workspaceId: true },
    });
    if (!project) {
      throw new NotFoundException(`Project not found: ${projectId}`);
    }
    try {
      await this.assertWorkspaceRole(userId, project.workspaceId, allowed);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw new ForbiddenException(
          `Only workspace ${allowed.join('/')}s can ${action} projects in it`,
        );
      }
      throw error;
    }
    return project.workspaceId;
  }

  /**
   * Access probe + workspace-role gate for a task id: first the v1
   * read probe (owner/assignee/workspace member, 404-first), then the
   * role check in the task's workspace — the REST contract for task
   * writes is TaskGuard + MEMBER+, and services like createSubtask
   * only check parent existence, so the catalog is the gate.
   */
  private async assertTaskWorkspaceRole(
    userId: string,
    taskId: string,
    allowed: MemberRole[],
  ): Promise<string | undefined> {
    await this.v1Tasks.get(userId, taskId);
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { project: { select: { workspaceId: true } } },
    });
    if (!task) {
      throw new NotFoundException(`Task not found: ${taskId}`);
    }
    const workspaceId = task.project?.workspaceId;
    // Express tasks have no workspace: the v1 probe already scoped them
    // to the owner, so nothing further to check.
    if (workspaceId) {
      await this.assertWorkspaceRole(userId, workspaceId, allowed);
    }
    return workspaceId;
  }

  /**
   * Workspace tools. Delegates to WorkspacesService — the same contract
   * as the REST controller — but the admin role checks that REST gets
   * from WorkspaceGuard live here (assertWorkspaceRole), because the
   * service layer predates per-role guards.
   */
  private registerWorkspaceTools(server: McpServer): void {
    server.registerTool(
      'ordo_workspace_list',
      {
        title: 'List workspaces',
        description:
          'List my workspaces (id, name, slug, tier, member count, my role). Call this FIRST: its ids feed ordo_project_create, ordo_task_list and every other ordo_workspace_* tool.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_workspace_list', async (userId) => {
          const workspaces = await this.workspacesService.findAll(userId);
          // One round-trip for every membership; the ownerId fallback
          // covers legacy workspaces without a member row.
          const memberships = await this.prisma.workspaceMember.findMany({
            where: { userId },
            select: { workspaceId: true, role: true },
          });
          const roleByWorkspace = new Map<string, MemberRole>(
            memberships.map((membership) => [
              membership.workspaceId,
              membership.role as MemberRole,
            ]),
          );
          return {
            workspaces: workspaces.map((workspace) => ({
              id: workspace.id,
              name: workspace.name,
              slug: workspace.slug,
              description: workspace.description ?? null,
              tier: workspace.tier,
              isArchived: workspace.isArchived,
              memberCount: workspace.stats?.memberCount ?? 1,
              myRole:
                roleByWorkspace.get(String(workspace.id)) ??
                (workspace.ownerId === userId ? MemberRole.OWNER : null),
            })),
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_get',
      {
        title: 'Get workspace',
        description:
          'Get one workspace by id with its stats and my role in it (settings included for OWNER/ADMIN). Use ordo_workspace_list to find ids.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_get', async (userId) => {
          const role = await this.effectiveWorkspaceRole(
            userId,
            args.workspaceId,
          );
          if (!role) {
            throw new ForbiddenException('Not a member of this workspace');
          }
          const workspace = await this.workspacesService.findOne(
            args.workspaceId,
          );
          const isAdmin =
            role === MemberRole.OWNER || role === MemberRole.ADMIN;
          return {
            id: args.workspaceId,
            name: workspace.name,
            slug: workspace.slug,
            description: workspace.description ?? null,
            tier: workspace.tier,
            color: workspace.color,
            icon: workspace.icon ?? null,
            ownerId: workspace.ownerId ?? null,
            isArchived: workspace.isArchived,
            myRole: role,
            stats: workspace.stats ?? null,
            ...(isAdmin
              ? {
                  settings: await this.workspacesService
                    .getSettings(args.workspaceId)
                    .catch((error) => {
                      // A trashed workspace hard-fails the settings
                      // sub-read; the record itself is still useful.
                      if (error instanceof NotFoundException) {
                        return null;
                      }
                      throw error;
                    }),
                }
              : {}),
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_create',
      {
        title: 'Create workspace',
        description:
          'Create a workspace I will own (slug is generated from the name; plan limits apply). Then use ordo_project_create with its id.',
        inputSchema: z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          color: z.string().optional().describe('Hex color, e.g. #7C3AED'),
          icon: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_create', async (userId) => {
          const workspace = await this.workspacesService.create(
            {
              name: args.name,
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.color !== undefined && { color: args.color }),
              ...(args.icon !== undefined && { icon: args.icon }),
            },
            userId,
          );
          return {
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            description: workspace.description ?? null,
            tier: workspace.tier,
            color: workspace.color,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_update',
      {
        title: 'Update workspace',
        description:
          'Update a workspace name/description/color/icon. Requires OWNER or ADMIN.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          name: z.string().min(1).optional(),
          description: z.string().optional(),
          color: z.string().optional().describe('Hex color, e.g. #7C3AED'),
          icon: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_update', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const workspace = await this.workspacesService.update(
            args.workspaceId,
            {
              ...(args.name !== undefined && { name: args.name }),
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.color !== undefined && { color: args.color }),
              ...(args.icon !== undefined && { icon: args.icon }),
            },
          );
          return {
            id: args.workspaceId,
            name: workspace.name,
            slug: workspace.slug,
            description: workspace.description ?? null,
            color: workspace.color,
            icon: workspace.icon ?? null,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_archive',
      {
        title: 'Archive workspace',
        description:
          'Archive a workspace (hidden from the daily flow, not deleted). Requires OWNER.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_archive', async (userId) => {
          await this.assertWorkspaceRole(userId, args.workspaceId, [
            MemberRole.OWNER,
          ]);
          const workspace = await this.workspacesService.archive(
            args.workspaceId,
            userId,
          );
          return {
            id: args.workspaceId,
            name: workspace.name,
            isArchived: workspace.isArchived,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_delete',
      {
        title: 'Delete workspace',
        description:
          'Soft-delete a workspace (recoverable with ordo_workspace_restore; permanent deletion is only available in the web UI). Requires OWNER.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_delete', async (userId) => {
          await this.assertWorkspaceRole(userId, args.workspaceId, [
            MemberRole.OWNER,
          ]);
          await this.workspacesService.remove(args.workspaceId, userId);
          return { success: true, workspaceId: args.workspaceId };
        }),
    );

    server.registerTool(
      'ordo_workspace_restore',
      {
        title: 'Restore workspace',
        description:
          'Restore a soft-deleted workspace. Requires OWNER. Use ordo_workspace_deleted to find candidates.',
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_restore', async (userId) => {
          await this.assertWorkspaceRole(userId, args.workspaceId, [
            MemberRole.OWNER,
          ]);
          await this.workspacesService.restore(args.workspaceId, userId);
          return { success: true, workspaceId: args.workspaceId };
        }),
    );

    server.registerTool(
      'ordo_workspace_deleted',
      {
        title: 'List deleted workspaces',
        description:
          'List my soft-deleted workspaces (the trash) with their deletion dates.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_workspace_deleted', async (userId) => {
          const workspaces = await this.workspacesService.getDeleted(userId);
          return {
            workspaces: workspaces.map((workspace) => ({
              id: workspace.id,
              name: workspace.name,
              slug: workspace.slug,
              deletedAt: workspace.deletedAt,
            })),
            totalCount: workspaces.length,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_settings_update',
      {
        title: 'Update workspace settings',
        description:
          'Update workspace defaults: view, due time, timezone, locale. Requires OWNER or ADMIN.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          defaultView: z
            .enum(['LIST', 'KANBAN', 'CALENDAR', 'TIMELINE', 'FOCUS'])
            .optional(),
          defaultDueTime: z
            .number()
            .int()
            .min(0)
            .max(1439)
            .optional()
            .describe('Minutes from day start, e.g. 540 for 09:00'),
          timezone: z
            .string()
            .optional()
            .describe('IANA name, e.g. Europe/Madrid'),
          locale: z.string().optional().describe('e.g. en, es, pt-BR'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_settings_update', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const settings = await this.workspacesService.updateSettings(
            args.workspaceId,
            {
              ...(args.defaultView !== undefined && {
                defaultView: args.defaultView,
              }),
              ...(args.defaultDueTime !== undefined && {
                defaultDueTime: args.defaultDueTime,
              }),
              ...(args.timezone !== undefined && { timezone: args.timezone }),
              ...(args.locale !== undefined && { locale: args.locale }),
            },
          );
          return { workspaceId: args.workspaceId, settings };
        }),
    );

    server.registerTool(
      'ordo_workspace_invitations',
      {
        title: 'List workspace invitations',
        description:
          'List the invitations of a workspace with their status (PENDING/ACCEPTED/EXPIRED/CANCELLED). Requires OWNER or ADMIN.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_invitations', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const invitations = await this.workspacesService.getInvitations(
            args.workspaceId,
          );
          return {
            invitations: invitations.map((invitation) => ({
              id: invitation.id,
              email: invitation.email,
              role: invitation.role,
              status: invitation.status,
              expiresAt: invitation.expiresAt,
            })),
            totalCount: invitations.length,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_invitation_cancel',
      {
        title: 'Cancel workspace invitation',
        description:
          'Cancel a PENDING invitation so its link stops working. Requires OWNER or ADMIN.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          invitationId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_invitation_cancel', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          await this.workspacesService.cancelInvitation(
            args.workspaceId,
            userId,
            args.invitationId,
          );
          return { success: true, invitationId: args.invitationId };
        }),
    );

    server.registerTool(
      'ordo_workspace_audit',
      {
        title: 'Workspace audit log',
        description:
          'Recent audit trail of a workspace (member/invitation/settings changes). Requires OWNER or ADMIN.',
        ...READ_ONLY,
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          limit: z.number().int().min(1).max(100).optional(),
          offset: z.number().int().min(0).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_audit', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const { logs, total } = await this.workspacesService.getAuditLogs(
            args.workspaceId,
            args.limit,
            args.offset,
          );
          return {
            logs: logs.map((log) => ({
              id: log.id,
              action: log.action,
              actorId: log.actorId ?? null,
              payload: log.payload ?? null,
              createdAt: log.createdAt,
            })),
            total,
          };
        }),
    );
  }

  private registerTaskTools(server: McpServer): void {
    server.registerTool(
      'ordo_task_list',
      {
        title: 'List tasks',
        description:
          'List my tasks with project and workspace names. Filters: due (today/overdue/week, UTC days), status, priority, project, workspace.',
        ...READ_ONLY,
        inputSchema: z.object({
          projectId: z.string().optional(),
          workspaceId: z.string().optional(),
          due: z.enum(['today', 'overdue', 'week']).optional(),
          status: z
            .enum(['TODO', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
            .optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
          assignedToMe: z.boolean().optional(),
          includeCompleted: z.boolean().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_list', async (userId) => {
          const [tasks, context] = await Promise.all([
            this.v1Tasks.list(userId, {
              projectId: args.projectId,
              assignedToMe: args.assignedToMe,
            }),
            this.projectContext(userId),
          ]);
          const enriched = tasks
            .filter((task) => {
              if (args.workspaceId) {
                // ODD 021: tareas express (projectId null) no pertenecen a
                // ningún workspace → quedan fuera del filtro
                const ctx =
                  task.projectId !== null
                    ? context.get(task.projectId)
                    : undefined;
                if (ctx?.workspaceId !== args.workspaceId) return false;
              }
              if (args.priority && task.priority !== args.priority) {
                return false;
              }
              if (args.status) {
                if (task.status !== args.status) return false;
              } else if (
                !args.includeCompleted &&
                (task.status === 'COMPLETED' || task.status === 'CANCELLED')
              ) {
                return false;
              }
              return matchesDueFilter(task, args);
            })
            .map((task) => {
              const ctx =
                task.projectId !== null
                  ? context.get(task.projectId)
                  : undefined;
              return {
                ...task,
                projectName: ctx?.name ?? null,
                workspaceId: ctx?.workspaceId ?? null,
                workspaceName: ctx?.workspaceName ?? null,
              };
            });
          return { tasks: enriched, totalCount: enriched.length };
        }),
    );

    server.registerTool(
      'ordo_task_create',
      {
        title: 'Create task',
        description:
          'Create a task owned by the token owner. Without projectId it is an EXPRESS task (personal, no project; assignee forced to you). Optional recurrence regenerates the task each time it is completed.',
        inputSchema: z.object({
          title: z.string().min(1),
          projectId: z.string().min(1).optional(),
          description: z.string().optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
          dueDate: z.string().optional(),
          recurrence: z
            .object({
              pattern: z.enum([
                'DAILY',
                'WEEKLY',
                'MONTHLY',
                'YEARLY',
                'CUSTOM',
              ]),
              interval: z.number().int().min(1).optional(),
              daysOfWeek: z
                .array(z.number().int().min(0).max(6))
                .optional()
                .describe('0=Sunday … 6=Saturday (WEEKLY/CUSTOM)'),
              dayOfMonth: z.number().int().min(1).max(31).optional(),
              endDate: z.string().optional(),
            })
            .optional(),
        }).shape,
      },
      async (args) => {
        // Zod gives endDate as string; the service DTO wants Date.
        const recurrence: CreateRecurrenceDto | undefined = args.recurrence && {
          ...args.recurrence,
          endDate: args.recurrence.endDate
            ? new Date(args.recurrence.endDate)
            : undefined,
        };
        return this.guarded('ordo_task_create', (userId) =>
          this.v1Tasks.create(userId, {
            title: args.title,
            projectId: args.projectId,
            description: args.description,
            priority: args.priority,
            dueDate: args.dueDate ? new Date(args.dueDate) : undefined,
            recurrence,
          }),
        );
      },
    );

    server.registerTool(
      'ordo_task_get',
      {
        title: 'Get task',
        description: 'Get a task by id.',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_get', (userId) =>
          this.v1Tasks.get(userId, args.id),
        ),
    );

    server.registerTool(
      'ordo_task_update',
      {
        title: 'Update task',
        description:
          'Update a task I own (title, description, priority, status, due date, planned date) or move it to another project with projectId.',
        inputSchema: z.object({
          id: z.string().min(1),
          title: z.string().optional(),
          description: z.string().optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
          status: z
            .enum(['TODO', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
            .optional(),
          dueDate: z
            .string()
            .optional()
            .describe('ISO date; empty string clears it'),
          doDate: z
            .string()
            .optional()
            .describe('ISO date; empty string clears it'),
          projectId: z
            .string()
            .optional()
            .describe(
              'Move the task to this project (must be a workspace I belong to)',
            ),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_update', (userId) =>
          this.v1Tasks.update(userId, args.id, {
            title: args.title,
            description: args.description,
            priority: args.priority,
            status: args.status,
            dueDate:
              args.dueDate === undefined
                ? undefined
                : args.dueDate === null || args.dueDate === ''
                  ? null
                  : new Date(args.dueDate),
            doDate:
              args.doDate === undefined
                ? undefined
                : args.doDate === null || args.doDate === ''
                  ? null
                  : new Date(args.doDate),
            ...(args.projectId !== undefined && { projectId: args.projectId }),
          }),
        ),
    );

    server.registerTool(
      'ordo_task_complete',
      {
        title: 'Complete task',
        description: 'Mark a task as completed.',
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_complete', (userId) =>
          this.tasksService.complete(args.id, userId),
        ),
    );

    server.registerTool(
      'ordo_task_delete',
      {
        title: 'Delete task',
        description:
          'Permanently delete a task I own. Prefer ordo_task_complete when the work is done.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_delete', (userId) =>
          this.v1Tasks.remove(userId, args.id),
        ),
    );

    server.registerTool(
      'ordo_task_details',
      {
        title: 'Get task details',
        description:
          'Full view of a task I can access: subtasks, tags, comments and attachments in one call.',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_details', async (userId) => {
          // Access probe first: same rule the v1 contract enforces on
          // reads — never fetch details before the caller is allowed to.
          await this.v1Tasks.get(userId, args.id);
          return this.tasksService.findOneWithDetails(args.id);
        }),
    );

    server.registerTool(
      'ordo_subtask_create',
      {
        title: 'Create subtask',
        description:
          'Add a subtask under a task I can modify (project inherited from the parent). Requires workspace MEMBER or above.',
        inputSchema: z.object({
          parentTaskId: z.string().min(1),
          title: z.string().min(1),
          description: z.string().optional(),
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
          assigneeId: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_subtask_create', async (userId) => {
          // REST gates this behind TaskGuard + MEMBER+; the service only
          // checks parent existence, so the catalog is the gate.
          await this.assertTaskWorkspaceRole(userId, args.parentTaskId, [
            MemberRole.OWNER,
            MemberRole.ADMIN,
            MemberRole.MEMBER,
          ]);
          return this.tasksService.createSubtask(
            args.parentTaskId,
            {
              title: args.title,
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.priority !== undefined && { priority: args.priority }),
              ...(args.assigneeId !== undefined && {
                assigneeId: args.assigneeId,
              }),
            },
            userId,
          );
        }),
    );

    server.registerTool(
      'ordo_task_dependencies',
      {
        title: 'List task dependencies',
        description:
          'What blocks a task (blockedBy) and what it blocks (blocking).',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_dependencies', async (userId) => {
          await this.v1Tasks.get(userId, args.id);
          return this.tasksService.getDependencies(args.id);
        }),
    );

    server.registerTool(
      'ordo_task_dependency_add',
      {
        title: 'Add task dependency',
        description:
          'Make a task depend on another (taskId is blocked by blockingTaskId; cycles are rejected).',
        inputSchema: z.object({
          taskId: z.string().min(1),
          blockingTaskId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_dependency_add', async (userId) => {
          // REST requires MEMBER+ on the path task; the blocking task
          // must at least be visible to the caller.
          await this.assertTaskWorkspaceRole(userId, args.taskId, [
            MemberRole.OWNER,
            MemberRole.ADMIN,
            MemberRole.MEMBER,
          ]);
          await this.v1Tasks.get(userId, args.blockingTaskId);
          return this.tasksService.addDependency(
            args.taskId,
            args.blockingTaskId,
          );
        }),
    );

    server.registerTool(
      'ordo_task_dependency_remove',
      {
        title: 'Remove task dependency',
        description:
          'Remove the dependency edge between two tasks I can access.',
        inputSchema: z.object({
          taskId: z.string().min(1),
          blockingTaskId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_dependency_remove', async (userId) => {
          await this.assertTaskWorkspaceRole(userId, args.taskId, [
            MemberRole.OWNER,
            MemberRole.ADMIN,
            MemberRole.MEMBER,
          ]);
          await this.v1Tasks.get(userId, args.blockingTaskId);
          return this.tasksService.removeDependency(
            args.taskId,
            args.blockingTaskId,
          );
        }),
    );
  }

  private registerCommentTools(server: McpServer): void {
    server.registerTool(
      'ordo_comment_list',
      {
        title: 'List comments',
        description: 'List the comments of a task I can access, oldest first.',
        ...READ_ONLY,
        inputSchema: z.object({ taskId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_comment_list', async (userId) => {
          // CommentsService predates user checks; the task gate is here.
          await this.v1Tasks.get(userId, args.taskId);
          return { comments: await this.v1Comments.listByTask(args.taskId) };
        }),
    );

    server.registerTool(
      'ordo_comment_add',
      {
        title: 'Add comment',
        description: 'Add a comment to a task as the token owner.',
        inputSchema: z.object({
          taskId: z.string().min(1),
          content: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_comment_add', (userId) =>
          this.v1Comments.create(userId, {
            taskId: args.taskId,
            content: args.content,
          }),
        ),
    );
  }

  private registerHabitTools(server: McpServer): void {
    server.registerTool(
      'ordo_habit_today',
      {
        title: "Today's habits",
        description: 'List habits scheduled for today with completion status.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_habit_today', (userId) =>
          this.habitsService.findForToday(userId),
        ),
    );

    server.registerTool(
      'ordo_habit_list',
      {
        title: 'List habits',
        description:
          'List all my habits with schedule and active/paused state.',
        ...READ_ONLY,
        inputSchema: z.object({
          includeArchived: z.boolean().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_habit_list', (userId) =>
          this.habitsService.findAll(userId, args.includeArchived ?? false),
        ),
    );

    server.registerTool(
      'ordo_habit_create',
      {
        title: 'Create habit',
        description: 'Create a habit for the token owner.',
        inputSchema: z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          frequency: z
            .enum(['DAILY', 'WEEKLY', 'SPECIFIC_DAYS', 'MONTHLY'])
            .optional(),
          targetDaysOfWeek: z
            .array(z.number().int().min(0).max(6))
            .optional()
            .describe('0=Sunday … 6=Saturday, for SPECIFIC_DAYS'),
          targetCount: z.number().int().min(1).optional(),
          timeOfDay: z
            .enum(['MORNING', 'AFTERNOON', 'EVENING', 'ANYTIME'])
            .optional(),
          preferredTime: z.string().optional().describe('HH:mm'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_habit_create', (userId) =>
          this.habitsService.create(
            {
              name: args.name,
              description: args.description,
              frequency: args.frequency,
              targetDaysOfWeek: args.targetDaysOfWeek,
              targetCount: args.targetCount,
              timeOfDay: args.timeOfDay,
              preferredTime: args.preferredTime,
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_habit_complete',
      {
        title: 'Complete habit',
        description: 'Mark a habit complete for today.',
        inputSchema: z.object({
          id: z.string().min(1),
          note: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_habit_complete', (userId) =>
          this.habitsService.complete(args.id, { note: args.note }, userId),
        ),
    );
  }

  /**
   * Objective/OKR tools. Delegates to ObjectivesService — every method
   * is user-scoped with ownership enforced service-side, so the catalog
   * only adds scope checks.
   */
  private registerObjectiveTools(server: McpServer): void {
    server.registerTool(
      'ordo_objective_progress',
      {
        title: 'Objective progress',
        description: 'Current OKR period summary: totals, completed, at risk.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_objective_progress', (userId) =>
          this.objectivesService.getDashboardSummary(userId),
        ),
    );

    server.registerTool(
      'ordo_objective_create',
      {
        title: 'Create objective',
        description:
          'Create an OKR objective for me (progress auto-recalculates from its key results).',
        inputSchema: z.object({
          title: z.string().min(1).max(200),
          endDate: z.string().describe('ISO date the objective is due'),
          description: z.string().max(1000).optional(),
          startDate: z.string().optional(),
          period: z
            .enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'CUSTOM'])
            .optional(),
          color: z.string().optional().describe('Hex color, e.g. #7C3AED'),
          icon: z.string().optional(),
          workspaceId: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_objective_create', (userId) =>
          this.objectivesService.create(
            {
              title: args.title,
              endDate: args.endDate,
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.startDate !== undefined && {
                startDate: args.startDate,
              }),
              ...(args.period !== undefined && { period: args.period }),
              ...(args.color !== undefined && { color: args.color }),
              ...(args.icon !== undefined && { icon: args.icon }),
              ...(args.workspaceId !== undefined && {
                workspaceId: args.workspaceId,
              }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_objective_list',
      {
        title: 'List objectives',
        description:
          'List my objectives with their key results. Filters: status, period, workspace.',
        ...READ_ONLY,
        inputSchema: z.object({
          status: z
            .enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'AT_RISK'])
            .optional(),
          period: z
            .enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'CUSTOM'])
            .optional(),
          workspaceId: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_objective_list', (userId) =>
          this.objectivesService.findAll(userId, {
            ...(args.status !== undefined && { status: args.status }),
            ...(args.period !== undefined && { period: args.period }),
            ...(args.workspaceId !== undefined && {
              workspaceId: args.workspaceId,
            }),
          }),
        ),
    );

    server.registerTool(
      'ordo_objective_get',
      {
        title: 'Get objective',
        description:
          'Get one objective by id with its key results and linked tasks.',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_objective_get', (userId) =>
          this.objectivesService.findOne(args.id, userId),
        ),
    );

    server.registerTool(
      'ordo_objective_update',
      {
        title: 'Update objective',
        description:
          'Update one of my objectives (title, dates, status, manual progress override).',
        inputSchema: z.object({
          id: z.string().min(1),
          title: z.string().min(1).max(200).optional(),
          description: z.string().max(1000).optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
          status: z
            .enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'AT_RISK'])
            .optional(),
          progress: z.number().int().min(0).max(100).optional(),
          color: z.string().optional(),
          icon: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_objective_update', (userId) =>
          this.objectivesService.update(
            args.id,
            {
              ...(args.title !== undefined && { title: args.title }),
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.startDate !== undefined && {
                startDate: args.startDate,
              }),
              ...(args.endDate !== undefined && { endDate: args.endDate }),
              ...(args.status !== undefined && { status: args.status }),
              ...(args.progress !== undefined && { progress: args.progress }),
              ...(args.color !== undefined && { color: args.color }),
              ...(args.icon !== undefined && { icon: args.icon }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_objective_delete',
      {
        title: 'Delete objective',
        description: 'Delete one of my objectives and its key results.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_objective_delete', (userId) =>
          this.objectivesService.remove(args.id, userId),
        ),
    );

    server.registerTool(
      'ordo_key_result_create',
      {
        title: 'Create key result',
        description:
          'Add a measurable key result to one of my objectives (progress derives from it).',
        inputSchema: z.object({
          objectiveId: z.string().min(1),
          title: z.string().min(1),
          metricType: z.enum([
            'PERCENTAGE',
            'NUMBER',
            'CURRENCY',
            'BOOLEAN',
            'TASK_COUNT',
          ]),
          targetValue: z.number(),
          startValue: z.number().optional(),
          currentValue: z.number().optional(),
          unit: z.string().optional().describe('e.g. %, users, €, tasks'),
          description: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_key_result_create', (userId) =>
          this.objectivesService.addKeyResult(
            args.objectiveId,
            {
              title: args.title,
              metricType: args.metricType,
              targetValue: args.targetValue,
              ...(args.startValue !== undefined && {
                startValue: args.startValue,
              }),
              ...(args.currentValue !== undefined && {
                currentValue: args.currentValue,
              }),
              ...(args.unit !== undefined && { unit: args.unit }),
              ...(args.description !== undefined && {
                description: args.description,
              }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_key_result_update',
      {
        title: 'Update key result',
        description:
          "Update a key result of my objective — mainly currentValue, which drives the objective's progress.",
        inputSchema: z.object({
          keyResultId: z.string().min(1),
          title: z.string().min(1).optional(),
          currentValue: z.number().optional(),
          targetValue: z.number().optional(),
          startValue: z.number().optional(),
          unit: z.string().optional(),
          description: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_key_result_update', (userId) =>
          this.objectivesService.updateKeyResult(
            args.keyResultId,
            {
              ...(args.title !== undefined && { title: args.title }),
              ...(args.currentValue !== undefined && {
                currentValue: args.currentValue,
              }),
              ...(args.targetValue !== undefined && {
                targetValue: args.targetValue,
              }),
              ...(args.startValue !== undefined && {
                startValue: args.startValue,
              }),
              ...(args.unit !== undefined && { unit: args.unit }),
              ...(args.description !== undefined && {
                description: args.description,
              }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_key_result_task_add',
      {
        title: 'Link task to key result',
        description:
          'Attach one of my tasks to a key result (weight scales its contribution).',
        inputSchema: z.object({
          keyResultId: z.string().min(1),
          taskId: z.string().min(1),
          weight: z.number().min(0.1).max(10).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_key_result_task_add', (userId) =>
          this.objectivesService.linkTask(
            args.keyResultId,
            {
              taskId: args.taskId,
              ...(args.weight !== undefined && { weight: args.weight }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_key_result_task_remove',
      {
        title: 'Unlink task from key result',
        description: 'Detach a task from one of my key results.',
        inputSchema: z.object({
          keyResultId: z.string().min(1),
          taskId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_key_result_task_remove', (userId) =>
          this.objectivesService.unlinkTask(
            args.keyResultId,
            args.taskId,
            userId,
          ),
        ),
    );
  }

  /**
   * Analytics read tools — all user-scoped in the service, so the
   * catalog only adds scope checks.
   */
  private registerAnalyticsTools(server: McpServer): void {
    server.registerTool(
      'ordo_analytics_summary',
      {
        title: 'Productivity summary',
        description:
          'Dashboard snapshot: today and this week (tasks, minutes, pomodoros), total tasks, active projects, current/longest streak.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_analytics_summary', async (userId) => {
          const [dashboard, streak] = await Promise.all([
            this.analyticsService.getDashboardStats(userId),
            this.analyticsService.getProductivityStreak(userId),
          ]);
          return { dashboard, streak };
        }),
    );

    server.registerTool(
      'ordo_analytics_period',
      {
        title: 'Period metrics',
        description:
          'Metrics for a period: daily (one day), weekly (one week), monthly (one month) or a custom range. Defaults to the current period.',
        ...READ_ONLY,
        inputSchema: z.object({
          period: z.enum(['daily', 'weekly', 'monthly', 'range']),
          date: z
            .string()
            .optional()
            .describe(
              'ISO date: the day itself (daily); the week/month START for weekly and monthly',
            ),
          startDate: z.string().optional().describe('ISO date (period=range)'),
          endDate: z.string().optional().describe('ISO date (period=range)'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_analytics_period', async (userId) => {
          switch (args.period) {
            case 'daily':
              return {
                period: 'daily',
                metrics: await this.analyticsService.getDailyMetrics(
                  userId,
                  args.date ? new Date(args.date) : undefined,
                ),
              };
            case 'weekly':
              return {
                period: 'weekly',
                metrics: await this.analyticsService.getWeeklyMetrics(
                  userId,
                  args.date ? new Date(args.date) : undefined,
                ),
              };
            case 'monthly':
              return {
                period: 'monthly',
                metrics: await this.analyticsService.getMonthlyMetrics(
                  userId,
                  args.date ? new Date(args.date) : undefined,
                ),
              };
            case 'range':
              if (!args.startDate || !args.endDate) {
                throw new Error('period=range requires startDate and endDate');
              }
              return {
                period: 'range',
                metrics: await this.analyticsService.getDateRangeMetrics(
                  userId,
                  new Date(args.startDate),
                  new Date(args.endDate),
                ),
              };
          }
        }),
    );

    server.registerTool(
      'ordo_project_time_distribution',
      {
        title: 'Time per project',
        description:
          'Tracked minutes, percentage and task count per project across all my work.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_project_time_distribution', (userId) =>
          this.analyticsService.getProjectTimeDistribution(userId),
        ),
    );

    server.registerTool(
      'ordo_timer_history',
      {
        title: 'Timer history',
        description:
          'My past timer sessions (pomodoros) with filters. Use ordo_analytics_* for aggregated stats.',
        ...READ_ONLY,
        inputSchema: z.object({
          taskId: z.string().optional(),
          type: z
            .enum(['WORK', 'SHORT_BREAK', 'LONG_BREAK', 'CONTINUOUS'])
            .optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_timer_history', (userId) =>
          this.timersService.getSessionHistory(
            {
              ...(args.taskId !== undefined && { taskId: args.taskId }),
              ...(args.type !== undefined && { type: args.type }),
              ...(args.startDate !== undefined && {
                startDate: args.startDate,
              }),
              ...(args.endDate !== undefined && { endDate: args.endDate }),
              limit: args.limit,
            },
            userId,
          ),
        ),
    );
  }

  private registerUserTools(server: McpServer): void {
    server.registerTool(
      'ordo_me',
      {
        title: 'Who am I',
        description: 'Identity of the token owner.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_me', async (userId) => {
          const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: {
              id: true,
              email: true,
              username: true,
              name: true,
              image: true,
              timezone: true,
              locale: true,
            },
          });
          if (!user) {
            throw new Error('Token owner not found');
          }
          return user;
        }),
    );
  }

  // ODD 005 S6 (T5): day-plan tools for remote agents (ODD 001).
  private registerDayPlanTools(server: McpServer): void {
    server.registerTool(
      'ordo_day_plan',
      {
        title: "Today's plan",
        // NOT read-only: getDayPlan persists a proposal row when none is
        // pending, so clients must treat it as potentially state-changing.
        description:
          'Get my day plan: proposed time blocks, frozen tasks, pending changes and risk alerts. May generate a new proposal.',
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_day_plan', async (userId) => {
          const [plan, risks] = await Promise.all([
            this.dayPlanService.getDayPlan(userId),
            this.riskAlerts.assessForUser(userId),
          ]);
          return { ...plan, risks };
        }),
    );

    server.registerTool(
      'ordo_day_plan_apply',
      {
        title: 'Apply day plan',
        description:
          'Apply a proposed day plan onto my tasks (doDate + time blocks).',
        inputSchema: z.object({
          proposalId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_day_plan_apply', (userId) =>
          this.dayPlanService.apply(userId, args.proposalId),
        ),
    );
  }

  /**
   * Time-tracking tools. Start auto-switches any previous active session
   * (the core use case marks it interrupted); the taskId pre-check is
   * mandatory because StartTimerUseCase trusts its caller and would
   * otherwise flip a foreign task to IN_PROGRESS.
   */
  private registerTimerTools(server: McpServer): void {
    server.registerTool(
      'ordo_timer_active',
      {
        title: 'Active timer',
        description:
          'Get the currently running timer session (task, type, elapsed seconds, paused) or confirm none is running.',
        ...READ_ONLY,
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_timer_active', async (userId) => {
          const session = await this.timersService.getActive(userId);
          if (!session) {
            return { active: false };
          }
          let taskTitle: string | null = null;
          if (session.taskId) {
            try {
              const task = await this.v1Tasks.get(userId, session.taskId);
              taskTitle = task.title;
            } catch {
              taskTitle = null;
            }
          }
          return { active: true, taskTitle, ...session };
        }),
    );

    server.registerTool(
      'ordo_timer_start',
      {
        title: 'Start timer',
        description:
          'Start tracking time for a task (or free work without taskId). Stops any previous active session as interrupted.',
        inputSchema: z.object({
          taskId: z
            .string()
            .optional()
            .describe('Task to track; must be one the caller can access'),
          type: z
            .enum(['WORK', 'SHORT_BREAK', 'LONG_BREAK', 'CONTINUOUS'])
            .optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_timer_start', async (userId) => {
          if (args.taskId) {
            // Ownership gate: the underlying use case would accept any
            // task id and flip it to IN_PROGRESS.
            await this.v1Tasks.get(userId, args.taskId);
          }
          return this.timersService.start(
            {
              taskId: args.taskId,
              type: args.type,
            },
            userId,
          );
        }),
    );

    server.registerTool(
      'ordo_timer_stop',
      {
        title: 'Stop timer',
        description:
          'Stop the active timer session and record it in the history.',
        inputSchema: z.object({
          wasCompleted: z
            .boolean()
            .optional()
            .describe('Whether the tracked work finished the task'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_timer_stop', async (userId) => {
          const session = await this.timersService.stop(
            { wasCompleted: args.wasCompleted },
            userId,
          );
          // The service returns a phantom {id: ''} when nothing was
          // running; make that state explicit for the agent instead.
          if (session.id === '') {
            return { stopped: false };
          }
          return session;
        }),
    );

    server.registerTool(
      'ordo_timer_pause',
      {
        title: 'Pause timer',
        description: 'Pause the active timer session.',
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_timer_pause', (userId) =>
          this.timersService.pause({}, userId),
        ),
    );

    server.registerTool(
      'ordo_timer_resume',
      {
        title: 'Resume timer',
        description: 'Resume a paused timer session.',
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_timer_resume', (userId) =>
          this.timersService.resume({ pauseStartedAt: new Date() }, userId),
        ),
    );
  }

  /**
   * Sticky notes. The service is workspace-scoped and takes the caller's
   * userId for authorship; the catalog adds the membership gate because
   * the note repository itself trusts its caller.
   */
  private registerNoteTools(server: McpServer): void {
    server.registerTool(
      'ordo_note_list',
      {
        title: 'List notes',
        description: 'Search and list the sticky notes of a workspace.',
        ...READ_ONLY,
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          search: z.string().optional().describe('Full-text search in content'),
          limit: z.number().int().min(1).max(100).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_note_list', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          return this.notesService.findAll(args.workspaceId, userId, {
            workspaceId: args.workspaceId,
            search: args.search,
            limit: args.limit,
          });
        }),
    );

    server.registerTool(
      'ordo_note_get',
      {
        title: 'Get note',
        description: 'Get a note by id (author or workspace member).',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_note_get', (userId) =>
          this.notesService.findOne(args.id, userId),
        ),
    );

    server.registerTool(
      'ordo_note_create',
      {
        title: 'Create note',
        description: 'Create a sticky note in a workspace I belong to.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          content: z.string().min(1),
          color: z.string().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_note_create', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          return this.notesService.create(
            {
              workspaceId: args.workspaceId,
              content: args.content,
              color: args.color,
            },
            userId,
          );
        }),
    );

    server.registerTool(
      'ordo_note_update',
      {
        title: 'Update note',
        description:
          'Update a sticky note I authored (content, color, canvas position/size). Author-only.',
        inputSchema: z.object({
          noteId: z.string().min(1),
          content: z.string().min(1).optional(),
          color: z.string().optional(),
          x: z.number().optional(),
          y: z.number().optional(),
          width: z.number().optional(),
          height: z.number().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_note_update', (userId) =>
          this.notesService.update(
            args.noteId,
            {
              ...(args.content !== undefined && { content: args.content }),
              ...(args.color !== undefined && { color: args.color }),
              ...(args.x !== undefined && { x: args.x }),
              ...(args.y !== undefined && { y: args.y }),
              ...(args.width !== undefined && { width: args.width }),
              ...(args.height !== undefined && { height: args.height }),
            },
            userId,
          ),
        ),
    );

    server.registerTool(
      'ordo_note_delete',
      {
        title: 'Delete note',
        description: 'Delete a sticky note I authored. Author-only.',
        ...DESTRUCTIVE,
        inputSchema: z.object({ noteId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_note_delete', (userId) =>
          this.notesService.remove(args.noteId, userId),
        ),
    );
  }

  /**
   * Notification tools — the service is fully user-scoped (even
   * markAsRead verifies ownership in the core use case).
   */
  private registerNotificationTools(server: McpServer): void {
    server.registerTool(
      'ordo_notifications',
      {
        title: 'Notification digest',
        description:
          'My notifications (assignments, mentions, reminders, rituals) with the unread count.',
        ...READ_ONLY,
        inputSchema: z.object({
          limit: z.number().int().min(1).max(50).optional(),
          unreadOnly: z.boolean().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_notifications', async (userId) => {
          // Bounded fetch: the notifications table has no pruning cron,
          // so pull at most the latest 50 and slice client-side.
          const [notifications, unreadCount] = await Promise.all([
            this.notificationsService.findAll(userId, { take: 50 }),
            this.notificationsService.getUnreadCount(userId),
          ]);
          const filtered = args.unreadOnly
            ? notifications.filter((n) => !n.isRead)
            : notifications;
          const limited = filtered.slice(0, args.limit ?? 20);
          return {
            notifications: limited.map((n) => ({
              id: n.id,
              type: n.type,
              title: n.title,
              message: n.message ?? null,
              isRead: n.isRead,
              createdAt: n.createdAt,
            })),
            unreadCount,
            totalCount: filtered.length,
          };
        }),
    );

    server.registerTool(
      'ordo_notification_read',
      {
        title: 'Mark notification read',
        description: 'Mark one of my notifications as read.',
        inputSchema: z.object({ notificationId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_notification_read', (userId) =>
          this.notificationsService.markAsRead(args.notificationId, userId),
        ),
    );

    server.registerTool(
      'ordo_notification_read_all',
      {
        title: 'Mark all notifications read',
        description: 'Mark every notification of mine as read.',
        inputSchema: z.object({}).shape,
      },
      async () =>
        this.guarded('ordo_notification_read_all', (userId) =>
          this.notificationsService.markAllAsRead(userId),
        ),
    );
  }

  /**
   * Custom fields — definitions live per project (VIEWER-readable,
   * MEMBER+ writes, mirroring the REST @Roles added in the hardening).
   */
  private registerCustomFieldTools(server: McpServer): void {
    server.registerTool(
      'ordo_custom_fields_list',
      {
        title: 'List custom fields',
        description:
          'Field definitions of a project I belong to (name, type, options).',
        ...READ_ONLY,
        inputSchema: z.object({ projectId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_custom_fields_list', async (userId) => {
          const workspaceId = await this.assertProjectWorkspace(
            userId,
            args.projectId,
          );
          await this.assertWorkspaceMember(userId, workspaceId);
          const fields = await this.customFieldsService.getProjectCustomFields(
            args.projectId,
          );
          return {
            fields: fields.map((field) => ({
              id: field.id,
              name: field.name,
              type: field.type,
              description: field.description ?? null,
              options: field.options ?? null,
              isRequired: field.isRequired,
              position: field.position,
            })),
            totalCount: fields.length,
          };
        }),
    );

    server.registerTool(
      'ordo_custom_field_create',
      {
        title: 'Create custom field',
        description:
          'Define a custom field on a project I can write to (type TEXT/NUMBER/SELECT/MULTI_SELECT/DATE/URL/EMAIL/CHECKBOX).',
        inputSchema: z.object({
          projectId: z.string().min(1),
          name: z.string().min(1),
          type: z.enum([
            'TEXT',
            'NUMBER',
            'SELECT',
            'MULTI_SELECT',
            'DATE',
            'URL',
            'EMAIL',
            'CHECKBOX',
          ]),
          description: z.string().optional(),
          options: z
            .array(z.string())
            .optional()
            .describe('Choices for SELECT/MULTI_SELECT'),
          isRequired: z.boolean().optional(),
          position: z.number().int().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_custom_field_create', async (userId) => {
          const workspaceId = await this.assertProjectWorkspace(
            userId,
            args.projectId,
          );
          await this.assertWorkspaceRole(userId, workspaceId, [
            MemberRole.OWNER,
            MemberRole.ADMIN,
            MemberRole.MEMBER,
          ]);
          const type: CustomFieldType = args.type as CustomFieldType;
          const field = await this.customFieldsService.createCustomField(
            args.projectId,
            {
              name: args.name,
              type,
              ...(args.description !== undefined && {
                description: args.description,
              }),
              ...(args.options !== undefined && { options: args.options }),
              ...(args.isRequired !== undefined && {
                isRequired: args.isRequired,
              }),
              ...(args.position !== undefined && { position: args.position }),
            },
          );
          return { id: field.id, name: field.name, type: field.type };
        }),
    );

    server.registerTool(
      'ordo_task_custom_values_get',
      {
        title: 'Get task custom values',
        description:
          'Custom field values set on a task, each with its field name and type.',
        ...READ_ONLY,
        inputSchema: z.object({ taskId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_custom_values_get', async (userId) => {
          const task = await this.v1Tasks.get(userId, args.taskId);
          const values = await this.customFieldsService.getTaskCustomValues(
            args.taskId,
          );
          // Pair each value with its definition so the agent can read
          // "Sprint: 12" instead of pairing fieldIds by hand.
          const fields = task.projectId
            ? await this.customFieldsService.getProjectCustomFields(
                task.projectId,
              )
            : [];
          const fieldsById = new Map(fields.map((field) => [field.id, field]));
          return {
            values: values.map((v) => {
              const field = fieldsById.get(v.fieldId);
              return {
                fieldId: v.fieldId,
                name: field?.name ?? null,
                type: field?.type ?? null,
                value: v.value,
              };
            }),
          };
        }),
    );

    server.registerTool(
      'ordo_task_custom_values_set',
      {
        title: 'Set task custom values',
        description:
          "Upsert custom field values on a task (values validated per field type by the service; the field must belong to the task's project).",
        inputSchema: z.object({
          taskId: z.string().min(1),
          values: z
            .array(
              z.object({
                fieldId: z.string().min(1),
                value: z.string(),
              }),
            )
            .min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_custom_values_set', async (userId) => {
          await this.assertTaskWorkspaceRole(userId, args.taskId, [
            MemberRole.OWNER,
            MemberRole.ADMIN,
            MemberRole.MEMBER,
          ]);
          return this.customFieldsService.setTaskCustomValues(
            args.taskId,
            args.values,
          );
        }),
    );
  }

  /**
   * Resolves the owning workspace of a project (404-first), for tools
   * that then apply workspace gates.
   */
  private async assertProjectWorkspace(
    userId: string,
    projectId: string,
  ): Promise<string> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { workspaceId: true },
    });
    if (!project) {
      throw new NotFoundException(`Project not found: ${projectId}`);
    }
    return project.workspaceId;
  }

  /**
   * Tags. TagsService takes no userId anywhere, so every tool gates
   * here: workspace tools via membership, task tools via task access,
   * and the tag itself must live in a workspace the caller belongs to.
   */
  private registerTagTools(server: McpServer): void {
    server.registerTool(
      'ordo_tag_list',
      {
        title: 'List tags',
        description: 'List the tags of a workspace I belong to.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_tag_list', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          return { tags: await this.tagsService.findAll(args.workspaceId) };
        }),
    );

    server.registerTool(
      'ordo_task_tags',
      {
        title: 'Task tags',
        description: 'List the tags currently attached to a task.',
        ...READ_ONLY,
        inputSchema: z.object({ taskId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_tags', async (userId) => {
          await this.v1Tasks.get(userId, args.taskId);
          return { tags: await this.tagsService.findByTask(args.taskId) };
        }),
    );

    server.registerTool(
      'ordo_tag_add_to_task',
      {
        title: 'Tag task',
        description: 'Attach an existing tag to a task I can access.',
        inputSchema: z.object({
          taskId: z.string().min(1),
          tagId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_tag_add_to_task', async (userId) => {
          await this.v1Tasks.get(userId, args.taskId);
          const tag = await this.tagsService.findOne(args.tagId);
          if (!tag) {
            throw new ForbiddenException('Tag not found');
          }
          if (!tag.workspaceId) {
            // Legacy/global tags have no workspace to be a member of.
            throw new ForbiddenException('Tag is not workspace-scoped');
          }
          await this.assertWorkspaceMember(userId, tag.workspaceId);
          return this.tagsService.assignToTask(args.tagId, args.taskId);
        }),
    );
  }

  private registerMeetingTools(server: McpServer): void {
    server.registerTool(
      'ordo_meeting_list',
      {
        title: 'List meetings',
        description:
          'List my recent meetings, newest first (title, date, duration, transcript availability, linked project).',
        ...READ_ONLY,
        inputSchema: z.object({
          projectId: z.string().optional(),
          limit: z.number().int().min(1).max(50).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_meeting_list', async (userId) => {
          const meetings = await this.meetingsService.getMeetings(userId, {
            projectId: args.projectId,
            limit: args.limit ?? 10,
          });
          // Records carry full transcripts and analysis; agents only
          // need the index (they can ask for details per meeting later).
          return {
            meetings: meetings.map((meeting) => ({
              id: meeting.id,
              title: meeting.title,
              date: meeting.date,
              durationMinutes: meeting.duration,
              hasTranscript: Boolean(meeting.transcript),
              projectId: meeting.projectId ?? null,
            })),
          };
        }),
    );

    server.registerTool(
      'ordo_meeting_get',
      {
        title: 'Get meeting',
        description:
          'One of my meetings in full: transcript, analysis (summary, action items, decisions) and metadata.',
        ...READ_ONLY,
        inputSchema: z.object({ id: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_meeting_get', (userId) =>
          this.meetingsService.getMeetingById(userId, args.id),
        ),
    );

    server.registerTool(
      'ordo_meeting_analyze',
      {
        title: 'Analyze meeting transcript',
        description:
          'AI analysis of a transcript: summary, action items, decisions, participants and topics. Pair with ordo_meeting_save and ordo_meeting_tasks_convert.',
        inputSchema: z.object({
          transcript: z.string().min(1),
          meetingTitle: z.string().optional(),
          participants: z.array(z.string()).optional(),
          durationMinutes: z.number().int().min(1).optional(),
          projectContext: z
            .string()
            .optional()
            .describe('What the meeting is about, to focus the analysis'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_meeting_analyze', async () =>
          this.meetingsService.analyzeTranscript(args.transcript, {
            ...(args.meetingTitle !== undefined && {
              meetingTitle: args.meetingTitle,
            }),
            ...(args.participants !== undefined && {
              participants: args.participants,
            }),
            ...(args.durationMinutes !== undefined && {
              duration: args.durationMinutes,
            }),
            ...(args.projectContext !== undefined && {
              projectContext: args.projectContext,
            }),
          }),
        ),
    );

    server.registerTool(
      'ordo_meeting_save',
      {
        title: 'Save meeting',
        description:
          'Save a meeting record (optionally with its analysis) linked to a project I belong to.',
        inputSchema: z.object({
          title: z.string().min(1),
          date: z.string().describe('ISO date of the meeting'),
          durationMinutes: z.number().int().min(1),
          transcript: z.string().optional(),
          projectId: z.string().optional(),
          analysis: z
            .object({
              summary: z.string().optional(),
              keyPoints: z.array(z.string()).optional(),
              actionItems: z
                .array(
                  z.object({
                    title: z.string().min(1),
                    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
                    description: z.string().optional(),
                    assignee: z.string().optional(),
                    dueDate: z.string().optional(),
                    context: z.string().optional(),
                  }),
                )
                .optional(),
              decisions: z.array(z.string()).optional(),
              sentiment: z
                .enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'MIXED'])
                .optional(),
              followUpRequired: z.boolean().optional(),
            })
            .optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_meeting_save', async (userId) => {
          if (args.projectId) {
            // The service persists any projectId it receives; the
            // catalog refuses projects outside the caller's workspaces.
            const project = await this.prisma.project.findUnique({
              where: { id: args.projectId },
              select: { workspaceId: true },
            });
            if (!project) {
              throw new NotFoundException(
                `Project not found: ${args.projectId}`,
              );
            }
            await this.assertWorkspaceRole(userId, project.workspaceId, [
              MemberRole.OWNER,
              MemberRole.ADMIN,
              MemberRole.MEMBER,
            ]);
          }
          // Build a full MeetingAnalysis (the service stores it verbatim
          // and readers expect actionItems[].title, decisions[].decision…).
          const analysis: MeetingAnalysis | undefined = args.analysis && {
            summary: args.analysis.summary ?? '',
            keyPoints: args.analysis.keyPoints ?? [],
            actionItems: (args.analysis.actionItems ?? []).map((item) => ({
              title: item.title,
              priority: item.priority,
              description: item.description,
              assignee: item.assignee,
              dueDate: item.dueDate,
              context: item.context ?? 'Saved via MCP',
            })),
            decisions: (args.analysis.decisions ?? []).map((decision) => ({
              decision,
              context: '',
            })),
            participants: [],
            topics: [],
            sentiment: args.analysis.sentiment ?? 'NEUTRAL',
            followUpRequired: args.analysis.followUpRequired ?? false,
          };
          return this.meetingsService.saveMeeting(userId, {
            title: args.title,
            date: new Date(args.date),
            duration: args.durationMinutes,
            ...(args.transcript !== undefined && {
              transcript: args.transcript,
            }),
            ...(args.projectId !== undefined && {
              projectId: args.projectId,
            }),
            ...(analysis && { analysis }),
          });
        }),
    );

    server.registerTool(
      'ordo_meeting_tasks_convert',
      {
        title: 'Convert action items to tasks',
        description:
          'Turn meeting action items into real tasks, optionally inside a project (autoAssign matches assignee names to workspace members).',
        inputSchema: z.object({
          actionItems: z
            .array(
              z.object({
                title: z.string().min(1),
                priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
                description: z.string().optional(),
                assignee: z.string().optional(),
                dueDate: z.string().optional(),
                context: z.string().optional(),
              }),
            )
            .min(1),
          projectId: z.string().optional(),
          autoAssign: z.boolean().optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_meeting_tasks_convert', async (userId) => {
          if (args.projectId) {
            const project = await this.prisma.project.findUnique({
              where: { id: args.projectId },
              select: { workspaceId: true },
            });
            if (!project) {
              throw new NotFoundException(
                `Project not found: ${args.projectId}`,
              );
            }
            await this.assertWorkspaceRole(userId, project.workspaceId, [
              MemberRole.OWNER,
              MemberRole.ADMIN,
              MemberRole.MEMBER,
            ]);
          }
          return this.meetingsService.convertToTasks(
            userId,
            args.actionItems.map((item) => ({
              ...item,
              context: item.context ?? 'Created by agent via MCP',
            })),
            {
              ...(args.projectId !== undefined && {
                projectId: args.projectId,
              }),
              ...(args.autoAssign !== undefined && {
                autoAssign: args.autoAssign,
              }),
            },
          );
        }),
    );
  }

  /**
   * Team tools. Assignment follows the public v1 contract: only the
   * task owner changes the assignee, and the assignee must be a member
   * of the workspace that owns the task's project.
   */
  private registerTeamTools(server: McpServer): void {
    server.registerTool(
      'ordo_workspace_members',
      {
        title: 'Workspace members',
        description:
          'List the members of a workspace I belong to (userId, name, role) — the ids ordo_task_assign accepts.',
        ...READ_ONLY,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_members', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          const members = await this.workspacesService.getMembers(
            args.workspaceId,
          );
          // Emails stay out of the tool payload; the UI shows them but
          // agents only need id/name/role to route work.
          return {
            members: members.map((member) => ({
              userId: member.userId,
              name: member.user?.name ?? null,
              role: member.role,
            })),
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_invite',
      {
        title: 'Invite workspace member',
        description:
          'Invite someone by email to a workspace (sends the invitation email; 7-day expiry). Requires OWNER or ADMIN. Use ordo_workspace_invitations to list and ordo_workspace_invitation_cancel to revoke.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          email: z.string().email(),
          role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_invite', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const role = toMemberRole(args.role ?? 'MEMBER');
          const result = await this.workspacesService.inviteMember(
            args.workspaceId,
            userId,
            args.email,
            role,
          );
          return {
            invitationId: result.invitationId,
            email: args.email,
            role,
            message: result.message,
          };
        }),
    );

    server.registerTool(
      'ordo_workspace_member_add',
      {
        title: 'Add workspace member',
        description:
          'Directly add an existing Ordo user (by userId) to a workspace without an invitation; idempotent. Requires OWNER or ADMIN. Use ordo_workspace_members of another workspace I administer to find their userId.',
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          userId: z.string().min(1),
          role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_member_add', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          const member = await this.workspacesService.addMember(
            args.workspaceId,
            {
              userId: args.userId,
              role: args.role ?? 'MEMBER',
            },
          );
          return { userId: member.userId, role: member.role };
        }),
    );

    server.registerTool(
      'ordo_workspace_member_remove',
      {
        title: 'Remove workspace member',
        description:
          'Remove a member from a workspace (the owner cannot be removed). Requires OWNER or ADMIN.',
        ...DESTRUCTIVE,
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          userId: z.string().min(1),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_member_remove', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          await this.workspacesService.removeMember(
            args.workspaceId,
            args.userId,
          );
          return { success: true, userId: args.userId };
        }),
    );

    server.registerTool(
      'ordo_workspace_member_role',
      {
        title: 'Change member role',
        description:
          "Change a workspace member's role (ADMIN/MEMBER/VIEWER; OWNER cannot be granted and rules forbid self-changes and touching the owner). Requires OWNER or ADMIN.",
        inputSchema: z.object({
          workspaceId: z.string().min(1),
          userId: z.string().min(1),
          role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_member_role', async (userId) => {
          await this.assertWorkspaceRole(
            userId,
            args.workspaceId,
            WORKSPACE_ADMIN_ROLES,
          );
          await this.workspacesService.changeMemberRole(
            args.workspaceId,
            userId,
            args.userId,
            args.role,
          );
          return { userId: args.userId, role: args.role };
        }),
    );

    server.registerTool(
      'ordo_workspace_leave',
      {
        title: 'Leave workspace',
        description:
          'Leave a workspace I belong to (the owner cannot leave until ownership transfer exists).',
        ...DESTRUCTIVE,
        inputSchema: z.object({ workspaceId: z.string().min(1) }).shape,
      },
      async (args) =>
        this.guarded('ordo_workspace_leave', async (userId) => {
          await this.assertWorkspaceMember(userId, args.workspaceId);
          await this.workspacesService.leaveWorkspace(args.workspaceId, userId);
          return { success: true, workspaceId: args.workspaceId };
        }),
    );

    server.registerTool(
      'ordo_task_assign',
      {
        title: 'Assign task',
        description:
          'Assign a task I own to a workspace member (assigneeId null clears it). Use ordo_workspace_members for ids.',
        inputSchema: z.object({
          taskId: z.string().min(1),
          assigneeId: z
            .union([z.string().min(1), z.null()])
            .describe('Member userId, or null to unassign'),
        }).shape,
      },
      async (args) =>
        this.guarded('ordo_task_assign', async (userId) => {
          const task = await this.v1Tasks.get(userId, args.taskId);
          // Ownership first: the v1 update would enforce it anyway, but
          // failing here (before the membership probe) keeps the error
          // message from doubling as a membership oracle.
          if (task.ownerId !== userId) {
            throw new ForbiddenException('Only the task owner can modify it');
          }
          if (args.assigneeId !== null) {
            const context = await this.projectContext(userId);
            // ODD 021: tarea express sin proyecto → sin workspace resoluble
            const workspaceId =
              task.projectId !== null
                ? context.get(task.projectId)?.workspaceId
                : undefined;
            if (!workspaceId) {
              throw new ForbiddenException('Task has no resolvable workspace');
            }
            // The workspace owner may not have a workspaceMember row
            // (legacy rows are repaired lazily) — the service layer
            // accepts them, so this probe must too.
            const [member, workspace] = await Promise.all([
              this.prisma.workspaceMember.findUnique({
                where: {
                  workspaceId_userId: {
                    workspaceId,
                    userId: args.assigneeId,
                  },
                },
                select: { id: true },
              }),
              this.prisma.workspace.findUnique({
                where: { id: workspaceId },
                select: { ownerId: true },
              }),
            ]);
            if (!member && workspace?.ownerId !== args.assigneeId) {
              throw new ForbiddenException(
                'Assignee is not a member of the task workspace',
              );
            }
          }
          return this.v1Tasks.update(userId, args.taskId, {
            assigneeId: args.assigneeId,
          });
        }),
    );
  }
}
