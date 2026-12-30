'use client';

import {
  type ChatSocket,
  ChatThread,
  useMarkRead,
  useStickToEnd,
  useThread,
  useTyping,
  useUploads,
} from '@supportos/chat-client';
import {
  type AgentConversation,
  type Attachment,
  ATTACHMENT_TYPES,
  type ChatMessage,
  type SupportAgent,
} from '@supportos/shared-types';
import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/button';
import { controlClass, FormError } from '@/components/ui/field';
import { api, canRetry, errorMessage } from '@/lib/browser-api';
import { cn } from '@/lib/utils';
import { Presence } from './inbox';

export function Conversation({
  id,
  lastSequence,
  base,
  userId,
  canWrite,
  agents,
  socket,
  connected,
  onChanged,
}: {
  id: string;
  lastSequence?: number;
  base: string;
  userId: string;
  canWrite: boolean;
  agents: SupportAgent[];
  socket: ChatSocket | null;
  connected: boolean;
  onChanged: () => void;
}) {
  const path = `${base}/conversations/${id}`;
  const [thread] = useState(
    () =>
      new ChatThread<AgentConversation>(
        {
          read: (after, limit) => api('GET', `${path}/messages?after=${after}&limit=${limit}`),
          send: (message) => api('POST', `${path}/messages`, message),
          canRetry,
          describe: errorMessage,
        },
        lastSequence,
      ),
  );
  const state = useThread(thread, id, socket, connected);
  const { conversation, messages, pending, offline } = state;
  const { typing, onType } = useTyping(id, 'AGENT', socket, connected, messages);
  const markRead = useCallback(
    // A viewer looking on does not count as the team having read it.
    (sequence: number) => (canWrite ? api('PUT', `${path}/read`, { sequence }) : Promise.resolve()),
    [path, canWrite],
  );
  useMarkRead(state, 'AGENT', markRead);
  const [error, setError] = useState<string>();

  const change = async (action: string, body: object, method: 'PUT' | 'PATCH' = 'PUT') => {
    setError(undefined);
    try {
      await api(method, `${path}${action}`, body);
      await thread.sync();
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  if (!conversation) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {offline ? 'Could not load this conversation. Trying again…' : 'Loading…'}
      </p>
    );
  }
  const assignable = agents.some((a) => a.id === conversation.assignee?.id)
    ? agents
    : [...agents, ...(conversation.assignee ? [{ ...conversation.assignee, online: false }] : [])];

  return (
    <section
      aria-label={`Conversation with ${conversation.customer.name}`}
      className="flex min-w-0 flex-col rounded-lg border border-border bg-card"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 text-sm">
        <Presence online={conversation.customer.online} />
        <h2 className="min-w-24 flex-1 truncate font-medium">{conversation.customer.name}</h2>
        {canWrite && (
          <>
            <select
              aria-label="Assigned to"
              className={cn(controlClass, 'w-44')}
              value={conversation.assignee?.id ?? ''}
              onChange={(e) => void change('/assignee', { assigneeId: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {assignable.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.id === userId ? ' (you)' : a.online ? '' : ' (offline)'}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              onClick={() =>
                void change(
                  '',
                  { status: conversation.status === 'OPEN' ? 'CLOSED' : 'OPEN' },
                  'PATCH',
                )
              }
            >
              {conversation.status === 'OPEN' ? 'Close' : 'Reopen'}
            </Button>
          </>
        )}
        <FormError>{error}</FormError>
      </header>

      <Scroller>
        {thread.hasEarlier && (
          <Button
            variant="outline"
            className="self-center"
            onClick={() =>
              void thread.loadEarlier().catch((reason) => setError(errorMessage(reason)))
            }
          >
            Show earlier messages
          </Button>
        )}
        <ol className="flex flex-col gap-3">
          {messages.map((message) => (
            <Message
              key={message.id}
              message={message}
              base={base}
              seen={
                message.author === 'AGENT' && message.sequence === conversation.customerReadSequence
              }
            />
          ))}
          {pending.map((message) => (
            <li key={message.clientMessageId} className={cn(bubble, bubbleOwn, 'opacity-80')}>
              <p className="whitespace-pre-wrap break-words">{message.body || 'File'}</p>
              {message.error ? (
                <p role="alert" className="flex flex-wrap items-center gap-2 text-xs">
                  Not sent: {message.error}
                  <button
                    className="underline"
                    onClick={() => thread.retry(message.clientMessageId)}
                  >
                    Try again
                  </button>
                  <button
                    className="underline"
                    onClick={() => thread.discard(message.clientMessageId)}
                  >
                    Delete
                  </button>
                </p>
              ) : (
                <p className="text-xs">Sending…</p>
              )}
            </li>
          ))}
        </ol>
      </Scroller>

      <p role="status" className="h-6 px-4 text-xs text-muted-foreground">
        {offline ? 'Connection lost. Trying again…' : typing ? `${typing} is typing…` : ''}
      </p>
      {canWrite && <Composer thread={thread} path={path} onType={onType} />}
    </section>
  );
}

const bubble = 'flex max-w-[85%] flex-col gap-1 rounded-lg px-3 py-2 text-sm';
const bubbleOwn = 'self-end bg-foreground text-background';

function Message({ message, base, seen }: { message: ChatMessage; base: string; seen: boolean }) {
  const own = message.author === 'AGENT';
  return (
    <li className={cn(bubble, own ? bubbleOwn : 'self-start border border-border')}>
      {message.recordedBy && (
        <p className="text-xs opacity-80">
          {own ? message.recordedBy.name : `Recorded by ${message.recordedBy.name}`}
        </p>
      )}
      {message.body && <p className="whitespace-pre-wrap break-words">{message.body}</p>}
      {message.attachments.map((file) => (
        <File key={file.id} file={file} url={`/api${base}/attachments/${file.id}`} />
      ))}
      <p className="text-xs opacity-80">
        {new Date(message.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
        {seen && ' · Seen'}
      </p>
    </li>
  );
}

function File({ file, url }: { file: Attachment; url: string }) {
  if (file.contentType.startsWith('image/')) {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, so not for the image optimizer */}
        <img src={url} alt={file.fileName} className="max-h-60 rounded-md" />
      </a>
    );
  }
  return (
    <a href={url} download={file.fileName} className="break-all underline underline-offset-4">
      {file.fileName}
    </a>
  );
}

function Scroller({ children }: { children: React.ReactNode }) {
  const { box, content, onScroll } = useStickToEnd();
  return (
    <div
      ref={box}
      tabIndex={0}
      role="log"
      aria-label="Messages"
      className="h-[26rem] overflow-y-auto p-4"
      onScroll={onScroll}
    >
      <div ref={content} className="flex flex-col gap-3">
        {children}
      </div>
    </div>
  );
}

function Composer({
  thread,
  path,
  onType,
}: {
  thread: ChatThread<AgentConversation>;
  path: string;
  onType: () => void;
}) {
  const [text, setText] = useState('');
  const files = useUploads(
    (file) => api('POST', `${path}/attachments?fileName=${encodeURIComponent(file.name)}`, file),
    errorMessage,
  );
  const canSend = files.ready && (text.trim() !== '' || files.uploads.length > 0);
  const send = () => {
    if (!canSend) return;
    thread.send(
      text.trim(),
      files.uploads.flatMap((u) => u.attachment?.id ?? []),
    );
    setText('');
    files.clear();
  };

  return (
    <form
      className="flex flex-col gap-2 border-t border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {files.uploads.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {files.uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-2">
              <span className="truncate">{u.name}</span>
              <span className={u.error ? 'text-destructive' : 'text-muted-foreground'}>
                {u.error ?? (u.attachment ? 'Ready' : 'Uploading…')}
              </span>
              <button
                type="button"
                className="underline"
                aria-label={`Remove ${u.name}`}
                onClick={() => files.remove(u.key)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Reply"
          placeholder="Write a reply"
          rows={2}
          maxLength={10_000}
          className={cn(controlClass, 'h-auto flex-1 resize-none py-2')}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onType();
          }}
          onKeyDown={(event) => {
            // isComposing: Enter also confirms a word in Japanese or Chinese input.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }}
        />
        <label className="inline-flex h-10 cursor-pointer items-center rounded-md border border-border px-4 text-sm font-medium focus-within:outline-2 focus-within:outline-ring">
          Attach
          <input
            type="file"
            multiple
            className="sr-only"
            accept={ATTACHMENT_TYPES.join(',')}
            onChange={(event) => {
              files.add(event.target.files ?? []);
              event.target.value = ''; // So the same file can be chosen again.
            }}
          />
        </label>
        <Button type="submit" disabled={!canSend}>
          Send
        </Button>
      </div>
    </form>
  );
}
