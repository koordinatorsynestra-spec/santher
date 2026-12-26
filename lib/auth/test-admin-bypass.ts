/**
 * Cryptographically signed HTTP-only bypass session helper for `test@admin` (passcode `55775577`).
 * Uses Web Crypto (`crypto.subtle` HMAC-SHA256) so verification works identically in
 * Edge Middleware (`middleware.ts`), Node API routes (`/api/auth/*`, `/api/*`), and unit tests.
 */

import { getMwVerifySecret } from '@/lib/auth/mw-verify-cookie';

export const TEST_ADMIN_EMAIL = 'test@admin';
export const TEST_ADMIN_PASSCODE = '55775577';
export const TEST_ADMIN_COOKIE_NAME = 'sw_test_admin';
export const TEST_ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const FALLBACK_DEV_HMAC_SECRET = 'santer-workspace-test-admin-dev-hmac-secret-v1';

export interface TestAdminUserProfile {
  id: string;
  auth_user_id: string;
  email: string;
  full_name: string;
  role_label: string;
  division: string;
  tier: 1;
  studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'];
  finance_studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'];
  assigned_account_ids: string[];
  household_access: ['santer'];
  avatar_url: null;
  is_active: true;
  session_revoked_at: null;
}

export const TEST_ADMIN_USER_PROFILE: TestAdminUserProfile = {
  id: '00000000-0000-4000-8000-000000000001',
  auth_user_id: '00000000-0000-4000-8000-000000000001',
  email: TEST_ADMIN_EMAIL,
  full_name: 'Santher Test Admin',
  role_label: 'Super Admin',
  division: 'Manajemen',
  tier: 1,
  studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
  finance_studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
  assigned_account_ids: [],
  household_access: ['santer'],
  avatar_url: null,
  is_active: true,
  session_revoked_at: null,
};

export interface TestAdminCookiePayload {
  sub: string;
  email: string;
  tier: 1;
  iat: number;
  exp: number;
}

export interface CookieStoreLike {
  get(name: string): { value?: string } | undefined;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * The `test@admin` bypass is OPT-IN: it is only active when the environment
 * explicitly sets `ENABLE_TEST_ADMIN_BYPASS=true`. Because the passcode lives in
 * the (public) source code, leaving it on by default would let anyone sign in as
 * a Tier 1 Super Admin on production.
 */
export function isTestAdminBypassEnabled(): boolean {
  return (process.env.ENABLE_TEST_ADMIN_BYPASS ?? '').trim().toLowerCase() === 'true';
}

export function isTestAdminEmail(rawEmail: unknown): boolean {
  return (
    typeof rawEmail === 'string' &&
    rawEmail.trim().toLowerCase() === TEST_ADMIN_EMAIL
  );
}

export function getTestAdminSigningSecret(): string {
  return getMwVerifySecret() || FALLBACK_DEV_HMAC_SECRET;
}

export function buildTestAdminCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    maxAge: maxAgeSeconds,
    path: '/',
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    const padLen = (4 - (input.length % 4)) % 4;
    const base64 =
      input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function signTestAdminCookie(
  nowSec: number = Math.floor(Date.now() / 1000),
  secret: string = getTestAdminSigningSecret()
): Promise<string> {
  const cleanSecret = secret.trim() || FALLBACK_DEV_HMAC_SECRET;
  const issuedAt = Math.floor(nowSec);
  const payload: TestAdminCookiePayload = {
    sub: TEST_ADMIN_USER_PROFILE.id,
    email: TEST_ADMIN_EMAIL,
    tier: 1,
    iat: issuedAt,
    exp: issuedAt + TEST_ADMIN_SESSION_TTL_SECONDS,
  };

  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(cleanSecret);
  const sigBuf = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(payloadB64)
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyTestAdminCookie(
  token: string | null | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
  secret: string = getTestAdminSigningSecret()
): Promise<TestAdminCookiePayload | null> {
  if (!isTestAdminBypassEnabled()) return null;
  if (!token) return null;

  const cleanSecret = secret.trim() || FALLBACK_DEV_HMAC_SECRET;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const actualSig = base64UrlToBytes(sigB64);
  if (!actualSig) return null;

  try {
    const key = await importHmacKey(cleanSecret);
    const expectedSigBuf = await globalThis.crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(payloadB64)
    );
    const expectedSig = new Uint8Array(expectedSigBuf);
    if (!constantTimeEqual(actualSig, expectedSig)) {
      return null;
    }

    const payloadBytes = base64UrlToBytes(payloadB64);
    if (!payloadBytes) return null;

    const parsed = JSON.parse(
      decoder.decode(payloadBytes)
    ) as Partial<TestAdminCookiePayload>;

    if (
      !parsed ||
      parsed.sub !== TEST_ADMIN_USER_PROFILE.id ||
      parsed.email !== TEST_ADMIN_EMAIL ||
      parsed.tier !== 1 ||
      typeof parsed.iat !== 'number' ||
      !Number.isFinite(parsed.iat) ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      nowSec >= parsed.exp
    ) {
      return null;
    }

    return {
      sub: parsed.sub,
      email: parsed.email,
      tier: 1,
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export async function getTestAdminSessionFromCookies(
  cookieStore: CookieStoreLike | null | undefined,
  nowSec?: number
): Promise<TestAdminCookiePayload | null> {
  if (!cookieStore) return null;
  const raw = cookieStore.get(TEST_ADMIN_COOKIE_NAME)?.value;
  return verifyTestAdminCookie(raw, nowSec);
}
