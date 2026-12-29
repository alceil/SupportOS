'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  assignableRoleSchema,
  canManageRole,
  inviteSchema,
  type Role,
} from '@supportos/shared-types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { controlClass, Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { ROLE_LABELS } from '@/lib/roles';

export function InviteForm({ base, actorRole }: { base: string; actorRole: Role }) {
  const router = useRouter();
  const [sentTo, setSentTo] = useState<string>();
  const form = useForm({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'AGENT' as const },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setSentTo(undefined);
    try {
      await api('POST', `${base}/invitations`, values);
      setSentTo(values.email);
      form.reset();
      router.refresh();
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-3">
        <Field
          label="Email"
          type="email"
          className="min-w-56 flex-1"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="invite-role" className="text-sm font-medium">
            Role
          </label>
          <select id="invite-role" className={controlClass} {...form.register('role')}>
            {assignableRoleSchema.options
              .filter((role) => canManageRole(actorRole, role))
              .map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
          </select>
        </div>
        <Button type="submit" disabled={isSubmitting} className="mt-6.5">
          {isSubmitting ? 'Inviting…' : 'Invite'}
        </Button>
      </div>
      <FormError>{errors.root?.message}</FormError>
      {sentTo && (
        <p role="status" className="text-sm text-success">
          Invitation sent to {sentTo}.
        </p>
      )}
    </form>
  );
}
