/**
 * Tamper-evident short-TTL verification cookie (`sw_mw_verified`) signed with
 * HMAC-SHA256 via Web Crypto (`crypto.subtle`) for Edge Middleware & Node runtimes.
 *
 * Eliminates duplicate Supabase Auth + Postgres `public.users` round-trips on
 * rapid same-session dashboard tab switches while preserving strict 90s re-verification,
 * weekly Monday 07:00 WIB reset enforcement, revocation checks, and RBAC route checks.
 */

export const MW_VERIFIED_COOKIE_NAME = 'sw_mw_verified';
export const MW_VERIFIED_TTL_SECONDS = 90;

export interface MwVerifiedPayload {
  sub: string;
  tier: number;
  active: boolean;
  revokedAt: string | null;
  lastSignInAt: string | null;
  studioIds: string[];
  financeStudioIds: string[];
  householdAccess: string[];
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
    const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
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

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((item) => typeof item === 'string');
}

export function getMwVerifySecret(): string {
  return (
    process.env.MW_VERIFY_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
}

export async function signMwCookie(
  input: Omit<MwVerifiedPayload, 'exp'> & { exp?: number },
  secret: string = getMwVerifySecret(),
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<string | null> {
  const cleanSecret = (secret ?? '').trim();
  if (!cleanSecret || !input.sub) return null;

  const payload: MwVerifiedPayload = {
    sub: input.sub,
    tier: Number(input.tier),
    active: Boolean(input.active),
    revokedAt: input.revokedAt ?? null,
    lastSignInAt: input.lastSignInAt ?? null,
    studioIds: [...(input.studioIds ?? [])],
    financeStudioIds: [...(input.financeStudioIds ?? [])],
    householdAccess: [...(input.householdAccess ?? [])],
    exp:
      typeof input.exp === 'number' && Number.isFinite(input.exp)
        ? Math.floor(input.exp)
        : Math.floor(nowSec) + MW_VERIFIED_TTL_SECONDS,
  };

  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(cleanSecret);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(payloadB64)
  );
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyMwCookie(
  token: string | undefined | null,
  secret: string = getMwVerifySecret(),
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<MwVerifiedPayload | null> {
  const cleanSecret = (secret ?? '').trim();
  if (!token || !cleanSecret) return null;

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
    ) as Partial<MwVerifiedPayload>;

    if (
      !parsed ||
      typeof parsed.sub !== 'string' ||
      !parsed.sub.trim() ||
      typeof parsed.tier !== 'number' ||
      !Number.isInteger(parsed.tier) ||
      parsed.tier < 1 ||
      parsed.tier > 4 ||
      parsed.active !== true ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      nowSec >= parsed.exp ||
      (parsed.revokedAt !== null && typeof parsed.revokedAt !== 'string') ||
      (parsed.lastSignInAt !== null && typeof parsed.lastSignInAt !== 'string') ||
      !isStringArray(parsed.studioIds) ||
      !isStringArray(parsed.financeStudioIds) ||
      !isStringArray(parsed.householdAccess)
    ) {
      return null;
    }

    return {
      sub: parsed.sub,
      tier: parsed.tier,
      active: true,
      revokedAt: parsed.revokedAt,
      lastSignInAt: parsed.lastSignInAt,
      studioIds: parsed.studioIds,
      financeStudioIds: parsed.financeStudioIds,
      householdAccess: parsed.householdAccess,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
