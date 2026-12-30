import {
  type Attachment,
  type ChatConversation,
  type ChatMessage,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from '@supportos/shared-types';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type ChatSocket, connectChat, OFFLINE_SYNC_MS, SAFETY_SYNC_MS } from './connection.js';
import type { ChatThread, ThreadState } from './thread.js';

/** A socket for as long as the component is on screen. `authenticate` must be stable. */
export function useChatSocket(url: string, authenticate: Parameters<typeof connectChat>[1]) {
  const [socket, setSocket] = useState<ChatSocket | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const opened = connectChat(url, authenticate);
    opened.on('connect', () => setConnected(true));
    opened.on('disconnect', () => setConnected(false));
    setSocket(opened);
    return () => {
      opened.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [url, authenticate]);
  return { socket, connected };
}

/**
 * Runs `sync` whenever something may have been missed: on connecting, on returning to the
 * tab, and regularly, more often while there is no socket.
 */
export function useSync(sync: () => void, connected: boolean): void {
  useEffect(() => {
    sync();
    const timer = setInterval(sync, connected ? SAFETY_SYNC_MS : OFFLINE_SYNC_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', sync);
    };
  }, [sync, connected]);
}

/**
 * Runs a thread while it is on screen and returns what to draw. Without a conversation ID,
 * any change is taken to concern it: a customer's first message has yet to create one.
 */
export function useThread<C extends ChatConversation>(
  thread: ChatThread<C>,
  conversationId: string | null,
  socket: ChatSocket | null,
  connected: boolean,
): ThreadState<C> {
  // Before useSync, whose first read needs a running thread.
  useEffect(() => {
    thread.start();
    return () => thread.stop();
  }, [thread]);
  const wake = useCallback(() => thread.wake(), [thread]);
  useSync(wake, connected);
  useEffect(() => {
    if (!socket) return;
    const onChanged = (event: { conversationId: string }) => {
      if (!conversationId || event.conversationId === conversationId) void thread.sync();
    };
    socket.on('conversation:changed', onChanged);
    return () => void socket.off('conversation:changed', onChanged);
  }, [thread, conversationId, socket]);
  return useSyncExternalStore(thread.subscribe, thread.getState, thread.getState);
}

const TYPING_VISIBLE_MS = 4_000;
const TYPING_INTERVAL_MS = 2_000;

/** Who on the other side is typing, and a function to call on each of our key presses. */
export function useTyping(
  conversationId: string | null,
  self: 'CUSTOMER' | 'AGENT',
  socket: ChatSocket | null,
  connected: boolean,
  messages: ChatMessage[],
) {
  const [notice, setNotice] = useState<{ name: string; after: number } | null>(null);
  const lastSent = useRef(0);
  // A message from the other side ends the notice: that is what they were typing.
  const received = messages.findLast((m) => m.author !== self)?.sequence ?? 0;
  const latest = useRef(received);
  useEffect(() => {
    latest.current = received;
  }, [received]);

  useEffect(() => {
    if (!conversationId || !socket || !connected) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onTyping = (event: { conversationId: string; author: string; name: string }) => {
      if (event.conversationId !== conversationId || event.author === self) return;
      setNotice({ name: event.name, after: latest.current });
      // There is no "stopped" event to lose. The notice simply expires.
      clearTimeout(timer);
      timer = setTimeout(() => setNotice(null), TYPING_VISIBLE_MS);
    };
    // Joined again on every connection: rooms do not survive one.
    socket.emit('join', conversationId, () => undefined);
    socket.on('typing', onTyping);
    return () => {
      clearTimeout(timer);
      setNotice(null);
      socket.off('typing', onTyping);
      socket.emit('leave', conversationId);
    };
  }, [conversationId, self, socket, connected]);

  const onType = useCallback(() => {
    if (!conversationId || !socket?.connected || Date.now() - lastSent.current < TYPING_INTERVAL_MS)
      return;
    lastSent.current = Date.now();
    socket.volatile.emit('typing', conversationId);
  }, [conversationId, socket]);
  return { typing: notice?.after === received ? notice.name : null, onType };
}

/** Tells the server what has been seen, but only while the page is really being looked at. */
export function useMarkRead(
  state: ThreadState<ChatConversation>,
  self: 'CUSTOMER' | 'AGENT',
  markRead: (sequence: number) => Promise<unknown>,
): void {
  const { conversation, messages } = state;
  const last = messages.at(-1)?.sequence ?? 0;
  const read =
    (self === 'AGENT' ? conversation?.agentReadSequence : conversation?.customerReadSequence) ?? 0;
  const unread = conversation !== null && last > read;
  useEffect(() => {
    if (!unread) return;
    const report = () => {
      // If it fails, the next message or visit reports it.
      if (document.visibilityState === 'visible') void markRead(last).catch(() => undefined);
    };
    report();
    document.addEventListener('visibilitychange', report);
    return () => document.removeEventListener('visibilitychange', report);
  }, [unread, last, markRead]);
}

export interface Upload {
  key: string;
  name: string;
  attachment?: Attachment;
  error?: string;
}

/** Files chosen for the next message. Each uploads at once, so sending is instant. */
export function useUploads(
  upload: (file: File) => Promise<Attachment>,
  describe: (error: unknown) => string,
) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const change = (key: string, result: Partial<Upload>) =>
    setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...result } : u)));

  return {
    uploads,
    /** Whether every chosen file is ready to send. */
    ready: uploads.every((u) => u.attachment),
    add(files: Iterable<File>) {
      for (const file of [...files].slice(0, MAX_ATTACHMENTS - uploads.length)) {
        const key = crypto.randomUUID();
        const tooLarge = file.size > MAX_ATTACHMENT_BYTES;
        setUploads((all) => [
          ...all,
          { key, name: file.name, ...(tooLarge && { error: 'Larger than 5 MB' }) },
        ]);
        if (tooLarge) continue;
        upload(file).then(
          (attachment) => change(key, { attachment }),
          (error: unknown) => change(key, { error: describe(error) }),
        );
      }
    },
    remove: (key: string) => setUploads((all) => all.filter((u) => u.key !== key)),
    clear: () => setUploads([]),
  };
}

/**
 * Keeps a scrolling box at its end as it grows, unless the reader has scrolled up. Watches
 * the size of the content, so images that load later count as well.
 */
export function useStickToEnd() {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) box.current?.scrollTo({ top: box.current.scrollHeight });
    });
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);
  const onScroll = () => {
    if (!box.current) return;
    const { scrollHeight, scrollTop, clientHeight } = box.current;
    atEnd.current = scrollHeight - scrollTop - clientHeight < 40;
  };
  return { box, content, onScroll };
}
