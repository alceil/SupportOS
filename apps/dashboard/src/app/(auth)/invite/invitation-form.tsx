'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type InvitationPreview,
  loginSchema,
  registerInvitedSchema,
} from '@supportos/shared-types';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { loadPage } from '@/lib/load-page';
import { ROLE_LABELS } from '@/lib/roles';
import { useLinkToken } from '@/lib/use-link-token';

type Result = { preview: InvitationPreview } | { error: string };

export function InvitationForm() {
  const token = useLinkToken();
  const [result, setResult] = useState<Result>();

  useEffect(() => {
    if (!token) return;
    let current = true;
    api<InvitationPreview>('POST', '/invitations/preview', { token })
      .then((preview) => current && setResult({ preview }))
      .catch((error: unknown) => current && setResult({ error: errorMessage(error) }));
    return () => {
      current = false;
    };
  }, [token]);

  if (token === '' || (result && 'error' in result)) {
    return (
      <AuthPage
        title="This invitation cannot be used"
        description={
          result && 'error' in result
            ? result.error
            : 'The link is incomplete. Open it from your email again.'
        }
      >
        <TextLink href="/login">Go to sign in</TextLink>
      </AuthPage>
    );
  }
  if (!token || !result) {
    return <AuthPage title="Opening your invitation…" />;
  }

  const { preview } = result;
  return (
    <AuthPage
      title={`Join ${preview.organizationName}`}
      description={`You are joining as ${ROLE_LABELS[preview.role].toLowerCase()} with ${preview.email}.`}
    >
      {preview.hasAccount ? (
        <SignInAndAccept token={token} email={preview.email} />
      ) : (
        <CreateAccountAndAccept token={token} />
      )}
    </AuthPage>
  );
}

function SignInAndAccept({ token, email }: { token: string; email: string }) {
  const form = useForm({
    resolver: zodResolver(loginSchema.pick({ password: true })),
    defaultValues: { password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await api('POST', '/auth/login', { email, password });
      await api('POST', '/invitations/accept', { token });
      loadPage('/dashboard');
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field
        label="Your SupportOS password"
        type="password"
        autoComplete="current-password"
        error={errors.password?.message}
        {...form.register('password')}
      />
      <FormError>{errors.root?.message}</FormError>
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Joining…' : 'Sign in and join'}
      </Button>
      <TextLink href="/forgot-password">Forgot password?</TextLink>
    </form>
  );
}

function CreateAccountAndAccept({ token }: { token: string }) {
  const form = useForm({
    resolver: zodResolver(registerInvitedSchema.omit({ token: true })),
    defaultValues: { name: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/invitations/register', { token, ...values });
      loadPage('/dashboard');
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field
        label="Your name"
        autoComplete="name"
        error={errors.name?.message}
        {...form.register('name')}
      />
      <Field
        label="Password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters"
        error={errors.password?.message}
        {...form.register('password')}
      />
      <FormError>{errors.root?.message}</FormError>
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Joining…' : 'Create account and join'}
      </Button>
    </form>
  );
}
