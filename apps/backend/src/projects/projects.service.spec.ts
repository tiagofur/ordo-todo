import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { ProjectsService } from './projects.service';
import { PrismaService } from '../database/prisma.service';

describe('ProjectsService', () => {
  let service: ProjectsService;

  const mockProjectRepository = {
    create: jest.fn(),
    findByWorkspaceId: jest.fn(),
    findAllByUserId: jest.fn(),
    findById: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };

  const mockPrismaService = {
    workflow: {
      findFirst: jest.fn().mockResolvedValue({ id: 'workflow-123' }),
      create: jest.fn().mockResolvedValue({ id: 'workflow-123' }),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        {
          provide: PlanLimitsService,
          useValue: {
            assertWithinWorkspaceLimit: jest.fn().mockResolvedValue(undefined),
            assertWithinProjectLimit: jest.fn().mockResolvedValue(undefined),
            assertWithinTaskStorageLimit: jest
              .fn()
              .mockResolvedValue(undefined),
          },
        },
        {
          provide: 'ProjectRepository',
          useValue: mockProjectRepository,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('findAll', () => {
    it('should return all projects for a workspace', async () => {
      const workspaceId = 'workspace-123';
      const mockProjects = [
        {
          props: {
            id: 'project-1',
            name: 'Project 1',
            workspaceId,
          },
        },
        {
          props: {
            id: 'project-2',
            name: 'Project 2',
            workspaceId,
          },
        },
      ];

      mockProjectRepository.findByWorkspaceId.mockResolvedValue(mockProjects);

      const result = await service.findAll(workspaceId);

      expect(mockProjectRepository.findByWorkspaceId).toHaveBeenCalledWith(
        workspaceId,
        undefined,
      );
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('project-1');
      expect(result[1].id).toBe('project-2');
    });

    it('passes pagination through to the repository', async () => {
      const workspaceId = 'workspace-123';
      mockProjectRepository.findByWorkspaceId.mockResolvedValue([]);

      await service.findAll(workspaceId, { take: 10, skip: 20 });

      expect(mockProjectRepository.findByWorkspaceId).toHaveBeenCalledWith(
        workspaceId,
        { take: 10, skip: 20 },
      );
    });

    it('should return empty array when no projects found', async () => {
      const workspaceId = 'workspace-123';

      mockProjectRepository.findByWorkspaceId.mockResolvedValue([]);

      const result = await service.findAll(workspaceId);

      expect(result).toEqual([]);
    });
  });

  describe('findAllByUser', () => {
    it('should return all projects for a user', async () => {
      const userId = 'user-123';
      const mockProjects = [
        {
          props: {
            id: 'project-1',
            name: 'Project 1',
          },
        },
      ];

      mockProjectRepository.findAllByUserId.mockResolvedValue(mockProjects);

      const result = await service.findAllByUser(userId);

      expect(mockProjectRepository.findAllByUserId).toHaveBeenCalledWith(
        userId,
        undefined,
      );
      expect(result).toHaveLength(1);
    });

    it('passes pagination through to the repository', async () => {
      const userId = 'user-123';
      mockProjectRepository.findAllByUserId.mockResolvedValue([]);

      await service.findAllByUser(userId, { take: 5, skip: 5 });

      expect(mockProjectRepository.findAllByUserId).toHaveBeenCalledWith(
        userId,
        { take: 5, skip: 5 },
      );
    });
  });

  describe('findOne', () => {
    it('should return a project by id', async () => {
      const projectId = 'project-123';
      const mockProject = {
        props: {
          id: projectId,
          name: 'Test Project',
          description: 'Test description',
        },
      };

      mockProjectRepository.findById.mockResolvedValue(mockProject);

      const result = await service.findOne(projectId);

      expect(mockProjectRepository.findById).toHaveBeenCalledWith(projectId);
      expect(result).toEqual(mockProject.props);
    });

    it('should return undefined when project not found', async () => {
      const projectId = 'non-existent';

      mockProjectRepository.findById.mockResolvedValue(null);

      const result = await service.findOne(projectId);

      expect(result).toBeUndefined();
    });
  });

  describe('create', () => {
    it('rejects a workflowId that belongs to another workspace', async () => {
      mockPrismaService.workflow.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.create({
          name: 'X',
          workspaceId: 'ws-1',
          workflowId: 'wf-foreign',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockProjectRepository.create).not.toHaveBeenCalled();
    });

    it('creates the project owned by the caller with the default workflow', async () => {
      mockProjectRepository.create.mockResolvedValue({
        id: 'proj-9',
        props: { name: 'X' },
      });

      const result = await service.create(
        { name: 'X', workspaceId: 'ws-1' },
        'user-123',
      );

      expect(mockProjectRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({
            ownerId: 'user-123',
            workflowId: 'workflow-123',
          }),
        }),
      );
      expect(result).toEqual({ name: 'X' });
    });
  });
});
