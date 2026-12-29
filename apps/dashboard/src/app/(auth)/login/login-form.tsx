'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema } from '@supportos/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthPage, TextLink } from '@/components/auth-page';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, ApiError, errorMessage } from '@/lib/browser-api';
import { loadPage } from '@/lib/load-page';

export function LoginForm() {
  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const [unverified, setUnverified] = useState<string>();
  const [resent, setResent] = useState(false);

  const submit = form.handleSubmit(async (values) => {
    setUnverified(undefined);
    try {
      await api('POST', '/auth/login', values);
      loadPage('/dashboard');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED') {
        setUnverified(values.email);
      }
      form.setError('root', { message: errorMessage(error) });
    }
  });

  async function resend() {
    try {
      await api('POST', '/auth/resend-verification', { email: unverified });
      setResent(true);
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  }

  return (
    <AuthPage title="Sign in">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register('password')}
        />
        <FormError>{errors.root?.message}</FormError>
        {unverified &&
          (resent ? (
            <p role="status" className="text-sm">
              A new link is on its way to {unverified}.
            </p>
          ) : (
            <Button variant="outline" onClick={resend}>
              Send a new confirmation link
            </Button>
          ))}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <div className="flex justify-between">
        <TextLink href="/register">Create an account</TextLink>
        <TextLink href="/forgot-password">Forgot password?</TextLink>
      </div>
    </AuthPage>
  );
}
