import type { Metadata } from 'next';
import { VerifyEmailForm } from './verify-email-form';

export const metadata: Metadata = { title: 'Confirm email' };

export default function Page() {
  return <VerifyEmailForm />;
}
