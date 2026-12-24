// ============================================================================
// SANTHER — PURE PER-WEEK & FULL-MONTH DAILY -> WEEKLY SYNC AGGREGATOR
// Pure TypeScript · Zero React / Next / Supabase imports · Single Source of Truth
// ============================================================================

import {
  calculateOrderFinancials,
  cleanStudioAccountDisplayName,
  DEFAULT_FX_RATE,
  isFiverrPlatform,
  normalizePlatformDisplay,
  resolveFxRate,
  roundUsd,
  resolveReportRevenueUsd,
  summarizeAccountOrders,
  usdToIdr,
  type AccountOrdersSummary,
} from './finance-engine';

export type WeeklySyncScope = 'W1' | 'W2' | 'W3' | 'W4' | 'ALL';
export type WeeklySyncWeekScope = 'W1' | 'W2' | 'W3' | 'W4';

export interface ProductBreakdownItem {
  label: string;
  count: number;
}

export interface WeeklyAccountSyncAccountInput {
  id: string;
  name?: string;
  platform: string;
}

export interface WeeklyAccountSyncInboxInput {
  id?: string;
  accountId: string;
  accountName?: string | null;
  week?: 1 | 2 | 3 | 4 | number | string | null;
  date?: string | null;
  clientName?: string;
  product?: string | null;
  platform?: string | null;
  status?: string | null;
  agreedValueUSD?: number;
  realValueUSD?: number;
  feePct?: number | null;
  paymentMethod?: string | null;
}

export interface WeeklyAccountSyncOrderInput {
  id?: string;
  accountId: string;
  accountName?: string | null;
  week?: 1 | 2 | 3 | 4 | number | string | null;
  orderInDate?: string | null;
  doneDate?: string | null;
  clientName?: string;
  product?: string | null;
  platform?: string | null;
  status?: string | null;
  isDone?: boolean;
  agreedValueUSD?: number;
  realValueUSD?: number;
  partialUSD?: number;
  boostTipUSD?: number;
  paymentMethod?: string | null;
  /** LTK transfer status (Sudah Bayar). */
  isTransferred?: boolean | null;
  notes?: string | null;
  carriedPaid?: boolean | null;
}

export interface WeeklyAccountActivityResult {
  accountId: string;
  platform: string;
  selectedWeek: WeeklySyncScope;
  fxRate: number;
  newChat: {
    count: number;
    items: ProductBreakdownItem[];
  };
  newOrder: {
    count: number;
    items: ProductBreakdownItem[];
  };
  newPayment: {
    count: number;
    totalUsd: number;
    totalIdr: number;
    items: ProductBreakdownItem[];
  };
  completed: {
    count: number;
    earnUsd: number;
    earnIdr: number;
    tipUsd: number;
    tipIdr: number;
  };
  completedItems: ProductBreakdownItem[];
  ordersDetail: {
    inProgress: number;
    inRevision: number;
    waitlist: number;
    delivered: number;
  };
  activeOrderSlots: {
    totalCount: number;
    items: ProductBreakdownItem[];
  };
  queueCount: number;
  potentialQueueUsd: number;
  potentialQueueIdr: number;
  activeOrderPartialUsd: number;
  activeOrderPartialCount: number;
  pendingFiverrUsd: number;
  pendingFiverrCount: number;
  realEarnUsd: number;
  realEarnIdr: number;
  projectedTotalUsd: number;
  projectedTotalIdr: number;
  paymentRailSplit: AccountOrdersSummary['paymentRailSplit'];
}

export interface MonthlyAccountActivityResult
  extends WeeklyAccountActivityResult {
  byWeek: Record<WeeklySyncWeekScope, WeeklyAccountActivityResult>;
}

const WEEK_SCOPE_TO_NUM: Record<WeeklySyncWeekScope, 1 | 2 | 3 | 4> = {
  W1: 1,
  W2: 2,
  W3: 3,
  W4: 4,
};

function parseDayMonthWeek(isoDate?: string | null): 1 | 2 | 3 | 4 | null {
  const clean = (isoDate ?? '').trim();
  const match = clean.match(/^\d{4}-\d{2}-(\d{2})$/);
  if (!match) return null;
  const day = Number(match[1]);
  if (!Number.isFinite(day) || day < 1) return null;
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  return 4;
}

/**
 * Resolves explicit week (1..4) first; falls back to doneDate (for completed items),
 * then orderInDate, then entry date, defaulting to 1.
 */
export function resolveSyncWeekNumber(input: {
  week?: number | string | null;
  doneDate?: string | null;
  orderInDate?: string | null;
  date?: string | null;
}): 1 | 2 | 3 | 4 {
  if (typeof input.week === 'number' && Number.isFinite(input.week)) {
    const truncated = Math.trunc(input.week);
    if (truncated >= 1 && truncated <= 4) {
      return truncated as 1 | 2 | 3 | 4;
    }
  }
  const str = String(input.week ?? '')
    .trim()
    .toUpperCase();
  if (str === 'W1' || str === '1' || str === 'WEEK 1') return 1;
  if (str === 'W2' || str === '2' || str === 'WEEK 2') return 2;
  if (str === 'W3' || str === '3' || str === 'WEEK 3') return 3;
  if (str === 'W4' || str === '4' || str === 'WEEK 4') return 4;

  if (
    input.week !== undefined &&
    input.week !== null &&
    String(input.week).trim() !== ''
  ) {
    console.warn(
      '[resolveSyncWeekNumber] Malformed week coerced via date/W1 fallback',
      {
        week: input.week,
        doneDate: input.doneDate ?? null,
        orderInDate: input.orderInDate ?? null,
        date: input.date ?? null,
      }
    );
  }

  const fromDate =
    parseDayMonthWeek(input.doneDate) ??
    parseDayMonthWeek(input.orderInDate) ??
    parseDayMonthWeek(input.date);
  if (fromDate) return fromDate;

  console.warn(
    '[resolveSyncWeekNumber] Missing or malformed week & dates coerced to W1 fallback',
    {
      week: input.week ?? null,
      doneDate: input.doneDate ?? null,
      orderInDate: input.orderInDate ?? null,
      date: input.date ?? null,
    }
  );
  return 1;
}

function normalizeProductDisplayLabel(raw?: string | null): string {
  const collapsed = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return collapsed || 'Umum';
}

function isUpperCaseDominant(label: string): boolean {
  const hasLower = /[a-z]/.test(label);
  const hasUpper = /[A-Z]/.test(label);
  return hasUpper && !hasLower && label.length > 3;
}

/**
 * Groups product names case-insensitively (`Anime illust` + `anime illust` -> 1 bucket),
 * falls back blank names to `'Umum'`, and sorts descending by `count` then alphabetically.
 */
export function groupProductsCaseInsensitive(
  rawProducts: ReadonlyArray<string | null | undefined>
): ProductBreakdownItem[] {
  const buckets = new Map<string, { label: string; count: number }>();

  for (const raw of rawProducts) {
    const label = normalizeProductDisplayLabel(raw);
    const key = label.toLowerCase();
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { label, count: 1 });
      continue;
    }
    existing.count += 1;
    // Prefer nicely capitalized mixed-case display label over all-lowercase/ALLCAPS duplicates
    if (
      (existing.label === existing.label.toLowerCase() ||
        isUpperCaseDominant(existing.label)) &&
      label !== label.toLowerCase() &&
      !isUpperCaseDominant(label)
    ) {
      existing.label = label;
    }
  }

  return Array.from(buckets.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label)
  );
}

const SYNC_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeAccountIdentityVariants(raw?: string | null): string[] {
  const collapsed = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!collapsed) return [];
  const slug = collapsed.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const compact = collapsed.replace(/[^a-z0-9]+/g, '');
  return Array.from(new Set([collapsed, slug, compact].filter(Boolean)));
}

/**
 * Matches a Daily Sheet inbox or order row to a studio account by canonical UUID/ID first,
 * with safe normalized name/slug fallback when `entry.accountId` is non-UUID and not owned by
 * another known studio account.
 */
export function matchesSyncAccount(
  entry: {
    accountId?: string | null;
    accountName?: string | null;
    platform?: string | null;
  },
  account: { id: string; name?: string; platform?: string },
  knownAccountIdsLower?: ReadonlySet<string>
): boolean {
  const accIdLow = (account.id ?? '').trim().toLowerCase();
  const entryIdLow = (entry.accountId ?? '').trim().toLowerCase();
  if (accIdLow && entryIdLow === accIdLow) {
    return true;
  }

  // If the entry points to a UUID or another known canonical account ID, never fallback-match by name.
  if (
    entryIdLow &&
    (SYNC_UUID_REGEX.test(entryIdLow) || knownAccountIdsLower?.has(entryIdLow))
  ) {
    return false;
  }

  const entryPlat = (entry.platform ?? '').trim();
  const accPlat = (account.platform ?? '').trim();
  if (
    entryPlat &&
    accPlat &&
    normalizePlatformDisplay(entryPlat).toLowerCase() !==
      normalizePlatformDisplay(accPlat).toLowerCase()
  ) {
    return false;
  }

  const accVariants = new Set<string>();
  for (const cand of [
    account.id,
    account.name,
    cleanStudioAccountDisplayName(account.name || account.id),
  ]) {
    for (const v of normalizeAccountIdentityVariants(cand)) {
      accVariants.add(v);
    }
  }
  if (accVariants.size === 0) return false;

  const entryCandidates = [entry.accountId, entry.accountName];
  for (const cand of entryCandidates) {
    for (const v of normalizeAccountIdentityVariants(cand)) {
      if (accVariants.has(v)) {
        return true;
      }
    }
  }
  return false;
}

function isCanceledOrderStatus(status?: string | null): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return (
    norm === 'canceled' ||
    norm === 'cancelled' ||
    norm === 'cancel' ||
    norm === 'refund' ||
    norm === 'refunded'
  );
}

function isDoneOrderStatus(status?: string | null, isDone?: boolean): boolean {
  if (isCanceledOrderStatus(status)) return false;
  if (isDone) return true;
  const norm = (status ?? '').trim().toLowerCase();
  return (
    norm === 'done' ||
    norm === 'completed' ||
    norm === 'finished' ||
    norm === 'selesai' ||
    norm === 'delivered'
  );
}

function normalizePairKey(clientName?: string, product?: string | null): string {
  const c = (clientName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const p = normalizeProductDisplayLabel(product).toLowerCase();
  return `${c}::${p}`;
}

function resolveInboxNetUsd(
  inb: WeeklyAccountSyncInboxInput,
  accountPlatform: string,
  fxRate: number
): number {
  if (inb.realValueUSD !== undefined && inb.realValueUSD !== null) {
    return Math.max(0, roundUsd(inb.realValueUSD));
  }
  return calculateOrderFinancials({
    platform: inb.platform ?? accountPlatform,
    agreedUsd: inb.agreedValueUSD ?? 0,
    paymentMethod: inb.paymentMethod,
    feePct: inb.feePct,
    fxRate,
  }).netRealUsd;
}

function resolveOrderNetUsd(
  ord: WeeklyAccountSyncOrderInput,
  accountPlatform: string,
  fxRate: number
): number {
  if (ord.realValueUSD !== undefined && ord.realValueUSD !== null) {
    return Math.max(0, roundUsd(ord.realValueUSD));
  }
  return calculateOrderFinancials({
    platform: ord.platform ?? accountPlatform,
    agreedUsd: ord.agreedValueUSD ?? 0,
    boostTipUsd: ord.boostTipUSD ?? 0,
    paymentMethod: ord.paymentMethod,
    fxRate,
  }).netRealUsd;
}

/**
 * Computes per-week (`W1`–`W4`) or full-month (`ALL`) account activity metrics
 * strictly derived from Daily Sheet `inboxEntries` and `orderEntries`.
 */
export function computeWeeklyAccountActivityFromDaily(
  account: WeeklyAccountSyncAccountInput,
  inboxEntries: readonly WeeklyAccountSyncInboxInput[],
  orderEntries: readonly WeeklyAccountSyncOrderInput[],
  selectedWeek: WeeklySyncScope = 'ALL',
  fxRate: number = DEFAULT_FX_RATE,
  options?: {
    knownAccountIdsLower?: ReadonlySet<string>;
    /** Graviora: report LTK as Earning (all LTK orders, paid + unpaid). */
    ltkAsEarning?: boolean;
  }
): WeeklyAccountActivityResult {
  const fx = resolveFxRate(fxRate);
  const targetWeekNum =
    selectedWeek === 'ALL' ? null : WEEK_SCOPE_TO_NUM[selectedWeek];

  const allAccountInboxes = inboxEntries
    .filter((inb) =>
      matchesSyncAccount(inb, account, options?.knownAccountIdsLower)
    )
    .map((inb) => ({
      ...inb,
      accountId: account.id,
      product: inb.product ?? undefined,
    }));

  const allAccountOrders = orderEntries
    .filter((ord) =>
      matchesSyncAccount(ord, account, options?.knownAccountIdsLower)
    )
    .map((ord) => ({
      ...ord,
      accountId: account.id,
      product: ord.product ?? undefined,
    }));

  const scopedInboxes =
    targetWeekNum === null
      ? allAccountInboxes
      : allAccountInboxes.filter(
          (inb) =>
            resolveSyncWeekNumber({
              week: inb.week,
              date: inb.date,
            }) === targetWeekNum
        );

  const scopedOrders =
    targetWeekNum === null
      ? allAccountOrders
      : allAccountOrders.filter((ord) => {
          const doneFlag = isDoneOrderStatus(ord.status, ord.isDone);
          return (
            resolveSyncWeekNumber({
              week: ord.week,
              doneDate: doneFlag ? ord.doneDate : null,
              orderInDate: ord.orderInDate,
            }) === targetWeekNum
          );
        });

  // 1. Inbox Progress slices (strictly scoped to selectedWeek):
  // - newChat: ALL inbox rows in week EXCLUDING status === 'Partial'
  // - newOrder: ONLY status === 'Place Order'
  // - newPayment: ONLY status === 'Partial' (+ sum of net realValueUSD after % Cut)
  const chatRows = scopedInboxes.filter(
    (inb) => (inb.status ?? '').trim().toLowerCase() !== 'partial'
  );
  const orderPlacedInboxRows = scopedInboxes.filter(
    (inb) => (inb.status ?? '').trim().toLowerCase() === 'place order'
  );
  const partialPaymentInboxRows = scopedInboxes.filter(
    (inb) => (inb.status ?? '').trim().toLowerCase() === 'partial'
  );

  const newPaymentTotalUsd = roundUsd(
    partialPaymentInboxRows.reduce(
      (sum, inb) => sum + resolveInboxNetUsd(inb, account.platform, fx),
      0
    )
  );

  // Completed in Week N (Last 7 Days Activity -> Completed)
  const scopedNonCanceledOrders = scopedOrders.filter(
    (ord) => !isCanceledOrderStatus(ord.status)
  );
  const weekDoneOrders = scopedNonCanceledOrders.filter((ord) =>
    isDoneOrderStatus(ord.status, ord.isDone)
  );

  const completedEarnUsd = roundUsd(
    weekDoneOrders.reduce(
      (sum, ord) => sum + resolveOrderNetUsd(ord, account.platform, fx),
      0
    )
  );
  const completedTipUsd = roundUsd(
    weekDoneOrders.reduce(
      (sum, ord) => sum + Math.max(0, roundUsd(ord.boostTipUSD ?? 0)),
      0
    )
  );

  // 2. Live Period-Wide Pipeline & Potensi Pendapatan (includes active orders from earlier weeks & carry-overs)
  const allNonCanceledOrders = allAccountOrders.filter(
    (ord) => !isCanceledOrderStatus(ord.status)
  );
  const allDoneOrders = allNonCanceledOrders.filter((ord) =>
    isDoneOrderStatus(ord.status, ord.isDone)
  );
  const allActiveOrders = allNonCanceledOrders.filter(
    (ord) => !isDoneOrderStatus(ord.status, ord.isDone)
  );

  let inProgress = 0;
  let inRevision = 0;
  let waitlist = 0;
  for (const ord of allActiveOrders) {
    const stLow = (ord.status ?? '').trim().toLowerCase();
    if (stLow === 'wip' || stLow === 'in progress' || stLow === 'ongoing') {
      inProgress += 1;
    } else if (stLow === 'revision' || stLow === 'revisi') {
      inRevision += 1;
    } else {
      waitlist += 1;
    }
  }
  const delivered = allDoneOrders.length;

  // 3. Active Order Slots (all active !isDone orders + unlinked Place Order inbox rows across period)
  const existingOrderPairCounts = new Map<string, number>();
  for (const ord of allNonCanceledOrders) {
    const pairKey = normalizePairKey(ord.clientName, ord.product);
    existingOrderPairCounts.set(
      pairKey,
      (existingOrderPairCounts.get(pairKey) ?? 0) + 1
    );
  }
  const allPlaceOrderInboxes = allAccountInboxes.filter(
    (inb) => (inb.status ?? '').trim().toLowerCase() === 'place order'
  );
  const unlinkedPlaceOrders: WeeklyAccountSyncInboxInput[] = [];
  for (const inb of allPlaceOrderInboxes) {
    const pairKey = normalizePairKey(inb.clientName, inb.product);
    const remaining = existingOrderPairCounts.get(pairKey) ?? 0;
    if (remaining > 0) {
      existingOrderPairCounts.set(pairKey, remaining - 1);
    } else {
      unlinkedPlaceOrders.push(inb);
    }
  }

  const activeSlotProducts = [
    ...allActiveOrders.map((o) => o.product),
    ...unlinkedPlaceOrders.map((i) => i.product),
  ];
  const activeSlotBreakdown = groupProductsCaseInsensitive(activeSlotProducts);

  // 4. Financial Engine Auto-Counter:
  // - Realized Earn (`realEarnUsd`) stays strictly scoped to `selectedWeek` (W1+W2+W3+W4 = Monthly)
  // - Active Backlog (`pendingFiverrUsd` / `activeOrderPartialUsd`) spans full active period
  const weekRealSummary = summarizeAccountOrders(scopedOrders, fx, {
    accountId: account.id,
    accounts: [{ id: account.id, platform: account.platform }],
    inboxEntries: scopedInboxes,
  });

  const fullOrderSummary = summarizeAccountOrders(allAccountOrders, fx, {
    accountId: account.id,
    accounts: [{ id: account.id, platform: account.platform }],
    inboxEntries: allAccountInboxes,
  });

  const activePartialOrders = allActiveOrders.filter(
    (ord) => Math.max(0, roundUsd(ord.partialUSD ?? 0)) > 0
  );
  const activeOrderPartialUsd = roundUsd(
    activePartialOrders.reduce(
      (sum, ord) => sum + Math.max(0, roundUsd(ord.partialUSD ?? 0)),
      0
    )
  );

  const isFiverr = isFiverrPlatform(account.platform);
  const potentialQueueUsd = isFiverr
    ? fullOrderSummary.pendingFiverrUsd
    : activeOrderPartialUsd;
  const queueCount = inProgress + inRevision + waitlist;
  const realEarnUsd = options?.ltkAsEarning
    ? resolveReportRevenueUsd(weekRealSummary, true)
    : weekRealSummary.realizedEarnUsd;
  const projectedTotalUsd = roundUsd(realEarnUsd + potentialQueueUsd);

  return {
    accountId: account.id,
    platform: account.platform,
    selectedWeek,
    fxRate: fx,
    newChat: {
      count: chatRows.length,
      items: groupProductsCaseInsensitive(chatRows.map((i) => i.product)),
    },
    newOrder: {
      count: orderPlacedInboxRows.length,
      items: groupProductsCaseInsensitive(
        orderPlacedInboxRows.map((i) => i.product)
      ),
    },
    newPayment: {
      count: partialPaymentInboxRows.length,
      totalUsd: newPaymentTotalUsd,
      totalIdr: usdToIdr(newPaymentTotalUsd, fx),
      items: groupProductsCaseInsensitive(
        partialPaymentInboxRows.map((i) => i.product)
      ),
    },
    completed: {
      count: weekDoneOrders.length,
      earnUsd: completedEarnUsd,
      earnIdr: usdToIdr(completedEarnUsd, fx),
      tipUsd: completedTipUsd,
      tipIdr: usdToIdr(completedTipUsd, fx),
    },
    completedItems: groupProductsCaseInsensitive(
      weekDoneOrders.map((ord) => ord.product)
    ),
    ordersDetail: {
      inProgress,
      inRevision,
      waitlist,
      delivered,
    },
    activeOrderSlots: {
      totalCount: activeSlotProducts.length,
      items: activeSlotBreakdown,
    },
    queueCount,
    potentialQueueUsd,
    potentialQueueIdr: usdToIdr(potentialQueueUsd, fx),
    activeOrderPartialUsd,
    activeOrderPartialCount: activePartialOrders.length,
    pendingFiverrUsd: fullOrderSummary.pendingFiverrUsd,
    pendingFiverrCount: fullOrderSummary.pendingFiverrCount,
    realEarnUsd,
    realEarnIdr: usdToIdr(realEarnUsd, fx),
    projectedTotalUsd,
    projectedTotalIdr: usdToIdr(projectedTotalUsd, fx),
    paymentRailSplit: weekRealSummary.paymentRailSplit,
  };
}

/**
 * Computes full-month ('ALL') summary together with strict per-week ('W1'..'W4') breakdown.
 */
export function computeMonthlyAccountActivityFromDaily(
  account: WeeklyAccountSyncAccountInput,
  inboxEntries: readonly WeeklyAccountSyncInboxInput[],
  orderEntries: readonly WeeklyAccountSyncOrderInput[],
  fxRate: number = DEFAULT_FX_RATE,
  options?: {
    knownAccountIdsLower?: ReadonlySet<string>;
    /** Graviora: report LTK as Earning (all LTK orders, paid + unpaid). */
    ltkAsEarning?: boolean;
  }
): MonthlyAccountActivityResult {
  const all = computeWeeklyAccountActivityFromDaily(
    account,
    inboxEntries,
    orderEntries,
    'ALL',
    fxRate,
    options
  );
  return {
    ...all,
    byWeek: {
      W1: computeWeeklyAccountActivityFromDaily(
        account,
        inboxEntries,
        orderEntries,
        'W1',
        fxRate,
        options
      ),
      W2: computeWeeklyAccountActivityFromDaily(
        account,
        inboxEntries,
        orderEntries,
        'W2',
        fxRate,
        options
      ),
      W3: computeWeeklyAccountActivityFromDaily(
        account,
        inboxEntries,
        orderEntries,
        'W3',
        fxRate,
        options
      ),
      W4: computeWeeklyAccountActivityFromDaily(
        account,
        inboxEntries,
        orderEntries,
        'W4',
        fxRate,
        options
      ),
    },
  };
}
