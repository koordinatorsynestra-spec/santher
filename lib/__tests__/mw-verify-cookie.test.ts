import { describe, expect, it } from 'vitest';
import {
  MW_VERIFIED_TTL_SECONDS,
  signMwCookie,
  verifyMwCookie,
} from '../auth/mw-verify-cookie';

const TEST_SECRET = 'test-santer-hmac-secret-key-2026';

function sampleClaims() {
  return {
    sub: 'user-uuid-1234',
    tier: 2,
    active: true,
    revokedAt: null,
    lastSignInAt: '2026-11-30T01:00:00.000Z',
    studioIds: ['synestra', 'imajiro'],
    financeStudioIds: ['synestra'],
    householdAccess: ['santer'],
  };
}

describe('mw-verify-cookie: HMAC-SHA256 Sign & Verify', () => {
  it('signs and verifies a valid 90-second verification cookie round-trip', async () => {
    const nowSec = 1_764_500_000;
    const token = await signMwCookie(sampleClaims(), TEST_SECRET, nowSec);
    expect(token).toBeTruthy();
    expect(token!.split('.')).toHaveLength(2);

    // Valid right away and at +89s
    const verifiedNow = await verifyMwCookie(token, TEST_SECRET, nowSec);
    expect(verifiedNow).toEqual({
      ...sampleClaims(),
      exp: nowSec + MW_VERIFIED_TTL_SECONDS,
    });

    const verifiedAt89s = await verifyMwCookie(token, TEST_SECRET, nowSec + 89);
    expect(verifiedAt89s?.sub).toBe('user-uuid-1234');
    expect(verifiedAt89s?.tier).toBe(2);
    expect(verifiedAt89s?.householdAccess).toEqual(['santer']);
  });

  it('rejects expired tokens at >= 90s TTL', async () => {
    const nowSec = 1_764_500_000;
    const token = await signMwCookie(sampleClaims(), TEST_SECRET, nowSec);
    expect(token).toBeTruthy();

    expect(await verifyMwCookie(token, TEST_SECRET, nowSec + 90)).toBeNull();
    expect(await verifyMwCookie(token, TEST_SECRET, nowSec + 120)).toBeNull();
  });

  it('rejects tampered payload or tampered signature', async () => {
    const nowSec = 1_764_500_000;
    const token = await signMwCookie(sampleClaims(), TEST_SECRET, nowSec);
    expect(token).toBeTruthy();

    const [payloadB64, sigB64] = token!.split('.');

    // Tamper payload: decode, elevate tier to 1, re-encode with original signature
    const padded =
      payloadB64.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (payloadB64.length % 4)) % 4);
    const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    decoded.tier = 1;
    const tamperedPayloadB64 = Buffer.from(JSON.stringify(decoded), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    expect(
      await verifyMwCookie(
        `${tamperedPayloadB64}.${sigB64}`,
        TEST_SECRET,
        nowSec
      )
    ).toBeNull();

    // Tamper signature character
    const flippedChar = sigB64[0] === 'A' ? 'B' : 'A';
    const tamperedSig = `${flippedChar}${sigB64.slice(1)}`;
    expect(
      await verifyMwCookie(`${payloadB64}.${tamperedSig}`, TEST_SECRET, nowSec)
    ).toBeNull();

    // Malformed / truncated / empty tokens
    expect(await verifyMwCookie(undefined, TEST_SECRET, nowSec)).toBeNull();
    expect(await verifyMwCookie('', TEST_SECRET, nowSec)).toBeNull();
    expect(await verifyMwCookie(payloadB64, TEST_SECRET, nowSec)).toBeNull();
    expect(
      await verifyMwCookie('not.a.valid.token', TEST_SECRET, nowSec)
    ).toBeNull();
  });

  it('rejects wrong secret, missing secret, and inactive user payloads', async () => {
    const nowSec = 1_764_500_000;
    const token = await signMwCookie(sampleClaims(), TEST_SECRET, nowSec);
    expect(token).toBeTruthy();

    expect(await verifyMwCookie(token, 'wrong-secret', nowSec)).toBeNull();
    expect(await verifyMwCookie(token, '', nowSec)).toBeNull();
    expect(await signMwCookie(sampleClaims(), '', nowSec)).toBeNull();

    const inactiveToken = await signMwCookie(
      { ...sampleClaims(), active: false },
      TEST_SECRET,
      nowSec
    );
    expect(
      await verifyMwCookie(inactiveToken, TEST_SECRET, nowSec)
    ).toBeNull();
  });
});
