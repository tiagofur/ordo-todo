import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RedisService } from '../cache/redis.service';

/**
 * Token Blacklist Service
 *
 * Manages revoked JWT tokens to prevent reuse after logout.
 * Uses Redis for production-scale token management across multiple instances.
 *
 * Features:
 * - Redis-backed storage for distributed systems
 * - Automatic expiration based on JWT token expiry
 * - Production-ready with connection pooling and health checks
 *
 * @example
 * ```typescript
 * // Blacklist a token on logout
 * await tokenBlacklistService.blacklist(accessToken);
 *
 * // Check if token is blacklisted during authentication
 * const isRevoked = await tokenBlacklistService.isBlacklisted(accessToken);
 * ```
 */
@Injectable()
export class TokenBlacklistService {
  private readonly logger = new Logger(TokenBlacklistService.name);
  private readonly TOKEN_PREFIX = 'blacklist:token:';
  private readonly USER_PREFIX = 'blacklist:user:';
  private readonly inMemoryBlacklist = new Map<string, number>();
  // Epoch de revocación por usuario (en segundos, misma unidad que JWT `iat`).
  // Espejo local con TTL para que un outage de Redis no resucite tokens
  // revocados en esta instancia ni crezca sin límite.
  private readonly inMemoryUserEpochs = new Map<
    string,
    { epochSeconds: number; expiresAt: number }
  >();
  private readonly USER_EPOCH_TTL_SECONDS = 8 * 24 * 3600;

  constructor(
    private readonly jwtService: JwtService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Add a token to the blacklist
   *
   * Stores the token in Redis with automatic expiration based on JWT expiry time.
   * Also maintains an in-memory fallback for local environments or when Redis is offline.
   *
   * @param token - JWT access token to blacklist
   * @returns Promise that resolves when token is added to Redis
   */
  async blacklist(token: string): Promise<void> {
    try {
      // Decode token to get expiration time
      const decoded = this.jwtService.decode(token);

      if (!decoded || typeof decoded === 'string') {
        this.logger.warn('Invalid token format provided for blacklisting');
        return;
      }

      const jti = decoded.jti || token; // Use JWT ID if available, otherwise use full token
      const exp = decoded.exp; // Expiration timestamp (seconds since epoch)

      if (exp) {
        const expiresAt = new Date(exp * 1000);
        const now = new Date();

        // Only store if token hasn't already expired
        if (expiresAt > now) {
          // Always record in in-memory fallback
          this.inMemoryBlacklist.set(jti, expiresAt.getTime());

          // Calculate TTL in seconds
          const ttl = Math.floor((expiresAt.getTime() - now.getTime()) / 1000);

          // Store in Redis with automatic expiration
          const redisKey = `${this.TOKEN_PREFIX}${jti}`;
          await this.redisService.set(redisKey, true, ttl);

          this.logger.debug(
            `Token ${jti} blacklisted until ${expiresAt.toISOString()} (TTL: ${ttl}s)`,
          );
        } else {
          this.logger.debug('Token already expired, not adding to blacklist');
        }
      }
    } catch (error) {
      this.logger.error('Failed to blacklist token', error);
    }
  }

  /**
   * Check if a token is blacklisted
   *
   * Queries Redis or in-memory fallback to determine if the token has been revoked.
   *
   * @param token - JWT access token to check
   * @returns Promise that resolves to true if token is blacklisted
   */
  async isBlacklisted(token: string): Promise<boolean> {
    try {
      const decoded = this.jwtService.decode(token);

      if (!decoded || typeof decoded === 'string') {
        return false;
      }

      const jti = decoded.jti || token;

      // Check in-memory fallback first
      const memExpiry = this.inMemoryBlacklist.get(jti);
      if (memExpiry) {
        if (memExpiry > Date.now()) {
          return true;
        }
        this.inMemoryBlacklist.delete(jti);
      }

      // When Redis is disabled (dev/test/single-instance memory mode), the
      // local mirror above is the source of truth — avoid hitting existsStrict.
      if (!this.redisService.isEnabled()) {
        return false;
      }

      const redisKey = `${this.TOKEN_PREFIX}${jti}`;

      // When Redis is enabled, query distributed blacklist with existsStrict
      // so outages are logged loudly (degraded mode: local revocations remain
      // enforced via inMemoryBlacklist above; unknown tokens degrade open for
      // single-instance availability rather than logging out all users on a
      // brief Redis restart).
      const isBlacklisted = await this.redisService.existsStrict(redisKey);

      if (isBlacklisted) {
        this.logger.debug(`Token ${jti} is blacklisted`);
      }

      return Boolean(isBlacklisted);
    } catch (error) {
      this.logger.error(
        'Failed to check distributed token blacklist (Redis outage; only local mirror active)',
        error,
      );
      return false;
    }
  }

  /**
   * Revoca TODOS los tokens (access/refresh) emitidos en o antes del segundo
   * actual para un usuario. Se usa al cambiar/restablecer la contraseña: una
   * sesión comprometida no puede sobrevivir al cambio de credenciales.
   */
  async revokeAllUserTokens(userId: string): Promise<void> {
    const epochSeconds = Math.floor(Date.now() / 1000);
    const expiresAt = Date.now() + this.USER_EPOCH_TTL_SECONDS * 1000;
    const prev = this.inMemoryUserEpochs.get(userId);
    const nextEpoch = Math.max(epochSeconds, prev?.epochSeconds ?? 0);
    this.inMemoryUserEpochs.set(userId, { epochSeconds: nextEpoch, expiresAt });

    if (this.redisService.isEnabled()) {
      await this.redisService.set(
        `${this.USER_PREFIX}${userId}`,
        nextEpoch,
        this.USER_EPOCH_TTL_SECONDS,
      );
    }
  }

  /**
   * ¿Fue este token emitido en o antes del último epoch de revocación del usuario?
   * Comparación en segundos enteros (misma granularidad que el claim `iat` del JWT,
   * fail-closed en el segundo de revocación). Cuando Redis está habilitado, consulta
   * Redis y fusiona monotónicamente con el espejo local (`Math.max`) para reflejar
   * revocaciones de otras réplicas sin perder revocaciones locales durante un outage.
   *
   * @param issuedAtSeconds - claim `iat` del JWT (segundos)
   */
  async isUserTokenRevoked(
    userId: string,
    issuedAtSeconds?: number,
  ): Promise<boolean> {
    if (!issuedAtSeconds) return false;

    const now = Date.now();
    const localEntry = this.inMemoryUserEpochs.get(userId);
    let effectiveEpoch: number | undefined;
    if (localEntry) {
      if (localEntry.expiresAt > now) {
        effectiveEpoch = localEntry.epochSeconds;
      } else {
        this.inMemoryUserEpochs.delete(userId);
      }
    }

    if (this.redisService.isEnabled()) {
      const raw = await this.redisService.get<number>(
        `${this.USER_PREFIX}${userId}`,
      );
      if (raw !== undefined && raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          effectiveEpoch =
            effectiveEpoch !== undefined
              ? Math.max(effectiveEpoch, parsed)
              : parsed;
          this.inMemoryUserEpochs.set(userId, {
            epochSeconds: effectiveEpoch,
            expiresAt: now + this.USER_EPOCH_TTL_SECONDS * 1000,
          });
        }
      }
    }

    return effectiveEpoch !== undefined && issuedAtSeconds <= effectiveEpoch;
  }

  /**
   * Remove expired tokens from blacklist (manual cleanup)
   * Note: Redis automatically handles expiration, but this can be used for manual cleanup
   *
   * @returns Promise that resolves when cleanup is complete
   */
  async cleanup(): Promise<void> {
    try {
      this.inMemoryBlacklist.clear();
      this.inMemoryUserEpochs.clear();
      // Delete all keys with the blacklist prefix
      await this.redisService.delPattern(`${this.TOKEN_PREFIX}*`);
      this.logger.debug('Blacklist cleared');
    } catch (error) {
      this.logger.error('Failed to cleanup token blacklist', error);
    }
  }

  /**
   * Get approximate size of the blacklist
   * Note: This is an estimate as Redis keys auto-expire
   *
   * @returns Promise with number of tokens currently blacklisted
   */
  async getBlacklistSize(): Promise<number> {
    try {
      // In production, you might want to use Redis SCAN to count keys
      // For now, we'll return -1 to indicate "unknown" in Redis mode
      // or you could implement a counter
      this.logger.debug(
        'Blacklist size tracking not implemented in Redis mode',
      );
      return -1;
    } catch (error) {
      this.logger.error('Failed to get blacklist size', error);
      return 0;
    }
  }

  /**
   * Get health status of token blacklist service
   *
   * @returns Object with Redis connection status
   */
  async getHealthStatus(): Promise<{ redis: boolean; message: string }> {
    try {
      const healthCheck = await this.redisService.healthCheck();
      return {
        redis: healthCheck.status === 'connected',
        message:
          healthCheck.status === 'connected'
            ? `Redis connected (latency: ${healthCheck.latency}ms)`
            : 'Redis disconnected',
      };
    } catch (error) {
      return {
        redis: false,
        message: 'Failed to check Redis health',
      };
    }
  }
}
