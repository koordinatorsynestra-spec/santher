// ============================================================================
// SANTER WORKSPACE — CANONICAL STUDIO ARCHIVE GUARD & HR CASCADE HELPERS
// Pure TypeScript · Zero React / Next / Supabase Runtime Imports
// Used by Auth Routes, Edge Middleware, Store, Admin Panel & HR Directory.
// ============================================================================

import {
  CANONICAL_STUDIO_SLUGS,
  normalizeCanonicalStudioSlug,
  normalizeStudioSlug,
} from '@/lib/rbac-scope';

export const STUDIO_STATUSES_SETTINGS_KEY = 'studio_statuses';

export const STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE =
  'Akses login ditangguhkan sementara karena studio Anda saat ini berstatus Arsip. Silakan hubungi Super Admin atau Manajemen.';

export const STUDIO_ARCHIVE_ADMIN_NOTICE =
  'Mengarsipkan studio akan memindahkan seluruh personel eksklusif studio ini ke Arsip HR & Database serta menahan akses login mereka hingga studio diaktifkan kembali.';

export type StudioArchiveStatus = 'Aktif' | 'Arsip';

export type StudioStatusMap = Record<string, StudioArchiveStatus>;

export interface StudioLikeEntry {
  id?: string | null;
  slug?: string | null;
  status?: string | null;
  is_active?: boolean | null;
  isArchived?: boolean | null;
}

export type StudioStatusSource =
  | StudioStatusMap
  | Record<string, StudioLikeEntry | StudioArchiveStatus>
  | ReadonlyArray<StudioLikeEntry>
  | null
  | undefined;

export type HrArchiveReason = 'active' | 'studio_archived' | 'manual_inactive';

export interface StudioArchiveGuardUser {
  tier?: number | null;
  isCustomTier?: number | null;
  role_label?: string | null;
  roleLabel?: string | null;
  division?: string | null;
  studio_ids?: readonly string[] | null;
  allowedStudios?: readonly string[] | null;
  studioSlugs?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  financeStudios?: readonly string[] | null;
  financeSlugs?: readonly string[] | null;
  assigned_account_ids?: readonly string[] | null;
  assignedAccounts?: readonly string[] | null;
}

export interface HrMemberArchiveInput extends StudioArchiveGuardUser {
  is_active?: boolean | null;
  isActive?: boolean | null;
}

export interface HrTalentArchiveInput {
  studio_id?: string | null;
  is_active?: boolean | null;
}

export interface HrArchiveStateResult {
  isArchived: boolean;
  reason: HrArchiveReason;
  archivedStudioSlugs: string[];
}

/**
 * Normalizes any persisted or UI status indicator (`'Aktif' | 'Arsip'`, boolean `is_active`,
 * `'archived'`, `'inactive'`) to strict `'Aktif' | 'Arsip'`.
 */
export function normalizeStudioStatus(raw: unknown): StudioArchiveStatus {
  if (raw === false) return 'Arsip';
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    clean === 'arsip' ||
    clean === 'archived' ||
    clean === 'archive' ||
    clean === 'inactive' ||
    clean === 'non-aktif' ||
    clean === 'nonaktif' ||
    clean === 'false'
  ) {
    return 'Arsip';
  }
  return 'Aktif';
}

/**
 * Resolves any studio ID, slug, display name, or legacy alias into its canonical
 * lowercase archive key.
 */
export function resolveStudioArchiveKey(
  rawStudio: string | null | undefined
): string {
  const canonical = normalizeCanonicalStudioSlug(rawStudio);
  if (canonical) return canonical;
  return normalizeStudioSlug(String(rawStudio ?? ''));
}

function resolveStatusFromEntry(entry: StudioLikeEntry | StudioArchiveStatus): StudioArchiveStatus {
  if (typeof entry === 'string') {
    return normalizeStudioStatus(entry);
  }
  if (entry.isArchived === true || entry.is_active === false) {
    return 'Arsip';
  }
  return normalizeStudioStatus(entry.status);
}

/**
 * Normalizes any studio status source (`app_settings.value`, `store.studioProfiles`,
 * or an array of studio rows) into a canonical `{ [slug]: 'Aktif' | 'Arsip' }` map.
 */
export function normalizeStudioStatusMap(
  source: StudioStatusSource
): StudioStatusMap {
  const out: StudioStatusMap = {};
  if (!source) return out;

  if (Array.isArray(source)) {
    for (const item of source) {
      if (!item || typeof item !== 'object') continue;
      const key = resolveStudioArchiveKey(item.slug || item.id);
      if (!key) continue;
      out[key] = resolveStatusFromEntry(item);
    }
    return out;
  }

  if (typeof source === 'object') {
    for (const [rawKey, rawVal] of Object.entries(source)) {
      if (rawVal === undefined || rawVal === null) continue;
      if (typeof rawVal === 'string') {
        const key = resolveStudioArchiveKey(rawKey);
        if (key) out[key] = normalizeStudioStatus(rawVal);
        continue;
      }
      if (typeof rawVal === 'object') {
        const entry = rawVal as StudioLikeEntry;
        const key = resolveStudioArchiveKey(entry.slug || entry.id || rawKey);
        if (key) out[key] = resolveStatusFromEntry(entry);
      }
    }
  }

  return out;
}

/**
 * Returns true if the given studio slug/ID/name is currently archived (`'Arsip'`).
 */
export function isStudioArchived(
  studioSlugOrId: string | null | undefined,
  source: StudioStatusSource
): boolean {
  const key = resolveStudioArchiveKey(studioSlugOrId);
  if (!key) return false;
  const map = normalizeStudioStatusMap(source);
  return map[key] === 'Arsip';
}

/**
 * Returns sorted canonical slugs of all studios currently marked `'Arsip'`.
 */
export function getArchivedStudioSlugs(source: StudioStatusSource): string[] {
  const map = normalizeStudioStatusMap(source);
  const archived = Object.entries(map)
    .filter(([, status]) => status === 'Arsip')
    .map(([slug]) => slug);
  return Array.from(new Set(archived)).sort((a, b) => a.localeCompare(b));
}

/**
 * Strictly filters any studio list (slugs, StudioIds, or display labels) down to
 * operational `'Aktif'` studios — excluding ALL archived (`'Arsip'`) studios
 * uniformly across EVERY role including Tier 1 Super Admin.
 */
export function filterActiveStudios<T extends string>(
  studios: readonly T[],
  studioProfiles: StudioStatusSource
): T[] {
  const map = normalizeStudioStatusMap(studioProfiles);
  return studios.filter((item) => {
    const key = resolveStudioArchiveKey(item);
    return !key || map[key] !== 'Arsip';
  });
}

/**
 * Returns ONLY non-archived (`status !== 'Arsip'`) studio IDs/slugs from `allStudios`
 * (defaults to `CANONICAL_STUDIO_SLUGS` when omitted). Zero Tier 1 bypass.
 */
export function getActiveStudioIds<T extends string = string>(
  studioProfiles: StudioStatusSource,
  allStudios?: readonly T[]
): T[] {
  const sourceList = (allStudios ??
    (CANONICAL_STUDIO_SLUGS as unknown as readonly T[]));
  return filterActiveStudios(sourceList, studioProfiles);
}

/**
 * Filters a studio list down to operational `'Aktif'` studios unless `includeArchived`
 * is enabled (e.g., for `/dashboard/admin` or HR `Arsip` inspection).
 */
export function filterActiveOperationalStudios<T extends string>(
  studioList: readonly T[],
  source: StudioStatusSource,
  options?: { includeArchived?: boolean }
): T[] {
  if (options?.includeArchived) {
    return [...studioList];
  }
  return filterActiveStudios(studioList, source);
}

function collectUserAssignedStudioSlugs(
  user: StudioArchiveGuardUser,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): string[] {
  const rawList = [
    ...(user.studio_ids ?? user.allowedStudios ?? user.studioSlugs ?? []),
    ...(user.finance_studio_ids ?? user.financeStudios ?? user.financeSlugs ?? []),
  ];

  const assignedAccs = user.assigned_account_ids ?? user.assignedAccounts ?? [];
  if (accountStudioMap && Array.isArray(assignedAccs)) {
    for (const accId of assignedAccs) {
      const cleanAcc = String(accId ?? '').trim();
      if (!cleanAcc) continue;
      const mappedStudio =
        accountStudioMap instanceof Map
          ? accountStudioMap.get(cleanAcc)
          : (accountStudioMap as Record<string, string>)[cleanAcc];
      if (mappedStudio) {
        rawList.push(mappedStudio);
      }
    }
  }

  const out = new Set<string>();
  for (const raw of rawList) {
    const key = resolveStudioArchiveKey(String(raw ?? ''));
    if (key) out.add(key);
  }
  return Array.from(out);
}

function isGlobalManajemenExempt(user: StudioArchiveGuardUser): boolean {
  const tier = Number(user.tier ?? user.isCustomTier ?? 4);
  if (tier === 1) return true;

  const roleLabel = String(user.role_label ?? user.roleLabel ?? '').trim();
  const division = String(user.division ?? '').trim();
  const combined = `${roleLabel} ${division}`.trim();

  // Tier 2 Kepala Unit belongs to specific units — NOT global Manajemen.
  // They stay exempt only while at least 1 unit in their scope remains Aktif.
  if (/kepala\s*(ru|unit)/i.test(combined)) {
    return false;
  }

  if (
    tier === 2 &&
    /\b(manajemen|management|direktur|executive|ceo|coo|cfo|global)\b/i.test(
      combined
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Canonical Login & Session Hold Guard.
 *
 * Rules:
 * - Tier 1 Super Admins & Tier 2 global Manajemen: NEVER locked out.
 * - Multi-studio staff (Finance, Kepala RU, Cross-Studio Koordinator): ALLOWED as long
 *   as >= 1 studio in their assigned `studio_ids` / `finance_studio_ids` is `'Aktif'`.
 * - Studio-exclusive users (or Kepala RU when ALL studios in their RU cluster are `'Arsip'`):
 *   HELD (`true`) until at least one assigned studio returns to `'Aktif'`.
 */
export function isUserHeldByArchivedStudio(
  user: StudioArchiveGuardUser | null | undefined,
  source: StudioStatusSource
): boolean {
  if (!user) return false;
  if (isGlobalManajemenExempt(user)) return false;

  const map = normalizeStudioStatusMap(source);
  const archivedCanonicalCount = CANONICAL_STUDIO_SLUGS.filter(
    (slug) => map[slug] === 'Arsip'
  ).length;
  if (archivedCanonicalCount === 0 && getArchivedStudioSlugs(map).length === 0) {
    return false;
  }

  const assignedSlugs = collectUserAssignedStudioSlugs(user);
  // Global/unscoped users without explicit studio restrictions are never held by a studio archive
  if (assignedSlugs.length === 0) {
    return false;
  }

  const hasAnyActiveStudio = assignedSlugs.some((slug) => map[slug] !== 'Arsip');
  return !hasAnyActiveStudio;
}

/**
 * Classifies a `public.users` HR directory member into Active vs Arsip:
 * - `manual_inactive`: individually deactivated/resigned (`is_active === false`) — stays archived even if studio is unarchived.
 * - `studio_archived`: `is_active === true`, non-exempt, and ALL operational/assigned studios are `'Arsip'`.
 * - `active`: active member with >= 1 `'Aktif'` studio (or Tier 1 / Manajemen).
 */
export function getHrMemberArchiveState(
  member: HrMemberArchiveInput,
  source: StudioStatusSource,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): HrArchiveStateResult {
  const map = normalizeStudioStatusMap(source);
  const memberStudios = collectUserAssignedStudioSlugs(member, accountStudioMap);
  const archivedStudioSlugs = memberStudios.filter((s) => map[s] === 'Arsip');

  if (member.isActive === false || member.is_active === false) {
    return {
      isArchived: true,
      reason: 'manual_inactive',
      archivedStudioSlugs,
    };
  }

  const normalizedForGuard: StudioArchiveGuardUser = {
    ...member,
    studio_ids:
      (member.studio_ids ?? member.allowedStudios ?? member.studioSlugs ?? [])
        .length > 0
        ? (member.studio_ids ?? member.allowedStudios ?? member.studioSlugs)
        : memberStudios,
  };

  if (isUserHeldByArchivedStudio(normalizedForGuard, map)) {
    return {
      isArchived: true,
      reason: 'studio_archived',
      archivedStudioSlugs,
    };
  }

  return {
    isArchived: false,
    reason: 'active',
    archivedStudioSlugs: [],
  };
}

/**
 * Classifies a non-login HR talent (`public.studio_talents`) into Active vs Arsip:
 * - `manual_inactive`: individually marked inactive (`is_active === false`).
 * - `studio_archived`: belonging to an archived studio (`studio_id` is `'Arsip'`).
 * - `active`: active talent inside an `'Aktif'` studio.
 */
export function getHrTalentArchiveState(
  talent: HrTalentArchiveInput,
  source: StudioStatusSource
): HrArchiveStateResult {
  const studioKey = resolveStudioArchiveKey(talent.studio_id);
  const studioIsArchived = Boolean(studioKey && isStudioArchived(studioKey, source));
  const archivedStudioSlugs = studioIsArchived ? [studioKey] : [];

  if (talent.is_active === false) {
    return {
      isArchived: true,
      reason: 'manual_inactive',
      archivedStudioSlugs,
    };
  }

  if (studioIsArchived) {
    return {
      isArchived: true,
      reason: 'studio_archived',
      archivedStudioSlugs,
    };
  }

  return {
    isArchived: false,
    reason: 'active',
    archivedStudioSlugs: [],
  };
}
