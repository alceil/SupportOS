'use client';

import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/field';
import { api } from '@/lib/browser-api';
import { useAction } from '@/lib/use-action';

export function ChatSwitch({ path, enabled }: { path: string; enabled: boolean }) {
  const { run, pending, error } = useAction();
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant={enabled ? 'outline' : 'primary'}
        disabled={pending}
        onClick={() => run(() => api('PUT', path, { enabled: !enabled }))}
      >
        {enabled ? 'Turn chat off' : 'Turn chat on'}
      </Button>
      <FormError>{error}</FormError>
    </div>
  );
}
