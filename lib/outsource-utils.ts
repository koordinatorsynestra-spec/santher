// ============================================================================
// SANTER WORKSPACE — LEMPAR KERJAAN & DAILY SHEET ACCOUNT SCOPING + SORTING HELPERS
// Pure TypeScript · Zero React / Next / Supabase runtime imports · Shared across
// Daily Sheet UI, Store Diff-Sync & Automated Vitest Regression Suites.
// ============================================================================

import {
  calculateOutsourceGuardrail,
  DEFAULT_FX_RATE,
  type OutsourceFreelancerInput,
} from './finance-engine';

export type DailyDateSortDirection = 'desc' | 'asc';

export const OUTSOURCE_SORT_STORAGE_KEY = 'sw_daily_outsource_sort_dir';
export const ORDER_SORT_STORAGE_KEY = 'sw_daily_order_sort_dir';
export const DEFAULT_OUTSOURCE_DEADLINE = '';

export interface OutsourceAccountOptionLike {
  id: string;
  name: string;
  platform?: string;
  adminName?: string | null;
}

export interface OutsourceOwnedEntryLike {
  id?: string;
  accountId?: string | null;
  accountName?: string | null;
  createdBy?: string | null;
}

export function cleanOutsourceAccountDisplayName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const parenAfterSlash = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (parenAfterSlash && parenAfterSlash[1]?.trim()) {
    return parenAfterSlash[1].trim();
  }
  const beforeSlash = (trimmed.split('/')[0] ?? '').trim();
  const beforeDot = (beforeSlash.split('·')[0] ?? '').trim();
  return beforeDot || beforeSlash || trimmed;
}

/**
 * Resolves the active/default account for Lempar Kerjaan STRICTLY from `visibleAccounts`.
 * - NEVER falls back to `studio.accounts[0]` or the studio name!
 * - For Tier 4 Admin: strictly selects an account inside `visibleAccounts` (NEVER `'ALL'`).
 *   If `visibleAccounts` is empty, returns `'__NO_ASSIGNED_ACCOUNT__'` and `activeAccount: null`.
 * - For Tier 1–3: respects explicit `'ALL'` selection; otherwise resolves within `visibleAccounts`.
 */
export function resolveOutsourceActiveAccount<
  T extends OutsourceAccountOptionLike,
>(params: {
  isTier4Admin: boolean;
  selectedAccountId: string;
  visibleAccounts: readonly T[];
}): {
  effectiveAccountId: string;
  activeAccount: T | null;
} {
  const { isTier4Admin, selectedAccountId, visibleAccounts } = params;

  if (!isTier4Admin && selectedAccountId === 'ALL') {
    return { effectiveAccountId: 'ALL', activeAccount: null };
  }

  if (selectedAccountId && selectedAccountId !== 'ALL') {
    const matched = visibleAccounts.find((acc) => acc.id === selectedAccountId);
    if (matched) {
      return { effectiveAccountId: matched.id, activeAccount: matched };
    }
  }

  const firstVisible = visibleAccounts[0] ?? null;
  if (firstVisible) {
    return { effectiveAccountId: firstVisible.id, activeAccount: firstVisible };
  }

  return {
    effectiveAccountId: isTier4Admin ? '__NO_ASSIGNED_ACCOUNT__' : 'ALL',
    activeAccount: null,
  };
}

/**
 * Formats the Lempar Kerjaan section header label:
 * - Single account selected (including ALL Tier 4 Admins): `Lempar Kerjaan (<CleanAccountName>)`
 * - Tier 1–3 explicitly selecting Semua Akun: `Lempar Kerjaan (<StudioId>)`
 */
export function formatOutsourceHeaderLabel(params: {
  studioId: string;
  isTier4Admin: boolean;
  effectiveAccountId: string;
  activeAccountName?: string | null;
}): string {
  const { studioId, isTier4Admin, effectiveAccountId, activeAccountName } =
    params;

  if (!isTier4Admin && effectiveAccountId === 'ALL') {
    return `Lempar Kerjaan (${studioId})`;
  }

  const cleanAcc = cleanOutsourceAccountDisplayName(activeAccountName ?? '');
  if (cleanAcc) {
    return `Lempar Kerjaan (${cleanAcc})`;
  }

  return isTier4Admin ? 'Lempar Kerjaan' : `Lempar Kerjaan (${studioId})`;
}

const UUID_EXACT_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NormalizedAssignedAccountMatcher {
  idSetLower: ReadonlySet<string>;
  exactNameSetLower: ReadonlySet<string>;
  matchesAccount: (acc: { id?: string | null; name?: string | null }) => boolean;
  matchesAccountId: (accountId: string | null | undefined) => boolean;
}

/**
 * Builds a case-insensitive account ID matcher with backward-compatible exact display-name
 * fallback for legacy `assigned_account_ids` rows until re-saved with canonical IDs.
 */
export function buildNormalizedAssignedAccountMatcher(
  assignedRefs: readonly string[] | null | undefined,
  studioAccounts: readonly OutsourceAccountOptionLike[] = []
): NormalizedAssignedAccountMatcher {
  const rawLowerSet = new Set(
    (assignedRefs ?? []).map((ref) => String(ref ?? '').trim().toLowerCase()).filter(Boolean)
  );
  const idSetLower = new Set<string>(rawLowerSet);
  const slugSetLower = new Set<string>(
    Array.from(rawLowerSet).flatMap((r) => extractNormalizedAccountSlugTokens(r))
  );
  const exactNameSetLower = new Set<string>();

  for (const acc of studioAccounts) {
    const idLow = (acc.id ?? '').trim().toLowerCase();
    const idTokens = extractNormalizedAccountSlugTokens(idLow);
    const nameLow = (acc.name ?? '').trim().toLowerCase();
    const cleanNameLow = cleanOutsourceAccountDisplayName(acc.name ?? '').toLowerCase();
    const matchedById =
      Boolean(idLow && rawLowerSet.has(idLow)) ||
      idTokens.some((tok) => slugSetLower.has(tok));
    const matchedByLegacyName = Boolean(
      (nameLow && rawLowerSet.has(nameLow)) ||
        (cleanNameLow && (rawLowerSet.has(cleanNameLow) || slugSetLower.has(cleanNameLow)))
    );
    if (matchedById || matchedByLegacyName) {
      if (idLow) idSetLower.add(idLow);
      if (nameLow) exactNameSetLower.add(nameLow);
    }
  }

  return {
    idSetLower,
    exactNameSetLower,
    matchesAccount: (acc) => {
      const idLow = (acc.id ?? '').trim().toLowerCase();
      if (idLow && idSetLower.has(idLow)) return true;
      const nameLow = (acc.name ?? '').trim().toLowerCase();
      if (nameLow && (exactNameSetLower.has(nameLow) || rawLowerSet.has(nameLow))) {
        return true;
      }
      const cleanNameLow = cleanOutsourceAccountDisplayName(acc.name ?? '').toLowerCase();
      return Boolean(cleanNameLow && rawLowerSet.has(cleanNameLow));
    },
    matchesAccountId: (accountId) => {
      const idLow = String(accountId ?? '').trim().toLowerCase();
      return Boolean(idLow && idSetLower.has(idLow));
    },
  };
}

/**
 * Checks whether an `OutsourceEntry` belongs to one of the viewer's owned accounts.
 * Prefers exact canonical `accountId` match; falls back to cleaned/full account name
 * matching ONLY against the viewer's explicitly owned studio accounts (never studio name).
 */
export function isOutsourceEntryOwnedByAccounts(
  entry: OutsourceOwnedEntryLike,
  params: {
    allowedAccountIds: ReadonlySet<string>;
    ownedStudioAccounts: readonly OutsourceAccountOptionLike[];
    allStudioAccounts?: readonly OutsourceAccountOptionLike[];
    actorUserId?: string | null;
  }
): boolean {
  const { allowedAccountIds, ownedStudioAccounts, allStudioAccounts, actorUserId } = params;
  const allowedLower = new Set(
    Array.from(allowedAccountIds).map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const allowedSlugTokens = new Set(
    Array.from(allowedLower).flatMap((id) => extractNormalizedAccountSlugTokens(id))
  );
  const studioContext =
    allStudioAccounts && allStudioAccounts.length > 0
      ? allStudioAccounts
      : ownedStudioAccounts;

  const entryAccId = (entry.accountId ?? '').trim();
  const entryAccIdLow = entryAccId.toLowerCase();
  if (entryAccIdLow && allowedLower.has(entryAccIdLow)) {
    return true;
  }

  // Reject immediately if entryAccId explicitly matches a different account in studioContext
  if (entryAccIdLow && allStudioAccounts && allStudioAccounts.length > 0) {
    const matchedOtherAccount = allStudioAccounts.find(
      (acc) => (acc.id ?? '').trim().toLowerCase() === entryAccIdLow
    );
    if (matchedOtherAccount) {
      const isOwnedOther = ownedStudioAccounts.some(
        (owned) =>
          (owned.id ?? '').trim().toLowerCase() ===
          (matchedOtherAccount.id ?? '').trim().toLowerCase()
      );
      if (!isOwnedOther) return false;
    }
  }

  // Match cross-format account IDs (UUID <-> slug <-> acc-<name> <-> legacy display name)
  if (
    ownedStudioAccounts.some((acc) =>
      matchesAccountIdentity(
        { accountId: entry.accountId, accountName: entry.accountName },
        acc,
        studioContext
      )
    )
  ) {
    return true;
  }

  if (
    entryAccIdLow &&
    extractNormalizedAccountSlugTokens(entryAccIdLow).some((tok) =>
      allowedSlugTokens.has(tok)
    )
  ) {
    return true;
  }

  const rawName = (entry.accountName ?? '').trim().toLowerCase();
  const cleanName = cleanOutsourceAccountDisplayName(entry.accountName ?? '').toLowerCase();

  if (!entryAccIdLow && (rawName || cleanName)) {
    for (const acc of ownedStudioAccounts) {
      const fullLower = acc.name.trim().toLowerCase();
      const cleanAcc = cleanOutsourceAccountDisplayName(acc.name).toLowerCase();
      if (
        (cleanAcc && (cleanName === cleanAcc || rawName === cleanAcc)) ||
        (fullLower && rawName === fullLower)
      ) {
        return true;
      }
    }
  }

  if (
    !entryAccIdLow &&
    !rawName &&
    actorUserId &&
    entry.createdBy &&
    entry.createdBy.trim().toLowerCase() === actorUserId.trim().toLowerCase()
  ) {
    return true;
  }

  return false;
}

/**
 * Strictly filters `outsourceEntries` before Supabase diff-sync upserts/deletes
 * when the active viewer is a Tier 4 Admin — ensuring saving 1 brief on an owned
 * account (e.g. Mikeru) NEVER attempts to re-upsert or delete another admin's brief
 * and trigger a Supabase RLS 42501 error.
 */
export function filterOutsourceEntriesForTier4Sync<
  T extends OutsourceOwnedEntryLike,
>(
  entries: readonly T[],
  params: {
    isTier4Admin: boolean;
    allowedAccountIds: readonly string[];
    studioAccounts: readonly OutsourceAccountOptionLike[];
    actorUserId?: string | null;
  }
): T[] {
  if (!params.isTier4Admin) return [...entries];

  const matcher = buildNormalizedAssignedAccountMatcher(
    params.allowedAccountIds,
    params.studioAccounts
  );
  if (matcher.idSetLower.size === 0) return [];

  const ownedAccounts = params.studioAccounts.filter((acc) =>
    matcher.matchesAccount(acc)
  );

  return entries.filter((entry) =>
    isOutsourceEntryOwnedByAccounts(entry, {
      allowedAccountIds: matcher.idSetLower,
      ownedStudioAccounts: ownedAccounts,
      allStudioAccounts: params.studioAccounts,
      actorUserId: params.actorUserId,
    })
  );
}

/**
 * Returns today's calendar date in Asia/Jakarta (WIB) as `YYYY-MM-DD`.
 */
export function getTodayWibIsoDate(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const yyyy = parts.find((p) => p.type === 'year')?.value;
    const mm = parts.find((p) => p.type === 'month')?.value;
    const dd = parts.find((p) => p.type === 'day')?.value;
    if (yyyy && mm && dd) {
      return `${yyyy}-${mm}-${dd}`;
    }
  } catch {
    // Fallback to UTC+7 math if Intl timeZone data is unavailable
  }
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const yyyy = wib.getUTCFullYear();
  const mm = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(wib.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Computes a sensible briefDate for a newly created Lempar Kerjaan brief:
 * - Today's WIB `YYYY-MM-DD` when today falls inside `periodPrefix` (`YYYY-MM`)
 * - Otherwise `${periodPrefix}-01`
 */
export function getDefaultBriefDateForPeriod(
  periodPrefix: string,
  now: Date = new Date()
): string {
  const todayIso = getTodayWibIsoDate(now);
  if (/^\d{4}-\d{2}$/.test(periodPrefix) && todayIso.startsWith(periodPrefix)) {
    return todayIso;
  }
  return /^\d{4}-\d{2}$/.test(periodPrefix) ? `${periodPrefix}-01` : todayIso;
}

/**
 * Normalizes an account name or ID into a compact slug token for cross-format matching
 * (UUID <-> legacy slug <-> display name like `Minttara / Anggi` -> `minttara`).
 */
export function normalizeAccountMatchToken(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const KNOWN_STUDIO_SLUG_PREFIXES = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

export function extractNormalizedAccountSlugTokens(raw?: string | null): string[] {
  const low = normalizeAccountMatchToken(raw);
  if (!low) return [];
  const tokens = new Set<string>([low]);
  if (UUID_EXACT_REGEX.test(low)) {
    return [low];
  }

  const addVariants = (val: string) => {
    const clean = val.trim().replace(/^-+|-+$/g, '');
    if (!clean) return;
    tokens.add(clean);
    const spaced = clean.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (spaced) tokens.add(spaced);
  };

  let cur = low;
  addVariants(cur);
  cur = cur.replace(/^(?:acc|account)[-_]/, '');
  addVariants(cur);

  for (const studioPrefix of KNOWN_STUDIO_SLUG_PREFIXES) {
    const dashPrefix = `${studioPrefix}-`;
    if (cur.startsWith(dashPrefix)) {
      const rest = cur.slice(dashPrefix.length);
      addVariants(rest);
      const withoutAcc = rest.replace(/^(?:acc|account)[-_]/, '');
      addVariants(withoutAcc);
      const withoutSuffix = withoutAcc.replace(/-[a-f0-9]{4,}$/, '').replace(/-\d{3,}$/, '');
      addVariants(withoutSuffix);
    }
  }

  const noRandomSuffix = cur.replace(/-[a-f0-9]{4,}$/, '').replace(/-\d{3,}$/, '');
  addVariants(noRandomSuffix);

  return Array.from(tokens);
}

export function buildAccountMatchTokens(account: {
  id?: string | null;
  name?: string | null;
}): string[] {
  const tokens = new Set<string>();
  const rawId = normalizeAccountMatchToken(account.id);
  const rawName = normalizeAccountMatchToken(account.name);
  const cleanName = normalizeAccountMatchToken(
    cleanOutsourceAccountDisplayName(account.name ?? '')
  );
  if (rawId) {
    for (const t of extractNormalizedAccountSlugTokens(rawId)) {
      tokens.add(t);
    }
  }
  if (rawName) {
    tokens.add(rawName);
    const slugFull = rawName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (slugFull) tokens.add(slugFull);
  }
  if (cleanName) {
    tokens.add(cleanName);
    const slugClean = cleanName
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (slugClean) tokens.add(slugClean);
  }
  return Array.from(tokens);
}

export function matchesAccountIdentity(
  candidate: { accountId?: string | null; accountName?: string | null },
  targetAccount: { id: string; name: string },
  studioAccounts?: readonly OutsourceAccountOptionLike[]
): boolean {
  const targetIdLow = normalizeAccountMatchToken(targetAccount.id);
  const candIdLow = normalizeAccountMatchToken(candidate.accountId);
  if (candIdLow && targetIdLow) {
    if (candIdLow === targetIdLow) {
      return true;
    }

    // Strict zero leakage: if candidate.accountId matches ANOTHER known account ID in studioAccounts, reject immediately.
    if (studioAccounts && studioAccounts.length > 0) {
      const explicitlyMatchesOtherAccount = studioAccounts.some((acc) => {
        const otherIdLow = normalizeAccountMatchToken(acc.id);
        return Boolean(otherIdLow && otherIdLow !== targetIdLow && otherIdLow === candIdLow);
      });
      if (explicitlyMatchesOtherAccount) {
        return false;
      }
    }

    const isCandUuid = UUID_EXACT_REGEX.test(candIdLow);
    const isTargetUuid = UUID_EXACT_REGEX.test(targetIdLow);

    // Two different valid UUIDs are definitively different accounts
    if (isCandUuid && isTargetUuid) {
      return false;
    }

    const targetNameTokens = new Set(
      buildAccountMatchTokens({ name: targetAccount.name })
    );
    const targetNonUuidIdTokens = !isTargetUuid
      ? new Set(extractNormalizedAccountSlugTokens(targetIdLow))
      : new Set<string>();

    // Cross-format ID token matching (acc-lumina / acc-synestra-lumina-ab12 / Lumina)
    if (!isCandUuid) {
      const candSlugTokens = extractNormalizedAccountSlugTokens(candIdLow);
      if (
        candSlugTokens.some(
          (tok) => targetNameTokens.has(tok) || targetNonUuidIdTokens.has(tok)
        )
      ) {
        return true;
      }
    }

    // One side is UUID and the other is slug/name: allow exact cleaned accountName fallback
    // ONLY when candidate.accountId does not belong to another account's tokens in studioAccounts.
    if (isCandUuid !== isTargetUuid) {
      const candSlugTokens = isCandUuid
        ? []
        : extractNormalizedAccountSlugTokens(candIdLow);
      const belongsToOtherAccount =
        Boolean(studioAccounts && studioAccounts.length > 0 && candSlugTokens.length > 0) &&
        studioAccounts!.some((acc) => {
          if (normalizeAccountMatchToken(acc.id) === targetIdLow) return false;
          const otherTokens = new Set(buildAccountMatchTokens(acc));
          return candSlugTokens.some((tok) => otherTokens.has(tok));
        });
      if (!belongsToOtherAccount) {
        const candNameLow = normalizeAccountMatchToken(candidate.accountName);
        const candCleanLow = normalizeAccountMatchToken(
          cleanOutsourceAccountDisplayName(candidate.accountName ?? '')
        );
        if (
          (candCleanLow && targetNameTokens.has(candCleanLow)) ||
          (candNameLow && targetNameTokens.has(candNameLow))
        ) {
          return true;
        }
      }
    }

    return false;
  }

  const targetTokens = new Set(buildAccountMatchTokens(targetAccount));
  if (
    candIdLow &&
    extractNormalizedAccountSlugTokens(candIdLow).some((tok) =>
      targetTokens.has(tok)
    )
  ) {
    return true;
  }
  const candNameLow = normalizeAccountMatchToken(candidate.accountName);
  const candCleanLow = normalizeAccountMatchToken(
    cleanOutsourceAccountDisplayName(candidate.accountName ?? '')
  );
  if (candNameLow && targetTokens.has(candNameLow)) {
    return true;
  }
  if (candCleanLow && targetTokens.has(candCleanLow)) {
    return true;
  }
  return false;
}

export interface OutsourceArtistSlotLike {
  id?: string;
  freelancerName?: string;
  roleTag?: string;
  progress?: string;
  isDone?: boolean;
  isPaid?: boolean;
  dealFeeUSD?: number;
  dealFeeIDR?: number;
  executorType?: 'Freelance Dalam' | 'Freelance Luar' | string;
}

export function resolveOutsourceSlotIsDone(
  slot: Pick<OutsourceArtistSlotLike, 'isDone' | 'progress'>
): boolean {
  if (typeof slot.isDone === 'boolean') return slot.isDone;
  return (slot.progress ?? '').trim().toLowerCase() === 'done';
}

export function resolveOutsourceSlotIsPaid(
  slot: Pick<OutsourceArtistSlotLike, 'isPaid'>,
  legacyProjectIsPaid = false
): boolean {
  if (typeof slot.isPaid === 'boolean') return slot.isPaid;
  return Boolean(legacyProjectIsPaid);
}

export interface DerivedOutsourceProjectFlags {
  isDone: boolean;
  isPaid: boolean;
  doneArtistCount: number;
  totalArtistCount: number;
  paidArtistCount: number;
  unpaidArtistCount: number;
  payableArtistCount: number;
  hasUnpaidArtist: boolean;
}

/**
 * Derives overall Lempar Kerjaan project flags (`isDone`, `isPaid`) and per-artist
 * counters strictly from individual artist slots (0 SQL — stored in `freelancers` JSONB):
 * - `isDone = true` when ALL active artist slots are `isDone === true`.
 * - `isPaid = true` when ALL active artist slots with `dealFeeIDR > 0` are `isPaid === true`.
 */
export function deriveOutsourceProjectFlags(
  slots: readonly OutsourceArtistSlotLike[],
  fallback?: { isDone?: boolean; isPaid?: boolean }
): DerivedOutsourceProjectFlags {
  const totalArtistCount = slots.length;
  if (totalArtistCount === 0) {
    const isDone = Boolean(fallback?.isDone);
    const isPaid = Boolean(fallback?.isPaid);
    return {
      isDone,
      isPaid,
      doneArtistCount: isDone ? 1 : 0,
      totalArtistCount: 0,
      paidArtistCount: isPaid ? 1 : 0,
      unpaidArtistCount: isPaid ? 0 : 1,
      payableArtistCount: 0,
      hasUnpaidArtist: !isPaid,
    };
  }

  const hasExplicitPerSlotPaid = slots.some(
    (s) => typeof s.isPaid === 'boolean'
  );
  const legacyFallbackPaid = hasExplicitPerSlotPaid
    ? false
    : Boolean(fallback?.isPaid);

  let doneArtistCount = 0;
  let paidArtistCount = 0;
  let unpaidArtistCount = 0;
  let payableArtistCount = 0;
  let allPayablePaid = true;

  for (const slot of slots) {
    if (resolveOutsourceSlotIsDone(slot)) {
      doneArtistCount += 1;
    }
    const feeIdr = Math.max(0, Math.round(Number(slot.dealFeeIDR) || 0));
    const slotPaid = resolveOutsourceSlotIsPaid(slot, legacyFallbackPaid);
    if (slotPaid) {
      paidArtistCount += 1;
    } else if (feeIdr > 0) {
      unpaidArtistCount += 1;
    }
    if (feeIdr > 0) {
      payableArtistCount += 1;
      if (!slotPaid) {
        allPayablePaid = false;
      }
    }
  }

  const isDone = doneArtistCount === totalArtistCount;
  const isPaid =
    payableArtistCount > 0
      ? allPayablePaid
      : slots.every((s) => resolveOutsourceSlotIsPaid(s, legacyFallbackPaid));
  const hasUnpaidArtist =
    payableArtistCount > 0 ? unpaidArtistCount > 0 : !isPaid;

  return {
    isDone,
    isPaid,
    doneArtistCount,
    totalArtistCount,
    paidArtistCount,
    unpaidArtistCount,
    payableArtistCount,
    hasUnpaidArtist,
  };
}

export function doesOutsourceEntryHaveUnpaidArtist(
  entry: {
    isPaid?: boolean;
    dealFeeIDR?: number;
    freelancers?: readonly OutsourceArtistSlotLike[];
  },
  normalizedSlots?: readonly OutsourceArtistSlotLike[]
): boolean {
  const slots =
    normalizedSlots && normalizedSlots.length > 0
      ? normalizedSlots
      : Array.isArray(entry.freelancers) && entry.freelancers.length > 0
        ? entry.freelancers
        : [
            {
              dealFeeIDR: entry.dealFeeIDR ?? 0,
              isPaid: Boolean(entry.isPaid),
            },
          ];
  return deriveOutsourceProjectFlags(slots, { isPaid: entry.isPaid })
    .hasUnpaidArtist;
}

export interface PerArtistTransferSplitResult {
  transferredIDR: number;
  transferredCount: number;
  belumTransferIDR: number;
  belumTransferCount: number;
  totalTrackableSlots: number;
}

/**
 * Aggregates the top `Status Transfer` summary card per artist slot:
 * - `Transferred`: sum of `dealFeeIDR` across all artist slots where `isPaid === true` + count (`X Lunas`).
 * - `Belum Transfer`: sum of `dealFeeIDR` across all artist slots where `isPaid !== true` AND `dealFeeIDR > 0` + count (`Y Antre`).
 */
export function computeOutsourceTransferSplitPerArtist(
  entries: ReadonlyArray<{
    isPaid?: boolean;
    dealFeeIDR?: number;
    freelancers?: readonly OutsourceArtistSlotLike[];
  }>
): PerArtistTransferSplitResult {
  let transferredIDR = 0;
  let transferredCount = 0;
  let belumTransferIDR = 0;
  let belumTransferCount = 0;

  for (const entry of entries) {
    const slots: readonly OutsourceArtistSlotLike[] =
      Array.isArray(entry.freelancers) && entry.freelancers.length > 0
        ? entry.freelancers
        : [
            {
              dealFeeIDR: entry.dealFeeIDR ?? 0,
              isPaid: Boolean(entry.isPaid),
            },
          ];

    const hasExplicitPerSlotPaid = slots.some(
      (s) => typeof s.isPaid === 'boolean'
    );
    const legacyFallbackPaid = hasExplicitPerSlotPaid
      ? false
      : Boolean(entry.isPaid);

    for (const slot of slots) {
      const feeIdr = Math.max(0, Math.round(Number(slot.dealFeeIDR) || 0));
      const slotPaid = resolveOutsourceSlotIsPaid(slot, legacyFallbackPaid);
      if (slotPaid) {
        transferredCount += 1;
        transferredIDR += feeIdr;
      } else if (feeIdr > 0) {
        belumTransferCount += 1;
        belumTransferIDR += feeIdr;
      }
    }
  }

  return {
    transferredIDR,
    transferredCount,
    belumTransferIDR,
    belumTransferCount,
    totalTrackableSlots: transferredCount + belumTransferCount,
  };
}

function normalizeSortableDate(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

/**
 * Stable date sorter for Daily Sheet tables (Lempar Kerjaan & Order Progress):
 * - `'desc'`: Terbaru -> Lama (newest date first)
 * - `'asc'`: Lama -> Terbaru (oldest date first)
 * Falls back cleanly to secondary date (e.g. deadline) and original array index on ties.
 */
export function sortDailyRowsByDate<T>(
  rows: readonly T[],
  direction: DailyDateSortDirection,
  getPrimaryDate: (row: T) => string | null | undefined,
  getFallbackDate?: (row: T) => string | null | undefined
): T[] {
  return rows
    .map((item, idx) => {
      const primary = normalizeSortableDate(getPrimaryDate(item));
      const fallback = getFallbackDate
        ? normalizeSortableDate(getFallbackDate(item))
        : '';
      return {
        item,
        idx,
        effectiveDate: primary || fallback,
      };
    })
    .sort((a, b) => {
      const aHas = a.effectiveDate.length > 0;
      const bHas = b.effectiveDate.length > 0;
      if (aHas && bHas && a.effectiveDate !== b.effectiveDate) {
        return direction === 'desc'
          ? b.effectiveDate.localeCompare(a.effectiveDate)
          : a.effectiveDate.localeCompare(b.effectiveDate);
      }
      if (aHas !== bHas) {
        // Dated rows stay ahead of undated rows in both directions
        return aHas ? -1 : 1;
      }
      return direction === 'desc' ? a.idx - b.idx : b.idx - a.idx;
    })
    .map((entry) => entry.item);
}

export interface OutsourceBudgetPedomanSlot {
  id: string;
  freelancerName: string;
  dealFeeIDR: number;
}

export interface OutsourceBudgetPedomanResult {
  maxBudgetUsd: number;
  maxBudgetIdr: number;
  totalDealIdr: number;
  /** Alias identical to `totalDealIdr` (sum of all individual artist slot fees in IDR). */
  dealFeeIdr: number;
  totalDealUsd: number;
  /** Positive when within budget (`maxBudgetIdr - totalDealIdr`). */
  remainingIdr: number;
  /** Positive when over budget (`totalDealIdr - maxBudgetIdr`). */
  overByIdr: number;
  utilizationPct: number;
  isOverBudget: boolean;
  status: 'AMAN' | 'OVER_BUDGET';
  individualFeesIdr: Array<{
    id: string;
    freelancerName: string;
    dealFeeIDR: number;
  }>;
}

/**
 * Pure helper computing the 30% Budget Fee Pedoman for a Lempar Kerjaan entry
 * while preserving each assigned artist's individual fee (1..3 slots).
 * Delegates exact math to `calculateOutsourceGuardrail` in `lib/finance-engine.ts`.
 */
export function computeOutsourceBudgetPedoman(params: {
  realValueUsd: number;
  slots: readonly OutsourceBudgetPedomanSlot[];
  fxRate?: number;
}): OutsourceBudgetPedomanResult {
  const fx = params.fxRate ?? DEFAULT_FX_RATE;
  const freelancerInputs: OutsourceFreelancerInput[] = params.slots.map((s) => ({
    id: s.id,
    freelancerName: s.freelancerName,
    dealFeeIdr: Math.max(0, Math.round(Number(s.dealFeeIDR) || 0)),
  }));

  const guardrail = calculateOutsourceGuardrail({
    realValueUsd: params.realValueUsd,
    freelancers: freelancerInputs,
    fxRate: fx,
  });

  const totalDealIdr = guardrail.totalDealIdr;
  const delta = guardrail.maxBudgetIdr - totalDealIdr;
  const remainingIdr = delta >= 0 ? delta : 0;
  const overByIdr = delta < 0 ? Math.abs(delta) : 0;

  return {
    maxBudgetUsd: guardrail.maxBudgetUsd,
    maxBudgetIdr: guardrail.maxBudgetIdr,
    totalDealIdr,
    dealFeeIdr: totalDealIdr,
    totalDealUsd: guardrail.totalDealUsd,
    remainingIdr,
    overByIdr,
    utilizationPct: guardrail.utilizationPct,
    isOverBudget: guardrail.isOverBudget,
    status: guardrail.isOverBudget ? 'OVER_BUDGET' : 'AMAN',
    individualFeesIdr: params.slots.map((s) => ({
      id: s.id,
      freelancerName: s.freelancerName,
      dealFeeIDR: Math.max(0, Math.round(Number(s.dealFeeIDR) || 0)),
    })),
  };
}
