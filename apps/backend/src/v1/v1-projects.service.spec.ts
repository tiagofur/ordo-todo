import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { V1ProjectsService } from './v1-projects.service';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../database/prisma.service';

describe('V1ProjectsService', () => {
  let service: V1ProjectsService;

  const mockProjectsService = {
    findAllByUser: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  const mockPrismaService = {
    project: {
      findUnique: jest.fn(),
    },
    workspaceMember: {
      findUnique: jest.fn().mockResolvedValue({ id: 'm-1' }),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        V1ProjectsService,
        { provide: ProjectsService, useValue: mockProjectsService },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<V1ProjectsService>(V1ProjectsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should list via findAllByUser scoped to the token owner', async () => {
    mockProjectsService.findAllByUser.mockResolvedValue([{ id: 'proj-1' }]);

    const result = await service.list('user-123');

    expect(mockProjectsService.findAllByUser).toHaveBeenCalledWith('user-123');
    expect(result).toEqual([{ id: 'proj-1' }]);
  });

  it('should get when the caller owns the project', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      ownerId: 'user-123',
      workspaceId: 'ws-1',
    });
    mockProjectsService.findOne.mockResolvedValue({ id: 'proj-1' });

    await expect(service.get('user-123', 'proj-1')).resolves.toEqual({
      id: 'proj-1',
    });
  });

  it('should get when the caller is a workspace member', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      ownerId: 'someone-else',
      workspaceId: 'ws-1',
    });
    mockProjectsService.findOne.mockResolvedValue({ id: 'proj-1' });

    await expect(service.get('user-123', 'proj-1')).resolves.toEqual({
      id: 'proj-1',
    });
    expect(mockPrismaService.workspaceMember.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_userId: { workspaceId: 'ws-1', userId: 'user-123' },
      },
      select: { id: true },
    });
  });

  it('should refuse a stranger outside the workspace on get', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      ownerId: 'someone-else',
      workspaceId: 'ws-1',
    });
    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce(null);

    await expect(service.get('intruder', 'proj-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(mockProjectsService.findOne).not.toHaveBeenCalled();
  });

  it('should throw NotFound when the project does not exist', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue(null);

    await expect(service.get('user-123', 'missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should refuse creating projects in workspaces the caller is not in', async () => {
    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.create('intruder', {
        name: 'Sneaky',
        workspaceId: 'ws-foreign',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(mockProjectsService.create).not.toHaveBeenCalled();
  });

  it('should create for workspace members with the caller scoped', async () => {
    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'MEMBER',
    });
    mockProjectsService.create.mockResolvedValue({ id: 'proj-9' });

    await expect(
      service.create('user-123', {
        name: 'New project',
        workspaceId: 'ws-1',
      }),
    ).resolves.toEqual({ id: 'proj-9' });
    // The creator becomes the project owner.
    expect(mockProjectsService.create).toHaveBeenCalledWith(
      {
        name: 'New project',
        workspaceId: 'ws-1',
      },
      'user-123',
    );
  });

  it('should refuse creating projects to workspace VIEWERs', async () => {
    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'VIEWER',
    });

    await expect(
      service.create('viewer', {
        name: 'Nope',
        workspaceId: 'ws-1',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(mockProjectsService.create).not.toHaveBeenCalled();
  });

  it('should let workspace MEMBERs update and refuse VIEWERs (ProjectGuard parity)', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      workspaceId: 'ws-1',
    });
    mockProjectsService.update.mockResolvedValue({ id: 'proj-1' });

    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'MEMBER',
    });
    await expect(
      service.update('user-123', 'proj-1', { name: 'x' }),
    ).resolves.toEqual({ id: 'proj-1' });

    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'OWNER',
    });
    await expect(
      service.update('owner', 'proj-1', { name: 'y' }),
    ).resolves.toEqual({ id: 'proj-1' });

    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'VIEWER',
    });
    await expect(
      service.update('viewer', 'proj-1', { name: 'x' }),
    ).rejects.toThrow(ForbiddenException);
    expect(mockProjectsService.update).toHaveBeenCalledTimes(2);
  });

  it('should restrict remove to workspace OWNER/ADMIN (ProjectGuard parity)', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      workspaceId: 'ws-1',
    });
    mockProjectsService.remove.mockResolvedValue({ success: true });

    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'MEMBER',
    });
    await expect(service.remove('user-123', 'proj-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(mockProjectsService.remove).not.toHaveBeenCalled();

    mockPrismaService.workspaceMember.findUnique.mockResolvedValueOnce({
      id: 'm-1',
      role: 'ADMIN',
    });
    await expect(service.remove('admin', 'proj-1')).resolves.toEqual({
      success: true,
    });
    expect(mockProjectsService.remove).toHaveBeenCalledWith('proj-1');
  });

  it('should throw NotFound on update when the project does not exist', async () => {
    mockPrismaService.project.findUnique.mockResolvedValue(null);

    await expect(
      service.update('user-123', 'missing', { name: 'x' }),
    ).rejects.toThrow(NotFoundException);
    expect(mockProjectsService.update).not.toHaveBeenCalled();
  });
});
