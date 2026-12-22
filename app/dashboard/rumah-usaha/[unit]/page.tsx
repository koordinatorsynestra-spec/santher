import { notFound } from 'next/navigation';
import { RumahTanggaWorkspace } from '@/components/finance/rumah-tangga-workspace';
import type { RumahUsahaUnitId } from '@/lib/auth/session-guard';

const VALID_UNITS = new Set<RumahUsahaUnitId>(['santer']);

export default async function RumahUsahaUnitPage({
  params,
}: {
  params: Promise<{ unit: string }>;
}) {
  const { unit } = await params;
  const normalized = (unit ?? '').trim().toLowerCase() as RumahUsahaUnitId;
  if (!VALID_UNITS.has(normalized)) {
    notFound();
  }
  return <RumahTanggaWorkspace unit={normalized} />;
}
