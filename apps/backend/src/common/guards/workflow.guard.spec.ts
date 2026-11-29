import { Reflector } from '@nestjs/core';
import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { WorkflowGuard } from './workflow.guard';
import { PrismaService } from '../../database/prisma.service';

describe('WorkflowGuard', () => {
  let guard: WorkflowGuard;
  let reflector: jest.Mocked<Reflector>;
  let prisma: {
    workflow: { findUnique: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
  };

  const createContext = (request: {
    params?: Record<string, string>;
    body?: Record<string, unknown>;
    query?: Record<string, string>;
    user?: { id: string } | null;
  }): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          user: request.user === undefined ? { id: 'user-1' } : request.user,
          params: request.params ?? {},
          body: request.body ?? {},
          query: request.query ?? {},
        }),
        getResponse: () => ({}),
      }),
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as jest.Mocked<Reflector>;
    prisma = {
      workflow: { findUnique: jest.fn() },
      workspaceMember: { findUnique: jest.fn() },
    };
    guard = new WorkflowGuard(reflector, prisma as unknown as PrismaService);
  });

  it('resolves the workspace from body on create and authorizes members', async () => {
    prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'MEMBER' });

    await expect(
      guard.canActivate(
        createContext({
          body: { workspaceId: 'ws-1', name: 'General' },
        }),
      ),
    ).resolves.toBe(true);
    expect(prisma.workspaceMember.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId_userId: { workspaceId: 'ws-1', userId: 'user-1' },
        },
      }),
    );
  });

  it('denies a create without any workspace context (default deny)', async () => {
    await expect(guard.canActivate(createContext({}))).resolves.toBe(false);
  });

  it('resolves the workspace from the workflow on :id routes', async () => {
    prisma.workflow.findUnique.mockResolvedValue({ workspaceId: 'ws-1' });
    prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'ADMIN' });

    await expect(
      guard.canActivate(createContext({ params: { id: 'wf-1' } })),
    ).resolves.toBe(true);
    expect(prisma.workflow.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'wf-1' } }),
    );
  });

  it('throws NotFound for a missing workflow id before any membership probe', async () => {
    prisma.workflow.findUnique.mockResolvedValue(null);

    await expect(
      guard.canActivate(createContext({ params: { id: 'ghost' } })),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.workspaceMember.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a non-member of the resolved workspace', async () => {
    prisma.workflow.findUnique.mockResolvedValue({ workspaceId: 'ws-1' });
    prisma.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      guard.canActivate(createContext({ params: { id: 'wf-1' } })),
    ).rejects.toThrow(
      'You are not a member of the workspace for this resource',
    );
  });
});
