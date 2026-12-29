'use client';

import type { CurrentUser } from '@supportos/shared-types';
import { useRouter } from 'next/navigation';
import { controlClass } from '@/components/ui/field';
import { ORGANIZATION_COOKIE } from '@/lib/session';
import { cn } from '@/lib/utils';

export function OrganizationSwitcher({
  organizations,
  current,
}: {
  organizations: CurrentUser['organizations'];
  current: string;
}) {
  const router = useRouter();
  if (organizations.length === 1) {
    return <span className="truncate text-sm font-medium">{organizations[0]?.name}</span>;
  }
  return (
    <select
      aria-label="Organization"
      className={cn(controlClass, 'max-w-48')}
      value={current}
      onChange={(event) => {
        document.cookie = `${ORGANIZATION_COOKIE}=${event.target.value}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      {organizations.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}
