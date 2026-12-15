import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import {
  getDefaultDashboardRoute,
  isRouteAllowedForUser,
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import {
  getMwVerifySecret,
  MW_VERIFIED_COOKIE_NAME,
  MW_VERIFIED_TTL_SECONDS,
  signMwCookie,
  verifyMwCookie,
} from '@/lib/auth/mw-verify-cookie';
import {
  TEST_ADMIN_COOKIE_NAME,
  getTestAdminSessionFromCookies,
} from '@/lib/auth/test-admin-bypass';
import { canTier4UseInvoiceOnlyMode } from '@/lib/ltk-invoice-utils';
import { normalizeStudioSlug } from '@/lib/rbac-scope';
import {
  STUDIO_STATUSES_SETTINGS_KEY,
  isUserHeldByArchivedStudio,
  normalizeStudioStatusMap,
} from '@/lib/studio-archive-guard';

interface MiddlewareUserProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  role_label?: string | null;
  division?: string | null;
  tier: number;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
  assigned_account_ids: string[] | null;
  household_access: string[] | null;
  is_active: boolean;
  session_revoked_at: string | null;
}

function clearAllAuthCookies(
  request: NextRequest,
  targetResponse: NextResponse,
  sourceResponse?: NextResponse
): void {
  const secure = process.env.NODE_ENV === 'production';

  if (sourceResponse) {
    for (const cookie of sourceResponse.cookies.getAll()) {
      targetResponse.cookies.set(cookie);
    }
  }

  for (const cookie of request.cookies.getAll()) {
    if (
      cookie.name.startsWith('sb-') ||
      cookie.name === 'sw_session' ||
      cookie.name === 'sw_session_meta' ||
      cookie.name === MW_VERIFIED_COOKIE_NAME ||
      cookie.name === TEST_ADMIN_COOKIE_NAME
    ) {
      targetResponse.cookies.set(cookie.name, '', {
        httpOnly:
          cookie.name === 'sw_session' ||
          cookie.name === MW_VERIFIED_COOKIE_NAME ||
          cookie.name === TEST_ADMIN_COOKIE_NAME,
        maxAge: 0,
        path: '/',
        sameSite: 'lax',
        secure,
      });
    }
  }

  targetResponse.cookies.set(MW_VERIFIED_COOKIE_NAME, '', {
    httpOnly: true,
    maxAge: 0,
    path: '/',
    sameSite: 'lax',
    secure,
  });
  targetResponse.cookies.set(TEST_ADMIN_COOKIE_NAME, '', {
    httpOnly: true,
    maxAge: 0,
    path: '/',
    sameSite: 'lax',
    secure,
  });
}

function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith('sb-') && Boolean(cookie.value));
}

function copyCookies(source: NextResponse, target: NextResponse): void {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Always allow public PWA, static assets, icons, and /api/** routes without duplicate
  // middleware auth.getUser() calls (every /api/** route validates its own auth directly).
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/') ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    pathname === '/robots.txt' ||
    pathname.startsWith('/icons/') ||
    /\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff2?)$/i.test(pathname)
  ) {
    return NextResponse.next({ request });
  }

  const isLoginRoute = pathname === '/login';
  const isDashboardRoute =
    pathname === '/dashboard' || pathname.startsWith('/dashboard/');

  if (!isLoginRoute && !isDashboardRoute) {
    return NextResponse.next({ request });
  }

  // Skip redundant Supabase auth + DB queries on speculative Next.js router prefetches;
  // full auth, weekly reset, revocation, and RBAC always run on actual navigation requests.
  const isPrefetch =
    request.headers.get('next-router-prefetch') === '1' ||
    request.headers.get('x-middleware-prefetch') === '1' ||
    request.headers.get('purpose') === 'prefetch' ||
    request.headers.get('sec-purpose') === 'prefetch';
  if (isPrefetch) {
    return NextResponse.next({ request });
  }

  // Check cryptographically signed HTTP-only `test@admin` bypass session before Supabase env checks
  const testAdminSession = await getTestAdminSessionFromCookies(request.cookies);
  if (testAdminSession) {
    if (isLoginRoute) {
      const targetUrl = request.nextUrl.clone();
      targetUrl.pathname = '/dashboard/overview';
      targetUrl.search = '';
      return NextResponse.redirect(targetUrl);
    }
    return NextResponse.next({ request });
  }

  const verifySecret = getMwVerifySecret();
  const isSafeReadMethod =
    request.method === 'GET' || request.method === 'HEAD';

  // Fast-path: skip blocking Supabase Auth + Postgres round-trips on same-session
  // dashboard tab switches when a tamper-evident 90s HMAC verification cookie is valid.
  if (
    isDashboardRoute &&
    !isLoginRoute &&
    !pathname.startsWith('/auth/') &&
    isSafeReadMethod &&
    verifySecret &&
    hasSupabaseAuthCookie(request)
  ) {
    const rawVerified = request.cookies.get(MW_VERIFIED_COOKIE_NAME)?.value;
    const verified = rawVerified
      ? await verifyMwCookie(rawVerified, verifySecret)
      : null;

    if (
      verified &&
      verified.active === true &&
      !isSessionRevoked(verified.lastSignInAt, verified.revokedAt) &&
      !isSessionExpiredByWeeklyReset(verified.lastSignInAt)
    ) {
      const fastAllowed = isRouteAllowedForUser(
        pathname,
        verified.tier,
        verified.financeStudioIds,
        verified.studioIds,
        verified.householdAccess
      );
      if (fastAllowed) {
        // Tier 1 Super Admins are never held by archived studios and keep the 0-DB fast-path.
        // Non-Tier-1 callers verify live `studio_statuses` so archiving a studio revokes access immediately.
        const supabaseUrlFast = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const supabaseAnonFast = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        let fastHeld = false;
        if (verified.tier !== 1 && supabaseUrlFast && supabaseAnonFast) {
          try {
            const fastSb = createServerClient(supabaseUrlFast, supabaseAnonFast, {
              cookies: {
                getAll() {
                  return request.cookies.getAll();
                },
                setAll() {
                  // Read-only check
                },
              },
            });
            const { data: statusRow } = await fastSb
              .from('app_settings')
              .select('value')
              .eq('key', STUDIO_STATUSES_SETTINGS_KEY)
              .maybeSingle();
            const statusMap = normalizeStudioStatusMap(
              (statusRow as { value?: unknown } | null)?.value as
                | Record<string, 'Aktif' | 'Arsip'>
                | undefined
            );
            fastHeld = isUserHeldByArchivedStudio(
              {
                tier: verified.tier,
                studio_ids: verified.studioIds,
                finance_studio_ids: verified.financeStudioIds,
              },
              statusMap
            );
          } catch {
            fastHeld = false;
          }
        }
        if (!fastHeld) {
          return NextResponse.next({ request });
        }
        // Fall through to full DB check to verify role_label exemption or revoke & redirect.
      }
      const isPayslipFastRoute =
        pathname === '/dashboard/finance/payslip' ||
        pathname.startsWith('/dashboard/finance/payslip/');
      const mayUseLtkInvoiceMode =
        isPayslipFastRoute &&
        verified.tier === 4 &&
        verified.financeStudioIds.length === 0;
      if (!mayUseLtkInvoiceMode) {
        const fallbackUrl = request.nextUrl.clone();
        fallbackUrl.pathname = '/dashboard/ops/daily';
        fallbackUrl.search = '';
        return NextResponse.redirect(fallbackUrl);
      }
      // Tier 4 LTK Invoice-Only special case falls through to live public.accounts check.
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    if (isDashboardRoute) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.search = '';
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(
        cookiesToSet: {
          name: string;
          value: string;
          options?: CookieOptions;
        }[]
      ) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  // 1. Unauthenticated Guard
  if (userError || !user) {
    if (isDashboardRoute) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.search = '';
      const redirectResponse = NextResponse.redirect(loginUrl);
      clearAllAuthCookies(request, redirectResponse, response);
      return redirectResponse;
    }
    return response;
  }

  // 2. Fetch user profile from public.users (RLS permits own row by auth_user_id or email)
  const normalizedEmail = (user.email ?? '').trim().toLowerCase();
  const { data: candidates } = await supabase
    .from('users')
    .select(
      'id, auth_user_id, email, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, is_active, session_revoked_at'
    )
    .or(
      normalizedEmail
        ? `auth_user_id.eq.${user.id},email.eq.${normalizedEmail}`
        : `auth_user_id.eq.${user.id}`
    )
    .limit(2);

  const profileList = (candidates ?? []) as MiddlewareUserProfile[];
  const profile =
    profileList.find((row) => row.auth_user_id === user.id) ??
    profileList.find((row) => row.email.toLowerCase() === normalizedEmail) ??
    null;

  // 3. Weekly Monday 07:00 WIB Reset, Revocation, Active Whitelist & Archived Studio Hold Enforcement
  let invalidReason:
    | 'inactive'
    | 'revoked'
    | 'weekly_reset'
    | 'studio_archived'
    | null = null;
  if (!profile || profile.is_active !== true) {
    invalidReason = 'inactive';
  } else if (
    isSessionRevoked(user.last_sign_in_at, profile.session_revoked_at)
  ) {
    invalidReason = 'revoked';
  } else if (isSessionExpiredByWeeklyReset(user.last_sign_in_at)) {
    invalidReason = 'weekly_reset';
  } else if (Number(profile.tier) !== 1) {
    const { data: studioStatusRow } = await supabase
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
      invalidReason = 'studio_archived';
    }
  }

  if (invalidReason) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Proceed to clear cookies forcefully even if remote signOut fails.
    }

    if (isLoginRoute) {
      clearAllAuthCookies(request, response);
      return response;
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    loginUrl.search = `?reason=${invalidReason}`;
    const redirectResponse = NextResponse.redirect(loginUrl);
    clearAllAuthCookies(request, redirectResponse, response);
    return redirectResponse;
  }

  const userTier = Number(profile!.tier);
  const studioIds = profile!.studio_ids ?? [];
  const financeStudioIds = profile!.finance_studio_ids ?? [];
  const assignedAccountIds = profile!.assigned_account_ids ?? [];
  const householdAccess = profile!.household_access ?? [];

  if (verifySecret) {
    const verifiedToken = await signMwCookie(
      {
        sub: user.id,
        tier: userTier,
        active: true,
        revokedAt: profile!.session_revoked_at ?? null,
        lastSignInAt: user.last_sign_in_at ?? null,
        studioIds,
        financeStudioIds,
        householdAccess,
      },
      verifySecret
    );
    if (verifiedToken) {
      response.cookies.set(MW_VERIFIED_COOKIE_NAME, verifiedToken, {
        httpOnly: true,
        maxAge: MW_VERIFIED_TTL_SECONDS,
        path: '/',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      });
    }
  }

  // 4. Already authenticated & valid user visiting /login -> send to role default route
  if (isLoginRoute) {
    const targetUrl = request.nextUrl.clone();
    targetUrl.pathname = getDefaultDashboardRoute(userTier);
    targetUrl.search = '';
    const redirectResponse = NextResponse.redirect(targetUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  // 5. Server-Side 4-Tier + PIC Keuangan + Rumah Usaha + Tier 4 LTK Invoice-Only RBAC Enforcement
  const isPayslipRoute =
    pathname === '/dashboard/finance/payslip' ||
    pathname.startsWith('/dashboard/finance/payslip/');

  let routeAllowed = isRouteAllowedForUser(
    pathname,
    userTier,
    financeStudioIds,
    studioIds,
    householdAccess
  );

  // Permit Tier 4 Admin without finance_studio_ids onto /dashboard/finance/payslip
  // ONLY if they have at least one assigned LTK account (page hard-locks to Invoice-Only Mode).
  // NEVER query public.accounts on any other route or for Tier 1-3 / Finance PIC users.
  const hasFinanceAccess = financeStudioIds.length > 0;
  if (
    !routeAllowed &&
    isPayslipRoute &&
    userTier === 4 &&
    !hasFinanceAccess &&
    assignedAccountIds.length > 0
  ) {
    const studioDbCandidates = Array.from(
      new Set(
        studioIds.flatMap((raw) => {
          const canonical = normalizeStudioSlug(raw);
          return canonical ? [canonical] : [];
        })
      )
    );
    const { data: assignedAccs } =
      studioDbCandidates.length > 0
        ? await supabase
            .from('accounts')
            .select('id, name, platform')
            .in('studio_id', studioDbCandidates)
        : await supabase
            .from('accounts')
            .select('id, name, platform')
            .in('id', assignedAccountIds);

    routeAllowed = canTier4UseInvoiceOnlyMode(
      {
        tier: userTier,
        finance_studio_ids: financeStudioIds,
        assigned_account_ids: assignedAccountIds,
      },
      (assignedAccs ?? []) as Array<{ id?: string; name?: string; platform?: string }>
    );
  }

  if (!routeAllowed) {
    const fallbackUrl = request.nextUrl.clone();
    fallbackUrl.pathname = '/dashboard/ops/daily';
    fallbackUrl.search = '';
    const redirectResponse = NextResponse.redirect(fallbackUrl);
    copyCookies(response, redirectResponse);
    return redirectResponse;
  }

  return response;
}

export const config = {
  matcher: ['/dashboard/:path*', '/login'],
};
