import 'server-only';
import {
  currentUserSchema,
  type ReadinessReport,
  readinessReportSchema,
} from '@supportos/shared-types';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { z } from 'zod';
import { API_URL, ORGANIZATION_COOKIE } from './session';

/** Calls the API as the signed-in person, from a Server Component. */
export async function apiGet<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>> {
  const response = await fetch(`${API_URL}/api${path}`, {
    headers: { cookie: (await cookies()).toString() },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) redirect('/login');
  if (!response.ok) throw new Error(`GET ${path} failed with status ${response.status}`);
  return schema.parse(await response.json());
}

/** `cache` shares one request between a layout and the page inside it. */
export const getCurrentUser = cache(() => apiGet('/auth/me', currentUserSchema));

/** The person and the organization on screen. Sends people without one to create it. */
export const getWorkspace = cache(async () => {
  const user = await getCurrentUser();
  const preferred = (await cookies()).get(ORGANIZATION_COOKIE)?.value;
  const organization = user.organizations.find((o) => o.id === preferred) ?? user.organizations[0];
  if (!organization) redirect('/onboarding');
  return { user, organization };
});

/** Returns null when the API cannot be reached or answers with something unexpected. */
export async function getReadiness(): Promise<ReadinessReport | null> {
  try {
    const response = await fetch(`${API_URL}/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    // A 503 still carries a report, so the body is parsed whatever the status.
    return readinessReportSchema.parse(await response.json());
  } catch (error) {
    console.error('Readiness request failed:', error);
    return null;
  }
}
