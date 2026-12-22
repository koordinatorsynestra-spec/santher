import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { MW_VERIFIED_COOKIE_NAME } from '@/lib/auth/mw-verify-cookie';
import { TEST_ADMIN_COOKIE_NAME } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';

const SESSION_COOKIE_NAME = 'sw_session';
const SESSION_META_COOKIE_NAME = 'sw_session_meta';

function buildCookieOptions(
  httpOnly: boolean,
  maxAge: number,
  expires?: Date
) {
  return {
    httpOnly,
    maxAge,
    ...(expires ? { expires } : {}),
    path: '/',
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
  };
}

function clearSessionCookies(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', buildCookieOptions(true, 0));
  response.cookies.set(
    SESSION_META_COOKIE_NAME,
    '',
    buildCookieOptions(false, 0)
  );
  response.cookies.set(
    MW_VERIFIED_COOKIE_NAME,
    '',
    buildCookieOptions(true, 0)
  );
  response.cookies.set(
    TEST_ADMIN_COOKIE_NAME,
    '',
    buildCookieOptions(true, 0)
  );
}

async function hasAuthenticatedSupabaseUser(): Promise<boolean> {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return true;
  }
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return Boolean(user);
  } catch {
    return false;
  }
}

export async function GET() {
  const response = NextResponse.json(
    { ok: false, error: 'legacy_session_retired' },
    { status: 401 }
  );
  clearSessionCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload request tidak valid.' },
      { status: 400 }
    );
  }

  const hasSupabaseUser = await hasAuthenticatedSupabaseUser();
  if (!hasSupabaseUser) {
    const unauthorized = NextResponse.json(
      { ok: false, error: 'Sesi tidak valid. Silakan login kembali.' },
      { status: 401 }
    );
    clearSessionCookies(unauthorized);
    return unauthorized;
  }

  const action = typeof body.action === 'string' ? body.action : '';

  if (action === 'logout') {
    const response = NextResponse.json({ ok: true });
    clearSessionCookies(response);
    return response;
  }

  if (action === 'heartbeat') {
    return NextResponse.json({
      ok: true,
      session: null,
    });
  }

  return NextResponse.json(
    { ok: false, error: 'Action tidak dikenali.' },
    { status: 400 }
  );
}

export async function DELETE() {
  const hasSupabaseUser = await hasAuthenticatedSupabaseUser();
  if (!hasSupabaseUser) {
    const unauthorized = NextResponse.json(
      { ok: false, error: 'Sesi tidak valid.' },
      { status: 401 }
    );
    clearSessionCookies(unauthorized);
    return unauthorized;
  }
  const response = NextResponse.json({ ok: true });
  clearSessionCookies(response);
  return response;
}
