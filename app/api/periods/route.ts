import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';
import {
  formatPeriodKeyToIndonesianLabel,
  getCurrentWibDateParts,
  getCurrentWibPeriodKey,
  getPeriodsEligibleForAutoLock,
  getRenstraEarlyOpenPeriodKey,
  isValidPeriodKey,
  PERIOD_AUTO_LOCK_OVERRIDES_KEY,
  RENSTRA_EARLY_OPEN_OVERRIDES_KEY,
  sortPeriodsDescending,
  validatePeriodDeletionGuard,
} from '@/lib/period-utils';
import { formatPersistenceDbError } from '@/lib/persistence-audit-utils';
import { runPeriodCarryOverInSupabase } from '@/lib/daily-carryover';
import {
  buildEarlyManifestKey,
  earlyManifestStoreToRows,
  parseEarlyManifestStore,
} from '@/lib/manifest-early';

interface CallerProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  tier: number;
  is_active: boolean;
  session_revoked_at: string | null;
}

interface PeriodRow {
  period_key: string;
  label: string;
  status: 'OPEN' | 'LOCKED';
  fx_rate: number;
  locked_at: string | null;
  locked_by: string | null;
}

async function verifyActiveCaller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE } as CallerProfile,
    };
  }

  const supabase = await createClient();
  const {
    data: { user: authUser },
    error: authErr,
  } = await supabase.auth.getUser();

  if (authErr || !authUser) {
    return { ok: false as const, status: 401, error: 'Sesi tidak valid.' };
  }

  const supabaseAdmin = createAdminClient();
  const callerEmail = (authUser.email ?? '').trim().toLowerCase();

  const { data: candidates, error: lookupErr } = await supabaseAdmin
    .from('users')
    .select(
      'id, auth_user_id, email, tier, is_active, session_revoked_at'
    )
    .or(
      callerEmail
        ? `auth_user_id.eq.${authUser.id},email.eq.${callerEmail}`
        : `auth_user_id.eq.${authUser.id}`
    )
    .limit(2);

  if (lookupErr) {
    return {
      ok: false as const,
      status: 500,
      error: 'Gagal memverifikasi sesi pengguna.',
    };
  }

  const callerProfile = (candidates?.find((u) => u.auth_user_id === authUser.id) ??
    candidates?.find((u) => u.email.toLowerCase() === callerEmail) ??
    null) as CallerProfile | null;

  if (
    !callerProfile ||
    callerProfile.is_active !== true ||
    isSessionRevoked(
      authUser.last_sign_in_at,
      callerProfile.session_revoked_at
    ) ||
    isSessionExpiredByWeeklyReset(authUser.last_sign_in_at)
  ) {
    return {
      ok: false as const,
      status: 401,
      error: 'Sesi Anda tidak aktif atau telah kedaluwarsa.',
    };
  }

  return { ok: true as const, supabaseAdmin, callerProfile };
}

function normalizePeriodRows(rows: unknown[]): PeriodRow[] {
  return sortPeriodsDescending(
    rows.map((raw) => {
      const r = raw as Record<string, unknown>;
      const periodKey = String(r.period_key ?? '').trim();
      return {
        period_key: periodKey,
        label:
          typeof r.label === 'string' && r.label.trim()
            ? r.label.trim()
            : formatPeriodKeyToIndonesianLabel(periodKey),
        status: r.status === 'LOCKED' ? 'LOCKED' : 'OPEN',
        fx_rate: Math.max(1, Math.round(Number(r.fx_rate) || 17000)),
        locked_at: typeof r.locked_at === 'string' ? r.locked_at : null,
        locked_by: typeof r.locked_by === 'string' ? r.locked_by : null,
      };
    })
  );
}

const PERIOD_DEPENDENT_TABLES = [
  'outsource_projects',
  'order_entries',
  'inbox_entries',
  'weekly_reports',
  'ff_items',
  'equity_records',
  'renstra_items',
  'manifests',
  'payslips',
  'monthly_snapshots',
] as const;

type PeriodDependentTable = (typeof PERIOD_DEPENDENT_TABLES)[number];

async function readManualUnlockedPeriodKeys(
  supabaseAdmin: ReturnType<typeof createAdminClient>
): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', PERIOD_AUTO_LOCK_OVERRIDES_KEY)
      .maybeSingle();
    if (error || !data?.value) return [];
    const rawVal = data.value as unknown;
    const arr = Array.isArray(rawVal)
      ? rawVal
      : typeof rawVal === 'object' &&
          rawVal !== null &&
          Array.isArray(
            (rawVal as { unlockedPeriodKeys?: unknown }).unlockedPeriodKeys
          )
        ? (rawVal as { unlockedPeriodKeys: unknown[] }).unlockedPeriodKeys
        : [];
    return Array.from(
      new Set(
        arr
          .map((item) => String(item ?? '').trim())
          .filter((pk) => isValidPeriodKey(pk))
      )
    );
  } catch {
    return [];
  }
}

async function writeManualUnlockedPeriodKeys(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  keys: readonly string[],
  actorUserId?: string | null
): Promise<void> {
  const cleanKeys = Array.from(
    new Set(
      keys
        .map((k) => String(k ?? '').trim())
        .filter((pk) => isValidPeriodKey(pk))
    )
  ).sort((a, b) => b.localeCompare(a));

  try {
    await supabaseAdmin.from('app_settings').upsert(
      {
        key: PERIOD_AUTO_LOCK_OVERRIDES_KEY,
        value: { unlockedPeriodKeys: cleanKeys },
        updated_by: actorUserId ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  } catch {
    // Non-fatal if app_settings table is not yet provisioned
  }
}

async function readRenstraEarlyOpenOverrides(
  supabaseAdmin: ReturnType<typeof createAdminClient>
): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', RENSTRA_EARLY_OPEN_OVERRIDES_KEY)
      .maybeSingle();
    if (error || !data?.value) return [];
    const rawVal = data.value as unknown;
    const arr = Array.isArray(rawVal)
      ? rawVal
      : typeof rawVal === 'object' &&
          rawVal !== null &&
          Array.isArray(
            (rawVal as { enabledPeriodKeys?: unknown }).enabledPeriodKeys
          )
        ? (rawVal as { enabledPeriodKeys: unknown[] }).enabledPeriodKeys
        : [];
    return Array.from(
      new Set(
        arr
          .map((item) => String(item ?? '').trim())
          .filter((pk) => isValidPeriodKey(pk))
      )
    );
  } catch {
    return [];
  }
}

async function writeRenstraEarlyOpenOverrides(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  keys: readonly string[],
  actorUserId?: string | null
): Promise<void> {
  const cleanKeys = Array.from(
    new Set(
      keys
        .map((k) => String(k ?? '').trim())
        .filter((pk) => isValidPeriodKey(pk))
    )
  ).sort((a, b) => b.localeCompare(a));

  const validUuid =
    actorUserId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      actorUserId
    )
      ? actorUserId
      : null;

  await supabaseAdmin.from('app_settings').upsert(
    {
      key: RENSTRA_EARLY_OPEN_OVERRIDES_KEY,
      value: { enabledPeriodKeys: cleanKeys },
      updated_by: validUuid,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
}

/** Promotes early Manifestasi (app_settings `manifest_early:YYYY-MM`) into public.manifests. */
async function promoteEarlyManifestsToTable(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  periodKey: string
): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', buildEarlyManifestKey(periodKey))
      .maybeSingle();
    if (error || !data?.value) return;
    const rows = earlyManifestStoreToRows(parseEarlyManifestStore(data.value), periodKey);
    for (const row of rows) {
      // Never overwrite a Manifestasi already submitted inside the period.
      await supabaseAdmin
        .from('manifests')
        .upsert(row, { onConflict: 'period_key,studio_id', ignoreDuplicates: true });
    }
  } catch {
    // Non-fatal: early Manifestasi stays readable via /api/ops/manifest fallback.
  }
}

async function promoteEarlyRenstraItemsToTable(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  periodKey: string
): Promise<void> {
  try {
    const settingsKey = `renstra_early_items:${periodKey.trim()}`;
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', settingsKey)
      .maybeSingle();
    if (error || !data?.value) return;
    const rawItems =
      typeof data.value === 'object' &&
      Array.isArray((data.value as { items?: unknown }).items)
        ? (data.value as { items: Array<Record<string, unknown>> }).items
        : [];
    if (rawItems.length === 0) return;

    const rowsToPromote = rawItems
      .map((item) => {
        const id = String(item.id ?? '').trim();
        const studioId = String(item.studio_id ?? '').trim();
        if (!id || !studioId) return null;
        return {
          id,
          period_key: periodKey,
          studio_id: studioId,
          title: String(item.title ?? ''),
          target_usd: Number(item.target_usd) || 0,
          action_plan:
            item.action_plan === null || item.action_plan === undefined
              ? null
              : String(item.action_plan),
          monthly_notes:
            item.monthly_notes === null || item.monthly_notes === undefined
              ? null
              : String(item.monthly_notes),
          status: String(item.status ?? 'Active') || 'Active',
        };
      })
      .filter((r): r is NonNullable<typeof r> => Boolean(r));

    if (rowsToPromote.length > 0) {
      await supabaseAdmin
        .from('renstra_items')
        .upsert(rowsToPromote, { onConflict: 'id' });
    }
  } catch {
    // Non-fatal: early-open reads remain accessible via fallback route
  }
}

/**
 * GET /api/periods
 * Returns all `public.monthly_periods` sorted descending (newest first).
 * Automatically provisions the current calendar month in Asia/Jakarta (WIB, YYYY-MM)
 * as `status: 'OPEN', fx_rate: 17000` if it does not exist yet so month rollovers
 * (December 2026 and every future month) happen automatically with zero manual DB edits.
 */
export async function GET() {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const currentWibPeriodKey = getCurrentWibPeriodKey();

    const { data: initialRows, error: fetchErr } = await auth.supabaseAdmin
      .from('monthly_periods')
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .order('period_key', { ascending: false });

    if (fetchErr) {
      const formatted = formatPersistenceDbError(fetchErr, 'monthly_periods');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    let periods = normalizePeriodRows(initialRows ?? []);
    let autoProvisioned = false;
    let carriedOrdersCount = 0;
    let carriedOutsourcesCount = 0;

    if (!periods.some((p) => p.period_key === currentWibPeriodKey)) {
      const { data: inserted, error: upsertErr } = await auth.supabaseAdmin
        .from('monthly_periods')
        .upsert(
          {
            period_key: currentWibPeriodKey,
            label: formatPeriodKeyToIndonesianLabel(currentWibPeriodKey),
            status: 'OPEN',
            fx_rate: 17000,
          },
          { onConflict: 'period_key', ignoreDuplicates: true }
        )
        .select('period_key, label, status, fx_rate, locked_at, locked_by');

      if (!upsertErr) {
        autoProvisioned = true;
        if (inserted && inserted.length > 0) {
          periods = normalizePeriodRows([...(initialRows ?? []), ...inserted]);
        } else {
          const { data: refreshed } = await auth.supabaseAdmin
            .from('monthly_periods')
            .select('period_key, label, status, fx_rate, locked_at, locked_by')
            .order('period_key', { ascending: false });
          if (refreshed) {
            periods = normalizePeriodRows(refreshed);
          }
        }

        // Automatically carry over ALL unfinished Order Progress & Lempar Kerjaan into the brand-new WIB month
        const carryRes = await runPeriodCarryOverInSupabase(
          auth.supabaseAdmin,
          currentWibPeriodKey
        ).catch(() => null);
        if (carryRes?.ok) {
          carriedOrdersCount = carryRes.carriedOrdersCount;
          carriedOutsourcesCount = carryRes.carriedOutsourcesCount;
        }
        await promoteEarlyRenstraItemsToTable(
          auth.supabaseAdmin,
          currentWibPeriodKey
        );
        await promoteEarlyManifestsToTable(auth.supabaseAdmin, currentWibPeriodKey);
      }
    } else {
      // If the current WIB period is OPEN (e.g. 2026-12 pre-created empty) and has 0 order/outsource rows,
      // run idempotent carry-over automatically so unfinished previous-month rows always appear reliably.
      const activeWibPeriod = periods.find(
        (p) => p.period_key === currentWibPeriodKey
      );
      if (activeWibPeriod?.status === 'OPEN') {
        const [ordCountRes, outCountRes] = await Promise.all([
          auth.supabaseAdmin
            .from('order_entries')
            .select('id', { count: 'exact', head: true })
            .eq('period_key', currentWibPeriodKey),
          auth.supabaseAdmin
            .from('outsource_projects')
            .select('id', { count: 'exact', head: true })
            .eq('period_key', currentWibPeriodKey),
        ]);
        const existingOrdCount = ordCountRes.error
          ? -1
          : Number(ordCountRes.count ?? 0);
        const existingOutCount = outCountRes.error
          ? -1
          : Number(outCountRes.count ?? 0);
        if (existingOrdCount === 0 && existingOutCount === 0) {
          const carryRes = await runPeriodCarryOverInSupabase(
            auth.supabaseAdmin,
            currentWibPeriodKey
          ).catch(() => null);
          if (carryRes?.ok) {
            carriedOrdersCount = carryRes.carriedOrdersCount;
            carriedOutsourcesCount = carryRes.carriedOutsourcesCount;
          }
        }
      }
    }

    // Auto-Lock Otomatis Minggu ke-2 (mulai tanggal 10 WIB), menghormati manual unlock override Super Admin
    const manuallyUnlockedKeys = await readManualUnlockedPeriodKeys(
      auth.supabaseAdmin
    );
    const autoLockEligibleKeys = getPeriodsEligibleForAutoLock(
      periods,
      getCurrentWibDateParts(),
      manuallyUnlockedKeys
    );
    let autoLockedKeys: string[] = [];

    if (autoLockEligibleKeys.length > 0) {
      const lockedNowIso = new Date().toISOString();
      const { error: autoLockErr } = await auth.supabaseAdmin
        .from('monthly_periods')
        .update({
          status: 'LOCKED',
          locked_at: lockedNowIso,
        })
        .in('period_key', autoLockEligibleKeys)
        .eq('status', 'OPEN');

      if (!autoLockErr) {
        autoLockedKeys = autoLockEligibleKeys;
        const lockedSet = new Set(autoLockedKeys);
        periods = periods.map((p) =>
          lockedSet.has(p.period_key)
            ? { ...p, status: 'LOCKED', locked_at: lockedNowIso }
            : p
        );
      }
    }

    const manualEarlyRenstraKeys = await readRenstraEarlyOpenOverrides(
      auth.supabaseAdmin
    );
    const renstraEarlyOpenPeriodKey = getRenstraEarlyOpenPeriodKey(
      periods,
      getCurrentWibDateParts(),
      manualEarlyRenstraKeys
    );

    return NextResponse.json(
      {
        ok: true,
        periods,
        currentWibPeriodKey,
        renstraEarlyOpenPeriodKey,
        manualEarlyRenstraKeys,
        autoProvisioned,
        autoLockedKeys,
        carriedOrdersCount,
        carriedOutsourcesCount,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar periode bulanan.',
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/periods (Tier 1 Super Admin ONLY)
 * Creates or opens a new monthly period (e.g., opening `2026-12` ahead of Dec 1).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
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
          error: 'Hanya Tier 1 Super Admin yang dapat membuka bulan baru.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      period_key?: string;
      label?: string;
      fx_rate?: number;
      status?: 'OPEN' | 'LOCKED';
    };

    const periodKey = (body.period_key ?? '').trim();
    if (!isValidPeriodKey(periodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Format period_key harus YYYY-MM (contoh: 2026-12).',
        },
        { status: 400 }
      );
    }

    const label =
      (body.label ?? '').trim() || formatPeriodKeyToIndonesianLabel(periodKey);
    const fxRate = Math.max(1, Math.round(Number(body.fx_rate) || 17000));
    const status: 'OPEN' | 'LOCKED' =
      body.status === 'LOCKED' ? 'LOCKED' : 'OPEN';

    const { data: upserted, error: upsertErr } = await auth.supabaseAdmin
      .from('monthly_periods')
      .upsert(
        {
          period_key: periodKey,
          label,
          status,
          fx_rate: fxRate,
          locked_at: status === 'LOCKED' ? new Date().toISOString() : null,
          locked_by: status === 'LOCKED' ? auth.callerProfile.id : null,
        },
        { onConflict: 'period_key' }
      )
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .single();

    if (upsertErr) {
      const formatted = formatPersistenceDbError(upsertErr, 'monthly_periods');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const { data: allRows } = await auth.supabaseAdmin
      .from('monthly_periods')
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .order('period_key', { ascending: false });

    // Automatically carry over ALL unfinished Order Progress & Lempar Kerjaan when opening a new OPEN period
    let carriedOrdersCount = 0;
    let carriedOutsourcesCount = 0;
    if (status === 'OPEN') {
      const carryRes = await runPeriodCarryOverInSupabase(
        auth.supabaseAdmin,
        periodKey
      ).catch(() => null);
      if (carryRes?.ok) {
        carriedOrdersCount = carryRes.carriedOrdersCount;
        carriedOutsourcesCount = carryRes.carriedOutsourcesCount;
      }
      await promoteEarlyRenstraItemsToTable(auth.supabaseAdmin, periodKey);
    }

    const normalizedSingle = normalizePeriodRows([upserted])[0];
    return NextResponse.json({
      ok: true,
      period: normalizedSingle,
      periods: normalizePeriodRows(allRows ?? [upserted]),
      carriedOrdersCount,
      carriedOutsourcesCount,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal membuka periode baru.',
      },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/periods (Tier 1 Super Admin ONLY)
 * Toggles an existing period between `OPEN` and `LOCKED` (and optionally updates `fx_rate`).
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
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
          error: 'Hanya Tier 1 Super Admin yang dapat mengunci/membuka periode.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      period_key?: string;
      status?: 'OPEN' | 'UNLOCKED' | 'LOCKED';
      fx_rate?: number;
      renstraEarlyOpen?: boolean;
    };

    const periodKey = (body.period_key ?? '').trim();
    if (!isValidPeriodKey(periodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Format period_key tidak valid (harus YYYY-MM).',
        },
        { status: 400 }
      );
    }

    if (
      typeof body.renstraEarlyOpen === 'boolean' &&
      body.status === undefined &&
      body.fx_rate === undefined
    ) {
      const currentEarlyOverrides = await readRenstraEarlyOpenOverrides(
        auth.supabaseAdmin
      );
      const nextEarlyOverrides = body.renstraEarlyOpen
        ? Array.from(new Set([...currentEarlyOverrides, periodKey]))
        : currentEarlyOverrides.filter((k) => k !== periodKey);
      await writeRenstraEarlyOpenOverrides(
        auth.supabaseAdmin,
        nextEarlyOverrides,
        auth.callerProfile.id
      );

      const { data: allRows, error: listErr } = await auth.supabaseAdmin
        .from('monthly_periods')
        .select('period_key, label, status, fx_rate, locked_at, locked_by')
        .order('period_key', { ascending: false });

      if (listErr) {
        const formatted = formatPersistenceDbError(listErr, 'monthly_periods');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }

      const normalizedPeriods = normalizePeriodRows(allRows ?? []);
      const renstraEarlyOpenPeriodKey = getRenstraEarlyOpenPeriodKey(
        normalizedPeriods,
        getCurrentWibDateParts(),
        nextEarlyOverrides
      );

      return NextResponse.json(
        {
          ok: true,
          periodKey,
          renstraEarlyOpen: body.renstraEarlyOpen,
          renstraEarlyOpenPeriodKey,
          manualEarlyRenstraKeys: nextEarlyOverrides,
          periods: normalizedPeriods,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const normalizedStatus: 'OPEN' | 'LOCKED' | null =
      body.status === 'OPEN' || body.status === 'UNLOCKED'
        ? 'OPEN'
        : body.status === 'LOCKED'
          ? 'LOCKED'
          : null;

    if (!normalizedStatus) {
      return NextResponse.json(
        { ok: false, error: 'Status harus OPEN, UNLOCKED, atau LOCKED.' },
        { status: 400 }
      );
    }

    const patch: Record<string, unknown> = {
      status: normalizedStatus,
      locked_at: normalizedStatus === 'LOCKED' ? new Date().toISOString() : null,
      locked_by: normalizedStatus === 'LOCKED' ? auth.callerProfile.id : null,
    };
    if (body.fx_rate !== undefined && Number(body.fx_rate) > 0) {
      patch.fx_rate = Math.round(Number(body.fx_rate));
    }

    const { data: updated, error: updateErr } = await auth.supabaseAdmin
      .from('monthly_periods')
      .update(patch)
      .eq('period_key', periodKey)
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .single();

    if (updateErr) {
      return NextResponse.json(
        { ok: false, error: updateErr.message },
        { status: 500 }
      );
    }

    // Keep manual unlock override list in sync so GET /api/periods respects intentional Super Admin unlocks
    const currentOverrides = await readManualUnlockedPeriodKeys(
      auth.supabaseAdmin
    );
    const nextOverrides =
      normalizedStatus === 'OPEN'
        ? Array.from(new Set([...currentOverrides, periodKey]))
        : currentOverrides.filter((k) => k !== periodKey);
    await writeManualUnlockedPeriodKeys(
      auth.supabaseAdmin,
      nextOverrides,
      auth.callerProfile.id
    );

    const { data: allRows } = await auth.supabaseAdmin
      .from('monthly_periods')
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .order('period_key', { ascending: false });

    return NextResponse.json(
      {
        ok: true,
        period: normalizePeriodRows([updated])[0],
        periods: normalizePeriodRows(allRows ?? [updated]),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mengubah status periode bulanan.',
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/periods (Tier 1 Super Admin ONLY)
 * Permanently deletes an OPEN monthly period (with safety guardrails for LOCKED,
 * sole remaining period, and non-empty period rows requiring explicit `force: true`).
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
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
          error: 'Hanya Tier 1 Super Admin yang dapat menghapus periode bulanan.',
        },
        { status: 403 }
      );
    }

    const url = new URL(request.url);
    let periodKey = (
      url.searchParams.get('periodKey') ??
      url.searchParams.get('period_key') ??
      ''
    ).trim();
    let force =
      url.searchParams.get('force') === 'true' ||
      url.searchParams.get('force') === '1';

    if (!periodKey || !force) {
      try {
        const body = (await request.json()) as {
          periodKey?: string;
          period_key?: string;
          force?: boolean;
        };
        if (!periodKey) {
          periodKey = String(body.periodKey ?? body.period_key ?? '').trim();
        }
        if (body.force === true) {
          force = true;
        }
      } catch {
        // Optional JSON body — query params are sufficient
      }
    }

    const { data: initialRows, error: fetchErr } = await auth.supabaseAdmin
      .from('monthly_periods')
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .order('period_key', { ascending: false });

    if (fetchErr) {
      const formatted = formatPersistenceDbError(fetchErr, 'monthly_periods');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const periods = normalizePeriodRows(initialRows ?? []);
    const guard = validatePeriodDeletionGuard(periods, periodKey);
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error },
        { status: guard.status }
      );
    }

    // Count existing records across all period-scoped tables in parallel
    const countResults = await Promise.all(
      PERIOD_DEPENDENT_TABLES.map(async (table) => {
        const { count, error } = await auth.supabaseAdmin
          .from(table)
          .select('*', { count: 'exact', head: true })
          .eq('period_key', periodKey);
        return {
          table,
          count: error ? 0 : Number(count ?? 0),
        };
      })
    );

    const breakdown: Partial<Record<PeriodDependentTable, number>> = {};
    let totalRows = 0;
    for (const item of countResults) {
      if (item.count > 0) {
        breakdown[item.table] = item.count;
        totalRows += item.count;
      }
    }

    if (totalRows > 0 && !force) {
      return NextResponse.json(
        {
          ok: false,
          requiresForce: true,
          periodKey,
          totalRows,
          breakdown,
          error: `Periode ${guard.target.label} masih memiliki ${totalRows} data tersimpan. Konfirmasi hapus permanen diperlukan.`,
        },
        { status: 409 }
      );
    }

    // Delete dependent period rows cleanly in FK-safe order
    if (totalRows > 0) {
      for (const table of PERIOD_DEPENDENT_TABLES) {
        if (!breakdown[table]) continue;
        const { error: delDepErr } = await auth.supabaseAdmin
          .from(table)
          .delete()
          .eq('period_key', periodKey);
        if (delDepErr) {
          return NextResponse.json(
            {
              ok: false,
              error: `Gagal menghapus data pada ${table}: ${delDepErr.message}`,
            },
            { status: 500 }
          );
        }
      }
    }

    const { error: delPeriodErr } = await auth.supabaseAdmin
      .from('monthly_periods')
      .delete()
      .eq('period_key', periodKey);

    if (delPeriodErr) {
      return NextResponse.json(
        { ok: false, error: delPeriodErr.message },
        { status: 500 }
      );
    }

    // Clean up periodKey from auto-lock overrides if present
    const currentOverrides = await readManualUnlockedPeriodKeys(
      auth.supabaseAdmin
    );
    if (currentOverrides.includes(periodKey)) {
      await writeManualUnlockedPeriodKeys(
        auth.supabaseAdmin,
        currentOverrides.filter((k) => k !== periodKey),
        auth.callerProfile.id
      );
    }

    const { data: remainingRows } = await auth.supabaseAdmin
      .from('monthly_periods')
      .select('period_key, label, status, fx_rate, locked_at, locked_by')
      .order('period_key', { ascending: false });

    return NextResponse.json(
      {
        ok: true,
        deletedPeriodKey: periodKey,
        deletedRowsCount: totalRows,
        periods: normalizePeriodRows(remainingRows ?? []),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menghapus periode bulanan.',
      },
      { status: 500 }
    );
  }
}
