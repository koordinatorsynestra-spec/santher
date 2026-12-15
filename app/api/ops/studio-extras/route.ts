import { NextResponse, type NextRequest } from 'next/server';
import {
  readPeriodLockStatus,
  verifyActiveApiCaller,
} from '@/lib/api-caller-auth';
import { formatPersistenceDbError } from '@/lib/persistence-audit-utils';
import {
  normalizeCanonicalStudioSlug,
  normalizeStudioSlugList,
  type CanonicalStudioSlug,
} from '@/lib/rbac-scope';

const PERIOD_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const SERVER_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveValidUuid(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && SERVER_UUID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

const SLUG_TO_DISPLAY_ID: Readonly<Record<CanonicalStudioSlug, string>> = {
  synestra: 'Synestra',
  imajiro: 'Imajiro',
  clove: 'Clove',
  graviora: 'Graviora',
};

interface NoteEntryShape {
  id: string;
  text: string;
}

interface OvertimeEntryShape {
  id: string;
  studioId: string;
  memberName: string;
  role: 'Admin' | 'Artist' | 'Koordinator';
  date: string;
  hours: number;
  projectNote: string;
  ratePerHourIDR: number;
  totalOvertimeIDR: number;
  isApproved: boolean;
}

interface AdminPerfShape {
  id: string;
  studioId: string;
  personKey?: string;
  adminUserId?: string | null;
  adminName: string;
  accountId: string;
  accountName: string;
  accountIds?: string[];
  accountNames?: string[];
  targetUSD: number;
  bonusPoolIDR: number;
  sharePct?: number;
  notes?: string;
  rating?: number;
}

interface ArtistPerfShape {
  id: string;
  studioId: string;
  artistName: string;
  role: string;
  targetUSD: number;
  bonusPoolIDR: number;
  sharePct?: number;
  notes?: string;
  rating?: number;
}

interface DailyParamsShape {
  monthlyTargetUsd?: number;
  studioTargetUsd?: number;
  commissionRatePct?: number;
  perfKursOverride?: number | null;
}

interface ExtrasPayloadShape {
  ffAdditionalNotes?: NoteEntryShape[];
  nominalIdrOverrides?: Record<string, number>;
  overtimeLogs?: OvertimeEntryShape[];
  adminPerformance?: AdminPerfShape[];
  artistPerformance?: ArtistPerfShape[];
  dailyParams?: DailyParamsShape;
  monthlyHistoricalOverrides?: Record<string, Record<string, number>>;
}

function roundUsdServer(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

function canonicalizeForCompare(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') {
    return val ?? null;
  }
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeForCompare(item));
  }
  const obj = val as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] === undefined) continue;
    sorted[key] = canonicalizeForCompare(obj[key]);
  }
  return sorted;
}

function stableJsonEqual(a: unknown, b: unknown): boolean {
  return (
    JSON.stringify(canonicalizeForCompare(a)) ===
    JSON.stringify(canonicalizeForCompare(b))
  );
}

function buildExtrasKey(periodKey: string, studioSlug: CanonicalStudioSlug): string {
  return `studio_extras:${periodKey}:${studioSlug}`;
}

function buildPlatformsKey(studioSlug: CanonicalStudioSlug): string {
  return `studio_custom_platforms:${studioSlug}`;
}

function sanitizePlatforms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

function sanitizeExtrasPayload(
  raw: unknown,
  studioSlug: CanonicalStudioSlug
): ExtrasPayloadShape {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const displayStudioId = SLUG_TO_DISPLAY_ID[studioSlug];
  const out: ExtrasPayloadShape = {};

  if (obj.ffAdditionalNotes !== undefined && Array.isArray(obj.ffAdditionalNotes)) {
    const notes: NoteEntryShape[] = [];
    for (const item of obj.ffAdditionalNotes) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      if (!id) continue;
      notes.push({
        id: id.slice(0, 120),
        text: typeof rec.text === 'string' ? rec.text.slice(0, 5000) : '',
      });
    }
    out.ffAdditionalNotes = notes;
  }

  if (
    obj.nominalIdrOverrides !== undefined &&
    obj.nominalIdrOverrides &&
    typeof obj.nominalIdrOverrides === 'object'
  ) {
    const map: Record<string, number> = {};
    for (const [accId, rawVal] of Object.entries(
      obj.nominalIdrOverrides as Record<string, unknown>
    )) {
      const cleanId = accId.trim();
      if (!cleanId) continue;
      const num = Number(rawVal);
      if (Number.isFinite(num) && num >= 0) {
        map[cleanId] = Math.round(num);
      }
    }
    out.nominalIdrOverrides = map;
  }

  if (obj.overtimeLogs !== undefined && Array.isArray(obj.overtimeLogs)) {
    const logs: OvertimeEntryShape[] = [];
    for (const item of obj.overtimeLogs) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const memberName = String(rec.memberName ?? '').trim();
      if (!id || !memberName) continue;
      const rawRole = String(rec.role ?? '').trim();
      const role: OvertimeEntryShape['role'] =
        rawRole === 'Admin' || rawRole === 'Artist' || rawRole === 'Koordinator'
          ? rawRole
          : 'Artist';
      const hours = Math.max(0, Number(rec.hours) || 0);
      const ratePerHourIDR = Math.max(0, Math.round(Number(rec.ratePerHourIDR) || 0));
      const totalRaw = Number(rec.totalOvertimeIDR);
      const totalOvertimeIDR =
        Number.isFinite(totalRaw) && totalRaw >= 0
          ? Math.round(totalRaw)
          : Math.round(hours * ratePerHourIDR);
      logs.push({
        id: id.slice(0, 120),
        studioId: displayStudioId,
        memberName: memberName.slice(0, 160),
        role,
        date: String(rec.date ?? '').trim().slice(0, 32),
        hours,
        projectNote: String(rec.projectNote ?? '').trim().slice(0, 500),
        ratePerHourIDR,
        totalOvertimeIDR,
        isApproved: Boolean(rec.isApproved),
      });
    }
    out.overtimeLogs = logs;
  }

  if (obj.adminPerformance !== undefined && Array.isArray(obj.adminPerformance)) {
    const rows: AdminPerfShape[] = [];
    for (const item of obj.adminPerformance) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const personKey = String(rec.personKey ?? '').trim().slice(0, 160);
      const accountIds = Array.isArray(rec.accountIds)
        ? Array.from(
            new Set(
              rec.accountIds
                .map((v) => String(v ?? '').trim())
                .filter(Boolean)
            )
          )
        : [];
      const accountNames = Array.isArray(rec.accountNames)
        ? rec.accountNames
            .map((v) => String(v ?? '').trim().slice(0, 160))
            .filter(Boolean)
        : [];
      const accountId =
        String(rec.accountId ?? '').trim() || accountIds[0] || personKey;
      if (!id || (!accountId && !personKey)) continue;
      const adminUserIdRaw =
        rec.adminUserId === null
          ? null
          : typeof rec.adminUserId === 'string'
            ? (resolveValidUuid(rec.adminUserId) ?? undefined)
            : undefined;
      const shareNum = Number(rec.sharePct);
      const ratingNum = Number(rec.rating);
      rows.push({
        id: id.slice(0, 120),
        studioId: displayStudioId,
        ...(personKey ? { personKey } : {}),
        ...(adminUserIdRaw !== undefined ? { adminUserId: adminUserIdRaw } : {}),
        adminName: String(rec.adminName ?? '').trim().slice(0, 160),
        accountId,
        accountName: String(rec.accountName ?? '').trim().slice(0, 160),
        ...(accountIds.length > 0 ? { accountIds } : {}),
        ...(accountNames.length > 0 ? { accountNames } : {}),
        targetUSD: Math.max(0, Number(rec.targetUSD) || 0),
        bonusPoolIDR: Math.max(0, Math.round(Number(rec.bonusPoolIDR) || 0)),
        ...(Number.isFinite(shareNum)
          ? { sharePct: Math.max(0, Math.min(100, shareNum)) }
          : {}),
        ...(typeof rec.notes === 'string'
          ? { notes: rec.notes.slice(0, 1000) }
          : {}),
        ...(Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5
          ? { rating: Math.round(ratingNum) }
          : {}),
      });
    }
    out.adminPerformance = rows;
  }

  if (obj.artistPerformance !== undefined && Array.isArray(obj.artistPerformance)) {
    const rows: ArtistPerfShape[] = [];
    for (const item of obj.artistPerformance) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const artistName = String(rec.artistName ?? '').trim();
      if (!id || !artistName) continue;
      const shareNum = Number(rec.sharePct);
      const ratingNum = Number(rec.rating);
      rows.push({
        id: id.slice(0, 120),
        studioId: displayStudioId,
        artistName: artistName.slice(0, 160),
        role: String(rec.role ?? 'Core Studio Artist').trim().slice(0, 120),
        targetUSD: Math.max(0, Number(rec.targetUSD) || 0),
        bonusPoolIDR: Math.max(0, Math.round(Number(rec.bonusPoolIDR) || 0)),
        ...(Number.isFinite(shareNum)
          ? { sharePct: Math.max(0, Math.min(100, shareNum)) }
          : {}),
        ...(typeof rec.notes === 'string'
          ? { notes: rec.notes.slice(0, 1000) }
          : {}),
        ...(Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5
          ? { rating: Math.round(ratingNum) }
          : {}),
      });
    }
    out.artistPerformance = rows;
  }

  if (obj.dailyParams !== undefined && obj.dailyParams && typeof obj.dailyParams === 'object') {
    const dp = obj.dailyParams as Record<string, unknown>;
    const sanitizedDp: DailyParamsShape = {};
    if (dp.monthlyTargetUsd !== undefined) {
      const num = Number(dp.monthlyTargetUsd);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.monthlyTargetUsd = Math.max(100, num);
      }
    }
    if (dp.studioTargetUsd !== undefined) {
      const num = Number(dp.studioTargetUsd);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.studioTargetUsd = roundUsdServer(num);
      }
    }
    if (dp.commissionRatePct !== undefined) {
      const num = Number(dp.commissionRatePct);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.commissionRatePct = Math.max(0, Math.min(100, num));
      }
    }
    if (dp.perfKursOverride !== undefined) {
      if (dp.perfKursOverride === null) {
        sanitizedDp.perfKursOverride = null;
      } else {
        const num = Number(dp.perfKursOverride);
        sanitizedDp.perfKursOverride =
          Number.isFinite(num) && num > 0 ? Math.round(num) : null;
      }
    }
    out.dailyParams = sanitizedDp;
  }

  if (
    obj.monthlyHistoricalOverrides !== undefined &&
    obj.monthlyHistoricalOverrides &&
    typeof obj.monthlyHistoricalOverrides === 'object'
  ) {
    const histOut: Record<string, Record<string, number>> = {};
    for (const [pKey, accMap] of Object.entries(
      obj.monthlyHistoricalOverrides as Record<string, unknown>
    )) {
      if (!PERIOD_KEY_PATTERN.test(pKey)) continue;
      if (!accMap || typeof accMap !== 'object') continue;
      const cleanAccMap: Record<string, number> = {};
      for (const [accId, rawUsd] of Object.entries(accMap as Record<string, unknown>)) {
        const cleanAccId = accId.trim();
        const usdNum = Number(rawUsd);
        if (cleanAccId && Number.isFinite(usdNum) && usdNum >= 0) {
          cleanAccMap[cleanAccId] = roundUsdServer(usdNum);
        }
      }
      if (Object.keys(cleanAccMap).length > 0) {
        histOut[pKey] = cleanAccMap;
      }
    }
    out.monthlyHistoricalOverrides = histOut;
  }

  return out;
}

function mergeExtrasPayload(
  existing: ExtrasPayloadShape,
  patch: ExtrasPayloadShape
): ExtrasPayloadShape {
  const merged: ExtrasPayloadShape = {
    ...existing,
    ...(patch.ffAdditionalNotes !== undefined
      ? { ffAdditionalNotes: patch.ffAdditionalNotes }
      : {}),
    ...(patch.nominalIdrOverrides !== undefined
      ? { nominalIdrOverrides: patch.nominalIdrOverrides }
      : {}),
    ...(patch.overtimeLogs !== undefined ? { overtimeLogs: patch.overtimeLogs } : {}),
    ...(patch.adminPerformance !== undefined
      ? { adminPerformance: patch.adminPerformance }
      : {}),
    ...(patch.artistPerformance !== undefined
      ? { artistPerformance: patch.artistPerformance }
      : {}),
  };

  if (patch.dailyParams !== undefined) {
    merged.dailyParams = {
      ...(existing.dailyParams ?? {}),
      ...patch.dailyParams,
    };
  }

  if (patch.monthlyHistoricalOverrides !== undefined) {
    const baseHist = { ...(existing.monthlyHistoricalOverrides ?? {}) };
    for (const [pKey, accMap] of Object.entries(patch.monthlyHistoricalOverrides)) {
      baseHist[pKey] = {
        ...(baseHist[pKey] ?? {}),
        ...accMap,
      };
    }
    merged.monthlyHistoricalOverrides = baseHist;
  }

  return merged;
}

function resolveCallerStudioPermission(
  callerProfile: {
    tier: number;
    studio_ids: string[] | null;
    finance_studio_ids: string[] | null;
  },
  canonicalStudioId: CanonicalStudioSlug,
  mode: 'read' | 'write'
): boolean {
  const tier = Number(callerProfile.tier);
  if (tier === 1) return true;

  const studioScopes = normalizeStudioSlugList(callerProfile.studio_ids)
    .map((s) => normalizeCanonicalStudioSlug(s))
    .filter((s): s is CanonicalStudioSlug => Boolean(s));
  const financeScopes = normalizeStudioSlugList(callerProfile.finance_studio_ids)
    .map((s) => normalizeCanonicalStudioSlug(s))
    .filter((s): s is CanonicalStudioSlug => Boolean(s));

  const hasStudioScope = studioScopes.includes(canonicalStudioId);
  const hasFinanceScope = financeScopes.includes(canonicalStudioId);

  if (tier === 2 || tier === 3) {
    return hasStudioScope || hasFinanceScope;
  }

  if (tier === 4) {
    if (mode === 'read') return hasStudioScope || hasFinanceScope;
    return hasFinanceScope;
  }

  return false;
}

/**
 * GET /api/ops/studio-extras?periodKey=YYYY-MM&studioId=...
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
    const periodKey = String(url.searchParams.get('periodKey') ?? '').trim();
    const rawStudioId = url.searchParams.get('studioId');
    const canonicalStudioId = normalizeCanonicalStudioSlug(rawStudioId);

    if (!PERIOD_KEY_PATTERN.test(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }

    if (!canonicalStudioId) {
      return NextResponse.json(
        { ok: false, error: 'studioId tidak valid.' },
        { status: 400 }
      );
    }

    if (
      !resolveCallerStudioPermission(
        auth.callerProfile,
        canonicalStudioId,
        'read'
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `Akses ditolak untuk studio ${canonicalStudioId}.`,
        },
        { status: 403 }
      );
    }

    const extrasKey = buildExtrasKey(periodKey, canonicalStudioId);
    const platformsKey = buildPlatformsKey(canonicalStudioId);

    const { data, error } = await auth.supabaseAdmin
      .from('app_settings')
      .select('key, value, updated_at, updated_by')
      .in('key', [extrasKey, platformsKey]);

    if (error) {
      const formatted = formatPersistenceDbError(error, 'app_settings');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const rows = (data ?? []) as Array<{
      key: string;
      value: unknown;
      updated_at?: string | null;
      updated_by?: string | null;
    }>;
    const extrasRow = rows.find((r) => r.key === extrasKey) ?? null;
    const platformsRow = rows.find((r) => r.key === platformsKey) ?? null;

    const rawPlatformsValue =
      platformsRow?.value &&
      typeof platformsRow.value === 'object' &&
      !Array.isArray(platformsRow.value)
        ? (platformsRow.value as Record<string, unknown>).customPlatforms
        : platformsRow?.value;

    return NextResponse.json(
      {
        ok: true,
        periodKey,
        studioId: canonicalStudioId,
        persisted: Boolean(extrasRow || platformsRow),
        extras: sanitizeExtrasPayload(
          extrasRow?.value ?? {},
          canonicalStudioId
        ),
        customPlatforms: sanitizePlatforms(rawPlatformsValue),
        updatedAt: extrasRow?.updated_at ?? platformsRow?.updated_at ?? null,
        updatedBy: extrasRow?.updated_by ?? platformsRow?.updated_by ?? null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal memuat data sekunder studio.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * PUT /api/ops/studio-extras
 * Persists secondary studio inputs per `(periodKey, canonicalStudioId)` and
 * studio-level `customPlatforms` into `public.app_settings` (0 SQL migrations).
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

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Payload JSON tidak valid.' },
        { status: 400 }
      );
    }

    const periodKey = String(body.periodKey ?? '').trim();
    const canonicalStudioId = normalizeCanonicalStudioSlug(
      typeof body.studioId === 'string' ? body.studioId : null
    );

    if (!PERIOD_KEY_PATTERN.test(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }

    if (!canonicalStudioId) {
      return NextResponse.json(
        { ok: false, error: 'studioId tidak valid.' },
        { status: 400 }
      );
    }

    const callerTier = Number(auth.callerProfile.tier);
    const studioScopes = normalizeStudioSlugList(auth.callerProfile.studio_ids)
      .map((s) => normalizeCanonicalStudioSlug(s))
      .filter((s): s is CanonicalStudioSlug => Boolean(s));
    const financeScopes = normalizeStudioSlugList(
      auth.callerProfile.finance_studio_ids
    )
      .map((s) => normalizeCanonicalStudioSlug(s))
      .filter((s): s is CanonicalStudioSlug => Boolean(s));
    const hasStudioScope = studioScopes.includes(canonicalStudioId);
    const hasFinanceScope = financeScopes.includes(canonicalStudioId);

    if (callerTier > 3) {
      if (!hasStudioScope && !hasFinanceScope) {
        return NextResponse.json(
          {
            ok: false,
            error: `Akses ditolak untuk mengubah data studio ${canonicalStudioId}.`,
          },
          { status: 403 }
        );
      }
    } else if (
      !resolveCallerStudioPermission(
        auth.callerProfile,
        canonicalStudioId,
        'write'
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `Akses ditolak untuk mengubah data studio ${canonicalStudioId}.`,
        },
        { status: 403 }
      );
    }

    const rawExtrasInput =
      body.extras !== undefined ? body.extras : body;
    const rawExtrasObj =
      rawExtrasInput && typeof rawExtrasInput === 'object'
        ? (rawExtrasInput as Record<string, unknown>)
        : {};
    const hasRestrictedRawKeys =
      rawExtrasObj.studioParams !== undefined ||
      rawExtrasObj.bonusPoolIdr !== undefined ||
      body.studioParams !== undefined ||
      body.bonusPoolIdr !== undefined;

    const sanitizedPatch = sanitizeExtrasPayload(
      rawExtrasInput,
      canonicalStudioId
    );
    const hasPeriodExtras =
      Object.keys(sanitizedPatch).length > 0 || hasRestrictedRawKeys;
    const hasCustomPlatforms = body.customPlatforms !== undefined;

    if (!hasPeriodExtras && !hasCustomPlatforms) {
      return NextResponse.json(
        { ok: false, error: 'Tidak ada perubahan data sekunder yang dikirim.' },
        { status: 400 }
      );
    }

    if (hasPeriodExtras) {
      const periodStatus = await readPeriodLockStatus(
        auth.supabaseAdmin,
        periodKey
      );
      if (periodStatus !== 'OPEN' && callerTier !== 1) {
        return NextResponse.json(
          {
            ok: false,
            error: `Periode ${periodKey} sudah dikunci (LOCKED). Perubahan data sekunder ditolak.`,
          },
          { status: 403 }
        );
      }
    }

    const extrasKey = buildExtrasKey(periodKey, canonicalStudioId);
    const platformsKey = buildPlatformsKey(canonicalStudioId);
    const nowIso = new Date().toISOString();

    const { data: existingRows, error: existingErr } = await auth.supabaseAdmin
      .from('app_settings')
      .select('key, value')
      .in('key', [extrasKey, platformsKey]);

    if (existingErr) {
      const formatted = formatPersistenceDbError(existingErr, 'app_settings');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const existingList = (existingRows ?? []) as Array<{
      key: string;
      value: unknown;
    }>;
    const existingExtrasRow =
      existingList.find((r) => r.key === extrasKey) ?? null;
    const existingPlatformsRow =
      existingList.find((r) => r.key === platformsKey) ?? null;

    const existingRawExtrasObj =
      existingExtrasRow?.value &&
      typeof existingExtrasRow.value === 'object' &&
      !Array.isArray(existingExtrasRow.value)
        ? (existingExtrasRow.value as Record<string, unknown>)
        : {};
    const currentExtras = sanitizeExtrasPayload(
      existingExtrasRow?.value ?? {},
      canonicalStudioId
    );

    const currentRawPlatforms =
      existingPlatformsRow?.value &&
      typeof existingPlatformsRow.value === 'object' &&
      !Array.isArray(existingPlatformsRow.value)
        ? (existingPlatformsRow.value as Record<string, unknown>).customPlatforms
        : existingPlatformsRow?.value;
    const currentPlatforms = sanitizePlatforms(currentRawPlatforms);

    let effectivePatch: ExtrasPayloadShape = sanitizedPatch;
    let shouldWriteCustomPlatforms = hasCustomPlatforms;

    if (callerTier > 3) {
      const adminPerfModified =
        sanitizedPatch.adminPerformance !== undefined &&
        !stableJsonEqual(
          sanitizedPatch.adminPerformance,
          currentExtras.adminPerformance ?? []
        );
      const artistPerfModified =
        sanitizedPatch.artistPerformance !== undefined &&
        !stableJsonEqual(
          sanitizedPatch.artistPerformance,
          currentExtras.artistPerformance ?? []
        );
      const dailyParamsModified =
        sanitizedPatch.dailyParams !== undefined &&
        !stableJsonEqual(
          {
            ...(currentExtras.dailyParams ?? {}),
            ...sanitizedPatch.dailyParams,
          },
          currentExtras.dailyParams ?? {}
        );
      const studioParamsModified =
        (rawExtrasObj.studioParams !== undefined &&
          !stableJsonEqual(
            rawExtrasObj.studioParams,
            existingRawExtrasObj.studioParams
          )) ||
        (body.studioParams !== undefined &&
          !stableJsonEqual(body.studioParams, existingRawExtrasObj.studioParams));
      const bonusPoolModified =
        (rawExtrasObj.bonusPoolIdr !== undefined &&
          !stableJsonEqual(
            rawExtrasObj.bonusPoolIdr,
            existingRawExtrasObj.bonusPoolIdr
          )) ||
        (body.bonusPoolIdr !== undefined &&
          !stableJsonEqual(body.bonusPoolIdr, existingRawExtrasObj.bonusPoolIdr));

      if (
        adminPerfModified ||
        artistPerfModified ||
        dailyParamsModified ||
        studioParamsModified ||
        bonusPoolModified
      ) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Hanya Second Line ke atas (Tier 1–3) yang dapat mengubah target, bonus, atau parameter performa.',
          },
          { status: 403 }
        );
      }

      const incomingPlatforms = hasCustomPlatforms
        ? sanitizePlatforms(body.customPlatforms)
        : currentPlatforms;
      const customPlatformsModified =
        hasCustomPlatforms && !stableJsonEqual(incomingPlatforms, currentPlatforms);

      if (customPlatformsModified) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Hanya Tier 1–3 yang dapat mengubah daftar platform custom studio.',
          },
          { status: 403 }
        );
      }

      const ffNotesModified =
        sanitizedPatch.ffAdditionalNotes !== undefined &&
        !stableJsonEqual(
          sanitizedPatch.ffAdditionalNotes,
          currentExtras.ffAdditionalNotes ?? []
        );
      const nominalOverridesModified =
        sanitizedPatch.nominalIdrOverrides !== undefined &&
        !stableJsonEqual(
          sanitizedPatch.nominalIdrOverrides,
          currentExtras.nominalIdrOverrides ?? {}
        );
      const historicalOverridesModified =
        sanitizedPatch.monthlyHistoricalOverrides !== undefined &&
        !stableJsonEqual(
          sanitizedPatch.monthlyHistoricalOverrides,
          currentExtras.monthlyHistoricalOverrides ?? {}
        );

      if (
        !hasFinanceScope &&
        (ffNotesModified ||
          nominalOverridesModified ||
          historicalOverridesModified)
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: `Akses ditolak untuk mengubah data finance studio ${canonicalStudioId}.`,
          },
          { status: 403 }
        );
      }

      // Keep DB values for restricted fields strictly authoritative; persist only permitted Tier 4 fields
      const strippedPatch: ExtrasPayloadShape = {};
      if (sanitizedPatch.overtimeLogs !== undefined && (hasStudioScope || hasFinanceScope)) {
        strippedPatch.overtimeLogs = sanitizedPatch.overtimeLogs;
      }
      if (hasFinanceScope) {
        if (sanitizedPatch.ffAdditionalNotes !== undefined) {
          strippedPatch.ffAdditionalNotes = sanitizedPatch.ffAdditionalNotes;
        }
        if (sanitizedPatch.nominalIdrOverrides !== undefined) {
          strippedPatch.nominalIdrOverrides = sanitizedPatch.nominalIdrOverrides;
        }
        if (sanitizedPatch.monthlyHistoricalOverrides !== undefined) {
          strippedPatch.monthlyHistoricalOverrides =
            sanitizedPatch.monthlyHistoricalOverrides;
        }
      }
      effectivePatch = strippedPatch;
      shouldWriteCustomPlatforms = false;
    }

    const shouldWritePeriodExtras = Object.keys(effectivePatch).length > 0;
    const mergedExtras = shouldWritePeriodExtras
      ? mergeExtrasPayload(currentExtras, effectivePatch)
      : currentExtras;

    const finalPlatforms = shouldWriteCustomPlatforms
      ? sanitizePlatforms(body.customPlatforms)
      : currentPlatforms;

    const updatedByUuid = resolveValidUuid(
      auth.callerProfile.id,
      auth.callerProfile.auth_user_id
    );

    const rowsToUpsert: Array<{
      key: string;
      value: unknown;
      updated_by: string | null;
      updated_at: string;
    }> = [];

    if (shouldWritePeriodExtras) {
      rowsToUpsert.push({
        key: extrasKey,
        value: mergedExtras,
        updated_by: updatedByUuid,
        updated_at: nowIso,
      });
    }

    if (shouldWriteCustomPlatforms) {
      rowsToUpsert.push({
        key: platformsKey,
        value: { customPlatforms: finalPlatforms },
        updated_by: updatedByUuid,
        updated_at: nowIso,
      });
    }

    if (rowsToUpsert.length > 0) {
      const { error: upsertErr } = await auth.supabaseAdmin
        .from('app_settings')
        .upsert(rowsToUpsert, { onConflict: 'key' });

      if (upsertErr) {
        const formatted = formatPersistenceDbError(upsertErr, 'app_settings');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }
    }

    return NextResponse.json(
      {
        ok: true,
        periodKey,
        studioId: canonicalStudioId,
        persisted: rowsToUpsert.length > 0,
        extras: mergedExtras,
        customPlatforms: finalPlatforms,
        updatedAt: nowIso,
        updatedBy: auth.actorLabel,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal menyimpan data sekunder studio ke Supabase.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
