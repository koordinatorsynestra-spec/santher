import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getDefaultDashboardRoute } from '@/lib/auth/session-guard';
import {
  TEST_ADMIN_COOKIE_NAME,
  TEST_ADMIN_PASSCODE,
  TEST_ADMIN_SESSION_TTL_SECONDS,
  TEST_ADMIN_USER_PROFILE,
  buildTestAdminCookieOptions,
  isTestAdminBypassEnabled,
  isTestAdminEmail,
  signTestAdminCookie,
} from '@/lib/auth/test-admin-bypass';
import {
  STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
  STUDIO_STATUSES_SETTINGS_KEY,
  isStudioArchived,
  isUserHeldByArchivedStudio,
  normalizeStudioStatusMap,
} from '@/lib/studio-archive-guard';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest) {
  let body: { email?: unknown; token?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; token?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload request tidak valid.' },
      { status: 400 }
    );
  }

  const normalizedEmail =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const cleanToken =
    typeof body.token === 'string' ? body.token.trim().replace(/\s+/g, '') : '';

  if (isTestAdminEmail(normalizedEmail)) {
    if (!isTestAdminBypassEnabled()) {
      return NextResponse.json(
        { ok: false, error: 'Akses uji coba tidak diaktifkan.' },
        { status: 403 }
      );
    }
    if (!cleanToken || cleanToken !== TEST_ADMIN_PASSCODE) {
      return NextResponse.json(
        { ok: false, error: 'Kode akses tidak valid.' },
        { status: 401 }
      );
    }
    const bypassCookie = await signTestAdminCookie();
    const res = NextResponse.json({
      ok: true,
      user: TEST_ADMIN_USER_PROFILE,
      defaultRoute: '/dashboard/overview',
    });
    res.cookies.set(
      TEST_ADMIN_COOKIE_NAME,
      bypassCookie,
      buildTestAdminCookieOptions(TEST_ADMIN_SESSION_TTL_SECONDS)
    );
    return res;
  }

  if (!normalizedEmail || !EMAIL_PATTERN.test(normalizedEmail)) {
    return NextResponse.json(
      { ok: false, error: 'Masukkan alamat email yang valid.' },
      { status: 400 }
    );
  }

  if (!cleanToken) {
    return NextResponse.json(
      { ok: false, error: 'Masukkan kode OTP 6 digit dari email Anda.' },
      { status: 400 }
    );
  }

  try {
    const supabaseAdmin = createAdminClient();
    const { data: existingProfile, error: lookupError } = await supabaseAdmin
      .from('users')
      .select(
        'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, avatar_url, is_active, session_revoked_at'
      )
      .eq('email', normalizedEmail)
      .maybeSingle();

    if (lookupError) {
      return NextResponse.json(
        { ok: false, error: 'Gagal memverifikasi profil pengguna.' },
        { status: 500 }
      );
    }

    if (!existingProfile || existingProfile.is_active !== true) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Email tidak terdaftar atau akses telah dinonaktifkan. Hubungi Super Admin Santer Workspace.',
        },
        { status: 403 }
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
    if (isUserHeldByArchivedStudio(existingProfile, studioStatusMap)) {
      return NextResponse.json(
        {
          ok: false,
          code: 'studio_archived',
          error: STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
        },
        { status: 403 }
      );
    }

    const supabase = createClient();
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      email: normalizedEmail,
      token: cleanToken,
      type: 'email',
    });

    if (verifyError || !data.user) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Kode OTP tidak valid atau sudah kedaluwarsa. Silakan periksa email Anda atau kirim ulang OTP.',
        },
        { status: 401 }
      );
    }

    let profileRow = existingProfile;

    // Automatically link auth_user_id on first OTP verification (or if re-provisioned)
    if (existingProfile.auth_user_id !== data.user.id) {
      const { data: linkedRow, error: linkError } = await supabaseAdmin
        .from('users')
        .update({ auth_user_id: data.user.id })
        .eq('email', normalizedEmail)
        .select(
          'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, avatar_url, is_active, session_revoked_at'
        )
        .single();

      if (!linkError && linkedRow) {
        profileRow = linkedRow;
      }
    }

    const defaultRoute = getDefaultDashboardRoute(Number(profileRow.tier));
    const activePreferredStudios = Array.isArray(profileRow.studio_ids)
      ? (profileRow.studio_ids as string[]).filter(
          (slug) =>
            Number(profileRow.tier) === 1 || !isStudioArchived(slug, studioStatusMap)
        )
      : [];

    return NextResponse.json({
      ok: true,
      user: {
        ...profileRow,
        studio_ids:
          activePreferredStudios.length > 0
            ? activePreferredStudios
            : profileRow.studio_ids,
      },
      defaultRoute,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Terjadi kesalahan server saat memverifikasi OTP.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
