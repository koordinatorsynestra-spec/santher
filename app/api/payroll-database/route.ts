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
  buildFFExpensesFromPayrollDatabase,
  canAccessPayrollDatabase,
  getDefaultStudioPayrollDatabase,
  normalizePayrollStudioKey,
  reconcilePayrollDatabaseWithHr,
  sanitizeStudioPayrollDatabase,
  SEEDED_PAYROLL_STUDIO_KEYS,
  type HrPayrollTalentInput,
  type HrPayrollUserInput,
} from '@/lib/payroll-database';
import {
  isMemberOfStudio,
  normalizeStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

interface CallerProfileRow {
  id: string;
  auth_user_id: string | null;
  email: string;
  tier: number;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
  is_active: boolean;
  session_revoked_at: string | null;
}

async function verifyActiveCaller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE } as CallerProfileRow,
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
      'id, auth_user_id, email, tier, studio_ids, finance_studio_ids, is_active, session_revoked_at'
    )
    .or(
      callerEmail
        ? `auth_user_id.eq.${authUser.id},email.eq.${callerEmail}`
        : `auth_user_id.eq.${authUser.id}`
    )
    .limit(2);

  if (lookupErr) {
    return { ok: false as const, status: 500, error: 'Gagal memverifikasi sesi.' };
  }

  const callerProfile =
    (candidates as CallerProfileRow[] | null)?.find(
      (u) => u.auth_user_id === authUser.id
    ) ??
    (candidates as CallerProfileRow[] | null)?.find(
      (u) => u.email.toLowerCase() === callerEmail
    ) ??
    null;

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

function isMissingRelationError(
  error: { code?: string; message?: string } | null | undefined,
  tableName: string
): boolean {
  if (!error) return false;
  const code = String(error.code ?? '').trim();
  if (code === '42703' || code === 'PGRST204') return false;
  const msg = String(error.message ?? '').toLowerCase();
  if (msg.includes('column')) return false;
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes(tableName.toLowerCase()) &&
      (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  return isMissingRelationError(error, 'studio_payroll_databases');
}

type SettledQueryResultLike = PromiseSettledResult<{
  data?: unknown;
  error?: { code?: string; message?: string } | null;
}>;

interface SettledQueryCheck {
  res: SettledQueryResultLike;
  table: string;
  allowMissing: boolean;
}

function extractSettledQueryError(
  result: SettledQueryResultLike,
  tableName: string,
  allowMissingRelation: boolean
): string | null {
  if (result.status === 'rejected') {
    const reason = result.reason;
    return reason instanceof Error ? reason.message : String(reason ?? 'Query rejected');
  }
  const err = result.value?.error;
  if (!err) return null;
  if (allowMissingRelation && isMissingRelationError(err, tableName)) {
    return null;
  }
  return err.message || `Query error (${err.code ?? 'unknown'})`;
}

const ALL_PAYROLL_STUDIO_KEYS = Array.from(
  new Set([
    'synestra',
    'imajiro',
    'clove',
    'graviora',
    ...SEEDED_PAYROLL_STUDIO_KEYS,
  ])
);

/**
 * GET /api/payroll-database?studioId=...
 * - `studioId=ALL`: returns lightweight live CPM + Koordinator summaries across all
 *   studios accessible to the caller (used by Executive Overview to prevent Rp 0 CPM
 *   on new open periods and sync live HR Koordinator).
 * - Specific `studioId`: returns the full persisted studio payroll database reconciled
 *   with live HR, or gracefully falls back to `getDefaultStudioPayrollDatabase(studioId)`.
 * Strictly returns HTTP 403 for non-finance Tier 4 Admins (including LTK Invoice-Only Admins).
 */
/**
 * Maps normalized studio slug -> Administrasi Studio Koordinator
 * (`public.studios.coordinator_name`). A failed or missing studios query
 * yields an empty map so payroll falls back to HR-derived Koordinator.
 */
function buildStudioCoordinatorMap(
  res: PromiseSettledResult<{
    data: unknown;
    error: { message?: string } | null;
  }>
): Map<string, string> {
  const map = new Map<string, string>();
  if (res.status !== 'fulfilled' || res.value.error) return map;
  const rows = Array.isArray(res.value.data) ? res.value.data : [];
  for (const r of rows as Array<{ id?: string | null; coordinator_name?: string | null }>) {
    const slug = normalizeStudioSlug(r?.id ?? '');
    const name = (r?.coordinator_name ?? '').trim();
    if (slug && name) map.set(slug, name);
  }
  return map;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const rawStudioId = (request.nextUrl.searchParams.get('studioId') ?? '').trim();

    // Consolidated summary mode for Executive Overview (`?studioId=ALL`)
    if (rawStudioId.toUpperCase() === 'ALL') {
      const allowedKeys = ALL_PAYROLL_STUDIO_KEYS.filter((key) =>
        canAccessPayrollDatabase(auth.callerProfile, key)
      );
      if (allowedKeys.length === 0) {
        return NextResponse.json({ ok: true, summaries: {} });
      }

      const [payrollRes, usersRes, accountsRes, talentsRes, studiosRes] =
        await Promise.allSettled([
          auth.supabaseAdmin
            .from('studio_payroll_databases')
            .select('studio_id, payload, updated_at'),
          auth.supabaseAdmin
            .from('users')
            .select(
              'id, full_name, email, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, is_active, hr_meta'
            )
            .eq('is_active', true),
          auth.supabaseAdmin.from('accounts').select('id, studio_id'),
          auth.supabaseAdmin
            .from('studio_talents')
            .select('id, studio_id, full_name, role_label, division, is_active, hr_meta')
            .eq('is_active', true),
          auth.supabaseAdmin.from('studios').select('id, coordinator_name'),
        ]);

      const studioCoordinatorBySlug = buildStudioCoordinatorMap(studiosRes);

      const warnings: string[] = [];
      const allChecks: SettledQueryCheck[] = [
        { res: payrollRes, table: 'studio_payroll_databases', allowMissing: true },
        { res: usersRes, table: 'users', allowMissing: false },
        { res: accountsRes, table: 'accounts', allowMissing: false },
        { res: talentsRes, table: 'studio_talents', allowMissing: true },
      ];
      for (const check of allChecks) {
        const errText = extractSettledQueryError(
          check.res,
          check.table,
          check.allowMissing
        );
        if (errText) {
          console.error(`[api/payroll-database] ${check.table} (ALL):`, errText);
          warnings.push(`${check.table}: ${errText}`);
        }
      }

      const savedByKey = new Map<string, Record<string, unknown>>();
      if (
        payrollRes.status === 'fulfilled' &&
        !payrollRes.value.error &&
        Array.isArray(payrollRes.value.data)
      ) {
        for (const r of payrollRes.value.data as Array<{
          studio_id: string;
          payload: unknown;
        }>) {
          const normKey = normalizePayrollStudioKey(r.studio_id);
          if (normKey && r.payload && typeof r.payload === 'object') {
            savedByKey.set(normKey, r.payload as Record<string, unknown>);
          }
        }
      }

      const accountStudioMap: Record<string, string> = {};
      if (
        accountsRes.status === 'fulfilled' &&
        !accountsRes.value.error &&
        Array.isArray(accountsRes.value.data)
      ) {
        for (const acc of accountsRes.value.data as Array<{
          id: string;
          studio_id: string | null;
        }>) {
          if (acc.id && acc.studio_id) {
            accountStudioMap[acc.id] = normalizeStudioSlug(acc.studio_id);
          }
        }
      }

      const allActiveUsers: Array<
        HrPayrollUserInput & { assigned_account_ids?: string[] | null }
      > =
        usersRes.status === 'fulfilled' &&
        !usersRes.value.error &&
        Array.isArray(usersRes.value.data)
          ? (usersRes.value.data as Array<
              HrPayrollUserInput & { assigned_account_ids?: string[] | null }
            >)
          : [];

      const allTalents: Array<HrPayrollTalentInput & { studio_id?: string | null }> =
        talentsRes.status === 'fulfilled' &&
        !talentsRes.value.error &&
        Array.isArray(talentsRes.value.data)
          ? (talentsRes.value.data as Array<
              HrPayrollTalentInput & { studio_id?: string | null }
            >)
          : [];

      const summaries: Record<
        string,
        {
          studioKey: string;
          cpmIdr: number;
          koordinatorName: string;
          source: 'database' | 'seed';
        }
      > = {};

      for (const key of allowedKeys) {
        const rbacSlug = normalizeStudioSlug(key);
        const savedPayload = savedByKey.get(key);
        const hasSaved = Boolean(
          savedPayload && Object.keys(savedPayload).length > 0
        );
        const baseDb = hasSaved
          ? sanitizeStudioPayrollDatabase(savedPayload, key)
          : getDefaultStudioPayrollDatabase(key);

        const hrStudioUsers = allActiveUsers.filter((u) =>
          isMemberOfStudio(u, rbacSlug, accountStudioMap)
        );
        const hrFinanceUsers = allActiveUsers.filter((u) =>
          normalizeStudioSlugList(u.finance_studio_ids).includes(rbacSlug)
        );
        const hrStudioTalents = allTalents.filter(
          (t) => normalizeStudioSlug(t.studio_id ?? '') === rbacSlug
        );

        const reconciledDb = reconcilePayrollDatabaseWithHr(
          baseDb,
          hrStudioUsers,
          hrStudioTalents,
          hrFinanceUsers,
          studioCoordinatorBySlug.get(rbacSlug) ?? null
        );
        const ffBuilt = buildFFExpensesFromPayrollDatabase(reconciledDb);
        const entry = {
          studioKey: key,
          cpmIdr: ffBuilt.summary.totalIdr,
          koordinatorName: reconciledDb.koordinatorName ?? '',
          source: (hasSaved ? 'database' : 'seed') as 'database' | 'seed',
        };
        summaries[key] = entry;
        if (rbacSlug && rbacSlug !== key) {
          summaries[rbacSlug] = entry;
        }
      }

      return NextResponse.json({
        ok: true,
        summaries,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    }

    const studioKey = normalizePayrollStudioKey(rawStudioId);
    if (!studioKey) {
      return NextResponse.json(
        { ok: false, error: 'Parameter studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessPayrollDatabase(auth.callerProfile, studioKey)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Database Gaji & SHU hanya tersedia untuk Tier 1–3 dan PIC Keuangan.',
        },
        { status: 403 }
      );
    }

    const lookupKeys = [studioKey];
    const rbacSlug = normalizeStudioSlug(studioKey);

    // Fetch saved payroll database + live HR users, studio accounts & studio_talents concurrently
    const [payrollRes, usersRes, accountsRes, talentsRes, studiosRes] =
      await Promise.allSettled([
        auth.supabaseAdmin
          .from('studio_payroll_databases')
          .select('studio_id, payload, updated_at')
          .in('studio_id', lookupKeys)
          .limit(1),
        auth.supabaseAdmin
          .from('users')
          .select(
            'id, full_name, email, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, is_active, hr_meta'
          )
          .eq('is_active', true),
        auth.supabaseAdmin
          .from('accounts')
          .select('id, studio_id')
          .in('studio_id', lookupKeys),
        auth.supabaseAdmin
          .from('studio_talents')
          .select('id, studio_id, full_name, role_label, division, is_active, hr_meta')
          .in('studio_id', lookupKeys)
          .eq('is_active', true),
        auth.supabaseAdmin.from('studios').select('id, coordinator_name'),
      ]);

    const payrollQuery =
      payrollRes.status === 'fulfilled'
        ? payrollRes.value
        : { data: null, error: { message: 'Failed to load payroll database.' } };

    if (payrollQuery.error && !isMissingTableError(payrollQuery.error)) {
      return NextResponse.json(
        { ok: false, error: payrollQuery.error.message },
        { status: 500 }
      );
    }

    const warnings: string[] = [];
    const studioChecks: SettledQueryCheck[] = [
      { res: usersRes, table: 'users', allowMissing: false },
      { res: accountsRes, table: 'accounts', allowMissing: false },
      { res: talentsRes, table: 'studio_talents', allowMissing: true },
    ];
    for (const check of studioChecks) {
      const errText = extractSettledQueryError(
        check.res,
        check.table,
        check.allowMissing
      );
      if (errText) {
        console.error(
          `[api/payroll-database] ${check.table} (${studioKey}):`,
          errText
        );
        warnings.push(`${check.table}: ${errText}`);
      }
    }

    const row = Array.isArray(payrollQuery.data) ? payrollQuery.data[0] : null;
    const hasSavedPayload = Boolean(
      row && row.payload && Object.keys(row.payload as object).length > 0
    );
    const baseDb = hasSavedPayload
      ? sanitizeStudioPayrollDatabase(row!.payload, studioKey)
      : getDefaultStudioPayrollDatabase(studioKey);
    const source: 'database' | 'seed' = hasSavedPayload ? 'database' : 'seed';
    const updatedAt = hasSavedPayload ? (row!.updated_at ?? null) : null;

    // Build live HR arrays cleanly (tolerates missing studio_talents table gracefully)
    const accountStudioMap: Record<string, string> = {};
    if (
      accountsRes.status === 'fulfilled' &&
      !accountsRes.value.error &&
      Array.isArray(accountsRes.value.data)
    ) {
      for (const acc of accountsRes.value.data as Array<{
        id: string;
        studio_id: string | null;
      }>) {
        if (acc.id && acc.studio_id) {
          accountStudioMap[acc.id] = normalizeStudioSlug(acc.studio_id);
        }
      }
    }

    const allActiveUsers: Array<
      HrPayrollUserInput & { assigned_account_ids?: string[] | null }
    > =
      usersRes.status === 'fulfilled' &&
      !usersRes.value.error &&
      Array.isArray(usersRes.value.data)
        ? (usersRes.value.data as Array<
            HrPayrollUserInput & { assigned_account_ids?: string[] | null }
          >)
        : [];

    const hrStudioUsers = allActiveUsers.filter((u) =>
      isMemberOfStudio(u, rbacSlug, accountStudioMap)
    );
    const hrFinanceUsers = allActiveUsers.filter((u) =>
      normalizeStudioSlugList(u.finance_studio_ids).includes(rbacSlug)
    );

    const hrStudioTalents: HrPayrollTalentInput[] =
      talentsRes.status === 'fulfilled' &&
      !talentsRes.value.error &&
      Array.isArray(talentsRes.value.data)
        ? (talentsRes.value.data as HrPayrollTalentInput[])
        : [];

    const reconciledDb = reconcilePayrollDatabaseWithHr(
      baseDb,
      hrStudioUsers,
      hrStudioTalents,
      hrFinanceUsers,
      buildStudioCoordinatorMap(studiosRes).get(rbacSlug) ?? null
    );

    return NextResponse.json({
      ok: true,
      source,
      database: reconciledDb,
      updatedAt,
      hrSynced: warnings.length === 0,
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal memuat Database Gaji & SHU studio.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * PUT /api/payroll-database
 * Validates strict RBAC (blocks non-finance Tier 4 with 403) and upserts the
 * studio's payroll, allowances, support system, and SHU database payload.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      studioId?: string;
      database?: unknown;
      payload?: unknown;
    } | null;

    const rawStudioId =
      body?.studioId ??
      ((body?.database as Record<string, unknown> | undefined)?.studioId as
        | string
        | undefined) ??
      '';
    const studioKey = normalizePayrollStudioKey(rawStudioId);
    if (!studioKey) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessPayrollDatabase(auth.callerProfile, studioKey)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin mengubah Database Gaji & SHU studio ini.',
        },
        { status: 403 }
      );
    }

    const rawPayload = body?.database ?? body?.payload;
    if (!rawPayload || typeof rawPayload !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Payload database tidak valid.' },
        { status: 400 }
      );
    }

    const sanitized = sanitizeStudioPayrollDatabase(rawPayload, studioKey);
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('studio_payroll_databases')
      .upsert(
        {
          studio_id: studioKey,
          payload: sanitized,
          updated_by: auth.callerProfile.id,
          updated_at: nowIso,
        },
        { onConflict: 'studio_id' }
      );

    if (upsertErr) {
      if (isMissingTableError(upsertErr)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Tabel public.studio_payroll_databases belum dibuat. Jalankan migrasi SQL supabase/migrations/001_santer_schema.sql terlebih dahulu.',
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { ok: false, error: upsertErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      database: sanitized,
      updatedAt: nowIso,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal menyimpan Database Gaji & SHU studio.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
