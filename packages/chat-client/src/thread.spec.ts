import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ChatConversation, ChatMessage } from '@supportos/shared-types';
import { ChatThread, type Outgoing, type ThreadPage } from './thread.js';

class Refused extends Error {}

/** Behaves like the real API: numbers messages without gaps and saves each ID once. */
class FakeServer {
  readonly saved: ChatMessage[] = [];
  /** Runs around each request. Throwing `before` loses the request; `after`, the answer. */
  before: () => Promise<void> | void = () => undefined;
  after: () => Promise<void> | void = () => undefined;
  requests = 0;

  write(body: string, clientMessageId: string = crypto.randomUUID()): ChatMessage {
    const earlier = this.saved.find((m) => m.clientMessageId === clientMessageId);
    if (earlier) return earlier;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      sequence: this.saved.length + 1,
      author: 'AGENT',
      body,
      clientMessageId,
      createdAt: new Date().toISOString(),
      recordedBy: null,
      attachments: [],
    };
    this.saved.push(message);
    return message;
  }

  read = async (after: number, limit: number): Promise<ThreadPage<ChatConversation>> => {
    this.requests++;
    await this.before();
    const rest = this.saved.slice(after);
    const items = rest.slice(0, limit);
    const page = {
      items,
      nextCursor: rest.length > limit ? (items.at(-1)?.sequence ?? null) : null,
      conversation: {
        id: 'c',
        status: 'OPEN' as const,
        lastMessageSequence: this.saved.length,
        customerReadSequence: 0,
        agentReadSequence: 0,
      },
    };
    await this.after();
    return page;
  };

  send = async ({ body, clientMessageId }: Outgoing): Promise<ChatMessage> => {
    this.requests++;
    await this.before();
    if (body === 'forbidden') throw new Refused('Not allowed');
    const message = this.write(body, clientMessageId);
    await this.after();
    return message;
  };

  canRetry = (error: unknown) => !(error instanceof Refused);
  describe = (error: unknown) => (error as Error).message;
}

const lost = () => {
  throw new Error('Connection lost');
};
const fine = () => undefined;

describe('ChatThread', () => {
  let server: FakeServer;
  let thread: ChatThread;
  const bodies = () => thread.getState().messages.map((m) => m.body);
  beforeEach(() => {
    jest.useFakeTimers();
    server = new FakeServer();
    thread = new ChatThread(server);
  });
  afterEach(() => {
    thread.stop();
    jest.useRealTimers();
  });

  it('shows everything missed during a disconnection, once and in order', async () => {
    server.write('1');
    await thread.sync();
    for (let i = 2; i <= 130; i++) server.write(String(i)); // More than two pages.
    // A burst of events on reconnecting: each asks for a sync.
    await Promise.all([thread.sync(), thread.sync(), thread.sync()]);
    expect(bodies()).toEqual(Array.from({ length: 130 }, (_, i) => String(i + 1)));
  });

  it('does not miss a message that arrives while it is reading', async () => {
    server.write('1');
    server.after = () => {
      server.after = fine;
      server.write('2'); // Too late for the page already read.
      void thread.sync(); // The event that announces it.
    };
    await thread.sync();
    expect(bodies()).toEqual(['1', '2']);
  });

  it('sends a message again until it is saved, and saves it once', async () => {
    let attempts = 0;
    server.after = () => {
      // Saved, but the answer is lost twice: the case that creates duplicates.
      if (++attempts <= 2) lost();
    };
    thread.send('Hello');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(server.saved.map((m) => m.body)).toEqual(['Hello']);
    expect(bodies()).toEqual(['Hello']);
    expect(thread.getState().pending).toEqual([]);
  });

  it('keeps messages in the order written through an outage', async () => {
    server.before = lost;
    for (const body of ['a', 'b', 'c']) thread.send(body);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(thread.getState().pending.map((m) => m.body)).toEqual(['a', 'b', 'c']);
    server.before = fine;
    server.write('from the other side');
    await jest.advanceTimersByTimeAsync(20_000);
    expect(bodies()).toEqual(['from the other side', 'a', 'b', 'c']);
    expect(thread.getState()).toMatchObject({ pending: [], offline: false });
  });

  it('never loses or repeats anything on a connection that fails at random', async () => {
    // A fixed sequence, so a failure can be reproduced.
    let seed = 7;
    const unlucky = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      if (seed / 2_147_483_648 < 0.4) lost();
    };
    server.before = server.after = unlucky;
    for (let i = 0; i < 40; i++) {
      thread.send(`mine ${i}`);
      server.write(`theirs ${i}`);
      if (i % 3 === 0) void thread.sync();
      await jest.advanceTimersByTimeAsync(500);
    }
    server.before = server.after = fine;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(server.saved).toHaveLength(80);
    expect(thread.getState().messages).toEqual(server.saved);
    expect(server.saved.map((m) => m.body).filter((b) => b.startsWith('mine'))).toEqual(
      Array.from({ length: 40 }, (_, i) => `mine ${i}`),
    );
    expect(thread.getState().pending).toEqual([]);
  });

  it('reports a refusal, goes on with the rest, and can discard it', async () => {
    thread.send('forbidden');
    thread.send('fine');
    await jest.advanceTimersByTimeAsync(100);
    expect(bodies()).toEqual(['fine']);
    const [refused] = thread.getState().pending;
    expect(refused).toMatchObject({ body: 'forbidden', error: 'Not allowed' });
    thread.discard(refused?.clientMessageId ?? '');
    expect(thread.getState().pending).toEqual([]);
  });

  it('opens a long conversation at its end and loads earlier pages on request', async () => {
    for (let i = 1; i <= 120; i++) server.write(String(i));
    thread = new ChatThread(server, 120);
    await thread.sync();
    expect([bodies()[0], bodies().length]).toEqual(['71', 50]);
    await Promise.all([thread.loadEarlier(), thread.loadEarlier()]);
    expect([bodies()[0], bodies().length]).toEqual(['21', 100]);
    await thread.loadEarlier();
    expect(bodies()).toEqual(server.saved.map((m) => m.body));
    expect(thread.hasEarlier).toBe(false);
  });

  it('stops asking once it is closed', async () => {
    server.before = lost;
    await thread.sync();
    thread.stop();
    const { requests } = server;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(server.requests).toBe(requests);
  });
});
