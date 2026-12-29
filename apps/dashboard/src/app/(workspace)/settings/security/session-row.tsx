'use client';

import type { SessionList } from '@supportos/shared-types';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/field';
import { api } from '@/lib/browser-api';
import { useAction } from '@/lib/use-action';

/** "Chrome on Windows". Good enough to recognize one's own device. */
function describeDevice(userAgent: string | null): string {
  const find = (names: [string, RegExp][]) =>
    names.find(([, pattern]) => pattern.test(userAgent ?? ''))?.[0];
  // Order matters: Edge also claims to be Chrome, and Chrome claims to be Safari.
  const browser = find([
    ['Edge', /Edg\//],
    ['Firefox', /Firefox\//],
    ['Chrome', /Chrome\//],
    ['Safari', /Safari\//],
  ]);
  const system = find([
    ['Android', /Android/],
    ['iOS', /iPhone|iPad/],
    ['Windows', /Windows/],
    ['macOS', /Mac OS/],
    ['Linux', /Linux/],
  ]);
  return browser && system ? `${browser} on ${system}` : 'Unknown device';
}

export function SessionRow({ session }: { session: SessionList[number] }) {
  const { run, pending, error } = useAction();
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
      <div className="min-w-48 flex-1">
        <p className="font-medium">{describeDevice(session.userAgent)}</p>
        <p className="text-muted-foreground">
          Last active{' '}
          {/* The server does not know the reader's time zone, so this text may differ. */}
          <time dateTime={session.lastUsedAt} suppressHydrationWarning>
            {new Date(session.lastUsedAt).toLocaleString()}
          </time>
          {session.ipAddress && ` from ${session.ipAddress}`}
        </p>
      </div>
      {session.current ? (
        <span className="text-muted-foreground">This device</span>
      ) : (
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => run(() => api('DELETE', `/auth/sessions/${session.id}`))}
        >
          Sign out
        </Button>
      )}
      <FormError>{error}</FormError>
    </li>
  );
}
