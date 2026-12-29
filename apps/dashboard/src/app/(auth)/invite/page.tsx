import type { Metadata } from 'next';
import { InvitationForm } from './invitation-form';

export const metadata: Metadata = { title: 'Accept invitation' };

export default function Page() {
  return <InvitationForm />;
}
