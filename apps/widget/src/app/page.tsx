import { z } from 'zod';
import { Widget } from './widget';

/** The iframe document. The script that embeds it in other sites arrives in Phase 14. */
export default async function WidgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const organization = z.uuid().safeParse((await searchParams).organization);
  if (!organization.success) {
    return <p className="p-6 text-center text-sm">This chat address is not complete.</p>;
  }
  return (
    <Widget
      apiUrl={process.env.API_PUBLIC_URL ?? 'http://localhost:4400'}
      organizationId={organization.data}
    />
  );
}
