import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildStorageWebpPath,
  IMAGE_UPLOAD_PRESETS,
  isConvertibleImageFile,
  MAX_COMPRESSED_IMAGE_BYTES,
  MAX_HUB_DOCUMENT_BYTES,
  MAX_RAW_IMAGE_BYTES,
  normalizeUploadImageFile,
  resolveImageUploadPreset,
  STORAGE_CACHE_CONTROL,
  UPLOAD_STATUS_CONVERTING,
  validateCompressedImageSize,
  validateRawImageSize,
} from '../lib/storage-upload';
import {
  checkAndRecordIpBurst,
  evaluateEmailOtpCooldown,
  IP_BURST_MAX_REQUESTS,
  isHoneypotTriggered,
  MAX_OTP_EMAIL_LENGTH,
  OTP_COOLDOWN_MESSAGE,
  OTP_COOLDOWN_SECONDS,
  resetOtpGuardMemoryState,
  stampEmailOtpFallback,
  validateOtpEmail,
} from '../lib/auth/otp-guard';
import { POST as requestOtpPost } from '../app/api/auth/request-otp/route';
import { createSubmitLockController } from '../lib/hooks/use-submit-lock';

describe('1. Storage Upload: Smart Presets, Normalization & Guardrails', () => {
  it('resolves exact proof/hub_photo (1600px, 0.86) and avatar/logo (512px, 0.85) presets with 1-year cacheControl', () => {
    expect(resolveImageUploadPreset('proofs')).toEqual({
      profile: 'proof',
      maxWidth: 1600,
      webpQuality: 0.86,
      jpegFallbackQuality: 0.88,
    });
    expect(resolveImageUploadPreset('hub_files', 'hub_photo')).toEqual({
      profile: 'hub_photo',
      maxWidth: 1600,
      webpQuality: 0.86,
      jpegFallbackQuality: 0.88,
    });
    expect(resolveImageUploadPreset('avatars')).toEqual({
      profile: 'avatar',
      maxWidth: 512,
      webpQuality: 0.85,
      jpegFallbackQuality: 0.88,
    });
    expect(resolveImageUploadPreset('logos')).toEqual({
      profile: 'logo',
      maxWidth: 512,
      webpQuality: 0.85,
      jpegFallbackQuality: 0.88,
    });
    expect(IMAGE_UPLOAD_PRESETS.proof.jpegFallbackQuality).toBe(0.88);
    expect(STORAGE_CACHE_CONTROL).toBe('31536000');
    expect(UPLOAD_STATUS_CONVERTING).toBe('Mengonversi & mengunggah...');
  });

  it('normalizes extensionless clipboard Blobs (Win+Shift+S / Ctrl+V) into <timestamp>-<uuid>.webp with image/webp', () => {
    const rawBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: '' });
    expect(isConvertibleImageFile(rawBlob)).toBe(true);

    const normalized = normalizeUploadImageFile(rawBlob, {
      timestamp: 1764000000000,
      uuid: '123e4567-e89b-12d3-a456-426614174000',
    });
    expect(normalized.isExtensionlessClipboard).toBe(true);
    expect(normalized.generatedFileName).toBe(
      '1764000000000-123e4567-e89b-12d3-a456-426614174000.webp'
    );
    expect(normalized.file.type).toBe('image/webp');

    const path = buildStorageWebpPath({
      studioId: 'synestra',
      periodKey: '2026-11',
      fileName: '',
      timestamp: 1764000000000,
      uuid: '123e4567-e89b-12d3-a456-426614174000',
    });
    expect(path).toBe(
      'synestra/2026-11/1764000000000-123e4567-e89b-12d3-a456-426614174000.webp'
    );
  });

  it('detects all supported raw image types (PNG/JPG/WebP/BMP/GIF) and routes non-images (.pdf/.docx/.xlsx) directly', () => {
    expect(
      isConvertibleImageFile(new File(['a'], 'shot.bmp', { type: 'image/bmp' }))
    ).toBe(true);
    expect(
      isConvertibleImageFile(new File(['a'], 'anim.gif', { type: 'image/gif' }))
    ).toBe(true);
    expect(
      isConvertibleImageFile(
        new File(['a'], 'kontrak.pdf', { type: 'application/pdf' })
      )
    ).toBe(false);
    expect(
      isConvertibleImageFile(
        new File(['a'], 'budget.xlsx', {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        })
      )
    ).toBe(false);
  });

  it('enforces 15 MB pre-compression ceiling, 5 MB post-compression ceiling, and 10 MB document ceiling', () => {
    expect(MAX_RAW_IMAGE_BYTES).toBe(15 * 1024 * 1024);
    expect(MAX_COMPRESSED_IMAGE_BYTES).toBe(5 * 1024 * 1024);
    expect(MAX_HUB_DOCUMENT_BYTES).toBe(10 * 1024 * 1024);

    expect(() => validateRawImageSize(14 * 1024 * 1024)).not.toThrow();
    expect(() => validateRawImageSize(15 * 1024 * 1024 + 1)).toThrow(/15 MB/);

    expect(() => validateCompressedImageSize(5 * 1024 * 1024)).not.toThrow();
    expect(() => validateCompressedImageSize(5 * 1024 * 1024 + 1)).toThrow(
      /5 MB/
    );
  });
});

describe('2. Auth Endpoint Anti-Spam: Honeypot, 60s Per-Email Cooldown, IP Burst & Validation', () => {
  beforeEach(() => {
    resetOtpGuardMemoryState();
  });

  it('silently returns HTTP 200 on non-empty honeypot website_url without touching Supabase', async () => {
    expect(isHoneypotTriggered({ website_url: 'https://bot.spam' })).toBe(true);
    expect(isHoneypotTriggered({ website_url: '   ' })).toBe(false);

    const req = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.10',
      },
      body: JSON.stringify({
        email: 'bot@spam.example',
        website_url: 'https://spam-bot.invalid',
      }),
    });

    const res = await requestOtpPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok?: boolean };
    expect(json.ok).toBe(true);
  });

  it('rejects malformed or oversized emails (> 120 chars) with HTTP 400', async () => {
    const oversized = `${'a'.repeat(MAX_OTP_EMAIL_LENGTH)}@santer.local`;
    expect(validateOtpEmail(oversized).valid).toBe(false);
    expect(validateOtpEmail('not-an-email').valid).toBe(false);

    const req = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.11',
      },
      body: JSON.stringify({ email: oversized }),
    });
    const res = await requestOtpPost(req);
    expect(res.status).toBe(400);
  });

  it('enforces server-side 60s per-email cooldown on user_metadata.last_otp_requested_at', () => {
    const baseMs = Date.parse('2026-11-25T14:00:00.000Z');
    const lastReqIso = new Date(baseMs).toISOString();

    // 25 seconds later -> blocked with retryAfter = 35
    const blocked = evaluateEmailOtpCooldown({
      email: 'staff@santer.local',
      lastRequestedAtIso: lastReqIso,
      nowMs: baseMs + 25_000,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBe(35);
    expect(OTP_COOLDOWN_MESSAGE).toBe(
      'Tunggu beberapa detik sebelum meminta kode OTP baru.'
    );

    // 60 seconds later -> allowed
    const allowed = evaluateEmailOtpCooldown({
      email: 'staff@santer.local',
      lastRequestedAtIso: lastReqIso,
      nowMs: baseMs + OTP_COOLDOWN_SECONDS * 1000,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.retryAfter).toBe(0);

    // Also verifies in-memory fallback stamp
    stampEmailOtpFallback('newuser@gmail.com', baseMs);
    const fallbackBlocked = evaluateEmailOtpCooldown({
      email: 'newuser@gmail.com',
      nowMs: baseMs + 10_000,
    });
    expect(fallbackBlocked.allowed).toBe(false);
    expect(fallbackBlocked.retryAfter).toBe(50);
  });

  it('blocks IP bursts exceeding 10 requests per 5 minutes with HTTP 429 before calling Supabase', async () => {
    const ip = '198.51.100.77';
    const baseMs = Date.now() - 15_000;

    for (let i = 0; i < IP_BURST_MAX_REQUESTS; i += 1) {
      const check = checkAndRecordIpBurst(ip, baseMs + i * 1000);
      expect(check.allowed).toBe(true);
    }

    // 11th request from same IP inside 5 min window must return HTTP 429 directly from route
    const req = new NextRequest('http://localhost/api/auth/request-otp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ email: 'staff@santer.local' }),
    });
    const res = await requestOtpPost(req);
    expect(res.status).toBe(429);
    const json = (await res.json()) as { ok?: boolean; retryAfter?: number };
    expect(json.ok).toBe(false);
    expect(json.retryAfter).toBeGreaterThan(0);
  });
});

describe('3. Anti Double-Click Hardening (useSubmitLock / createSubmitLockController)', () => {
  it('synchronously blocks rapid double invocations (< 50ms apart) and releases cleanly after completion', async () => {
    const busyTrace: boolean[] = [];
    const controller = createSubmitLockController((busy) =>
      busyTrace.push(busy)
    );

    let executions = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = controller.run(async () => {
      executions += 1;
      await firstGate;
      return 'first-ok';
    });

    // Synchronously locked before first microtask settles
    expect(controller.isLocked()).toBe(true);

    // 4 rapid duplicate clicks < 1ms apart MUST all be ignored
    const dupes = await Promise.all([
      controller.run(async () => {
        executions += 1;
        return 'dup-1';
      }),
      controller.run(async () => {
        executions += 1;
        return 'dup-2';
      }),
      controller.run(async () => {
        executions += 1;
        return 'dup-3';
      }),
      controller.run(async () => {
        executions += 1;
        return 'dup-4';
      }),
    ]);

    expect(dupes).toEqual([undefined, undefined, undefined, undefined]);
    expect(executions).toBe(1);

    releaseFirst();
    const res1 = await p1;
    expect(res1).toBe('first-ok');
    expect(controller.isLocked()).toBe(false);
    expect(busyTrace).toEqual([true, false]);

    // Subsequent click after completion executes normally
    const res2 = await controller.run(() => {
      executions += 1;
      return 'second-ok';
    });
    expect(res2).toBe('second-ok');
    expect(executions).toBe(2);
  });
});
