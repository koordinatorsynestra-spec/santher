// ============================================================================
// SANTER WORKSPACE — EXECUTIVE OVERVIEW LIVE HR & PAYROLL CPM SYNC HELPERS
// Pure TypeScript · Zero React / Next / Supabase runtime imports · Shared across
// Executive Overview UI & Automated Vitest Regression Suites.
// ============================================================================

import { roundIdr } from './finance-engine';
import { isMemberOfStudio, normalizeStudioSlug } from './rbac-scope';

export interface OverviewHrMemberLike {
  id?: string | null;
  full_name?: string | null;
  email?: string | null;
  role_label?: string | null;
  division?: string | null;
  tier?: number | null;
  is_active?: boolean | null;
  studio_ids?: string[] | null;
  assigned_account_ids?: string[] | null;
}

export interface OverviewPayrollSummaryEntry {
  studioKey: string;
  cpmIdr: number;
  koordinatorName: string;
  source: 'database' | 'seed';
}

function cleanCoordinatorName(raw?: string | null): string {
  const trimmed = sanitizeCoordinatorDisplayName(raw);
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed.toLowerCase() === 'belum ditentukan') {
    return '';
  }
  return trimmed;
}

/**
 * Cleans an accidental leading/trailing quote or punctuation artifact from a
 * coordinator/PIC display name (e.g. `Aqila Nofal'` -> `Aqila Nofal`,
 * `"Dewansyah Putra",` -> `Dewansyah Putra`) and collapses repeated whitespace.
 */
export function sanitizeCoordinatorDisplayName(raw?: string | null): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\s+/g, ' ')
    .replace(/^[\s'"`\u2018\u2019\u201C\u201D.,;:]+/, '')
    .replace(/[\s'"`\u2018\u2019\u201C\u201D.,;:]+$/, '')
    .trim();
}

/**
 * Formats the Dynamic Island "Saved" label without ever duplicating the `WIB`
 * suffix (`00:40` -> `Saved · 00:40 WIB`, `00:40 WIB` -> `Saved · 00:40 WIB`).
 */
export function formatSavedWibLabel(timestamp?: string | null): string {
  const base = (timestamp ?? '')
    .trim()
    .replace(/(\s*WIB)+\s*$/i, '')
    .trim();
  if (!base) return 'Saved';
  return `Saved · ${base} WIB`;
}

function isCoordinatorRoleLabel(roleLabel?: string | null, division?: string | null): boolean {
  const combined = `${roleLabel ?? ''} ${division ?? ''}`.trim().toLowerCase();
  if (!combined) return false;
  if (/(pendamping|secondline|magang|intern|freelance)/i.test(combined)) {
    return false;
  }
  return /(koordinator|coordinator|kepala studio|lead studio)/i.test(combined);
}

export interface StudioDisplayMetaLike {
  id?: string | null;
  slug?: string | null;
  name?: string | null;
  coordinator?: string | null;
  pic?: string | null;
  unitType?: string | null;
  logoUrl?: string | null;
  niche?: string | null;
  activeMarkets?: readonly string[] | null;
}

export function normalizeStudioAliasSlug(raw: string): string {
  return normalizeStudioSlug(raw);
}

/**
 * Resolves a live `studioProfiles` entry by exact key, canonical slug, or alias.
 */
export function resolveStudioDisplayProfile<T extends StudioDisplayMetaLike>(
  studioProfiles: Record<string, T> | null | undefined,
  studioId: string
): T | null {
  if (!studioProfiles) return null;
  const direct = studioProfiles[studioId];
  if (direct) return direct;
  const targetSlug = normalizeStudioAliasSlug(studioId);
  for (const [key, profile] of Object.entries(studioProfiles)) {
    if (!profile) continue;
    if (
      normalizeStudioAliasSlug(key) === targetSlug ||
      (profile.slug && normalizeStudioAliasSlug(profile.slug) === targetSlug) ||
      (profile.id && normalizeStudioAliasSlug(profile.id) === targetSlug) ||
      (profile.name && normalizeStudioAliasSlug(profile.name) === targetSlug)
    ) {
      return profile;
    }
  }
  return null;
}

function lookupStudioProfileCoordinator(
  studioProfiles: Record<string, { coordinator?: string | null; pic?: string | null; slug?: string | null; id?: string | null; name?: string | null }> | null | undefined,
  studioId: string
): string {
  const profile = resolveStudioDisplayProfile(studioProfiles, studioId);
  if (!profile) return '';
  return cleanCoordinatorName(profile.coordinator ?? profile.pic);
}

function isLegacyGravioraBaharName(name?: string | null): boolean {
  const low = cleanCoordinatorName(name).toLowerCase();
  return low === 'bahar sukoco' || low === 'bahar';
}

/**
 * Resolves a studio's Koordinator / PIC name with **Administrasi Studio & Project
 * (`public.studios.coordinator_name`) as the single source of truth**:
 * 1. `adminCoordinator` (live `studio.pic` from the unified studios store) or
 *    `studioProfiles[studioId].coordinator` (hydrated from `public.studios.coordinator_name`)
 *    — ALWAYS wins whenever non-empty (except Graviora legacy `'Bahar Sukoco'` / blank,
 *    which resolves to official Graviora Koordinator `'Fendi Ardha'`).
 * 2. ONLY if Administrasi Studio PIC is blank: live active HR Koordinator strictly scoped
 *    to a SINGLE home studio (never Tier 1/2 multi-studio roles, never Pendamping/Secondline).
 * 3. Reconciled Payroll Database `koordinatorName`.
 * 4. `fallbackCoordinator` or `'-'`.
 *
 * Payroll DB items (e.g. a Pendamping fee) and multi-studio HR roles can
 * therefore NEVER overwrite the explicit PIC configured by Super Admin.
 */
export function resolveLiveStudioCoordinator(params: {
  studioId: string;
  adminCoordinator?: string | null;
  hrUsers?: readonly OverviewHrMemberLike[] | null;
  payrollCoordinatorName?: string | null;
  studioProfiles?: Record<string, { coordinator?: string | null; pic?: string | null }> | null;
  fallbackCoordinator?: string | null;
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>;
}): string {
  const slug = normalizeStudioSlug(params.studioId);
  const isGraviora = slug === 'graviora';

  // 1. Administrasi Studio & Project (public.studios.coordinator_name) — Priority #1
  const fromAdmin = cleanCoordinatorName(params.adminCoordinator);
  if (fromAdmin) {
    if (isGraviora && isLegacyGravioraBaharName(fromAdmin)) {
      return 'Fendi Ardha';
    }
    return fromAdmin;
  }
  const fromProfile = lookupStudioProfileCoordinator(
    params.studioProfiles,
    params.studioId
  );
  if (fromProfile) {
    if (isGraviora && isLegacyGravioraBaharName(fromProfile)) {
      return 'Fendi Ardha';
    }
    return fromProfile;
  }

  // Official Graviora Koordinator when Administrasi Studio PIC is empty or legacy Bahar Sukoco
  if (isGraviora) {
    return 'Fendi Ardha';
  }

  const hrList = Array.isArray(params.hrUsers) ? params.hrUsers : [];

  // 2. Live HR Koordinator strictly scoped to a single home studio
  const singleHomeMembers = hrList.filter((u) => {
    if (!u || u.is_active === false) return false;
    if (!cleanCoordinatorName(u.full_name)) return false;
    const tier = Number(u.tier);
    if (tier === 1 || tier === 2) return false;
    if (/(pendamping|secondline)/i.test(`${u.role_label ?? ''} ${u.division ?? ''}`)) {
      return false;
    }
    const homeSlugs = Array.from(
      new Set(
        (u.studio_ids ?? [])
          .map((sid: unknown) => normalizeStudioSlug(String(sid ?? '')))
          .filter(Boolean)
      )
    );
    if (homeSlugs.length !== 1 || homeSlugs[0] !== slug) return false;
    return isMemberOfStudio(
      {
        id: u.id ?? undefined,
        email: u.email,
        tier: u.tier,
        studio_ids: u.studio_ids ?? [],
        assigned_account_ids: u.assigned_account_ids ?? [],
      },
      slug,
      params.accountStudioMap
    );
  });

  const tier3Coord = singleHomeMembers.find(
    (u) => Number(u.tier) === 3 && isCoordinatorRoleLabel(u.role_label, u.division)
  );
  const explicitCoord =
    tier3Coord ??
    singleHomeMembers.find((u) => isCoordinatorRoleLabel(u.role_label, u.division));
  if (explicitCoord?.full_name) {
    const clean = cleanCoordinatorName(explicitCoord.full_name);
    if (clean) return clean;
  }

  // 3. Reconciled Payroll Database Koordinator
  const fromPayroll = cleanCoordinatorName(params.payrollCoordinatorName);
  if (fromPayroll) return fromPayroll;

  // 4. Fallback
  const fallback = cleanCoordinatorName(params.fallbackCoordinator);
  return fallback || '-';
}

/**
 * Resolves a studio's authoritative monthly CPM (Beban FF Bulanan) in IDR for Executive Overview:
 * - If live FF `expenseGroups` for the active month has non-zero total (`recordCpmIdr > 0`),
 *   use it directly (authoritative monthly FF actuals).
 * - Otherwise (e.g. fresh open month like `2026-12` where `ff_items` hasn't been synced yet),
 *   fall back seamlessly to the studio's live Payroll Database recurring monthly total (`payrollFallbackCpmIdr`),
 *   preventing misleading `Rp 0` rows in Overview.
 */
export function resolveOverviewStudioCpmIdr(params: {
  recordCpmIdr: number;
  payrollFallbackCpmIdr?: number | null;
}): number {
  const liveFF = Math.max(0, roundIdr(params.recordCpmIdr));
  if (liveFF > 0) return liveFF;
  const payrollFallback = Math.max(0, roundIdr(params.payrollFallbackCpmIdr ?? 0));
  return payrollFallback;
}

/**
 * Looks up a studio's payroll summary entry from the `/api/payroll-database?studioId=ALL`
 * response map by exact key or canonical studio slug.
 */
export function lookupOverviewPayrollSummary(
  summaries: Record<string, OverviewPayrollSummaryEntry> | null | undefined,
  studioId: string
): OverviewPayrollSummaryEntry | null {
  if (!summaries) return null;
  const direct = summaries[studioId];
  if (direct) return direct;
  const slug = normalizeStudioSlug(studioId);
  if (summaries[slug]) return summaries[slug];
  return null;
}
