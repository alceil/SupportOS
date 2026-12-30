import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { CurrentUser, SessionList } from '@supportos/shared-types';
import { hashToken } from '../src/common/tokens.js';
import { type Browser, PASSWORD, TestApp, uniqueEmail } from './support.js';

const refreshCookie = (response: { headers: Record<string, unknown> }) => {
  const cookies = (response.headers['set-cookie'] ?? []) as string[];
  const value = cookies.join(';').match(/supportos_refresh=([^;]+)/)?.[1];
  if (!value) throw new Error('No refresh cookie was set');
  return value;
};

describe('Authentication', () => {
  let test: TestApp;
  beforeAll(async () => {
    test = await TestApp.start();
  });
  afterAll(() => test.close());

  const login = (browser: Browser, email: string, password = PASSWORD) =>
    browser.post('/api/auth/login').send({ email, password });

  it('requires a session on every route that is not deliberately public', async () => {
    const open: string[] = [];
    for (const { name, method, path } of await test.operations()) {
      const response = await test.browser()[method](path).send({});
      if (response.status !== 401) open.push(name);
    }
    expect(open.sort()).toEqual([
      'GET /api/chat/organizations/{id}',
      'GET /health/live',
      'GET /health/ready',
      'POST /api/auth/forgot-password',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'POST /api/auth/register',
      'POST /api/auth/resend-verification',
      'POST /api/auth/reset-password',
      'POST /api/auth/verify-email',
      'POST /api/chat/sessions',
      'POST /api/invitations/preview',
      'POST /api/invitations/register',
    ]);
  });

  describe('registration', () => {
    it('signs in only after the emailed link and the password are both presented', async () => {
      const email = uniqueEmail();
      const browser = test.browser();
      await browser
        .post('/api/auth/register')
        .send({ name: 'Ada', email: email.toUpperCase(), password: PASSWORD })
        .expect(202);
      const early = await login(browser, email).expect(403);
      expect(early.body).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });

      const token = test.emailedToken(email);
      // The mailbox owner cannot be tricked into confirming someone else's password.
      await browser
        .post('/api/auth/verify-email')
        .send({ token, password: 'a guess by the owner' })
        .expect(400);
      await browser.post('/api/auth/verify-email').send({ token, password: PASSWORD }).expect(204);
      const me = await browser.get('/api/auth/me').expect(200);
      expect(me.body).toMatchObject({ email, name: 'Ada', organizations: [] });

      await browser.post('/api/auth/verify-email').send({ token, password: PASSWORD }).expect(400);
    });

    it('answers identically for a taken address and leaves that account alone', async () => {
      const { email } = await test.signUp();
      const response = await test
        .browser()
        .post('/api/auth/register')
        .send({ name: 'Mallory', email, password: 'another long password' })
        .expect(202);
      expect(response.body).toEqual({});
      expect(test.outbox.findLast((m) => m.to === email)?.subject).toMatch(/already have/);
      await login(test.browser(), email).expect(204);
    });

    it('rejects a short password with a message for the field', async () => {
      const response = await test
        .browser()
        .post('/api/auth/register')
        .send({ name: 'Ada', email: uniqueEmail(), password: 'short' })
        .expect(400);
      expect(response.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        issues: [{ path: 'password', message: 'Use at least 12 characters' }],
      });
    });
  });

  describe('login', () => {
    it('gives the same answer for a wrong password and an unknown address', async () => {
      const { email } = await test.signUp();
      const wrong = await login(test.browser(), email, 'not the password').expect(401);
      const unknown = await login(test.browser(), uniqueEmail()).expect(401);
      expect(wrong.body).toEqual(unknown.body);
    });

    it('keeps tokens away from scripts', async () => {
      const { email } = await test.signUp();
      const response = await login(test.browser(), email).expect(204);
      const cookies = response.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(2);
      for (const cookie of cookies) expect(cookie).toMatch(/HttpOnly.*SameSite=Lax/);
    });

    it('stops repeated guesses, without locking the owner out elsewhere', async () => {
      const { email } = await test.signUp();
      const attacker = test.browser();
      for (let i = 0; i < 10; i++) await login(attacker, email, `guess ${i}`).expect(401);
      await login(attacker, email).expect(429);
      await login(test.browser(), email).expect(204);
    });

    it('rejects a request sent from another website', async () => {
      const { browser } = await test.signUp();
      const response = await browser
        .post('/api/organizations')
        .set('Origin', 'https://evil.example')
        .send({ name: 'Forged' })
        .expect(403);
      expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    });
  });

  describe('sessions', () => {
    const refreshWith = (token: string) =>
      test.browser().post('/api/auth/refresh').set('Cookie', `supportos_refresh=${token}`);

    it('rotates the refresh token, and tolerates two tabs refreshing together', async () => {
      const { email } = await test.signUp();
      const first = refreshCookie(await login(test.browser(), email));
      const [a, b] = await Promise.all([refreshWith(first), refreshWith(first)]);
      expect([a.status, b.status]).toEqual([204, 204]);
      expect(new Set([first, refreshCookie(a), refreshCookie(b)]).size).toBe(3);
    });

    it('ends the session when an old refresh token is replayed', async () => {
      const { email } = await test.signUp();
      const stolen = refreshCookie(await login(test.browser(), email));
      const current = refreshCookie(await refreshWith(stolen).expect(204));
      await test.db.refreshToken.update({
        where: { tokenHash: hashToken(stolen) },
        data: { usedAt: new Date(Date.now() - 60_000) },
      });
      await refreshWith(stolen).expect(401);
      await refreshWith(current).expect(401);
    });

    it('makes a copied access token useless as soon as the person signs out', async () => {
      const { browser, email } = await test.signUp();
      const response = await login(browser, email);
      const copied = (response.headers['set-cookie'] as unknown as string[]).join('; ');
      await test.browser().get('/api/auth/me').set('Cookie', copied).expect(200);
      await browser.post('/api/auth/logout').expect(204);
      await test.browser().get('/api/auth/me').set('Cookie', copied).expect(401);
    });

    it('lets people end their own sessions, and nobody else’s', async () => {
      const alice = await test.signUp();
      const bob = await test.signUp();
      const laptop = test.browser();
      await login(laptop, alice.email).expect(204);

      const sessions = (await alice.browser.get('/api/auth/sessions')).body as SessionList;
      expect(sessions).toHaveLength(2);
      const other = sessions.find((s) => !s.current);
      await bob.browser.delete(`/api/auth/sessions/${other?.id}`).expect(404);
      await laptop.get('/api/auth/me').expect(200);
      await alice.browser.delete(`/api/auth/sessions/${other?.id}`).expect(204);
      await laptop.get('/api/auth/me').expect(401);
    });
  });

  describe('password reset', () => {
    it('changes the password once and signs out everywhere', async () => {
      const { browser, email } = await test.signUp();
      await test.browser().post('/api/auth/forgot-password').send({ email }).expect(202);
      const body = { token: test.emailedToken(email), password: 'a brand new password' };
      await test.browser().post('/api/auth/reset-password').send(body).expect(204);

      await browser.get('/api/auth/me').expect(401);
      await login(test.browser(), email).expect(401);
      await login(test.browser(), email, body.password).expect(204);
      await test.browser().post('/api/auth/reset-password').send(body).expect(400);
    });

    it('does not reveal unknown addresses or accept the wrong kind of link', async () => {
      const unknown = uniqueEmail();
      await test.browser().post('/api/auth/forgot-password').send({ email: unknown }).expect(202);
      expect(test.outbox.some((m) => m.to === unknown)).toBe(false);

      const email = uniqueEmail();
      const registration = { name: 'Ada', email, password: PASSWORD };
      await test.browser().post('/api/auth/register').send(registration).expect(202);
      await test
        .browser()
        .post('/api/auth/reset-password')
        .send({ token: test.emailedToken(email), password: PASSWORD })
        .expect(400);
    });
  });

  it('lists only the caller’s organizations', async () => {
    const alice = await test.signUp();
    const bob = await test.signUp();
    await test.createOrganization(alice, 'Alice Ltd');
    const me = (await bob.browser.get('/api/auth/me')).body as CurrentUser;
    expect(me.organizations).toEqual([]);
  });
});
