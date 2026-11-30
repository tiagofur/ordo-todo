import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as crypto from 'crypto';
import { TokenBlacklistService } from './token-blacklist.service';
import { RedisService } from '../cache/redis.service';

/**
 * Session information for display to users
 */
export interface SessionInfo {
  id: string;
  deviceName: string;
  deviceType: 'web' | 'mobile' | 'desktop';
  os: string;
  browser?: string;
  ip: string;
  location?: string;
  lastActive: Date;
  createdAt: Date;
  isCurrent: boolean;
}

/**
 * Internal session storage structure
 */
export interface StoredSession {
  id: string;
  userId: string;
  deviceName: string;
  deviceType: 'web' | 'mobile' | 'desktop';
  os: string;
  browser?: string;
  ip: string;
  location?: string;
  refreshTokenHash: string;
  lastActive: Date;
  createdAt: Date;
  expiresAt: Date;
  isRevoked: boolean;
}

type SerializedStoredSession = Omit<
  StoredSession,
  'lastActive' | 'createdAt' | 'expiresAt'
> & {
  lastActive: Date | string;
  createdAt: Date | string;
  expiresAt: Date | string;
};

/**
 * Sessions Service
 *
 * Manages user sessions across multiple devices.
 * Allows users to view and revoke sessions for enhanced security.
 *
 * Storage: Redis-first write-through con espejo local acotado y merge
 * monotónico de revocación (`isRevoked` nunca pasa de `true` a `false`).
 * - Con Redis activo, las lecturas consultan Redis primero para que una
 *   revocación en otra réplica tenga efecto inmediato y nunca sea pisada
 *   por una copia local obsoleta.
 * - Con Redis deshabilitado o durante un outage, el espejo local responde
 *   y retiene tombstones de revocación hasta `expiresAt`.
 *
 * @see {@link https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/06-Session_Management_Testing | OWASP Session Management}
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  private readonly sessions: Map<string, StoredSession> = new Map();
  private readonly tokenIndex: Map<string, string> = new Map();
  private readonly userSessions: Map<string, Set<string>> = new Map();

  private readonly SESSION_PREFIX = 'session:';
  private readonly TOKEN_INDEX_PREFIX = 'session_token:';
  private readonly USER_INDEX_PREFIX = 'user_sessions:';
  private readonly INDEX_TTL_BUFFER_SECONDS = 24 * 3600;
  private readonly MAX_LOCAL_SESSIONS = 10_000;

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly tokenBlacklistService: TokenBlacklistService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Create a new session for a user
   */
  async createSession(params: {
    userId: string;
    refreshToken: string;
    deviceInfo: {
      deviceName: string;
      deviceType: 'web' | 'mobile' | 'desktop';
      os: string;
      browser?: string;
    };
    ip: string;
    location?: string;
  }): Promise<string> {
    const sessionId = crypto.randomUUID();
    const refreshTokenHash = this.hashToken(params.refreshToken);

    const session: StoredSession = {
      id: sessionId,
      userId: params.userId,
      deviceName: params.deviceInfo.deviceName,
      deviceType: params.deviceInfo.deviceType,
      os: params.deviceInfo.os,
      browser: params.deviceInfo.browser,
      ip: params.ip,
      location: params.location,
      refreshTokenHash,
      lastActive: new Date(),
      createdAt: new Date(),
      expiresAt: this.calculateExpiryDate(),
      isRevoked: false,
    };

    this.storeLocal(session);
    await this.persist(session);

    this.logger.log(
      `Session created: ${sessionId} for user ${params.userId} on ${params.deviceInfo.deviceName}`,
    );

    return sessionId;
  }

  /**
   * Get all active sessions for a user
   */
  async getUserSessions(
    userId: string,
    currentRefreshToken?: string,
  ): Promise<SessionInfo[]> {
    const currentTokenHash = currentRefreshToken
      ? this.hashToken(currentRefreshToken)
      : null;

    const loaded = await this.loadUserSessions(userId);
    const sessions: SessionInfo[] = [];

    for (const session of loaded) {
      if (session.isRevoked || this.isExpired(session)) {
        continue;
      }

      sessions.push({
        id: session.id,
        deviceName: session.deviceName,
        deviceType: session.deviceType,
        os: session.os,
        browser: session.browser,
        ip: this.maskIp(session.ip),
        location: session.location,
        lastActive: session.lastActive,
        createdAt: session.createdAt,
        isCurrent: currentTokenHash === session.refreshTokenHash,
      });
    }

    sessions.sort((a, b) => b.lastActive.getTime() - a.lastActive.getTime());

    return sessions;
  }

  /**
   * Get session by ID.
   * Redis-first when enabled, with monotonic revocation merge so neither
   * cross-instance revocations nor local revocations made during an outage
   * can be overwritten or lost.
   */
  async getSession(sessionId: string): Promise<StoredSession | null> {
    const local = this.sessions.get(sessionId);

    // Monotonic tombstone: once revoked locally, never resurrect from Redis.
    if (local?.isRevoked) {
      return { ...local };
    }

    if (this.redisService.isEnabled()) {
      const raw = await this.redisService.get<SerializedStoredSession>(
        `${this.SESSION_PREFIX}${sessionId}`,
      );
      if (raw) {
        const hydrated = this.hydrate(raw);
        const merged: StoredSession = {
          ...hydrated,
          isRevoked: hydrated.isRevoked || Boolean(local?.isRevoked),
        };
        this.storeLocal(merged);
        return { ...merged };
      }
    }

    return local ? { ...local } : null;
  }

  /**
   * Find the session a refresh token belongs to (for rotation metadata).
   * Redis-first when enabled; falls back to O(1) local tokenIndex mirror.
   */
  async getSessionByRefreshToken(
    refreshToken: string,
  ): Promise<StoredSession | null> {
    const tokenHash = this.hashToken(refreshToken);
    const localId = this.tokenIndex.get(tokenHash);
    const local = localId ? this.sessions.get(localId) : undefined;

    if (local?.isRevoked) {
      return { ...local };
    }

    if (this.redisService.isEnabled()) {
      const remoteSessionId = await this.redisService.get<string>(
        `${this.TOKEN_INDEX_PREFIX}${tokenHash}`,
      );
      if (remoteSessionId) {
        return this.getSession(remoteSessionId);
      }
    }

    if (localId) {
      return this.getSession(localId);
    }

    return null;
  }

  /**
   * Update session's last active timestamp
   */
  async updateSessionActivity(refreshToken: string): Promise<void> {
    const session = await this.getSessionByRefreshToken(refreshToken);
    if (!session || session.isRevoked || this.isExpired(session)) return;

    const updated: StoredSession = {
      ...session,
      lastActive: new Date(),
    };
    this.storeLocal(updated);
    await this.persist(updated);
  }

  /**
   * Revoke a specific session
   */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.getSession(sessionId);

    if (!session || session.userId !== userId) {
      throw new NotFoundException('Session not found');
    }

    const revoked: StoredSession = {
      ...session,
      isRevoked: true,
    };
    this.storeLocal(revoked);
    await this.persist(revoked);

    this.logger.log(`Session ${sessionId} revoked by user ${userId}`);
  }

  /**
   * Revoke all sessions except the current one
   */
  async revokeAllOtherSessions(
    userId: string,
    currentRefreshToken: string,
  ): Promise<number> {
    const currentTokenHash = this.hashToken(currentRefreshToken);
    const loaded = await this.loadUserSessions(userId);
    let revokedCount = 0;

    for (const session of loaded) {
      if (session.isRevoked || session.refreshTokenHash === currentTokenHash) {
        continue;
      }
      const revoked: StoredSession = { ...session, isRevoked: true };
      this.storeLocal(revoked);
      await this.persist(revoked);
      revokedCount++;
    }

    this.logger.log(`${revokedCount} sessions revoked for user ${userId}`);
    return revokedCount;
  }

  /**
   * Revoke ALL sessions for a user (including current)
   * Used when password is changed or account is compromised
   */
  async revokeAllSessions(userId: string): Promise<number> {
    const loaded = await this.loadUserSessions(userId);
    let revokedCount = 0;

    for (const session of loaded) {
      if (session.isRevoked) continue;
      const revoked: StoredSession = { ...session, isRevoked: true };
      this.storeLocal(revoked);
      await this.persist(revoked);
      revokedCount++;
    }

    this.logger.log(`All ${revokedCount} sessions revoked for user ${userId}`);
    return revokedCount;
  }

  /**
   * Check if a refresh token belongs to a valid (non-revoked, live) session.
   * Devuelve false también si no hay registro: refresh() solo exige sesión
   * cuando el usuario ya tiene sesiones registradas (migración gradual de
   * tokens legacy).
   */
  async isValidSession(refreshToken: string): Promise<boolean> {
    const session = await this.getSessionByRefreshToken(refreshToken);
    if (!session) return false;
    return !session.isRevoked && !this.isExpired(session);
  }

  /**
   * Get session count for a user
   */
  async getSessionCount(userId: string): Promise<number> {
    const loaded = await this.loadUserSessions(userId);
    return loaded.filter((s) => !s.isRevoked && !this.isExpired(s)).length;
  }

  /**
   * ¿El usuario tiene ALGÚN registro de sesión (aunque esté revocado)?
   * refresh() usa esto para decidir si exige sesión válida: si solo se
   * contaran las activas, revocar la única sesión desactivaría el check
   * y el refresh revocado volvería a pasar.
   */
  async hasAnySession(userId: string): Promise<boolean> {
    const local = this.userSessions.get(userId);
    if (local && local.size > 0) return true;
    if (!this.redisService.isEnabled()) return false;
    return this.redisService.exists(`${this.USER_INDEX_PREFIX}${userId}`);
  }

  /**
   * Clean up expired sessions from the local mirror.
   * Only evicts sessions past `expiresAt` — revoked-but-unexpired sessions
   * must remain as tombstones until their JWT expires so `hasAnySession()`
   * and outage revocation invariants hold.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredSessions(): Promise<number> {
    let cleanedCount = 0;

    for (const [sessionId, session] of this.sessions.entries()) {
      if (this.isExpired(session)) {
        this.deleteLocal(sessionId, session);
        cleanedCount++;
      }
    }

    if (cleanedCount > 0) {
      this.logger.log(`Cleaned up ${cleanedCount} expired sessions`);
    }

    return cleanedCount;
  }

  // ---------------------------------------------------------------------------
  // Storage helpers
  // ---------------------------------------------------------------------------

  private storeLocal(session: StoredSession): void {
    const copy: StoredSession = { ...session };
    this.sessions.set(copy.id, copy);
    this.tokenIndex.set(copy.refreshTokenHash, copy.id);
    if (!this.userSessions.has(copy.userId)) {
      this.userSessions.set(copy.userId, new Set());
    }
    this.userSessions.get(copy.userId)!.add(copy.id);

    if (this.sessions.size > this.MAX_LOCAL_SESSIONS) {
      this.evictLocalOverflow();
    }
  }

  private deleteLocal(sessionId: string, session: StoredSession): void {
    this.sessions.delete(sessionId);
    if (this.tokenIndex.get(session.refreshTokenHash) === sessionId) {
      this.tokenIndex.delete(session.refreshTokenHash);
    }
    const userSessionIds = this.userSessions.get(session.userId);
    if (userSessionIds) {
      userSessionIds.delete(sessionId);
      if (userSessionIds.size === 0) {
        this.userSessions.delete(session.userId);
      }
    }
  }

  private evictLocalOverflow(): void {
    // First evict expired entries
    for (const [sessionId, session] of this.sessions.entries()) {
      if (this.isExpired(session)) {
        this.deleteLocal(sessionId, session);
      }
    }
    // If still over cap, evict oldest non-revoked entries (preserve active tombstones)
    if (this.sessions.size > this.MAX_LOCAL_SESSIONS) {
      for (const [sessionId, session] of this.sessions.entries()) {
        if (this.sessions.size <= this.MAX_LOCAL_SESSIONS) break;
        if (!session.isRevoked) {
          this.deleteLocal(sessionId, session);
        }
      }
    }
  }

  private async persist(session: StoredSession): Promise<void> {
    if (!this.redisService.isEnabled()) return;

    const ttl = Math.max(
      1,
      Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
    );
    const indexTtl = ttl + this.INDEX_TTL_BUFFER_SECONDS;

    await Promise.all([
      this.redisService.set(
        `${this.SESSION_PREFIX}${session.id}`,
        session,
        ttl,
      ),
      this.redisService.set(
        `${this.TOKEN_INDEX_PREFIX}${session.refreshTokenHash}`,
        session.id,
        ttl,
      ),
      this.redisService.sAdd(
        `${this.USER_INDEX_PREFIX}${session.userId}`,
        session.id,
        indexTtl,
      ),
    ]);
  }

  private async loadUserSessions(userId: string): Promise<StoredSession[]> {
    const ids = new Set<string>(this.userSessions.get(userId) ?? []);
    const remoteSet = new Set<string>();

    if (this.redisService.isEnabled()) {
      const remoteIds = await this.redisService.sMembers(
        `${this.USER_INDEX_PREFIX}${userId}`,
      );
      for (const id of remoteIds) {
        ids.add(id);
        remoteSet.add(id);
      }
    }

    const entries = await Promise.all(
      [...ids].map(async (id) => ({
        id,
        session: await this.getSession(id),
      })),
    );

    const result: StoredSession[] = [];
    const staleRemoteIds: string[] = [];

    for (const { id, session } of entries) {
      if (session) {
        this.storeLocal(session);
        result.push(session);
      } else if (remoteSet.has(id)) {
        staleRemoteIds.push(id);
      }
    }

    // Prune expired/missing session IDs from the Redis user index so the set
    // never grows unboundedly over time.
    if (staleRemoteIds.length > 0 && this.redisService.isEnabled()) {
      await Promise.all(
        staleRemoteIds.map((id) =>
          this.redisService.sRem(`${this.USER_INDEX_PREFIX}${userId}`, id),
        ),
      );
    }

    return result;
  }

  private hydrate(raw: SerializedStoredSession): StoredSession {
    return {
      ...raw,
      lastActive: new Date(raw.lastActive),
      createdAt: new Date(raw.createdAt),
      expiresAt: new Date(raw.expiresAt),
    };
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private isExpired(session: StoredSession): boolean {
    return new Date() > session.expiresAt;
  }

  private calculateExpiryDate(): Date {
    const refreshExpiry =
      this.configService.get<string>('JWT_REFRESH_EXPIRATION') || '7d';
    const days = parseInt(refreshExpiry.replace('d', ''), 10) || 7;

    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + days);

    return expiryDate;
  }

  private maskIp(ip: string): string {
    if (ip === 'unknown') return ip;

    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.*.*`;
    }

    return ip.substring(0, Math.min(ip.length, 10)) + '...';
  }
}
