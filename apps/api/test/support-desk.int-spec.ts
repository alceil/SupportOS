import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { TicketStatus } from '@supportos/shared-types';
import { TestApp } from './support.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
interface Ticket {
  id: string;
  number: number;
  status: TicketStatus;
  priority: string;
  subject: string;
  tags: string[];
  team: { id: string } | null;
  assignee: { id: string } | null;
  mergedInto: { id: string } | null;
  resolvedAt: string | null;
}
interface Event {
  type: string;
  data: Record<string, unknown>;
  actor: { id: string } | null;
}
interface Message {
  id: string;
  sequence: number;
  body: string;
}
interface Page<T> {
  items: T[];
  nextCursor: string | number | null;
}

describe('Support desk', () => {
  let test: TestApp;
  let owner: Person;
  let agent: Person & { memberId: string };
  let org: string;
  beforeAll(async () => {
    test = await TestApp.start();
    owner = await test.signUp();
    org = await test.createOrganization(owner);
    agent = await test.addMember(owner, org, 'AGENT');
  });
  afterAll(() => test.close());

  /** A small client for one organization, acting as one person. */
  const as = (person: Person, organizationId = org) => {
    const at = (path: string) => `/api/organizations/${organizationId}${path}`;
    const { browser } = person;
    const customer = async () =>
      (await browser.post(at('/customers')).send({ name: 'Cleo' }).expect(201)).body as {
        id: string;
      };
    return {
      get: (path: string) => browser.get(at(path)),
      post: (path: string, body: object) => browser.post(at(path)).send(body),
      put: (path: string, body: object) => browser.put(at(path)).send(body),
      patch: (path: string, body: object) => browser.patch(at(path)).send(body),
      delete: (path: string) => browser.delete(at(path)),
      customer,
      ticket: async (fields: object = {}) =>
        (
          await browser
            .post(at('/tickets'))
            .send({
              customerId: (await customer()).id,
              subject: 'Printer on fire',
              description: 'Flames',
              ...fields,
            })
            .expect(201)
        ).body as Ticket,
      conversation: async (customerId: string) =>
        (
          await browser
            .post(at('/conversations'))
            .send({ customerId, message: say('Hello', 'CUSTOMER') })
            .expect(201)
        ).body as { id: string },
      status: (id: string, status: string) =>
        browser.put(at(`/tickets/${id}/status`)).send({ status }),
      load: async (id: string) =>
        (await browser.get(at(`/tickets/${id}`)).expect(200)).body as Ticket,
      events: async (id: string) =>
        ((await browser.get(at(`/tickets/${id}/events`)).expect(200)).body as Page<Event>).items,
      messages: async (id: string, query = '') =>
        (await browser.get(at(`/conversations/${id}/messages${query}`)).expect(200))
          .body as Page<Message>,
    };
  };
  const say = (body: string, author = 'AGENT') => ({
    author,
    body,
    clientMessageId: randomUUID(),
  });
  const outbox = (type: string, ticketId: string) =>
    test.db.asOutboxRelay((tx) =>
      tx.outboxEvent.findMany({
        where: { type, payload: { path: ['ticketId'], equals: ticketId } },
        orderBy: { id: 'asc' },
      }),
    );

  describe('ticket lifecycle', () => {
    it('moves through allowed statuses, recording who did what', async () => {
      const desk = as(agent);
      const { id } = await desk.ticket();
      for (const status of ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED']) {
        await desk.status(id, status).expect(200);
      }
      expect((await desk.load(id)).resolvedAt).not.toBeNull();
      const reopened = (await desk.status(id, 'OPEN').expect(200)).body as Ticket;
      expect(reopened).toMatchObject({ status: 'OPEN', resolvedAt: null });

      const events = await desk.events(id);
      expect(events.map((e) => [e.type, e.data.to])).toEqual([
        ['status_changed', 'OPEN'],
        ['status_changed', 'RESOLVED'],
        ['status_changed', 'WAITING_FOR_CUSTOMER'],
        ['status_changed', 'IN_PROGRESS'],
        ['created', undefined],
      ]);
      expect(events.every((e) => e.actor?.id === agent.id)).toBe(true);
      expect(await outbox('ticket.created', id)).toHaveLength(1);
      expect(await outbox('ticket.status_changed', id)).toHaveLength(4);
    });

    it('refuses a transition that skips a step, and leaves no trace of it', async () => {
      const desk = as(agent);
      const { id } = await desk.ticket();
      const refused = await desk.status(id, 'CLOSED').expect(409);
      expect(refused.body).toMatchObject({ code: 'INVALID_TRANSITION' });
      expect((await desk.load(id)).status).toBe('OPEN');
      expect(await desk.events(id)).toHaveLength(1);
      expect(await outbox('ticket.status_changed', id)).toEqual([]);
    });

    it('treats a closed ticket as final, except for notes', async () => {
      const desk = as(agent);
      const { id } = await desk.ticket();
      await desk.status(id, 'RESOLVED').expect(200);
      await desk.status(id, 'CLOSED').expect(200);
      await desk.status(id, 'OPEN').expect(409);
      await desk.patch(`/tickets/${id}`, { subject: 'New' }).expect(409);
      await desk.post(`/tickets/${id}/tags`, { name: 'late' }).expect(409);
      await desk
        .put(`/tickets/${id}/assignment`, { teamId: null, assigneeId: agent.id })
        .expect(409);
      await desk.post(`/tickets/${id}/notes`, { body: 'Root cause: toast' }).expect(201);
    });

    it('lets only one of two conflicting changes win', async () => {
      const desk = as(agent);
      const { id } = await desk.ticket();
      await desk.status(id, 'RESOLVED').expect(200);
      const results = await Promise.all([desk.status(id, 'CLOSED'), as(owner).status(id, 'OPEN')]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await desk.events(id)).toHaveLength(3);
    });

    it('numbers tickets 1, 2, 3 per organization, even when created together', async () => {
      const fresh = await test.createOrganization(owner, 'Numbers');
      const desk = as(owner, fresh);
      const customerId = (await desk.customer()).id;
      const tickets = await Promise.all(
        Array.from({ length: 8 }, () => desk.ticket({ customerId })),
      );
      expect(tickets.map((t) => t.number).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('records edits, priority, tags and notes in the history', async () => {
      const desk = as(agent);
      const { id } = await desk.ticket({ priority: 'LOW' });
      await desk
        .patch(`/tickets/${id}`, { priority: 'URGENT', subject: 'Still on fire' })
        .expect(200);
      await desk.patch(`/tickets/${id}`, { priority: 'URGENT' }).expect(200);
      await desk.post(`/tickets/${id}/tags`, { name: 'Hardware' }).expect(200);
      const tagged = await desk.post(`/tickets/${id}/tags`, { name: 'hardware' }).expect(200);
      expect((tagged.body as Ticket).tags).toEqual(['hardware']);
      await desk.post(`/tickets/${id}/notes`, { body: 'Customer is calm' }).expect(201);
      await desk.delete(`/tickets/${id}/tags/hardware`).expect(200);
      const events = await desk.events(id);
      // Repeating a change records nothing.
      expect(events.map((e) => e.type)).toEqual([
        'tag_removed',
        'note_added',
        'tag_added',
        'updated',
        'priority_changed',
        'created',
      ]);
      expect(events[3]?.data).toEqual({ previous: { subject: 'Printer on fire' } });
      const notes = (await desk.get(`/tickets/${id}/notes`)).body as Page<{ body: string }>;
      expect(notes.items.map((n) => n.body)).toEqual(['Customer is calm']);
    });

    it('cannot rewrite history, even with a direct query', async () => {
      const { id } = await as(agent).ticket();
      const attempt = test.db.asTenant(org, (tx) =>
        tx.ticketEvent.deleteMany({ where: { ticketId: id } }),
      );
      await expect(attempt).rejects.toThrow(/permission denied/);
    });
  });

  describe('assignment', () => {
    const team = async (name: string = randomUUID()) =>
      (await as(owner).post('/teams', { name }).expect(201)).body as { id: string };

    it('reassigns, keeping one current assignment and the earlier ones', async () => {
      const desk = as(agent);
      const { id: teamId } = await team();
      const { id } = await desk.ticket({ teamId });
      const path = `/tickets/${id}/assignment`;
      await desk.put(path, { teamId, assigneeId: agent.id }).expect(200);
      const last = await desk.put(path, { teamId: null, assigneeId: owner.id }).expect(200);
      expect(last.body).toMatchObject({ team: null, assignee: { id: owner.id } });
      await desk.put(path, { teamId: null, assigneeId: owner.id }).expect(200); // No change.

      const periods = await test.db.asTenant(org, (tx) =>
        tx.ticketAssignment.findMany({ where: { ticketId: id }, orderBy: { id: 'asc' } }),
      );
      expect(periods.map((p) => [p.teamId, p.assigneeId, p.endedAt === null])).toEqual([
        [teamId, null, false],
        [teamId, agent.id, false],
        [null, owner.id, true],
      ]);
      expect(await outbox('ticket.assigned', id)).toHaveLength(3);
    });

    it('refuses people who cannot work on tickets', async () => {
      const desk = as(agent);
      const viewer = await test.addMember(owner, org, 'VIEWER');
      const outsider = await test.signUp();
      const { id } = await desk.ticket();
      const assign = (assigneeId: string) =>
        desk.put(`/tickets/${id}/assignment`, { teamId: null, assigneeId });
      await assign(viewer.id).expect(409);
      await assign(outsider.id).expect(404);
    });

    it('releases unfinished tickets when someone leaves, but keeps who closed the rest', async () => {
      const leaver = await test.addMember(owner, org, 'AGENT');
      const desk = as(owner);
      const { id: teamId } = await team();
      const open = await desk.ticket({ teamId, assigneeId: leaver.id });
      const closed = await desk.ticket({ assigneeId: leaver.id });
      await desk.status(closed.id, 'RESOLVED').expect(200);
      await desk.status(closed.id, 'CLOSED').expect(200);

      await desk.delete(`/members/${leaver.memberId}`).expect(204);
      expect(await desk.load(open.id)).toMatchObject({ assignee: null, team: { id: teamId } });
      expect((await desk.events(open.id))[0]?.type).toBe('assigned');
      expect(await desk.load(closed.id)).toMatchObject({ assignee: { id: leaver.id } });
    });

    it('releases tickets when someone becomes a viewer', async () => {
      const person = await test.addMember(owner, org, 'AGENT');
      const desk = as(owner);
      const { id } = await desk.ticket({ assigneeId: person.id });
      await desk.patch(`/members/${person.memberId}`, { role: 'VIEWER' }).expect(204);
      expect((await desk.load(id)).assignee).toBeNull();
    });

    it('never leaves a ticket with someone removed at the same moment', async () => {
      const desk = as(owner);
      const leaver = await test.addMember(owner, org, 'AGENT');
      const tickets = await Promise.all(Array.from({ length: 5 }, () => desk.ticket()));
      const results = await Promise.all([
        ...tickets.map((t) =>
          desk.put(`/tickets/${t.id}/assignment`, { teamId: null, assigneeId: leaver.id }),
        ),
        desk.delete(`/members/${leaver.memberId}`),
      ]);
      expect(results.at(-1)?.status).toBe(204);
      for (const r of results.slice(0, -1)) expect([200, 404]).toContain(r.status);
      for (const t of tickets) expect((await desk.load(t.id)).assignee).toBeNull();
    });

    it('archives a team, releasing its tickets and freeing its name', async () => {
      const desk = as(owner);
      const { id: teamId } = await team('Billing');
      await desk.post('/teams', { name: 'billing' }).expect(409);
      await desk.post(`/teams/${teamId}/members`, { userId: agent.id }).expect(204);
      const listed = (await desk.get('/teams')).body as { id: string; members: { id: string }[] }[];
      expect(listed.find((t) => t.id === teamId)?.members.map((m) => m.id)).toEqual([agent.id]);
      const { id } = await desk.ticket({ teamId, assigneeId: agent.id });
      await desk.delete(`/teams/${teamId}`).expect(204);
      expect(await desk.load(id)).toMatchObject({ team: null, assignee: { id: agent.id } });
      await desk.put(`/tickets/${id}/assignment`, { teamId, assigneeId: null }).expect(404);
      await desk.post('/teams', { name: 'Billing' }).expect(201);
    });
  });

  describe('merging duplicates', () => {
    it('closes the duplicate and follows later merges to the final ticket', async () => {
      const desk = as(agent);
      const customerId = (await desk.customer()).id;
      const [a, b, c] = [
        await desk.ticket({ customerId }),
        await desk.ticket({ customerId }),
        await desk.ticket({ customerId }),
      ];
      await desk.post(`/tickets/${a.id}/merge`, { intoTicketId: b.id }).expect(200);
      await desk.post(`/tickets/${b.id}/merge`, { intoTicketId: c.id }).expect(200);
      expect(await desk.load(a.id)).toMatchObject({ status: 'CLOSED', mergedInto: { id: c.id } });
      expect((await desk.events(c.id))[0]).toMatchObject({
        type: 'duplicate_merged',
        data: { ticketId: b.id },
      });
      await desk.post(`/tickets/${c.id}/merge`, { intoTicketId: a.id }).expect(409);
    });

    it('refuses itself, and tickets of another customer', async () => {
      const desk = as(agent);
      const [a, b] = [await desk.ticket(), await desk.ticket()];
      await desk.post(`/tickets/${a.id}/merge`, { intoTicketId: a.id }).expect(409);
      await desk.post(`/tickets/${a.id}/merge`, { intoTicketId: b.id }).expect(409);
    });

    it('survives two tickets being merged into each other at once', async () => {
      const desk = as(agent);
      const customerId = (await desk.customer()).id;
      const [a, b] = [await desk.ticket({ customerId }), await desk.ticket({ customerId })];
      const results = await Promise.all([
        desk.post(`/tickets/${a.id}/merge`, { intoTicketId: b.id }),
        desk.post(`/tickets/${b.id}/merge`, { intoTicketId: a.id }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  describe('conversations', () => {
    it('saves a retried message once, and numbers simultaneous ones without gaps', async () => {
      const desk = as(agent);
      const { id } = await desk.conversation((await desk.customer()).id);
      const retried = say('Only once');
      const sends = [retried, retried, say('Two'), say('Three'), retried];
      const results = await Promise.all(
        sends.map((message) => desk.post(`/conversations/${id}/messages`, message)),
      );
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
      const { items } = await desk.messages(id);
      expect(items.map((m) => m.sequence)).toEqual([1, 2, 3, 4]);
      expect(items.filter((m) => m.body === 'Only once')).toHaveLength(1);

      const missed = await desk.messages(id, '?after=2&limit=1');
      expect(missed.items.map((m) => m.sequence)).toEqual([3]);
      expect(missed.nextCursor).toBe(3);
    });

    it('refuses a message ID that was used for something else', async () => {
      const desk = as(agent);
      const { id } = await desk.conversation((await desk.customer()).id);
      const message = say('First');
      await desk.post(`/conversations/${id}/messages`, message).expect(201);
      const reused = { ...message, body: 'Second' };
      await desk.post(`/conversations/${id}/messages`, reused).expect(409);
    });

    it('starts one conversation when the request is sent twice', async () => {
      const desk = as(agent);
      const customerId = (await desk.customer()).id;
      const request = { customerId, message: say('Hi', 'CUSTOMER') };
      const results = await Promise.all([
        desk.post('/conversations', request).expect(201),
        desk.post('/conversations', request).expect(201),
      ]);
      results.push(await desk.post('/conversations', request).expect(201));
      expect(new Set(results.map((r) => (r.body as { id: string }).id)).size).toBe(1);
    });

    it('wakes a waiting or resolved ticket when the customer writes, not when an agent does', async () => {
      const desk = as(agent);
      const customerId = (await desk.customer()).id;
      const { id: conversationId } = await desk.conversation(customerId);
      const { id } = await desk.ticket({ customerId, conversationId });
      const send = (body: string, author: string) =>
        desk.post(`/conversations/${conversationId}/messages`, say(body, author)).expect(201);

      await desk.status(id, 'WAITING_FOR_CUSTOMER').expect(200);
      await send('Any news?', 'AGENT');
      expect((await desk.load(id)).status).toBe('WAITING_FOR_CUSTOMER');
      await send('Here it is', 'CUSTOMER');
      expect((await desk.load(id)).status).toBe('IN_PROGRESS');
      expect((await desk.events(id))[0]).toMatchObject({ type: 'status_changed', actor: null });

      await desk.status(id, 'RESOLVED').expect(200);
      await desk.patch(`/conversations/${conversationId}`, { status: 'CLOSED' }).expect(200);
      await send('Still broken', 'CUSTOMER');
      expect((await desk.load(id)).status).toBe('OPEN');
      const conversation = await desk.get(`/conversations/${conversationId}`);
      expect(conversation.body).toMatchObject({ status: 'OPEN', lastMessageSequence: 4 });
    });

    it('sends a reply about a merged duplicate to the ticket that continues', async () => {
      const desk = as(agent);
      const customerId = (await desk.customer()).id;
      const { id: conversationId } = await desk.conversation(customerId);
      const duplicate = await desk.ticket({ customerId, conversationId });
      const target = await desk.ticket({ customerId });
      await desk.post(`/tickets/${duplicate.id}/merge`, { intoTicketId: target.id }).expect(200);
      await desk.status(target.id, 'RESOLVED').expect(200);
      await desk
        .post(`/conversations/${conversationId}/messages`, say('No, still broken', 'CUSTOMER'))
        .expect(201);
      expect((await desk.load(target.id)).status).toBe('OPEN');
    });

    it('refuses a ticket that links another customer’s conversation', async () => {
      const desk = as(agent);
      const { id: conversationId } = await desk.conversation((await desk.customer()).id);
      const customerId = (await desk.customer()).id;
      const body = { customerId, conversationId, subject: 'x', description: 'x' };
      await desk.post('/tickets', body).expect(404);
    });

    it('lists the most recently active first, page by page', async () => {
      const fresh = await test.createOrganization(owner, 'Inbox');
      const desk = as(owner, fresh);
      const customerId = (await desk.customer()).id;
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.push((await desk.conversation(customerId)).id);
      await desk.post(`/conversations/${ids[0]}/messages`, say('Bump')).expect(201);
      type List = Page<{ id: string }>;
      const first = (await desk.get('/conversations?limit=2').expect(200)).body as List;
      const second = (
        await desk.get(`/conversations?limit=2&cursor=${first.nextCursor}`).expect(200)
      ).body as List;
      expect([...first.items, ...second.items].map((c) => c.id)).toEqual([ids[0], ids[2], ids[1]]);
      expect(second.nextCursor).toBeNull();
      await desk.get('/conversations?cursor=nonsense').expect(400);
    });
  });

  describe('customers', () => {
    it('stores a profile, finds people, and refuses a second record for an email', async () => {
      const desk = as(agent);
      const email = `${randomUUID()}@customer.example`;
      const created = await desk
        .post('/customers', { name: 'Dana', email: email.toUpperCase(), plan: 'Pro' })
        .expect(201);
      const { id } = created.body as { id: string };
      expect(created.body).toMatchObject({ email, plan: 'pro', company: null });
      const updated = await desk.patch(`/customers/${id}`, { company: 'Acme' }).expect(200);
      expect(updated.body).toMatchObject({ name: 'Dana', plan: 'pro', company: 'Acme' });
      const found = await desk.get(`/customers?search=${email.slice(0, 12)}`).expect(200);
      expect((found.body as Page<{ id: string }>).items.map((c) => c.id)).toEqual([id]);
      await desk.post('/customers', { name: 'Again', email }).expect(409);
    });

    it('refuses text the database cannot store', async () => {
      await as(agent).post('/customers', { name: 'a\0b' }).expect(400);
    });
  });

  it('filters and pages the ticket list', async () => {
    const fresh = await test.createOrganization(owner, 'Filters');
    const desk = as(owner, fresh);
    const customerId = (await desk.customer()).id;
    await desk.ticket({ customerId, subject: 'Refund please', priority: 'HIGH' });
    const mine = await desk.ticket({ customerId, assigneeId: owner.id });
    await desk.ticket({ customerId, subject: 'Refund again' });
    await desk.post(`/tickets/${mine.id}/tags`, { name: 'vip' }).expect(200);

    const numbers = async (query: string) => {
      const response = await desk.get(`/tickets?${query}`).expect(200);
      return (response.body as Page<Ticket>).items.map((t) => t.number);
    };
    expect(await numbers('')).toEqual([3, 2, 1]);
    expect(await numbers('limit=2')).toEqual([3, 2]);
    expect(await numbers('limit=2&cursor=2')).toEqual([1]);
    expect(await numbers('assignee=me')).toEqual([2]);
    expect(await numbers('assignee=none&search=refund')).toEqual([3, 1]);
    expect(await numbers('priority=HIGH')).toEqual([1]);
    expect(await numbers('tag=VIP')).toEqual([2]);
    expect(await numbers('search=%233')).toEqual([3]);
    await desk.get('/tickets?status=BOGUS').expect(400);
  });

  describe('permissions and tenants', () => {
    it('lets a viewer read but not change anything', async () => {
      const viewer = as(await test.addMember(owner, org, 'VIEWER'));
      const { id } = await as(agent).ticket();
      await viewer.get(`/tickets/${id}`).expect(200);
      await viewer.status(id, 'RESOLVED').expect(403);
      await viewer.post(`/tickets/${id}/notes`, { body: 'Hi' }).expect(403);
      await viewer.post('/customers', { name: 'X' }).expect(403);
      await as(agent).post('/teams', { name: 'Mine' }).expect(403);
    });

    it('cannot reach or reference another tenant’s records through one’s own', async () => {
      const victim = as(agent);
      const customerId = (await victim.customer()).id;
      const { id: conversationId } = await victim.conversation(customerId);
      const ticket = await victim.ticket({ customerId, conversationId });
      const outsider = await test.signUp();
      const mine = as(outsider, await test.createOrganization(outsider, 'Elsewhere'));
      const own = await mine.ticket();

      await mine.get(`/customers/${customerId}`).expect(404);
      await mine.patch(`/customers/${customerId}`, { name: 'Stolen' }).expect(404);
      await mine.get(`/conversations/${conversationId}`).expect(404);
      await mine.get(`/conversations/${conversationId}/messages`).expect(404);
      await mine.post(`/conversations/${conversationId}/messages`, say('Hi')).expect(404);
      await mine.patch(`/conversations/${conversationId}`, { status: 'CLOSED' }).expect(404);
      for (const path of ['', '/events', '/notes']) {
        await mine.get(`/tickets/${ticket.id}${path}`).expect(404);
      }
      await mine.status(ticket.id, 'RESOLVED').expect(404);
      await mine.patch(`/tickets/${ticket.id}`, { subject: 'x' }).expect(404);
      await mine.post(`/tickets/${ticket.id}/notes`, { body: 'x' }).expect(404);
      await mine.post(`/tickets/${own.id}/merge`, { intoTicketId: ticket.id }).expect(404);
      await mine.post('/tickets', { customerId, subject: 'x', description: 'x' }).expect(404);
      await mine.post('/conversations', { customerId, message: say('x') }).expect(404);
      expect(((await mine.get('/tickets')).body as Page<Ticket>).items).toHaveLength(1);
      expect(await victim.load(ticket.id)).toMatchObject({ status: 'OPEN' });
    });
  });
});
