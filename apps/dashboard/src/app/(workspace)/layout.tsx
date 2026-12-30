import type { ReactNode } from 'react';
import { NavLink } from '@/components/nav-link';
import { OrganizationSwitcher } from '@/components/organization-switcher';
import { SignOutButton } from '@/components/sign-out-button';
import { getWorkspace } from '@/lib/api';

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { user, organization } = await getWorkspace();
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
          <OrganizationSwitcher organizations={user.organizations} current={organization.id} />
          <nav aria-label="Main" className="flex flex-1 flex-wrap">
            <NavLink href="/dashboard">Dashboard</NavLink>
            <NavLink href="/inbox">Inbox</NavLink>
            <NavLink href="/settings/members">Members</NavLink>
            <NavLink href="/settings/chat">Chat</NavLink>
            <NavLink href="/settings/security">Security</NavLink>
          </nav>
          <SignOutButton />
        </div>
      </header>
      <main className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-10">{children}</main>
    </>
  );
}
