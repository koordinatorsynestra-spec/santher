import { redirect } from 'next/navigation';

export default function LegacyHrRedirectPage() {
  redirect('/dashboard/ops/hr');
}
