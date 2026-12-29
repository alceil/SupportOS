import { describe, expect, it } from '@jest/globals';
import { SignJWT, UnsecuredJWT } from 'jose';
import type { ApiEnv } from '../env.js';
import { AccessTokenService } from './access-token.service.js';

const secret = 'a'.repeat(32);
const service = new AccessTokenService({ JWT_SECRET: secret } as ApiEnv);
const claims = { userId: 'user-1', sessionId: 'session-1' };

const signed = (overrides: { audience?: string; expires?: string; key?: string }) =>
  new SignJWT({ sid: 'session-1' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setIssuer('supportos')
    .setAudience(overrides.audience ?? 'supportos-dashboard')
    .setIssuedAt()
    .setExpirationTime(overrides.expires ?? '5m')
    .sign(new TextEncoder().encode(overrides.key ?? secret));

describe('AccessTokenService', () => {
  it('round-trips its claims', async () => {
    expect(await service.verify(await service.sign(claims))).toEqual(claims);
    expect(await service.verify(await signed({}))).toEqual(claims);
  });

  it.each([
    ['another key', { key: 'b'.repeat(32) }],
    ['another audience', { audience: 'supportos-widget' }],
    ['an expired token', { expires: '-1m' }],
  ])('rejects %s', async (_, overrides) => {
    expect(await service.verify(await signed(overrides))).toBeNull();
  });

  it('rejects an unsigned token', async () => {
    const token = new UnsecuredJWT({ sid: 'session-1' })
      .setSubject('user-1')
      .setIssuer('supportos')
      .setAudience('supportos-dashboard')
      .setExpirationTime('5m')
      .encode();
    expect(await service.verify(token)).toBeNull();
  });
});
