import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { API_ENV, type ApiEnv } from '../env.js';

export const ACCESS_TOKEN_SECONDS = 10 * 60;
const ISSUER = 'supportos';
const AUDIENCE = 'supportos-dashboard';
const SOCKET_AUDIENCE = 'supportos-socket';
/** Only has to survive the moment between asking for it and connecting. */
const SOCKET_TOKEN_SECONDS = 60;

export interface AccessClaims {
  userId: string;
  sessionId: string;
}

export interface SocketClaims extends AccessClaims {
  organizationId: string;
}

/**
 * Carries identity only. Roles are deliberately absent: they are read from the database
 * on each request, so a demotion takes effect immediately, not when a token expires.
 */
@Injectable()
export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  sign({ userId, sessionId }: AccessClaims): Promise<string> {
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
      .sign(this.key);
  }

  async verify(token: string): Promise<AccessClaims | null> {
    const payload = await this.read(token, AUDIENCE);
    if (typeof payload?.sub !== 'string' || typeof payload.sid !== 'string') return null;
    return { userId: payload.sub, sessionId: payload.sid };
  }

  /**
   * Opens one socket for one organization. Page scripts can read this token, unlike the
   * session cookies, so it lasts a minute and its audience makes it useless for the API.
   */
  signForSocket({ userId, sessionId, organizationId }: SocketClaims): Promise<string> {
    return new SignJWT({ sid: sessionId, org: organizationId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(SOCKET_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${SOCKET_TOKEN_SECONDS}s`)
      .sign(this.key);
  }

  async verifyForSocket(token: string): Promise<SocketClaims | null> {
    const payload = await this.read(token, SOCKET_AUDIENCE);
    if (!payload) return null;
    const { sub, sid, org } = payload;
    if (typeof sub !== 'string' || typeof sid !== 'string' || typeof org !== 'string') return null;
    return { userId: sub, sessionId: sid, organizationId: org };
  }

  private async read(token: string, audience: string) {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        // Pinned, so a token cannot choose a weaker algorithm for itself.
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience,
      });
      return payload;
    } catch {
      return null;
    }
  }
}
