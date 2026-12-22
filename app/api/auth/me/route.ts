import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import {
  STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
  STUDIO_STATUSES_SETTINGS_KEY,
  isUserHeldByArchivedStudio,
  normalizeStudioStatusMap,
} from '@/lib/studio-archive-guard';

/**
 * GET /api/auth/me
 * Returns the authenticated caller's real profile row from public.users
 * (matching auth_user_id or lowercase email) using server-side supabaseAdmin,
 * after enforcing active status, session revocation, and Monday 07:00 WIB reset.
 */
export async function GET() {
  try {
    const bypassSession = await getTestAdminServerSession();
    if (bypassSession) {
      return NextResponse.json({
        ok: true,
        user: TEST_ADMIN_USER_PROFILE,
        authUser: {
          id: TEST_ADMIN_USER_PROFILE.id,
          email: TEST_ADMIN_USER_PROFILE.email,
          last_sign_in_at: new Date(bypassSession.iat * 1000).toISOString(),
        },
      });
    }

    const supabase = await createClient();
    const {
      data: { user: authUser },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !authUser) {
      return NextResponse.json(
        { ok: false, user: null, error: 'Not authenticated.' },
        { status: 401 }
      );
    }

    const supabaseAdmin = createAdminClient();
    const normalizedEmail = (authUser.email ?? '').trim().toLowerCase();

    const { data: candidates, error: lookupErr } = await supabaseAdmin
      .from('users')
      .select(
        'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
      )
      .or(
        normalizedEmail
          ? `auth_user_id.eq.${authUser.id},email.eq.${normalizedEmail}`
          : `auth_user_id.eq.${authUser.id}`
      )
      .limit(2);

    if (lookupErr) {
      return NextResponse.json(
        { ok: false, user: null, error: 'Gagal memuat profil pengguna.' },
        { status: 500 }
      );
    }

    let profile =
      candidates?.find((u) => u.auth_user_id === authUser.id) ??
      candidates?.find((u) => u.email.toLowerCase() === normalizedEmail) ??
      null;

    if (!profile) {
      return NextResponse.json(
        { ok: false, user: null, error: 'Profil pengguna tidak ditemukan.' },
        { status: 404 }
      );
    }

    if (profile.is_active !== true) {
      return NextResponse.json(
        { ok: false, user: null, error: 'Akun Anda berstatus non-aktif.' },
        { status: 401 }
      );
    }

    if (isSessionRevoked(authUser.last_sign_in_at, profile.session_revoked_at)) {
      return NextResponse.json(
        {
          ok: false,
          user: null,
          error: 'Sesi Anda telah dicabut. Silakan login kembali.',
        },
        { status: 401 }
      );
    }

    if (isSessionExpiredByWeeklyReset(authUser.last_sign_in_at)) {
      return NextResponse.json(
        {
          ok: false,
          user: null,
          error: 'Sesi mingguan Anda telah berakhir. Silakan login kembali.',
        },
        { status: 401 }
      );
    }

    const { data: studioStatusRow } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', STUDIO_STATUSES_SETTINGS_KEY)
      .maybeSingle();
    const studioStatusMap = normalizeStudioStatusMap(
      (studioStatusRow as { value?: unknown } | null)?.value as
        | Record<string, 'Aktif' | 'Arsip'>
        | undefined
    );
    if (isUserHeldByArchivedStudio(profile, studioStatusMap)) {
      return NextResponse.json(
        {
          ok: false,
          user: null,
          code: 'studio_archived',
          error: STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
        },
        { status: 401 }
      );
    }

    // Ensure auth_user_id is linked automatically
    if (profile.auth_user_id !== authUser.id && normalizedEmail) {
      const { data: linked } = await supabaseAdmin
        .from('users')
        .update({ auth_user_id: authUser.id })
        .eq('id', profile.id)
        .select(
          'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
        )
        .single();
      if (linked) {
        profile = linked;
      }
    }

    return NextResponse.json({
      ok: true,
      user: profile,
      authUser: {
        id: authUser.id,
        email: authUser.email ?? null,
        last_sign_in_at: authUser.last_sign_in_at ?? null,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memuat profil sesi.';
    return NextResponse.json(
      { ok: false, user: null, error: message },
      { status: 500 }
    );
  }
}
