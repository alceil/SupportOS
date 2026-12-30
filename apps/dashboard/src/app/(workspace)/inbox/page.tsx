import { agentConversationSchema, agentListSchema, hasPermission } from '@supportos/shared-types';
import type { Metadata } from 'next';
import { z } from 'zod';
import { apiGet, getWorkspace } from '@/lib/api';
import { API_PUBLIC_URL } from '@/lib/session';
import { Inbox } from './inbox';

export const metadata: Metadata = { title: 'Inbox' };

const listSchema = z.object({ items: z.array(agentConversationSchema) });

export default async function InboxPage() {
  const { user, organization } = await getWorkspace();
  const base = `/organizations/${organization.id}`;
  const [{ items }, agents] = await Promise.all([
    apiGet(`${base}/conversations?status=OPEN&limit=50`, listSchema),
    apiGet(`${base}/agents`, agentListSchema),
  ]);
  return (
    <Inbox
      // Switching organization starts over, with a new socket.
      key={organization.id}
      base={base}
      socketUrl={API_PUBLIC_URL}
      userId={user.id}
      canWrite={hasPermission(organization.role, 'conversation:write')}
      initialConversations={items}
      initialAgents={agents}
    />
  );
}
