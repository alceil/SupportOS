import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { Member } from '@supportos/shared-types';
import { PASSWORD, TestApp, uniqueEmail } from './support.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('Organizations', () => {
  let test: TestApp;
  let owner: Person;
  let org: string;
  beforeAll(async () => {
    test = await TestApp.start();
    owner = await test.signUp();
    org = await test.createOrganization(owner);
  });
  afterAll(() => test.close());

  const invite = (by: Person, email: string, role: string, organizationId = org) =>
    by.browser.post(`/api/organizations/${organizationId}/invitations`).send({ email, role });
  const members = async (organizationId = org) =>
    (await owner.browser.get(`/api/organizations/${organizationId}/members`)).body as Member[];

  it('answers 404 to outsiders on every organization route', async () => {
    const outsider = await test.signUp();
    await test.createOrganization(outsider, 'Elsewhere');
    const operations = (await test.operations({ organizationId: org })).filter((o) =>
      o.path.includes(org),
    );
    expect(operations.length).toBeGreaterThanOrEqual(9);
    for (const { name, method, path } of operations) {
      const response = await outsider.browser[method](path).send({ name: 'x', role: 'OWNER' });
      expect([name, response.status]).toEqual([name, 404]);
    }
    await outsider.browser.get(`/api/organizations/${randomUUID()}`).expect(404);
    await outsider.browser.get('/api/organizations/not-a-uuid').expect(404);
  });

  it('cannot reach another tenant’s member through one’s own organization', async () => {
    const outsider = await test.signUp();
    const elsewhere = await test.createOrganization(outsider, 'Elsewhere');
    const victim = (await members())[0];
    await outsider.browser
      .delete(`/api/organizations/${elsewhere}/members/${victim?.id}`)
      .expect(404);
    expect((await members()).map((m) => m.id)).toContain(victim?.id);
  });

  it('enforces roles, and applies a change to the very next request', async () => {
    const person = await test.addMember(owner, org, 'ADMIN');
    await invite(person, uniqueEmail(), 'AGENT').expect(201);
    await owner.browser
      .patch(`/api/organizations/${org}/members/${person.memberId}`)
      .send({ role: 'AGENT' })
      .expect(204);
    await person.browser.get(`/api/organizations/${org}/members`).expect(200);
    await invite(person, uniqueEmail(), 'VIEWER').expect(403);
    await person.browser.patch(`/api/organizations/${org}`).send({ name: 'Mine' }).expect(403);
    await person.browser.get(`/api/organizations/${org}/audit-log`).expect(403);

    await owner.browser.delete(`/api/organizations/${org}/members/${person.memberId}`).expect(204);
    await person.browser.get(`/api/organizations/${org}`).expect(404);
  });

  it('does not let an admin create, promote to or remove an equal or higher role', async () => {
    const admin = await test.addMember(owner, org, 'ADMIN');
    const ownerMember = (await members()).find((m) => m.userId === owner.id);
    await invite(admin, uniqueEmail(), 'ADMIN').expect(403);
    await invite(admin, uniqueEmail(), 'OWNER').expect(403);
    await admin.browser
      .patch(`/api/organizations/${org}/members/${admin.memberId}`)
      .send({ role: 'OWNER' })
      .expect(403);
    await admin.browser.delete(`/api/organizations/${org}/members/${ownerMember?.id}`).expect(403);
  });

  it('never gives a person the AI agent role', async () => {
    await invite(owner, uniqueEmail(), 'AI_AGENT').expect(400);
  });

  it('keeps at least one owner, even when two demote each other at once', async () => {
    const shared = await test.createOrganization(owner, 'Shared');
    const second = await test.addMember(owner, shared, 'OWNER');
    const first = (await members(shared)).find((m) => m.userId === owner.id);
    const demote = (by: Person, id?: string) =>
      by.browser.patch(`/api/organizations/${shared}/members/${id}`).send({ role: 'AGENT' });

    const results = await Promise.all([demote(owner, second.memberId), demote(second, first?.id)]);
    const statuses = results.map((r) => r.status).sort();
    // The loser is refused as the last owner, or because it had already lost the role.
    expect(statuses[0]).toBe(204);
    expect([403, 409]).toContain(statuses[1]);
    const left = await test.db.asTenant(shared, (tx) =>
      tx.organizationMember.count({ where: { role: 'OWNER' } }),
    );
    expect(left).toBe(1);
  });

  describe('invitations', () => {
    it('lets a new person join with one form, once', async () => {
      const email = uniqueEmail();
      await invite(owner, email, 'AGENT').expect(201);
      const token = test.emailedToken(email);
      const browser = test.browser();
      const preview = await browser.post('/api/invitations/preview').send({ token }).expect(200);
      expect(preview.body).toMatchObject({ email, role: 'AGENT', hasAccount: false });

      const form = { token, name: 'Newcomer', password: PASSWORD };
      await browser.post('/api/invitations/register').send(form).expect(204);
      const me = await browser.get('/api/auth/me').expect(200);
      expect(me.body).toMatchObject({ email, organizations: [{ id: org, role: 'AGENT' }] });
      await test.browser().post('/api/invitations/register').send(form).expect(400);
    });

    it('cannot be used to take over an existing account', async () => {
      const person = await test.signUp();
      await invite(owner, person.email, 'AGENT').expect(201);
      const response = await test
        .browser()
        .post('/api/invitations/register')
        .send({
          token: test.emailedToken(person.email),
          name: 'Mallory',
          password: 'mallory chose this',
        })
        .expect(409);
      expect(response.body).toMatchObject({ code: 'ACCOUNT_EXISTS' });
    });

    it('cannot be accepted by a different person', async () => {
      const email = uniqueEmail();
      await invite(owner, email, 'ADMIN').expect(201);
      const other = await test.signUp();
      await other.browser
        .post('/api/invitations/accept')
        .send({ token: test.emailedToken(email) })
        .expect(403);
    });

    it('stops working when withdrawn or replaced', async () => {
      const email = uniqueEmail();
      const preview = (token: string) =>
        test.browser().post('/api/invitations/preview').send({ token });

      await invite(owner, email, 'AGENT').expect(201);
      const replaced = test.emailedToken(email);
      const latest = await invite(owner, email, 'VIEWER').expect(201);
      const token = test.emailedToken(email);
      await preview(replaced).expect(400);
      await preview(token).expect(200);

      const { id } = latest.body as { id: string };
      await owner.browser.delete(`/api/organizations/${org}/invitations/${id}`).expect(204);
      await preview(token).expect(400);
    });

    it('cannot be redirected to another organization', async () => {
      const email = uniqueEmail();
      await invite(owner, email, 'AGENT').expect(201);
      const secret = test.emailedToken(email).split('.')[1];
      const elsewhere = await test.createOrganization(owner, 'Elsewhere');
      await test
        .browser()
        .post('/api/invitations/preview')
        .send({ token: `${elsewhere}.${secret}` })
        .expect(400);
    });
  });

  it('records changes in the audit log and pages through them', async () => {
    const audited = await test.createOrganization(owner, 'Audited');
    const path = `/api/organizations/${audited}`;
    await owner.browser.patch(path).send({ name: 'Renamed' }).expect(200);
    await invite(owner, uniqueEmail(), 'AGENT', audited).expect(201);

    type Page = { items: { action: string; actorUserId: string }[]; nextCursor: string | null };
    const first = (await owner.browser.get(`${path}/audit-log?limit=2`)).body as Page;
    expect(first.items.map((i) => i.action)).toEqual([
      'invitation.created',
      'organization.updated',
    ]);
    const second = (await owner.browser.get(`${path}/audit-log?limit=2&cursor=${first.nextCursor}`))
      .body as Page;
    expect(second.items.map((i) => i.action)).toEqual(['organization.created']);
    expect(second.nextCursor).toBeNull();
    expect(second.items[0]?.actorUserId).toBe(owner.id);
  });
});
