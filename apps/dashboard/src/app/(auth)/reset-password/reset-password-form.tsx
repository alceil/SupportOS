'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { resetPasswordSchema } from '@supportos/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { useLinkToken } from '@/lib/use-link-token';

export function ResetPasswordForm() {
  const token = useLinkToken();
  const form = useForm({
    resolver: zodResolver(resetPasswordSchema.pick({ password: true })),
    defaultValues: { password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const [done, setDone] = useState(false);

  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await api('POST', '/auth/reset-password', { token, password });
      setDone(true);
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });

  if (done) {
    return (
      <AuthPage
        title="Password changed"
        description="You have been signed out everywhere. Sign in with your new password."
      >
        <TextLink href="/login">Sign in</TextLink>
      </AuthPage>
    );
  }
  if (token === '') {
    return (
      <AuthPage title="This link is incomplete" description="Request a new reset link.">
        <TextLink href="/forgot-password">Request a link</TextLink>
      </AuthPage>
    );
  }
  return (
    <AuthPage title="Choose a new password">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters"
          error={errors.password?.message}
          {...form.register('password')}
        />
        <FormError>{errors.root?.message}</FormError>
        <Button type="submit" disabled={isSubmitting || !token}>
          {isSubmitting ? 'Saving…' : 'Change password'}
        </Button>
      </form>
    </AuthPage>
  );
}
