import type { ChatConversation, ChatMessage } from '@supportos/shared-types';

export interface ThreadPage<C> {
  items: ChatMessage[];
  nextCursor: number | null;
  /** Null while there is nothing to read yet, before a customer's first message. */
  conversation: C | null;
}

export interface Outgoing {
  clientMessageId: string;
  body: string;
  attachmentIds: string[];
}

/** How a thread reaches the server. The dashboard and the widget use different routes. */
export interface ThreadTransport<C> {
  read: (after: number, limit: number) => Promise<ThreadPage<C>>;
  send: (message: Outgoing) => Promise<unknown>;
  /** Whether sending the same message again could work. True for a lost connection. */
  canRetry: (error: unknown) => boolean;
  describe: (error: unknown) => string;
}

export interface PendingMessage extends Outgoing {
  /** Set when the server refused it. Otherwise it is on its way or waiting to be retried. */
  error?: string;
}

export interface ThreadState<C> {
  /** Null until the first read succeeds. */
  conversation: C | null;
  /** Without gaps, in order. */
  messages: ChatMessage[];
  /** Written here but not yet confirmed as saved. */
  pending: PendingMessage[];
  /** The last read failed. It is being retried. */
  offline: boolean;
}

const PAGE_SIZE = 50;
const RETRY_MS = [1_000, 2_000, 5_000, 10_000];

/**
 * One conversation as shown on screen, kept in step with the server.
 *
 * Everything rests on message numbers having no gaps. To catch up, whatever happened, ask
 * for what comes after the last one held. The same read serves a new message, a
 * reconnection and a missed event, and repeating it is harmless.
 *
 * Sending is the mirror image: a message keeps its ID and is sent until the server answers,
 * and the server saves each ID once. Together: nothing is lost and nothing appears twice.
 */
export class ChatThread<C extends ChatConversation = ChatConversation> {
  private state: ThreadState<C> = { conversation: null, messages: [], pending: [], offline: false };
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private reading?: Promise<void>;
  private readAgain = false;
  private readFailures = 0;
  private sending = false;
  private sendFailures = 0;
  private stopped = false;

  /**
   * `lastSequence` is the newest message known to exist. The thread opens with the page that
   * ends there, instead of reading a long history from its start.
   */
  constructor(
    private readonly transport: ThreadTransport<C>,
    private readonly lastSequence = 0,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): ThreadState<C> => this.state;

  get hasEarlier(): boolean {
    return (this.state.messages[0]?.sequence ?? 1) > 1;
  }

  /** Catches up. Call it whenever something may have changed; extra calls are cheap. */
  sync = (): Promise<void> => {
    if (this.stopped) return Promise.resolve();
    if (this.reading) {
      // The current read may have started before the change, so read once more after it.
      this.readAgain = true;
      return this.reading;
    }
    this.reading = this.catchUp().finally(() => (this.reading = undefined));
    return this.reading;
  };

  async loadEarlier(): Promise<void> {
    const first = this.state.messages[0]?.sequence ?? 1;
    if (first <= 1) return;
    const after = Math.max(0, first - 1 - PAGE_SIZE);
    const { items } = await this.transport.read(after, first - 1 - after);
    // Unless another call got there first.
    if (this.state.messages[0]?.sequence !== first) return;
    this.update({
      messages: [...items.filter((m) => m.sequence < first), ...this.state.messages],
    });
  }

  send(body: string, attachmentIds: string[] = []): void {
    const message = { clientMessageId: crypto.randomUUID(), body, attachmentIds };
    this.update({ pending: [...this.state.pending, message] });
    void this.flush();
  }

  /** Tries again after a refusal, with the same ID. */
  retry(clientMessageId: string): void {
    this.update({
      pending: this.state.pending.map(({ error, ...m }) =>
        m.clientMessageId === clientMessageId || !error ? m : { ...m, error },
      ),
    });
    void this.flush();
  }

  discard(clientMessageId: string): void {
    this.update({
      pending: this.state.pending.filter((m) => m.clientMessageId !== clientMessageId),
    });
  }

  start(): void {
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  /** Call when the connection returns, instead of waiting for the next retry. */
  wake(): void {
    void this.sync();
    void this.flush();
  }

  private async catchUp(): Promise<void> {
    try {
      do {
        this.readAgain = false;
        let more = true;
        while (more) {
          const last = this.state.messages.at(-1)?.sequence;
          const after = last ?? Math.max(0, this.lastSequence - PAGE_SIZE);
          const page = await this.transport.read(after, PAGE_SIZE);
          if (this.stopped) return;
          this.accept(page);
          more = page.nextCursor !== null;
        }
      } while (this.readAgain);
      this.readFailures = 0;
    } catch {
      if (this.stopped) return;
      this.update({ offline: true });
      this.later(this.readFailures++, () => void this.sync());
    }
  }

  private accept({ items, conversation }: ThreadPage<C>): void {
    const last = this.state.messages.at(-1)?.sequence ?? 0;
    const messages = [...this.state.messages, ...items.filter((m) => m.sequence > last)];
    const saved = new Set(items.map((m) => m.clientMessageId));
    const pending = this.state.pending.some((m) => saved.has(m.clientMessageId))
      ? this.state.pending.filter((m) => !saved.has(m.clientMessageId))
      : this.state.pending;
    this.update({ messages, conversation, pending, offline: false });
  }

  /** One at a time, so messages are saved in the order they were written. */
  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      for (;;) {
        const next = this.state.pending.find((m) => !m.error);
        if (!next || this.stopped) return;
        const { clientMessageId, body, attachmentIds } = next;
        try {
          await this.transport.send({ clientMessageId, body, attachmentIds });
          this.sendFailures = 0;
          // It is saved. Reading shows it in its place, after anything that came before it.
          await this.sync();
          // Reading failed, but this message must not be sent again or shown as unsent.
          await this.settled(clientMessageId);
        } catch (error) {
          if (this.stopped) return;
          if (this.transport.canRetry(error)) {
            this.later(this.sendFailures++, () => void this.flush());
            return;
          }
          this.update({
            pending: this.state.pending.map((m) =>
              m.clientMessageId === clientMessageId
                ? { ...m, error: this.transport.describe(error) }
                : m,
            ),
          });
        }
      }
    } finally {
      this.sending = false;
    }
  }

  /** Resolves once a saved message has been read back. */
  private settled(clientMessageId: string): Promise<void> {
    const isPending = () => this.state.pending.some((m) => m.clientMessageId === clientMessageId);
    if (!isPending()) return Promise.resolve();
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (isPending()) return;
        unsubscribe();
        resolve();
      });
    });
  }

  private later(failures: number, work: () => void): void {
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? 1_000;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      work();
    }, delay);
    this.timers.add(timer);
  }

  private update(change: Partial<ThreadState<C>>): void {
    this.state = { ...this.state, ...change };
    for (const listener of [...this.listeners]) listener();
  }
}
