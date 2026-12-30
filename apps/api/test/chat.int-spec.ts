import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { StorageService } from '@supportos/platform';
import type {
  AgentConversation,
  Attachment,
  ChatConversation,
  ChatMessage,
  ClientToServerEvents,
  CustomerConversation,
  ServerToClientEvents,
  SocketAuth,
  SupportAgent,
} from '@supportos/shared-types';
import { io, type Socket } from 'socket.io-client';
import { RealtimeGateway } from '../src/realtime/realtime.gateway.js';
import { type Browser, TestApp } from './support.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
interface Thread<C = ChatConversation> {
  items: ChatMessage[];
  nextCursor: number | null;
  conversation: C;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const message = (body: string, attachmentIds: string[] = []) => ({
  body,
  clientMessageId: randomUUID(),
  attachmentIds,
});

/** A visitor's browser: no cookies, on some other website, holding a customer token. */
class Visitor {
  private constructor(
    private readonly browser: Browser,
    readonly token: string,
  ) {}

  static async start(test: TestApp, organizationId: string, name = 'Vera Visitor') {
    const browser = test.browser().set('Origin', 'https://shop.example');
    const response = await browser.post('/api/chat/sessions').send({ organizationId, name });
    expect(response.status).toBe(201);
    return new Visitor(browser, (response.body as { token: string }).token);
  }

  get = (path: string) => this.browser.get(`/api/chat${path}`).auth(this.token, { type: 'bearer' });
  post = (path: string, body: object) =>
    this.browser.post(`/api/chat${path}`).auth(this.token, { type: 'bearer' }).send(body);
  put = (path: string, body: object) =>
    this.browser.put(`/api/chat${path}`).auth(this.token, { type: 'bearer' }).send(body);
  delete = (path: string) =>
    this.browser.delete(`/api/chat${path}`).auth(this.token, { type: 'bearer' });

  async open(text = 'Hello?') {
    const response = await this.post('/conversations', message(text)).expect(201);
    return (response.body as CustomerConversation).id;
  }
  async thread(id: string, after = 0) {
    const response = await this.get(`/conversations/${id}/messages?after=${after}`).expect(200);
    return response.body as Thread<CustomerConversation>;
  }
  upload(id: string, content: Buffer, fileName = 'photo.png') {
    return this.browser
      .post(`/api/chat/conversations/${id}/attachments`)
      .auth(this.token, { type: 'bearer' })
      .query({ fileName })
      .type('application/octet-stream')
      .send(content);
  }
}

describe('Live chat', () => {
  let test: TestApp;
  /** A second API process, sharing only the database, Redis and storage. */
  let other: TestApp;
  let owner: Person;
  let agent: Person & { memberId: string };
  let org: string;
  const sockets: ClientSocket[] = [];

  beforeAll(async () => {
    [test, other] = await Promise.all([TestApp.start(), TestApp.start()]);
    owner = await test.signUp();
    org = await test.createOrganization(owner);
    agent = await test.addMember(owner, org, 'AGENT');
    await owner.browser.put(at('/chat-settings')).send({ enabled: true }).expect(200);
  });
  afterEach(() => sockets.splice(0).forEach((socket) => socket.disconnect()));
  afterAll(() => Promise.all([test.close(), other.close()]));

  const at = (path: string, organizationId = org) => `/api/organizations/${organizationId}${path}`;
  const load = async (id: string) =>
    (await agent.browser.get(at(`/conversations/${id}`)).expect(200)).body as AgentConversation;

  /** Connects to one API process. Rejects with the server's reason if it is refused. */
  const connect = (auth: SocketAuth | object, to = test, origin?: string) =>
    new Promise<ClientSocket>((resolve, reject) => {
      const socket: ClientSocket = io(to.url, {
        auth,
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        extraHeaders: origin ? { origin } : undefined,
      });
      sockets.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  const socketToken = async (person: Person, organizationId = org) => {
    const response = await person.browser.post(at('/socket-token', organizationId)).expect(201);
    return (response.body as { token: string }).token;
  };
  const connectAgent = async (person: Person = agent, to = test) =>
    connect({ agentToken: await socketToken(person) }, to);
  const join = (socket: ClientSocket, id: string) =>
    new Promise<boolean>((resolve) => socket.emit('join', id, resolve));
  /** Collects events of one type from now on. */
  const record = <E extends keyof ServerToClientEvents>(socket: ClientSocket, name: E) => {
    const events: Parameters<ServerToClientEvents[E]>[0][] = [];
    socket.on(name as string as never, ((event: never) => void events.push(event)) as never);
    return events;
  };
  const until = async (condition: () => boolean | Promise<boolean>) => {
    const deadline = Date.now() + 5_000;
    while (!(await condition())) {
      if (Date.now() > deadline) throw new Error('Timed out');
      await sleep(20);
    }
  };

  describe('customers', () => {
    it('can chat only with organizations that switched it on', async () => {
      const stranger = await test.signUp();
      const closed = await test.createOrganization(stranger);
      const visitor = test.browser();
      for (const organizationId of [closed, randomUUID()]) {
        const refused = await visitor
          .post('/api/chat/sessions')
          .send({ organizationId, name: 'Vera' })
          .expect(403);
        expect(refused.body).toMatchObject({ code: 'CHAT_UNAVAILABLE' });
        await visitor.get(`/api/chat/organizations/${organizationId}`).expect(403);
      }
      await agent.browser.put(at('/chat-settings')).send({ enabled: false }).expect(403);
    });

    it('chat with an agent, each seeing the other’s messages once and in order', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open('My order is late');
      const reply = message('Let me look');
      await agent.browser
        .post(at(`/conversations/${id}/messages`))
        .send(reply)
        .expect(201);
      await visitor.post(`/conversations/${id}/messages`, message('Thanks')).expect(201);

      const seen = await visitor.thread(id);
      expect(seen.items.map((m) => [m.sequence, m.author, m.body])).toEqual([
        [1, 'CUSTOMER', 'My order is late'],
        [2, 'AGENT', 'Let me look'],
        [3, 'CUSTOMER', 'Thanks'],
      ]);
      // The name of the person who answered, but no internal ID.
      expect(seen.items.map((m) => m.recordedBy)).toEqual([null, { name: 'Test Person' }, null]);
      expect(Object.keys(seen.conversation).sort()).toEqual([
        'agentReadSequence',
        'agentsAvailable',
        'customerReadSequence',
        'id',
        'lastMessageSequence',
        'status',
      ]);
      expect((await load(id)).customer).toMatchObject({ name: 'Vera Visitor', online: false });
    });

    it('cannot reach another customer’s conversation in any way', async () => {
      const [victim, attacker] = await Promise.all([
        Visitor.start(test, org),
        Visitor.start(test, org),
      ]);
      const id = await victim.open('Private');
      const file = (await victim.upload(id, PNG).expect(201)).body as Attachment;
      const own = await attacker.open();

      await attacker.get(`/conversations/${id}/messages`).expect(404);
      await attacker.post(`/conversations/${id}/messages`, message('Hi')).expect(404);
      await attacker.put(`/conversations/${id}/read`, { sequence: 1 }).expect(404);
      await attacker.upload(id, PNG).expect(404);
      await attacker.get(`/attachments/${file.id}`).expect(404);
      await attacker.post(`/conversations/${own}/messages`, message('', [file.id])).expect(400);
      const list = (await attacker.get('/conversations').expect(200)).body as { id: string }[];
      expect(list.map((c) => c.id)).toEqual([own]);

      const socket = await connect({ customerToken: attacker.token });
      const changes = record(socket, 'conversation:changed');
      expect(await join(socket, id)).toBe(false);
      await victim.post(`/conversations/${id}/messages`, message('Still private')).expect(201);
      await attacker.post(`/conversations/${own}/messages`, message('Mine')).expect(201);
      await until(() => changes.length > 0);
      expect(changes).toEqual([{ conversationId: own }]);
    });

    it('cannot speak as an agent or use the team’s routes', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      await visitor
        .post(`/conversations/${id}/messages`, { ...message('I am staff'), author: 'AGENT' })
        .expect(201);
      expect((await visitor.thread(id)).items.at(-1)?.author).toBe('CUSTOMER');
      await test
        .browser()
        .get(at('/conversations'))
        .auth(visitor.token, { type: 'bearer' })
        .expect(401);
      // And a team member's cookies mean nothing to the customer routes.
      await agent.browser.get('/api/chat/conversations').expect(401);
    });

    it('lose access when they end the chat or the organization switches it off', async () => {
      const visitor = await Visitor.start(test, org);
      await visitor.delete('/sessions/current').expect(204);
      await visitor.get('/conversations').expect(401);

      const boss = await test.signUp();
      const shop = await test.createOrganization(boss);
      await boss.browser.put(at('/chat-settings', shop)).send({ enabled: true }).expect(200);
      const customer = await Visitor.start(test, shop);
      await boss.browser.put(at('/chat-settings', shop)).send({ enabled: false }).expect(200);
      await customer.get('/conversations').expect(401);
      await boss.browser.put(at('/chat-settings', shop)).send({ enabled: true }).expect(200);
      await customer.get('/conversations').expect(200);
    });

    it('are slowed down when they flood a conversation', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        statuses.push(
          (await visitor.post(`/conversations/${id}/messages`, message('spam'))).status,
        );
      }
      expect(statuses.filter((s) => s === 201)).toHaveLength(29);
      expect(statuses.at(-1)).toBe(429);
    });
  });

  describe('messages', () => {
    it('are saved once however often a send is repeated, even at the same moment', async () => {
      const visitor = await Visitor.start(test, org);
      const first = message('Is anybody there?');
      const starts = await Promise.all(
        Array.from({ length: 4 }, () => visitor.post('/conversations', first).expect(201)),
      );
      const ids = new Set(starts.map((r) => (r.body as { id: string }).id));
      expect(ids.size).toBe(1);

      const [id = ''] = ids;
      const again = message('Hello?');
      await Promise.all(
        Array.from({ length: 4 }, () =>
          visitor.post(`/conversations/${id}/messages`, again).expect(201),
        ),
      );
      expect((await visitor.thread(id)).items.map((m) => m.body)).toEqual([
        'Is anybody there?',
        'Hello?',
      ]);
    });

    it('announce themselves to both sides, on every API process, after being saved', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      // The agent and the customer are connected to different processes.
      const [agentSocket, customerSocket] = await Promise.all([
        connectAgent(agent, other),
        connect({ customerToken: visitor.token }, test),
      ]);
      const atAgent = record(agentSocket, 'conversation:changed');
      const atCustomer = record(customerSocket, 'conversation:changed');

      await visitor.post(`/conversations/${id}/messages`, message('One')).expect(201);
      await until(() => atAgent.length === 1 && atCustomer.length === 1);
      await agent.browser
        .post(at(`/conversations/${id}/messages`))
        .send(message('Two'))
        .expect(201);
      await until(() => atAgent.length === 2 && atCustomer.length === 2);
      // Only a pointer: the text is read over HTTP, where access is checked again.
      expect(atCustomer[1]).toEqual({ conversationId: id });
      expect((await visitor.thread(id, 2)).items.map((m) => m.body)).toEqual(['Two']);
    });

    it('missed while disconnected are found by asking for what came after', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const socket = await connect({ customerToken: visitor.token });
      socket.disconnect();
      for (const body of ['A', 'B', 'C']) {
        await agent.browser
          .post(at(`/conversations/${id}/messages`))
          .send(message(body))
          .expect(201);
      }
      const { items, conversation } = await visitor.thread(id, 1);
      expect(items.map((m) => [m.sequence, m.body])).toEqual([
        [2, 'A'],
        [3, 'B'],
        [4, 'C'],
      ]);
      expect(conversation.lastMessageSequence).toBe(4);
    });

    it('keep working without Redis, on the process that saved them', async () => {
      const isolated = await TestApp.start({ REDIS_URL: 'redis://localhost:1' });
      try {
        const visitor = await Visitor.start(isolated, org);
        const id = await visitor.open();
        const socket = await connect({ customerToken: visitor.token }, isolated);
        const changes = record(socket, 'conversation:changed');
        await visitor.post(`/conversations/${id}/messages`, message('Still here')).expect(201);
        await until(() => changes.length > 0);
        expect((await visitor.thread(id)).items).toHaveLength(2);
      } finally {
        await isolated.close();
      }
    });
  });

  describe('read receipts', () => {
    it('move forward only, and never past the last message', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      await visitor.post(`/conversations/${id}/messages`, message('More')).expect(201);
      const read = (sequence: number) =>
        agent.browser
          .put(at(`/conversations/${id}/read`))
          .send({ sequence })
          .expect(204);

      await read(1);
      expect((await visitor.thread(id)).conversation.agentReadSequence).toBe(1);
      await read(99);
      await read(1);
      const { conversation } = await visitor.thread(id);
      expect(conversation).toMatchObject({ agentReadSequence: 2, customerReadSequence: 0 });
      await visitor.put(`/conversations/${id}/read`, { sequence: 2 }).expect(204);
      expect((await load(id)).customerReadSequence).toBe(2);
    });

    it('are not left by a viewer looking on', async () => {
      const viewer = await test.addMember(owner, org, 'VIEWER');
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      await viewer.browser.get(at(`/conversations/${id}/messages`)).expect(200);
      await viewer.browser
        .put(at(`/conversations/${id}/read`))
        .send({ sequence: 1 })
        .expect(403);
    });
  });

  describe('assignment', () => {
    it('goes to whoever answers first, and can be changed', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      expect((await load(id)).assignee).toBeNull();
      const say = (person: Person) =>
        person.browser
          .post(at(`/conversations/${id}/messages`))
          .send(message('Hi'))
          .expect(201);
      await say(agent);
      await say(owner);
      expect((await load(id)).assignee?.id).toBe(agent.id);

      const assign = (assigneeId: string | null) =>
        agent.browser.put(at(`/conversations/${id}/assignee`)).send({ assigneeId });
      const mine = (assigneeId: string) =>
        owner.browser.get(at('/conversations')).query({ assigneeId });
      const ids = (response: { body: unknown }) =>
        (response.body as { items: { id: string }[] }).items.map((c) => c.id);
      await assign(owner.id).expect(200);
      expect(ids(await mine(owner.id))).toContain(id);
      await assign(null).expect(200);
      expect(ids(await mine('none'))).toContain(id);
      expect(ids(await mine(owner.id))).not.toContain(id);
    });

    it('accepts only people who may reply, and ends when they no longer can', async () => {
      const [viewer, helper] = [
        await test.addMember(owner, org, 'VIEWER'),
        await test.addMember(owner, org, 'AGENT'),
      ];
      const outsider = await test.signUp();
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const assign = (assigneeId: string) =>
        agent.browser.put(at(`/conversations/${id}/assignee`)).send({ assigneeId });
      await assign(viewer.id).expect(409);
      await assign(outsider.id).expect(404);
      await assign(helper.id).expect(200);
      await owner.browser.delete(at(`/members/${helper.memberId}`)).expect(204);
      expect((await load(id)).assignee).toBeNull();
    });
  });

  describe('attachments', () => {
    it('travel with a message and are readable by both sides', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const file = (await visitor.upload(id, PNG, 'Bild (é).png').expect(201)).body as Attachment;
      expect(file).toMatchObject({ contentType: 'image/png', size: PNG.length });
      const send = message('', [file.id]);
      await visitor.post(`/conversations/${id}/messages`, send).expect(201);
      await visitor.post(`/conversations/${id}/messages`, send).expect(201); // A retry.

      const { items } = await visitor.thread(id);
      expect(items).toHaveLength(2);
      expect(items[1]?.attachments).toEqual([file]);
      for (const request of [
        visitor.get(`/attachments/${file.id}`),
        agent.browser.get(at(`/attachments/${file.id}`)),
      ]) {
        const response = await request.expect(200);
        expect(Buffer.compare(response.body as Buffer, PNG)).toBe(0);
        expect(response.headers['content-type']).toBe('image/png');
        expect(response.headers['content-disposition']).toBe(
          "inline; filename*=UTF-8''Bild%20%28%C3%A9%29.png",
        );
        expect(response.headers['content-security-policy']).toContain('sandbox');
        expect(response.headers['x-content-type-options']).toBe('nosniff');
      }
      // A sent file belongs to its message and cannot be sent again elsewhere.
      await visitor.post(`/conversations/${id}/messages`, message('', [file.id])).expect(400);
    });

    it('are checked by content and size, whatever they are called', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const program = Buffer.from('4d5a90000300000004000000ffff0000', 'hex');
      const refused = await visitor.upload(id, program, 'photo.png').expect(415);
      expect(refused.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
      await visitor.upload(id, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])).expect(413);

      const page = Buffer.from('<script>alert(1)</script>');
      const file = (await visitor.upload(id, page, 'page.html').expect(201)).body as Attachment;
      const response = await visitor.get(`/attachments/${file.id}`).expect(200);
      expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(response.headers['content-disposition']).toMatch(/^attachment;/);
    });

    it('chosen by an agent stay hidden from the customer until sent', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const uploaded = await agent.browser
        .post(at(`/conversations/${id}/attachments`))
        .query({ fileName: 'draft.png' })
        .type('application/octet-stream')
        .send(PNG)
        .expect(201);
      const file = uploaded.body as Attachment;
      await visitor.get(`/attachments/${file.id}`).expect(404);
      await visitor.post(`/conversations/${id}/messages`, message('', [file.id])).expect(400);
      // Not even a colleague can send someone else's upload.
      const reply = (person: Person) =>
        person.browser.post(at(`/conversations/${id}/messages`)).send(message('', [file.id]));
      await reply(owner).expect(400);
      await reply(agent).expect(201);
      await visitor.get(`/attachments/${file.id}`).expect(200);
    });

    it('do not take chat down when storage is unavailable', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const storage = test.app.get(StorageService);
      const put = storage.put.bind(storage);
      storage.put = () => Promise.reject(new Error('Storage is down'));
      try {
        await visitor.upload(id, PNG).expect(500);
        await visitor.post(`/conversations/${id}/messages`, message('Never mind')).expect(201);
      } finally {
        storage.put = put;
      }
    });
  });

  describe('sockets', () => {
    it('refuse anyone without a valid token', async () => {
      const accessToken = await socketToken(agent);
      await expect(connect({})).rejects.toThrow('NOT_AUTHENTICATED');
      await expect(connect({ agentToken: 'nonsense' })).rejects.toThrow('NOT_AUTHENTICATED');
      await expect(connect({ customerToken: `${org}.guess` })).rejects.toThrow('NOT_AUTHENTICATED');
      await expect(connect({ customerToken: accessToken })).rejects.toThrow('NOT_AUTHENTICATED');
      // A socket token opens sockets only; it is not a session.
      await test
        .browser()
        .get('/api/auth/me')
        .set('Cookie', `supportos_access=${accessToken}`)
        .expect(401);
      const stranger = await test.signUp();
      await stranger.browser.post(at('/socket-token')).expect(404);
    });

    it('refuse other websites', async () => {
      const auth = { agentToken: await socketToken(agent) };
      await expect(connect(auth, test, 'https://evil.example')).rejects.toThrow();
      await connect(auth, test, 'http://localhost:3400');
    });

    it('never tell one organization about another', async () => {
      const boss = await test.signUp();
      const rival = await test.createOrganization(boss);
      const spy = await connect({ agentToken: await socketToken(boss, rival) });
      const changes = record(spy, 'conversation:changed');
      const presence = record(spy, 'presence');
      const watcher = await connectAgent();
      const seen = record(watcher, 'conversation:changed');

      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      expect(await join(spy, id)).toBe(false);
      await connect({ customerToken: visitor.token });
      await until(() => seen.length > 0);
      await sleep(100);
      expect(changes).toEqual([]);
      expect(presence.filter((p) => p.id !== boss.id)).toEqual([]);
    });

    it('show typing to the other side, but only inside a joined conversation', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const viewer = await test.addMember(owner, org, 'VIEWER');
      const [a, c, v] = await Promise.all([
        connectAgent(agent, other),
        connect({ customerToken: visitor.token }, test),
        connectAgent(viewer, test),
      ]);
      const [atAgent, atCustomer] = [record(a, 'typing'), record(c, 'typing')];
      c.emit('typing', id); // Not joined yet, so ignored.
      expect(await Promise.all([join(a, id), join(c, id), join(v, id)])).toEqual([
        true,
        true,
        true,
      ]);
      v.emit('typing', id); // A viewer cannot reply, so is never "typing".
      c.emit('typing', id);
      a.emit('typing', id);
      await until(() => atAgent.length > 0 && atCustomer.length > 0);
      expect(atAgent).toEqual([{ conversationId: id, author: 'CUSTOMER', name: 'Vera Visitor' }]);
      expect(atCustomer).toEqual([{ conversationId: id, author: 'AGENT', name: 'Test Person' }]);
    });

    it('close when the session behind them ends', async () => {
      const temp = await test.addMember(owner, org, 'AGENT');
      const visitor = await Visitor.start(test, org);
      const [leaving, staying, customer] = await Promise.all([
        connectAgent(temp),
        connectAgent(agent),
        connect({ customerToken: visitor.token }),
      ]);
      await owner.browser.delete(at(`/members/${temp.memberId}`)).expect(204);
      await visitor.delete('/sessions/current').expect(204);
      await test.app.get(RealtimeGateway).checkSockets();
      await until(() => !leaving.connected && !customer.connected);
      expect(staying.connected).toBe(true);
    });

    it('are cut off when they flood the server', async () => {
      const socket = await connectAgent();
      for (let i = 0; i < 400; i++) socket.emit('typing', randomUUID());
      await until(() => !socket.connected);
    });
  });

  describe('presence', () => {
    it('counts a person as online until their last tab closes, on any process', async () => {
      const visitor = await Visitor.start(test, org);
      const id = await visitor.open();
      const online = async () => (await load(id)).customer.online;
      const customerId = (await load(id)).customer.id;
      const watcher = await connectAgent(agent, other);
      const events = record(watcher, 'presence');

      const first = await connect({ customerToken: visitor.token }, test);
      const second = await connect({ customerToken: visitor.token }, other);
      await until(online);
      first.disconnect();
      await sleep(200);
      expect(await online()).toBe(true);
      second.disconnect();
      await until(async () => !(await online()));
      await until(() => events.some((e) => e.id === customerId && !e.online));
      expect(events.filter((e) => e.id === customerId && !e.online)).toHaveLength(1);
    });

    it('tells customers whether someone is ready to answer', async () => {
      const boss = await test.signUp();
      const shop = await test.createOrganization(boss, 'Shop');
      await boss.browser.put(at('/chat-settings', shop)).send({ enabled: true }).expect(200);
      const info = async () =>
        (await test.browser().get(`/api/chat/organizations/${shop}`).expect(200)).body as object;
      expect(await info()).toEqual({ organizationName: 'Shop', agentsAvailable: false });

      const socket = await connect({ agentToken: await socketToken(boss, shop) });
      await until(
        async () =>
          'agentsAvailable' in (await info()) && (await info())['agentsAvailable' as never],
      );
      const events = record(socket, 'presence');
      await boss.browser
        .put(at('/agents/me/availability', shop))
        .send({ acceptsChats: false })
        .expect(204);
      expect(await info()).toMatchObject({ agentsAvailable: false });
      await until(() => events.length > 0);
      const agents = (await boss.browser.get(at('/agents', shop)).expect(200))
        .body as SupportAgent[];
      expect(agents).toEqual([
        { id: boss.id, name: 'Test Person', online: true, acceptsChats: false },
      ]);
    });
  });
});
