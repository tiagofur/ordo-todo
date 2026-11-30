import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Redis from 'redis';
import {
  RedisCronLockBackend,
  setCronLockBackend,
} from '../scheduling/distributed-lock';

/**
 * Redis Service for Production-Scale Caching
 *
 * Features:
 * - Connection pooling and health checks
 * - Automatic reconnection
 * - Cache invalidation across multiple instances
 * - Pub/Sub for cache coordination
 * - Performance monitoring
 *
 * @example
 * ```typescript
 * // Set a value
 * await redisService.set('tasks:user-123', tasks, 300);
 *
 * // Get a value
 * const tasks = await redisService.get('tasks:user-123');
 *
 * // Invalidate pattern
 * await redisService.delPattern('tasks:user-123');
 *
 * // Publish invalidation
 * await redisService.publish('cache:invalidate', { key: 'tasks:user-123' });
 * ```
 */
@Injectable()
export class RedisService implements OnModuleInit {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis.RedisClientType;
  private subscriber: Redis.RedisClientType;
  private publisher: Redis.RedisClientType;
  private readonly extraSubscribers = new Set<Redis.RedisClientType>();
  private isConnected = false;
  private redisEnabled = false;
  private readonly CONNECT_STARTUP_TIMEOUT_MS = 3000;

  // Metrics
  private metrics = {
    hits: 0,
    misses: 0,
    sets: 0,
    deletes: 0,
    errors: 0,
  };

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    await this.connect();
  }

  /**
   * Connect to Redis with retry logic.
   * Registers all event listeners before calling connect() so an unavailable
   * Redis at startup never causes an uncaught 'error' event, and bounds the
   * initial wait so NestJS bootstrap never hangs indefinitely.
   */
  private async connect() {
    const redisUrl = this.configService.get<string>('REDIS_URL');
    const enabled = this.configService.get<string>('REDIS_ENABLED') !== 'false';

    if (!enabled || !redisUrl) {
      this.redisEnabled = false;
      this.logger.warn('Redis is disabled. Using in-memory cache instead.');
      return;
    }

    this.redisEnabled = true;

    try {
      // Create Redis clients with optimized settings
      const redisOptions: Redis.RedisClientOptions = {
        url: redisUrl,
        socket: {
          // Nunca rendirse: antes devolvía Error tras 10 reintentos (~20s)
          // y el cliente quedaba muerto para siempre → blacklist fail-open
          // permanente tras un outage breve. Backoff con techo de 5s.
          reconnectStrategy: (retries) => Math.min((retries + 1) * 200, 5000),
        },
        database: 0,
      };

      // Main client for operations
      this.client = Redis.createClient(redisOptions);

      // Dedicated client for pub/sub (prevents blocking)
      this.subscriber = Redis.createClient(redisOptions);
      this.publisher = Redis.createClient(redisOptions);

      // Register listeners BEFORE connect() so failed attempts emit handled
      // events instead of crashing the Node process with uncaught 'error'.
      this.client.on('error', (err) => {
        this.isConnected = false;
        setCronLockBackend(undefined);
        this.logger.error('Redis client error:', err);
        this.metrics.errors++;
      });

      this.client.on('reconnecting', () => {
        this.isConnected = false;
        setCronLockBackend(undefined);
      });

      // Estado de conexión real: sin esto, isConnected quedaba true tras
      // un outage y exists()/get() devolvían falsos negativos en silencio.
      this.client.on('end', () => {
        this.isConnected = false;
        setCronLockBackend(undefined);
      });

      this.client.on('ready', () => {
        this.isConnected = true;
        // ODD 031: cron ticks deduplicate across replicas through this
        // client. On disconnect the handlers above fall back to local-only.
        setCronLockBackend(new RedisCronLockBackend(this.client));
      });

      this.subscriber.on('error', (err) => {
        this.logger.error('Redis subscriber error:', err);
      });

      this.publisher.on('error', (err) => {
        this.logger.error('Redis publisher error:', err);
      });

      // Kick off connections; attach rejection handler so background retries
      // never turn into unhandled rejections if startup timeout wins the race.
      const connectAll = Promise.all([
        this.client.connect(),
        this.subscriber.connect(),
        this.publisher.connect(),
      ])
        .then(async () => {
          this.isConnected = true;
          setCronLockBackend(new RedisCronLockBackend(this.client));
          this.logger.log('✅ Redis connected successfully');
          const pong = await this.client.ping();
          this.logger.log(`Redis ping response: ${pong}`);
          return true;
        })
        .catch((error) => {
          this.logger.error('Failed to connect to Redis:', error);
          this.isConnected = false;
          setCronLockBackend(undefined);
          return false;
        });

      let startupTimer: ReturnType<typeof setTimeout> | undefined;
      const connectedInTime = await Promise.race([
        connectAll,
        new Promise<false>((resolve) => {
          startupTimer = setTimeout(
            () => resolve(false),
            this.CONNECT_STARTUP_TIMEOUT_MS,
          );
          startupTimer.unref?.();
        }),
      ]);
      if (startupTimer) clearTimeout(startupTimer);

      if (!connectedInTime && !this.isConnected) {
        this.logger.warn(
          `Redis not ready within ${this.CONNECT_STARTUP_TIMEOUT_MS}ms; continuing startup while reconnecting in background`,
        );
      }
    } catch (error) {
      this.logger.error('Failed to connect to Redis:', error);
      this.isConnected = false;
      setCronLockBackend(undefined);
    }
  }

  /**
   * Get value from Redis
   * @param key - Cache key
   * @returns Value or undefined if not found
   */
  async get<T>(key: string): Promise<T | undefined> {
    if (!this.isConnected) return undefined;

    try {
      const value = await this.client.get(key);
      if (value !== null) {
        this.metrics.hits++;
        return JSON.parse(value) as T;
      }
      this.metrics.misses++;
      return undefined;
    } catch (error) {
      this.logger.error(`Redis GET error for key ${key}:`, error);
      this.metrics.errors++;
      return undefined;
    }
  }

  /**
   * Set value in Redis with TTL
   * @param key - Cache key
   * @param value - Value to cache (will be JSON stringified)
   * @param ttl - Time to live in seconds (default: 300)
   */
  async set<T>(key: string, value: T, ttl: number = 300): Promise<void> {
    if (!this.isConnected) return;

    try {
      const serialized = JSON.stringify(value);
      await this.client.setEx(key, ttl, serialized);
      this.metrics.sets++;
    } catch (error) {
      this.logger.error(`Redis SET error for key ${key}:`, error);
      this.metrics.errors++;
    }
  }

  /**
   * Delete a single key
   * @param key - Cache key to delete
   */
  async del(key: string): Promise<void> {
    if (!this.isConnected) return;

    try {
      await this.client.del(key);
      this.metrics.deletes++;
    } catch (error) {
      this.logger.error(`Redis DEL error for key ${key}:`, error);
      this.metrics.errors++;
    }
  }

  /**
   * Delete keys matching a pattern
   * WARNING: This uses SCAN which is safe for production
   * @param pattern - Pattern to match (e.g., "tasks:user-123*")
   */
  async delPattern(pattern: string): Promise<void> {
    if (!this.isConnected) return;

    try {
      let cursor = '0';
      let deletedCount = 0;

      do {
        // Scan for keys matching pattern
        const result = await this.client.scan(cursor, {
          MATCH: pattern,
          COUNT: 100,
        });

        cursor = result.cursor.toString();

        if (result.keys.length > 0) {
          // Delete found keys
          await this.client.del(result.keys);
          deletedCount += result.keys.length;
        }
      } while (cursor !== '0');

      this.metrics.deletes += deletedCount;
      this.logger.log(
        `Deleted ${deletedCount} keys matching pattern: ${pattern}`,
      );
    } catch (error) {
      this.logger.error(
        `Redis DEL_PATTERN error for pattern ${pattern}:`,
        error,
      );
      this.metrics.errors++;
    }
  }

  /**
   * Publish cache invalidation message
   * Other instances will subscribe and invalidate their local caches
   * @param channel - Channel to publish to
   * @param message - Message to publish
   */
  async publish(channel: string, message: any): Promise<void> {
    if (!this.isConnected) return;

    try {
      await this.publisher.publish(channel, JSON.stringify(message));
    } catch (error) {
      this.logger.error(`Redis PUBLISH error:`, error);
    }
  }

  /**
   * Subscribe to cache invalidation messages
   * @param channel - Channel to subscribe to
   * @param callback - Callback function when message received
   */
  async subscribe(
    channel: string,
    callback: (message: any) => void,
  ): Promise<void> {
    if (!this.isConnected) return;

    try {
      const subscriber = this.subscriber.duplicate();
      // Tracked so onModuleDestroy closes it (previously leaked one
      // connection per subscription).
      this.extraSubscribers.add(subscriber);

      await subscriber.connect();

      await subscriber.subscribe(channel, (message) => {
        try {
          const parsed = JSON.parse(message);
          callback(parsed);
        } catch (error) {
          this.logger.error('Error parsing Redis message:', error);
        }
      });

      this.logger.log(`Subscribed to Redis channel: ${channel}`);
    } catch (error) {
      this.logger.error(`Redis SUBSCRIBE error:`, error);
    }
  }

  /**
   * Increment a counter (useful for rate limiting)
   * @param key - Counter key
   * @param ttl - Time to live in seconds
   * @returns New counter value
   */
  async increment(key: string, ttl?: number): Promise<number> {
    if (!this.isConnected) return 0;

    try {
      const value = await this.client.incr(key);

      // Set expiry on first increment
      if (ttl && value === 1) {
        await this.client.expire(key, ttl);
      }

      return value;
    } catch (error) {
      this.logger.error(`Redis INCR error for key ${key}:`, error);
      this.metrics.errors++;
      return 0;
    }
  }

  /**
   * Check if key exists
   * @param key - Cache key
   * @returns True if key exists
   */
  async exists(key: string): Promise<boolean> {
    if (!this.isConnected) return false;

    try {
      const result = await this.client.exists(key);
      return result === 1;
    } catch (error) {
      this.logger.error(`Redis EXISTS error for key ${key}:`, error);
      return false;
    }
  }

  /** True when Redis was configured (REDIS_URL present and REDIS_ENABLED !== 'false'). */
  isEnabled(): boolean {
    return this.redisEnabled;
  }

  /**
   * Existencia con errores propagados (para seguridad: token blacklist).
   * A diferencia de exists(), un outage NO se traduce en "no existe":
   * el caller decide el fallback (p. ej. espejo en memoria).
   */
  async existsStrict(key: string): Promise<boolean> {
    if (!this.isConnected) {
      throw new Error('Redis not connected');
    }
    const result = await this.client.exists(key);
    return result === 1;
  }

  /** Añade un miembro a un set (índice de sesiones por usuario). */
  async sAdd(key: string, member: string, ttl?: number): Promise<void> {
    if (!this.isConnected) return;
    try {
      await this.client.sAdd(key, member);
      if (ttl && ttl > 0) await this.client.expire(key, ttl);
    } catch (error) {
      this.metrics.errors++;
      this.logger.error(`Redis SADD error for key ${key}:`, error);
    }
  }

  /** Miembros de un set; array vacío si Redis no está disponible. */
  async sMembers(key: string): Promise<string[]> {
    if (!this.isConnected) return [];
    try {
      return await this.client.sMembers(key);
    } catch (error) {
      this.metrics.errors++;
      this.logger.error(`Redis SMEMBERS error for key ${key}:`, error);
      return [];
    }
  }

  /** Elimina un miembro de un set. */
  async sRem(key: string, member: string): Promise<void> {
    if (!this.isConnected) return;
    try {
      await this.client.sRem(key, member);
    } catch (error) {
      this.metrics.errors++;
      this.logger.error(`Redis SREM error for key ${key}:`, error);
    }
  }

  /**
   * Set expiration time
   * @param key - Cache key
   * @param ttl - Time to live in seconds
   */
  async expire(key: string, ttl: number): Promise<void> {
    if (!this.isConnected) return;

    try {
      await this.client.expire(key, ttl);
    } catch (error) {
      this.logger.error(`Redis EXPIRE error for key ${key}:`, error);
    }
  }

  /**
   * Get all cache metrics
   */
  getMetrics() {
    const total = this.metrics.hits + this.metrics.misses;
    const hitRate = total > 0 ? (this.metrics.hits / total) * 100 : 0;

    return {
      ...this.metrics,
      hitRate: `${hitRate.toFixed(2)}%`,
      total,
      isConnected: this.isConnected,
    };
  }

  /**
   * Reset metrics (useful for testing)
   */
  resetMetrics(): void {
    this.metrics = {
      hits: 0,
      misses: 0,
      sets: 0,
      deletes: 0,
      errors: 0,
    };
  }

  /**
   * Flush all data in Redis (use with caution!)
   */
  async flush(): Promise<void> {
    if (!this.isConnected) return;

    try {
      await this.client.flushDb();
      this.logger.warn('⚠️  Redis database flushed');
    } catch (error) {
      this.logger.error('Redis FLUSHDB error:', error);
    }
  }

  /**
   * Close Redis connections gracefully without hanging when a client is
   * disconnected/reconnecting under an infinite reconnectStrategy.
   */
  async onModuleDestroy() {
    this.logger.log('Closing Redis connections...');
    setCronLockBackend(undefined);

    const closeClient = async (c?: Redis.RedisClientType) => {
      if (!c) return;
      if (c.isReady) {
        try {
          await c.quit();
          return;
        } catch {
          // Fall through to destroy on quit failure
        }
      }
      c.destroy();
    };

    await Promise.all([
      closeClient(this.client),
      closeClient(this.subscriber),
      closeClient(this.publisher),
      ...[...this.extraSubscribers].map((subscriber) =>
        closeClient(subscriber),
      ),
    ]);
    this.extraSubscribers.clear();

    this.isConnected = false;
  }

  /**
   * Check Redis connection health
   */
  async healthCheck(): Promise<{ status: string; latency?: number }> {
    if (!this.isConnected) {
      return { status: 'disconnected' };
    }

    try {
      const start = Date.now();
      await this.client.ping();
      const latency = Date.now() - start;

      return {
        status: 'connected',
        latency,
      };
    } catch (error) {
      return { status: 'error' };
    }
  }
}
