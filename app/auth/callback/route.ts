import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { MW_VERIFIED_COOKIE_NAME } from '@/lib/auth/mw-verify-cookie';
import {
  STUDIO_STATUSES_SETTINGS_KEY,
  isUserHeldByArchivedStudio,
  normalizeStudioStatusMap,
} from '@/lib/studio-archive-guard';

const AUTH_FAILED_REDIRECT = '/login?error=auth_callback_failed';
const FALLBACK_DASHBOARD_PATH = '/dashboard';
const DEFAULT_LEADERBOARD_PATH = '/dashboard/leaderboard';

function sanitizeCallbackNextPath(rawNext: string | null): string {
  if (rawNext === null) {
    return DEFAULT_LEADERBOARD_PATH;
  }
  const trimmed = rawNext.trim();
  if (
    !trimmed ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    trimmed.includes('\\') ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return FALLBACK_DASHBOARD_PATH;
  }
  try {
    const parsed = new URL(trimmed, 'http://santer.local');
    if (parsed.origin !== 'http://santer.local') {
      return FALLBACK_DASHBOARD_PATH;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return FALLBACK_DASHBOARD_PATH;
  }
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const safeNext = sanitizeCallbackNextPath(searchParams.get('next'));

  if (!code) {
    return NextResponse.redirect(`${origin}${AUTH_FAILED_REDIRECT}`);
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      return NextResponse.redirect(`${origin}${AUTH_FAILED_REDIRECT}`);
    }

    // Enforce Studio Archive hold right after OAuth callback exchange
    try {
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();
      if (authUser) {
        const supabaseAdmin = createAdminClient();
        const normalizedEmail = (authUser.email ?? '').trim().toLowerCase();
        const [{ data: candidates }, { data: studioStatusRow }] = await Promise.all([
          supabaseAdmin
            .from('users')
            .select(
              'id, auth_user_id, email, tier, role_label, division, studio_ids, finance_studio_ids, is_active'
            )
            .or(
              normalizedEmail
                ? `auth_user_id.eq.${authUser.id},email.eq.${normalizedEmail}`
                : `auth_user_id.eq.${authUser.id}`
            )
            .limit(2),
          supabaseAdmin
            .from('app_settings')
            .select('value')
            .eq('key', STUDIO_STATUSES_SETTINGS_KEY)
            .maybeSingle(),
        ]);

        const profile =
          candidates?.find((u) => u.auth_user_id === authUser.id) ??
          candidates?.find((u) => u.email.toLowerCase() === normalizedEmail) ??
          null;
        const studioStatusMap = normalizeStudioStatusMap(
          (studioStatusRow as { value?: unknown } | null)?.value as
            | Record<string, 'Aktif' | 'Arsip'>
            | undefined
        );

        if (profile && isUserHeldByArchivedStudio(profile, studioStatusMap)) {
          try {
            await supabase.auth.signOut();
          } catch {
            // Proceed to hold redirect cleanly
          }
          const heldResp = NextResponse.redirect(
            `${origin}/login?reason=studio_archived`
          );
          heldResp.cookies.set(MW_VERIFIED_COOKIE_NAME, '', {
            httpOnly: true,
            maxAge: 0,
            path: '/',
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
          });
          return heldResp;
        }
      }
    } catch {
      // Fail-open here only on unexpected lookup failure; middleware & /api/auth/me also guard.
    }

    const response = NextResponse.redirect(`${origin}${safeNext}`);
    response.cookies.set(MW_VERIFIED_COOKIE_NAME, '', {
      httpOnly: true,
      maxAge: 0,
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });
    return response;
  } catch {
    return NextResponse.redirect(`${origin}${AUTH_FAILED_REDIRECT}`);
  }
}
