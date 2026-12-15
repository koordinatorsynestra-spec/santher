/**
 * Global Maintenance Mode (Pause / Freeze Website for Non-Super Admin).
 * Pure TypeScript · Zero React / Supabase runtime imports · Shared by API, Store, Layout & Tests.
 * Persisted in `public.app_settings` under `key = 'maintenance_mode'` (0 SQL migrations).
 */

export const MAINTENANCE_SETTINGS_KEY = 'maintenance_mode' as const;
export const DEFAULT_MAINTENANCE_BLUR_PX = 3;
export const MIN_MAINTENANCE_BLUR_PX = 0;
export const MAX_MAINTENANCE_BLUR_PX = 12;

export interface MaintenanceModeConfig {
  enabled: boolean;
  title: string;
  message: string;
  estimatedEnd: string;
  backgroundGifUrl?: string;
  backgroundBlurPx?: number;
  updatedBy: string;
  updatedAt: string;
}

export const DEFAULT_MAINTENANCE_MODE: MaintenanceModeConfig = {
  enabled: false,
  title: 'Website Sedang Pemeliharaan',
  message:
    'Tim teknis sedang melakukan perbaikan sistem agar operasional lebih stabil. Silakan kembali beberapa saat lagi.',
  estimatedEnd: '',
  backgroundGifUrl: '',
  backgroundBlurPx: DEFAULT_MAINTENANCE_BLUR_PX,
  updatedBy: '',
  updatedAt: '',
};

/**
 * Validates and sanitizes an optional maintenance screen background GIF/image URL.
 * Allows http(s):// URLs, root-relative /... public paths (excluding //), and data:image/...;base64,... URLs
 * using O(1) prefix validation so large animated GIF data URLs never hit regex limits or fail silently.
 */
export function sanitizeMaintenanceBackgroundGifUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\/\S+$/i.test(trimmed)) return trimmed;
  if (/^\/(?!\/)[^\s]*$/.test(trimmed)) return trimmed;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx > 0) {
    const header = trimmed.slice(0, commaIdx + 1);
    const payload = trimmed.slice(commaIdx + 1).trim();
    if (
      /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=._-]+)*;base64,$/i.test(header) &&
      payload.length > 0
    ) {
      return trimmed;
    }
  }
  return '';
}

/**
 * Normalizes and clamps subtle blur radius (px) for the maintenance GIF backdrop.
 * Defaults to 3px so motion & detail stay recognizable while card text remains readable.
 */
export function normalizeMaintenanceBlurPx(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') {
    return DEFAULT_MAINTENANCE_BLUR_PX;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return DEFAULT_MAINTENANCE_BLUR_PX;
  }
  return Math.min(
    MAX_MAINTENANCE_BLUR_PX,
    Math.max(MIN_MAINTENANCE_BLUR_PX, Math.round(num))
  );
}

/**
 * Normalizes any JSONB / partial payload into a strict `MaintenanceModeConfig`.
 * Preserves safe defaults for missing title/message while strictly coercing `enabled` to boolean.
 */
export function normalizeMaintenanceMode(raw: unknown): MaintenanceModeConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MAINTENANCE_MODE };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
  const rawMessage = typeof obj.message === 'string' ? obj.message.trim() : '';
  const rawEstimatedEnd =
    typeof obj.estimatedEnd === 'string' ? obj.estimatedEnd.trim() : '';
  const backgroundGifUrl = sanitizeMaintenanceBackgroundGifUrl(
    obj.backgroundGifUrl
  );
  const backgroundBlurPx = normalizeMaintenanceBlurPx(obj.backgroundBlurPx);
  const rawUpdatedBy =
    typeof obj.updatedBy === 'string' ? obj.updatedBy.trim() : '';
  const rawUpdatedAt =
    typeof obj.updatedAt === 'string' ? obj.updatedAt.trim() : '';

  return {
    enabled,
    title: rawTitle || DEFAULT_MAINTENANCE_MODE.title,
    message: rawMessage || DEFAULT_MAINTENANCE_MODE.message,
    estimatedEnd: rawEstimatedEnd,
    backgroundGifUrl,
    backgroundBlurPx,
    updatedBy: rawUpdatedBy,
    updatedAt: rawUpdatedAt,
  };
}

/**
 * Pure access policy for Maintenance Mode:
 * - When `enabled === false`: ALL roles (Tier 1–4) retain full normal access.
 * - When `enabled === true`:
 *   - Tier 1 Super Admin (`tier === 1`) is NEVER blocked.
 *   - Tier 2, Tier 3, and Tier 4 (including Finance PICs & unauthenticated/unknown tiers)
 *     are strictly blocked until Maintenance Mode is turned OFF.
 */
export function isUserBlockedByMaintenance(
  config: Pick<MaintenanceModeConfig, 'enabled'> | null | undefined,
  viewerTier: number | null | undefined
): boolean {
  if (!config || config.enabled !== true) {
    return false;
  }
  return Number(viewerTier) !== 1;
}
