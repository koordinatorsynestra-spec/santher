/**
 * Pure session & RBAC route guard utilities (zero React/Next/Supabase runtime imports).
 * Safe to use in Edge Middleware, Node API routes, browser watchers, and unit tests.
 */

import { normalizeStudioSlug } from '@/lib/rbac-scope';

export type RumahUsahaUnitId = 'santer';

const VALID_RUMAH_USAHA_UNITS = new Set<RumahUsahaUnitId>(['santer']);

export const RUMAH_USAHA_STUDIO_SLUGS: Record<
  RumahUsahaUnitId,
  readonly string[]
> = {
  santer: ['synestra', 'imajiro', 'clove', 'graviora'],
};

const ALL_RUMAH_USAHA_STUDIO_SLUGS: readonly string[] = [
  ...RUMAH_USAHA_STUDIO_SLUGS.santer,
];

export function normalizeHouseholdAccess(
  access?: readonly string[] | null
): RumahUsahaUnitId[] {
  if (!Array.isArray(access)) return [];
  const unique = new Set<RumahUsahaUnitId>();
  for (const item of access) {
    const clean = String(item ?? '').trim().toLowerCase() as RumahUsahaUnitId;
    if (VALID_RUMAH_USAHA_UNITS.has(clean)) {
      unique.add(clean);
    }
  }
  return Array.from(unique);
}

export function getEffectiveHouseholdUnits(
  tier: number,
  studioIds?: readonly string[] | null,
  householdAccess?: readonly string[] | null
): RumahUsahaUnitId[] {
  if (tier === 1) return ['santer'];
  if (Array.isArray(householdAccess)) {
    return normalizeHouseholdAccess(householdAccess);
  }
  if (tier === 2) {
    const studios = (studioIds ?? []).map((s) => normalizeStudioSlug(String(s ?? '')));
    if (
      studios.includes('synestra') ||
      studios.includes('imajiro') ||
      studios.includes('clove') ||
      studios.includes('graviora')
    ) {
      return ['santer'];
    }
    return [];
  }
  return [];
}

/**
 * Checks whether a user can access Inventaris Studio:
 * - Tier 1: always allowed (all 4 Santer units)
 * - Non-Tier-1: strictly requires non-empty `household_access`
 */
export function canAccessInventoryRoute(
  tier: number,
  studioIds?: readonly string[] | null,
  householdAccess?: readonly string[] | null
): boolean {
  if (tier === 1) return true;
  return getEffectiveHouseholdUnits(tier, studioIds, householdAccess).length > 0;
}

/**
 * Returns the exact studio slugs visible in Inventaris Studio for the viewer's
 * `household_access` (Tier 1 sees all 4 Santer units).
 */
export function getInventoryAllowedStudioSlugs(
  tier: number,
  studioIds?: readonly string[] | null,
  householdAccess?: readonly string[] | null
): string[] {
  if (tier === 1) return [...ALL_RUMAH_USAHA_STUDIO_SLUGS];
  const units = getEffectiveHouseholdUnits(tier, studioIds, householdAccess);
  const out: string[] = [];
  for (const unit of units) {
    for (const slug of RUMAH_USAHA_STUDIO_SLUGS[unit]) {
      if (!out.includes(slug)) out.push(slug);
    }
  }
  return out;
}

/**
 * Computes the exact most recent Monday 07:00:00.000 WIB (Asia/Jakarta, UTC+7)
 * cutoff timestamp as a UTC `Date`.
 *
 * Since WIB is fixed UTC+7 with no DST:
 *   Monday 07:00:00.000 WIB === Monday 00:00:00.000 UTC
 */
export function getLastMonday07WibUtc(now: Date = new Date()): Date {
  const utcDay = now.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysSinceMonday = (utcDay + 6) % 7; // Mon -> 0, Tue -> 1, ..., Sun -> 6
  const cutoffMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() - daysSinceMonday,
    0,
    0,
    0,
    0
  );
  return new Date(cutoffMs);
}

/**
 * Returns true if the user's last sign-in occurred strictly before the most recent
 * Monday 07:00:00 WIB cutoff (or if `lastSignInAt` is missing/invalid).
 */
export function isSessionExpiredByWeeklyReset(
  lastSignInAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastSignInAt) return true;
  const signInMs = Date.parse(lastSignInAt);
  if (Number.isNaN(signInMs)) return true;
  const cutoffMs = getLastMonday07WibUtc(now).getTime();
  return signInMs < cutoffMs;
}

/**
 * Returns true if Super Admin revoked the user's session at or after `lastSignInAt`.
 */
export function isSessionRevoked(
  lastSignInAt: string | null | undefined,
  sessionRevokedAt?: string | null
): boolean {
  if (!sessionRevokedAt) return false;
  const revokedMs = Date.parse(sessionRevokedAt);
  if (Number.isNaN(revokedMs)) return false;
  if (!lastSignInAt) return true;
  const signInMs = Date.parse(lastSignInAt);
  if (Number.isNaN(signInMs)) return true;
  return signInMs <= revokedMs;
}

const TIER_2_3_BLOCKED_PREFIXES = [
  '/dashboard/leaderboard',
  '/dashboard/overview',
  '/dashboard/finance/household',
  '/dashboard/reports',
  '/dashboard/admin',
] as const;

const TIER_4_BASE_ALLOWED_PREFIXES = [
  '/dashboard/ops/daily',
  '/dashboard/ops/weekly',
  '/dashboard/finance/weekly',
  '/dashboard/ops/sop',
] as const;

const TIER_4_PIC_KEUANGAN_ALLOWED_PREFIXES = [
  '/dashboard/finance/equity',
  '/dashboard/finance/forecasting',
  '/dashboard/finance/calendar',
  '/dashboard/finance/payslip',
  '/dashboard/finance/payroll',
  '/dashboard/ops/monthly',
  '/dashboard/finance/monthly',
] as const;

function normalizePath(pathname: string): string {
  if (!pathname) return '/';
  const trimmed = pathname.trim();
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function getDefaultDashboardRoute(tier: number): string {
  return tier === 1 ? '/dashboard/overview' : '/dashboard/ops/daily';
}

/**
 * Checks whether a user can access the Financial Rumah Tangga route (`/dashboard/rumah-usaha/santer`):
 * - Tier 1: allowed
 * - When `householdAccess` array is provided (from public.users.household_access):
 *   strictly checks `normalizeHouseholdAccess(householdAccess).includes('santer')` across ALL tiers.
 * - Legacy fallback when `householdAccess === undefined`: Tier 2 Santer unit scope check.
 */
export function canAccessRumahUsahaUnit(
  unit: string,
  tier: number,
  studioIds?: readonly string[] | null,
  householdAccess?: readonly string[] | null
): boolean {
  const normalizedUnit = (unit ?? '').trim().toLowerCase() as RumahUsahaUnitId;
  if (!VALID_RUMAH_USAHA_UNITS.has(normalizedUnit)) {
    return false;
  }
  if (tier === 1) {
    return true;
  }
  if (Array.isArray(householdAccess)) {
    return normalizeHouseholdAccess(householdAccess).includes(normalizedUnit);
  }
  return false;
}

/**
 * Enforces Santer Workspace's 4-Tier + PIC Keuangan + Rumah Tangga + Management Hub route access matrix.
 */
export function isRouteAllowedForUser(
  pathname: string,
  tier: number,
  financeStudioIds?: readonly string[] | null,
  studioIds?: readonly string[] | null,
  householdAccess?: readonly string[] | null
): boolean {
  const path = normalizePath(pathname);
  if (!matchesPrefix(path, '/dashboard')) {
    return true;
  }

  // Tier 1 (Super Admin): full access to all /dashboard/** routes.
  if (tier === 1) {
    return true;
  }

  // Info & Dokumen (Management Hub) & Renstra: strictly Tier 1, Tier 2, and Tier 3 (blocked for Tier 4)
  if (
    matchesPrefix(path, '/dashboard/ops/hub') ||
    matchesPrefix(path, '/dashboard/ops/renstra') ||
    matchesPrefix(path, '/dashboard/rnd')
  ) {
    return tier >= 1 && tier <= 3;
  }

  // Financial Rumah Tangga: Tier 1 OR explicit public.users.household_access
  if (matchesPrefix(path, '/dashboard/rumah-usaha')) {
    const unit = path.slice('/dashboard/rumah-usaha'.length).replace(/^\/+/, '').split('/')[0] ?? '';
    if (!unit) return false;
    return canAccessRumahUsahaUnit(unit, tier, studioIds, householdAccess);
  }

  // Inventaris Studio: strictly Tier 1 OR household_access holders
  if (matchesPrefix(path, '/dashboard/finance/inventory')) {
    return canAccessInventoryRoute(tier, studioIds, householdAccess);
  }

  // Tier 2 (Manajemen / Kepala Unit) & Tier 3 (Koordinator / Second Line / PM)
  if (tier === 2 || tier === 3) {
    if (path === '/dashboard') return false;
    return !TIER_2_3_BLOCKED_PREFIXES.some((blocked) =>
      matchesPrefix(path, blocked)
    );
  }

  // Tier 4 (Admin + optional PIC Keuangan Dual-Role Exception)
  if (tier === 4) {
    if (
      TIER_4_BASE_ALLOWED_PREFIXES.some((allowed) =>
        matchesPrefix(path, allowed)
      )
    ) {
      return true;
    }

    const hasFinanceScope =
      Array.isArray(financeStudioIds) && financeStudioIds.length > 0;
    if (hasFinanceScope) {
      // Exact match for Financial Forecasting page at /dashboard/finance (never /dashboard/finance/household)
      if (path === '/dashboard/finance') {
        return true;
      }
      if (
        TIER_4_PIC_KEUANGAN_ALLOWED_PREFIXES.some((allowed) =>
          matchesPrefix(path, allowed)
        )
      ) {
        return true;
      }
    }

    return false;
  }

  return false;
}
