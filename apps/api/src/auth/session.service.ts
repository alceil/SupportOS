import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService, type Transaction } from '@supportos/database';
import type { SessionList } from '@supportos/shared-types';
import { AuditService } from '../audit/audit.service.js';
import { createToken, hashToken } from '../common/tokens.js';
import { type AccessClaims, AccessTokenService } from './access-token.service.js';

export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** How long a used refresh token is still honoured. See `refresh`. */
const REUSE_GRACE_MS = 10_000;

export interface ClientInfo {
  ipAddress?: string;
  userAgent?: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  /** The session's fixed end. Refreshing does not extend it. */
  sessionExpiresAt: Date;
}

const sessionEnded = () =>
  new UnauthorizedException({ code: 'SESSION_ENDED', message: 'Sign in to continue.' });

@Injectable()
export class SessionService {
  constructor(
    private readonly db: PrismaService,
    private readonly accessTokens: AccessTokenService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, client: ClientInfo): Promise<IssuedTokens> {
    const refreshToken = createToken();
    const session = await this.db.asUser(userId, async (tx) => {
      const created = await tx.session.create({
        data: {
          userId,
          ipAddress: client.ipAddress,
          userAgent: client.userAgent?.slice(0, 300),
          expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
          refreshTokens: { create: { tokenHash: hashToken(refreshToken) } },
        },
      });
      await this.audit.record(tx, {
        action: 'session.created',
        actorUserId: userId,
        targetId: created.id,
        ipAddress: client.ipAddress,
      });
      return created;
    });
    return this.issue(userId, session, refreshToken);
  }

  /**
   * Exchanges a refresh token for a new pair. Each works once, so if a stolen token and
   * the original are both used, the second use exposes the theft and ends the session.
   *
   * Browsers do send the same token twice legitimately: two tabs can refresh at the same
   * moment. Reuse within a few seconds is therefore allowed, which leaves a thief the
   * same few seconds. Without the grace period, people would be signed out at random.
   */
  async refresh(presented: string, client: ClientInfo): Promise<IssuedTokens> {
    const found = await this.db.refreshToken.findUnique({
      where: { tokenHash: hashToken(presented) },
      include: { session: true },
    });
    if (!found || !this.isActive(found.session)) throw sessionEnded();
    const { session } = found;

    const now = new Date();
    // Conditional update: of several simultaneous requests, exactly one claims the token.
    const claimed = await this.db.refreshToken.updateMany({
      where: { id: found.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      const { usedAt } = await this.db.refreshToken.findUniqueOrThrow({ where: { id: found.id } });
      if (!usedAt || now.getTime() - usedAt.getTime() > REUSE_GRACE_MS) {
        await this.db.asUser(session.userId, async (tx) => {
          await this.revoke(tx, session.userId, [session.id]);
          await this.audit.record(tx, {
            action: 'session.refresh_token_reused',
            actorUserId: session.userId,
            targetId: session.id,
            ipAddress: client.ipAddress,
          });
        });
        throw sessionEnded();
      }
    }

    const refreshToken = createToken();
    await this.db.session.update({
      where: { id: session.id },
      data: {
        lastUsedAt: now,
        ipAddress: client.ipAddress,
        refreshTokens: { create: { tokenHash: hashToken(refreshToken) } },
      },
    });
    return this.issue(session.userId, session, refreshToken);
  }

  /** The signed-in person behind an access token, or null if the session has ended. */
  async authenticate(accessToken: string) {
    const claims = await this.accessTokens.verify(accessToken);
    return claims && this.find(claims);
  }

  /** The person whose session this is, or null if it has ended. */
  async find(claims: AccessClaims) {
    const session = await this.db.session.findUnique({
      where: { id: claims.sessionId, userId: claims.userId },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
    return session && this.isActive(session) ? { sessionId: session.id, ...session.user } : null;
  }

  async list(userId: string, currentSessionId: string): Promise<SessionList> {
    const sessions = await this.db.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
      take: 100,
    });
    return sessions.map((s) => ({
      id: s.id,
      current: s.id === currentSessionId,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      lastUsedAt: s.lastUsedAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
    }));
  }

  /** Ends the given sessions. Returns how many were active and belonged to the user. */
  async end(userId: string, sessionIds: string[]): Promise<number> {
    return this.db.asUser(userId, async (tx) => {
      const count = await this.revoke(tx, userId, sessionIds);
      if (count > 0) {
        await this.audit.record(tx, {
          action: 'session.revoked',
          actorUserId: userId,
          metadata: { sessionIds },
        });
      }
      return count;
    });
  }

  async endByRefreshToken(presented: string): Promise<void> {
    const found = await this.db.refreshToken.findUnique({
      where: { tokenHash: hashToken(presented) },
      include: { session: true },
    });
    if (found) await this.end(found.session.userId, [found.session.id]);
  }

  /** Without `sessionIds`, revokes every session the user has. */
  async revoke(tx: Transaction, userId: string, sessionIds?: string[]): Promise<number> {
    const { count } = await tx.session.updateMany({
      where: { userId, revokedAt: null, ...(sessionIds && { id: { in: sessionIds } }) },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  private isActive(session: { revokedAt: Date | null; expiresAt: Date }): boolean {
    return session.revokedAt === null && session.expiresAt > new Date();
  }

  private async issue(
    userId: string,
    session: { id: string; expiresAt: Date },
    refreshToken: string,
  ): Promise<IssuedTokens> {
    const accessToken = await this.accessTokens.sign({ userId, sessionId: session.id });
    return { accessToken, refreshToken, sessionExpiresAt: session.expiresAt };
  }
}
