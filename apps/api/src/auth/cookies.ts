import type { CookieOptions, Request, Response } from 'express';
import { ACCESS_TOKEN_SECONDS } from './access-token.service.js';
import type { IssuedTokens } from './session.service.js';

export const ACCESS_COOKIE = 'supportos_access';
export const REFRESH_COOKIE = 'supportos_refresh';

/**
 * httpOnly keeps tokens away from page scripts, so an XSS bug cannot steal a session.
 * SameSite=Lax is a first CSRF barrier; OriginGuard is the second.
 */
const options = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure,
  path: '/',
});

export function setSessionCookies(res: Response, tokens: IssuedTokens, secure: boolean): void {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...options(secure),
    // Disappears with the token, which tells the dashboard it is time to refresh.
    maxAge: ACCESS_TOKEN_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...options(secure),
    expires: tokens.sessionExpiresAt,
  });
}

export function clearSessionCookies(res: Response, secure: boolean): void {
  res.clearCookie(ACCESS_COOKIE, options(secure));
  res.clearCookie(REFRESH_COOKIE, options(secure));
}

export function readCookie(req: Request, name: string): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' ? value : undefined;
}
