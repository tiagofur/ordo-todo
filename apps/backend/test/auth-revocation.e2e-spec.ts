import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { neverThrottleStorage } from './helpers';

/**
 * Regresión de revocación de sesiones (ODD 026 P0):
 * - logout revoca TAMBIÉN el refresh token (tanto vía cookie como vía body) y
 *   marca la sesión como revocada.
 * - change-password revoca todos los access y refresh previos (epoch por usuario).
 * - change-password con cookie exige x-csrf-token (protegido contra CSRF).
 * - refresh es single-use (rotación) y el token consumido se rechaza.
 * - GET /sessions lista sesiones reales y DELETE /sessions/:id las mata.
 *
 * La app se monta CON prefijo global api/v1 como en producción.
 */
describe('Auth revocation (e2e)', () => {
  let app: INestApplication;
  const prefix = '/api/v1';

  // Generated at runtime (not a literal credential) so secret scanners do not
  // flag disposable test fixtures.
  const makeCredential = (tag: string) =>
    `Rv-${tag}-${Date.now().toString(36)}-aA1!`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Múltiples registros desde la misma IP: sin el stub, el throttle 3/hora
      // devuelve 429 a partir del cuarto.
      .overrideProvider(ThrottlerStorage)
      .useValue(neverThrottleStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  }, 30000);

  afterAll(async () => {
    await app?.close();
  }, 15000);

  const register = async () => {
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const initialCred = makeCredential(stamp);
    const res = await request(app.getHttpServer())
      .post(`${prefix}/auth/register`)
      .send({
        email: `rev-${stamp}@example.com`,
        password: initialCred,
        name: 'Rev User',
        username: `revuser${stamp}`,
      })
      .expect(201);
    return {
      ...(res.body as {
        accessToken: string;
        refreshToken: string;
        user: { id: string };
      }),
      initialCred,
    };
  };

  const refresh = (token: string) =>
    request(app.getHttpServer())
      .post(`${prefix}/auth/refresh`)
      .send({ refreshToken: token });

  it('refresh rotation is single-use: consumed token rejected, new one works', async () => {
    const { refreshToken } = await register();

    const rotated = await refresh(refreshToken).expect(200);
    expect(rotated.body.refreshToken).toBeTruthy();
    expect(rotated.body.refreshToken).not.toEqual(refreshToken);

    await refresh(refreshToken).expect(401);
    await refresh(rotated.body.refreshToken).expect(200);
  });

  it('logout revokes the refresh token via cookie', async () => {
    const { accessToken, refreshToken } = await register();

    await request(app.getHttpServer())
      .post(`${prefix}/auth/logout`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', [`refresh_token=${refreshToken}`])
      .expect(200);

    await refresh(refreshToken).expect(401);
  });

  it('logout revokes the refresh token via request body for non-cookie clients', async () => {
    const { accessToken, refreshToken } = await register();

    await request(app.getHttpServer())
      .post(`${prefix}/auth/logout`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken })
      .expect(200);

    await refresh(refreshToken).expect(401);
  });

  it('change-password via cookie requires a valid x-csrf-token', async () => {
    const { accessToken, initialCred } = await register();
    const rotatedCred = makeCredential('csrf');

    await request(app.getHttpServer())
      .post(`${prefix}/auth/change-password`)
      .set('Cookie', [`access_token=${accessToken}`])
      .send({
        currentPassword: initialCred,
        newPassword: rotatedCred,
      })
      .expect(403);

    const csrfRes = await request(app.getHttpServer())
      .get(`${prefix}/auth/csrf-token`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`${prefix}/auth/change-password`)
      .set('Cookie', [`access_token=${accessToken}`])
      .set('x-csrf-token', csrfRes.body.csrfToken)
      .send({
        currentPassword: initialCred,
        newPassword: rotatedCred,
      })
      .expect(200);
  });

  it('change-password revokes all previously issued access and refresh tokens', async () => {
    const { accessToken, refreshToken, initialCred } = await register();
    const rotatedCred = makeCredential('epoch');

    await request(app.getHttpServer())
      .post(`${prefix}/auth/change-password`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        currentPassword: initialCred,
        newPassword: rotatedCred,
      })
      .expect(200);

    await refresh(refreshToken).expect(401);
    await request(app.getHttpServer())
      .get(`${prefix}/sessions`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401);
  });

  it('sessions are listed and revoking one kills its refresh token', async () => {
    const { accessToken, refreshToken } = await register();

    const list = await request(app.getHttpServer())
      .get(`${prefix}/sessions`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', [`refresh_token=${refreshToken}`])
      .expect(200);

    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body.length).toBeGreaterThan(0);

    const current = list.body.find((s: { isCurrent: boolean }) => s.isCurrent);
    expect(current).toBeTruthy();

    await request(app.getHttpServer())
      .delete(`${prefix}/sessions/${current.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    await refresh(refreshToken).expect(401);
  });
});
