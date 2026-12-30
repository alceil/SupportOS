'use client';

import { useChatSocket, useSync } from '@supportos/chat-client';
import type { AgentConversation, SupportAgent } from '@supportos/shared-types';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { controlClass, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { cn } from '@/lib/utils';
import { Conversation } from './conversation';

type Filter = 'open' | 'mine' | 'unassigned' | 'closed';
const FILTERS: Record<Filter, string> = {
  open: 'Open',
  mine: 'Assigned to me',
  unassigned: 'Unassigned',
  closed: 'Closed',
};
/** Reload the list at most this often, however busy the organization is. */
const RELOAD_MS = 500;

export function Inbox({
  base,
  socketUrl,
  userId,
  canWrite,
  initialConversations,
  initialAgents,
}: {
  base: string;
  socketUrl: string;
  userId: string;
  canWrite: boolean;
  initialConversations: AgentConversation[];
  initialAgents: SupportAgent[];
}) {
  const [filter, setFilter] = useState<Filter>('open');
  const [conversations, setConversations] = useState(initialConversations);
  const [agents, setAgents] = useState(initialAgents);
  const [error, setError] = useState<string>();
  const selected = useSearchParams().get('conversation');

  const authenticate = useCallback(async () => {
    const { token } = await api<{ token: string }>('POST', `${base}/socket-token`);
    return { agentToken: token };
  }, [base]);
  const { socket, connected } = useChatSocket(socketUrl, authenticate);

  const query = useMemo(() => {
    const status = filter === 'closed' ? 'CLOSED' : 'OPEN';
    const assignee = { mine: userId, unassigned: 'none', open: '', closed: '' }[filter];
    return `status=${status}&limit=50${assignee && `&assigneeId=${assignee}`}`;
  }, [filter, userId]);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const [page, team] = await Promise.all([
        api<{ items: AgentConversation[] }>('GET', `${base}/conversations?${query}`),
        api<SupportAgent[]>('GET', `${base}/agents`),
      ]);
      if (request !== latest.current) return; // A newer answer is on its way.
      setConversations(page.items);
      setAgents(team);
      setError(undefined);
    } catch (reason) {
      if (request === latest.current) setError(errorMessage(reason));
    }
  }, [base, query]);
  const reload = useCallback(() => void load(), [load]);
  useSync(reload, connected);

  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        reload();
      }, RELOAD_MS);
    };
    socket.on('conversation:changed', soon);
    socket.on('presence', soon);
    return () => {
      clearTimeout(timer);
      socket.off('conversation:changed', soon);
      socket.off('presence', soon);
    };
  }, [socket, reload]);

  const me = agents.find((a) => a.id === userId);
  const setAvailable = async (acceptsChats: boolean) => {
    try {
      await api('PUT', `${base}/agents/me/availability`, { acceptsChats });
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
        <div className="flex items-center gap-4 text-sm">
          <span role="status" className="text-muted-foreground">
            {connected ? 'Live' : 'Connecting…'}
          </span>
          {me && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={me.acceptsChats}
                onChange={(event) => void setAvailable(event.target.checked)}
              />
              Available for chats
            </label>
          )}
        </div>
      </div>
      <FormError>{error}</FormError>
      <div className="grid gap-4 md:grid-cols-[17rem_1fr]">
        <section aria-label="Conversations" className="flex min-w-0 flex-col gap-3">
          <select
            aria-label="Show"
            className={controlClass}
            value={filter}
            onChange={(event) => setFilter(event.target.value as Filter)}
          >
            {Object.entries(FILTERS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {conversations.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">No conversations here.</p>
          ) : (
            <ul className="max-h-[32rem] divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
              {conversations.map((c) => (
                <li key={c.id}>
                  <Preview conversation={c} selected={c.id === selected} />
                </li>
              ))}
            </ul>
          )}
        </section>
        {selected ? (
          <Conversation
            key={selected}
            id={selected}
            lastSequence={conversations.find((c) => c.id === selected)?.lastMessageSequence}
            base={base}
            userId={userId}
            canWrite={canWrite}
            agents={agents}
            socket={socket}
            connected={connected}
            onChanged={reload}
          />
        ) : (
          <p className="grid min-h-60 place-items-center rounded-lg border border-border text-sm text-muted-foreground">
            Choose a conversation.
          </p>
        )}
      </div>
    </>
  );
}

function Preview({
  conversation: c,
  selected,
}: {
  conversation: AgentConversation;
  selected: boolean;
}) {
  const unread = c.lastMessageSequence > c.agentReadSequence;
  return (
    <Button
      variant="ghost"
      aria-current={selected ? 'true' : undefined}
      className="flex h-auto w-full flex-col items-stretch gap-1 px-4 py-3 text-left font-normal"
      // Changes the address without asking the server for the page again.
      onClick={() => window.history.pushState(null, '', `?conversation=${c.id}`)}
    >
      <span className="flex items-center gap-2">
        <Presence online={c.customer.online} />
        <span className={cn('truncate', unread && 'font-semibold')}>{c.customer.name}</span>
        {unread && <span className="ml-auto text-xs font-semibold text-success">New</span>}
      </span>
      <span className="truncate text-muted-foreground">
        {c.lastMessage?.author === 'AGENT' && 'Team: '}
        {c.lastMessage?.body || 'Sent a file'}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {c.assignee ? `Assigned to ${c.assignee.name}` : 'Unassigned'}
      </span>
    </Button>
  );
}

export function Presence({ online }: { online: boolean }) {
  return (
    <span
      role="img"
      aria-label={online ? 'Online' : 'Offline'}
      className={cn(
        'size-2 shrink-0 rounded-full border',
        online ? 'border-success bg-success' : 'border-muted-foreground',
      )}
    />
  );
}
