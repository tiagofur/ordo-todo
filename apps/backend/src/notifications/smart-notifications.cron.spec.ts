import { Test, TestingModule } from '@nestjs/testing';
import { SmartNotificationsService } from './smart-notifications.service';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../database/prisma.service';

describe('SmartNotificationsService crons (ODD 027 T7)', () => {
  let service: SmartNotificationsService;
  let prisma: {
    user: { findMany: jest.Mock };
    task: { count: jest.Mock; findMany: jest.Mock };
    timeSession: { findMany: jest.Mock };
    notification: { findFirst: jest.Mock; create: jest.Mock };
  };
  let notificationsService: { create: jest.Mock };

  beforeEach(async () => {
    prisma = {
      user: {
        findMany: jest.fn((args?: { cursor?: { id: string } }) =>
          Promise.resolve(args?.cursor ? [] : [{ id: 'user-1' }]),
        ),
      },
      task: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      timeSession: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      notification: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    notificationsService = { create: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SmartNotificationsService,
        { provide: NotificationsService, useValue: notificationsService },
        { provide: PrismaService, useValue: prisma },
        { provide: 'TimerRepository', useValue: {} },
      ],
    }).compile();

    service = module.get<SmartNotificationsService>(SmartNotificationsService);
  });

  it('sendDailyPlanningReminder scans users in batches and notifies once', async () => {
    await service.sendDailyPlanningReminder();

    // Single short page: exactly one paginated query (see cron-batch.spec
    // for the multi-page walk).
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: expect.any(Number),
        orderBy: { id: 'asc' },
      }),
    );
    expect(notificationsService.create).toHaveBeenCalledTimes(1);
    expect(notificationsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
    );
  });

  it('sendDailyPlanningReminder skips users who already created tasks', async () => {
    prisma.task.count.mockResolvedValue(3);

    await service.sendDailyPlanningReminder();

    expect(notificationsService.create).not.toHaveBeenCalled();
  });

  it('checkUpcomingTasks excludes soft-deleted tasks and deleted projects', async () => {
    await service.checkUpcomingTasks();

    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          OR: [{ projectId: null }, { project: { isDeleted: false } }],
        }),
      }),
    );
  });

  it('checkLongWorkSessions queries real active sessions >2h and skips paused ones', async () => {
    prisma.timeSession.findMany.mockResolvedValue([
      {
        id: 'sess-active',
        userId: 'user-active',
        pauseData: { pauses: [], currentPauseStart: null },
      },
      {
        id: 'sess-paused',
        userId: 'user-paused',
        // Forma real del repositorio: wrapper con currentPauseStart abierto.
        pauseData: {
          pauses: [
            {
              startedAt: new Date().toISOString(),
              endedAt: null,
              duration: 0,
            },
          ],
          currentPauseStart: new Date().toISOString(),
        },
      },
      {
        id: 'sess-paused-legacy',
        userId: 'user-paused-legacy',
        pauseData: { pauses: [], currentPauseStart: new Date().toISOString() },
      },
    ]);

    await service.checkLongWorkSessions();

    expect(prisma.timeSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: 'WORK',
          endedAt: null,
          startedAt: { lte: expect.any(Date) },
        }),
        select: { id: true, userId: true, pauseData: true },
        take: 500,
      }),
    );
    expect(notificationsService.create).toHaveBeenCalledTimes(1);
    expect(notificationsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-active',
        title: 'Tiempo de descanso',
      }),
    );
  });
});
