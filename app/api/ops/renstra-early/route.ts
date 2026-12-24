import { canFillStudioRenstraManifest } from '@/lib/monthly-gate';
import { NextResponse, type NextRequest } from 'next/server';
import { verifyActiveApiCaller } from '@/lib/api-caller-auth';
import { formatPersistenceDbError } from '@/lib/persistence-audit-utils';
import {
  canEditRenstraForPeriod,
  formatPeriodKeyToIndonesianLabel,
  getCurrentWibDateParts,
  isValidPeriodKey,
  RENSTRA_EARLY_OPEN_OVERRIDES_KEY,
  type PeriodLike,
} from '@/lib/period-utils';
import {
  normalizeCanonicalStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveValidUuid(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    const clean = typeof candidate === 'string' ? candidate.trim() : '';
    if (clean && UUID_PATTERN.test(clean)) return clean;
  }
  return null;
}

export interface EarlyRenstraItemPayload {
  id: string;
  period_key: string;
  studio_id: string;
  title: string;
  target_usd: number;
  action_plan: string | null;
  monthly_notes: string | null;
  status: string;
  updated_at?: string | null;
}

function buildEarlyRenstraItemsKey(periodKey: string): string {
  return `renstra_early_items:${periodKey.trim()}`;
}

function sanitizeEarlyRenstraRows(
  raw: unknown,
  fallbackPeriodKey: string
): EarlyRenstraItemPayload[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, EarlyRenstraItemPayload>();
  const nowIso = new Date().toISOString();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? '').trim().slice(0, 120);
    const studioSlug = normalizeCanonicalStudioSlug(
      String(rec.studio_id ?? '')
    );
    if (!id || !studioSlug) continue;
    const pkRaw = String(rec.period_key ?? '').trim();
    const pk = isValidPeriodKey(pkRaw) ? pkRaw : fallbackPeriodKey;
    const targetNum = Number(rec.target_usd);
    byId.set(id, {
      id,
      period_key: pk,
      studio_id: String(rec.studio_id ?? studioSlug).trim() || studioSlug,
      title: String(rec.title ?? '').slice(0, 500),
      target_usd:
        Number.isFinite(targetNum) && targetNum >= 0
          ? Math.round((targetNum + Number.EPSILON) * 100) / 100
          : 0,
      action_plan:
        rec.action_plan === null || rec.action_plan === undefined
          ? null
          : String(rec.action_plan),
      monthly_notes:
        rec.monthly_notes === null || rec.monthly_notes === undefined
          ? null
          : String(rec.monthly_notes),
      status: String(rec.status ?? 'Active').trim().slice(0, 60) || 'Active',
      updated_at:
        typeof rec.updated_at === 'string' && rec.updated_at.trim()
          ? rec.updated_at.trim()
          : nowIso,
    });
  }

  return Array.from(byId.values());
}

/**
 * GET /api/ops/renstra-early?periodKey=YYYY-MM
 * Reads early-open Renstra items from `public.app_settings` before a formal
 * `monthly_periods` row exists (0 SQL migrations).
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

    const url = new URL(request.url);
    const periodKey = (url.searchParams.get('periodKey') ?? '').trim();
    if (!isValidPeriodKey(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', buildEarlyRenstraItemsKey(periodKey))
      .maybeSingle();

    if (error) {
      const formatted = formatPersistenceDbError(error, 'app_settings');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const rawItems =
      data?.value &&
      typeof data.value === 'object' &&
      Array.isArray((data.value as { items?: unknown }).items)
        ? (data.value as { items: unknown[] }).items
        : [];
    const allItems = sanitizeEarlyRenstraRows(rawItems, periodKey);

    const tier = Number(auth.callerProfile.tier);
    const allowedSlugs = new Set([
      ...normalizeStudioSlugList(auth.callerProfile.studio_ids ?? []),
      ...normalizeStudioSlugList(auth.callerProfile.finance_studio_ids ?? []),
    ]);

    const scopedItems =
      tier === 1
        ? allItems
        : allItems.filter((row) => {
            const slug = normalizeCanonicalStudioSlug(row.studio_id);
            return Boolean(slug && allowedSlugs.has(slug));
          });

    return NextResponse.json(
      { ok: true, periodKey, items: scopedItems },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat data awal Renstra.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ops/renstra-early
 * Persists early-open Renstra items for next month into `public.app_settings`
 * strictly gated by `canEditRenstraForPeriod` (Tier 1–3 only, Tier 4 rejected 403).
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

    const tier = Number(auth.callerProfile.tier);
    if (tier > 3) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1–3 yang dapat mengubah papan Renstra.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      periodKey?: string;
      rows?: unknown[];
    } | null;
    const periodKey = String(body?.periodKey ?? '').trim();
    if (!isValidPeriodKey(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }

    const incomingRows = sanitizeEarlyRenstraRows(body?.rows ?? [], periodKey);
    if (
      incomingRows.some(
        (r) =>
          !canFillStudioRenstraManifest(
            auth.callerProfile,
            String((r as { studio_id?: unknown }).studio_id ?? '')
          )
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Renstra Graviora hanya dapat diisi oleh Fendi Ardha atau Bahar Sukoco.',
        },
        { status: 403 }
      );
    }
    if (incomingRows.length === 0) {
      return NextResponse.json({
        ok: true,
        periodKey,
        persisted: false,
        items: [],
      });
    }

    const [periodsRes, overrideRes, existingRes] = await Promise.all([
      auth.supabaseAdmin
        .from('monthly_periods')
        .select('period_key, label, status, fx_rate'),
      auth.supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', RENSTRA_EARLY_OPEN_OVERRIDES_KEY)
        .maybeSingle(),
      auth.supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', buildEarlyRenstraItemsKey(periodKey))
        .maybeSingle(),
    ]);

    if (periodsRes.error) {
      const formatted = formatPersistenceDbError(
        periodsRes.error,
        'monthly_periods'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const periods: PeriodLike[] = (periodsRes.data ?? []).map((p) => {
      const pk = String((p as { period_key?: unknown }).period_key ?? '').trim();
      const rawStatus = (p as { status?: unknown }).status;
      return {
        period_key: pk,
        label:
          String((p as { label?: unknown }).label ?? '').trim() ||
          formatPeriodKeyToIndonesianLabel(pk),
        status: rawStatus === 'LOCKED' ? 'LOCKED' : 'OPEN',
      };
    });

    const overrideVal = overrideRes.data?.value as unknown;
    const manualKeys: string[] = Array.isArray(overrideVal)
      ? overrideVal.map((k) => String(k ?? '').trim()).filter(isValidPeriodKey)
      : overrideVal &&
          typeof overrideVal === 'object' &&
          Array.isArray(
            (overrideVal as { enabledPeriodKeys?: unknown }).enabledPeriodKeys
          )
        ? (
            overrideVal as { enabledPeriodKeys: unknown[] }
          ).enabledPeriodKeys
            .map((k) => String(k ?? '').trim())
            .filter(isValidPeriodKey)
        : [];

    if (
      !canEditRenstraForPeriod(
        periodKey,
        periods,
        tier,
        getCurrentWibDateParts(),
        manualKeys
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `Periode ${periodKey} belum dibuka untuk pengisian awal Renstra.`,
        },
        { status: 403 }
      );
    }

    const callerStudios = new Set(
      normalizeStudioSlugList(auth.callerProfile.studio_ids ?? [])
    );
    if (tier !== 1) {
      for (const row of incomingRows) {
        const slug = normalizeCanonicalStudioSlug(row.studio_id);
        if (!slug || !callerStudios.has(slug)) {
          return NextResponse.json(
            {
              ok: false,
              error: `Akses ditolak untuk menulis Renstra studio ${row.studio_id}.`,
            },
            { status: 403 }
          );
        }
      }
    }

    const existingRaw =
      existingRes.data?.value &&
      typeof existingRes.data.value === 'object' &&
      Array.isArray((existingRes.data.value as { items?: unknown }).items)
        ? (existingRes.data.value as { items: unknown[] }).items
        : [];
    const mergedMap = new Map<string, EarlyRenstraItemPayload>();
    for (const prevRow of sanitizeEarlyRenstraRows(existingRaw, periodKey)) {
      mergedMap.set(prevRow.id, prevRow);
    }
    for (const nextRow of incomingRows) {
      mergedMap.set(nextRow.id, nextRow);
    }
    const mergedItems = Array.from(mergedMap.values());

    const updatedByUuid = resolveValidUuid(
      auth.callerProfile.id,
      auth.callerProfile.auth_user_id
    );
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        {
          key: buildEarlyRenstraItemsKey(periodKey),
          value: { items: mergedItems },
          updated_by: updatedByUuid,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );

    if (upsertErr) {
      const formatted = formatPersistenceDbError(upsertErr, 'app_settings');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    return NextResponse.json(
      { ok: true, periodKey, persisted: true, items: incomingRows },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan data awal Renstra.',
      },
      { status: 500 }
    );
  }
}
