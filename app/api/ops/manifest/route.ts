import { canFillStudioRenstraManifest } from '@/lib/monthly-gate';
import {
  buildEarlyManifestKey,
  parseEarlyManifestStore,
} from '@/lib/manifest-early';
import {
  canEditRenstraForPeriod,
  getCurrentWibDateParts,
  isValidPeriodKey,
  RENSTRA_EARLY_OPEN_OVERRIDES_KEY,
  type PeriodLike,
} from '@/lib/period-utils';
import { NextResponse, type NextRequest } from 'next/server';
import {
  readPeriodLockStatus,
  verifyActiveApiCaller,
} from '@/lib/api-caller-auth';
import {
  canReadManifestStudio,
  canWriteManifestStudio,
  canWriteToPeriodStatus,
  isValidCalendarPeriodKey,
  normalizeAppSettingsStudioId,
} from '@/lib/persistence-audit-utils';

function expandDbStudioAliases(canonicalSlug: string): string[] {
  return [canonicalSlug];
}

async function resolveDbStudioIdForWrite(
  supabaseAdmin: ReturnType<
    typeof import('@/lib/supabase/admin').createAdminClient
  >,
  canonicalSlug: string
): Promise<string> {
  const aliases = expandDbStudioAliases(canonicalSlug);
  const { data } = await supabaseAdmin
    .from('studios')
    .select('id')
    .in('id', aliases)
    .limit(1);
  const found = (data as Array<{ id: string }> | null)?.[0]?.id;
  return found ?? canonicalSlug;
}

/**
 * Early Manifestasi window: the next month's period row does not exist yet, but the
 * early-open window (from day 23, same as Renstra) is active for it.
 */
async function isEarlyManifestPeriod(
  supabaseAdmin: Parameters<typeof readPeriodLockStatus>[0],
  periodKey: string,
  tier: number
): Promise<'exists' | 'early' | 'closed'> {
  const [periodsRes, overrideRes] = await Promise.all([
    supabaseAdmin.from('monthly_periods').select('period_key, label, status'),
    supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', RENSTRA_EARLY_OPEN_OVERRIDES_KEY)
      .maybeSingle(),
  ]);
  const periods: PeriodLike[] = ((periodsRes.data ?? []) as Array<{
    period_key?: string;
    label?: string;
    status?: string;
  }>).map((p) => ({
    period_key: String(p.period_key ?? '').trim(),
    label: String(p.label ?? ''),
    status: p.status === 'LOCKED' ? 'LOCKED' : 'OPEN',
  }));
  if (periods.some((p) => p.period_key === periodKey)) return 'exists';
  const overrideVal = overrideRes.data?.value as unknown;
  const rawKeys = Array.isArray(overrideVal)
    ? overrideVal
    : overrideVal && typeof overrideVal === 'object'
      ? ((overrideVal as { enabledPeriodKeys?: unknown }).enabledPeriodKeys as unknown[]) ?? []
      : [];
  const manualKeys = (Array.isArray(rawKeys) ? rawKeys : [])
    .map((k) => String(k ?? '').trim())
    .filter(isValidPeriodKey);
  return canEditRenstraForPeriod(periodKey, periods, tier, getCurrentWibDateParts(), manualKeys)
    ? 'early'
    : 'closed';
}

/**
 * GET /api/ops/manifest?periodKey=YYYY-MM
 * Returns all persisted manifests for `periodKey` visible to the caller's RBAC scope,
 * resolving `submitted_by` UUIDs cleanly to user display names.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const periodKey = (
      request.nextUrl.searchParams.get('periodKey') ?? ''
    ).trim();
    if (!isValidCalendarPeriodKey(periodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter periodKey wajib berformat YYYY-MM.',
        },
        { status: 400 }
      );
    }

    const [manifestsRes, usersRes, earlyRes] = await Promise.all([
      auth.supabaseAdmin
        .from('manifests')
        .select('id, period_key, studio_id, content, submitted_by, submitted_at')
        .eq('period_key', periodKey),
      auth.supabaseAdmin.from('users').select('id, full_name, email'),
      auth.supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', buildEarlyManifestKey(periodKey))
        .maybeSingle(),
    ]);

    if (manifestsRes.error) {
      return NextResponse.json(
        { ok: false, error: manifestsRes.error.message },
        { status: 500 }
      );
    }

    const userNameById = new Map<string, string>();
    for (const u of (usersRes.data ?? []) as Array<{
      id: string;
      full_name?: string | null;
      email?: string | null;
    }>) {
      if (u.id) {
        userNameById.set(
          u.id,
          (u.full_name ?? '').trim() || (u.email ?? '').trim() || 'Koordinator'
        );
      }
    }

    const entries = (
      (manifestsRes.data ?? []) as Array<{
        id: string;
        period_key: string;
        studio_id: string;
        content: string;
        submitted_by: string | null;
        submitted_at: string;
      }>
    )
      .filter((row) =>
        canReadManifestStudio(auth.callerProfile, row.studio_id)
      )
      .map((row) => {
        const canonicalSlug = normalizeAppSettingsStudioId(row.studio_id);
        const submittedByName =
          (row.submitted_by && userNameById.get(row.submitted_by)) ||
          (row.submitted_by &&
          !/^[0-9a-f-]{32,}$/i.test(row.submitted_by.trim())
            ? row.submitted_by.trim()
            : 'Koordinator');
        return {
          id: row.id,
          periodKey: row.period_key,
          studioSlug: canonicalSlug,
          content: row.content ?? '',
          submittedBy: submittedByName,
          submittedAt: row.submitted_at,
        };
      });

    // Early Manifestasi (filled before the period row exists) not yet promoted.
    const earlyStore = parseEarlyManifestStore(earlyRes.data?.value);
    const existingSlugs = new Set(entries.map((e) => e.studioSlug));
    for (const [slug, e] of Object.entries(earlyStore)) {
      if (existingSlugs.has(slug)) continue;
      if (!canReadManifestStudio(auth.callerProfile, slug)) continue;
      entries.push({
        id: `early-${periodKey}-${slug}`,
        periodKey,
        studioSlug: slug,
        content: e.content,
        submittedBy:
          (e.submitted_by && userNameById.get(e.submitted_by)) ||
          e.submitted_by_name ||
          'Koordinator',
        submittedAt: e.submitted_at,
      });
    }

    return NextResponse.json(
      { ok: true, periodKey, entries },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal memuat data Manifest.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ops/manifest
 * Body: { periodKey: "YYYY-MM", studioId: string, content: string }
 * Enforces Tier 1–3 studio scope RBAC + LOCKED period write protection.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as {
      periodKey?: string;
      studioId?: string;
      content?: string;
    };
    const periodKey = String(body.periodKey ?? '').trim();
    const canonicalSlug = normalizeAppSettingsStudioId(body.studioId);
    const content = String(body.content ?? '').trim();

    if (!isValidCalendarPeriodKey(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }
    if (!canonicalSlug) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }
    if (!content) {
      return NextResponse.json(
        { ok: false, error: 'Isi manifestasi tidak boleh kosong.' },
        { status: 400 }
      );
    }

    if (!canWriteManifestStudio(auth.callerProfile, canonicalSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1–3 studio terkait yang dapat mengirim Manifest.',
        },
        { status: 403 }
      );
    }

    if (!canFillStudioRenstraManifest(auth.callerProfile, canonicalSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Manifestasi Graviora hanya dapat diisi oleh Fendi Ardha atau Bahar Sukoco.',
        },
        { status: 403 }
      );
    }

    const periodWindow = await isEarlyManifestPeriod(
      auth.supabaseAdmin,
      periodKey,
      Number(auth.callerProfile.tier)
    );
    if (periodWindow === 'early') {
      // Next month's period does not exist yet: store the early Manifestasi and promote
      // it into public.manifests when the period is created (GET /api/periods).
      const key = buildEarlyManifestKey(periodKey);
      const { data: existing } = await auth.supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', key)
        .maybeSingle();
      const store = parseEarlyManifestStore(existing?.value);
      const nowIsoEarly = new Date().toISOString();
      store[canonicalSlug] = {
        content,
        submitted_by: auth.callerProfile.id,
        submitted_by_name: auth.actorLabel,
        submitted_at: nowIsoEarly,
      };
      const { error: earlyErr } = await auth.supabaseAdmin
        .from('app_settings')
        .upsert(
          { key, value: { entries: store }, updated_at: nowIsoEarly },
          { onConflict: 'key' }
        );
      if (earlyErr) {
        return NextResponse.json(
          { ok: false, error: earlyErr.message || 'Gagal menyimpan Manifestasi awal.' },
          { status: 500 }
        );
      }
      return NextResponse.json(
        {
          ok: true,
          entry: {
            id: `early-${periodKey}-${canonicalSlug}`,
            periodKey,
            studioSlug: canonicalSlug,
            content,
            submittedBy: auth.actorLabel,
            submittedAt: nowIsoEarly,
          },
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (periodWindow === 'closed') {
      return NextResponse.json(
        {
          ok: false,
          error: `Periode ${periodKey} belum dibuka untuk pengisian Manifestasi.`,
        },
        { status: 403 }
      );
    }

    const periodStatus = await readPeriodLockStatus(
      auth.supabaseAdmin,
      periodKey
    );
    if (!canWriteToPeriodStatus(auth.callerProfile.tier, periodStatus)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat mengubah Manifest.',
        },
        { status: 403 }
      );
    }

    const dbStudioId = await resolveDbStudioIdForWrite(
      auth.supabaseAdmin,
      canonicalSlug
    );
    const nowIso = new Date().toISOString();

    const { data, error } = await auth.supabaseAdmin
      .from('manifests')
      .upsert(
        {
          period_key: periodKey,
          studio_id: dbStudioId,
          content,
          submitted_by: auth.callerProfile.id,
          submitted_at: nowIso,
        },
        { onConflict: 'period_key,studio_id' }
      )
      .select('id, period_key, studio_id, content, submitted_at')
      .single();

    if (error || !data) {
      return NextResponse.json(
        { ok: false, error: error?.message || 'Gagal menyimpan Manifest.' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        entry: {
          id: data.id,
          periodKey: data.period_key,
          studioSlug: canonicalSlug,
          content: data.content,
          submittedBy: auth.actorLabel,
          submittedAt: data.submitted_at ?? nowIso,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menyimpan Manifest.',
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/ops/manifest?periodKey=YYYY-MM&studioId=...
 * Strictly Tier 1 Super Access ONLY — removes persisted manifest row cleanly.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (Number(auth.callerProfile.tier) !== 1) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Hanya Tier 1 Super Access yang dapat mereset status submit Manifest.',
        },
        { status: 403 }
      );
    }

    const periodKey = (
      request.nextUrl.searchParams.get('periodKey') ?? ''
    ).trim();
    const canonicalSlug = normalizeAppSettingsStudioId(
      request.nextUrl.searchParams.get('studioId') ?? ''
    );
    if (!isValidCalendarPeriodKey(periodKey) || !canonicalSlug) {
      return NextResponse.json(
        { ok: false, error: 'Parameter periodKey dan studioId wajib valid.' },
        { status: 400 }
      );
    }

    const aliases = expandDbStudioAliases(canonicalSlug);
    const { error } = await auth.supabaseAdmin
      .from('manifests')
      .delete()
      .eq('period_key', periodKey)
      .in('studio_id', aliases);

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true, periodKey, studioSlug: canonicalSlug },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menghapus Manifest.',
      },
      { status: 500 }
    );
  }
}
