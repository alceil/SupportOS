'use client';

import type { ChatThread } from '@supportos/chat-client';
import type { ChatInfo, CustomerConversation } from '@supportos/shared-types';
import { type SubmitEvent, useEffect, useState } from 'react';
import { ApiError, ChatApi, errorMessage, savedToken } from '@/lib/chat-api';
import { Chat } from './chat';

type Screen =
  | { name: 'loading' }
  | { name: 'unavailable'; message: string }
  | { name: 'start'; info: ChatInfo; notice?: string }
  | {
      name: 'chat';
      api: ChatApi;
      info: ChatInfo;
      thread: ChatThread<CustomerConversation>;
    };

export function Widget({ apiUrl, organizationId }: { apiUrl: string; organizationId: string }) {
  const [screen, setScreen] = useState<Screen>({ name: 'loading' });
  // Null until something happens here: the page then continues with the saved token.
  const [session, setSession] = useState<{ token: string | null; notice?: string } | null>(null);
  const restart = () => setSession({ token: savedToken.read(organizationId) });

  useEffect(() => {
    let closed = false;
    const show = (next: Screen) => {
      if (!closed) setScreen(next);
    };
    const open = async () => {
      const { token, notice } = session ?? { token: savedToken.read(organizationId) };
      const api = new ChatApi(apiUrl, organizationId, token ?? undefined);
      api.onEnded = () => {
        if (closed) return;
        savedToken.write(organizationId, null);
        setSession({ token: null, notice: 'Your last chat has ended.' });
      };
      try {
        const info = await api.info();
        if (!token) return show({ name: 'start', info, notice });
        show({ name: 'chat', api, info, thread: await api.openThread() });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return; // See onEnded.
        show({ name: 'unavailable', message: errorMessage(error) });
      }
    };
    void open();
    return () => {
      closed = true;
    };
  }, [apiUrl, organizationId, session]);

  switch (screen.name) {
    case 'loading':
      return <Notice>Loading…</Notice>;
    case 'unavailable':
      return (
        <Notice>
          {screen.message}
          <button className="mt-3 block w-full underline" onClick={restart}>
            Try again
          </button>
        </Notice>
      );
    case 'start':
      return (
        <StartForm
          info={screen.info}
          notice={screen.notice}
          start={async (name) => {
            const { token } = await new ChatApi(apiUrl, organizationId).start(name);
            savedToken.write(organizationId, token);
            setSession({ token });
          }}
        />
      );
    case 'chat':
      return (
        <Chat
          api={screen.api}
          info={screen.info}
          thread={screen.thread}
          onEnd={async () => {
            await screen.api.end();
            savedToken.write(organizationId, null);
            setSession({ token: null });
          }}
        />
      );
  }
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <main role="status" className="grid min-h-dvh place-content-center p-6 text-center text-sm">
      <div>{children}</div>
    </main>
  );
}

function StartForm({
  info,
  notice,
  start,
}: {
  info: ChatInfo;
  notice?: string;
  start: (name: string) => Promise<void>;
}) {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name');
    setPending(true);
    setError(undefined);
    try {
      await start(String(name));
    } catch (reason) {
      setError(errorMessage(reason));
      setPending(false);
    }
  };
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Chat with {info.organizationName}</h1>
        <p className="text-sm opacity-75">{availability(info.agentsAvailable)}</p>
        {notice && <p className="text-sm opacity-75">{notice}</p>}
      </div>
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Your name
          <input
            name="name"
            required
            maxLength={100}
            autoComplete="name"
            className="h-10 rounded-md border border-current/30 px-3 font-normal"
          />
        </label>
        <button
          disabled={pending}
          className="h-10 rounded-md bg-(--accent) text-sm font-medium text-(--on-accent) disabled:opacity-60"
        >
          {pending ? 'Starting…' : 'Start chat'}
        </button>
        {error && (
          <p role="alert" className="text-sm">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}

export const availability = (available: boolean) =>
  available
    ? 'Someone is here to help.'
    : 'Nobody is here right now. Leave a message and come back for the answer.';
