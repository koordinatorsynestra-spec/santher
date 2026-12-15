'use client';

import { createClient } from '@/lib/supabase/client';
import {
  isStorageProofObjectPath,
  toCanonicalProofStorageStudioId,
} from '@/lib/equity-proof-utils';

export type WorkspaceStorageBucket =
  | 'proofs'
  | 'avatars'
  | 'logos'
  | 'hub_files'
  | 'hr-vault';
export type UploadImageProfile = 'proof' | 'hub_photo' | 'avatar' | 'logo';

export const MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB pre-compression (Retina / 4K screenshots)
export const MAX_COMPRESSED_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB post-compression ceiling
export const MAX_HUB_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB direct document ceiling (.pdf/.docx/.xlsx)
export const STORAGE_CACHE_CONTROL = '31536000'; // 1 year immutable cache to minimize Supabase Egress
export const UPLOAD_STATUS_CONVERTING = 'Mengonversi & mengunggah...';

export interface ImageUploadPreset {
  profile: UploadImageProfile;
  maxWidth: number;
  webpQuality: number;
  jpegFallbackQuality: number;
}

export const IMAGE_UPLOAD_PRESETS: Record<UploadImageProfile, ImageUploadPreset> = {
  proof: {
    profile: 'proof',
    maxWidth: 1600,
    webpQuality: 0.86,
    jpegFallbackQuality: 0.88,
  },
  hub_photo: {
    profile: 'hub_photo',
    maxWidth: 1600,
    webpQuality: 0.86,
    jpegFallbackQuality: 0.88,
  },
  avatar: {
    profile: 'avatar',
    maxWidth: 512,
    webpQuality: 0.85,
    jpegFallbackQuality: 0.88,
  },
  logo: {
    profile: 'logo',
    maxWidth: 512,
    webpQuality: 0.85,
    jpegFallbackQuality: 0.88,
  },
};

export interface CompressImageOptions {
  profile?: UploadImageProfile;
  maxWidth?: number;
  quality?: number;
  jpegFallbackQuality?: number;
}

export interface CompressedWebpResult {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: 'image/webp' | 'image/jpeg';
  extension: 'webp' | 'jpg';
}

export interface UploadWebpParams {
  file: File | Blob;
  bucket: WorkspaceStorageBucket;
  studioId: string;
  periodKey: string;
  /** Smart preset profile: proof/hub_photo (1600px, 0.86) or avatar/logo (512px, 0.85). */
  profile?: UploadImageProfile;
  /** Optional custom max width override. */
  maxWidth?: number;
  /** Optional WebP quality 0..1 override. */
  quality?: number;
  /** Optional signed URL expiry in seconds for private 'proofs' bucket (default: 3600). */
  signedUrlExpiresIn?: number;
  /** Optional explicit Storage object path (e.g. `talents/<talentId>-<ts>.webp` in `avatars`). */
  customObjectPath?: string;
  /** Optional inline status callback (receives "Mengonversi & mengunggah..."). */
  onStatusChange?: (status: string) => void;
}

export interface UploadWebpResult {
  bucket: WorkspaceStorageBucket;
  path: string;
  url: string;
  publicUrl: string | null;
  signedUrl: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: 'image/webp' | 'image/jpeg';
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/bmp',
  'image/x-ms-bmp',
  'image/gif',
]);

const IMAGE_FILE_EXT_PATTERN = /\.(png|jpe?g|webp|bmp|gif)$/i;
const KNOWN_NON_IMAGE_EXT_PATTERN =
  /\.(pdf|docx?|xlsx?|pptx?|csv|txt|zip|rar|7z|json|xml|mp4|mov|mp3|wav)$/i;

export function resolveImageUploadPreset(
  bucket: WorkspaceStorageBucket,
  profile?: UploadImageProfile
): ImageUploadPreset {
  if (profile && IMAGE_UPLOAD_PRESETS[profile]) {
    return IMAGE_UPLOAD_PRESETS[profile];
  }
  if (bucket === 'avatars') return IMAGE_UPLOAD_PRESETS.avatar;
  if (bucket === 'logos') return IMAGE_UPLOAD_PRESETS.logo;
  if (bucket === 'hub_files') return IMAGE_UPLOAD_PRESETS.hub_photo;
  return IMAGE_UPLOAD_PRESETS.proof;
}

/**
 * Returns true for PNG, JPG, JPEG, WebP, BMP, GIF, generic `image/*`,
 * or extensionless clipboard Blobs (Win+Shift+S / Ctrl+V).
 */
export function isConvertibleImageFile(file: File | Blob): boolean {
  const mime = (file.type || '').trim().toLowerCase();
  const name = 'name' in file && typeof file.name === 'string' ? file.name.trim() : '';

  if (mime) {
    if (ALLOWED_IMAGE_MIME_TYPES.has(mime) || mime.startsWith('image/')) {
      return true;
    }
    if (!mime.startsWith('image/') && mime !== 'application/octet-stream') {
      return false;
    }
  }

  if (name) {
    if (IMAGE_FILE_EXT_PATTERN.test(name)) return true;
    if (KNOWN_NON_IMAGE_EXT_PATTERN.test(name)) return false;
    // Extensionless name (e.g. clipboard "blob" / "image") -> treat as clipboard image
    if (!name.includes('.')) return true;
    return false;
  }

  // Pure Blob without name/type (e.g. clipboard paste)
  return true;
}

function generateShortUuid(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 6)}-4${Math.random().toString(36).slice(2, 5)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

function sanitizePathSegment(raw: string, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || fallback;
}

function sanitizeFileBaseName(fileName: string): string {
  const withoutExt = (fileName ?? '').replace(/\.[^.]+$/, '');
  return sanitizePathSegment(withoutExt, 'image').slice(0, 64);
}

/**
 * Normalizes any File or extensionless clipboard Blob (Win+Shift+S / Ctrl+V)
 * into a deterministic `<timestamp>-<uuid>.webp` (or `.jpg`) filename and File object.
 */
export function normalizeUploadImageFile(
  fileOrBlob: File | Blob,
  options?: {
    timestamp?: number;
    uuid?: string;
    contentType?: 'image/webp' | 'image/jpeg';
  }
): {
  file: File;
  generatedFileName: string;
  isExtensionlessClipboard: boolean;
} {
  const rawName =
    'name' in fileOrBlob && typeof fileOrBlob.name === 'string'
      ? fileOrBlob.name.trim()
      : '';
  const ts = options?.timestamp ?? Date.now();
  const uid = options?.uuid ?? generateShortUuid();
  const targetContentType = options?.contentType ?? 'image/webp';
  const targetExt = targetContentType === 'image/jpeg' ? 'jpg' : 'webp';

  const isExtensionlessClipboard =
    !rawName ||
    !rawName.includes('.') ||
    /^(image|blob|clipboard|screenshot|snip|paste)$/i.test(
      rawName.replace(/\.[^.]+$/, '')
    );

  const generatedFileName = isExtensionlessClipboard
    ? `${ts}-${uid}.${targetExt}`
    : `${ts}-${sanitizeFileBaseName(rawName)}.${targetExt}`;

  const normalizedFile =
    typeof File !== 'undefined'
      ? new File([fileOrBlob], generatedFileName, {
          type: targetContentType,
        })
      : (fileOrBlob as File);

  return {
    file: normalizedFile,
    generatedFileName,
    isExtensionlessClipboard,
  };
}

/**
 * Validates raw pre-compression size (<= 15 MB) and post-compression size (<= 5 MB).
 */
export function validateRawImageSize(sizeBytes: number): void {
  if (sizeBytes > MAX_RAW_IMAGE_BYTES) {
    const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Ukuran gambar mentah (${mb} MB) melebihi batas maksimal 15 MB sebelum kompresi.`
    );
  }
}

export function validateCompressedImageSize(sizeBytes: number): void {
  if (sizeBytes > MAX_COMPRESSED_IMAGE_BYTES) {
    const mb = (sizeBytes / (1024 * 1024)).toFixed(2);
    throw new Error(
      `Hasil kompresi gambar (${mb} MB) masih melebihi batas maksimal 5 MB. Gunakan gambar beresolusi lebih rendah.`
    );
  }
}

async function loadImageSource(
  file: File | Blob
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof window === 'undefined') {
    throw new Error('Image compression requires a browser environment.');
  }

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal mendekode gambar yang diunggah.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((result) => resolve(result), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compresses any PNG/JPG/JPEG/WebP/BMP/GIF or extensionless clipboard Blob
 * client-side via HTML5 <canvas> into crisp WebP (with JPEG 0.88 fallback only
 * if browser lacks WebP canvas export) without upscaling.
 */
export async function compressImageToWebp(
  file: File | Blob,
  options: CompressImageOptions = {}
): Promise<CompressedWebpResult> {
  if (!isConvertibleImageFile(file)) {
    throw new Error(
      `Format gambar "${file.type || 'tidak dikenali'}" tidak didukung. Gunakan PNG, JPG, JPEG, WebP, BMP, atau GIF.`
    );
  }

  validateRawImageSize(file.size);

  const preset = options.profile
    ? IMAGE_UPLOAD_PRESETS[options.profile]
    : IMAGE_UPLOAD_PRESETS.proof;
  const maxWidth = Math.max(64, Math.round(options.maxWidth ?? preset.maxWidth));
  const webpQuality = Math.min(
    1,
    Math.max(0.1, options.quality ?? preset.webpQuality)
  );
  const jpegQuality = Math.min(
    1,
    Math.max(0.1, options.jpegFallbackQuality ?? preset.jpegFallbackQuality)
  );

  const decoded = await loadImageSource(file);
  try {
    const srcW = Math.max(1, decoded.width);
    const srcH = Math.max(1, decoded.height);
    // Resize proportionally ONLY if width > maxWidth (never upscale)
    const scale = srcW > maxWidth ? maxWidth / srcW : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context for WebP compression.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);

    // Primary export: WebP
    const webpBlob = await encodeCanvasBlob(canvas, 'image/webp', webpQuality);
    if (webpBlob && webpBlob.size > 0 && webpBlob.type === 'image/webp') {
      validateCompressedImageSize(webpBlob.size);
      return {
        blob: webpBlob,
        width: targetW,
        height: targetH,
        sizeBytes: webpBlob.size,
        contentType: 'image/webp',
        extension: 'webp',
      };
    }

    // Fallback: JPEG @ 0.88 ONLY when browser canvas lacks WebP export
    const jpegBlob = await encodeCanvasBlob(canvas, 'image/jpeg', jpegQuality);
    if (!jpegBlob || jpegBlob.size === 0) {
      throw new Error('Gagal mengonversi gambar ke WebP maupun JPEG.');
    }
    validateCompressedImageSize(jpegBlob.size);

    return {
      blob: jpegBlob,
      width: targetW,
      height: targetH,
      sizeBytes: jpegBlob.size,
      contentType: 'image/jpeg',
      extension: 'jpg',
    };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Builds deterministic Supabase Storage object path:
 * - Normal files: `${studioId}/${periodKey}/${timestamp}-${cleanName}.${ext}`
 * - Extensionless clipboard blobs: `${studioId}/${periodKey}/${timestamp}-${uuid}.${ext}`
 */
export function buildStorageWebpPath(params: {
  studioId: string;
  periodKey: string;
  fileName?: string;
  timestamp?: number;
  uuid?: string;
  extension?: 'webp' | 'jpg';
}): string {
  const studio = sanitizePathSegment(params.studioId, 'global');
  const period = sanitizePathSegment(params.periodKey, 'general');
  const ts = params.timestamp ?? Date.now();
  const ext = params.extension ?? 'webp';
  const rawName = (params.fileName ?? '').trim();

  const isExtensionlessOrClipboard =
    !rawName ||
    !rawName.includes('.') ||
    /^(image|blob|clipboard|screenshot|snip|paste)$/i.test(
      rawName.replace(/\.[^.]+$/, '')
    );

  if (isExtensionlessOrClipboard) {
    const uid = params.uuid ?? generateShortUuid();
    return `${studio}/${period}/${ts}-${uid}.${ext}`;
  }

  const cleanName = sanitizeFileBaseName(rawName);
  return `${studio}/${period}/${ts}-${cleanName}.${ext}`;
}

/**
 * Auto-converts any raw image / clipboard paste into optimized WebP and uploads
 * it directly into the target Supabase Storage bucket with 1-year cacheControl.
 */
export async function uploadCompressedWebpToStorage(
  params: UploadWebpParams
): Promise<UploadWebpResult> {
  const {
    file,
    bucket,
    studioId,
    periodKey,
    profile,
    maxWidth,
    quality,
    signedUrlExpiresIn = 3600,
    customObjectPath,
    onStatusChange,
  } = params;

  onStatusChange?.(UPLOAD_STATUS_CONVERTING);

  const preset = resolveImageUploadPreset(bucket, profile);
  const compressed = await compressImageToWebp(file, {
    profile: preset.profile,
    maxWidth: maxWidth ?? preset.maxWidth,
    quality: quality ?? preset.webpQuality,
    jpegFallbackQuality: preset.jpegFallbackQuality,
  });

  const rawFileName =
    'name' in file && typeof file.name === 'string' ? file.name : '';
  const effectiveStudioFolder =
    bucket === 'proofs' && studioId.trim().toLowerCase() !== 'hr-vault'
      ? toCanonicalProofStorageStudioId(studioId)
      : studioId;
  const objectPath = customObjectPath?.trim()
    ? customObjectPath.trim().replace(/^\/+/, '')
    : buildStorageWebpPath({
        studioId: effectiveStudioFolder,
        periodKey,
        fileName: rawFileName,
        extension: compressed.extension,
      });

  const supabase = createClient();
  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(objectPath, compressed.blob, {
      contentType: compressed.contentType,
      cacheControl: STORAGE_CACHE_CONTROL,
      upsert: Boolean(customObjectPath),
    });

  if (uploadError) {
    throw new Error(
      `Supabase Storage upload failed (${bucket}/${objectPath}): ${uploadError.message}`
    );
  }

  let publicUrl: string | null = null;
  let signedUrl: string | null = null;

  if (bucket === 'logos' || bucket === 'avatars' || bucket === 'hub_files') {
    const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
    publicUrl = data.publicUrl;
  } else {
    const { data, error: signErr } = await supabase.storage
      .from(bucket)
      .createSignedUrl(objectPath, signedUrlExpiresIn);
    if (!signErr && data?.signedUrl) {
      signedUrl = data.signedUrl;
    } else if (bucket === 'proofs' && typeof window !== 'undefined') {
      const apiSigned = await signProofPathsViaApi(
        [objectPath],
        signedUrlExpiresIn
      );
      signedUrl = apiSigned[objectPath] ?? null;
    }
  }

  return {
    bucket,
    path: objectPath,
    url: publicUrl ?? signedUrl ?? objectPath,
    publicUrl,
    signedUrl,
    width: compressed.width,
    height: compressed.height,
    sizeBytes: compressed.sizeBytes,
    contentType: compressed.contentType,
  };
}

/**
 * Uploads either an image (auto-converted to WebP via uploadCompressedWebpToStorage)
 * or a non-image document (.pdf, .docx, .xlsx up to 10 MB) directly to Supabase Storage.
 * Never returns Base64 — always returns a clean Storage URL and object path.
 */
export async function uploadFileOrProofToStorage(params: {
  file: File;
  bucket?: WorkspaceStorageBucket;
  studioId: string;
  periodKey: string;
  profile?: UploadImageProfile;
  signedUrlExpiresIn?: number;
  onStatusChange?: (status: string) => void;
}): Promise<{
  bucket: WorkspaceStorageBucket;
  path: string;
  url: string;
  contentType: string;
  sizeBytes: number;
}> {
  const bucket = params.bucket ?? 'proofs';

  if (isConvertibleImageFile(params.file)) {
    const res = await uploadCompressedWebpToStorage({
      file: params.file,
      bucket,
      studioId: params.studioId,
      periodKey: params.periodKey,
      profile:
        params.profile ?? (bucket === 'hub_files' ? 'hub_photo' : 'proof'),
      signedUrlExpiresIn: params.signedUrlExpiresIn,
      onStatusChange: params.onStatusChange,
    });
    return {
      bucket: res.bucket,
      path: res.path,
      url: res.url,
      contentType: res.contentType,
      sizeBytes: res.sizeBytes,
    };
  }

  // Non-image documents (.pdf, .docx, .xlsx, etc.) upload directly up to 10 MB
  if (params.file.size > MAX_HUB_DOCUMENT_BYTES) {
    const mb = (params.file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Ukuran dokumen (${mb} MB) melebihi batas maksimal 10 MB.`
    );
  }

  params.onStatusChange?.('Mengunggah dokumen...');

  const mime = (params.file.type || '').toLowerCase();
  const studio = sanitizePathSegment(params.studioId, 'global');
  const period = sanitizePathSegment(params.periodKey, 'general');
  const cleanBase = sanitizeFileBaseName(params.file.name);
  const extMatch = params.file.name.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'pdf';
  const objectPath = `${studio}/${period}/${Date.now()}-${cleanBase}.${ext}`;

  const supabase = createClient();
  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(objectPath, params.file, {
      contentType: mime || 'application/octet-stream',
      cacheControl: STORAGE_CACHE_CONTROL,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(
      `Supabase Storage upload failed (${bucket}/${objectPath}): ${uploadError.message}`
    );
  }

  let resolvedUrl = objectPath;
  if (bucket === 'logos' || bucket === 'avatars' || bucket === 'hub_files') {
    const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
    resolvedUrl = data.publicUrl;
  } else {
    const { data } = await supabase.storage
      .from(bucket)
      .createSignedUrl(objectPath, params.signedUrlExpiresIn ?? 3600);
    if (data?.signedUrl) {
      resolvedUrl = data.signedUrl;
    }
  }

  return {
    bucket,
    path: objectPath,
    url: resolvedUrl,
    contentType: mime || 'application/octet-stream',
    sizeBytes: params.file.size,
  };
}

export const MAX_MAINTENANCE_BG_BYTES = 10 * 1024 * 1024; // 10 MB animated GIF / image ceiling

/**
 * Uploads a raw animated GIF (or static image) for the Maintenance Mode backdrop
 * directly to a public Supabase Storage bucket (`logos` -> fallback `hub_files` / `avatars`)
 * WITHOUT rasterizing through `<canvas>`, preserving 100% of GIF animation frames.
 */
export async function uploadMaintenanceBackgroundToStorage(
  file: File
): Promise<{
  bucket: WorkspaceStorageBucket;
  path: string;
  url: string;
  sizeBytes: number;
  contentType: string;
}> {
  if (file.size > MAX_MAINTENANCE_BG_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Ukuran file background (${mb} MB) melebihi batas maksimal 10 MB.`
    );
  }

  const mime = (file.type || '').trim().toLowerCase();
  const isGif = mime === 'image/gif' || /\.gif$/i.test(file.name);
  const extMatch = file.name.match(/\.([a-z0-9]+)$/i);
  const ext = isGif ? 'gif' : extMatch ? extMatch[1].toLowerCase() : 'png';
  const contentType = isGif
    ? 'image/gif'
    : mime.startsWith('image/')
      ? mime
      : 'image/png';

  const cleanBase = sanitizeFileBaseName(file.name || 'maintenance-bg');
  const objectPath = `maintenance/${Date.now()}-${cleanBase}.${ext}`;
  const supabase = createClient();

  const candidateBuckets: WorkspaceStorageBucket[] = [
    'logos',
    'hub_files',
    'avatars',
  ];
  let lastError: string | null = null;

  for (const bucket of candidateBuckets) {
    const { error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(objectPath, file, {
        contentType,
        cacheControl: STORAGE_CACHE_CONTROL,
        upsert: true,
      });

    if (!uploadError) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
      if (data?.publicUrl) {
        return {
          bucket,
          path: objectPath,
          url: data.publicUrl,
          sizeBytes: file.size,
          contentType,
        };
      }
    } else {
      lastError = `${bucket}: ${uploadError.message}`;
    }
  }

  throw new Error(
    lastError
      ? `Gagal mengunggah GIF ke Supabase Storage (${lastError}).`
      : 'Gagal mengunggah GIF ke Supabase Storage.'
  );
}

/**
 * Requests fresh signed URLs from the RBAC-enforced `/api/storage/sign-proofs` endpoint.
 */
export async function signProofPathsViaApi(
  paths: readonly string[],
  expiresIn = 7200
): Promise<Record<string, string>> {
  const unique = Array.from(
    new Set(
      paths
        .map((p) => (p ?? '').trim())
        .filter((p) => isStorageProofObjectPath(p))
    )
  );
  if (unique.length === 0 || typeof window === 'undefined') return {};
  try {
    const res = await fetch('/api/storage/sign-proofs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: unique, expiresIn }),
    });
    if (!res.ok) return {};
    const json = (await res.json()) as {
      ok?: boolean;
      signedUrls?: Record<string, string>;
    };
    return json.ok && json.signedUrls ? json.signedUrls : {};
  } catch {
    return {};
  }
}

/**
 * Requests fresh signed URLs for HR Vault / proof document paths via `/api/storage/sign-proofs`.
 */
export async function signHrDocumentPathsViaApi(
  paths: readonly string[],
  bucket: 'hr-vault' | 'proofs' = 'hr-vault',
  expiresIn = 7200
): Promise<Record<string, string>> {
  const unique = Array.from(
    new Set(paths.map((p) => (p ?? '').trim()).filter(Boolean))
  );
  if (unique.length === 0 || typeof window === 'undefined') return {};
  try {
    const res = await fetch('/api/storage/sign-proofs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: unique, bucket, expiresIn }),
    });
    if (!res.ok) return {};
    const json = (await res.json()) as {
      ok?: boolean;
      signedUrls?: Record<string, string>;
    };
    return json.ok && json.signedUrls ? json.signedUrls : {};
  } catch {
    return {};
  }
}

/**
 * Resolves a stored Storage object path (from the private `proofs` bucket) into
 * a fresh signed URL, or passes through already-public HTTP(S) / local asset URLs.
 */
export async function resolveStorageProofUrl(
  rawUrlOrPath: string | null | undefined,
  expiresIn = 3600
): Promise<string | null> {
  if (!rawUrlOrPath) return null;
  const trimmed = rawUrlOrPath.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  const apiSigned = await signProofPathsViaApi([trimmed], expiresIn);
  if (apiSigned[trimmed]) {
    return apiSigned[trimmed];
  }
  const supabase = createClient();
  const { data, error } = await supabase.storage
    .from('proofs')
    .createSignedUrl(trimmed, expiresIn);
  if (error || !data?.signedUrl) {
    return trimmed;
  }
  return data.signedUrl;
}
