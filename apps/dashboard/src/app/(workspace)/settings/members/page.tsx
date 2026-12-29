import { hasPermission, invitationListSchema, memberListSchema } from '@supportos/shared-types';
import type { Metadata } from 'next';
import { apiGet, getWorkspace } from '@/lib/api';
import { InviteForm } from './invite-form';
import { InvitationRow, MemberRow } from './rows';

export const metadata: Metadata = { title: 'Members' };

export default async function MembersPage() {
  const { user, organization } = await getWorkspace();
  const canManage = hasPermission(organization.role, 'member:manage');
  const base = `/organizations/${organization.id}`;
  const [members, invitations] = await Promise.all([
    apiGet(`${base}/members`, memberListSchema),
    canManage ? apiGet(`${base}/invitations`, invitationListSchema) : [],
  ]);

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
      {canManage && <InviteForm base={base} actorRole={organization.role} />}
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            base={base}
            member={member}
            actorRole={organization.role}
            canManage={canManage}
            isSelf={member.userId === user.id}
          />
        ))}
      </ul>
      {invitations.length > 0 && (
        <section aria-labelledby="pending" className="flex flex-col gap-3">
          <h2 id="pending" className="text-base font-semibold">
            Pending invitations
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {invitations.map((invitation) => (
              <InvitationRow key={invitation.id} base={base} invitation={invitation} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
