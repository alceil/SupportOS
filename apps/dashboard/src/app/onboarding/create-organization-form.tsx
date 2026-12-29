'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { organizationInputSchema } from '@supportos/shared-types';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api, errorMessage } from '@/lib/browser-api';
import { loadPage } from '@/lib/load-page';

export function CreateOrganizationForm() {
  const form = useForm({
    resolver: zodResolver(organizationInputSchema),
    defaultValues: { name: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/organizations', values);
      loadPage('/dashboard');
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Field
        label="Organization name"
        autoComplete="organization"
        error={errors.name?.message}
        {...form.register('name')}
      />
      <FormError>{errors.root?.message}</FormError>
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Creating…' : 'Create organization'}
      </Button>
    </form>
  );
}
