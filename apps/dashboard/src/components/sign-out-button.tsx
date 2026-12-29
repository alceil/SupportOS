'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/browser-api';
import { loadPage } from '@/lib/load-page';

export function SignOutButton() {
  const [error, setError] = useState<string>();
  async function signOut() {
    try {
      await api('POST', '/auth/logout');
      loadPage('/login');
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  return (
    <>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
      <Button variant="outline" onClick={signOut}>
        Sign out
      </Button>
    </>
  );
}
