import { NextResponse } from 'next/server';
import { verifyActiveApiCaller } from '@/lib/api-caller-auth';
import { getCurrentWibPeriodKey } from '@/lib/period-utils';
import {
  buildEarlyManifestKey,
  earlyManifestStoreToRows,
  parseEarlyManifestStore,
} from '@/lib/manifest-early';
import {
  evaluateMonthlyGate,
  isMonthlyGateActiveForPeriod,
  type MonthlyGateRenstraRow,
} from '@/lib/monthly-gate';

/**
 * GET /api/access/monthly-gate
 * Decides, for the logged-in user, whether the current WIB month's Renstra & Manifestasi
 * gate lets them in (`open`), restricts them to the Renstra/Manifestasi pages
 * (`coordinator`), or blocks the web (`blocked`). Identity comes from the session only.
 */
export async function GET() {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
    }
    const periodKey = getCurrentWibPeriodKey();
    const caller = auth.callerProfile;

    if (!isMonthlyGateActiveForPeriod(periodKey) || Number(caller.tier) === 1) {
      return NextResponse.json(
        { ok: true, decision: { mode: 'open', periodKey, studios: [] } },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const db = auth.supabaseAdmin;
    const [roleRes, studiosRes, renstraRes, earlyRes, manifestRes] = await Promise.all([
      db.from('users').select('role_label').eq('id', caller.id).maybeSingle(),
      db.from('studios').select('id, name, coordinator_name, status'),
      db
        .from('renstra_items')
        .select('studio_id, period_key, status, title, target_usd, action_plan, monthly_notes')
        .eq('period_key', periodKey),
      db
        .from('app_settings')
        .select('value')
        .eq('key', `renstra_early_items:${periodKey}`)
        .maybeSingle(),
      db
        .from('manifests')
        .select('studio_id, period_key, content, submitted_at')
        .eq('period_key', periodKey),
    ]);
    const earlyManifestRes = await db
      .from('app_settings')
      .select('value')
      .eq('key', buildEarlyManifestKey(periodKey))
      .maybeSingle();
    const earlyManifestRows = earlyManifestStoreToRows(
      parseEarlyManifestStore(earlyManifestRes.data?.value),
      periodKey
    );

    if (studiosRes.error || renstraRes.error || manifestRes.error) {
      return NextResponse.json(
        { ok: false, error: 'Gagal memeriksa status Renstra & Manifestasi.' },
        { status: 500 }
      );
    }

    const earlyItems: MonthlyGateRenstraRow[] = (() => {
      const v = earlyRes.data?.value as { items?: unknown } | null | undefined;
      return Array.isArray(v?.items) ? (v.items as MonthlyGateRenstraRow[]) : [];
    })();

    const decision = evaluateMonthlyGate({
      periodKey,
      user: {
        id: caller.id,
        full_name: caller.full_name,
        tier: caller.tier,
        role_label: (roleRes.data as { role_label?: string | null } | null)?.role_label ?? '',
        studio_ids: caller.studio_ids,
        finance_studio_ids: caller.finance_studio_ids,
      },
      studios: studiosRes.data ?? [],
      renstraRows: [...(renstraRes.data ?? []), ...earlyItems],
      manifestRows: [...(manifestRes.data ?? []), ...earlyManifestRows],
    });

    return NextResponse.json(
      { ok: true, decision },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal memeriksa akses bulanan.',
      },
      { status: 500 }
    );
  }
}
