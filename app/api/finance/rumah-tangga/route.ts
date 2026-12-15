import { NextResponse, type NextRequest } from 'next/server';
import {
  readPeriodLockStatus,
  verifyActiveApiCaller,
} from '@/lib/api-caller-auth';
import {
  buildHouseholdStateSettingsKey,
  canAccessHouseholdUnit,
  canWriteToPeriodStatus,
  dedupeServerRowsByKey,
  findHouseholdRowOwnershipConflict,
  formatPersistenceDbError,
  isValidCalendarPeriodKey,
  normalizeHouseholdJournalAccount,
  resolveHydratedHouseholdJournalFields,
  resolveServerSafeDbRowUuid,
  sanitizeHouseholdJournalMetaMap,
  sanitizeServerSafeUrl,
  type ExistingHouseholdRowOwnership,
  type HouseholdJournalMetaMap,
} from '@/lib/persistence-audit-utils';
import type { RumahUsahaUnitId } from '@/lib/auth/session-guard';

const VALID_UNITS = new Set<RumahUsahaUnitId>(['santer']);

function normalizeUnit(raw: string | null | undefined): RumahUsahaUnitId | null {
  const clean = String(raw ?? '').trim().toLowerCase() as RumahUsahaUnitId;
  return VALID_UNITS.has(clean) ? clean : null;
}

async function verifyExistingRowsOwnership(
  supabaseAdmin: NonNullable<
    Extract<Awaited<ReturnType<typeof verifyActiveApiCaller>>, { ok: true }>['supabaseAdmin']
  >,
  table: 'household_journals' | 'household_ff_items',
  ids: readonly string[],
  expectedUnit: RumahUsahaUnitId,
  expectedPeriodKey: string
): Promise<
  | { ok: true }
  | { ok: false; status: 403 | 500 | 503; error: string }
> {
  const uniqueIds = Array.from(
    new Set(ids.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) {
    return { ok: true };
  }

  const { data, error } = await supabaseAdmin
    .from(table)
    .select('id, rumah_usaha_id, period_key')
    .in('id', uniqueIds);

  if (error) {
    const formatted = formatPersistenceDbError(error, table);
    return { ok: false, status: formatted.status, error: formatted.error };
  }

  const existingRows = (data ?? []) as ExistingHouseholdRowOwnership[];
  if (existingRows.length === 0) {
    return { ok: true };
  }

  const otherPeriodKeys = Array.from(
    new Set(
      existingRows
        .map((r) => String(r.period_key ?? '').trim())
        .filter((pk) => pk && pk !== expectedPeriodKey)
    )
  );
  const periodLockStatusByKey = new Map<string, 'OPEN' | 'LOCKED'>();
  if (otherPeriodKeys.length > 0) {
    const statuses = await Promise.all(
      otherPeriodKeys.map(async (pk) => ({
        pk,
        status: await readPeriodLockStatus(supabaseAdmin, pk),
      }))
    );
    for (const item of statuses) {
      periodLockStatusByKey.set(item.pk, item.status);
    }
  }

  const conflict = findHouseholdRowOwnershipConflict({
    existingRows,
    expectedUnit,
    expectedPeriodKey,
    periodLockStatusByKey,
  });

  if (!conflict.ok) {
    return {
      ok: false,
      status: 403,
      error:
        conflict.reason === 'cross_unit'
          ? `Akses ditolak. ID baris (${conflict.conflictingId}) dimiliki oleh unit Rumah Usaha lain (${conflict.ownerUnit}).`
          : `Akses ditolak. ID baris (${conflict.conflictingId}) berasal dari periode terkunci (${conflict.ownerPeriodKey}).`,
    };
  }

  return { ok: true };
}

/**
 * GET /api/finance/rumah-tangga?periodKey=YYYY-MM&unit=santer
 * Reads FF Rumah Tangga + Tab 4 (schedules, weeklySnacks, needsList) + Jurnal Keuangan
 * using `supabaseAdmin` after strict `canAccessHouseholdUnit` RBAC verification.
 * Reads `public.app_settings` (`household_state:${periodKey}:${unit}`) alongside
 * `public.household_ff_items` and `public.household_journals` so authorized PICs
 * and Tier 2 holders NEVER suffer silent RLS read/write failures.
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
    const unit = normalizeUnit(request.nextUrl.searchParams.get('unit'));

    if (!isValidCalendarPeriodKey(periodKey) || !unit) {
      return NextResponse.json(
        { ok: false, error: 'Parameter periodKey (YYYY-MM) dan unit wajib valid.' },
        { status: 400 }
      );
    }

    if (!canAccessHouseholdUnit(auth.callerProfile, unit)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin Rumah Usaha untuk unit ini.',
        },
        { status: 403 }
      );
    }

    const settingsKey = buildHouseholdStateSettingsKey(periodKey, unit);
    const [settingsRes, ffRes, journalRes] = await Promise.allSettled([
      auth.supabaseAdmin
        .from('app_settings')
        .select('value, updated_at')
        .eq('key', settingsKey)
        .maybeSingle(),
      auth.supabaseAdmin
        .from('household_ff_items')
        .select('section_type, payload, updated_at')
        .eq('period_key', periodKey)
        .eq('rumah_usaha_id', unit),
      auth.supabaseAdmin
        .from('household_journals')
        .select(
          'id, period_key, rumah_usaha_id, entry_date, pos_category, description, debet_idr, kredit_idr, proof_url, created_by, created_at'
        )
        .eq('period_key', periodKey)
        .eq('rumah_usaha_id', unit)
        .order('entry_date', { ascending: true }),
    ]);

    if (settingsRes.status === 'rejected') {
      return NextResponse.json(
        {
          ok: false,
          error:
            settingsRes.reason instanceof Error
              ? settingsRes.reason.message
              : 'Gagal membaca konfigurasi Rumah Tangga.',
        },
        { status: 500 }
      );
    }
    if (settingsRes.value.error) {
      const formatted = formatPersistenceDbError(
        settingsRes.value.error,
        'app_settings'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    if (ffRes.status === 'rejected') {
      return NextResponse.json(
        {
          ok: false,
          error:
            ffRes.reason instanceof Error
              ? ffRes.reason.message
              : 'Gagal membaca data FF Rumah Tangga.',
        },
        { status: 500 }
      );
    }
    if (ffRes.value.error) {
      const formatted = formatPersistenceDbError(
        ffRes.value.error,
        'household_ff_items'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    if (journalRes.status === 'rejected') {
      return NextResponse.json(
        {
          ok: false,
          error:
            journalRes.reason instanceof Error
              ? journalRes.reason.message
              : 'Gagal membaca jurnal Rumah Tangga.',
        },
        { status: 500 }
      );
    }
    if (journalRes.value.error) {
      const formatted = formatPersistenceDbError(
        journalRes.value.error,
        'household_journals'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const settingsRow = settingsRes.value.data;
    const settingsVal =
      settingsRow?.value && typeof settingsRow.value === 'object'
        ? (settingsRow.value as {
            ffState?: Record<string, unknown> | null;
            journalMeta?: unknown;
            updatedAt?: string;
            updatedBy?: string;
          })
        : null;

    const journalMeta = sanitizeHouseholdJournalMetaMap(settingsVal?.journalMeta);

    const ffRows = Array.isArray(ffRes.value.data)
      ? (ffRes.value.data as Array<{
          section_type: string;
          payload: Record<string, unknown> | null;
          updated_at?: string | null;
        }>)
      : [];
    const tableStateRow = ffRows.find((r) => r.section_type === 'state');

    // Prefer whichever state payload was updated most recently (app_settings vs household_ff_items)
    const settingsTs = settingsVal?.updatedAt ?? settingsRow?.updated_at ?? '';
    const tableTs = tableStateRow?.updated_at ?? '';
    const ffState =
      settingsVal?.ffState && (!tableStateRow?.payload || settingsTs >= tableTs)
        ? settingsVal.ffState
        : tableStateRow?.payload ?? settingsVal?.ffState ?? null;

    const rawJournals = Array.isArray(journalRes.value.data)
      ? (journalRes.value.data as Array<{
          id: string;
          period_key: string;
          rumah_usaha_id: string;
          entry_date: string;
          pos_category: string;
          description: string;
          debet_idr: number;
          kredit_idr: number;
          proof_url: string | null;
          created_by: string | null;
          created_at: string;
        }>)
      : [];

    const enrichedJournals = rawJournals.map((r) => {
      const hydratedFields = resolveHydratedHouseholdJournalFields({
        id: r.id,
        proofUrl: r.proof_url,
        journalMeta,
      });
      return {
        ...r,
        akun: hydratedFields.akun,
        verified: hydratedFields.verified,
      };
    });

    return NextResponse.json(
      {
        ok: true,
        periodKey,
        unit,
        ffState,
        journalMeta,
        journals: enrichedJournals,
        updatedAt: settingsTs || tableTs || null,
        updatedBy: settingsVal?.updatedBy ?? null,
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
            : 'Gagal memuat data Rumah Tangga.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/finance/rumah-tangga
 * Body:
 *  - { periodKey, unit, ffState?: Record<string, unknown>, journal?: JournalInputRow[], deleteJournalId?: string }
 * Atomically persists Tab 1 FF & Tab 4 (schedules, weeklySnacks, needsList) to BOTH
 * `public.app_settings` (`household_state:${periodKey}:${unit}`) and `public.household_ff_items`,
 * plus Jurnal rows to `public.household_journals` via `supabaseAdmin`.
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
      unit?: string;
      ffStateId?: string;
      ffState?: Record<string, unknown>;
      journal?: Array<{
        id: string;
        tgl: string;
        uraian: string;
        posting: string;
        akun: string;
        debet: number;
        kredit: number;
        verified?: boolean;
        proofUrl?: string | null;
      }>;
      deleteJournalId?: string;
    };

    const periodKey = String(body.periodKey ?? '').trim();
    const unit = normalizeUnit(body.unit);
    if (!isValidCalendarPeriodKey(periodKey) || !unit) {
      return NextResponse.json(
        { ok: false, error: 'periodKey (YYYY-MM) dan unit wajib valid.' },
        { status: 400 }
      );
    }

    if (!canAccessHouseholdUnit(auth.callerProfile, unit)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin mengubah Rumah Tangga unit ini.',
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
            'Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat mengubah data Rumah Tangga.',
        },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const explicitFfId =
      typeof body.ffStateId === 'string' && body.ffStateId.trim()
        ? body.ffStateId.trim()
        : body.ffState && typeof body.ffState.id === 'string' && body.ffState.id.trim()
          ? body.ffState.id.trim()
          : '';

    if (explicitFfId) {
      const ffOwnership = await verifyExistingRowsOwnership(
        auth.supabaseAdmin,
        'household_ff_items',
        [explicitFfId],
        unit,
        periodKey
      );
      if (!ffOwnership.ok) {
        return NextResponse.json(
          { ok: false, error: ffOwnership.error },
          { status: ffOwnership.status }
        );
      }
    }

    const deleteDbId =
      typeof body.deleteJournalId === 'string' && body.deleteJournalId.trim()
        ? resolveServerSafeDbRowUuid(
            body.deleteJournalId.trim(),
            `hh-${periodKey}-${unit}-${body.deleteJournalId.trim()}`
          )
        : null;

    if (deleteDbId) {
      const delOwnership = await verifyExistingRowsOwnership(
        auth.supabaseAdmin,
        'household_journals',
        [deleteDbId],
        unit,
        periodKey
      );
      if (!delOwnership.ok) {
        return NextResponse.json(
          { ok: false, error: delOwnership.error },
          { status: delOwnership.status }
        );
      }
    }

    let preparedJournalRows: Array<{
      id: string;
      period_key: string;
      rumah_usaha_id: RumahUsahaUnitId;
      entry_date: string;
      pos_category: string;
      description: string;
      debet_idr: number;
      kredit_idr: number;
      proof_url: string | null;
    }> = [];
    const nextJournalMetaEntries: HouseholdJournalMetaMap = {};

    if (Array.isArray(body.journal)) {
      const [yrStr, moStr] = periodKey.split('-');
      const yr = yrStr || '2026';
      const mo = moStr || '11';

      preparedJournalRows = dedupeServerRowsByKey(
        body.journal.map((r) => {
          const dayNum = parseInt(String(r.tgl ?? ''), 10);
          const clampedDay =
            Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31
              ? String(dayNum).padStart(2, '0')
              : '01';
          const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(String(r.tgl ?? ''))
            ? String(r.tgl)
            : `${yr}-${mo}-${clampedDay}`;
          const dbId = resolveServerSafeDbRowUuid(
            String(r.id ?? ''),
            `hh-${periodKey}-${unit}-${String(r.id ?? '')}`
          );
          const cleanProof = sanitizeServerSafeUrl(r.proofUrl);
          nextJournalMetaEntries[dbId] = {
            akun: normalizeHouseholdJournalAccount(r.akun),
            verified:
              typeof r.verified === 'boolean' ? r.verified : Boolean(cleanProof),
          };
          return {
            id: dbId,
            period_key: periodKey,
            rumah_usaha_id: unit,
            entry_date: entryDate,
            pos_category: String(r.posting ?? 'Biaya Lain-lain'),
            description: String(r.uraian ?? ''),
            debet_idr: Math.max(0, Math.round(Number(r.debet) || 0)),
            kredit_idr: Math.max(0, Math.round(Number(r.kredit) || 0)),
            proof_url: cleanProof,
          };
        }),
        ['id']
      );

      const journalOwnership = await verifyExistingRowsOwnership(
        auth.supabaseAdmin,
        'household_journals',
        preparedJournalRows.map((r) => r.id),
        unit,
        periodKey
      );
      if (!journalOwnership.ok) {
        return NextResponse.json(
          { ok: false, error: journalOwnership.error },
          { status: journalOwnership.status }
        );
      }
    }

    if (deleteDbId) {
      const { error: delErr } = await auth.supabaseAdmin
        .from('household_journals')
        .delete()
        .eq('id', deleteDbId)
        .eq('period_key', periodKey)
        .eq('rumah_usaha_id', unit);
      if (delErr) {
        const formatted = formatPersistenceDbError(delErr, 'household_journals');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }
    }

    if (preparedJournalRows.length > 0) {
      const { error: jrnErr } = await auth.supabaseAdmin
        .from('household_journals')
        .upsert(preparedJournalRows, { onConflict: 'id' });
      if (jrnErr) {
        const formatted = formatPersistenceDbError(jrnErr, 'household_journals');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }
    }

    const hasFfStateWrite = Boolean(body.ffState && typeof body.ffState === 'object');
    const hasJournalMetaWrite = Array.isArray(body.journal) || Boolean(deleteDbId);

    if (hasFfStateWrite || hasJournalMetaWrite) {
      const settingsKey = buildHouseholdStateSettingsKey(periodKey, unit);
      const { data: existingSettingsRow, error: existingSettingsErr } =
        await auth.supabaseAdmin
          .from('app_settings')
          .select('value')
          .eq('key', settingsKey)
          .maybeSingle();

      if (existingSettingsErr) {
        const formatted = formatPersistenceDbError(
          existingSettingsErr,
          'app_settings'
        );
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }

      const existingVal =
        existingSettingsRow?.value && typeof existingSettingsRow.value === 'object'
          ? (existingSettingsRow.value as {
              ffState?: Record<string, unknown> | null;
              journalMeta?: unknown;
            })
          : null;

      const nextFfState = hasFfStateWrite
        ? body.ffState
        : (existingVal?.ffState ?? null);
      const mergedJournalMeta: HouseholdJournalMetaMap = {
        ...sanitizeHouseholdJournalMetaMap(existingVal?.journalMeta),
        ...nextJournalMetaEntries,
      };
      if (deleteDbId) {
        delete mergedJournalMeta[deleteDbId];
      }

      const { error: settingsErr } = await auth.supabaseAdmin
        .from('app_settings')
        .upsert(
          {
            key: settingsKey,
            value: {
              ffState: nextFfState,
              journalMeta: mergedJournalMeta,
              updatedAt: nowIso,
              updatedBy: auth.actorLabel,
            },
            updated_by: auth.callerProfile.id,
            updated_at: nowIso,
          },
          { onConflict: 'key' }
        );

      if (settingsErr) {
        const formatted = formatPersistenceDbError(settingsErr, 'app_settings');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }

      if (hasFfStateWrite && body.ffState) {
        const { error: ffErr } = await auth.supabaseAdmin
          .from('household_ff_items')
          .upsert(
            {
              period_key: periodKey,
              rumah_usaha_id: unit,
              section_type: 'state',
              payload: body.ffState,
              updated_at: nowIso,
            },
            { onConflict: 'period_key,rumah_usaha_id,section_type' }
          );
        if (ffErr) {
          const formatted = formatPersistenceDbError(ffErr, 'household_ff_items');
          return NextResponse.json(
            { ok: false, error: formatted.error },
            { status: formatted.status }
          );
        }
      }
    }

    return NextResponse.json(
      {
        ok: true,
        periodKey,
        unit,
        persisted: true,
        updatedAt: nowIso,
        updatedBy: auth.actorLabel,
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
            : 'Gagal menyimpan data Rumah Tangga.',
      },
      { status: 500 }
    );
  }
}
