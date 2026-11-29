import { Reflector } from '@nestjs/core';
import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { TemplateGuard } from './template.guard';
import { PrismaService } from '../../database/prisma.service';

describe('TemplateGuard', () => {
  let guard: TemplateGuard;
  let reflector: jest.Mocked<Reflector>;
  let prisma: {
    taskTemplate: { findUnique: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
  };

  const createContext = (request: {
    params?: Record<string, string>;
    body?: Record<string, unknown>;
    query?: Record<string, string>;
  }): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'user-1' },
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
      taskTemplate: { findUnique: jest.fn() },
      workspaceMember: { findUnique: jest.fn() },
    };
    guard = new TemplateGuard(reflector, prisma as unknown as PrismaService);
  });

  it('resolves the workspace from query on list and authorizes members', async () => {
    prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'VIEWER' });

    await expect(
      guard.canActivate(createContext({ query: { workspaceId: 'ws-1' } })),
    ).resolves.toBe(true);
  });

  it('resolves the workspace from the template on :id routes', async () => {
    prisma.taskTemplate.findUnique.mockResolvedValue({ workspaceId: 'ws-1' });
    prisma.workspaceMember.findUnique.mockResolvedValue({ role: 'ADMIN' });

    await expect(
      guard.canActivate(createContext({ params: { id: 'tmpl-1' } })),
    ).resolves.toBe(true);
    expect(prisma.taskTemplate.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tmpl-1' } }),
    );
  });

  it('throws NotFound for a missing template before any membership probe', async () => {
    prisma.taskTemplate.findUnique.mockResolvedValue(null);

    await expect(
      guard.canActivate(createContext({ params: { id: 'ghost' } })),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.workspaceMember.findUnique).not.toHaveBeenCalled();
  });

  it('default-denies when no workspace can be resolved', async () => {
    await expect(guard.canActivate(createContext({}))).resolves.toBe(false);
  });
});
