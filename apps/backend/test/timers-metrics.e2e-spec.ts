import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { neverThrottleStorage } from './helpers';

/**
 * Regresión de integridad de analytics (ODD 026 B7/B8):
 * - stop SIN completar registra el tiempo trabajado (antes se descartaba)
 *   pero no cuenta pomodoro.
 * - dos sesiones el mismo día ACUMULAN (incrementos atómicos; antes el
 *   upsert con valores absolutos pisaba el write anterior).
 *
 * La duración se backdatea vía Prisma para no esperar minutos reales.
 */
describe('Timers metrics (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue(neverThrottleStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
  }, 15000);

  it('records work time on stop without completion and accumulates across sessions', async () => {
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const runtimeCred = `Tm-${stamp}-aA1!`;
    const register = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: `timer-${stamp}@example.com`,
        password: runtimeCred,
        name: 'Timer User',
        username: `timeruser${stamp}`,
      })
      .expect(201);

    const { accessToken, user } = register.body;
    const auth = { Authorization: `Bearer ${accessToken}` };

    const backdateActiveSession = (minutes: number) =>
      prisma.timeSession.updateMany({
        where: { userId: user.id, endedAt: null },
        data: { startedAt: new Date(Date.now() - minutes * 60 * 1000) },
      });

    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const readMetrics = () =>
      prisma.dailyMetrics.findUnique({
        where: { userId_date: { userId: user.id, date: dayStart } },
      });

    // Sesión 1: 10 min, stop SIN completar → tiempo sí, pomodoro no.
    await request(app.getHttpServer())
      .post('/timers/start')
      .set(auth)
      .send({ type: 'WORK' })
      .expect((res) => {
        if (res.status >= 400) throw new Error(`start failed: ${res.status}`);
      });
    await backdateActiveSession(10);
    await request(app.getHttpServer())
      .post('/timers/stop')
      .set(auth)
      .send({ wasCompleted: false })
      .expect((res) => {
        if (res.status >= 400) throw new Error(`stop failed: ${res.status}`);
      });

    const afterFirst = await readMetrics();
    expect(afterFirst).toBeTruthy();
    expect(afterFirst!.minutesWorked).toBe(10);
    expect(afterFirst!.pomodorosCompleted).toBe(0);

    // Sesión 2: 5 min, stop COMPLETADO → acumula (15 min, 1 pomodoro).
    await request(app.getHttpServer())
      .post('/timers/start')
      .set(auth)
      .send({ type: 'WORK' })
      .expect((res) => {
        if (res.status >= 400) throw new Error(`start2 failed: ${res.status}`);
      });
    await backdateActiveSession(5);
    await request(app.getHttpServer())
      .post('/timers/stop')
      .set(auth)
      .send({ wasCompleted: true })
      .expect((res) => {
        if (res.status >= 400) throw new Error(`stop2 failed: ${res.status}`);
      });

    const afterSecond = await readMetrics();
    expect(afterSecond!.minutesWorked).toBe(15);
    expect(afterSecond!.pomodorosCompleted).toBe(1);
  });
});
