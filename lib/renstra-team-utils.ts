// ============================================================================
// SANTER WORKSPACE — RENSTRA LIVE HR TEAM ROSTER BUILDER
// Pure TypeScript · Zero React / Supabase runtime imports · Shared by UI & Tests
//
// Builds the authoritative Tim Kerja roster for a studio in Renstra directly from:
//   1. Live operational login staff (`/api/hr/members`) scoped strictly via
//      `getMemberHomeStudios(user, accountStudioMap)` (ZERO Tier 1/2 leakage).
//   2. Live non-login production talents & staff (`/api/hr/talents?studioId=<slug>`).
//
// Strict Guardrails:
//   - Excludes ALL Pendamping rows (case-insensitive match on role_label / division).
//   - Excludes inactive rows (`is_active === false`).
//   - Excludes marketplace account names (never mistakes shop handles for humans).
//   - Deduplicates cleanly by normalized name & id.
//   - Orders deterministically: Koordinator -> Second Line -> Admin -> Probation -> Talent Produksi.
// ============================================================================

import { getMemberHomeStudios, normalizeStudioSlug } from './rbac-scope';
import { getStudioMemberSortRank, readDisplayOrder } from './hr-roster-utils';

export type RenstraTeamGroup =
  | 'Koordinator'
  | 'Second Line'
  | 'Admin'
  | 'Probation'
  | 'Talent Produksi';

export interface RenstraHrMemberInput {
  id: string;
  email?: string | null;
  full_name?: string | null;
  name?: string | null;
  role_label?: string | null;
  roleLabel?: string | null;
  division?: string | null;
  tier?: number | null;
  studio_ids?: readonly string[] | null;
  studioSlugs?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  financeSlugs?: readonly string[] | null;
  assigned_account_ids?: readonly string[] | null;
  assignedAccountIds?: readonly string[] | null;
  avatar_url?: string | null;
  avatarUrl?: string | null;
  is_active?: boolean;
  isActive?: boolean;
  displayOrder?: number | null;
  hr_meta?: { display_order?: number | null } | null;
}

export interface RenstraHrTalentInput {
  id: string;
  studio_id: string;
  studio_slug?: string | null;
  full_name: string;
  role_label?: string | null;
  division?: string | null;
  avatar_url?: string | null;
  is_active?: boolean;
  displayOrder?: number | null;
  hr_meta?: { display_order?: number | null } | null;
}

export interface RenstraTeamMember {
  id: string;
  source: 'user' | 'talent';
  name: string;
  email?: string;
  role: string;
  division?: string;
  group: RenstraTeamGroup;
  rank: number;
  isPic: boolean;
  avatarUrl: string | null;
  displayOrder: number | null;
}

const KNOWN_MARKETPLACE_BRANDS = new Set([
  'ravier',
  'pipi',
  'pipipetals',
  'tasyakura',
  'nagi',
  'ren',
  'jobbusikeru',
  'minttara',
  'greenvielle',
  'viora',
  'mikeru',
]);

export function isPendampingRole(
  roleLabel?: string | null,
  division?: string | null
): boolean {
  const combined = `${roleLabel ?? ''} ${division ?? ''}`.trim().toLowerCase();
  return /\bpendamping\b/.test(combined);
}

function normalizeNameKey(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveGroupFromRank(rank: number): RenstraTeamGroup {
  if (rank === 0) return 'Koordinator';
  if (rank === 1) return 'Second Line';
  if (rank === 2) return 'Admin';
  if (rank === 3) return 'Probation';
  return 'Talent Produksi';
}

function resolveTalentRank(
  roleLabel?: string | null,
  division?: string | null
): number {
  const combined = `${roleLabel ?? ''} ${division ?? ''}`.trim().toLowerCase();
  if (
    combined.includes('probation') ||
    combined.includes('intern') ||
    combined.includes('magang') ||
    combined.includes('trainee')
  ) {
    return 3;
  }
  if (
    combined.includes('koordinator') ||
    combined.includes('koor') ||
    combined.includes('kepala')
  ) {
    return 0;
  }
  if (
    combined.includes('second line') ||
    combined.includes('secondline') ||
    /\bpm\b/.test(combined) ||
    combined.includes('project manager') ||
    combined.includes('art director') ||
    combined.includes('lead')
  ) {
    return 1;
  }
  if (combined.includes('admin')) {
    return 2;
  }
  return 4;
}

function buildAccountBlacklist(
  accountNames?: readonly string[]
): Set<string> {
  const set = new Set<string>(KNOWN_MARKETPLACE_BRANDS);
  const addCandidate = (candidate?: string | null) => {
    const raw = (candidate ?? '').trim().toLowerCase();
    if (!raw) return;
    set.add(raw);
    const normalized = normalizeNameKey(raw);
    if (normalized) set.add(normalized);
  };

  for (const rawName of accountNames ?? []) {
    const raw = (rawName ?? '').trim().toLowerCase();
    if (!raw) continue;
    addCandidate(raw);
    const beforeSlash = raw.split('/')[0]?.trim();
    addCandidate(beforeSlash);
    const beforeParen = raw.split('(')[0]?.trim();
    addCandidate(beforeParen);
    const beforeSeparator = raw.split(/\s+[-–—·|]\s+/)[0]?.trim();
    addCandidate(beforeSeparator);
    for (const parenMatch of Array.from(raw.matchAll(/\(([^()]+)\)/g))) {
      addCandidate(parenMatch[1]);
    }
  }
  return set;
}

/**
 * Merges live `/api/hr/members` + live `/api/hr/talents` for a single studio into
 * a strictly deduplicated, Pendamping-free, marketplace-free, role-ordered Renstra Tim Kerja roster.
 */
export function buildRenstraTeamRosterFromHr(params: {
  studioSlug: string;
  members: readonly RenstraHrMemberInput[];
  talents: readonly RenstraHrTalentInput[];
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>;
  accountNamesBlacklist?: readonly string[];
}): RenstraTeamMember[] {
  const targetSlug = normalizeStudioSlug(params.studioSlug);
  if (!targetSlug) return [];

  const blacklist = buildAccountBlacklist(params.accountNamesBlacklist);
  const seenIds = new Set<string>();
  const seenNameKeys = new Set<string>();
  const roster: RenstraTeamMember[] = [];

  // 1. Active operational login staff strictly in their home studio via getMemberHomeStudios
  for (const m of params.members ?? []) {
    if (m.is_active === false || m.isActive === false) continue;
    const roleLabel = (m.role_label ?? m.roleLabel ?? '').trim();
    const division = (m.division ?? '').trim();
    if (isPendampingRole(roleLabel, division)) continue;

    const homeStudios = getMemberHomeStudios(
      {
        id: m.id,
        email: m.email,
        tier: m.tier,
        studio_ids: m.studio_ids ?? m.studioSlugs ?? [],
        assigned_account_ids: m.assigned_account_ids ?? m.assignedAccountIds ?? [],
      },
      params.accountStudioMap
    );
    if (!homeStudios.includes(targetSlug)) continue;

    const fullName = (m.full_name ?? m.name ?? '').trim();
    const nameKey = normalizeNameKey(fullName);
    if (!fullName || !nameKey || blacklist.has(nameKey) || blacklist.has(fullName.toLowerCase())) {
      continue;
    }
    const uid = (m.id ?? '').trim();
    if ((uid && seenIds.has(uid)) || seenNameKeys.has(nameKey)) continue;
    if (uid) seenIds.add(uid);
    seenNameKeys.add(nameKey);

    const rank = getStudioMemberSortRank({
      id: m.id,
      email: m.email,
      full_name: fullName,
      role_label: roleLabel,
      division,
      tier: m.tier,
    });
    const group = resolveGroupFromRank(rank);
    const avatarRaw = (m.avatar_url ?? m.avatarUrl ?? '').trim();

    roster.push({
      id: uid || `user-${nameKey}`,
      source: 'user',
      name: fullName,
      email: (m.email ?? '').trim().toLowerCase() || undefined,
      role: roleLabel || group,
      division: division || undefined,
      group,
      rank,
      isPic: rank === 0,
      avatarUrl: avatarRaw || null,
      displayOrder: readDisplayOrder(m),
    });
  }

  // 2. Active non-login production talents & non-login staff from studio_talents
  for (const t of params.talents ?? []) {
    if (t.is_active === false) continue;
    const talentSlug = normalizeStudioSlug(t.studio_slug || t.studio_id);
    if (talentSlug !== targetSlug) continue;

    const roleLabel = (t.role_label ?? '').trim();
    const division = (t.division ?? '').trim();
    if (isPendampingRole(roleLabel, division)) continue;

    const fullName = (t.full_name ?? '').trim();
    const nameKey = normalizeNameKey(fullName);
    if (!fullName || !nameKey || blacklist.has(nameKey) || blacklist.has(fullName.toLowerCase())) {
      continue;
    }
    const tid = (t.id ?? '').trim();
    if ((tid && seenIds.has(tid)) || seenNameKeys.has(nameKey)) continue;
    if (tid) seenIds.add(tid);
    seenNameKeys.add(nameKey);

    const rank = resolveTalentRank(roleLabel, division);
    const group = resolveGroupFromRank(rank);
    const avatarRaw = (t.avatar_url ?? '').trim();

    roster.push({
      id: tid || `talent-${nameKey}`,
      source: 'talent',
      name: fullName,
      role: roleLabel || 'Talent Produksi',
      division: division || undefined,
      group,
      rank,
      isPic: rank === 0,
      avatarUrl: avatarRaw || null,
      displayOrder: readDisplayOrder(t),
    });
  }

  // Deterministic role hierarchy ordering:
  // Koordinator (0) -> Second Line (1) -> Admin (2) -> Probation (3) -> Talent Produksi (4)
  // Within the same rank, respect manual hr_meta.display_order first, then alphabetical name.
  return roster.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.displayOrder !== null && b.displayOrder !== null && a.displayOrder !== b.displayOrder) {
      return a.displayOrder - b.displayOrder;
    }
    if (a.displayOrder !== null && b.displayOrder === null) return -1;
    if (a.displayOrder === null && b.displayOrder !== null) return 1;
    return a.name.localeCompare(b.name);
  });
}
