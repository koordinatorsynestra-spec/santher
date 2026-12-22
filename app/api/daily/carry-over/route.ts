import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';
import { runPeriodCarryOverInSupabase } from '@/lib/daily-carryover';
import { isValidPeriodKey } from '@/lib/period-utils';
import {
  normalizeStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

interface CallerProfileRow {
  id: string;
  auth_user_id: string | null;
  email: string;
  tier: number;
  studio_ids: string[] | null;
  assigned_account_ids: string[] | null;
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
      'id, auth_user_id, email, tier, studio_ids, assigned_account_ids, is_active, session_revoked_at'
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
    null) as CallerProfileRow | null;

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

/**
 * POST /api/daily/carry-over
 * Scoped on-demand carry-over of unfinished (`!is_done`) Order Progress &
 * Lempar Kerjaan rows from the previous month into an OPEN `targetPeriodKey`.
 *
 * Strict 4-Tier RBAC:
 * - Tier 1: allowed for requested `studioId` (all accounts in studio).
 * - Tier 2 & Tier 3: strictly verified `studioId` in `profile.studio_ids` (all accounts in studio).
 * - Tier 4 (Admin): strictly verified `studioId` in `profile.studio_ids` AND restricted
 *   exclusively to `profile.assigned_account_ids` (never touches other admins' accounts).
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

    const body = (await request.json().catch(() => null)) as {
      targetPeriodKey?: string;
      studioId?: string;
    } | null;

    const targetPeriodKey = (body?.targetPeriodKey ?? '').trim();
    const rawStudioId = (body?.studioId ?? '').trim();
    const studioSlug = normalizeStudioSlug(rawStudioId);

    if (!isValidPeriodKey(targetPeriodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter targetPeriodKey harus berformat YYYY-MM.',
        },
        { status: 400 }
      );
    }

    if (!studioSlug) {
      return NextResponse.json(
        { ok: false, error: 'Parameter studioId wajib diisi.' },
        { status: 400 }
      );
    }

    const tier = Number(auth.callerProfile.tier);
    const allowedStudios = normalizeStudioSlugList(
      auth.callerProfile.studio_ids
    );
    const assignedAccountIds = Array.isArray(
      auth.callerProfile.assigned_account_ids
    )
      ? auth.callerProfile.assigned_account_ids.filter(Boolean)
      : [];

    if (tier === 2 || tier === 3) {
      if (!allowedStudios.includes(studioSlug)) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Akses ditolak. Studio tidak termasuk cakupan Anda.',
          },
          { status: 403 }
        );
      }
    } else if (tier >= 4) {
      if (!allowedStudios.includes(studioSlug) || assignedAccountIds.length === 0) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Admin hanya dapat menarik carry-over untuk akun yang ditugaskan pada studio sendiri.',
          },
          { status: 403 }
        );
      }
    }

    const result = await runPeriodCarryOverInSupabase(
      auth.supabaseAdmin,
      targetPeriodKey,
      {
        studioIds: [studioSlug],
        ...(tier >= 4 ? { accountIds: assignedAccountIds } : {}),
      }
    );

    if (!result.ok) {
      if (result.reason === 'TARGET_LOCKED') {
        return NextResponse.json(
          {
            ok: false,
            error: `Periode ${targetPeriodKey} berstatus LOCKED. Carry-over hanya dapat dijalankan ke periode OPEN.`,
          },
          { status: 400 }
        );
      }
      if (result.reason === 'TARGET_NOT_FOUND') {
        return NextResponse.json(
          {
            ok: false,
            error: `Periode ${targetPeriodKey} belum terdaftar di database.`,
          },
          { status: 400 }
        );
      }
      if (result.reason === 'DB_WRITE_ERROR') {
        return NextResponse.json(
          {
            ok: false,
            error: `Gagal menyimpan carry-over ke database (${result.error ?? 'error'}).`,
          },
          { status: 500 }
        );
      }
      return NextResponse.json(
        { ok: false, error: 'Gagal menjalankan carry-over periode.' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      sourcePeriodKey: result.sourcePeriodKey,
      targetPeriodKey: result.targetPeriodKey,
      carriedOrdersCount: result.carriedOrdersCount,
      carriedOutsourcesCount: result.carriedOutsourcesCount,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menarik carry-over order bulan lalu.',
      },
      { status: 500 }
    );
  }
}
