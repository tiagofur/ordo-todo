import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SessionsService, StoredSession } from './sessions.service';
import { TokenBlacklistService } from './token-blacklist.service';
import { RedisService } from '../cache/redis.service';

describe('SessionsService', () => {
  let service: SessionsService;
  let redisStore: Map<string, unknown>;
  let redisSets: Map<string, Set<string>>;
  let redisEnabled: boolean;
  let redisOnline: boolean;
  let mockRedis: jest.Mocked<
    Pick<
      RedisService,
      'isEnabled' | 'get' | 'set' | 'exists' | 'sAdd' | 'sMembers' | 'sRem'
    >
  >;

  beforeEach(() => {
    redisStore = new Map();
    redisSets = new Map();
    redisEnabled = true;
    redisOnline = true;

    mockRedis = {
      isEnabled: jest.fn(() => redisEnabled),
      get: jest.fn(async <T>(key: string) => {
        if (!redisOnline) return undefined;
        const val = redisStore.get(key);
        if (val === undefined) return undefined;
        // Simulate JSON serialization round-trip (Dates become ISO strings)
        return JSON.parse(JSON.stringify(val)) as T;
      }),
      set: jest.fn(async (key: string, value: unknown) => {
        if (!redisOnline) return;
        redisStore.set(key, JSON.parse(JSON.stringify(value)));
      }),
      exists: jest.fn(async (key: string) => {
        if (!redisOnline) return false;
        return (
          redisStore.has(key) ||
          (redisSets.has(key) && (redisSets.get(key)?.size ?? 0) > 0)
        );
      }),
      sAdd: jest.fn(async (key: string, member: string) => {
        if (!redisOnline) return;
        if (!redisSets.has(key)) redisSets.set(key, new Set());
        redisSets.get(key)!.add(member);
      }),
      sMembers: jest.fn(async (key: string) => {
        if (!redisOnline) return [];
        return [...(redisSets.get(key) ?? [])];
      }),
      sRem: jest.fn(async (key: string, member: string) => {
        if (!redisOnline) return;
        redisSets.get(key)?.delete(member);
      }),
    };

    const configService = {
      get: jest.fn((key: string) =>
        key === 'JWT_REFRESH_EXPIRATION' ? '7d' : undefined,
      ),
    } as unknown as ConfigService;

    service = new SessionsService(
      configService,
      {} as JwtService,
      {} as TokenBlacklistService,
      mockRedis as unknown as RedisService,
    );
  });

  const makeDevice = (deviceName = 'Chrome on macOS') => ({
    deviceName,
    deviceType: 'web' as const,
    os: 'macOS',
    browser: 'Chrome',
  });

  it('writes through to Redis session, token index, and user set with dynamic TTL', async () => {
    const id = await service.createSession({
      userId: 'user-1',
      refreshToken: 'rt-1',
      deviceInfo: makeDevice(),
      ip: '192.168.1.42',
    });

    expect(id).toBeTruthy();
    expect(mockRedis.set).toHaveBeenCalledWith(
      `session:${id}`,
      expect.objectContaining({ id, userId: 'user-1', isRevoked: false }),
      expect.any(Number),
    );
    expect(mockRedis.sAdd).toHaveBeenCalledWith(
      'user_sessions:user-1',
      id,
      expect.any(Number),
    );
    expect(await service.isValidSession('rt-1')).toBe(true);
    expect(await service.getSessionCount('user-1')).toBe(1);
    expect(await service.hasAnySession('user-1')).toBe(true);
  });

  it('observes cross-instance revocation in Redis and never resurrects via updateSessionActivity', async () => {
    const id = await service.createSession({
      userId: 'user-1',
      refreshToken: 'rt-multi',
      deviceInfo: makeDevice(),
      ip: '10.0.0.1',
    });

    // Instance B revokes the session directly in Redis
    const stored = redisStore.get(`session:${id}`) as StoredSession;
    redisStore.set(`session:${id}`, { ...stored, isRevoked: true });

    // Instance A (which still had isRevoked=false cached locally) must see revoked
    expect(await service.isValidSession('rt-multi')).toBe(false);
    expect(await service.getUserSessions('user-1', 'rt-multi')).toHaveLength(0);

    // updateSessionActivity must NOT write isRevoked=false back to Redis
    await service.updateSessionActivity('rt-multi');
    const afterUpdate = redisStore.get(`session:${id}`) as StoredSession;
    expect(afterUpdate.isRevoked).toBe(true);
  });

  it('preserves local revocation tombstones across Redis outage and recovery', async () => {
    const id = await service.createSession({
      userId: 'user-1',
      refreshToken: 'rt-outage',
      deviceInfo: makeDevice(),
      ip: '10.0.0.2',
    });

    // Redis goes down; user revokes session locally on Instance A
    redisOnline = false;
    await service.revokeSession('user-1', id);
    expect(await service.isValidSession('rt-outage')).toBe(false);

    // Redis comes back with stale isRevoked=false from before the outage
    redisOnline = true;
    expect(await service.isValidSession('rt-outage')).toBe(false);
  });

  it('hydrates ISO date strings from Redis into Date instances for sorting and expiry', async () => {
    const older: StoredSession = {
      id: 'sess-old',
      userId: 'user-2',
      deviceName: 'Old Device',
      deviceType: 'web',
      os: 'Linux',
      ip: '1.2.3.4',
      refreshTokenHash: 'hash-old',
      createdAt: new Date('2026-01-01T10:00:00.000Z'),
      lastActive: new Date('2026-01-01T10:00:00.000Z'),
      expiresAt: new Date(Date.now() + 86_400_000),
      isRevoked: false,
    };
    const newer: StoredSession = {
      ...older,
      id: 'sess-new',
      deviceName: 'New Device',
      refreshTokenHash: 'hash-new',
      lastActive: new Date('2026-01-02T10:00:00.000Z'),
    };
    redisStore.set('session:sess-old', older);
    redisStore.set('session:sess-new', newer);
    redisSets.set('user_sessions:user-2', new Set(['sess-old', 'sess-new']));

    const list = await service.getUserSessions('user-2');
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe('sess-new');
    expect(list[0].lastActive).toBeInstanceOf(Date);
    expect(list[0].ip).toBe('1.2.*.*');
  });

  it('keeps revoked-but-unexpired sessions in cleanupExpiredSessions so hasAnySession stays true', async () => {
    redisEnabled = false;

    const id = await service.createSession({
      userId: 'user-3',
      refreshToken: 'rt-only',
      deviceInfo: makeDevice(),
      ip: '127.0.0.1',
    });

    await service.revokeSession('user-3', id);
    const cleanedBeforeExpiry = await service.cleanupExpiredSessions();
    expect(cleanedBeforeExpiry).toBe(0);
    expect(await service.hasAnySession('user-3')).toBe(true);
    expect(await service.isValidSession('rt-only')).toBe(false);

    // Once past expiresAt, cleanup removes it
    const internal = (service as any).sessions.get(id) as StoredSession;
    internal.expiresAt = new Date(Date.now() - 1000);
    const cleanedAfterExpiry = await service.cleanupExpiredSessions();
    expect(cleanedAfterExpiry).toBe(1);
    expect(await service.hasAnySession('user-3')).toBe(false);
  });

  it('prunes expired/missing session IDs from the Redis user_sessions set during loadUserSessions', async () => {
    const id = await service.createSession({
      userId: 'user-4',
      refreshToken: 'rt-live',
      deviceInfo: makeDevice(),
      ip: '10.1.2.3',
    });
    redisSets.get('user_sessions:user-4')!.add('dead-session-id');

    const sessions = await service.getUserSessions('user-4', 'rt-live');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).toBe(id);
    expect(mockRedis.sRem).toHaveBeenCalledWith(
      'user_sessions:user-4',
      'dead-session-id',
    );
  });

  it('enforces ownership on revokeSession and supports revokeAllOtherSessions / revokeAllSessions', async () => {
    const s1 = await service.createSession({
      userId: 'user-5',
      refreshToken: 'rt-a',
      deviceInfo: makeDevice('Device A'),
      ip: '10.0.0.1',
    });
    await service.createSession({
      userId: 'user-5',
      refreshToken: 'rt-b',
      deviceInfo: makeDevice('Device B'),
      ip: '10.0.0.2',
    });

    await expect(service.revokeSession('other-user', s1)).rejects.toThrow(
      NotFoundException,
    );

    const revokedOthers = await service.revokeAllOtherSessions(
      'user-5',
      'rt-a',
    );
    expect(revokedOthers).toBe(1);
    expect(await service.isValidSession('rt-a')).toBe(true);
    expect(await service.isValidSession('rt-b')).toBe(false);

    const revokedAll = await service.revokeAllSessions('user-5');
    expect(revokedAll).toBe(1);
    expect(await service.isValidSession('rt-a')).toBe(false);
  });
});
