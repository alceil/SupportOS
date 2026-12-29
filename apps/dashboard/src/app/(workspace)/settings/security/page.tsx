import { sessionListSchema } from '@supportos/shared-types';
import type { Metadata } from 'next';
import { apiGet } from '@/lib/api';
import { SessionRow } from './session-row';

export const metadata: Metadata = { title: 'Security' };

export default async function SecurityPage() {
  const sessions = await apiGet('/auth/sessions', sessionListSchema);
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Where you’re signed in</h1>
        <p className="text-sm text-muted-foreground">
          If you don’t recognize a device, sign it out and reset your password.
        </p>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} />
        ))}
      </ul>
    </>
  );
}
