import type { AdminPerformanceTarget, StudioId } from '@/lib/workspace-store';
import { roundUsd } from '@/lib/finance-engine';

export interface AdminTargetAccountInput {
  id: string;
  name: string;
  platform?: string;
  adminName?: string | null;
  picUserId?: string | null;
  w1?: number;
  w2?: number;
  w3?: number;
  w4?: number;
  status?: string;
}

export interface AdminTargetUserInput {
  id: string;
  full_name?: string | null;
  assigned_account_ids?: string[] | null;
  is_active?: boolean;
}

export interface GroupedAdminTargetRow extends AdminPerformanceTarget {
  personKey: string;
  adminUserId: string | null;
  accountIds: string[];
  accountNames: string[];
  sharePct: number;
}

export interface ResolvedAccountTarget {
  scope: 'studio' | 'account';
  targetUsd: number;
  picName: string | null;
  personKey: string | null;
  accountIds: string[];
  accountCount: number;
  badgeLabel: string | null;
  uniquePicCount: number;
}

const UNASSIGNED_NAME_MARKERS = new Set([
  '',
  '-',
  'belum ditugaskan',
  'belum di-assign',
  'unassigned',
]);

export function normalizeAdminNameKey(name?: string | null): string {
  const cleaned = String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!cleaned || UNASSIGNED_NAME_MARKERS.has(cleaned)) {
    return '';
  }
  return cleaned;
}

export function cleanDisplayAccountName(rawName: string): string {
  const trimmed = String(rawName ?? '').trim();
  if (!trimmed) return 'Akun';
  const parenAfterSlash = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (parenAfterSlash && parenAfterSlash[1]?.trim()) {
    return parenAfterSlash[1].trim();
  }
  const beforeSlash = trimmed.split('/')[0]?.trim();
  return beforeSlash || trimmed;
}

function sanitizePersonKeySlug(personKey: string): string {
  return personKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function resolveAccountPicIdentity(
  account: AdminTargetAccountInput,
  studioUsers: readonly AdminTargetUserInput[] = []
): {
  personKey: string;
  adminUserId: string | null;
  adminName: string;
  isUnassigned: boolean;
} {
  const activeUsers = studioUsers.filter((u) => u.is_active !== false);
  const accIdLower = String(account.id ?? '').trim().toLowerCase();
  const cleanAccLower = cleanDisplayAccountName(account.name).toLowerCase();

  // Priority 1: Studio user roster whose assigned_account_ids explicitly includes this account
  const matchedRosterUser = activeUsers.find((u) =>
    (u.assigned_account_ids ?? []).some((assignedId) => {
      const refLower = String(assignedId ?? '').trim().toLowerCase();
      return (
        Boolean(refLower) &&
        (refLower === accIdLower ||
          (cleanAccLower && refLower === cleanAccLower))
      );
    })
  );
  if (matchedRosterUser && matchedRosterUser.full_name?.trim()) {
    return {
      personKey: `user:${matchedRosterUser.id.trim().toLowerCase()}`,
      adminUserId: matchedRosterUser.id,
      adminName: matchedRosterUser.full_name.trim(),
      isUnassigned: false,
    };
  }

  // Priority 2: Account explicit picUserId
  const rawPicUserId = String(account.picUserId ?? '').trim();
  if (rawPicUserId) {
    const byId = activeUsers.find(
      (u) => u.id.trim().toLowerCase() === rawPicUserId.toLowerCase()
    );
    const displayName =
      byId?.full_name?.trim() ||
      (normalizeAdminNameKey(account.adminName) ? account.adminName!.trim() : '') ||
      'Admin Studio';
    return {
      personKey: `user:${rawPicUserId.toLowerCase()}`,
      adminUserId: rawPicUserId,
      adminName: displayName,
      isUnassigned: false,
    };
  }

  // Priority 3: Explicit account.adminName (upgrade to user:<id> if name matches roster user)
  const normAdminName = normalizeAdminNameKey(account.adminName);
  if (normAdminName) {
    const matchedByName = activeUsers.find(
      (u) => normalizeAdminNameKey(u.full_name) === normAdminName
    );
    if (matchedByName && matchedByName.full_name?.trim()) {
      return {
        personKey: `user:${matchedByName.id.trim().toLowerCase()}`,
        adminUserId: matchedByName.id,
        adminName: matchedByName.full_name.trim(),
        isUnassigned: false,
      };
    }
    return {
      personKey: `name:${normAdminName}`,
      adminUserId: null,
      adminName: account.adminName!.trim().replace(/\s+/g, ' '),
      isUnassigned: false,
    };
  }

  // Priority 4: Unassigned accounts remain isolated per account ID
  return {
    personKey: `unassigned:${accIdLower || cleanAccLower || 'unknown'}`,
    adminUserId: null,
    adminName: 'Belum ditugaskan',
    isUnassigned: true,
  };
}

export function groupAdminTargetsByPerson(params: {
  studioId: StudioId;
  studioSlug: string;
  accounts: readonly AdminTargetAccountInput[];
  studioUsers?: readonly AdminTargetUserInput[];
  savedTargets?: readonly AdminPerformanceTarget[];
  defaultBonusPoolIDR?: number;
}): GroupedAdminTargetRow[] {
  const {
    studioId,
    studioSlug,
    accounts,
    studioUsers = [],
    savedTargets = [],
    defaultBonusPoolIDR = 1_650_000,
  } = params;

  interface PersonAccumulator {
    personKey: string;
    adminUserId: string | null;
    adminName: string;
    isUnassigned: boolean;
    accountIds: string[];
    accountNames: string[];
    firstAccount: AdminTargetAccountInput;
  }

  const personMap = new Map<string, PersonAccumulator>();

  for (const acc of accounts) {
    const identity = resolveAccountPicIdentity(acc, studioUsers);
    const cleanAccName = cleanDisplayAccountName(acc.name);
    const existing = personMap.get(identity.personKey);
    if (existing) {
      if (!existing.accountIds.some((id) => id.toLowerCase() === acc.id.toLowerCase())) {
        existing.accountIds.push(acc.id);
      }
      if (
        !existing.accountNames.some(
          (n) => n.toLowerCase() === cleanAccName.toLowerCase()
        )
      ) {
        existing.accountNames.push(cleanAccName);
      }
      continue;
    }

    personMap.set(identity.personKey, {
      personKey: identity.personKey,
      adminUserId: identity.adminUserId,
      adminName: identity.adminName,
      isUnassigned: identity.isUnassigned,
      accountIds: [acc.id],
      accountNames: [cleanAccName],
      firstAccount: acc,
    });
  }

  const groups = Array.from(personMap.values());
  const groupCount = Math.max(1, groups.length);
  const defaultShare = Math.round((100 / groupCount) * 10) / 10;
  const fallbackPoolFromSaved = savedTargets.find(
    (s) => typeof s.bonusPoolIDR === 'number' && Number.isFinite(s.bonusPoolIDR)
  )?.bonusPoolIDR;
  const resolvedDefaultPool =
    typeof fallbackPoolFromSaved === 'number' && fallbackPoolFromSaved >= 0
      ? Math.round(fallbackPoolFromSaved)
      : defaultBonusPoolIDR;

  return groups.map((group, idx) => {
    const groupIdSet = new Set(group.accountIds.map((id) => id.toLowerCase()));
    const groupCleanNameSet = new Set(
      group.accountNames.map((n) => n.toLowerCase())
    );
    const normGroupName = normalizeAdminNameKey(group.adminName);

    // Phase A: Canonical personKey, adminUserId, or exact adminName matches
    const personMatches = savedTargets.filter((s) => {
      if (s.personKey && s.personKey === group.personKey) return true;
      if (
        group.adminUserId &&
        s.adminUserId &&
        s.adminUserId.trim().toLowerCase() === group.adminUserId.toLowerCase()
      ) {
        return true;
      }
      if (!group.isUnassigned && normGroupName) {
        return normalizeAdminNameKey(s.adminName) === normGroupName;
      }
      return false;
    });

    // Phase B: Legacy accountId / accountName fallback (only when saved row is not tied to another person)
    const legacyAccountMatches = savedTargets.filter((s) => {
      if (personMatches.includes(s)) return false;
      if (s.personKey && s.personKey !== group.personKey) return false;
      if (
        s.adminUserId &&
        group.adminUserId &&
        s.adminUserId.trim().toLowerCase() !== group.adminUserId.toLowerCase()
      ) {
        return false;
      }
      const savedNameNorm = normalizeAdminNameKey(s.adminName);
      if (!group.isUnassigned && savedNameNorm && normGroupName && savedNameNorm !== normGroupName) {
        return false;
      }
      const savedIds = [
        s.accountId,
        ...(Array.isArray(s.accountIds) ? s.accountIds : []),
      ]
        .map((id) => String(id ?? '').trim().toLowerCase())
        .filter(Boolean);
      if (savedIds.some((id) => groupIdSet.has(id))) {
        return true;
      }
      const savedCleanAcc = cleanDisplayAccountName(s.accountName).toLowerCase();
      return Boolean(savedCleanAcc) && groupCleanNameSet.has(savedCleanAcc);
    });

    const canonicalRow =
      personMatches.find((s) => s.personKey === group.personKey) ??
      personMatches[0];
    const allMatched =
      personMatches.length > 0 ? personMatches : legacyAccountMatches;

    let resolvedTargetUSD = idx === 0 ? 1400 : 1000;
    if (canonicalRow && Number.isFinite(Number(canonicalRow.targetUSD))) {
      resolvedTargetUSD = Math.max(0, roundUsd(Number(canonicalRow.targetUSD)));
    } else if (allMatched.length > 0) {
      const positiveTargets = allMatched
        .map((m) => Number(m.targetUSD))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (positiveTargets.length > 0) {
        // Collapse legacy per-account rows into one person target without summing them
        resolvedTargetUSD = roundUsd(Math.max(...positiveTargets));
      } else {
        const firstValid = allMatched.find((m) =>
          Number.isFinite(Number(m.targetUSD))
        );
        if (firstValid) {
          resolvedTargetUSD = Math.max(0, roundUsd(Number(firstValid.targetUSD)));
        }
      }
    }

    const resolvedBonusPool =
      canonicalRow && Number.isFinite(Number(canonicalRow.bonusPoolIDR))
        ? Math.max(0, Math.round(Number(canonicalRow.bonusPoolIDR)))
        : (allMatched.find((m) => Number.isFinite(Number(m.bonusPoolIDR)))
            ?.bonusPoolIDR ?? resolvedDefaultPool);

    const resolvedSharePct =
      canonicalRow &&
      typeof canonicalRow.sharePct === 'number' &&
      Number.isFinite(canonicalRow.sharePct)
        ? Math.max(0, Math.min(100, roundUsd(canonicalRow.sharePct)))
        : (allMatched.find(
            (m) => typeof m.sharePct === 'number' && Number.isFinite(m.sharePct)
          )?.sharePct ?? defaultShare);

    const resolvedNotes =
      canonicalRow?.notes !== undefined
        ? canonicalRow.notes
        : allMatched.find((m) => typeof m.notes === 'string' && m.notes.length > 0)
            ?.notes;

    const resolvedRating =
      canonicalRow?.rating !== undefined
        ? canonicalRow.rating
        : allMatched.find(
            (m) =>
              typeof m.rating === 'number' &&
              Number.isFinite(m.rating) &&
              m.rating >= 1 &&
              m.rating <= 5
          )?.rating;

    const primaryAccountId = group.accountIds[0] ?? group.firstAccount.id;
    const joinedAccountNames = group.accountNames.join(', ');
    const fallbackRowId = `adm-perf-${studioSlug}-${sanitizePersonKeySlug(group.personKey) || primaryAccountId}`;

    return {
      id: canonicalRow?.id ?? fallbackRowId,
      studioId,
      personKey: group.personKey,
      adminUserId: group.adminUserId,
      adminName: group.adminName,
      accountId: primaryAccountId,
      accountName: joinedAccountNames || cleanDisplayAccountName(group.firstAccount.name),
      accountIds: [...group.accountIds],
      accountNames: [...group.accountNames],
      targetUSD: resolvedTargetUSD,
      bonusPoolIDR: Math.max(0, Math.round(resolvedBonusPool)),
      sharePct: Math.max(0, Math.min(100, roundUsd(resolvedSharePct))),
      ...(resolvedNotes !== undefined ? { notes: resolvedNotes } : {}),
      ...(resolvedRating !== undefined ? { rating: resolvedRating } : {}),
    };
  });
}

export function sumUniqueAdminTargets(
  groupedTargets: readonly { id: string; personKey?: string; targetUSD: number }[]
): number {
  const seen = new Set<string>();
  let total = 0;
  for (const row of groupedTargets) {
    const key = ((row.personKey ?? row.id) || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const val = Number(row.targetUSD);
    if (Number.isFinite(val) && val > 0) {
      total = roundUsd(total + val);
    }
  }
  return roundUsd(total);
}

export type StudioTargetBalanceStatus = 'unset' | 'matched' | 'under' | 'over';

export interface AdminShareCalculationResult<
  T extends { id: string; personKey?: string; targetUSD: number; sharePct?: number },
> {
  rows: Array<T & { sharePct: number }>;
  totalSharePct: number;
  sumAdminTargetsUsd: number;
  explicitStudioTargetUsd: number;
  effectiveDenominatorUsd: number;
  deltaUsd: number;
  status: StudioTargetBalanceStatus;
}

/**
 * Auto-calculates each admin's bonus % Share from their personal target USD
 * divided by Studio Target USD (falling back to the sum of unique admin targets
 * when explicit studioTargetUsd is unset/0).
 */
export function computeAdminSharePercentages<
  T extends { id: string; personKey?: string; targetUSD: number; sharePct?: number },
>(
  rows: readonly T[],
  studioTargetUsd?: number | null
): AdminShareCalculationResult<T> {
  const sumAdminTargetsUsd = sumUniqueAdminTargets(rows);
  const explicitStudioTargetUsd =
    typeof studioTargetUsd === 'number' &&
    Number.isFinite(studioTargetUsd) &&
    studioTargetUsd > 0
      ? roundUsd(studioTargetUsd)
      : 0;
  const effectiveDenominatorUsd =
    explicitStudioTargetUsd > 0 ? explicitStudioTargetUsd : sumAdminTargetsUsd;

  const updatedRows = rows.map((row) => {
    const safeTarget =
      typeof row.targetUSD === 'number' && Number.isFinite(row.targetUSD) && row.targetUSD > 0
        ? roundUsd(row.targetUSD)
        : 0;
    const sharePct =
      effectiveDenominatorUsd > 0
        ? Math.round(((safeTarget / effectiveDenominatorUsd) * 100 + Number.EPSILON) * 10) /
          10
        : 0;
    return {
      ...row,
      sharePct,
    };
  });

  const totalSharePct =
    Math.round(
      (updatedRows.reduce((s, r) => s + r.sharePct, 0) + Number.EPSILON) * 10
    ) / 10;

  const deltaUsd =
    explicitStudioTargetUsd > 0
      ? roundUsd(sumAdminTargetsUsd - explicitStudioTargetUsd)
      : 0;

  const status: StudioTargetBalanceStatus =
    explicitStudioTargetUsd <= 0
      ? 'unset'
      : Math.abs(deltaUsd) < 0.01
        ? 'matched'
        : deltaUsd < 0
          ? 'under'
          : 'over';

  return {
    rows: updatedRows,
    totalSharePct,
    sumAdminTargetsUsd,
    explicitStudioTargetUsd,
    effectiveDenominatorUsd,
    deltaUsd,
    status,
  };
}

export function resolveTargetForAccountView(params: {
  accountId: string;
  accounts: readonly AdminTargetAccountInput[];
  groupedTargets: readonly GroupedAdminTargetRow[];
  studioTargetUsd?: number | null;
  fallbackStudioTargetUsd?: number;
}): ResolvedAccountTarget {
  const {
    accountId,
    accounts,
    groupedTargets,
    studioTargetUsd,
    fallbackStudioTargetUsd = 0,
  } = params;
  const cleanId = String(accountId ?? '').trim();
  const uniquePicCount = new Set(
    groupedTargets.map((g) => (g.personKey || g.id).toLowerCase())
  ).size;

  if (!cleanId || cleanId === 'ALL') {
    const explicitStudioTarget =
      typeof studioTargetUsd === 'number' &&
      Number.isFinite(studioTargetUsd) &&
      studioTargetUsd > 0
        ? roundUsd(studioTargetUsd)
        : 0;
    const studioTotal =
      explicitStudioTarget > 0
        ? explicitStudioTarget
        : groupedTargets.length > 0
          ? sumUniqueAdminTargets(groupedTargets)
          : Math.max(0, roundUsd(fallbackStudioTargetUsd));
    return {
      scope: 'studio',
      targetUsd: studioTotal,
      picName: null,
      personKey: null,
      accountIds: accounts.map((a) => a.id),
      accountCount: accounts.length,
      badgeLabel:
        uniquePicCount > 0
          ? `Target Studio · ${uniquePicCount} PIC`
          : explicitStudioTarget > 0
            ? 'Target Studio'
            : null,
      uniquePicCount,
    };
  }

  const targetLow = cleanId.toLowerCase();
  const matchedAcc = accounts.find((a) => a.id.toLowerCase() === targetLow);
  const matchedCleanName = matchedAcc
    ? cleanDisplayAccountName(matchedAcc.name).toLowerCase()
    : '';

  const matchedPic =
    groupedTargets.find(
      (g) =>
        g.accountIds.some((id) => id.toLowerCase() === targetLow) ||
        g.accountId.toLowerCase() === targetLow
    ) ??
    (matchedCleanName
      ? groupedTargets.find((g) =>
          g.accountNames.some((n) => n.toLowerCase() === matchedCleanName)
        )
      : undefined);

  if (matchedPic) {
    const accCount = Math.max(1, matchedPic.accountIds.length);
    const badgeLabel =
      accCount > 1
        ? `Target PIC · ${matchedPic.adminName} (${accCount} akun)`
        : `Target PIC · ${matchedPic.adminName}`;
    return {
      scope: 'account',
      targetUsd: Math.max(0, roundUsd(matchedPic.targetUSD)),
      picName: matchedPic.adminName,
      personKey: matchedPic.personKey,
      accountIds: [...matchedPic.accountIds],
      accountCount: accCount,
      badgeLabel,
      uniquePicCount,
    };
  }

  return {
    scope: 'account',
    targetUsd: Math.max(0, roundUsd(fallbackStudioTargetUsd)),
    picName: null,
    personKey: null,
    accountIds: [cleanId],
    accountCount: 1,
    badgeLabel: null,
    uniquePicCount,
  };
}

export function updateAdminPersonTarget(
  groupedTargets: readonly GroupedAdminTargetRow[],
  personKeyOrAccountId: string,
  nextTargetUsd: number
): GroupedAdminTargetRow[] {
  const needle = String(personKeyOrAccountId ?? '').trim().toLowerCase();
  const safeVal = Math.max(0, roundUsd(Number(nextTargetUsd) || 0));
  return groupedTargets.map((row) => {
    const matches =
      row.personKey.toLowerCase() === needle ||
      row.id.toLowerCase() === needle ||
      row.accountId.toLowerCase() === needle ||
      row.accountIds.some((id) => id.toLowerCase() === needle);
    return matches ? { ...row, targetUSD: safeVal } : row;
  });
}

export function filterGroupedAdminTargetsForViewer(
  groupedTargets: readonly GroupedAdminTargetRow[],
  viewer: {
    name?: string | null;
    email?: string | null;
    id?: string | null;
    dbUserId?: string | null;
  },
  visibleAccountIds: ReadonlySet<string>,
  isTier4Admin: boolean
): GroupedAdminTargetRow[] {
  if (!isTier4Admin) {
    return [...groupedTargets];
  }
  const visibleLower = new Set(
    Array.from(visibleAccountIds).map((id) => id.trim().toLowerCase())
  );
  const viewerIdsLower = new Set(
    [viewer.id, viewer.dbUserId]
      .map((v) => String(v ?? '').trim().toLowerCase())
      .filter(Boolean)
  );
  const viewerNameNorm = normalizeAdminNameKey(viewer.name);
  const viewerEmailNorm = String(viewer.email ?? '').trim().toLowerCase();

  return groupedTargets.filter((row) => {
    if (
      row.accountIds.some((id) => visibleLower.has(id.trim().toLowerCase())) ||
      visibleLower.has(row.accountId.trim().toLowerCase())
    ) {
      return true;
    }
    if (row.adminUserId && viewerIdsLower.has(row.adminUserId.trim().toLowerCase())) {
      return true;
    }
    const rowNameNorm = normalizeAdminNameKey(row.adminName);
    if (viewerNameNorm && rowNameNorm && rowNameNorm === viewerNameNorm) {
      return true;
    }
    const rowRawLower = String(row.adminName ?? '').trim().toLowerCase();
    if (viewerEmailNorm && rowRawLower && rowRawLower === viewerEmailNorm) {
      return true;
    }
    return false;
  });
}
