import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEST_ADMIN_COOKIE_NAME,
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSCODE,
  TEST_ADMIN_USER_PROFILE,
  signTestAdminCookie,
  verifyTestAdminCookie,
} from '@/lib/auth/test-admin-bypass';
import { resetOtpGuardMemoryState } from '@/lib/auth/otp-guard';

const mockCookies = new Map<string, string>();
const mockSupabaseGetUser = vi.fn();

vi.mock('next/headers', () => ({
  cookies: () => ({
    get: (name: string) => {
      const value = mockCookies.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    getAll: () =>
      Array.from(mockCookies.entries()).map(([name, value]) => ({ name, value })),
    set: vi.fn(),
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: (...args: unknown[]) => mockSupabaseGetUser(...args),
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      throw new Error('Supabase DB should not be queried for test@admin bypass');
    },
  }),
}));

import { POST as requestOtp } from '@/app/api/auth/request-otp/route';
import { POST as verifyOtp } from '@/app/api/auth/verify-otp/route';
import { GET as getAuthMe } from '@/app/api/auth/me/route';
import { POST as postAuthSession } from '@/app/api/auth/session/route';
import { middleware } from '@/middleware';

describe('test@admin (55775577) Signed Bypass Session', () => {
  const originalEnableBypass = process.env.ENABLE_TEST_ADMIN_BYPASS;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  beforeEach(() => {
    mockCookies.clear();
    mockSupabaseGetUser.mockReset();
    mockSupabaseGetUser.mockResolvedValue({ data: { user: null }, error: null });
    resetOtpGuardMemoryState();
    process.env.ENABLE_TEST_ADMIN_BYPASS = 'true';
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  afterEach(() => {
    if (originalEnableBypass === undefined) {
      delete process.env.ENABLE_TEST_ADMIN_BYPASS;
    } else {
      process.env.ENABLE_TEST_ADMIN_BYPASS = originalEnableBypass;
    }
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
    if (originalSupabaseKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalSupabaseKey;
    }
  });

  it('POST /api/auth/request-otp returns 200 { ok: true, bypass: true, codeLength: 8 } for test@admin without Supabase', async () => {
    const req = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
      body: JSON.stringify({ email: '  TEST@ADMIN  ' }),
    });

    const res = await requestOtp(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok?: boolean;
      bypass?: boolean;
      codeLength?: number;
    };
    expect(json).toEqual({ ok: true, bypass: true, codeLength: 8 });
  });

  it('POST /api/auth/verify-otp with test@admin + 55775577 returns 200, sets signed HTTP-only cookie, and resolves Tier 1 Super Admin', async () => {
    const req = new NextRequest('http://localhost/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: TEST_ADMIN_EMAIL,
        token: TEST_ADMIN_PASSCODE,
      }),
    });

    const res = await verifyOtp(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok?: boolean;
      user?: typeof TEST_ADMIN_USER_PROFILE;
      defaultRoute?: string;
    };
    expect(json.ok).toBe(true);
    expect(json.defaultRoute).toBe('/dashboard/overview');
    expect(json.user).toMatchObject({
      id: '00000000-0000-4000-8000-000000000001',
      email: 'test@admin',
      full_name: 'Santher Test Admin',
      role_label: 'Super Admin',
      tier: 1,
      studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
      finance_studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
      is_active: true,
    });

    const cookie = res.cookies.get(TEST_ADMIN_COOKIE_NAME);
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe('/');

    const verified = await verifyTestAdminCookie(cookie?.value);
    expect(verified?.email).toBe('test@admin');
    expect(verified?.tier).toBe(1);
  });

  it('POST /api/auth/verify-otp with test@admin and wrong code fails with 401', async () => {
    const req = new NextRequest('http://localhost/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'test@admin',
        token: '12345678',
      }),
    });

    const res = await verifyOtp(req);
    expect(res.status).toBe(401);
    const json = (await res.json()) as { ok?: boolean; error?: string };
    expect(json.ok).toBe(false);
    expect(res.cookies.get(TEST_ADMIN_COOKIE_NAME)).toBeUndefined();
  });

  it('disables test@admin bypass completely when ENABLE_TEST_ADMIN_BYPASS=false', async () => {
    process.env.ENABLE_TEST_ADMIN_BYPASS = 'false';

    const reqOtp = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.2' },
      body: JSON.stringify({ email: 'test@admin' }),
    });
    const resOtp = await requestOtp(reqOtp);
    expect(resOtp.status).toBe(403);

    const reqVerify = new NextRequest('http://localhost/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'test@admin',
        token: TEST_ADMIN_PASSCODE,
      }),
    });
    const resVerify = await verifyOtp(reqVerify);
    expect(resVerify.status).toBe(403);

    const signed = await signTestAdminCookie();
    expect(await verifyTestAdminCookie(signed)).toBeNull();
  });

  it('keeps test@admin bypass OFF by default when ENABLE_TEST_ADMIN_BYPASS is not set', async () => {
    delete process.env.ENABLE_TEST_ADMIN_BYPASS;

    const reqOtp = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.3' },
      body: JSON.stringify({ email: 'test@admin' }),
    });
    expect((await requestOtp(reqOtp)).status).toBe(403);

    const reqVerify = new NextRequest('http://localhost/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'test@admin', token: TEST_ADMIN_PASSCODE }),
    });
    const resVerify = await verifyOtp(reqVerify);
    expect(resVerify.status).toBe(403);
    expect(resVerify.cookies.get(TEST_ADMIN_COOKIE_NAME)).toBeUndefined();

    // A previously issued, correctly signed cookie is no longer accepted.
    const signed = await signTestAdminCookie();
    expect(await verifyTestAdminCookie(signed)).toBeNull();
    mockCookies.set(TEST_ADMIN_COOKIE_NAME, signed);
    const meRes = await getAuthMe();
    expect(meRes.status).not.toBe(200);
  });

  it('only treats the exact value "true" as enabled', async () => {
    const signed = await signTestAdminCookie();
    for (const value of ['', '1', 'yes', 'on', 'TRUEish']) {
      process.env.ENABLE_TEST_ADMIN_BYPASS = value;
      expect(await verifyTestAdminCookie(signed)).toBeNull();
    }
    process.env.ENABLE_TEST_ADMIN_BYPASS = ' TRUE ';
    expect(await verifyTestAdminCookie(signed)).not.toBeNull();
  });

  it('rejects tampered bypass cookies cleanly', async () => {
    const signed = await signTestAdminCookie();
    const tampered = `${signed.slice(0, -4)}XXXX`;
    expect(await verifyTestAdminCookie(tampered)).toBeNull();
  });

  it('recognizes signed sw_test_admin cookie across /api/auth/me, /api/auth/session logout, and middleware', async () => {
    const signed = await signTestAdminCookie();
    mockCookies.set(TEST_ADMIN_COOKIE_NAME, signed);

    // /api/auth/me returns Tier 1 Santer Test Admin without Supabase
    const meRes = await getAuthMe();
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      ok?: boolean;
      user?: typeof TEST_ADMIN_USER_PROFILE;
    };
    expect(meJson.ok).toBe(true);
    expect(meJson.user?.email).toBe('test@admin');
    expect(meJson.user?.tier).toBe(1);

    // Middleware permits /dashboard/overview and redirects /login -> /dashboard/overview
    const dashReq = new NextRequest('http://localhost/dashboard/overview', {
      headers: { cookie: `${TEST_ADMIN_COOKIE_NAME}=${signed}` },
    });
    const dashRes = await middleware(dashReq);
    expect(dashRes.status).toBe(200);

    const loginReq = new NextRequest('http://localhost/login', {
      headers: { cookie: `${TEST_ADMIN_COOKIE_NAME}=${signed}` },
    });
    const loginRes = await middleware(loginReq);
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get('location')).toContain('/dashboard/overview');

    // /api/auth/session POST logout clears sw_test_admin cleanly
    const logoutReq = new NextRequest('http://localhost/api/auth/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
    const logoutRes = await postAuthSession(logoutReq);
    expect(logoutRes.status).toBe(200);
    const clearedCookie = logoutRes.cookies.get(TEST_ADMIN_COOKIE_NAME);
    expect(clearedCookie?.value).toBe('');
    expect(clearedCookie?.maxAge).toBe(0);
  });
});
