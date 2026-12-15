// ============================================================================
// SANTER WORKSPACE — SHARED RBAC SCOPE & HOME STUDIO MEMBERSHIP HELPERS
// Pure TypeScript · Zero React / 'use client' imports · Used by API, UI & Tests
// ============================================================================

export const CANONICAL_STUDIO_SLUGS = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

export type CanonicalStudioSlug = (typeof CANONICAL_STUDIO_SLUGS)[number];

export const UNMATCHED_ACCOUNT_ID = '__unmatched_account__';
export const UNMATCHED_ACCOUNT_LABEL = 'Akun Tidak Dikenal';

const STUDIO_ALIAS_MAP: Readonly<Record<string, CanonicalStudioSlug>> = {
  synestra: 'synestra',
  'synestra studio': 'synestra',
  'synestra-studio': 'synestra',
  imajiro: 'imajiro',
  'imajiro studio': 'imajiro',
  'imajiro-studio': 'imajiro',
  clove: 'clove',
  'clove studio': 'clove',
  'clove-studio': 'clove',
  graviora: 'graviora',
  'project graviora': 'graviora',
  'project-graviora': 'graviora',
  'graviora project': 'graviora',
  'graviora-project': 'graviora',
};

export function normalizeCanonicalStudioSlug(
  raw: string | null | undefined
): CanonicalStudioSlug | null {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!clean) return null;
  return STUDIO_ALIAS_MAP[clean] ?? null;
}

export function expandCanonicalStudioDbAliases(
  studioSlugOrId: string | null | undefined
): string[] {
  const canonical = normalizeCanonicalStudioSlug(studioSlugOrId);
  if (!canonical) return [];
  return [canonical];
}

export function normalizeStudioSlug(raw: string): string {
  const clean = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return '';
  return STUDIO_ALIAS_MAP[clean] ?? clean;
}

export function normalizeStudioSlugList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((v) => normalizeStudioSlug(String(v ?? '')))
        .filter(Boolean)
    )
  );
}

/**
 * Operational home-studio assignments for dual-role Santer Tier 1 Super Admins
 * who also actively lead an individual unit (e.g. Fendi Ardha -> Graviora,
 * Aqila Nofal Aflakhi -> Synestra), keeping them out of unrelated units' TIM KERJA.
 */
const DUAL_ROLE_HOME_STUDIO_BY_EMAIL: Record<string, readonly string[]> = {
  'tanyafendiardha@gmail.com': ['graviora'],
  'aqilanaufal45@gmail.com': ['synestra'],
};

export interface MemberScopeInput {
  id?: string | null;
  email?: string | null;
  tier?: number | null;
  isCustomTier?: number | null;
  studio_ids?: readonly string[] | null;
  allowedStudios?: readonly string[] | null;
  studioSlugs?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  financeSlugs?: readonly string[] | null;
  assigned_account_ids?: readonly string[] | null;
  assignedAccounts?: readonly string[] | null;
}

function getOperationalScopeSlugs(user: MemberScopeInput): string[] {
  return normalizeStudioSlugList(
    user.studio_ids ?? user.allowedStudios ?? user.studioSlugs ?? []
  );
}

function deriveStudiosFromAssignedAccounts(
  user: MemberScopeInput,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): string[] {
  const assigned = user.assigned_account_ids ?? user.assignedAccounts ?? [];
  if (!Array.isArray(assigned) || assigned.length === 0 || !accountStudioMap) {
    return [];
  }
  const out: string[] = [];
  for (const accId of assigned) {
    const key = String(accId ?? '').trim();
    if (!key) continue;
    const rawStudio =
      accountStudioMap instanceof Map
        ? accountStudioMap.get(key)
        : (accountStudioMap as Record<string, string>)[key];
    if (!rawStudio) continue;
    const slug = normalizeStudioSlug(rawStudio);
    if (slug && !out.includes(slug)) {
      out.push(slug);
    }
  }
  return out;
}

/**
 * Single source of truth for a person's ACTUAL operational home studio(s):
 * - Tier 1 Super Admins & Tier 2 Manajemen / Kepala Unit: explicit dual-role home studio
 *   (or assigned_account_ids studios; [] if pure global leader).
 * - Tier 3 & Tier 4: real operational studio_ids (dedicated Finance PICs have [] so they never leak).
 */
export function getMemberHomeStudios(
  user: MemberScopeInput | null | undefined,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): string[] {
  if (!user) return [];
  const emailLow = (user.email ?? '').trim().toLowerCase();
  const tier = Number(user.tier ?? user.isCustomTier ?? 4);

  if (emailLow && emailLow in DUAL_ROLE_HOME_STUDIO_BY_EMAIL) {
    return [...DUAL_ROLE_HOME_STUDIO_BY_EMAIL[emailLow]];
  }

  if (tier === 1 || tier === 2) {
    return deriveStudiosFromAssignedAccounts(user, accountStudioMap);
  }

  return getOperationalScopeSlugs(user);
}

export function isMemberOfStudio(
  user: MemberScopeInput | null | undefined,
  studioIdOrSlug: string,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): boolean {
  const targetSlug = normalizeStudioSlug(studioIdOrSlug);
  if (!targetSlug) return false;
  return getMemberHomeStudios(user, accountStudioMap).includes(targetSlug);
}

export {
  canTier4UseInvoiceOnlyMode,
  getViewerAccessibleLtkAccounts,
  isLtkAccount,
  isTier4InvoiceOnlyMode,
  viewerHasFinanceAccess,
} from './ltk-invoice-utils';

/**
 * Determines whether a user may access `/dashboard/finance/payslip`:
 * - Tier 1, 2, 3: allowed (full Slip Gaji & Invoice)
 * - Tier 4 with `finance_studio_ids`: allowed (PIC Keuangan full access)
 * - Tier 4 without `finance_studio_ids`: allowed ONLY in Invoice-Only Mode when
 *   assigned to at least one LTK account (`isLtkAccount`). Non-LTK Tier 4 stays blocked.
 */
export function canUserAccessPayslipOrInvoiceRoute(
  viewer: MemberScopeInput | null | undefined,
  studioAccounts: ReadonlyArray<{ id?: string | null; name?: string | null; platform?: string | null }>
): { allowed: boolean; isInvoiceOnlyMode: boolean } {
  if (!viewer) return { allowed: false, isInvoiceOnlyMode: false };
  const tier = Number(viewer.tier ?? viewer.isCustomTier ?? 4);
  if (tier >= 1 && tier <= 3) {
    return { allowed: true, isInvoiceOnlyMode: false };
  }
  const hasFinance =
    Array.isArray(viewer.finance_studio_ids ?? viewer.financeSlugs) &&
    (viewer.finance_studio_ids ?? viewer.financeSlugs ?? []).length > 0;
  if (hasFinance) {
    return { allowed: true, isInvoiceOnlyMode: false };
  }
  const assigned = (
    viewer.assigned_account_ids ??
    viewer.assignedAccounts ??
    []
  )
    .map((x) => String(x ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (assigned.length === 0) {
    return { allowed: false, isInvoiceOnlyMode: true };
  }
  const assignedSet = new Set(assigned);
  const hasAssignedLtk = studioAccounts.some((acc) => {
    const platLow = (acc.platform ?? '').trim().toLowerCase();
    const nameStr = (acc.name ?? '').trim();
    const isLtk = platLow.includes('ltk') || /\bltk\b/i.test(nameStr);
    if (!isLtk) return false;
    const idLow = (acc.id ?? '').trim().toLowerCase();
    const nameLow = nameStr.toLowerCase();
    return (
      (Boolean(idLow) && assignedSet.has(idLow)) ||
      (Boolean(nameLow) && assignedSet.has(nameLow))
    );
  });
  return { allowed: hasAssignedLtk, isInvoiceOnlyMode: true };
}

/**
 * Determines whether `viewer` may see `member` inside HR & Database.
 * - Tier 1: sees all active real personnel globally.
 * - Self: always visible.
 * - Tier 2 (Manajemen / Kepala Unit): sees ONLY members whose home studio(s) overlap viewer's operational scope.
 * - Tier 3 (Koordinator / Second Line / PM) & Tier 4 (Admin / Talent):
 *   sees ONLY members whose home studio(s) overlap viewer's operational studio_ids.
 */
export function canViewerSeeHrMember(
  viewer: MemberScopeInput | null | undefined,
  member: MemberScopeInput | null | undefined,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): boolean {
  if (!viewer || !member) return false;

  const viewerTier = Number(viewer.tier ?? viewer.isCustomTier ?? 4);
  if (viewerTier === 1) return true;

  const viewerId = (viewer.id ?? '').trim();
  const memberId = (member.id ?? '').trim();
  if (viewerId && memberId && viewerId === memberId) return true;

  const viewerEmail = (viewer.email ?? '').trim().toLowerCase();
  const memberEmail = (member.email ?? '').trim().toLowerCase();
  if (viewerEmail && memberEmail && viewerEmail === memberEmail) return true;

  const viewerOpStudios = new Set(getOperationalScopeSlugs(viewer));
  if (viewerOpStudios.size === 0) return false;

  const memberHomeStudios = getMemberHomeStudios(member, accountStudioMap);
  if (memberHomeStudios.length === 0) return false;

  return memberHomeStudios.some((slug) => viewerOpStudios.has(slug));
}
