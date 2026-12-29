import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Badge } from '@/components/ui/badge';
import { getReadiness } from '@/lib/api';

export const metadata: Metadata = { title: 'Dashboard' };

const LABELS: Record<string, string> = {
  postgres: 'PostgreSQL',
  redis: 'Redis',
  rabbitmq: 'RabbitMQ',
};

export default function DashboardPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
      <section aria-labelledby="status" className="rounded-lg border border-border bg-card">
        <h2 id="status" className="border-b border-border px-5 py-4 text-sm font-medium">
          System status
        </h2>
        {/* The page is sent at once; the status streams in when the API replies. */}
        <Suspense
          fallback={<p className="px-5 py-4 text-sm text-muted-foreground">Checking services…</p>}
        >
          <SystemStatus />
        </Suspense>
      </section>
    </>
  );
}

async function SystemStatus() {
  // Opts out of build-time prerendering: status is only meaningful per request.
  await connection();
  const report = await getReadiness();

  if (!report) {
    return (
      <p role="alert" className="px-5 py-4 text-sm text-destructive">
        The API is not responding. Start it with <code>pnpm dev</code>, then reload.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {report.dependencies.map(({ name, status, latencyMs }) => (
        <li key={name} className="flex items-center justify-between px-5 py-3 text-sm">
          <span>{LABELS[name] ?? name}</span>
          <span className="flex items-center gap-3">
            <span className="tabular-nums text-muted-foreground">{latencyMs} ms</span>
            <Badge variant={status === 'up' ? 'success' : 'destructive'}>
              {status === 'up' ? 'Up' : 'Down'}
            </Badge>
          </span>
        </li>
      ))}
    </ul>
  );
}
