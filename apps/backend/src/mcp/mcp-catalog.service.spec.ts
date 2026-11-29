import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpProtocolService } from './mcp-protocol.service';
import { McpCatalogService } from './mcp-catalog.service';
import { V1TasksService } from '../v1/v1-tasks.service';
import { TasksService } from '../tasks/tasks.service';
import { DayPlanService } from '../tasks/day-plan.service';
import { RiskAlertService } from '../scheduling/risk-alert.service';
import { V1ProjectsService } from '../v1/v1-projects.service';
import { V1CommentsService } from '../v1/v1-comments.service';
import { SemanticSearchService } from '../search/semantic-search.service';
import { HabitsService } from '../habits/habits.service';
import { ObjectivesService } from '../objectives/objectives.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { ProjectsService } from '../projects/projects.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { TimersService } from '../timers/timers.service';
import { NotesService } from '../notes/notes.service';
import { TagsService } from '../tags/tags.service';
import { MeetingAssistantService } from '../meetings/meeting-assistant.service';
import { PrismaService } from '../database/prisma.service';
import { AuthAuditService } from '../auth/auth-audit.service';
import { AuthEventType } from '../auth/types/auth-event.types';
import { runWithMcpContext } from './mcp-context';

/** Typed access to the SDK's untyped CallToolResult content. */
function payloadOf(result: unknown): Record<string, any> {
  return JSON.parse(
    (result as { content: { text: string }[] }).content[0].text,
  );
}

const EXPECTED_TOOLS = [
  'ordo_search',
  'ordo_workspace_list',
  'ordo_task_list',
  'ordo_task_create',
  'ordo_task_get',
  'ordo_task_update',
  'ordo_task_complete',
  'ordo_task_delete',
  'ordo_project_list',
  'ordo_project_create',
  'ordo_project_get',
  'ordo_project_update',
  'ordo_comment_add',
  'ordo_habit_today',
  'ordo_habit_complete',
  'ordo_objective_progress',
  'ordo_me',
  'ordo_ping',
  'ordo_day_plan',
  'ordo_day_plan_apply',
  'ordo_timer_active',
  'ordo_timer_start',
  'ordo_timer_stop',
  'ordo_timer_pause',
  'ordo_timer_resume',
  'ordo_note_list',
  'ordo_note_get',
  'ordo_note_create',
  'ordo_habit_list',
  'ordo_habit_create',
  'ordo_tag_list',
  'ordo_task_tags',
  'ordo_tag_add_to_task',
  'ordo_meeting_list',
  'ordo_comment_list',
  'ordo_workspace_members',
  'ordo_task_assign',
  'ordo_workspace_get',
  'ordo_workspace_invitations',
  'ordo_workspace_deleted',
  'ordo_workspace_audit',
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
  'ordo_project_deleted',
  'ordo_workflow_list',
];

describe('McpCatalogService (against official SDK client)', () => {
  let client: Client;
  let clientTransport: InstanceType<typeof InMemoryTransport>;

  const mockV1Tasks = {
    list: jest.fn().mockResolvedValue([{ id: 'task-1' }]),
    get: jest.fn().mockResolvedValue({ id: 'task-1' }),
    create: jest.fn().mockResolvedValue({ id: 'task-9' }),
    update: jest.fn().mockResolvedValue({ id: 'task-1' }),
  };
  const mockTasksService = {
    complete: jest.fn().mockResolvedValue({ id: 'task-1' }),
  };
  const mockDayPlan = {
    getDayPlan: jest.fn().mockResolvedValue({
      proposalId: 'prop-1',
      status: 'PROPOSED',
      blocks: [],
      frozenTaskIds: [],
      changes: [],
    }),
    apply: jest.fn().mockResolvedValue({
      proposalId: 'prop-1',
      status: 'APPLIED',
      blocks: [],
      frozenTaskIds: [],
      changes: [],
    }),
  };
  const mockRisks = {
    assessForUser: jest.fn().mockResolvedValue([
      {
        kind: 'overload',
        taskIds: ['b'],
        message: 'Tight day',
        options: [{ label: 'Move', action: 'reschedule' }],
      },
    ]),
  };
  const mockV1Projects = {
    list: jest.fn().mockResolvedValue([{ id: 'proj-1' }]),
    get: jest.fn().mockResolvedValue({ id: 'proj-1' }),
    create: jest.fn().mockResolvedValue({ id: 'proj-9' }),
    update: jest.fn().mockResolvedValue({ id: 'proj-1' }),
  };
  const mockV1Comments = {
    create: jest.fn().mockResolvedValue({ id: 'comment-1' }),
  };
  const mockSearch = {
    search: jest.fn().mockResolvedValue({ results: [], totalCount: 0 }),
  };
  const mockHabits = {
    findForToday: jest.fn().mockResolvedValue([]),
    findAll: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'habit-9' }),
    complete: jest.fn().mockResolvedValue({ id: 'habit-1' }),
  };
  const mockObjectives = {
    getDashboardSummary: jest.fn().mockResolvedValue({ objectives: [] }),
  };
  const mockWorkspaces = {
    findAll: jest.fn().mockResolvedValue([
      {
        id: 'ws-1',
        name: 'Creapolis',
        slug: 'creapolis',
        tier: 'FREE',
        isArchived: false,
        stats: { memberCount: 3 },
      },
      {
        id: 'ws-2',
        name: 'Personal',
        slug: 'personal',
        tier: 'FREE',
        isArchived: false,
        stats: { memberCount: 1 },
      },
    ]),
  };
  const mockPrisma = {
    user: { findUnique: jest.fn() },
    // role: 'MEMBER' satisfies the membership gates (notes/tags/members)
    // while denying admin-only workspace tools unless a test overrides it.
    workspaceMember: {
      findUnique: jest.fn().mockResolvedValue({ id: 'm-1', role: 'MEMBER' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workspace: { findUnique: jest.fn().mockResolvedValue(null) },
    project: {
      findUnique: jest.fn().mockResolvedValue({ workspaceId: 'ws-1' }),
    },
  };
  const mockAudit = { logEvent: jest.fn() };
  const mockProjectsService = {
    archive: jest.fn().mockResolvedValue({
      id: 'proj-1',
      name: 'Pepinillo',
      isArchived: true,
    }),
    complete: jest.fn().mockResolvedValue({
      id: 'proj-1',
      name: 'Pepinillo',
      completed: true,
      completedAt: new Date('2026-11-28T10:00:00.000Z'),
      status: 'COMPLETED',
    }),
    remove: jest.fn().mockResolvedValue({ success: true }),
    restore: jest.fn().mockResolvedValue({ success: true }),
    getDeleted: jest.fn().mockResolvedValue([
      {
        id: 'proj-dead',
        props: {
          name: 'Enterrado',
          slug: 'enterrado',
          deletedAt: new Date('2026-11-20T10:00:00.000Z'),
        },
      },
    ]),
  };
  const mockWorkflowsService = {
    findAll: jest.fn().mockResolvedValue([
      {
        id: 'wf-1',
        name: 'General',
        description: 'Default workflow',
        color: '#6B7280',
        position: 0,
      },
    ]),
  };
  const mockNotes = {
    findAll: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
    findOne: jest.fn().mockResolvedValue({ id: 'note-1' }),
    create: jest.fn().mockResolvedValue({ id: 'note-9' }),
  };
  const mockTags = {
    findAll: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    findByTask: jest.fn().mockResolvedValue([]),
    assignToTask: jest.fn().mockResolvedValue({ ok: true }),
  };
  const mockMeetings = { getMeetings: jest.fn().mockResolvedValue([]) };
  const mockWorkspacesFull = {
    ...mockWorkspaces,
    getMembers: jest.fn().mockResolvedValue([
      {
        userId: 'user-123',
        role: 'OWNER',
        user: { id: 'user-123', name: 'Owner', email: 'o@x.test' },
      },
      {
        userId: 'user-9',
        role: 'MEMBER',
        user: { id: 'user-9', name: 'Mate', email: 'm@x.test' },
      },
    ]),
    findOne: jest.fn().mockResolvedValue({
      name: 'Creapolis',
      slug: 'creapolis',
      description: 'Team hub',
      tier: 'FREE',
      color: '#2563EB',
      icon: null,
      ownerId: 'user-123',
      isArchived: false,
      stats: { memberCount: 3, projectCount: 2 },
    }),
    create: jest.fn().mockResolvedValue({
      id: 'ws-9',
      name: 'Nuevo',
      slug: 'nuevo',
      description: null,
      tier: 'FREE',
      color: '#2563EB',
    }),
    update: jest.fn().mockResolvedValue({
      name: 'Renombrado',
      slug: 'renombrado',
      description: null,
      color: '#7C3AED',
      icon: null,
    }),
    remove: jest.fn().mockResolvedValue({ success: true }),
    restore: jest.fn().mockResolvedValue({ success: true }),
    archive: jest.fn().mockResolvedValue({
      name: 'Creapolis',
      isArchived: true,
    }),
    getDeleted: jest.fn().mockResolvedValue([
      {
        id: 'ws-dead',
        name: 'Muerto',
        slug: 'muerto',
        deletedAt: new Date('2026-11-20T10:00:00.000Z'),
      },
    ]),
    addMember: jest
      .fn()
      .mockResolvedValue({ userId: 'user-9', role: 'MEMBER' }),
    removeMember: jest.fn().mockResolvedValue({ success: true }),
    changeMemberRole: jest.fn().mockResolvedValue({ success: true }),
    leaveWorkspace: jest.fn().mockResolvedValue({ success: true }),
    inviteMember: jest.fn().mockResolvedValue({
      success: true,
      message: 'Invitation created',
      invitationId: 'inv-1',
    }),
    cancelInvitation: jest.fn().mockResolvedValue({ success: true }),
    getInvitations: jest.fn().mockResolvedValue([
      {
        id: 'inv-1',
        email: 'mate@x.test',
        role: 'MEMBER',
        status: 'PENDING',
        expiresAt: new Date('2026-12-01T10:00:00.000Z'),
      },
    ]),
    getSettings: jest.fn().mockResolvedValue({
      defaultView: 'LIST',
      timezone: 'Europe/Madrid',
    }),
    updateSettings: jest.fn().mockResolvedValue({
      defaultView: 'KANBAN',
      timezone: 'Europe/Madrid',
    }),
    getAuditLogs: jest.fn().mockResolvedValue({
      logs: [
        {
          id: 'log-1',
          action: 'WORKSPACE_CREATED',
          actorId: 'user-123',
          payload: { name: 'Creapolis' },
          createdAt: new Date('2026-11-20T10:00:00.000Z'),
        },
      ],
      total: 1,
    }),
  };
  const mockTimers = {
    start: jest.fn().mockResolvedValue({ id: 'session-1', taskId: 'task-1' }),
    stop: jest.fn().mockResolvedValue({ id: 'session-1' }),
    pause: jest.fn().mockResolvedValue({ id: 'session-1', isPaused: true }),
    resume: jest.fn().mockResolvedValue({ id: 'session-1', isPaused: false }),
    getActive: jest.fn().mockResolvedValue(null),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        McpProtocolService,
        McpCatalogService,
        { provide: V1TasksService, useValue: mockV1Tasks },
        { provide: V1ProjectsService, useValue: mockV1Projects },
        { provide: V1CommentsService, useValue: mockV1Comments },
        { provide: SemanticSearchService, useValue: mockSearch },
        { provide: HabitsService, useValue: mockHabits },
        { provide: ObjectivesService, useValue: mockObjectives },
        { provide: WorkspacesService, useValue: mockWorkspacesFull },
        { provide: TimersService, useValue: mockTimers },
        { provide: NotesService, useValue: mockNotes },
        { provide: TagsService, useValue: mockTags },
        { provide: MeetingAssistantService, useValue: mockMeetings },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ProjectsService, useValue: mockProjectsService },
        { provide: WorkflowsService, useValue: mockWorkflowsService },
        { provide: AuthAuditService, useValue: mockAudit },
        {
          provide: TasksService,
          useValue: mockTasksService,
        },
        { provide: DayPlanService, useValue: mockDayPlan },
        { provide: RiskAlertService, useValue: mockRisks },
      ],
    }).compile();

    await module.init();
    const protocol = module.get<McpProtocolService>(McpProtocolService);

    const [serverTransport, linkedClientTransport] =
      InMemoryTransport.createLinkedPair();
    clientTransport = linkedClientTransport;
    await protocol.connect(serverTransport);

    client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close().catch(() => undefined);
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await clientTransport?.close().catch(() => undefined);
  });

  it('should list the full ordo_* catalog', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    for (const expected of EXPECTED_TOOLS) {
      expect(names).toContain(expected);
    }
  });

  it('should call ordo_task_list scoped to the context user', async () => {
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['read'] },
      () =>
        client.callTool({
          name: 'ordo_task_list',
          arguments: { projectId: 'proj-1' },
        }),
    );

    expect(mockV1Tasks.list).toHaveBeenCalledWith(
      'user-123',
      expect.objectContaining({ projectId: 'proj-1' }),
    );
    expect(result.content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'text' })]),
    );
  });

  // Agent-context tools: workspace disambiguation + readable names.
  describe('workspace disambiguation', () => {
    beforeEach(() => {
      mockV1Projects.list.mockResolvedValue([
        {
          id: 'proj-1',
          name: 'Pepinillo',
          workspaceId: 'ws-1',
        },
        {
          id: 'proj-2',
          name: 'Pepinillo',
          workspaceId: 'ws-2',
        },
      ]);
      mockV1Tasks.list.mockResolvedValue([
        {
          id: 'task-1',
          projectId: 'proj-1',
          status: 'TODO',
          priority: 'HIGH',
          dueDate: new Date('2026-10-26T10:00:00.000Z'),
        },
        {
          id: 'task-2',
          projectId: 'proj-2',
          status: 'COMPLETED',
          priority: 'LOW',
          dueDate: new Date('2026-10-26T10:00:00.000Z'),
        },
      ]);
    });

    it('lists workspaces with the fields agents need to disambiguate', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () => client.callTool({ name: 'ordo_workspace_list', arguments: {} }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(mockWorkspaces.findAll).toHaveBeenCalledWith('user-123');
      expect(payload.workspaces).toEqual([
        expect.objectContaining({
          id: 'ws-1',
          name: 'Creapolis',
          memberCount: 3,
        }),
        expect.objectContaining({
          id: 'ws-2',
          name: 'Personal',
          memberCount: 1,
        }),
      ]);
    });

    it('enriches tasks with project and workspace names and hides completed by default', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () => client.callTool({ name: 'ordo_task_list', arguments: {} }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(payload.totalCount).toBe(1);
      expect(payload.tasks[0]).toEqual(
        expect.objectContaining({
          id: 'task-1',
          projectName: 'Pepinillo',
          workspaceId: 'ws-1',
          workspaceName: 'Creapolis',
        }),
      );
    });

    it('disambiguates same-named projects by workspace filter', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_project_list',
            arguments: { workspaceId: 'ws-2' },
          }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(payload.totalCount).toBe(1);
      expect(payload.projects[0]).toEqual(
        expect.objectContaining({
          id: 'proj-2',
          name: 'Pepinillo',
          workspaceName: 'Personal',
        }),
      );
    });

    it('keeps only tasks due today when due=today (UTC day)', async () => {
      mockV1Tasks.list.mockResolvedValue([
        {
          id: 'due-today',
          projectId: 'proj-1',
          status: 'TODO',
          priority: 'MEDIUM',
          dueDate: new Date('2026-10-26T23:59:00.000Z'),
        },
        {
          id: 'due-later',
          projectId: 'proj-1',
          status: 'TODO',
          priority: 'MEDIUM',
          dueDate: new Date('2026-11-01T10:00:00.000Z'),
        },
        {
          id: 'planned-today',
          projectId: 'proj-1',
          status: 'TODO',
          priority: 'MEDIUM',
          dueDate: null,
          doDate: new Date('2026-10-26T08:00:00.000Z'),
        },
      ]);

      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-10-26T12:00:00.000Z'));
      try {
        const result = await runWithMcpContext(
          { userId: 'user-123', scopes: ['read'] },
          () =>
            client.callTool({
              name: 'ordo_task_list',
              arguments: { due: 'today' },
            }),
        );

        const payload = JSON.parse(result.content[0].text);
        expect(payload.tasks.map((t: { id: string }) => t.id).sort()).toEqual([
          'due-today',
          'planned-today',
        ]);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('deletes a task the token owner owns', async () => {
    mockV1Tasks.remove = jest.fn().mockResolvedValue({ id: 'task-1' });
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['tasks:write'] },
      () =>
        client.callTool({
          name: 'ordo_task_delete',
          arguments: { id: 'task-1' },
        }),
    );

    expect(mockV1Tasks.remove).toHaveBeenCalledWith('user-123', 'task-1');
    expect(result.isError).toBeUndefined();
  });

  it('exposes tool annotations so clients can pre-classify calls', async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect(byName.get('ordo_task_list')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get('ordo_workspace_list')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get('ordo_workspace_get')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get('ordo_workspace_delete')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get('ordo_workspace_leave')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get('ordo_workspace_create')?.annotations).toBeUndefined();
    expect(byName.get('ordo_project_archive')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get('ordo_project_delete')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get('ordo_project_complete')?.annotations).toBeUndefined();
    expect(byName.get('ordo_task_delete')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get('ordo_task_create')?.annotations).toBeUndefined();
    expect(byName.get('ordo_timer_active')?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get('ordo_timer_start')?.annotations).toBeUndefined();
  });

  // Timer tools: the catalog layer is the ownership gate — the core
  // StartTimerUseCase would accept any task id and flip it IN_PROGRESS.
  describe('timer tools', () => {
    it('starts a timer after verifying the task is accessible', async () => {
      mockV1Tasks.get.mockResolvedValue({ id: 'task-1', title: 'Write spec' });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_timer_start',
            arguments: { taskId: 'task-1' },
          }),
      );

      expect(mockV1Tasks.get).toHaveBeenCalledWith('user-123', 'task-1');
      expect(mockTimers.start).toHaveBeenCalledWith(
        { taskId: 'task-1', type: undefined },
        'user-123',
      );
      expect(result.isError).toBeUndefined();
    });

    it('refuses to start a timer on a task the caller cannot access', async () => {
      mockV1Tasks.get.mockRejectedValue(
        new ForbiddenException('Only the task owner can modify it'),
      );

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_timer_start',
            arguments: { taskId: 'foreign-task' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(mockTimers.start).not.toHaveBeenCalled();
    });

    it('reports when no timer is running', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () => client.callTool({ name: 'ordo_timer_active', arguments: {} }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(payload).toEqual({ active: false });
    });

    it('enriches the active session with the task title', async () => {
      mockV1Tasks.get.mockResolvedValue({ id: 'task-1', title: 'Write spec' });
      mockTimers.getActive.mockResolvedValue({
        id: 'session-1',
        taskId: 'task-1',
        elapsedSeconds: 90,
        isPaused: false,
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () => client.callTool({ name: 'ordo_timer_active', arguments: {} }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(payload).toEqual(
        expect.objectContaining({
          active: true,
          taskTitle: 'Write spec',
          elapsedSeconds: 90,
          isPaused: false,
        }),
      );
    });

    it('routes stop/pause/resume through the token owner', async () => {
      await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_timer_stop',
            arguments: { wasCompleted: true },
          }),
      );
      expect(mockTimers.stop).toHaveBeenCalledWith(
        { wasCompleted: true },
        'user-123',
      );

      await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () => client.callTool({ name: 'ordo_timer_pause', arguments: {} }),
      );
      expect(mockTimers.pause).toHaveBeenCalledWith({}, 'user-123');

      await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () => client.callTool({ name: 'ordo_timer_resume', arguments: {} }),
      );
      expect(mockTimers.resume).toHaveBeenCalledWith(
        { pauseStartedAt: expect.any(Date) },
        'user-123',
      );
    });

    it('reports stopped:false instead of a phantom session when nothing was running', async () => {
      mockTimers.stop.mockResolvedValueOnce({
        id: '',
        status: 'STOPPED',
        wasCompleted: undefined,
        duration: 0,
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () => client.callTool({ name: 'ordo_timer_stop', arguments: {} }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(payload).toEqual({ stopped: false });
    });
  });

  // Block D: notes/habits/tags/meetings/comments. The catalog is the
  // security gate for services that predate user checks.
  describe('domain tools (block D)', () => {
    beforeEach(() => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'MEMBER',
      });
    });

    it('refuses note listing for non-members of the workspace', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_note_list',
            arguments: { workspaceId: 'ws-x' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(mockNotes.findAll).not.toHaveBeenCalled();
    });

    it('creates a note as the caller after the membership gate', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_note_create',
            arguments: { workspaceId: 'ws-1', content: 'Idea' },
          }),
      );

      expect(mockNotes.create).toHaveBeenCalledWith(
        { workspaceId: 'ws-1', content: 'Idea', color: undefined },
        'user-123',
      );
      expect(result.isError).toBeUndefined();
    });

    it('refuses to tag a task with a legacy tag that has no workspace', async () => {
      mockV1Tasks.get.mockResolvedValue({ id: 'task-1' });
      mockTags.findOne.mockResolvedValue({
        id: 'tag-legacy',
        workspaceId: null,
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_tag_add_to_task',
            arguments: { taskId: 'task-1', tagId: 'tag-legacy' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('workspace-scoped');
      expect(mockTags.assignToTask).not.toHaveBeenCalled();
    });

    it('note_get delegates authorization to the core use case (author or member)', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_note_get',
            arguments: { id: 'note-1' },
          }),
      );

      expect(mockNotes.findOne).toHaveBeenCalledWith('note-1', 'user-123');
      expect(result.isError).toBeUndefined();
    });

    it('tag_list requires workspace membership before listing', async () => {
      const allowed = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_tag_list',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(mockTags.findAll).toHaveBeenCalledWith('ws-1');
      expect(allowed.isError).toBeUndefined();

      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
      const denied = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_tag_list',
            arguments: { workspaceId: 'ws-2' },
          }),
      );
      expect(denied.isError).toBe(true);
      expect(mockTags.findAll).toHaveBeenCalledTimes(1);
    });

    it('refuses to tag a task with a tag from a workspace the caller is not in', async () => {
      mockV1Tasks.get.mockResolvedValue({ id: 'task-1' });
      mockTags.findOne.mockResolvedValue({
        id: 'tag-1',
        workspaceId: 'ws-foreign',
      });
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_tag_add_to_task',
            arguments: { taskId: 'task-1', tagId: 'tag-1' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(mockTags.assignToTask).not.toHaveBeenCalled();
    });

    it('attaches a tag when task access and membership both hold', async () => {
      mockV1Tasks.get.mockResolvedValue({ id: 'task-1' });
      mockTags.findOne.mockResolvedValue({
        id: 'tag-1',
        workspaceId: 'ws-1',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_tag_add_to_task',
            arguments: { taskId: 'task-1', tagId: 'tag-1' },
          }),
      );

      expect(mockTags.assignToTask).toHaveBeenCalledWith('tag-1', 'task-1');
      expect(result.isError).toBeUndefined();
    });

    it('lists task tags only for tasks the caller can access', async () => {
      mockV1Tasks.get.mockRejectedValueOnce(
        new ForbiddenException('You do not have access to this task'),
      );

      const denied = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_task_tags',
            arguments: { taskId: 'foreign-task' },
          }),
      );
      expect(denied.isError).toBe(true);
      expect(mockTags.findByTask).not.toHaveBeenCalled();

      const allowed = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_task_tags',
            arguments: { taskId: 'task-1' },
          }),
      );
      expect(mockTags.findByTask).toHaveBeenCalledWith('task-1');
      expect(allowed.isError).toBeUndefined();
    });

    it('lists comments only for tasks the caller can access', async () => {
      mockV1Comments.listByTask = jest.fn().mockResolvedValue([]);
      mockV1Tasks.get.mockRejectedValueOnce(
        new ForbiddenException('You do not have access to this task'),
      );

      const denied = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_comment_list',
            arguments: { taskId: 'foreign-task' },
          }),
      );
      expect(denied.isError).toBe(true);
      expect(mockV1Comments.listByTask).not.toHaveBeenCalled();

      await runWithMcpContext({ userId: 'user-123', scopes: ['read'] }, () =>
        client.callTool({
          name: 'ordo_comment_list',
          arguments: { taskId: 'task-1' },
        }),
      );
      expect(mockV1Comments.listByTask).toHaveBeenCalledWith('task-1');
    });

    it('routes habit listing/creation and meeting listing through the owner', async () => {
      await runWithMcpContext({ userId: 'user-123', scopes: ['read'] }, () =>
        client.callTool({
          name: 'ordo_habit_list',
          arguments: { includeArchived: true },
        }),
      );
      expect(mockHabits.findAll).toHaveBeenCalledWith('user-123', true);

      await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_habit_create',
            arguments: { name: 'Meditate', frequency: 'DAILY' },
          }),
      );
      expect(mockHabits.create).toHaveBeenCalledWith(
        {
          name: 'Meditate',
          description: undefined,
          frequency: 'DAILY',
          targetDaysOfWeek: undefined,
          targetCount: undefined,
          timeOfDay: undefined,
          preferredTime: undefined,
        },
        'user-123',
      );

      await runWithMcpContext({ userId: 'user-123', scopes: ['read'] }, () =>
        client.callTool({
          name: 'ordo_meeting_list',
          arguments: { limit: 5 },
        }),
      );
      expect(mockMeetings.getMeetings).toHaveBeenCalledWith('user-123', {
        projectId: undefined,
        limit: 5,
      });
    });
  });

  describe('team tools (block E)', () => {
    beforeEach(() => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'MEMBER',
      });
    });

    it('lists workspace members without emails for callers inside the workspace', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_members',
            arguments: { workspaceId: 'ws-1' },
          }),
      );

      const payload = JSON.parse(result.content[0].text);
      expect(mockWorkspacesFull.getMembers).toHaveBeenCalledWith('ws-1');
      expect(payload.members).toEqual([
        { userId: 'user-123', name: 'Owner', role: 'OWNER' },
        { userId: 'user-9', name: 'Mate', role: 'MEMBER' },
      ]);
    });

    it('refuses member listing to non-members', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_members',
            arguments: { workspaceId: 'ws-x' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(mockWorkspacesFull.getMembers).not.toHaveBeenCalled();
    });

    it('assigns a task to a member of the task workspace', async () => {
      mockV1Tasks.get.mockResolvedValue({
        id: 'task-1',
        ownerId: 'user-123',
        projectId: 'proj-1',
      });
      mockV1Projects.list.mockResolvedValue([
        { id: 'proj-1', name: 'Pepinillo', workspaceId: 'ws-1' },
      ]);
      mockV1Tasks.update.mockResolvedValue({
        id: 'task-1',
        assigneeId: 'user-9',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_task_assign',
            arguments: { taskId: 'task-1', assigneeId: 'user-9' },
          }),
      );

      expect(mockV1Tasks.update).toHaveBeenCalledWith('user-123', 'task-1', {
        assigneeId: 'user-9',
      });
      expect(result.isError).toBeUndefined();
    });

    it('refuses to assign to someone outside the task workspace', async () => {
      mockV1Tasks.get.mockResolvedValue({
        id: 'task-1',
        ownerId: 'user-123',
        projectId: 'proj-1',
      });
      mockV1Projects.list.mockResolvedValue([
        { id: 'proj-1', name: 'Pepinillo', workspaceId: 'ws-1' },
      ]);
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_task_assign',
            arguments: { taskId: 'task-1', assigneeId: 'stranger' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(mockV1Tasks.update).not.toHaveBeenCalled();
    });

    it('accepts the workspace owner as assignee even without a member row', async () => {
      mockV1Tasks.get.mockResolvedValue({
        id: 'task-1',
        ownerId: 'user-123',
        projectId: 'proj-1',
      });
      mockV1Projects.list.mockResolvedValue([
        { id: 'proj-1', name: 'Pepinillo', workspaceId: 'ws-1' },
      ]);
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
      mockPrisma.workspace.findUnique.mockResolvedValueOnce({
        ownerId: 'user-9',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_task_assign',
            arguments: { taskId: 'task-1', assigneeId: 'user-9' },
          }),
      );

      expect(mockV1Tasks.update).toHaveBeenCalledWith('user-123', 'task-1', {
        assigneeId: 'user-9',
      });
      expect(result.isError).toBeUndefined();
    });

    it('fails non-owners before the membership probe (no membership oracle)', async () => {
      mockV1Tasks.get.mockResolvedValue({
        id: 'task-1',
        ownerId: 'someone-else',
        projectId: 'proj-1',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_task_assign',
            arguments: { taskId: 'task-1', assigneeId: 'user-9' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain(
        'Only the task owner can modify it',
      );
      expect(mockPrisma.workspaceMember.findUnique).not.toHaveBeenCalled();
      expect(mockV1Tasks.update).not.toHaveBeenCalled();
    });

    it('clears the assignee without a membership check', async () => {
      mockV1Tasks.get.mockResolvedValue({
        id: 'task-1',
        ownerId: 'user-123',
        projectId: 'proj-1',
      });
      mockV1Tasks.update.mockResolvedValue({
        id: 'task-1',
        assigneeId: null,
      });

      await runWithMcpContext(
        { userId: 'user-123', scopes: ['tasks:write'] },
        () =>
          client.callTool({
            name: 'ordo_task_assign',
            arguments: { taskId: 'task-1', assigneeId: null },
          }),
      );

      expect(mockV1Tasks.update).toHaveBeenCalledWith('user-123', 'task-1', {
        assigneeId: null,
      });
    });
  });

  it('should reject tool calls outside an authenticated context', async () => {
    const result = await client.callTool({
      name: 'ordo_task_list',
      arguments: {},
    });

    expect(result.isError).toBe(true);
  });

  it('should reject calls missing the required scope', async () => {
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['read'] },
      () =>
        client.callTool({
          name: 'ordo_task_create',
          arguments: { title: 'x', projectId: 'proj-1' },
        }),
    );

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('tasks:write');
    expect(mockV1Tasks.create).not.toHaveBeenCalled();
  });

  // ODD 005 S6 (T5): day-plan tools for remote agents (ODD 001).
  it('should call ordo_day_plan scoped to the context user', async () => {
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['read'] },
      () => client.callTool({ name: 'ordo_day_plan', arguments: {} }),
    );

    expect(mockDayPlan.getDayPlan).toHaveBeenCalledWith('user-123');
    expect(mockRisks.assessForUser).toHaveBeenCalledWith('user-123');
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain('prop-1');
    expect(JSON.stringify(result.content)).toContain('Tight day');
  });

  it('should call ordo_day_plan_apply with proposalId', async () => {
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['read', 'tasks:write'] },
      () =>
        client.callTool({
          name: 'ordo_day_plan_apply',
          arguments: { proposalId: 'prop-1' },
        }),
    );

    expect(mockDayPlan.apply).toHaveBeenCalledWith('user-123', 'prop-1');
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain('APPLIED');
  });

  it('should reject ordo_day_plan_apply missing tasks:write (no mutation)', async () => {
    const result = await runWithMcpContext(
      { userId: 'user-123', scopes: ['read'] },
      () =>
        client.callTool({
          name: 'ordo_day_plan_apply',
          arguments: { proposalId: 'prop-1' },
        }),
    );

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('tasks:write');
    expect(mockDayPlan.apply).not.toHaveBeenCalled();
  });

  // Workspace tools: the catalog replicates the REST role gates that
  // live in WorkspaceGuard, because the service layer predates them.
  describe('workspace tools', () => {
    it('lists workspaces with myRole from membership and owner fallback', async () => {
      mockPrisma.workspaceMember.findMany.mockResolvedValueOnce([
        { workspaceId: 'ws-1', role: 'ADMIN' },
      ]);
      mockWorkspaces.findAll.mockResolvedValueOnce([
        {
          id: 'ws-1',
          name: 'Creapolis',
          slug: 'creapolis',
          tier: 'FREE',
          isArchived: false,
          ownerId: 'user-1',
          stats: { memberCount: 3 },
        },
        {
          id: 'ws-2',
          name: 'Legacy',
          slug: 'legacy',
          tier: 'FREE',
          isArchived: false,
          ownerId: 'user-123',
          stats: { memberCount: 1 },
        },
      ]);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () => client.callTool({ name: 'ordo_workspace_list', arguments: {} }),
      );

      const payload = payloadOf(result);
      expect(payload.workspaces).toEqual([
        expect.objectContaining({ id: 'ws-1', myRole: 'ADMIN' }),
        // Legacy: no member row but ownerId matches → OWNER.
        expect.objectContaining({ id: 'ws-2', myRole: 'OWNER' }),
      ]);
    });

    it('returns the workspace with myRole and hides settings from plain members', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_get',
            arguments: { workspaceId: 'ws-1' },
          }),
      );

      const payload = payloadOf(result);
      expect(mockWorkspacesFull.findOne).toHaveBeenCalledWith('ws-1');
      expect(payload.myRole).toBe('MEMBER');
      expect(payload.settings).toBeUndefined();
      expect(result.isError).toBeUndefined();
    });

    it('includes settings for admins', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce({
        id: 'm-1',
        role: 'ADMIN',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_get',
            arguments: { workspaceId: 'ws-1' },
          }),
      );

      const payload = payloadOf(result);
      expect(payload.myRole).toBe('ADMIN');
      expect(payload.settings).toEqual(
        expect.objectContaining({ defaultView: 'LIST' }),
      );
      expect(mockWorkspacesFull.getSettings).toHaveBeenCalledWith('ws-1');
    });

    it('treats a legacy owner without member row as OWNER', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
      mockPrisma.workspace.findUnique.mockResolvedValueOnce({
        ownerId: 'user-123',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_update',
            arguments: { workspaceId: 'ws-1', name: 'Renombrado' },
          }),
      );

      expect(mockWorkspacesFull.update).toHaveBeenCalledWith('ws-1', {
        name: 'Renombrado',
      });
      expect(result.isError).toBeUndefined();
    });

    it('creates a workspace owned by the caller and audit-logs it', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_create',
            arguments: { name: 'Nuevo' },
          }),
      );

      expect(mockWorkspacesFull.create).toHaveBeenCalledWith(
        { name: 'Nuevo' },
        'user-123',
      );
      const payload = payloadOf(result);
      expect(payload.id).toBe('ws-9');
      expect(mockAudit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: AuthEventType.MCP_TOOL_CALL,
          metadata: expect.objectContaining({ tool: 'ordo_workspace_create' }),
        }),
      );
    });

    it('denies workspace admin tools to plain members', async () => {
      const update = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_update',
            arguments: { workspaceId: 'ws-1', name: 'x' },
          }),
      );
      expect(update.isError).toBe(true);
      expect(mockWorkspacesFull.update).not.toHaveBeenCalled();

      const archive = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_archive',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(archive.isError).toBe(true);
      expect(mockWorkspacesFull.archive).not.toHaveBeenCalled();

      const invitations = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_invitations',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(invitations.isError).toBe(true);
      expect(mockWorkspacesFull.getInvitations).not.toHaveBeenCalled();

      const memberAdd = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_member_add',
            arguments: { workspaceId: 'ws-1', userId: 'user-9' },
          }),
      );
      expect(memberAdd.isError).toBe(true);
      expect(mockWorkspacesFull.addMember).not.toHaveBeenCalled();
    });

    it('denies workspace mutations without workspaces:write', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce({
        id: 'm-1',
        role: 'OWNER',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_create',
            arguments: { name: 'Nuevo' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('workspaces:write');
      expect(mockWorkspacesFull.create).not.toHaveBeenCalled();
    });

    it('soft-deletes and restores as owner', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'OWNER',
      });

      const deleted = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_delete',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(mockWorkspacesFull.remove).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
      );
      expect(JSON.parse(deleted.content[0].text)).toEqual({
        success: true,
        workspaceId: 'ws-1',
      });

      const restored = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_restore',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(mockWorkspacesFull.restore).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
      );
      expect(restored.isError).toBeUndefined();
    });

    it('lists the trash for the owner', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({ name: 'ordo_workspace_deleted', arguments: {} }),
      );

      const payload = payloadOf(result);
      expect(payload.workspaces[0]).toEqual(
        expect.objectContaining({ id: 'ws-dead', name: 'Muerto' }),
      );
    });

    it('updates settings as admin', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce({
        id: 'm-1',
        role: 'ADMIN',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_settings_update',
            arguments: { workspaceId: 'ws-1', defaultView: 'KANBAN' },
          }),
      );

      expect(mockWorkspacesFull.updateSettings).toHaveBeenCalledWith('ws-1', {
        defaultView: 'KANBAN',
      });
      expect(result.isError).toBeUndefined();
    });

    it('lists and cancels invitations as admin', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'ADMIN',
      });

      const list = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_invitations',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      const listPayload = payloadOf(list);
      expect(listPayload.invitations[0]).toEqual(
        expect.objectContaining({ id: 'inv-1', email: 'mate@x.test' }),
      );

      const cancel = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_invitation_cancel',
            arguments: { workspaceId: 'ws-1', invitationId: 'inv-1' },
          }),
      );
      expect(mockWorkspacesFull.cancelInvitation).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
        'inv-1',
      );
      expect(cancel.isError).toBeUndefined();
    });

    it('returns the audit trail as admin', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce({
        id: 'm-1',
        role: 'ADMIN',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_audit',
            arguments: { workspaceId: 'ws-1', limit: 5 },
          }),
      );

      expect(mockWorkspacesFull.getAuditLogs).toHaveBeenCalledWith(
        'ws-1',
        5,
        undefined,
      );
      const payload = payloadOf(result);
      expect(payload.total).toBe(1);
      expect(payload.logs[0]).toEqual(
        expect.objectContaining({ action: 'WORKSPACE_CREATED' }),
      );
    });

    it('invites by email as admin', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce({
        id: 'm-1',
        role: 'ADMIN',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_invite',
            arguments: { workspaceId: 'ws-1', email: 'new@x.test' },
          }),
      );

      expect(mockWorkspacesFull.inviteMember).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
        'new@x.test',
        'MEMBER',
      );
      const payload = payloadOf(result);
      expect(payload.invitationId).toBe('inv-1');
    });
  });

  // Member management rides the same role gate as the REST controller.
  describe('workspace member tools', () => {
    beforeEach(() => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'ADMIN',
      });
    });

    it('adds a member by userId', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_member_add',
            arguments: { workspaceId: 'ws-1', userId: 'user-9' },
          }),
      );

      expect(mockWorkspacesFull.addMember).toHaveBeenCalledWith('ws-1', {
        userId: 'user-9',
        role: 'MEMBER',
      });
      expect(result.isError).toBeUndefined();
    });

    it('removes a member', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_member_remove',
            arguments: { workspaceId: 'ws-1', userId: 'user-9' },
          }),
      );

      expect(mockWorkspacesFull.removeMember).toHaveBeenCalledWith(
        'ws-1',
        'user-9',
      );
      expect(result.isError).toBeUndefined();
    });

    it('changes a member role', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_member_role',
            arguments: {
              workspaceId: 'ws-1',
              userId: 'user-9',
              role: 'VIEWER',
            },
          }),
      );

      expect(mockWorkspacesFull.changeMemberRole).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
        'user-9',
        'VIEWER',
      );
      expect(result.isError).toBeUndefined();
    });

    it('lets a member leave and blocks it without membership', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_leave',
            arguments: { workspaceId: 'ws-1' },
          }),
      );
      expect(mockWorkspacesFull.leaveWorkspace).toHaveBeenCalledWith(
        'ws-1',
        'user-123',
      );
      expect(result.isError).toBeUndefined();

      mockPrisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
      const denied = await runWithMcpContext(
        { userId: 'user-123', scopes: ['workspaces:write'] },
        () =>
          client.callTool({
            name: 'ordo_workspace_leave',
            arguments: { workspaceId: 'ws-x' },
          }),
      );
      expect(denied.isError).toBe(true);
    });
  });

  // Project tools: lifecycle reads/writes ride the v1 service (whose
  // role checks mirror ProjectGuard); archive/complete/delete/restore
  // are gated here with the same roles the REST controller requires.
  describe('project tools', () => {
    beforeEach(() => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        workspaceId: 'ws-1',
      });
      mockV1Projects.list.mockResolvedValue([
        { id: 'proj-1', name: 'Pepinillo', workspaceId: 'ws-1' },
      ]);
    });

    it('creates a project with color/icon/workflow and enriches the workspace name', async () => {
      mockV1Projects.create.mockResolvedValue({
        id: 'proj-9',
        name: 'Semilla',
        workspaceId: 'ws-1',
      });
      // projectContext reads the post-create listing for enrichment.
      mockV1Projects.list.mockResolvedValue([
        { id: 'proj-1', name: 'Pepinillo', workspaceId: 'ws-1' },
        { id: 'proj-9', name: 'Semilla', workspaceId: 'ws-1' },
      ]);

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_create',
            arguments: {
              name: 'Semilla',
              workspaceId: 'ws-1',
              color: '#7C3AED',
              workflowId: 'wf-1',
            },
          }),
      );

      expect(mockV1Projects.create).toHaveBeenCalledWith('user-123', {
        name: 'Semilla',
        workspaceId: 'ws-1',
        description: undefined,
        color: '#7C3AED',
        workflowId: 'wf-1',
      });
      const payload = payloadOf(result);
      expect(payload.id).toBe('proj-9');
      expect(payload.workspaceName).toBe('Creapolis');
    });

    it('updates a project and returns the workspace name', async () => {
      mockV1Projects.update.mockResolvedValue({
        id: 'proj-1',
        name: 'Renombrado',
        workspaceId: 'ws-1',
      });

      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_update',
            arguments: { id: 'proj-1', color: '#2563EB' },
          }),
      );

      expect(mockV1Projects.update).toHaveBeenCalledWith('user-123', 'proj-1', {
        color: '#2563EB',
      });
      expect(payloadOf(result).workspaceName).toBe('Creapolis');
    });

    it('archives and restores as workspace admin, denies plain members', async () => {
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'ADMIN',
      });

      const archived = await runWithMcpContext(
        { userId: 'user-123', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_archive',
            arguments: { id: 'proj-1' },
          }),
      );
      expect(mockProjectsService.archive).toHaveBeenCalledWith('proj-1');
      expect(payloadOf(archived).archived).toBe(true);

      const restored = await runWithMcpContext(
        { userId: 'user-123', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_restore',
            arguments: { id: 'proj-1' },
          }),
      );
      expect(mockProjectsService.restore).toHaveBeenCalledWith('proj-1');
      expect(restored.isError).toBeUndefined();

      // Default membership mock is MEMBER: admin-only tools must refuse.
      mockPrisma.workspaceMember.findUnique.mockResolvedValue({
        id: 'm-1',
        role: 'MEMBER',
      });
      for (const tool of ['ordo_project_archive', 'ordo_project_delete']) {
        const denied = await runWithMcpContext(
          { userId: 'user-123', scopes: ['projects:write'] },
          () => client.callTool({ name: tool, arguments: { id: 'proj-1' } }),
        );
        expect(denied.isError).toBe(true);
      }
      expect(mockProjectsService.remove).not.toHaveBeenCalled();
    });

    it('completes a project as a plain member and audit-logs it', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_complete',
            arguments: { id: 'proj-1' },
          }),
      );

      expect(mockProjectsService.complete).toHaveBeenCalledWith('proj-1');
      expect(payloadOf(result).completed).toBe(true);
      expect(mockAudit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ tool: 'ordo_project_complete' }),
        }),
      );
    });

    it('lists the trash and restores from it', async () => {
      const trash = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_project_deleted',
            arguments: { workspaceId: 'ws-1' },
          }),
      );

      expect(mockProjectsService.getDeleted).toHaveBeenCalledWith('ws-1');
      expect(payloadOf(trash).projects[0]).toEqual(
        expect.objectContaining({ id: 'proj-dead', name: 'Enterrado' }),
      );
    });

    it('lists workspace workflows for project grouping', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_workflow_list',
            arguments: { workspaceId: 'ws-1' },
          }),
      );

      expect(mockWorkflowsService.findAll).toHaveBeenCalledWith('ws-1');
      expect(payloadOf(result).workflows[0]).toEqual(
        expect.objectContaining({ id: 'wf-1', name: 'General' }),
      );
    });

    it('fails with NotFound before any membership probe for missing projects', async () => {
      mockPrisma.project.findUnique.mockResolvedValueOnce(null);

      const result = await runWithMcpContext(
        { userId: 'intruder', scopes: ['projects:write'] },
        () =>
          client.callTool({
            name: 'ordo_project_archive',
            arguments: { id: 'ghost' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('not found');
      expect(mockPrisma.workspaceMember.findUnique).not.toHaveBeenCalled();
    });

    it('denies project mutations without projects:write', async () => {
      const result = await runWithMcpContext(
        { userId: 'user-123', scopes: ['read'] },
        () =>
          client.callTool({
            name: 'ordo_project_complete',
            arguments: { id: 'proj-1' },
          }),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('projects:write');
      expect(mockProjectsService.complete).not.toHaveBeenCalled();
    });
  });
});
