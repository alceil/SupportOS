import { chatSettingsSchema, hasPermission } from '@supportos/shared-types';
import type { Metadata } from 'next';
import { TextLink } from '@/components/auth-page';
import { apiGet, getWorkspace } from '@/lib/api';
import { WIDGET_URL } from '@/lib/session';
import { ChatSwitch } from './chat-switch';

export const metadata: Metadata = { title: 'Chat' };

export default async function ChatSettingsPage() {
  const { organization } = await getWorkspace();
  const path = `/organizations/${organization.id}/chat-settings`;
  const { enabled } = await apiGet(path, chatSettingsSchema);
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Customer chat</h1>
        <p className="text-sm text-muted-foreground">
          {enabled
            ? 'Chat is on. Anyone with the address below can start a conversation.'
            : 'Chat is off. Customers cannot start or continue conversations.'}
        </p>
      </div>
      {hasPermission(organization.role, 'organization:update') && (
        <ChatSwitch path={path} enabled={enabled} />
      )}
      {enabled && (
        <TextLink href={`${WIDGET_URL}/?organization=${organization.id}`}>
          Open the chat page
        </TextLink>
      )}
    </>
  );
}
