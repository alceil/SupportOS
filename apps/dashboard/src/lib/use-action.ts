'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { errorMessage } from './browser-api';

/** Runs a change, then reloads server data. `pending` lasts until the new data is shown. */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const run = (action: () => Promise<void>) =>
    startTransition(async () => {
      setError(undefined);
      try {
        await action();
        router.refresh();
      } catch (reason) {
        setError(errorMessage(reason));
      }
    });
  return { run, pending, error };
}
