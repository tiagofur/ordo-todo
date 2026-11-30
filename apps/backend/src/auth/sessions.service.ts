import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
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
interface StoredSession {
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

/**
 * Sessions Service
 *
 * Manages user sessions across multiple devices.
 * Allows users to view and revoke sessions for enhanced security.
 *
 * Storage: Redis write-through con espejo en memoria (mismo patrón que
 * TokenBlacklistService). Antes era solo un Map en memoria sin callers:
 * `GET /sessions` siempre [] y revocar no hacía nada. Ahora login/refresh
 * registran sesión, refresh() la valida y revokeSession la mata de verdad.
 * El espejo en memoria cubre un outage de Redis en la instancia local.
 *
 * @see {@link https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/06-Session_Management_Testing | OWASP Session Management}
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  private readonly sessions: Map<string, StoredSession> = new Map();
  private readonly userSessions: Map<string, Set<string>> = new Map();

  private readonly SESSION_PREFIX = 'session:';
  private readonly TOKEN_INDEX_PREFIX = 'session_token:';
  private readonly USER_INDEX_PREFIX = 'user_sessions:';
  private readonly INDEX_TTL_SECONDS = 8 * 24 * 3600;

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
   * Get session by ID
   */
  async getSession(sessionId: string): Promise<StoredSession | null> {
    const local = this.sessions.get(sessionId);
    if (local) return local;

    const raw = await this.redisService.get<StoredSession>(
      `${this.SESSION_PREFIX}${sessionId}`,
    );
    return raw ? this.hydrate(raw) : null;
  }

  /**
   * Find the session a refresh token belongs to (for rotation metadata).
   */
  async getSessionByRefreshToken(
    refreshToken: string,
  ): Promise<StoredSession | null> {
    const tokenHash = this.hashToken(refreshToken);

    for (const session of this.sessions.values()) {
      if (session.refreshTokenHash === tokenHash) {
        return session;
      }
    }

    const sessionId = await this.redisService.get<string>(
      `${this.TOKEN_INDEX_PREFIX}${tokenHash}`,
    );
    if (!sessionId) return null;
    return this.getSession(sessionId);
  }

  /**
   * Update session's last active timestamp
   */
  async updateSessionActivity(refreshToken: string): Promise<void> {
    const session = await this.getSessionByRefreshToken(refreshToken);
    if (!session || session.isRevoked) return;

    session.lastActive = new Date();
    this.storeLocal(session);
    await this.persist(session);
  }

  /**
   * Revoke a specific session
   */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.getSession(sessionId);

    if (!session || session.userId !== userId) {
      throw new NotFoundException('Session not found');
    }

    session.isRevoked = true;
    this.storeLocal(session);
    await this.persist(session);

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
      session.isRevoked = true;
      this.storeLocal(session);
      await this.persist(session);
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
      session.isRevoked = true;
      this.storeLocal(session);
      await this.persist(session);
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
    const remote = await this.redisService.sMembers(
      `${this.USER_INDEX_PREFIX}${userId}`,
    );
    return remote.length > 0;
  }

  /**
   * Clean up expired and revoked sessions from the local mirror.
   * Redis expira solo por TTL; esto mantiene el espejo acotado.
   */
  async cleanupExpiredSessions(): Promise<number> {
    let cleanedCount = 0;

    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.isRevoked || this.isExpired(session)) {
        this.sessions.delete(sessionId);
        const userSessionIds = this.userSessions.get(session.userId);
        if (userSessionIds) {
          userSessionIds.delete(sessionId);
          if (userSessionIds.size === 0) {
            this.userSessions.delete(session.userId);
          }
        }
        cleanedCount++;
      }
    }

    if (cleanedCount > 0) {
      this.logger.log(`Cleaned up ${cleanedCount} expired/revoked sessions`);
    }

    return cleanedCount;
  }

  // ---------------------------------------------------------------------------
  // Storage helpers
  // ---------------------------------------------------------------------------

  private storeLocal(session: StoredSession): void {
    this.sessions.set(session.id, session);
    if (!this.userSessions.has(session.userId)) {
      this.userSessions.set(session.userId, new Set());
    }
    this.userSessions.get(session.userId)!.add(session.id);
  }

  private async persist(session: StoredSession): Promise<void> {
    const ttl = Math.max(
      1,
      Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
    );
    await this.redisService.set(
      `${this.SESSION_PREFIX}${session.id}`,
      session,
      ttl,
    );
    await this.redisService.set(
      `${this.TOKEN_INDEX_PREFIX}${session.refreshTokenHash}`,
      session.id,
      ttl,
    );
    await this.redisService.sAdd(
      `${this.USER_INDEX_PREFIX}${session.userId}`,
      session.id,
      this.INDEX_TTL_SECONDS,
    );
  }

  private async loadUserSessions(userId: string): Promise<StoredSession[]> {
    const ids = new Set<string>(this.userSessions.get(userId) ?? []);

    const remoteIds = await this.redisService.sMembers(
      `${this.USER_INDEX_PREFIX}${userId}`,
    );
    for (const id of remoteIds) ids.add(id);

    const result: StoredSession[] = [];
    for (const id of ids) {
      const session = await this.getSession(id);
      if (session) {
        this.storeLocal(session);
        result.push(session);
      }
    }
    return result;
  }

  private hydrate(raw: StoredSession): StoredSession {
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
