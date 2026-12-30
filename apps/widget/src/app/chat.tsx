'use client';

import {
  type ChatThread,
  useChatSocket,
  useMarkRead,
  useStickToEnd,
  useThread,
  useTyping,
  useUploads,
} from '@supportos/chat-client';
import {
  type Attachment,
  ATTACHMENT_TYPES,
  type ChatInfo,
  type CustomerConversation,
} from '@supportos/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { type ChatApi, errorMessage } from '@/lib/chat-api';
import { availability } from './widget';

export function Chat({
  api,
  info,
  thread,
  onEnd,
}: {
  api: ChatApi;
  info: ChatInfo;
  thread: ChatThread<CustomerConversation>;
  onEnd: () => Promise<void>;
}) {
  const authenticate = useCallback(
    () => Promise.resolve({ customerToken: api.token ?? '' }),
    [api],
  );
  const { socket, connected } = useChatSocket(api.url, authenticate);
  // Unknown until the first message creates the conversation.
  const [id, setId] = useState<string | null>(null);
  const state = useThread(thread, id, socket, connected);
  const { conversation, messages, pending, offline } = state;
  if (conversation && conversation.id !== id) setId(conversation.id);
  const { typing, onType } = useTyping(id, 'CUSTOMER', socket, connected, messages);
  const markRead = useCallback(
    (sequence: number) => (id ? api.markRead(id, sequence) : Promise.resolve()),
    [api, id],
  );
  useMarkRead(state, 'CUSTOMER', markRead);
  const [error, setError] = useState<string>();
  const [ending, setEnding] = useState(false);

  const { box, content, onScroll } = useStickToEnd();

  const report = (reason: unknown) => setError(errorMessage(reason));
  const seen = messages.findLast((m) => m.author === 'CUSTOMER');

  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col text-sm">
      <header className="flex items-start gap-3 border-b border-current/15 px-4 py-3">
        <div className="flex-1">
          <h1 className="font-semibold">{info.organizationName}</h1>
          <p className="opacity-75">
            {availability(conversation?.agentsAvailable ?? info.agentsAvailable)}
          </p>
        </div>
        {ending ? (
          <span className="flex gap-3">
            <button className="underline" onClick={() => void onEnd().catch(report)}>
              Leave this chat
            </button>
            <button className="underline" onClick={() => setEnding(false)}>
              Stay
            </button>
          </span>
        ) : (
          <button className="underline" onClick={() => setEnding(true)}>
            End chat
          </button>
        )}
      </header>

      <div
        ref={box}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        className="flex-1 overflow-y-auto p-4"
        onScroll={onScroll}
      >
        <div ref={content} className="flex flex-col gap-3">
          {thread.hasEarlier && (
            <button className="underline" onClick={() => void thread.loadEarlier().catch(report)}>
              Show earlier messages
            </button>
          )}
          <ol className="flex flex-col gap-3">
            {messages.map((message) => (
              <li key={message.id} className={message.author === 'CUSTOMER' ? own : theirs}>
                {message.recordedBy && (
                  <p className="text-xs opacity-80">{message.recordedBy.name}</p>
                )}
                {message.body && <p className="whitespace-pre-wrap break-words">{message.body}</p>}
                {message.attachments.map((file) => (
                  <File key={file.id} api={api} file={file} />
                ))}
                {message === seen && conversation && (
                  <p className="text-xs opacity-80">
                    {conversation.agentReadSequence >= message.sequence ? 'Seen' : 'Sent'}
                  </p>
                )}
              </li>
            ))}
            {pending.map((message) => (
              <li key={message.clientMessageId} className={`${own} opacity-80`}>
                <p className="whitespace-pre-wrap break-words">{message.body || 'File'}</p>
                {message.error ? (
                  <p role="alert" className="flex flex-wrap gap-2 text-xs">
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
        </div>
      </div>

      <p role="status" className="min-h-6 px-4 text-xs opacity-75">
        {offline ? 'Connection lost. Trying again…' : typing ? `${typing} is typing…` : ''}
      </p>
      {error && (
        <p role="alert" className="px-4 pb-2">
          {error}
        </p>
      )}
      <Composer api={api} conversationId={id} thread={thread} onType={onType} />
    </main>
  );
}

const bubble = 'flex max-w-[85%] flex-col gap-1 rounded-lg px-3 py-2';
const own = `${bubble} self-end bg-(--accent) text-(--on-accent)`;
const theirs = `${bubble} self-start border border-current/20`;

/** Fetched with the token, because an ordinary link or image cannot send one. */
function File({ api, file }: { api: ChatApi; file: Attachment }) {
  const isImage = file.contentType.startsWith('image/');
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isImage) return;
    let created: string | undefined;
    let closed = false;
    api.download(file.id).then(
      (blob) => {
        if (!closed) setUrl((created = URL.createObjectURL(blob)));
      },
      () => setFailed(true),
    );
    return () => {
      closed = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [api, file.id, isImage]);

  const save = async () => {
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await api.download(file.id));
      link.download = file.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  // eslint-disable-next-line @next/next/no-img-element -- a local object URL
  if (url) return <img src={url} alt={file.fileName} className="max-h-60 rounded-md" />;
  return (
    <button className="break-all text-left underline" onClick={() => void save()}>
      {file.fileName}
      {failed && ' (could not be loaded; try again)'}
    </button>
  );
}

function Composer({
  api,
  conversationId,
  thread,
  onType,
}: {
  api: ChatApi;
  conversationId: string | null;
  thread: ChatThread<CustomerConversation>;
  onType: () => void;
}) {
  const [text, setText] = useState('');
  const files = useUploads(
    (file) =>
      conversationId
        ? api.upload(conversationId, file)
        : Promise.reject(new Error('Write a message first')),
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
      className="flex flex-col gap-2 border-t border-current/15 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {files.uploads.map((u) => (
        <p key={u.key} className="flex gap-2">
          <span className="truncate">{u.name}</span>
          <span className="opacity-75">{u.error ?? (u.attachment ? 'Ready' : 'Uploading…')}</span>
          <button
            type="button"
            className="underline"
            aria-label={`Remove ${u.name}`}
            onClick={() => files.remove(u.key)}
          >
            Remove
          </button>
        </p>
      ))}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Message"
          placeholder="Write a message"
          rows={2}
          maxLength={10_000}
          className="flex-1 resize-none rounded-md border border-current/30 px-3 py-2"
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
        {/* A file belongs to a conversation, which the first message creates. */}
        {conversationId && (
          <label className="inline-flex h-10 cursor-pointer items-center rounded-md border border-current/30 px-3 font-medium focus-within:outline-2">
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
        )}
        <button
          disabled={!canSend}
          className="h-10 rounded-md bg-(--accent) px-4 font-medium text-(--on-accent) disabled:opacity-60"
        >
          Send
        </button>
      </div>
    </form>
  );
}
