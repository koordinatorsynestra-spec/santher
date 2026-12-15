// ============================================================================
// SANTER WORKSPACE — EQUITY MULTI-PROOF NORMALIZATION & STORAGE PATH HELPERS
// Pure TypeScript · Zero React / Supabase runtime imports · Shared by UI, Store & Tests
// ============================================================================

export interface NormalizedEquityProofShot {
  /** Loadable display URL (signed HTTPS URL, blob: optimistic URL, /local, or raw Storage path awaiting sign). */
  url: string;
  /** Canonical Supabase Storage object path inside bucket `proofs` (e.g. `synestra/2026-11/1795...-abc.webp`). */
  path?: string;
  /** Optional user-editable caption (e.g. "VGen Payment", "PayPal Saldo"). */
  caption?: string;
  /** True only while a local optimistic blob: preview is actively uploading. */
  isUploading?: boolean;
}

const STORAGE_PROOF_PATH_PATTERN =
  /^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*\/[^\s?#/\\]+\.(webp|png|jpe?g|gif|bmp|pdf)$/i;

/**
 * Strictly detects raw, backslash, null-byte, or URL-encoded path traversal
 * attempts (`..`, `\`, `\0`, `%2e`, `%2f`, `%5c`, `%00`, `%25`).
 */
export function hasStoragePathTraversal(raw?: string | null): boolean {
  if (!raw) return false;
  const clean = raw.trim();
  if (!clean) return false;
  if (
    clean.includes('..') ||
    clean.includes('\\') ||
    clean.includes('\0') ||
    /%(?:2e|2f|5c|00|25)/i.test(clean)
  ) {
    return true;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return true;
  }
  if (
    decoded.includes('..') ||
    decoded.includes('\\') ||
    decoded.includes('\0')
  ) {
    return true;
  }
  const segments = decoded.split('/');
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if `raw` is a canonical Supabase Storage object path inside the `proofs` bucket
 * (e.g. `synestra/2026-11/1795841909506-0cabcf43.webp` or `graviora/2026-11/1795...-bca.webp`).
 */
export function isStorageProofObjectPath(
  raw?: string | null
): boolean {
  if (!raw) return false;
  const clean = raw.trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('/') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.endsWith('.svg')
  ) {
    return false;
  }
  if (hasStoragePathTraversal(clean)) {
    return false;
  }
  return STORAGE_PROOF_PATH_PATTERN.test(clean);
}

/**
 * Returns true if `raw` is a renderable/valid real proof image reference:
 * - Signed or public HTTP(S) URL
 * - Local `/` asset URL
 * - Raster `data:image/*` (excluding `data:image/svg*`)
 * - Local optimistic `blob:` preview URL
 * - Canonical Supabase Storage object path (`<studio>/<period>/<file>.<ext>`)
 */
export function isValidEquityProofRef(raw?: string | null): raw is string {
  if (!raw) return false;
  const clean = raw.trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (lower.startsWith('data:image/svg') || lower.endsWith('.svg')) {
    return false;
  }
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('/') ||
    lower.startsWith('blob:') ||
    lower.startsWith('data:image/') ||
    isStorageProofObjectPath(clean)
  );
}

/**
 * Extracts a canonical Storage object path from either an explicit `path` field,
 * a raw relative path in `url`, or a Supabase Storage signed/public URL pointing to `/object/sign/proofs/<path>`.
 */
export function extractProofStoragePath(
  urlOrPath?: string | null,
  explicitPath?: string | null
): string | undefined {
  const cleanExplicit = (explicitPath ?? '').trim();
  if (isStorageProofObjectPath(cleanExplicit)) {
    return cleanExplicit;
  }
  const cleanUrl = (urlOrPath ?? '').trim();
  if (isStorageProofObjectPath(cleanUrl)) {
    return cleanUrl;
  }
  if (cleanUrl) {
    const match = cleanUrl.match(
      /\/storage\/v1\/object\/(?:sign|public|authenticated)\/proofs\/([^?#]+)/i
    );
    if (match?.[1]) {
      try {
        const decoded = decodeURIComponent(match[1]);
        if (isStorageProofObjectPath(decoded)) {
          return decoded;
        }
      } catch {
        if (isStorageProofObjectPath(match[1])) {
          return match[1];
        }
      }
    }
  }
  return undefined;
}

/**
 * Maps any Studio display name or UI slug into the canonical folder prefix stored in
 * `public.users.studio_ids` / `finance_studio_ids` so Storage RLS
 * `(storage.foldername(name))[1] = ANY(public.get_my_studios())` always matches.
 */
export function toCanonicalProofStorageStudioId(
  studioIdOrSlug: string | null | undefined
): string {
  const clean = (studioIdOrSlug ?? '').trim().toLowerCase();
  if (!clean) return 'global';
  const stripped = clean
    .replace(/\s+studio$/i, '')
    .replace(/\s+project$/i, '')
    .replace(/^project\s+/i, '')
    .trim();
  return stripped.replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || 'global';
}

export type RawEquityProofInput =
  | string
  | {
      url?: string | null;
      path?: string | null;
      caption?: string | null;
      isUploading?: boolean;
    }
  | null
  | undefined;

/**
 * Normalizes `proof_urls` (jsonb array) + `proof_url` (legacy text fallback) into a deduplicated,
 * valid `NormalizedEquityProofShot[]` list — keeping both signed URLs and raw Storage paths so
 * uploaded proofs NEVER disappear as "0 Bukti SS Asli" when a signed URL expires or signing times out.
 */
export function normalizeEquityProofShots(
  proofUrls?: readonly RawEquityProofInput[] | null,
  legacyProofUrl?: string | null
): NormalizedEquityProofShot[] {
  const out: NormalizedEquityProofShot[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (
    rawUrl?: string | null,
    rawPath?: string | null,
    caption?: string | null,
    isUploading?: boolean
  ) => {
    const cleanUrl = (rawUrl ?? '').trim();
    const cleanPath = (rawPath ?? '').trim();
    const effectiveUrl = isValidEquityProofRef(cleanUrl)
      ? cleanUrl
      : isValidEquityProofRef(cleanPath)
        ? cleanPath
        : '';
    if (!effectiveUrl) return;

    const extractedPath = extractProofStoragePath(effectiveUrl, cleanPath);
    const dedupeKey = (extractedPath ?? effectiveUrl).toLowerCase();
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    out.push({
      url: effectiveUrl,
      ...(extractedPath ? { path: extractedPath } : {}),
      ...(caption && caption.trim() ? { caption: caption.trim() } : {}),
      ...(isUploading ? { isUploading: true } : {}),
    });
  };

  if (Array.isArray(proofUrls)) {
    for (const entry of proofUrls) {
      if (!entry) continue;
      if (typeof entry === 'string') {
        pushCandidate(entry, undefined, undefined, false);
      } else {
        pushCandidate(entry.url, entry.path, entry.caption, entry.isUploading);
      }
    }
  }

  if (out.length === 0 && legacyProofUrl) {
    pushCandidate(legacyProofUrl, undefined, undefined, false);
  }

  return out;
}
