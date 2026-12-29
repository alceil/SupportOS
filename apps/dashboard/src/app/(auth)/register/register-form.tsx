'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema } from '@supportos/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';

export function RegisterForm() {
  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const [sentTo, setSentTo] = useState<string>();

  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/auth/register', values);
      setSentTo(values.email);
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });

  if (sentTo) {
    return (
      <AuthPage
        title="Check your email"
        description={`We sent a link to ${sentTo}. Open it to finish creating your account.`}
      >
        <TextLink href="/login">Back to sign in</TextLink>
      </AuthPage>
    );
  }

  return (
    <AuthPage title="Create an account">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="Name"
          autoComplete="name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <Field
          label="Work email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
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
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
      <TextLink href="/login">I already have an account</TextLink>
    </AuthPage>
  );
}
