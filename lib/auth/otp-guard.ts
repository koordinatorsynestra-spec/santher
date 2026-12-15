export const MAX_OTP_EMAIL_LENGTH = 120;
export const OTP_COOLDOWN_SECONDS = 60;
export const IP_BURST_MAX_REQUESTS = 10;
export const IP_BURST_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export const OTP_COOLDOWN_MESSAGE =
  'Tunggu beberapa detik sebelum meminta kode OTP baru.';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ipBurstTimestamps = new Map<string, number[]>();
const emailCooldownFallback = new Map<string, number>();

export function isHoneypotTriggered(body: {
  website_url?: unknown;
}): boolean {
  return (
    typeof body.website_url === 'string' && body.website_url.trim().length > 0
  );
}

export function validateOtpEmail(rawEmail: unknown): {
  valid: boolean;
  email: string;
  error?: string;
} {
  if (typeof rawEmail !== 'string') {
    return {
      valid: false,
      email: '',
      error: 'Masukkan alamat email yang valid.',
    };
  }
  const trimmed = rawEmail.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_OTP_EMAIL_LENGTH) {
    return {
      valid: false,
      email: '',
      error:
        trimmed.length > MAX_OTP_EMAIL_LENGTH
          ? `Alamat email terlalu panjang (maksimal ${MAX_OTP_EMAIL_LENGTH} karakter).`
          : 'Masukkan alamat email yang valid.',
    };
  }
  const normalized = trimmed.toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) {
    return {
      valid: false,
      email: '',
      error: 'Masukkan alamat email yang valid.',
    };
  }
  return { valid: true, email: normalized };
}

/**
 * In-memory per-IP burst limiter: max 10 requests per 5 minutes.
 */
export function checkAndRecordIpBurst(
  rawIp: string,
  nowMs: number = Date.now()
): { allowed: boolean; retryAfter: number; count: number } {
  const ip = (rawIp || 'unknown').trim().toLowerCase() || 'unknown';
  const cutoff = nowMs - IP_BURST_WINDOW_MS;
  const existing = (ipBurstTimestamps.get(ip) ?? []).filter((t) => t > cutoff);

  if (existing.length >= IP_BURST_MAX_REQUESTS) {
    const oldest = existing[0] ?? nowMs;
    const retryAfter = Math.max(
      1,
      Math.ceil((oldest + IP_BURST_WINDOW_MS - nowMs) / 1000)
    );
    ipBurstTimestamps.set(ip, existing);
    return { allowed: false, retryAfter, count: existing.length };
  }

  existing.push(nowMs);
  ipBurstTimestamps.set(ip, existing);
  return { allowed: true, retryAfter: 0, count: existing.length };
}

/**
 * Evaluates 60-second per-email OTP cooldown against user_metadata.last_otp_requested_at
 * (and optional in-memory fallback timestamp for newly invited accounts).
 */
export function evaluateEmailOtpCooldown(params: {
  email: string;
  lastRequestedAtIso?: unknown;
  nowMs?: number;
}): { allowed: boolean; retryAfter: number } {
  const nowMs = params.nowMs ?? Date.now();
  const normalized = params.email.trim().toLowerCase();
  const metadataMs =
    typeof params.lastRequestedAtIso === 'string' && params.lastRequestedAtIso
      ? Date.parse(params.lastRequestedAtIso)
      : NaN;
  const fallbackMs = emailCooldownFallback.get(normalized) ?? NaN;

  const latestMs = Math.max(
    Number.isFinite(metadataMs) ? metadataMs : -Infinity,
    Number.isFinite(fallbackMs) ? fallbackMs : -Infinity
  );

  if (Number.isFinite(latestMs)) {
    const elapsedSec = (nowMs - latestMs) / 1000;
    if (elapsedSec < OTP_COOLDOWN_SECONDS) {
      const retryAfter = Math.max(
        1,
        Math.ceil(OTP_COOLDOWN_SECONDS - elapsedSec)
      );
      return { allowed: false, retryAfter };
    }
  }

  return { allowed: true, retryAfter: 0 };
}

export function stampEmailOtpFallback(
  email: string,
  nowMs: number = Date.now()
): void {
  const normalized = email.trim().toLowerCase();
  if (normalized) {
    emailCooldownFallback.set(normalized, nowMs);
  }
}

export function resetOtpGuardMemoryState(): void {
  ipBurstTimestamps.clear();
  emailCooldownFallback.clear();
}
