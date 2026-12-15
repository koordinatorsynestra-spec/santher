// ============================================================================
// SANTER WORKSPACE — DETERMINISTIC HR ROSTER GROUPING, SORTING & REORDERING
// Pure TypeScript · Zero React / Supabase runtime imports · Shared by UI & Tests
//
// Enforces Strict 1-Person-1-Card Placement across the HR Database:
//   Section 1: Manajemen — Tier 1 Super Admins & Tier 2 Manajemen / Kepala Unit
//   Section 2: Tim Keuangan (Finance) — non-studio Finance PICs (studio_ids: [])
//   Section 3: Studio Sections — every remaining user in EXACTLY ONE primary
//     studio, merged directly with that studio's `studio_talents`.
//
// Default Studio Sort Order (when no manual `hr_meta.display_order` is saved):
//   0 = Koordinator / Kepala Studio
//   1 = Second Line / PM / Dev / Lead
//   2 = Admin / Staff
//   3 = Probation / Intern
//   4 = Talent / Artist Produksi
// ============================================================================

import { getMemberHomeStudios, normalizeStudioSlug } from './rbac-scope';
import {
  getHrMemberArchiveState,
  getHrTalentArchiveState,
  type StudioStatusSource,
} from './studio-archive-guard';

export interface HrMetaOrderLike {
  display_order?: number | null;
}

export interface HrPersonGroupInput {
  id: string;
  email?: string | null;
  name?: string | null;
  full_name?: string | null;
  roleLabel?: string | null;
  role_label?: string | null;
  division?: string | null;
  tier?: number | null;
  studioSlugs?: readonly string[] | null;
  studio_ids?: readonly string[] | null;
  financeSlugs?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  assignedAccountIds?: readonly string[] | null;
  assigned_account_ids?: readonly string[] | null;
  displayOrder?: number | null;
  hr_meta?: HrMetaOrderLike | null;
}

export interface HrTalentGroupInput {
  id: string;
  studio_id: string;
  studio_slug?: string | null;
  full_name: string;
  role_label?: string | null;
  division?: string | null;
  is_active?: boolean;
  displayOrder?: number | null;
  hr_meta?: HrMetaOrderLike | null;
}

export type HrStudioCardItem<
  P extends HrPersonGroupInput = HrPersonGroupInput,
  T extends HrTalentGroupInput = HrTalentGroupInput,
> =
  | {
      kind: 'member';
      id: string;
      member: P;
    }
  | {
      kind: 'talent';
      id: string;
      talent: T;
    };

export interface HrStudioGroupBucket<
  P extends HrPersonGroupInput = HrPersonGroupInput,
  T extends HrTalentGroupInput = HrTalentGroupInput,
> {
  studioSlug: string;
  members: P[];
  talents: T[];
  orderedCards: HrStudioCardItem<P, T>[];
  totalCount: number;
}

export interface HrDirectoryHierarchy<
  P extends HrPersonGroupInput = HrPersonGroupInput,
  T extends HrTalentGroupInput = HrTalentGroupInput,
> {
  executive: {
    topTier: P[];
    secondTier: P[];
    orderedMembers: P[];
    totalCount: number;
  };
  financeMembers: P[];
  studioGroups: HrStudioGroupBucket<P, T>[];
  uniqueMemberCount: number;
  uniqueTalentCount: number;
}

function getPersonName(p: HrPersonGroupInput): string {
  return (p.name ?? p.full_name ?? '').trim();
}

function getPersonEmail(p: HrPersonGroupInput): string {
  return (p.email ?? '').trim().toLowerCase();
}

function getPersonRole(p: HrPersonGroupInput): string {
  return (p.roleLabel ?? p.role_label ?? '').trim();
}

function getPersonDivision(p: HrPersonGroupInput): string {
  return (p.division ?? '').trim();
}

export function readDisplayOrder(
  item: { displayOrder?: number | null; hr_meta?: HrMetaOrderLike | null } | null | undefined
): number | null {
  if (!item) return null;
  const candidate =
    item.displayOrder !== undefined && item.displayOrder !== null
      ? item.displayOrder
      : item.hr_meta?.display_order;
  if (candidate === undefined || candidate === null || candidate === ('' as unknown)) {
    return null;
  }
  const n = Number(candidate);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.round(n));
}

function getPersonOperationalSlugs(p: HrPersonGroupInput): string[] {
  const raw = p.studioSlugs ?? p.studio_ids ?? [];
  const out: string[] = [];
  for (const item of raw) {
    const slug = normalizeStudioSlug(String(item ?? ''));
    if (slug && !out.includes(slug)) {
      out.push(slug);
    }
  }
  return out;
}

function getPersonFinanceSlugs(p: HrPersonGroupInput): string[] {
  const raw = p.financeSlugs ?? p.finance_studio_ids ?? [];
  const out: string[] = [];
  for (const item of raw) {
    const slug = normalizeStudioSlug(String(item ?? ''));
    if (slug && !out.includes(slug)) {
      out.push(slug);
    }
  }
  return out;
}

function matchesIdentityToken(
  p: HrPersonGroupInput,
  tokens: readonly string[]
): boolean {
  const nameWords = getPersonName(p)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const namePhrase = nameWords.join(' ');
  const emailLow = getPersonEmail(p);
  const emailLocal = emailLow.split('@')[0] ?? '';
  const emailParts = emailLocal.split(/[._-]+/).filter(Boolean);

  return tokens.some((rawTok) => {
    const cleanTok = rawTok.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!cleanTok) return false;
    if (cleanTok.includes(' ')) {
      return (
        namePhrase === cleanTok ||
        namePhrase.startsWith(`${cleanTok} `) ||
        namePhrase.endsWith(` ${cleanTok}`) ||
        namePhrase.includes(` ${cleanTok} `)
      );
    }
    return (
      nameWords.includes(cleanTok) ||
      (Boolean(emailLow) &&
        (emailLow === cleanTok ||
          emailLocal === cleanTok ||
          emailParts.includes(cleanTok)))
    );
  });
}

/**
 * Classifies Manajemen section membership strictly from database `tier`:
 * - `'top'`: Tier 1 Super Admin / Owner
 * - `'second'`: Tier 2 Manajemen / Kepala Unit
 * - `null`: Not in Manajemen (goes to Tim Keuangan or Primary Studio)
 */
export function getExecutiveTier(
  p: HrPersonGroupInput
): 'top' | 'second' | null {
  const tier = Number(p.tier ?? 4);
  if (tier === 1) return 'top';
  if (tier === 2) return 'second';
  return null;
}

/**
 * Legacy pinned primary studio hook — pure DB-driven in Santer Workspace (returns `null`).
 */
export function getPinnedPrimaryStudioSlug(
  _p: HrPersonGroupInput
): string | null {
  return null;
}

/**
 * Determines whether a non-management, non-pinned person belongs in Section 2
 * ("Tim Keuangan (Finance)") — i.e., Finance PICs with no operational home studio.
 */
export function isNonStudioFinancePerson(p: HrPersonGroupInput): boolean {
  if (getExecutiveTier(p) !== null) return false;
  if (getPinnedPrimaryStudioSlug(p) !== null) return false;

  const opSlugs = getPersonOperationalSlugs(p);
  if (opSlugs.length > 0) return false;

  const finSlugs = getPersonFinanceSlugs(p);
  const roleLow = getPersonRole(p).toLowerCase();
  const divLow = getPersonDivision(p).toLowerCase();
  return (
    finSlugs.length > 0 ||
    roleLow.includes('finance') ||
    roleLow.includes('keuangan') ||
    divLow.includes('finance') ||
    divLow.includes('keuangan')
  );
}

/**
 * Resolves the SINGLE canonical primary/home studio slug for an operational member.
 * Returns `null` for Tier 1 / Tier 2 Manajemen and non-studio Finance PICs.
 */
export function resolvePrimaryStudioSlug(
  p: HrPersonGroupInput,
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>
): string | null {
  if (getExecutiveTier(p) !== null) return null;

  const pinned = getPinnedPrimaryStudioSlug(p);
  if (pinned) return pinned;

  if (isNonStudioFinancePerson(p)) return null;

  const homeStudios = getMemberHomeStudios(
    {
      id: p.id,
      email: getPersonEmail(p),
      tier: p.tier,
      studioSlugs: getPersonOperationalSlugs(p),
      assignedAccounts: p.assignedAccountIds ?? p.assigned_account_ids ?? [],
    },
    accountStudioMap
  );
  const candidates =
    homeStudios.length > 0 ? homeStudios : getPersonOperationalSlugs(p);

  if (candidates.length > 1) {
    const roleAndDiv = `${getPersonRole(p)} ${getPersonDivision(p)}`.toLowerCase();
    const explicitMention = candidates.find((slug) => {
      const norm = normalizeStudioSlug(slug);
      if (!norm) return false;
      return roleAndDiv.includes(norm);
    });
    if (explicitMention) {
      return normalizeStudioSlug(explicitMention);
    }
  }

  if (candidates.length > 0) {
    return normalizeStudioSlug(candidates[0]);
  }

  return null;
}

/**
 * Strict default role-hierarchy sort rank inside every studio section
 * (used whenever manual `hr_meta.display_order` is not set):
 *   0 = Koordinator / Kepala Studio (ALWAYS leftmost, even over Tier 1 Dev / Second Line)
 *   1 = Second Line / PM / Dev / Lead
 *   2 = Admin / Staff
 *   3 = Probation / Intern / Magang / Trainee
 *   4 = Talent / Artist Produksi (handled on unified card comparator)
 */
export function getStudioMemberSortRank(p: HrPersonGroupInput): number {
  const roleLow = getPersonRole(p).toLowerCase();
  const divLow = getPersonDivision(p).toLowerCase();
  const combined = `${roleLow} ${divLow}`;

  // Rank 3: Probation / Intern
  if (
    combined.includes('probation') ||
    combined.includes('intern') ||
    combined.includes('magang') ||
    combined.includes('trainee')
  ) {
    return 3;
  }

  // Rank 0: Explicit Koordinator / Kepala Studio ALWAYS wins leftmost slot
  if (
    roleLow.includes('koordinator') ||
    roleLow.includes('koor') ||
    roleLow.includes('kepala')
  ) {
    return 0;
  }

  // Rank 1: Explicit Second Line / PM / Dev / Lead / Art Director / Manajemen
  // Checked BEFORE tier===3 fallback so a Tier-3 Second Line stays rank 1 behind Koordinator!
  if (
    roleLow.includes('second line') ||
    roleLow.includes('secondline') ||
    /\bpm\b/.test(roleLow) ||
    roleLow.includes('project manager') ||
    roleLow.includes('dev') ||
    roleLow.includes('lead') ||
    roleLow.includes('art director') ||
    roleLow.includes('head') ||
    roleLow.includes('manajemen')
  ) {
    return 1;
  }

  // Rank 0 fallback: Tier 3 without explicit Second Line/Dev/Probation label is Koordinator
  if (Number(p.tier ?? 4) === 3) {
    return 0;
  }

  // Rank 2: Admin / Staff / Marketing / Finance / General
  return 2;
}

function compareByDisplayOrderThenDefault<T>(
  a: T,
  b: T,
  getOrder: (item: T) => number | null,
  defaultCompare: (x: T, y: T) => number
): number {
  const orderA = getOrder(a);
  const orderB = getOrder(b);
  if (orderA !== null && orderB !== null) {
    if (orderA !== orderB) return orderA - orderB;
    return defaultCompare(a, b);
  }
  if (orderA !== null) return -1;
  if (orderB !== null) return 1;
  return defaultCompare(a, b);
}

function compareStudioMembersDefault<P extends HrPersonGroupInput>(a: P, b: P): number {
  const rankDiff = getStudioMemberSortRank(a) - getStudioMemberSortRank(b);
  if (rankDiff !== 0) return rankDiff;
  return getPersonName(a).localeCompare(getPersonName(b));
}

function sortStudioMembers<P extends HrPersonGroupInput>(list: P[]): P[] {
  return [...list].sort((a, b) =>
    compareByDisplayOrderThenDefault(a, b, readDisplayOrder, compareStudioMembersDefault)
  );
}

function defaultManagementOrderOf(p: HrPersonGroupInput): number {
  const tier = Number(p.tier ?? 4);
  if (tier === 1) {
    if (matchesIdentityToken(p, ['fendi', 'tanyafendiardha', 'yufendi'])) return 0;
    if (matchesIdentityToken(p, ['aqila', 'nofal', 'aqilanaufal45'])) return 1;
    return 2;
  }
  if (tier === 2) return 3;
  return 4;
}

function sortManagementMembers<P extends HrPersonGroupInput>(list: P[]): P[] {
  return [...list].sort((a, b) =>
    compareByDisplayOrderThenDefault(a, b, readDisplayOrder, (x, y) => {
      const diff = defaultManagementOrderOf(x) - defaultManagementOrderOf(y);
      if (diff !== 0) return diff;
      return getPersonName(x).localeCompare(getPersonName(y));
    })
  );
}

function sortFinanceMembers<P extends HrPersonGroupInput>(list: P[]): P[] {
  return [...list].sort((a, b) =>
    compareByDisplayOrderThenDefault(a, b, readDisplayOrder, (x, y) =>
      getPersonName(x).localeCompare(getPersonName(y))
    )
  );
}

function compareTalentsDefault<T extends HrTalentGroupInput>(a: T, b: T): number {
  const activeA = a.is_active !== false ? 0 : 1;
  const activeB = b.is_active !== false ? 0 : 1;
  if (activeA !== activeB) return activeA - activeB;
  return (a.full_name ?? '').localeCompare(b.full_name ?? '');
}

function sortTalents<T extends HrTalentGroupInput>(list: T[]): T[] {
  return [...list].sort((a, b) =>
    compareByDisplayOrderThenDefault(a, b, readDisplayOrder, compareTalentsDefault)
  );
}

function sortUnifiedStudioCards<
  P extends HrPersonGroupInput,
  T extends HrTalentGroupInput,
>(members: readonly P[], talents: readonly T[]): HrStudioCardItem<P, T>[] {
  const cards: HrStudioCardItem<P, T>[] = [
    ...members.map((member) => ({
      kind: 'member' as const,
      id: member.id,
      member,
    })),
    ...talents.map((talent) => ({
      kind: 'talent' as const,
      id: talent.id,
      talent,
    })),
  ];

  const getCardOrder = (card: HrStudioCardItem<P, T>): number | null =>
    card.kind === 'member'
      ? readDisplayOrder(card.member)
      : readDisplayOrder(card.talent);

  const getCardDefaultRank = (card: HrStudioCardItem<P, T>): number =>
    card.kind === 'member' ? getStudioMemberSortRank(card.member) : 4;

  const getCardName = (card: HrStudioCardItem<P, T>): string =>
    card.kind === 'member'
      ? getPersonName(card.member)
      : (card.talent.full_name ?? '').trim();

  return cards.sort((a, b) =>
    compareByDisplayOrderThenDefault(a, b, getCardOrder, (x, y) => {
      const rankDiff = getCardDefaultRank(x) - getCardDefaultRank(y);
      if (rankDiff !== 0) return rankDiff;
      if (x.kind === 'talent' && y.kind === 'talent') {
        return compareTalentsDefault(x.talent, y.talent);
      }
      return getCardName(x).localeCompare(getCardName(y));
    })
  );
}

/**
 * Pure helper to reorder any list of section cards (members or mixed members + talents)
 * and assign deterministic sequential `display_order` values (`0, 1, 2, ...`).
 */
export function reorderCardsWithDisplayOrder<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number
): Array<{ item: T; display_order: number }> {
  const next = [...items];
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= next.length ||
    toIndex >= next.length ||
    fromIndex === toIndex
  ) {
    return next.map((item, idx) => ({ item, display_order: idx }));
  }
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((item, idx) => ({ item, display_order: idx }));
}

/**
 * Builds the complete, strictly deduplicated HR Directory hierarchy:
 * - Every `member.id` appears AT MOST ONCE across Manajemen, Finance, and Studio sections.
 * - `studio_talents` are merged directly into their parent studio's bucket (`orderedCards`).
 * - Honors saved `hr_meta.display_order` for drag-and-drop / shift persistence across reloads.
 */
export function buildHrDirectoryHierarchy<
  P extends HrPersonGroupInput,
  T extends HrTalentGroupInput,
>(params: {
  members: readonly P[];
  talents: readonly T[];
  orderedStudioSlugs: readonly string[];
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>;
}): HrDirectoryHierarchy<P, T> {
  const seenUserIds = new Set<string>();
  const topTier: P[] = [];
  const secondTier: P[] = [];
  const financeMembers: P[] = [];

  const canonicalStudioOrder = Array.from(
    new Set(params.orderedStudioSlugs.map((s) => normalizeStudioSlug(s)).filter(Boolean))
  );
  const allowedStudioSet = new Set(canonicalStudioOrder);

  const membersByStudio = new Map<string, P[]>();
  const talentsByStudio = new Map<string, T[]>();
  for (const slug of canonicalStudioOrder) {
    membersByStudio.set(slug, []);
    talentsByStudio.set(slug, []);
  }

  for (const person of params.members) {
    const uid = (person.id ?? '').trim();
    if (!uid || seenUserIds.has(uid)) continue;

    // 1. Section 1 — Manajemen (Tier 1 & Tier 2)
    const execTier = getExecutiveTier(person);
    if (execTier === 'top') {
      seenUserIds.add(uid);
      topTier.push(person);
      continue;
    }
    if (execTier === 'second') {
      seenUserIds.add(uid);
      secondTier.push(person);
      continue;
    }

    // 2. Section 2 — Tim Keuangan (Finance) non-studio personnel
    if (isNonStudioFinancePerson(person)) {
      seenUserIds.add(uid);
      financeMembers.push(person);
      continue;
    }

    // 3. Section 3 — Strictly Primary / Home Studio Only
    const primarySlug = resolvePrimaryStudioSlug(person, params.accountStudioMap);
    if (primarySlug && allowedStudioSet.has(primarySlug)) {
      seenUserIds.add(uid);
      membersByStudio.get(primarySlug)!.push(person);
      continue;
    }

    const opSlugs = getPersonOperationalSlugs(person);
    const fallbackAllowedSlug = opSlugs.find((s) => allowedStudioSet.has(s));
    if (fallbackAllowedSlug) {
      seenUserIds.add(uid);
      membersByStudio.get(fallbackAllowedSlug)!.push(person);
      continue;
    }

    if (getPersonFinanceSlugs(person).length > 0 || opSlugs.length === 0) {
      seenUserIds.add(uid);
      financeMembers.push(person);
    }
  }

  // Merge studio_talents directly into their parent studio_id section (deduped by talent id)
  const seenTalentIds = new Set<string>();
  for (const talent of params.talents) {
    const tid = (talent.id ?? '').trim();
    if (!tid || seenTalentIds.has(tid)) continue;
    const rawSlug = talent.studio_slug || talent.studio_id;
    const slug = normalizeStudioSlug(rawSlug);
    if (!slug || !allowedStudioSet.has(slug)) continue;
    seenTalentIds.add(tid);
    talentsByStudio.get(slug)!.push(talent);
  }

  const studioGroups: HrStudioGroupBucket<P, T>[] = [];
  for (const slug of canonicalStudioOrder) {
    const stMembers = sortStudioMembers(membersByStudio.get(slug) ?? []);
    const stTalents = sortTalents(talentsByStudio.get(slug) ?? []);
    const orderedCards = sortUnifiedStudioCards(stMembers, stTalents);
    const totalCount = stMembers.length + stTalents.length;
    if (totalCount > 0) {
      studioGroups.push({
        studioSlug: slug,
        members: stMembers,
        talents: stTalents,
        orderedCards,
        totalCount,
      });
    }
  }

  const sortedTop = sortManagementMembers(topTier);
  const sortedSecond = sortManagementMembers(secondTier);
  const orderedManagement = sortManagementMembers([...topTier, ...secondTier]);
  const sortedFinance = sortFinanceMembers(financeMembers);

  return {
    executive: {
      topTier: sortedTop,
      secondTier: sortedSecond,
      orderedMembers: orderedManagement,
      totalCount: orderedManagement.length,
    },
    financeMembers: sortedFinance,
    studioGroups,
    uniqueMemberCount: seenUserIds.size,
    uniqueTalentCount: seenTalentIds.size,
  };
}

export type StudioTimKerjaGroup =
  | 'Koordinator'
  | 'Second Line'
  | 'Admin'
  | 'Probation'
  | 'Talent Produksi';

export interface StudioTimKerjaMember {
  id: string;
  source: 'user' | 'talent';
  name: string;
  email?: string;
  role: string;
  division?: string;
  group: StudioTimKerjaGroup;
  rank: number;
  isPic: boolean;
  avatarUrl: string | null;
  displayOrder: number | null;
}

export interface StudioTimKerjaMemberInput extends HrPersonGroupInput {
  avatar_url?: string | null;
  avatarUrl?: string | null;
  is_active?: boolean;
  isActive?: boolean;
}

export interface StudioTimKerjaTalentInput extends HrTalentGroupInput {
  avatar_url?: string | null;
}

const STUDIO_TIM_MARKETPLACE_BLACKLIST = new Set([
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

function normalizeTimNameKey(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isHrPendampingRole(
  roleLabel?: string | null,
  division?: string | null
): boolean {
  const combined = `${roleLabel ?? ''} ${division ?? ''}`.trim().toLowerCase();
  return /\bpendamping\b/.test(combined);
}

function resolveTimGroupFromRank(rank: number): StudioTimKerjaGroup {
  if (rank === 0) return 'Koordinator';
  if (rank === 1) return 'Second Line';
  if (rank === 2) return 'Admin';
  if (rank === 3) return 'Probation';
  return 'Talent Produksi';
}

function resolveTimTalentRank(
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

function buildTimAccountBlacklist(accountNames?: readonly string[]): Set<string> {
  const set = new Set<string>(STUDIO_TIM_MARKETPLACE_BLACKLIST);
  const add = (candidate?: string | null) => {
    const raw = (candidate ?? '').trim().toLowerCase();
    if (!raw) return;
    set.add(raw);
    const norm = normalizeTimNameKey(raw);
    if (norm) set.add(norm);
  };
  for (const rawName of accountNames ?? []) {
    const raw = (rawName ?? '').trim().toLowerCase();
    if (!raw) continue;
    add(raw);
    add(raw.split('/')[0]?.trim());
    add(raw.split('(')[0]?.trim());
    add(raw.split(/\s+[-–—·|]\s+/)[0]?.trim());
    for (const m of Array.from(raw.matchAll(/\(([^()]+)\)/g))) {
      add(m[1]);
    }
  }
  return set;
}

interface DualRoleOperationalSpec {
  tokens: readonly string[];
  studios: Readonly<Record<string, { role: string; rank: 0 | 1 }>>;
}

/**
 * Operational home-studio assignments for dual-role Santer leaders.
 * When matched, the leader is included ONLY in their listed home studio(s) with
 * the explicit operational role & rank, and strictly excluded from every other studio.
 */
const DUAL_ROLE_OPERATIONAL_LEADERS: readonly DualRoleOperationalSpec[] = [
  {
    tokens: ['fendi', 'tanyafendiardha', 'yufendi'],
    studios: {
      graviora: { role: 'Koordinator', rank: 0 },
    },
  },
  {
    tokens: ['bahar'],
    studios: {
      graviora: { role: 'Second Line', rank: 1 },
    },
  },
  {
    tokens: ['aqila', 'nofal', 'aqilanaufal45'],
    studios: {
      synestra: { role: 'Koordinator', rank: 0 },
    },
  },
];

function matchDualRoleOperationalLeader(
  p: HrPersonGroupInput
): DualRoleOperationalSpec | null {
  for (const spec of DUAL_ROLE_OPERATIONAL_LEADERS) {
    if (matchesIdentityToken(p, spec.tokens)) {
      return spec;
    }
  }
  return null;
}

export interface HrLiveMemberCountInput {
  id?: string | null;
  email?: string | null;
  full_name?: string | null;
  name?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  status?: string | null;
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

export interface HrLiveTalentCountInput {
  id?: string | null;
  studio_id?: string | null;
  studio_slug?: string | null;
  full_name?: string | null;
  name?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
}

/**
 * Computes the canonical live HR & Database total active team member count
 * across BOTH active login accounts (`public.users`) and active non-login
 * production talents (`public.studio_talents`), deduplicated cleanly by id,
 * email, and normalized `(studioSlug, fullName)` so reports stay 100% synced
 * with `/dashboard/ops/hr`.
 */
export function computeLiveHrTotalTeamMembers(params: {
  members: readonly HrLiveMemberCountInput[];
  talents: readonly HrLiveTalentCountInput[];
  studioProfiles?: StudioStatusSource;
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>;
}): number {
  const seenMemberIds = new Set<string>();
  const seenMemberEmails = new Set<string>();
  const seenMemberFallbackNames = new Set<string>();
  const memberNameStudioKeys = new Set<string>();
  const memberNamesWithoutStudio = new Set<string>();

  let activeMembers = 0;

  for (const m of params.members ?? []) {
    if (m.is_active === false || m.isActive === false) continue;
    const statusRaw = (m.status ?? '').trim().toLowerCase();
    if (statusRaw && statusRaw !== 'active' && statusRaw !== 'aktif') {
      continue;
    }
    if (
      params.studioProfiles &&
      getHrMemberArchiveState(m, params.studioProfiles, params.accountStudioMap)
        .isArchived
    ) {
      continue;
    }

    const id = (m.id ?? '').trim();
    const email = (m.email ?? '').trim().toLowerCase();
    const fullName = (m.full_name ?? m.name ?? '').trim();
    const nameKey = normalizeTimNameKey(fullName);

    if (!id && !email && !nameKey) continue;
    if (id && seenMemberIds.has(id)) continue;
    if (email && seenMemberEmails.has(email)) continue;
    if (!id && !email && nameKey && seenMemberFallbackNames.has(nameKey)) {
      continue;
    }

    if (id) seenMemberIds.add(id);
    if (email) seenMemberEmails.add(email);
    if (nameKey) seenMemberFallbackNames.add(nameKey);

    const rawSlugs = m.studioSlugs ?? m.studio_ids ?? [];
    const normSlugs = rawSlugs
      .map((s) => normalizeStudioSlug(s))
      .filter((s): s is string => Boolean(s));

    if (nameKey) {
      if (normSlugs.length > 0) {
        for (const slug of normSlugs) {
          memberNameStudioKeys.add(`${slug}::${nameKey}`);
        }
      } else {
        memberNamesWithoutStudio.add(nameKey);
      }
    }

    activeMembers += 1;
  }

  const seenTalentIds = new Set<string>();
  const seenTalentStudioNames = new Set<string>();
  let activeTalents = 0;

  for (const t of params.talents ?? []) {
    if (t.is_active === false || t.isActive === false) continue;
    if (
      params.studioProfiles &&
      getHrTalentArchiveState(
        {
          studio_id: t.studio_slug || t.studio_id,
          is_active: t.is_active ?? t.isActive,
        },
        params.studioProfiles
      ).isArchived
    ) {
      continue;
    }

    const tid = (t.id ?? '').trim();
    const fullName = (t.full_name ?? t.name ?? '').trim();
    const nameKey = normalizeTimNameKey(fullName);
    const studioSlug =
      normalizeStudioSlug(t.studio_slug || t.studio_id || '') || '*';

    if (!tid && !nameKey) continue;
    if (tid && seenTalentIds.has(tid)) continue;

    const studioNameKey = `${studioSlug}::${nameKey}`;
    if (nameKey && seenTalentStudioNames.has(studioNameKey)) continue;

    // Skip if already counted as an active login user in the same studio
    if (
      nameKey &&
      (memberNameStudioKeys.has(studioNameKey) ||
        memberNamesWithoutStudio.has(nameKey))
    ) {
      continue;
    }

    if (tid) seenTalentIds.add(tid);
    if (nameKey) seenTalentStudioNames.add(studioNameKey);
    activeTalents += 1;
  }

  return activeMembers + activeTalents;
}

/**
 * Builds a single studio's authoritative **TIM KERJA** roster for Renstra using the
 * exact same 1-person-1-primary-studio grouping rules as HR & Database (`buildHrDirectoryHierarchy`):
 * - Includes ONLY active operational login staff whose single primary/home studio matches `studioSlug`.
 * - Includes explicit operational home-studio assignments for Santer dual-role leaders
 *   (Fendi Ardha & Bahar Sukoco on `graviora`, Aqila Nofal Aflakhi on `synestra`)
 *   while strictly excluding them from every other studio.
 * - Strictly EXCLUDES all other Tier 1 Super Admins, Tier 2 Manajemen / Kepala Unit,
 *   non-studio Finance PICs, all Pendamping roles, and cross-studio coordinators.
 * - Merges active non-login production talents from `/api/hr/talents?studioId=<studioSlug>`.
 * - Orders deterministically: Koordinator -> Second Line -> Admin -> Probation -> Talent Produksi.
 */
export function buildStudioTimKerjaFromHr(params: {
  studioSlug: string;
  members: readonly StudioTimKerjaMemberInput[];
  talents: readonly StudioTimKerjaTalentInput[];
  accountStudioMap?: ReadonlyMap<string, string> | Record<string, string>;
  accountNamesBlacklist?: readonly string[];
}): StudioTimKerjaMember[] {
  const targetSlug = normalizeStudioSlug(params.studioSlug);
  if (!targetSlug) return [];

  const blacklist = buildTimAccountBlacklist(params.accountNamesBlacklist);
  const seenIds = new Set<string>();
  const seenNameKeys = new Set<string>();
  const roster: StudioTimKerjaMember[] = [];

  for (const m of params.members ?? []) {
    if (m.is_active === false || m.isActive === false) continue;

    const roleLabel = getPersonRole(m);
    const division = getPersonDivision(m);
    const roleLow = roleLabel.toLowerCase();
    const combinedLow = `${roleLow} ${division.toLowerCase()}`;

    if (isHrPendampingRole(roleLabel, division)) continue;

    const dualRoleSpec = matchDualRoleOperationalLeader(m);
    const dualRoleAssignment = dualRoleSpec
      ? (dualRoleSpec.studios[targetSlug] ?? null)
      : null;

    if (dualRoleSpec) {
      // Dual-role executive: include ONLY in their explicitly configured home studio(s)
      if (!dualRoleAssignment) continue;
    } else {
      const tier = Number(m.tier ?? 4);
      const execTier = getExecutiveTier(m);

      // Strictly exclude all other Tier 1 executives & Manajemen top tier
      if (tier === 1 || execTier === 'top') continue;

      // Strictly exclude Tier 2 Manajemen / Kepala Unit
      if (
        tier === 2 ||
        execTier === 'second' ||
        combinedLow.includes('kepala unit') ||
        combinedLow.includes('super admin')
      ) {
        continue;
      }

      if (isNonStudioFinancePerson(m)) continue;

      const resolvedPrimary = resolvePrimaryStudioSlug(
        m,
        params.accountStudioMap
      );
      if (resolvedPrimary !== targetSlug) continue;
    }

    const fullName = getPersonName(m);
    const nameKey = normalizeTimNameKey(fullName);
    if (
      !fullName ||
      !nameKey ||
      blacklist.has(nameKey) ||
      blacklist.has(fullName.toLowerCase())
    ) {
      continue;
    }

    const uid = (m.id ?? '').trim();
    if ((uid && seenIds.has(uid)) || seenNameKeys.has(nameKey)) continue;
    if (uid) seenIds.add(uid);
    seenNameKeys.add(nameKey);

    const rank = dualRoleAssignment
      ? dualRoleAssignment.rank
      : getStudioMemberSortRank(m);
    const group = resolveTimGroupFromRank(rank);
    const rawAvatar = (m.avatar_url ?? m.avatarUrl ?? '').trim();
    const avatarRaw = isUsableAvatarUrl(rawAvatar) ? rawAvatar : '';

    roster.push({
      id: uid || `user-${nameKey}`,
      source: 'user',
      name: fullName,
      email: getPersonEmail(m) || undefined,
      role: dualRoleAssignment ? dualRoleAssignment.role : roleLabel || group,
      division: division || undefined,
      group,
      rank,
      isPic: rank === 0,
      avatarUrl: avatarRaw || null,
      displayOrder: readDisplayOrder(m),
    });
  }

  for (const t of params.talents ?? []) {
    if (t.is_active === false) continue;
    const talentSlug = normalizeStudioSlug(t.studio_slug || t.studio_id);
    if (talentSlug !== targetSlug) continue;

    const roleLabel = (t.role_label ?? '').trim();
    const division = (t.division ?? '').trim();
    if (isHrPendampingRole(roleLabel, division)) continue;

    const fullName = (t.full_name ?? '').trim();
    const nameKey = normalizeTimNameKey(fullName);
    if (
      !fullName ||
      !nameKey ||
      blacklist.has(nameKey) ||
      blacklist.has(fullName.toLowerCase())
    ) {
      continue;
    }

    const tid = (t.id ?? '').trim();
    if ((tid && seenIds.has(tid)) || seenNameKeys.has(nameKey)) continue;
    if (tid) seenIds.add(tid);
    seenNameKeys.add(nameKey);

    const rank = resolveTimTalentRank(roleLabel, division);
    const group = resolveTimGroupFromRank(rank);
    const rawTalentAvatar = (t.avatar_url ?? '').trim();
    const avatarRaw = isUsableAvatarUrl(rawTalentAvatar) ? rawTalentAvatar : '';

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

  return roster.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (
      a.displayOrder !== null &&
      b.displayOrder !== null &&
      a.displayOrder !== b.displayOrder
    ) {
      return a.displayOrder - b.displayOrder;
    }
    if (a.displayOrder !== null && b.displayOrder === null) return -1;
    if (a.displayOrder === null && b.displayOrder !== null) return 1;
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------
// Shared Live HR Avatar Lookup Helper (Leaderboard, Overview, Renstra)
// ---------------------------------------------------------------------------

export interface HrAvatarLookupEntry {
  id?: string | null;
  full_name?: string | null;
  name?: string | null;
  avatar_url?: string | null;
  avatarUrl?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
}

export interface HrAvatarLookupMap {
  byId: Map<string, string>;
  byEmail: Map<string, string>;
  exactByNorm: Map<string, string>;
  exactByPhonetic: Map<string, string>;
  byAliasGroup: Map<string, string>;
  byFirstLastNorm: Map<string, string>;
  byFirstLastPhonetic: Map<string, string>;
  entries: Array<{
    norm: string;
    phonetic: string;
    tokens: string[];
    phoneticTokens: string[];
    avatarUrl: string;
  }>;
}

const KNOWN_COORDINATOR_ALIAS_GROUPS: readonly (readonly string[])[] = [
  [
    'fendi ardha',
    'fendi arda',
    'yufendi arda',
    'yufendi ardha',
    'yufendi arda heri saputra',
    'yufendi ardha heri saputra',
  ],
  ['aqila nofal aflakhi', 'aqila nofal', 'aqila naufal'],
  ['dewansyah putra', 'dewansyah'],
  ['ibnu maulana'],
  ['bahar sukoco'],
];

function normalizeAvatarLookupName(raw?: string | null): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function phoneticNormalizeToken(token: string): string {
  return token
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/q/g, 'k')
    .replace(/oe/g, 'u')
    .replace(/ya/g, 'ia')
    .replace(/ie/g, 'i')
    .replace(/y$/g, 'i');
}

function phoneticNormalizeName(normName: string): string {
  if (!normName) return '';
  return normName
    .split(' ')
    .filter(Boolean)
    .map(phoneticNormalizeToken)
    .join(' ');
}

const ALIAS_CANONICAL_KEY_BY_PHONETIC = new Map<string, string>();
for (const group of KNOWN_COORDINATOR_ALIAS_GROUPS) {
  const groupKey = phoneticNormalizeName(normalizeAvatarLookupName(group[0]));
  for (const variant of group) {
    const p = phoneticNormalizeName(normalizeAvatarLookupName(variant));
    if (p) {
      ALIAS_CANONICAL_KEY_BY_PHONETIC.set(p, groupKey);
    }
  }
}

export function isUsableAvatarUrl(raw?: string | null): raw is string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/svg+xml')) return false;
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('data:image/')
  );
}

function resolveAliasGroupKey(normName: string, phoneticName: string): string | null {
  const direct = ALIAS_CANONICAL_KEY_BY_PHONETIC.get(phoneticName);
  if (direct) return direct;

  const queryTokens = phoneticName.split(' ').filter(Boolean);
  if (queryTokens.length >= 2) {
    for (const group of KNOWN_COORDINATOR_ALIAS_GROUPS) {
      const groupKey = phoneticNormalizeName(normalizeAvatarLookupName(group[0]));
      for (const variant of group) {
        const variantTokens = phoneticNormalizeName(
          normalizeAvatarLookupName(variant)
        )
          .split(' ')
          .filter(Boolean);
        if (variantTokens.length < 2) continue;
        const allVariantInQuery = variantTokens.every((t) =>
          queryTokens.includes(t)
        );
        const allQueryInVariant = queryTokens.every((t) =>
          variantTokens.includes(t)
        );
        if (allVariantInQuery || allQueryInVariant) {
          return groupKey;
        }
      }
    }
  }

  return ALIAS_CANONICAL_KEY_BY_PHONETIC.get(normName) ?? null;
}

/**
 * Builds an indexed lookup map of live HR member (and optional talent) avatar URLs
 * so Leaderboard, Overview, and Renstra display authentic HR profile photos
 * even when coordinator display names use short/alias spellings.
 */
export function buildHrAvatarLookupMap(
  members?: readonly HrAvatarLookupEntry[] | null,
  fallbackTalents?: readonly HrAvatarLookupEntry[] | null
): HrAvatarLookupMap {
  const byId = new Map<string, string>();
  const byEmail = new Map<string, string>();
  const exactByNorm = new Map<string, string>();
  const exactByPhonetic = new Map<string, string>();
  const byAliasGroup = new Map<string, string>();
  const byFirstLastNorm = new Map<string, string>();
  const byFirstLastPhonetic = new Map<string, string>();
  const entries: HrAvatarLookupMap['entries'] = [];

  const combined = [...(members ?? []), ...(fallbackTalents ?? [])];
  // Prioritize active members first so active avatars always win on duplicate names
  const ordered = [
    ...combined.filter((m) => m.is_active !== false && m.isActive !== false),
    ...combined.filter((m) => m.is_active === false || m.isActive === false),
  ];

  for (const item of ordered) {
    const rawAvatar = (item.avatar_url ?? item.avatarUrl ?? '').trim();
    if (!isUsableAvatarUrl(rawAvatar)) continue;

    const idLow = String(item.id ?? '').trim().toLowerCase();
    if (idLow && !byId.has(idLow)) {
      byId.set(idLow, rawAvatar);
    }
    const emailLow = String(item.email ?? '').trim().toLowerCase();
    if (emailLow && !byEmail.has(emailLow)) {
      byEmail.set(emailLow, rawAvatar);
    }

    const rawName = (item.full_name ?? item.name ?? '').trim();
    const norm = normalizeAvatarLookupName(rawName);
    if (!norm) continue;

    const phonetic = phoneticNormalizeName(norm);
    const tokens = norm.split(' ').filter(Boolean);
    const phoneticTokens = phonetic.split(' ').filter(Boolean);

    if (!exactByNorm.has(norm)) {
      exactByNorm.set(norm, rawAvatar);
    }
    if (phonetic && !exactByPhonetic.has(phonetic)) {
      exactByPhonetic.set(phonetic, rawAvatar);
    }

    const aliasKey = resolveAliasGroupKey(norm, phonetic);
    if (aliasKey && !byAliasGroup.has(aliasKey)) {
      byAliasGroup.set(aliasKey, rawAvatar);
    }

    if (tokens.length >= 2) {
      const flNorm = `${tokens[0]}|${tokens[tokens.length - 1]}`;
      if (!byFirstLastNorm.has(flNorm)) {
        byFirstLastNorm.set(flNorm, rawAvatar);
      }
    }
    if (phoneticTokens.length >= 2) {
      const flPhonetic = `${phoneticTokens[0]}|${phoneticTokens[phoneticTokens.length - 1]}`;
      if (!byFirstLastPhonetic.has(flPhonetic)) {
        byFirstLastPhonetic.set(flPhonetic, rawAvatar);
      }
    }

    entries.push({
      norm,
      phonetic,
      tokens,
      phoneticTokens,
      avatarUrl: rawAvatar,
    });
  }

  return {
    byId,
    byEmail,
    exactByNorm,
    exactByPhonetic,
    byAliasGroup,
    byFirstLastNorm,
    byFirstLastPhonetic,
    entries,
  };
}

/**
 * ID-first, email-second, exact-token-name-third HR avatar lookup.
 */
export function resolveHrAvatarUrl(
  query: {
    id?: string | null;
    email?: string | null;
    name?: string | null;
  },
  lookupMap: HrAvatarLookupMap | null | undefined
): string | undefined {
  if (!lookupMap) return undefined;
  const idLow = String(query.id ?? '').trim().toLowerCase();
  if (idLow) {
    const idHit = lookupMap.byId.get(idLow);
    if (idHit) return idHit;
  }
  const emailLow = String(query.email ?? '').trim().toLowerCase();
  if (emailLow) {
    const emailHit = lookupMap.byEmail.get(emailLow);
    if (emailHit) return emailHit;
  }
  return resolveHrAvatarUrlForName(query.name, lookupMap);
}

/**
 * Resolves a coordinator or team member name to their live HR `avatar_url`.
 * Priority:
 *  1. Exact normalized full-name match
 *  2. Phonetic-normalized full-name match (e.g. Fachry <-> Fachri, Widyawati <-> Widiawati)
 *  3. Known coordinator alias group (e.g. Fendi Ardha <-> Yufendi Arda Heri Saputra)
 *  4. First + last token match (e.g. Aqila Nofal <-> Aqila Nofal Aflakhi)
 *  5. Multi-token subset / suffix match (>= 2 matching tokens)
 */
export function resolveHrAvatarUrlForName(
  name: string | null | undefined,
  lookupMap: HrAvatarLookupMap | null | undefined
): string | undefined {
  if (!name || !lookupMap) return undefined;
  const norm = normalizeAvatarLookupName(name);
  if (!norm) return undefined;

  const exact = lookupMap.exactByNorm.get(norm);
  if (exact) return exact;

  const phonetic = phoneticNormalizeName(norm);
  const phoneticHit = lookupMap.exactByPhonetic.get(phonetic);
  if (phoneticHit) return phoneticHit;

  const aliasKey = resolveAliasGroupKey(norm, phonetic);
  if (aliasKey) {
    const aliasHit = lookupMap.byAliasGroup.get(aliasKey);
    if (aliasHit) return aliasHit;
  }

  const tokens = norm.split(' ').filter(Boolean);
  const phoneticTokens = phonetic.split(' ').filter(Boolean);

  if (tokens.length >= 2) {
    const flNorm = `${tokens[0]}|${tokens[tokens.length - 1]}`;
    const flHit = lookupMap.byFirstLastNorm.get(flNorm);
    if (flHit) return flHit;
  }

  if (phoneticTokens.length >= 2) {
    const flPhonetic = `${phoneticTokens[0]}|${phoneticTokens[phoneticTokens.length - 1]}`;
    const flPhoneticHit = lookupMap.byFirstLastPhonetic.get(flPhonetic);
    if (flPhoneticHit) return flPhoneticHit;

    // Multi-token subset match using STRICT exact token equality (never substring/endsWith!)
    const significantQuery = phoneticTokens.filter((t) => t.length >= 3);
    if (significantQuery.length >= 2) {
      for (const entry of lookupMap.entries) {
        const allMatched = significantQuery.every((qt) =>
          entry.phoneticTokens.some((et) => et === qt)
        );
        if (allMatched) {
          return entry.avatarUrl;
        }
      }
    }
  }

  return undefined;
}
