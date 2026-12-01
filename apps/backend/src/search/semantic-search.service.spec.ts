import { Test, TestingModule } from '@nestjs/testing';
import { SemanticSearchService } from './semantic-search.service';
import { PrismaService } from '../database/prisma.service';
import { GeminiAIService } from '../ai/gemini-ai.service';

describe('SemanticSearchService', () => {
  let service: SemanticSearchService;
  let prisma: {
    task: { findMany: jest.Mock; count: jest.Mock };
    project: { findMany: jest.Mock };
    habit: { findMany: jest.Mock };
  };
  let geminiAI: { generate: jest.Mock };

  beforeEach(async () => {
    prisma = {
      task: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      project: { findMany: jest.fn().mockResolvedValue([]) },
      habit: { findMany: jest.fn().mockResolvedValue([]) },
    };
    geminiAI = {
      generate: jest.fn().mockRejectedValue(new Error('offline')),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SemanticSearchService,
        { provide: PrismaService, useValue: prisma },
        { provide: GeminiAIService, useValue: geminiAI },
      ],
    }).compile();

    service = module.get<SemanticSearchService>(SemanticSearchService);
  });

  it('excludes soft-deleted tasks and includes assigned/shared workspace tasks', async () => {
    await service.search('user-1', 'c++ deploy', { types: ['task'] });

    expect(prisma.task.findMany).toHaveBeenCalledTimes(1);
    const where = prisma.task.findMany.mock.calls[0][0].where;
    expect(where.isDeleted).toBe(false);
    expect(where.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([
            { ownerId: 'user-1' },
            { assigneeId: 'user-1' },
          ]),
        }),
      ]),
    );
  });

  it('does not crash when highlighting regex metacharacters like c++ or [tag]', async () => {
    prisma.task.findMany.mockResolvedValue([
      {
        id: 't1',
        title: 'Learn c++ [core]',
        description: 'Review c++ pointers',
        status: 'TODO',
        priority: 'MEDIUM',
        dueDate: null,
        project: { name: 'Dev' },
        createdAt: new Date(),
      },
    ]);

    const res = await service.search('user-1', 'c++ [core]', {
      types: ['task'],
    });
    expect(res.results).toHaveLength(1);
    expect(res.results[0].highlights[0]).toContain('**c++**');
  });

  it('excludes soft-deleted projects when searching projects', async () => {
    await service.search('user-1', 'roadmap', { types: ['project'] });

    const where = prisma.project.findMany.mock.calls[0][0].where;
    expect(where.isDeleted).toBe(false);
  });

  it('excludes soft-deleted tasks in getSuggestions and ask', async () => {
    await service.getSuggestions('user-1', 'deploy');
    expect(prisma.task.findMany.mock.calls[0][0].where.isDeleted).toBe(false);

    await service.ask('user-1', 'cuántas tareas tengo?');
    expect(prisma.task.count).toHaveBeenCalledTimes(4);
    for (const call of prisma.task.count.mock.calls) {
      expect(call[0].where.isDeleted).toBe(false);
    }
  });
});
