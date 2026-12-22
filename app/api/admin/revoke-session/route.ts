import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import { MW_VERIFIED_COOKIE_NAME } from '@/lib/auth/mw-verify-cookie';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  let body: {
    targetUserId?: unknown;
    targetEmail?: unknown;
    deactivate?: unknown;
  };
  try {
    body = (await request.json()) as {
      targetUserId?: unknown;
      targetEmail?: unknown;
      deactivate?: unknown;
    };
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload request tidak valid.' },
      { status: 400 }
    );
  }

  const targetUserId =
    typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const targetEmail =
    typeof body.targetEmail === 'string'
      ? body.targetEmail.trim().toLowerCase()
      : '';
  const deactivate = body.deactivate === true;

  if (!targetUserId && !targetEmail) {
    return NextResponse.json(
      { ok: false, error: 'Parameter targetUserId wajib diisi.' },
      { status: 400 }
    );
  }

  try {
    // 1. Verify caller has a valid, active, non-revoked Tier 1 Super Access session
    const bypassSession = await getTestAdminServerSession();
    const supabaseAdmin = createAdminClient();
    let callerProfile: {
      id: string;
      auth_user_id: string | null;
      email: string;
      tier: number;
      is_active: boolean;
      session_revoked_at: string | null;
    } | null = null;

    if (bypassSession) {
      callerProfile = { ...TEST_ADMIN_USER_PROFILE };
    } else {
      const supabase = await createClient();
      const {
        data: { user: callerAuthUser },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !callerAuthUser) {
        return NextResponse.json(
          { ok: false, error: 'Sesi tidak valid. Silakan login kembali.' },
          { status: 401 }
        );
      }

      const callerEmail = (callerAuthUser.email ?? '').trim().toLowerCase();

      const { data: callerCandidates, error: callerLookupError } =
        await supabaseAdmin
          .from('users')
          .select('id, auth_user_id, email, tier, is_active, session_revoked_at')
          .or(
            callerEmail
              ? `auth_user_id.eq.${callerAuthUser.id},email.eq.${callerEmail}`
              : `auth_user_id.eq.${callerAuthUser.id}`
          )
          .limit(2);

      if (callerLookupError) {
        return NextResponse.json(
          { ok: false, error: 'Gagal memverifikasi otorisasi Super Admin.' },
          { status: 500 }
        );
      }

      const foundProfile =
        callerCandidates?.find((u) => u.auth_user_id === callerAuthUser.id) ??
        callerCandidates?.find((u) => u.email === callerEmail) ??
        null;

      if (
        !foundProfile ||
        foundProfile.is_active !== true ||
        isSessionRevoked(
          callerAuthUser.last_sign_in_at,
          foundProfile.session_revoked_at
        ) ||
        isSessionExpiredByWeeklyReset(callerAuthUser.last_sign_in_at)
      ) {
        return NextResponse.json(
          { ok: false, error: 'Sesi Anda tidak aktif atau telah kedaluwarsa.' },
          { status: 401 }
        );
      }
      callerProfile = foundProfile;
    }

    if (Number(callerProfile.tier) !== 1) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1 (Super Access) yang dapat mencabut sesi pengguna.',
        },
        { status: 403 }
      );
    }

    // 2. Locate target user by UUID or fallback email
    let targetQuery = supabaseAdmin
      .from('users')
      .select('id, auth_user_id, email, full_name, is_active, session_revoked_at');

    if (targetUserId && UUID_PATTERN.test(targetUserId)) {
      targetQuery = targetQuery.eq('id', targetUserId);
    } else if (targetEmail) {
      targetQuery = targetQuery.eq('email', targetEmail);
    } else {
      return NextResponse.json(
        { ok: false, error: 'Target user tidak ditemukan di database.' },
        { status: 404 }
      );
    }

    const { data: targetUser, error: targetLookupError } =
      await targetQuery.maybeSingle();

    if (targetLookupError) {
      return NextResponse.json(
        { ok: false, error: 'Gagal mencari data pengguna target.' },
        { status: 500 }
      );
    }

    if (!targetUser) {
      return NextResponse.json(
        { ok: false, error: 'Pengguna target tidak ditemukan di public.users.' },
        { status: 404 }
      );
    }

    if (deactivate && targetUser.id === callerProfile.id) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Anda tidak dapat menonaktifkan akun Super Admin Anda sendiri.',
        },
        { status: 400 }
      );
    }

    const revokedAt = new Date().toISOString();
    const updatePayload: { session_revoked_at: string; is_active?: boolean } = {
      session_revoked_at: revokedAt,
    };
    if (deactivate) {
      updatePayload.is_active = false;
    }

    const { data: updatedTarget, error: updateError } = await supabaseAdmin
      .from('users')
      .update(updatePayload)
      .eq('id', targetUser.id)
      .select('id, auth_user_id, email, full_name, is_active, session_revoked_at')
      .single();

    if (updateError) {
      return NextResponse.json(
        { ok: false, error: 'Gagal memperbarui status pencabutan sesi.' },
        { status: 500 }
      );
    }

    // 3. Immediately terminate Supabase Auth sessions across devices if linked
    let authSignOutAttempted = false;
    if (targetUser.auth_user_id) {
      authSignOutAttempted = true;
      try {
        await supabaseAdmin.auth.admin.signOut(
          targetUser.auth_user_id,
          'global'
        );
      } catch {
        // Non-fatal: session_revoked_at is already persisted and enforced by middleware + RLS.
      }
    }

    const response = NextResponse.json({
      ok: true,
      revokedAt,
      deactivated: deactivate,
      authSignOutAttempted,
      user: updatedTarget,
    });
    if (
      targetUser.id === callerProfile.id ||
      (Boolean(callerProfile.auth_user_id) &&
        targetUser.auth_user_id === callerProfile.auth_user_id)
    ) {
      response.cookies.set(MW_VERIFIED_COOKIE_NAME, '', {
        httpOnly: true,
        maxAge: 0,
        path: '/',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      });
    }
    return response;
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Terjadi kesalahan server saat mencabut sesi pengguna.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
