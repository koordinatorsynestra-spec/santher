import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  checkAndRecordIpBurst,
  evaluateEmailOtpCooldown,
  isHoneypotTriggered,
  OTP_COOLDOWN_MESSAGE,
  stampEmailOtpFallback,
  validateOtpEmail,
} from '@/lib/auth/otp-guard';
import {
  isTestAdminBypassEnabled,
  isTestAdminEmail,
} from '@/lib/auth/test-admin-bypass';
import {
  STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
  STUDIO_STATUSES_SETTINGS_KEY,
  isUserHeldByArchivedStudio,
  normalizeStudioStatusMap,
} from '@/lib/studio-archive-guard';

const UNAUTHORIZED_MESSAGE =
  'Email tidak terdaftar atau akses telah dinonaktifkan. Hubungi Super Admin Santer Workspace.';

function safeDecodeHeader(value: string | null): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function extractLoginIp(request: NextRequest): string {
  const forwarded = request.headers
    .get('x-forwarded-for')
    ?.split(',')[0]
    ?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return forwarded || realIp || 'Tidak terdeteksi';
}

function extractLoginLocation(request: NextRequest): string {
  const city = safeDecodeHeader(request.headers.get('x-vercel-ip-city'));
  const region = safeDecodeHeader(
    request.headers.get('x-vercel-ip-country-region')
  );
  const country = safeDecodeHeader(request.headers.get('x-vercel-ip-country'));

  const parts = [city, region, country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Indonesia / Localhost';
}

function parseLoginDevice(userAgent: string | null): string {
  if (!userAgent || !userAgent.trim()) {
    return 'Browser Tidak Dikenal';
  }

  let browser = 'Browser';
  if (/EdgA?\/|EdgiOS\//i.test(userAgent)) {
    browser = 'Edge';
  } else if (/OPR\/|Opera/i.test(userAgent)) {
    browser = 'Opera';
  } else if (/Firefox\/|FxiOS\//i.test(userAgent)) {
    browser = 'Firefox';
  } else if (/Chrome\/|CriOS\//i.test(userAgent)) {
    browser = 'Chrome';
  } else if (/Safari\//i.test(userAgent)) {
    browser = 'Safari';
  }

  let os = 'Unknown OS';
  if (/iPhone/i.test(userAgent)) {
    os = 'iPhone';
  } else if (/iPad/i.test(userAgent)) {
    os = 'iPad';
  } else if (/Android/i.test(userAgent)) {
    os = 'Android';
  } else if (/Windows/i.test(userAgent)) {
    os = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(userAgent)) {
    os = 'macOS';
  } else if (/CrOS/i.test(userAgent)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(userAgent)) {
    os = 'Linux';
  }

  return `${browser} on ${os}`;
}

function formatWibLoginTime(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const weekday = getPart('weekday');
  const day = getPart('day');
  const month = getPart('month');
  const year = getPart('year');
  const hour = getPart('hour').padStart(2, '0');
  const minute = getPart('minute').padStart(2, '0');

  return `${weekday}, ${day} ${month} ${year} · ${hour}:${minute} WIB`;
}

export async function POST(request: NextRequest) {
  let body: { email?: unknown; website_url?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; website_url?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload request tidak valid.' },
      { status: 400 }
    );
  }

  // 1. Honeypot trap: silently return HTTP 200 without touching Supabase or Brevo
  if (isHoneypotTriggered(body)) {
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  // 2. Test-admin bypass shortcut (runs BEFORE strict email TLD regex & DB lookup)
  if (isTestAdminEmail(body.email)) {
    const burst = checkAndRecordIpBurst(extractLoginIp(request));
    if (!burst.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Terlalu banyak permintaan OTP dari jaringan Anda. Coba lagi nanti.',
          retryAfter: burst.retryAfter,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(burst.retryAfter) },
        }
      );
    }
    if (!isTestAdminBypassEnabled()) {
      return NextResponse.json(
        { ok: false, error: UNAUTHORIZED_MESSAGE },
        { status: 403 }
      );
    }
    return NextResponse.json({ ok: true, bypass: true, codeLength: 8 });
  }

  // 3. Strict email validation (format & max 120 chars)
  const emailCheck = validateOtpEmail(body.email);
  if (!emailCheck.valid) {
    return NextResponse.json(
      { ok: false, error: emailCheck.error || 'Masukkan alamat email yang valid.' },
      { status: 400 }
    );
  }
  const normalizedEmail = emailCheck.email;

  // 3. In-memory burst limiter per IP (max 10 req / 5 min) BEFORE calling Supabase
  const clientIp = extractLoginIp(request);
  const ipBurst = checkAndRecordIpBurst(clientIp);
  if (!ipBurst.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Terlalu banyak permintaan OTP dari jaringan Anda. Coba lagi nanti.',
        retryAfter: ipBurst.retryAfter,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(ipBurst.retryAfter) },
      }
    );
  }

  try {
    const supabaseAdmin = createAdminClient();
    const { data: userRow, error: lookupError } = await supabaseAdmin
      .from('users')
      .select(
        'id, auth_user_id, email, tier, role_label, division, studio_ids, finance_studio_ids, is_active'
      )
      .eq('email', normalizedEmail)
      .maybeSingle();

    if (lookupError) {
      return NextResponse.json(
        { ok: false, error: 'Gagal memverifikasi daftar akses. Coba lagi.' },
        { status: 500 }
      );
    }

    // Strict whitelist gate: NEVER call signInWithOtp for non-whitelisted or inactive emails
    if (!userRow || userRow.is_active !== true) {
      return NextResponse.json(
        { ok: false, error: UNAUTHORIZED_MESSAGE },
        { status: 403 }
      );
    }

    // Studio Archive Hold gate: block studio-exclusive users whose assigned studio(s) are all Arsip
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
    if (isUserHeldByArchivedStudio(userRow, studioStatusMap)) {
      return NextResponse.json(
        {
          ok: false,
          code: 'studio_archived',
          error: STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
        },
        { status: 403 }
      );
    }

    // 4. Resolve existing Supabase Auth user metadata & enforce 60s server-side per-email cooldown
    let authUserId: string | null =
      typeof userRow.auth_user_id === 'string' && userRow.auth_user_id
        ? userRow.auth_user_id
        : null;
    let existingMetadata: Record<string, unknown> = {};

    try {
      if (authUserId) {
        const { data: existingAuthData } =
          await supabaseAdmin.auth.admin.getUserById(authUserId);
        if (existingAuthData?.user?.user_metadata) {
          existingMetadata = existingAuthData.user.user_metadata;
        }
      } else {
        const { data: listData } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        const matchedAuthUser = listData?.users?.find(
          (u) => u.email?.toLowerCase() === normalizedEmail
        );
        if (matchedAuthUser) {
          authUserId = matchedAuthUser.id;
          existingMetadata = matchedAuthUser.user_metadata ?? {};
        }
      }
    } catch {
      // Fall back to in-memory cooldown map if admin metadata read fails transiently.
    }

    const nowMs = Date.now();
    const cooldown = evaluateEmailOtpCooldown({
      email: normalizedEmail,
      lastRequestedAtIso: existingMetadata.last_otp_requested_at,
      nowMs,
    });
    if (!cooldown.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: OTP_COOLDOWN_MESSAGE,
          retryAfter: cooldown.retryAfter,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(cooldown.retryAfter) },
        }
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    const loginMetadata = {
      login_ip: clientIp,
      login_location: extractLoginLocation(request),
      login_device: parseLoginDevice(request.headers.get('user-agent')),
      login_time: formatWibLoginTime(new Date(nowMs)),
      last_otp_requested_at: nowIso,
    };

    // Stamp last_otp_requested_at & fresh login metadata before signInWithOtp
    if (authUserId) {
      try {
        await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          user_metadata: {
            ...existingMetadata,
            ...loginMetadata,
          },
        });
      } catch {
        // Non-fatal: signInWithOtp options.data also carries loginMetadata.
      }
    }

    const supabase = createClient();
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: {
        shouldCreateUser: true,
        data: loginMetadata,
        // Lets the sign-in link in the email (when the template has no
        // {{ .Token }}, e.g. Supabase's default sender) complete the login too.
        emailRedirectTo: `${request.nextUrl.origin}/auth/callback`,
      },
    });

    if (otpError) {
      const status =
        typeof otpError.status === 'number' && otpError.status >= 400
          ? otpError.status
          : 400;
      const message =
        status === 429
          ? OTP_COOLDOWN_MESSAGE
          : otpError.message || 'Gagal mengirim kode OTP ke email Anda.';
      return NextResponse.json(
        { ok: false, error: message, ...(status === 429 ? { retryAfter: 60 } : {}) },
        { status }
      );
    }

    stampEmailOtpFallback(normalizedEmail, nowMs);
    return NextResponse.json({ ok: true, retryAfter: 60 });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Terjadi kesalahan server saat mengirim OTP.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
