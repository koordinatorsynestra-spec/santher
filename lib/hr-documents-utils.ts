// ============================================================================
// SANTHER — HR VAULT DOCUMENT NORMALIZATION & VALIDATION HELPERS
// Pure TypeScript · Zero React / Supabase runtime imports
// ============================================================================

import {
  hasStoragePathTraversal,
  isStorageProofObjectPath,
} from '@/lib/equity-proof-utils';

export const HR_VAULT_BUCKET = 'hr-vault' as const;
export const HR_DOC_KEYS = ['ktp', 'nda', 'skbb', 'bankBook'] as const;
export type HrDocKey = (typeof HR_DOC_KEYS)[number];
export const MAX_HR_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_HR_DOC_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export interface HrStoredDocumentObject {
  path: string;
  bucket: 'hr-vault' | 'proofs';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy?: string;
}

export type HrDocumentSlotRawValue =
  | boolean
  | string
  | HrStoredDocumentObject
  | null
  | undefined;

export interface NormalizedHrDocFile {
  path: string;
  bucket: 'hr-vault' | 'proofs' | 'external';
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  uploadedAt: string;
  uploadedBy?: string;
  url?: string;
}

export interface NormalizedHrDocSlot {
  present: boolean;
  file: NormalizedHrDocFile | null;
}

const VALID_DOC_KEY_SET = new Set<string>(HR_DOC_KEYS);

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

const MIME_TO_EXT: Record<string, 'jpg' | 'jpeg' | 'png' | 'webp' | 'pdf'> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const HR_VAULT_CANONICAL_PATH_PATTERN =
  /^(?:hr-vault\/)?(?:member|talent)\/[a-z0-9][a-z0-9_-]*\/[^\s?#/\\]+\.(?:jpe?g|png|webp|pdf)$/i;

const LEGACY_HR_VAULT_IN_PROOFS_PATTERN =
  /^hr-vault\/[a-z0-9][a-z0-9_-]*\/[^\s?#/\\]+\.(?:jpe?g|png|webp|gif|bmp|pdf)$/i;

export function isValidHrDocKey(raw: unknown): raw is HrDocKey {
  return typeof raw === 'string' && VALID_DOC_KEY_SET.has(raw);
}

export function validateHrDocumentFile(file: {
  name?: string | null;
  type?: string | null;
  size: number;
}):
  | {
      ok: true;
      ext: 'jpg' | 'jpeg' | 'png' | 'webp' | 'pdf';
      mimeType: string;
      safeFileName: string;
    }
  | { ok: false; error: string } {
  const rawName = (file.name ?? '').replace(/[\r\n]/g, '').trim();
  const safeFileName = rawName || 'dokumen-hr';
  const rawMime = (file.type ?? '').trim().toLowerCase().split(';')[0]?.trim() || '';

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: 'File dokumen kosong (0 byte). Pilih file yang valid.',
    };
  }

  if (file.size > MAX_HR_DOC_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `Ukuran file "${safeFileName}" (${mb} MB) melebihi batas maksimal 10 MB.`,
    };
  }

  const extMatch = rawName.match(/\.([a-z0-9]+)$/i);
  const rawExt = extMatch ? extMatch[1].toLowerCase() : '';
  const extAllowed = rawExt in EXT_TO_MIME;

  const isGenericMime = !rawMime || rawMime === 'application/octet-stream';
  const mimeExt = MIME_TO_EXT[rawMime];

  // If caller provided an explicit non-generic MIME type that isn't allowed, reject immediately.
  if (!isGenericMime && !mimeExt) {
    return {
      ok: false,
      error: `Format file "${safeFileName}" (${rawMime}) tidak didukung. Gunakan JPG, JPEG, PNG, WebP, atau PDF.`,
    };
  }

  // Require matching extension if filename has one
  if (rawExt && !extAllowed) {
    return {
      ok: false,
      error: `Ekstensi file "${safeFileName}" (.${rawExt}) tidak didukung. Gunakan JPG, JPEG, PNG, WebP, atau PDF.`,
    };
  }

  const resolvedExt = (
    extAllowed ? rawExt : mimeExt
  ) as 'jpg' | 'jpeg' | 'png' | 'webp' | 'pdf' | undefined;

  if (!resolvedExt || !(resolvedExt in EXT_TO_MIME)) {
    return {
      ok: false,
      error: `Format file "${safeFileName}" tidak didukung. Gunakan JPG, JPEG, PNG, WebP, atau PDF.`,
    };
  }

  // Prevent image MIME pretending to be PDF or vice versa
  if (mimeExt) {
    const isMimePdf = mimeExt === 'pdf';
    const isExtPdf = resolvedExt === 'pdf';
    if (isMimePdf !== isExtPdf) {
      return {
        ok: false,
        error: `Tipe MIME "${rawMime}" tidak sesuai dengan ekstensi ".${resolvedExt}" pada file "${safeFileName}".`,
      };
    }
  }

  return {
    ok: true,
    ext: resolvedExt,
    mimeType: EXT_TO_MIME[resolvedExt],
    safeFileName,
  };
}

export function buildHrVaultObjectPath(
  targetType: 'member' | 'talent',
  targetId: string,
  docKey: HrDocKey,
  ext: string,
  timestamp = Date.now()
): string {
  const safeId =
    (targetId ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'unknown';
  const safeExt = (ext ?? 'bin').trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  return `${targetType}/${safeId}/${docKey}-${timestamp}.${safeExt}`;
}

export function stripHrVaultBucketPrefix(rawPath: string): string {
  const clean = (rawPath ?? '').trim().replace(/^\/+/, '');
  if (/^hr-vault\/(?:member|talent)\//i.test(clean)) {
    return clean.slice('hr-vault/'.length);
  }
  return clean;
}

/**
 * True for Supabase Storage URLs that point at the PRIVATE `hr-vault` / `proofs`
 * buckets via `/object/sign/` or `/object/authenticated/`. Such URLs saved in
 * `hr_meta` carry a short-lived token that is usually already expired, so they
 * must not be rendered directly — the UI waits for a freshly signed URL instead.
 */
export function isPrivateStorageObjectUrl(raw?: string | null): boolean {
  if (!raw) return false;
  return /\/storage\/v1\/object\/(?:sign|authenticated)\/(?:hr-vault|proofs)\//i.test(
    raw.trim()
  );
}

/**
 * Whether a stored document URL can be used directly as an <img>/<a> source.
 * Private-bucket signed URLs are excluded (token likely expired → HTTP 400).
 */
export function isDirectRenderableDocUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const clean = raw.trim().toLowerCase();
  if (!clean) return false;
  if (isPrivateStorageObjectUrl(clean)) return false;
  return (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('data:') ||
    clean.startsWith('blob:') ||
    clean.startsWith('/')
  );
}

export function isHrVaultObjectPath(raw?: string | null): boolean {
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
  return (
    HR_VAULT_CANONICAL_PATH_PATTERN.test(clean) ||
    LEGACY_HR_VAULT_IN_PROOFS_PATTERN.test(clean)
  );
}

export function extractHrDocumentRefFromString(raw?: string | null): {
  bucket: 'hr-vault' | 'proofs' | 'external';
  path: string;
  url?: string;
} | null {
  const clean = (raw ?? '').trim();
  if (!clean) return null;

  if (hasStoragePathTraversal(clean)) {
    return null;
  }

  // Signed / public Supabase URLs pointing to hr-vault or proofs
  const storageUrlMatch = clean.match(
    /\/storage\/v1\/object\/(?:sign|public|authenticated)\/(hr-vault|proofs)\/([^?#]+)/i
  );
  if (storageUrlMatch?.[1] && storageUrlMatch[2]) {
    const matchedBucket = storageUrlMatch[1].toLowerCase() as 'hr-vault' | 'proofs';
    let decoded = storageUrlMatch[2];
    try {
      decoded = decodeURIComponent(storageUrlMatch[2]);
    } catch {
      decoded = storageUrlMatch[2];
    }
    const stripped =
      matchedBucket === 'hr-vault'
        ? stripHrVaultBucketPrefix(decoded)
        : decoded.trim().replace(/^\/+/, '');
    if (stripped && !hasStoragePathTraversal(stripped)) {
      return {
        bucket: matchedBucket,
        path: stripped,
        url: clean,
      };
    }
  }

  const lower = clean.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    return {
      bucket: 'external',
      path: clean,
      url: clean,
    };
  }

  if (
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('/')
  ) {
    return {
      bucket: 'external',
      path: clean,
      url: clean,
    };
  }

  if (HR_VAULT_CANONICAL_PATH_PATTERN.test(clean)) {
    return {
      bucket: 'hr-vault',
      path: stripHrVaultBucketPrefix(clean),
    };
  }

  if (LEGACY_HR_VAULT_IN_PROOFS_PATTERN.test(clean) || isStorageProofObjectPath(clean)) {
    return {
      bucket: 'proofs',
      path: clean,
    };
  }

  return null;
}

function inferFileNameFromPath(pathOrUrl: string, fallback = 'Dokumen HR'): string {
  const withoutQuery = pathOrUrl.split('?')[0]?.split('#')[0] ?? pathOrUrl;
  const lastSeg = withoutQuery.split('/').pop()?.trim();
  if (!lastSeg) return fallback;
  try {
    return decodeURIComponent(lastSeg);
  } catch {
    return lastSeg;
  }
}

function inferMimeTypeFromPath(pathOrUrl: string): string {
  const extMatch = pathOrUrl.split('?')[0]?.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  return EXT_TO_MIME[ext] ?? '';
}

export function parseHrDocumentSlot(
  rawDocVal: unknown,
  legacyDocFile?: unknown
): NormalizedHrDocSlot {
  // 1. Canonical object format stored directly at hr_meta.documents[docKey]
  if (rawDocVal && typeof rawDocVal === 'object' && !Array.isArray(rawDocVal)) {
    const obj = rawDocVal as Record<string, unknown>;
    const rawPath =
      typeof obj.path === 'string' && obj.path.trim()
        ? obj.path.trim()
        : typeof obj.url === 'string' && obj.url.trim()
          ? obj.url.trim()
          : typeof obj.dataUrl === 'string' && obj.dataUrl.trim()
            ? obj.dataUrl.trim()
            : '';

    const extracted = extractHrDocumentRefFromString(rawPath);
    const explicitBucket =
      obj.bucket === 'hr-vault' || obj.bucket === 'proofs'
        ? obj.bucket
        : extracted?.bucket ?? 'hr-vault';
    const canonicalPath = extracted?.path ?? rawPath;
    if (!canonicalPath) {
      return { present: false, file: null };
    }

    const fileName =
      typeof obj.fileName === 'string' && obj.fileName.trim()
        ? obj.fileName.trim()
        : inferFileNameFromPath(canonicalPath);
    const mimeType =
      typeof obj.mimeType === 'string' && obj.mimeType.trim()
        ? obj.mimeType.trim()
        : typeof obj.fileType === 'string' && obj.fileType.trim()
          ? obj.fileType.trim()
          : inferMimeTypeFromPath(canonicalPath);
    const sizeBytes =
      typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes)
        ? obj.sizeBytes
        : typeof obj.fileSize === 'number' && Number.isFinite(obj.fileSize)
          ? obj.fileSize
          : undefined;
    const uploadedAt =
      typeof obj.uploadedAt === 'string' && obj.uploadedAt.trim()
        ? obj.uploadedAt.trim()
        : '';
    const uploadedBy =
      typeof obj.uploadedBy === 'string' && obj.uploadedBy.trim()
        ? obj.uploadedBy.trim()
        : undefined;

    return {
      present: true,
      file: {
        path: canonicalPath,
        bucket: explicitBucket,
        fileName,
        mimeType,
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        uploadedAt,
        ...(uploadedBy ? { uploadedBy } : {}),
        ...(extracted?.url ? { url: extracted.url } : {}),
      },
    };
  }

  // 2. Legacy string URL/path stored at hr_meta.documents[docKey]
  if (typeof rawDocVal === 'string') {
    const clean = rawDocVal.trim();
    if (!clean || clean.toLowerCase() === 'false') {
      return { present: false, file: null };
    }
    const extracted = extractHrDocumentRefFromString(clean);
    if (!extracted) {
      return {
        present: true,
        file: {
          path: clean,
          bucket: 'external',
          fileName: inferFileNameFromPath(clean),
          mimeType: inferMimeTypeFromPath(clean),
          uploadedAt: '',
          url: clean,
        },
      };
    }
    return {
      present: true,
      file: {
        path: extracted.path,
        bucket: extracted.bucket,
        fileName: inferFileNameFromPath(extracted.path),
        mimeType: inferMimeTypeFromPath(extracted.path),
        uploadedAt: '',
        ...(extracted.url ? { url: extracted.url } : {}),
      },
    };
  }

  // 3. Explicit false
  if (rawDocVal === false) {
    return { present: false, file: null };
  }

  // 4. Legacy boolean true OR fallback legacy documentFiles preview entry
  const hasLegacyFile =
    legacyDocFile &&
    typeof legacyDocFile === 'object' &&
    !Array.isArray(legacyDocFile);

  if (hasLegacyFile) {
    const lf = legacyDocFile as Record<string, unknown>;
    const rawRef =
      typeof lf.path === 'string' && lf.path.trim()
        ? lf.path.trim()
        : typeof lf.dataUrl === 'string' && lf.dataUrl.trim()
          ? lf.dataUrl.trim()
          : '';
    if (rawRef) {
      const extracted = extractHrDocumentRefFromString(rawRef);
      const bucket =
        lf.bucket === 'hr-vault' || lf.bucket === 'proofs'
          ? lf.bucket
          : extracted?.bucket ?? 'proofs';
      const path = extracted?.path ?? rawRef;
      const fileName =
        typeof lf.fileName === 'string' && lf.fileName.trim()
          ? lf.fileName.trim()
          : inferFileNameFromPath(path);
      const mimeType =
        typeof lf.fileType === 'string' && lf.fileType.trim()
          ? lf.fileType.trim()
          : typeof lf.mimeType === 'string' && lf.mimeType.trim()
            ? lf.mimeType.trim()
            : inferMimeTypeFromPath(path);
      const sizeBytes =
        typeof lf.fileSize === 'number' && Number.isFinite(lf.fileSize)
          ? lf.fileSize
          : typeof lf.sizeBytes === 'number' && Number.isFinite(lf.sizeBytes)
            ? lf.sizeBytes
            : undefined;
      const uploadedAt =
        typeof lf.uploadedAt === 'string' && lf.uploadedAt.trim()
          ? lf.uploadedAt.trim()
          : '';

      if (rawDocVal === true || rawDocVal === undefined || rawDocVal === null) {
        return {
          present: true,
          file: {
            path,
            bucket,
            fileName,
            mimeType,
            ...(sizeBytes !== undefined ? { sizeBytes } : {}),
            uploadedAt,
            ...(extracted?.url ? { url: extracted.url } : {}),
          },
        };
      }
    }
  }

  if (rawDocVal === true) {
    return { present: true, file: null };
  }

  return { present: false, file: null };
}

export function extractAllHrMetaStorageRefs(
  hrMeta: unknown
): Array<{ bucket: 'hr-vault' | 'proofs'; path: string }> {
  if (!hrMeta || typeof hrMeta !== 'object' || Array.isArray(hrMeta)) {
    return [];
  }
  const meta = hrMeta as Record<string, unknown>;
  const rawDocs =
    meta.documents &&
    typeof meta.documents === 'object' &&
    !Array.isArray(meta.documents)
      ? (meta.documents as Record<string, unknown>)
      : {};
  const rawFiles =
    meta.documentFiles &&
    typeof meta.documentFiles === 'object' &&
    !Array.isArray(meta.documentFiles)
      ? (meta.documentFiles as Record<string, unknown>)
      : {};

  const out: Array<{ bucket: 'hr-vault' | 'proofs'; path: string }> = [];
  const seen = new Set<string>();

  const pushRef = (bucket: string | undefined, path: string | undefined) => {
    if (!path || (bucket !== 'hr-vault' && bucket !== 'proofs')) return;
    const normPath =
      bucket === 'hr-vault' ? stripHrVaultBucketPrefix(path) : path.trim();
    if (!normPath) return;
    const key = `${bucket}:${normPath}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ bucket, path: normPath });
  };

  for (const key of Array.from(
    new Set([...Object.keys(rawDocs), ...Object.keys(rawFiles)])
  )) {
    const parsed = parseHrDocumentSlot(rawDocs[key], rawFiles[key]);
    if (parsed.file && parsed.file.bucket !== 'external') {
      pushRef(parsed.file.bucket, parsed.file.path);
    }
    const lf = rawFiles[key];
    if (lf && typeof lf === 'object' && !Array.isArray(lf)) {
      const entry = lf as { dataUrl?: string | null; path?: string | null };
      const ref1 = extractHrDocumentRefFromString(entry.path);
      const ref2 = extractHrDocumentRefFromString(entry.dataUrl);
      if (ref1 && ref1.bucket !== 'external') pushRef(ref1.bucket, ref1.path);
      if (ref2 && ref2.bucket !== 'external') pushRef(ref2.bucket, ref2.path);
    }
  }

  return out;
}

/**
 * Non-destructive merge of `hr_meta.documents` during profile PATCH:
 * if a caller sends boolean `true` for a slot that already holds a rich uploaded object
 * (`{ path, bucket, fileName, ... }`) or a legacy string URL/path, preserve the stored object/string.
 */
export function mergeHrDocumentsMap(
  currentDocs: Record<string, unknown> | undefined,
  incomingDocs: Record<string, unknown> | undefined
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(currentDocs ?? {}) };
  if (!incomingDocs) return merged;

  for (const [key, val] of Object.entries(incomingDocs)) {
    if (val === undefined) continue;
    const existing = merged[key];
    const existingIsRich =
      (existing !== null &&
        existing !== undefined &&
        typeof existing === 'object' &&
        !Array.isArray(existing)) ||
      (typeof existing === 'string' && existing.trim().length > 0);

    if (val === true && existingIsRich) {
      continue;
    }
    merged[key] = val;
  }

  return merged;
}

/**
 * Atomically merges or removes a single document slot in `hr_meta.documents`
 * (and keeps `hr_meta.documentFiles` synchronized for backward compatibility)
 * while preserving all other `hr_meta` fields and document slots.
 */
export function mergeHrDocumentIntoMeta(
  currentMeta: Record<string, unknown>,
  docKey: HrDocKey,
  docObj: HrStoredDocumentObject | null
): Record<string, unknown> {
  const existingDocs =
    currentMeta.documents &&
    typeof currentMeta.documents === 'object' &&
    !Array.isArray(currentMeta.documents)
      ? ({ ...(currentMeta.documents as Record<string, unknown>) } as Record<
          string,
          unknown
        >)
      : {};

  const existingDocFiles =
    currentMeta.documentFiles &&
    typeof currentMeta.documentFiles === 'object' &&
    !Array.isArray(currentMeta.documentFiles)
      ? ({ ...(currentMeta.documentFiles as Record<string, unknown>) } as Record<
          string,
          unknown
        >)
      : {};

  if (docObj === null) {
    delete existingDocs[docKey];
    delete existingDocFiles[docKey];
  } else {
    existingDocs[docKey] = docObj;
    existingDocFiles[docKey] = {
      fileName: docObj.fileName,
      fileSize: docObj.sizeBytes,
      fileType: docObj.mimeType,
      path: docObj.path,
      bucket: docObj.bucket,
      dataUrl: docObj.path,
      uploadedAt: docObj.uploadedAt,
    };
  }

  return {
    ...currentMeta,
    documents: existingDocs,
    documentFiles: existingDocFiles,
  };
}
