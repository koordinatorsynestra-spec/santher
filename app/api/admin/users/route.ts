import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
  normalizeHouseholdAccess,
} from '@/lib/auth/session-guard';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USER_SELECT_COLS =
  'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at';

async function verifyTier1Caller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE },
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
    .select('id, auth_user_id, email, tier, is_active, session_revoked_at')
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
      error: 'Gagal memverifikasi otorisasi Super Admin.',
    };
  }

  const callerProfile =
    candidates?.find((u) => u.auth_user_id === authUser.id) ??
    candidates?.find((u) => u.email.toLowerCase() === callerEmail) ??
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

  if (Number(callerProfile.tier) !== 1) {
    return {
      ok: false as const,
      status: 403,
      error: 'Akses ditolak. Hanya Tier 1 (Super Access) yang diizinkan.',
    };
  }

  return { ok: true as const, supabaseAdmin, callerProfile };
}

function sanitizeUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }
  return trimmed;
}

/**
 * GET /api/admin/users
 * Strictly Tier 1 gated. Returns all real personnel rows from public.users
 * (bypassing RLS safely via supabaseAdmin).
 */
export async function GET() {
  try {
    const auth = await verifyTier1Caller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { data, error } = await auth.supabaseAdmin
      .from('users')
      .select(USER_SELECT_COLS)
      .order('tier', { ascending: true })
      .order('full_name', { ascending: true });

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, users: data ?? [] });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memuat daftar user.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/admin/users
 * Tier 1 gated upsert into public.users (preserving existing auth_user_id).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await verifyTier1Caller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const normalizedEmail =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return NextResponse.json(
        { ok: false, error: 'Email yang valid wajib diisi.' },
        { status: 400 }
      );
    }

    const tierNum = Number(body.tier);
    const tier = [1, 2, 3, 4].includes(tierNum) ? tierNum : 4;
    const sanitizedHouseholdAccess =
      tier === 1
        ? ['santer']
        : normalizeHouseholdAccess(
            Array.isArray(body.household_access) ? body.household_access : []
          );
    const row: Record<string, unknown> = {
      email: normalizedEmail,
      full_name:
        typeof body.full_name === 'string' && body.full_name.trim()
          ? body.full_name.trim()
          : normalizedEmail,
      role_label:
        typeof body.role_label === 'string' && body.role_label.trim()
          ? body.role_label.trim()
          : 'Admin',
      division: typeof body.division === 'string' ? body.division.trim() : '',
      tier,
      studio_ids: Array.isArray(body.studio_ids) ? body.studio_ids : [],
      finance_studio_ids: Array.isArray(body.finance_studio_ids)
        ? body.finance_studio_ids
        : [],
      assigned_account_ids: Array.isArray(body.assigned_account_ids)
        ? body.assigned_account_ids
        : [],
      household_access: sanitizedHouseholdAccess,
      is_active: body.is_active !== false,
    };

    const cleanAvatar = sanitizeUrl(body.avatar_url);
    if (cleanAvatar !== undefined) {
      row.avatar_url = cleanAvatar;
    }

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (id && UUID_PATTERN.test(id)) {
      const { data, error } = await auth.supabaseAdmin
        .from('users')
        .update(row)
        .eq('id', id)
        .select(USER_SELECT_COLS)
        .single();
      if (error) {
        return NextResponse.json(
          { ok: false, error: error.message },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, user: data });
    }

    const { data, error } = await auth.supabaseAdmin
      .from('users')
      .upsert(row, { onConflict: 'email' })
      .select(USER_SELECT_COLS)
      .single();

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, user: data });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menyimpan data user.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  return POST(request);
}
