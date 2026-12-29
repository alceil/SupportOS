'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { emailOnlySchema } from '@supportos/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';

export function ForgotPasswordForm() {
  const form = useForm({ resolver: zodResolver(emailOnlySchema), defaultValues: { email: '' } });
  const { errors, isSubmitting } = form.formState;
  const [sentTo, setSentTo] = useState<string>();

  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/auth/forgot-password', values);
      setSentTo(values.email);
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });

  return sentTo ? (
    <AuthPage
      title="Check your email"
      description={`If ${sentTo} has an account, a link to choose a new password is on its way.`}
    >
      <TextLink href="/login">Back to sign in</TextLink>
    </AuthPage>
  ) : (
    <AuthPage title="Reset your password">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <FormError>{errors.root?.message}</FormError>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Sending…' : 'Send reset link'}
        </Button>
      </form>
      <TextLink href="/login">Back to sign in</TextLink>
    </AuthPage>
  );
}
