import type { Metadata } from 'next';
import { AuthPage } from '@/components/auth-page';
import { SignOutButton } from '@/components/sign-out-button';
import { getCurrentUser } from '@/lib/api';
import { CreateOrganizationForm } from './create-organization-form';

export const metadata: Metadata = { title: 'Create organization' };

export default async function OnboardingPage() {
  const user = await getCurrentUser();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6 py-12">
      <AuthPage
        title="Create your organization"
        description="Your team, customers and tickets live inside it. To join one that already exists, ask its admin to invite you."
      >
        <CreateOrganizationForm />
      </AuthPage>
      <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
        <span className="truncate">{user.email}</span>
        <SignOutButton />
      </div>
    </main>
  );
}
