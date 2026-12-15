import { notFound } from 'next/navigation';
import { RumahTanggaWorkspace } from '@/components/finance/rumah-tangga-workspace';
import type { RumahUsahaUnitId } from '@/lib/auth/session-guard';

const VALID_UNITS = new Set<RumahUsahaUnitId>(['santer']);

export default function RumahUsahaUnitPage({
  params,
}: {
  params: { unit: string };
}) {
  const normalized = (params.unit ?? '').trim().toLowerCase() as RumahUsahaUnitId;
  if (!VALID_UNITS.has(normalized)) {
    notFound();
  }
  return <RumahTanggaWorkspace unit={normalized} />;
}
