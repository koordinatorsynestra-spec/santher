/**
 * Early Manifestasi (filled before the new month's period row exists, from day 23 —
 * same window as early Renstra). Stored in `public.app_settings` under
 * `manifest_early:YYYY-MM` and promoted into `public.manifests` when the period is created.
 * Pure helpers (no Supabase imports).
 */

export const MANIFEST_EARLY_KEY_PREFIX = 'manifest_early:' as const;

export interface EarlyManifestEntry {
  content: string;
  submitted_by: string | null;
  submitted_by_name?: string | null;
  submitted_at: string;
}

export type EarlyManifestStore = Record<string, EarlyManifestEntry>;

export function buildEarlyManifestKey(periodKey: string): string {
  return `${MANIFEST_EARLY_KEY_PREFIX}${periodKey.trim()}`;
}

/** Normalizes the stored JSON into `{ [studioSlug]: entry }`, dropping invalid entries. */
export function parseEarlyManifestStore(raw: unknown): EarlyManifestStore {
  const entries =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? ((raw as { entries?: unknown }).entries ?? raw)
      : null;
  const out: EarlyManifestStore = {};
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return out;
  for (const [slug, value] of Object.entries(entries as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const content = typeof v.content === 'string' ? v.content : '';
    const submittedAt = typeof v.submitted_at === 'string' ? v.submitted_at : '';
    if (!slug.trim() || !content.trim() || !submittedAt) continue;
    out[slug.trim().toLowerCase()] = {
      content,
      submitted_by: typeof v.submitted_by === 'string' ? v.submitted_by : null,
      submitted_by_name: typeof v.submitted_by_name === 'string' ? v.submitted_by_name : null,
      submitted_at: submittedAt,
    };
  }
  return out;
}

/** Rows shaped like `public.manifests` for gate checks / promotion. */
export function earlyManifestStoreToRows(store: EarlyManifestStore, periodKey: string) {
  return Object.entries(store).map(([slug, e]) => ({
    period_key: periodKey,
    studio_id: slug,
    content: e.content,
    submitted_by: e.submitted_by,
    submitted_at: e.submitted_at,
  }));
}
