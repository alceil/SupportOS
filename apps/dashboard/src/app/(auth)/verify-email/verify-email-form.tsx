'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { verifyEmailSchema } from '@supportos/shared-types';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { loadPage } from '@/lib/load-page';
import { useLinkToken } from '@/lib/use-link-token';

export function VerifyEmailForm() {
  const token = useLinkToken();
  const form = useForm({
    resolver: zodResolver(verifyEmailSchema.pick({ password: true })),
    defaultValues: { password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await api('POST', '/auth/verify-email', { token, password });
      loadPage('/dashboard');
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });

  if (token === '') {
    return (
      <AuthPage
        title="This link is incomplete"
        description="Open the link from your email again, or sign in to get a new one."
      >
        <TextLink href="/login">Go to sign in</TextLink>
      </AuthPage>
    );
  }

  return (
    <AuthPage
      title="Confirm your email"
      description="Enter the password you chose when you created your account."
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register('password')}
        />
        <FormError>{errors.root?.message}</FormError>
        <Button type="submit" disabled={isSubmitting || !token}>
          {isSubmitting ? 'Confirming…' : 'Confirm and sign in'}
        </Button>
      </form>
    </AuthPage>
  );
}
