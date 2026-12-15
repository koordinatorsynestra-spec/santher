import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';

export interface ActiveApiCallerProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  full_name: string;
  tier: number;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
  household_access: string[] | null;
  is_active: boolean;
  session_revoked_at: string | null;
}

export type VerifyActiveApiCallerResult =
  | {
      ok: true;
      supabaseAdmin: ReturnType<typeof createAdminClient>;
      callerProfile: ActiveApiCallerProfile;
      actorLabel: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
    };

/**
 * Verifies the authenticated Supabase session + active `public.users` profile
 * (enforcing session revocation and Monday 07:00 WIB weekly reset).
 */
export async function verifyActiveApiCaller(): Promise<VerifyActiveApiCallerResult> {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    if (
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY
    ) {
      return {
        ok: false,
        status: 500,
        error: 'Database Supabase belum dikonfigurasi.',
      };
    }
    return {
      ok: true,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE },
      actorLabel: TEST_ADMIN_USER_PROFILE.full_name,
    };
  }

  const supabase = createClient();
  const {
    data: { user: authUser },
    error: authErr,
  } = await supabase.auth.getUser();

  if (authErr || !authUser) {
    return { ok: false, status: 401, error: 'Sesi tidak valid. Silakan login ulang.' };
  }

  const supabaseAdmin = createAdminClient();
  const callerEmail = (authUser.email ?? '').trim().toLowerCase();

  const { data: candidates, error: lookupErr } = await supabaseAdmin
    .from('users')
    .select(
      'id, auth_user_id, email, full_name, tier, studio_ids, finance_studio_ids, household_access, is_active, session_revoked_at'
    )
    .or(
      callerEmail
        ? `auth_user_id.eq.${authUser.id},email.eq.${callerEmail}`
        : `auth_user_id.eq.${authUser.id}`
    )
    .limit(2);

  if (lookupErr) {
    return {
      ok: false,
      status: 500,
      error: 'Gagal memverifikasi sesi pengguna.',
    };
  }

  const callerProfile =
    (candidates as ActiveApiCallerProfile[] | null)?.find(
      (u) => u.auth_user_id === authUser.id
    ) ??
    (candidates as ActiveApiCallerProfile[] | null)?.find(
      (u) => u.email.toLowerCase() === callerEmail
    ) ??
    null;

  if (!callerProfile) {
    return {
      ok: false,
      status: 401,
      error: 'Profil pengguna tidak ditemukan atau sesi tidak valid.',
    };
  }

  if (callerProfile.is_active !== true) {
    return {
      ok: false,
      status: 403,
      error: 'Akun Anda berstatus non-aktif.',
    };
  }

  if (
    isSessionRevoked(authUser.last_sign_in_at, callerProfile.session_revoked_at) ||
    isSessionExpiredByWeeklyReset(authUser.last_sign_in_at)
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Sesi Anda telah kedaluwarsa. Silakan login kembali.',
    };
  }

  const actorLabel =
    (callerProfile.full_name ?? '').trim() ||
    callerProfile.email ||
    'Pengguna Santer Workspace';

  return { ok: true, supabaseAdmin, callerProfile, actorLabel };
}

/**
 * Reads `public.monthly_periods.status` for a given `periodKey` (`YYYY-MM`).
 * Strictly fail-closed: returns `'LOCKED'` if the period key is invalid, the DB
 * query errors/throws, the row is missing, or status is not explicitly `'OPEN'`.
 */
export async function readPeriodLockStatus(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  periodKey: string
): Promise<'OPEN' | 'LOCKED'> {
  const cleanPeriodKey = String(periodKey ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanPeriodKey)) {
    return 'LOCKED';
  }
  try {
    const { data, error } = await supabaseAdmin
      .from('monthly_periods')
      .select('status')
      .eq('period_key', cleanPeriodKey)
      .maybeSingle();
    if (error || !data) return 'LOCKED';
    return String(data.status ?? '').trim().toUpperCase() === 'OPEN'
      ? 'OPEN'
      : 'LOCKED';
  } catch {
    return 'LOCKED';
  }
}
