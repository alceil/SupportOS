'use client';

import {
  assignableRoleSchema,
  canManageRole,
  type Member,
  type PendingInvitation,
  type Role,
} from '@supportos/shared-types';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { controlClass, FormError } from '@/components/ui/field';
import { api } from '@/lib/browser-api';
import { ROLE_LABELS } from '@/lib/roles';
import { useAction } from '@/lib/use-action';
import { cn } from '@/lib/utils';

const rowClass = 'flex flex-wrap items-center gap-3 px-5 py-3 text-sm';

export function MemberRow({
  base,
  member,
  actorRole,
  canManage,
  isSelf,
}: {
  base: string;
  member: Member;
  actorRole: Role;
  canManage: boolean;
  isSelf: boolean;
}) {
  const { run, pending, error } = useAction();
  const [confirming, setConfirming] = useState(false);
  const path = `${base}/members/${member.id}`;
  const editable = canManage && !isSelf && canManageRole(actorRole, member.role);

  return (
    <li className={rowClass}>
      <div className="min-w-48 flex-1">
        <p className="font-medium">
          {member.name}
          {isSelf && ' (you)'}
        </p>
        <p className="break-all text-muted-foreground">{member.email}</p>
      </div>
      {editable ? (
        <>
          <select
            aria-label={`Role of ${member.name}`}
            className={cn(controlClass, 'w-44')}
            value={member.role}
            disabled={pending}
            onChange={(event) => {
              const role = event.target.value;
              run(() => api('PATCH', path, { role }));
            }}
          >
            {assignableRoleSchema.options
              .filter((role) => canManageRole(actorRole, role))
              .map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
          </select>
          {confirming ? (
            <>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() => run(() => api('DELETE', path))}
              >
                Remove {member.name}
              </Button>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => setConfirming(true)}>
              Remove
            </Button>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">{ROLE_LABELS[member.role]}</span>
      )}
      <FormError>{error}</FormError>
    </li>
  );
}

export function InvitationRow({
  base,
  invitation,
}: {
  base: string;
  invitation: PendingInvitation;
}) {
  const { run, pending, error } = useAction();
  return (
    <li className={rowClass}>
      <div className="min-w-48 flex-1">
        <p className="break-all font-medium">{invitation.email}</p>
        <p className="text-muted-foreground">{ROLE_LABELS[invitation.role]}</p>
      </div>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => run(() => api('DELETE', `${base}/invitations/${invitation.id}`))}
      >
        Withdraw
      </Button>
      <FormError>{error}</FormError>
    </li>
  );
}
