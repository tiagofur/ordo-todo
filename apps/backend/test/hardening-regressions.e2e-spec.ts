import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import request from 'supertest';
import { generateTestPassword } from './helpers/test-credentials';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import { DefaultBodyPipe } from '../src/common/pipes/default-body.pipe';

/**
 * Regresiones encontradas con un fuzzer sobre todo el OpenAPI (dic 2026):
 * entradas inválidas que respondían 500 (con el mensaje interno de Prisma y
 * rutas del servidor) y una escritura cruzada entre usuarios en el perfil de
 * IA. La app se configura igual que main.ts (pipes + filtro global).
 */
describe('Hardening regressions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];
  let tokenA: string;
  let tokenB: string;
  let userB: string;
  let workspaceId: string;

  const http = () => request(app.getHttpServer());

  async function register(tag: string) {
    const s = `${tag}${Date.now()}${Math.floor(Math.random() * 1e4)}`;
    const res = await http()
      .post('/auth/register')
      .send({
        email: `${s}@example.com`,
        username: s,
        password: generateTestPassword(),
        name: 'Hardening User',
      })
      .expect(201);
    userIds.push(res.body.user.id);
    return { token: res.body.accessToken as string, id: res.body.user.id };
  }

  /** Ningún 5xx, y nunca filtrar detalles de Prisma ni rutas del servidor. */
  function expectClientError(res: request.Response, status = 400) {
    expect(res.status).toBe(status);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/prisma|invocation|\/home\/|dist\/src/i);
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new GlobalExceptionFilter(app.get(HttpAdapterHost)));
    app.useGlobalPipes(
      new DefaultBodyPipe(),
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const a = await register('hra');
    const b = await register('hrb');
    tokenA = a.token;
    tokenB = b.token;
    userB = b.id;

    const ws = await http()
      .post('/workspaces')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Hardening WS' })
      .expect(201);
    workspaceId = ws.body.id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('PATCH /ai/profile ignora un userId ajeno en el body (no escribe el perfil de otro)', async () => {
    const res = await http()
      .patch('/ai/profile')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userId: userB, completionRate: 0.01 });
    // forbidNonWhitelisted: el campo no permitido se rechaza.
    expectClientError(res);

    const victim = await prisma.aIProfile.findUnique({
      where: { userId: userB },
    });
    expect(victim?.completionRate ?? null).not.toBe(0.01);
  });

  it('PATCH /ai/profile con campos válidos actualiza solo el perfil propio', async () => {
    const res = await http()
      .patch('/ai/profile')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ completionRate: 0.5 })
      .expect(200);
    expect(res.body.userId).toBe(userB);
    expect(res.body.completionRate).toBe(0.5);
  });

  it('POST /tasks sin body responde 400 (antes 500 en el guard)', async () => {
    const res = await http()
      .post('/tasks')
      .set('Authorization', `Bearer ${tokenA}`);
    expectClientError(res);
  });

  it.each(['/focus/preferences', '/focus/track-usage'])(
    '%s valida el body (antes sin DTO → 500)',
    async (path) => {
      const method = path.endsWith('preferences') ? 'patch' : 'post';
      const res = await http()
        [method](path)
        .set('Authorization', `Bearer ${tokenA}`)
        .send(
          path.endsWith('preferences')
            ? { defaultVolume: 'loud' }
            : { trackId: 5 },
        );
      expectClientError(res);
    },
  );

  it.each(['/projects', '/tags', '/workflows', '/templates'])(
    'POST %s con workspaceId no-string responde 400 (antes 500 en el guard)',
    async (path) => {
      const res = await http()
        .post(path)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'x', workspaceId: 5 });
      expectClientError(res);
    },
  );

  it.each([
    '/analytics/daily?date=notadate',
    '/analytics/range',
    '/analytics/range?startDate=x&endDate=y',
    '/tasks/scheduled?date=notadate',
    '/ai/wellbeing?startDate=nope',
    '/ai/reports?limit=abc',
    '/chat/conversations?limit=abc',
  ])('GET %s con query inválida responde 400', async (path) => {
    const res = await http().get(path).set('Authorization', `Bearer ${tokenA}`);
    expectClientError(res);
  });

  it('un provider de integración desconocido responde 400', async () => {
    const res = await http()
      .post('/users/me/integrations/NOT_A_PROVIDER/connect')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expectClientError(res);
  });

  describe('IDOR: el usuario B no ve recursos del workspace de A', () => {
    let taskId: string;
    let commentId: string;

    beforeAll(async () => {
      const wf = await http()
        .get(`/workflows?workspaceId=${workspaceId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      const workflows = Array.isArray(wf.body) ? wf.body : wf.body.data;
      const project = await http()
        .post('/projects')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'P', workspaceId, workflowId: workflows?.[0]?.id })
        .expect(201);
      const task = await http()
        .post('/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Secreta', projectId: project.body.id })
        .expect(201);
      taskId = task.body.id;
      const comment = await http()
        .post('/comments')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ content: 'confidencial', taskId })
        .expect(201);
      commentId = comment.body.id;
    });

    it('GET /comments/:id', async () => {
      await http()
        .get(`/comments/${commentId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);
      await http()
        .get(`/comments/${commentId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
    });

    it('GET /timers/task/:taskId', async () => {
      await http()
        .get(`/timers/task/${taskId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);
      await http()
        .get(`/timers/task/${taskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
    });

    it('GET /analytics/team/:workspaceId', async () => {
      await http()
        .get(`/analytics/team/${workspaceId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);
      await http()
        .get(`/analytics/team/${workspaceId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
    });
  });

  it('GET/DELETE /ai/reports/:id de otro usuario responde 404 y no borra', async () => {
    const report = await prisma.productivityReport.create({
      data: {
        userId: userB,
        scope: 'WEEKLY_SCHEDULED',
        summary: 'privado',
        strengths: [],
        weaknesses: [],
        recommendations: [],
        patterns: [],
        productivityScore: 50,
        metricsSnapshot: {},
      },
    });
    await http()
      .get(`/ai/reports/${report.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);
    await http()
      .delete(`/ai/reports/${report.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);
    expect(
      await prisma.productivityReport.findUnique({ where: { id: report.id } }),
    ).not.toBeNull();
    await http()
      .get(`/ai/reports/${report.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
  });

  it('GET /focus/tracks/recommended no queda tapado por /focus/tracks/:id', async () => {
    const res = await http()
      .get('/focus/tracks/recommended')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(res.body).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toBe('{}');
    await http()
      .get('/focus/tracks/does-not-exist')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);
  });

  it('errores de dominio de core se mapean a 4xx (antes 500)', async () => {
    expectClientError(
      await http()
        .post('/timers/pause')
        .set('Authorization', `Bearer ${tokenA}`),
    );
    expectClientError(
      await http()
        .patch('/notifications/00000000-0000-0000-0000-000000000000/read')
        .set('Authorization', `Bearer ${tokenA}`),
      404,
    );
  });
});
