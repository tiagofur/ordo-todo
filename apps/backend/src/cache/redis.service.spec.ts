import { EventEmitter } from 'events';
import { ConfigService } from '@nestjs/config';
import * as Redis from 'redis';
import { RedisService } from './redis.service';

jest.mock('redis', () => ({
  createClient: jest.fn(),
}));

interface MockClient extends EventEmitter {
  connect: jest.Mock;
  ping: jest.Mock;
  exists: jest.Mock;
  sAdd: jest.Mock;
  sMembers: jest.Mock;
  sRem: jest.Mock;
  expire: jest.Mock;
  quit: jest.Mock;
  destroy: jest.Mock;
  isReady: boolean;
}

function createMockClient(overrides: Partial<MockClient> = {}): MockClient {
  const emitter = new EventEmitter() as MockClient;
  emitter.connect = jest.fn().mockResolvedValue(undefined);
  emitter.ping = jest.fn().mockResolvedValue('PONG');
  emitter.exists = jest.fn().mockResolvedValue(0);
  emitter.sAdd = jest.fn().mockResolvedValue(1);
  emitter.sMembers = jest.fn().mockResolvedValue([]);
  emitter.sRem = jest.fn().mockResolvedValue(1);
  emitter.expire = jest.fn().mockResolvedValue(1);
  emitter.quit = jest.fn().mockResolvedValue('OK');
  emitter.destroy = jest.fn();
  emitter.isReady = true;
  return Object.assign(emitter, overrides);
}

describe('RedisService', () => {
  const mockedCreateClient = Redis.createClient as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeConfig(values: Record<string, string | undefined>) {
    return {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
  }

  it('reports isEnabled()=false when REDIS_ENABLED=false or REDIS_URL missing', async () => {
    const disabled = new RedisService(
      makeConfig({ REDIS_ENABLED: 'false', REDIS_URL: 'redis://localhost' }),
    );
    await disabled.onModuleInit();
    expect(disabled.isEnabled()).toBe(false);
    expect(mockedCreateClient).not.toHaveBeenCalled();

    const noUrl = new RedisService(makeConfig({ REDIS_ENABLED: 'true' }));
    await noUrl.onModuleInit();
    expect(noUrl.isEnabled()).toBe(false);
    expect(mockedCreateClient).not.toHaveBeenCalled();
  });

  it('attaches error/ready/end/reconnecting listeners BEFORE connect() and updates isConnected', async () => {
    const mainClient = createMockClient();
    const subClient = createMockClient();
    const pubClient = createMockClient();
    let listenersAtConnect = 0;

    mainClient.connect = jest.fn().mockImplementation(async () => {
      listenersAtConnect = mainClient.listenerCount('error');
    });

    mockedCreateClient
      .mockReturnValueOnce(mainClient)
      .mockReturnValueOnce(subClient)
      .mockReturnValueOnce(pubClient);

    const service = new RedisService(
      makeConfig({
        REDIS_URL: 'redis://localhost:6379',
        REDIS_ENABLED: 'true',
      }),
    );
    await service.onModuleInit();

    expect(service.isEnabled()).toBe(true);
    expect(listenersAtConnect).toBeGreaterThan(0);
    expect(subClient.listenerCount('error')).toBeGreaterThan(0);
    expect(pubClient.listenerCount('error')).toBeGreaterThan(0);
    expect(service.getMetrics().isConnected).toBe(true);

    mainClient.emit('error', new Error('conn reset'));
    expect(service.getMetrics().isConnected).toBe(false);

    mainClient.emit('ready');
    expect(service.getMetrics().isConnected).toBe(true);

    mainClient.emit('end');
    expect(service.getMetrics().isConnected).toBe(false);

    await service.onModuleDestroy();
  });

  it('does not hang onModuleInit when Redis is unreachable at boot and destroys cleanly on shutdown', async () => {
    const neverConnect = () =>
      createMockClient({
        isReady: false,
        connect: jest.fn().mockImplementation(() => new Promise(() => {})),
      });
    const c1 = neverConnect();
    const c2 = neverConnect();
    const c3 = neverConnect();
    mockedCreateClient
      .mockReturnValueOnce(c1)
      .mockReturnValueOnce(c2)
      .mockReturnValueOnce(c3);

    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://unreachable:6379' }),
    );
    // Shrink startup timeout for fast deterministic test
    (service as any).CONNECT_STARTUP_TIMEOUT_MS = 20;

    await service.onModuleInit();
    expect(service.isEnabled()).toBe(true);
    expect(service.getMetrics().isConnected).toBe(false);

    await service.onModuleDestroy();
    expect(c1.destroy).toHaveBeenCalled();
    expect(c1.quit).not.toHaveBeenCalled();
  });

  it('existsStrict returns boolean when connected and throws when disconnected or client errors', async () => {
    const mainClient = createMockClient();
    mockedCreateClient
      .mockReturnValueOnce(mainClient)
      .mockReturnValueOnce(createMockClient())
      .mockReturnValueOnce(createMockClient());

    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://localhost:6379' }),
    );
    await service.onModuleInit();

    mainClient.exists.mockResolvedValueOnce(1);
    await expect(service.existsStrict('k1')).resolves.toBe(true);

    mainClient.exists.mockResolvedValueOnce(0);
    await expect(service.existsStrict('k2')).resolves.toBe(false);

    mainClient.exists.mockRejectedValueOnce(new Error('READONLY'));
    await expect(service.existsStrict('k3')).rejects.toThrow('READONLY');

    mainClient.emit('end');
    await expect(service.existsStrict('k4')).rejects.toThrow(
      'Redis not connected',
    );

    await service.onModuleDestroy();
  });

  it('supports sAdd/sMembers/sRem with positive-TTL guard and error metrics', async () => {
    const mainClient = createMockClient();
    mockedCreateClient
      .mockReturnValueOnce(mainClient)
      .mockReturnValueOnce(createMockClient())
      .mockReturnValueOnce(createMockClient());

    const service = new RedisService(
      makeConfig({ REDIS_URL: 'redis://localhost:6379' }),
    );
    await service.onModuleInit();

    await service.sAdd('user:1', 'sess-1', 60);
    expect(mainClient.sAdd).toHaveBeenCalledWith('user:1', 'sess-1');
    expect(mainClient.expire).toHaveBeenCalledWith('user:1', 60);

    mainClient.expire.mockClear();
    await service.sAdd('user:1', 'sess-2', 0);
    expect(mainClient.expire).not.toHaveBeenCalled();

    mainClient.sMembers.mockResolvedValueOnce(['sess-1', 'sess-2']);
    await expect(service.sMembers('user:1')).resolves.toEqual([
      'sess-1',
      'sess-2',
    ]);

    await service.sRem('user:1', 'sess-1');
    expect(mainClient.sRem).toHaveBeenCalledWith('user:1', 'sess-1');

    mainClient.sMembers.mockRejectedValueOnce(new Error('boom'));
    await expect(service.sMembers('user:1')).resolves.toEqual([]);
    expect(service.getMetrics().errors).toBe(1);

    await service.onModuleDestroy();
  });
});
