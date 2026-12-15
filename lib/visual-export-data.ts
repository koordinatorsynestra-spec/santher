import {
  buildStudioReportBreakdown,
  calculateOrderFinancials,
  calculateStudioFFSummary,
  calculateTargetProgressPct,
  cleanStudioAccountDisplayName,
  computeAutoCounter,
  DEFAULT_FX_RATE,
  idrToUsd,
  isFiverrPlatform,
  normalizeInboxWeekRank,
  normalizePlatformDisplay,
  resolveFxRate,
  roundIdr,
  roundUsd,
  usdToIdr,
  type AutoCounterResult,
  type InboxSummaryRowInput,
  type OrderSummaryRowInput,
  type StudioReportAccountInput,
} from '@/lib/finance-engine';
import { stripFFCategoryPrefix, type FFExpenseGroupLike } from '@/lib/ff-utils';

// ============================================================================
// EDITORIAL VISUAL DESIGN TOKENS (HARD-LOCKED LIGHT EDITORIAL PALETTE)
// ============================================================================

export const EDITORIAL_PALETTE = {
  canvas: '#FAF8F9',
  card: '#FFFFFF',
  border: '#EAE4E9',
  borderStrong: '#DCD3DB',
  heroDark: '#1B1620',
  heroDarkMuted: '#2B2333',
  heroText: '#FAF8F9',
  heroSubtext: '#CFC5D4',
  primary: '#7E5A79',
  primarySoft: '#F3EEF2',
  primaryLight: '#DFD2DE',
  ink: '#1B1620',
  inkSecondary: '#4A4052',
  inkMuted: '#6E6275',
  subtleSurface: '#F3EEF2',
  success: '#10B981',
  successInk: '#047857',
  successSoft: '#ECF8F3',
  warning: '#F59E0B',
  warningInk: '#B45309',
  warningSoft: '#FEF7E6',
  danger: '#E11D48',
  dangerSoft: '#FFF1F2',
  pink: '#EC4899',
  blue: '#3B82F6',
  indigo: '#6366F1',
  teal: '#14B8A6',
} as const;

export const CHART_PALETTE: readonly string[] = [
  '#7E5A79',
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#6366F1',
  '#14B8A6',
];

// ============================================================================
// SHARED INTERFACES & FORMATTERS
// ============================================================================

export type RankedBadgeTone = 'neutral' | 'success' | 'warning' | 'primary';

export interface RankedBarDatum {
  label: string;
  valueUsd: number;
  formattedValue?: string;
  sharePct: number;
  subtitle?: string;
  badge?: string;
  badgeTone?: RankedBadgeTone;
  isOthersAggregate?: boolean;
}

export interface VerticalBarDatum {
  label: string;
  valueUsd: number;
  formattedValue?: string;
  subtitle?: string;
  isActive?: boolean;
}

export interface ProportionSegmentDatum {
  label: string;
  value: number;
  displayValue: string;
  color: string;
  pct: number;
}

export interface DonutSliceDatum {
  label: string;
  valueUsd: number;
  formattedValue?: string;
  sharePct: number;
  color: string;
  meta?: string;
}

export function sanitizeExportFileSegment(raw: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'All';
}

export function formatEditorialUsd(value: number): string {
  const safe = Number.isFinite(value) ? roundUsd(value) : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatEditorialUsdExact(value: number): string {
  const safe = Number.isFinite(value) ? roundUsd(value) : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatEditorialIdr(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  const abs = Math.abs(safe);
  const formatted = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(abs);
  return safe < 0 ? `-${formatted}` : formatted;
}

export function formatEditorialIdrCompact(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  if (abs >= 1_000_000_000) {
    const m = (abs / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
    return `${sign}Rp ${m} M`;
  }
  if (abs >= 1_000_000) {
    const jt = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${sign}Rp ${jt} Jt`;
  }
  if (abs >= 1_000) {
    const rb = Math.round(abs / 1_000);
    return `${sign}Rp ${rb} Rb`;
  }
  return formatEditorialIdr(safe);
}

/**
 * Collapses long ranked lists strictly into Top N (default 5) + "+K lainnya",
 * preserving exact total sum and accurate percentage share.
 */
export function collapseRankedItems<
  T extends {
    label: string;
    valueUsd: number;
    subtitle?: string;
    badge?: string;
    badgeTone?: RankedBadgeTone;
  },
>(
  items: readonly T[],
  maxItems: number = 5,
  options?: {
    formatValue?: (val: number) => string;
    roundMode?: 'usd' | 'idr';
  }
): RankedBarDatum[] {
  const cap = Math.max(1, Math.trunc(maxItems));
  const roundFn = options?.roundMode === 'idr' ? roundIdr : roundUsd;
  const normalized = items
    .map((item) => ({
      label: (item.label || 'Lainnya').trim(),
      valueUsd: Math.max(0, roundFn(item.valueUsd)),
      subtitle: item.subtitle,
      badge: item.badge,
      badgeTone: item.badgeTone,
    }))
    .sort((a, b) => b.valueUsd - a.valueUsd || a.label.localeCompare(b.label));

  if (normalized.length === 0) return [];

  const total = roundFn(
    normalized.reduce((sum, item) => sum + item.valueUsd, 0)
  );

  const visible =
    normalized.length > cap ? normalized.slice(0, cap) : normalized.slice();
  const overflow = normalized.length > cap ? normalized.slice(cap) : [];

  const rows: RankedBarDatum[] = visible.map((item) => ({
    label: item.label,
    valueUsd: item.valueUsd,
    formattedValue: options?.formatValue
      ? options.formatValue(item.valueUsd)
      : undefined,
    sharePct: total > 0 ? Math.round((item.valueUsd / total) * 100) : 0,
    subtitle: item.subtitle,
    badge: item.badge,
    badgeTone: item.badgeTone,
  }));

  if (overflow.length > 0) {
    const othersVal = roundFn(
      overflow.reduce((sum, item) => sum + item.valueUsd, 0)
    );
    rows.push({
      label: `+${overflow.length} lainnya`,
      valueUsd: othersVal,
      formattedValue: options?.formatValue
        ? options.formatValue(othersVal)
        : undefined,
      sharePct: total > 0 ? Math.round((othersVal / total) * 100) : 0,
      subtitle: `${overflow.length} item lainnya`,
      isOthersAggregate: true,
    });
  }

  return rows;
}

/**
 * Pure SVG open-arc path helper (0 deg = 12 o'clock, clockwise) compatible
 * with both standard browser SVG <path> and @react-pdf/renderer <Path>.
 */
export function describeSvgArcPath(
  cx: number,
  cy: number,
  r: number,
  startAngleDeg: number,
  endAngleDeg: number
): string {
  const safeR = Math.max(1, r);
  const rawSweep = endAngleDeg - startAngleDeg;
  const clampedSweep = Math.min(359.9, Math.max(0.1, rawSweep));
  const effectiveEnd = startAngleDeg + clampedSweep;

  const startRad = ((startAngleDeg - 90) * Math.PI) / 180;
  const endRad = ((effectiveEnd - 90) * Math.PI) / 180;

  const x1 = Number((cx + safeR * Math.cos(startRad)).toFixed(3));
  const y1 = Number((cy + safeR * Math.sin(startRad)).toFixed(3));
  const x2 = Number((cx + safeR * Math.cos(endRad)).toFixed(3));
  const y2 = Number((cy + safeR * Math.sin(endRad)).toFixed(3));
  const largeArcFlag = clampedSweep > 180 ? 1 : 0;

  return `M ${x1} ${y1} A ${safeR} ${safeR} 0 ${largeArcFlag} 1 ${x2} ${y2}`;
}

// ============================================================================
// 1. DAILY SHEET VISUAL EXPORT DATA BUILDER
// ============================================================================

export interface DailyVisualAccountInput {
  id: string;
  name: string;
  platform: string;
  adminName?: string | null;
}

export interface DailyVisualInboxRow extends InboxSummaryRowInput {
  week?: number | string | null;
  date?: string | null;
}

export interface DailyVisualOrderRow extends OrderSummaryRowInput {
  week?: number | string | null;
  orderInDate?: string | null;
  deadlineDate?: string | null;
}

export interface DailyVisualExportInput {
  studioId: string;
  coordinator?: string;
  activeMonth: string;
  fxRate?: number;
  monthlyTargetUsd: number;
  studioLogoUrl?: string;
  accountId: string;
  focusedAccount?: DailyVisualAccountInput | null;
  visibleAccounts: readonly DailyVisualAccountInput[];
  inboxEntries: readonly DailyVisualInboxRow[];
  orderEntries: readonly DailyVisualOrderRow[];
}

export interface DailyVisualExportData {
  scopeMode: 'studio' | 'account';
  studioId: string;
  studioLogoUrl?: string;
  headerTitle: string;
  scopeBadge: string;
  platformBadge?: string;
  periodLabel: string;
  picLabel: string;
  fxRate: number;
  counter: AutoCounterResult;
  realizedEarnUsd: number;
  realizedEarnIdr: number;
  monthlyTargetUsd: number;
  targetProgressPct: number;
  weeklyTrend: VerticalBarDatum[];
  paymentRailSegments: ProportionSegmentDatum[];
  workloadSegments: ProportionSegmentDatum[];
  workloadSummary: {
    doneCount: number;
    queueCount: number;
    wipCount: number;
    revisionCount: number;
    waitlistCount: number;
    queueValueUsd: number;
  };
  secondaryPills: Array<{
    label: string;
    valueUsd: number;
    count: number;
  }>;
  rankedSectionTitle: string;
  rankedItems: RankedBarDatum[];
  conversionBadge?: string;
}

function isCanceledStatus(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return s === 'canceled' || s === 'cancelled' || s === 'refunded';
}

function isDoneStatus(status?: string | null, isDone?: boolean): boolean {
  if (isDone === true) return true;
  const s = (status ?? '').trim().toLowerCase();
  return s === 'done' || s === 'completed' || s === 'selesai';
}

function inferWeekIndexFromRow(
  week?: number | string | null,
  dateStr?: string | null
): 1 | 2 | 3 | 4 {
  const ranked = normalizeInboxWeekRank(week);
  if (ranked >= 1 && ranked <= 4) {
    return ranked as 1 | 2 | 3 | 4;
  }
  const cleanDate = (dateStr ?? '').trim();
  const isoDayMatch = cleanDate.match(/^\d{4}-\d{2}-(\d{2})/);
  if (isoDayMatch) {
    const day = Number(isoDayMatch[1]);
    if (day >= 1 && day <= 7) return 1;
    if (day >= 8 && day <= 14) return 2;
    if (day >= 15 && day <= 21) return 3;
    return 4;
  }
  return 4;
}

function resolveDailyNetUsd(
  row: {
    platform?: string | null;
    realValueUSD?: number;
    agreedValueUSD?: number;
    boostTipUSD?: number;
    paymentMethod?: string | null;
  },
  fallbackPlatform: string,
  fxRate: number
): number {
  const platform = row.platform ?? fallbackPlatform;
  if (row.realValueUSD !== undefined && row.realValueUSD !== null) {
    return Math.max(0, roundUsd(row.realValueUSD));
  }
  return calculateOrderFinancials({
    platform,
    agreedUsd: row.agreedValueUSD ?? 0,
    boostTipUsd: row.boostTipUSD ?? 0,
    paymentMethod: row.paymentMethod,
    fxRate,
  }).netRealUsd;
}

export function buildDailyVisualExportData(
  input: DailyVisualExportInput
): DailyVisualExportData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);
  const scopeMode: 'studio' | 'account' =
    input.accountId === 'ALL' ? 'studio' : 'account';

  const platformByAccountId = new Map<string, string>();
  const accountById = new Map<string, DailyVisualAccountInput>();
  for (const acc of input.visibleAccounts) {
    platformByAccountId.set(acc.id, acc.platform);
    accountById.set(acc.id, acc);
  }

  const scopedAccountIds =
    scopeMode === 'account'
      ? new Set([input.accountId])
      : new Set(input.visibleAccounts.map((a) => a.id));

  const scopedOrders = input.orderEntries.filter((o) =>
    scopeMode === 'account'
      ? o.accountId === input.accountId
      : scopedAccountIds.size === 0 || scopedAccountIds.has(o.accountId)
  );
  const scopedInboxes = input.inboxEntries.filter((i) =>
    scopeMode === 'account'
      ? i.accountId === input.accountId
      : scopedAccountIds.size === 0 || scopedAccountIds.has(i.accountId)
  );

  const counter = computeAutoCounter({
    orders: scopedOrders,
    inboxEntries: scopedInboxes,
    accountId: input.accountId,
    accounts: input.visibleAccounts.map((a) => ({
      id: a.id,
      platform: a.platform,
    })),
    fxRate: fx,
  });

  const realizedEarnUsd = roundUsd(counter.realizedEarnUsd);
  const realizedEarnIdr = usdToIdr(realizedEarnUsd, fx);
  const monthlyTargetUsd = Math.max(0, roundUsd(input.monthlyTargetUsd));
  const targetProgressPct = calculateTargetProgressPct(
    realizedEarnUsd,
    monthlyTargetUsd
  );

  const weekBuckets: Record<1 | 2 | 3 | 4, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
  };

  for (const inb of scopedInboxes) {
    const stLow = (inb.status ?? '').trim().toLowerCase();
    if (stLow !== 'place order' && stLow !== 'partial') continue;
    const platform =
      inb.platform ?? platformByAccountId.get(inb.accountId) ?? '';
    if (isFiverrPlatform(platform)) continue;
    const netUsd = resolveDailyNetUsd(inb, platform, fx);
    const wk = inferWeekIndexFromRow(inb.week, inb.date);
    weekBuckets[wk] = roundUsd(weekBuckets[wk] + netUsd);
  }

  for (const ord of scopedOrders) {
    if (isCanceledStatus(ord.status)) continue;
    const platform =
      ord.platform ?? platformByAccountId.get(ord.accountId) ?? '';
    const boostVal = Math.max(0, roundUsd(ord.boostTipUSD ?? 0));
    const wk = inferWeekIndexFromRow(
      ord.week,
      ord.orderInDate ?? ord.deadlineDate
    );
    if (isFiverrPlatform(platform)) {
      if (!isDoneStatus(ord.status, ord.isDone)) continue;
      const netUsd = resolveDailyNetUsd(ord, platform, fx);
      weekBuckets[wk] = roundUsd(weekBuckets[wk] + netUsd + boostVal);
    } else if (boostVal > 0) {
      weekBuckets[wk] = roundUsd(weekBuckets[wk] + boostVal);
    }
  }

  const weeklyTrend: VerticalBarDatum[] = ([1, 2, 3, 4] as const).map((wk) => ({
    label: `W${wk}`,
    valueUsd: weekBuckets[wk],
  }));

  const dynamicPalette = [
    EDITORIAL_PALETTE.primary,
    EDITORIAL_PALETTE.blue,
    EDITORIAL_PALETTE.teal,
    EDITORIAL_PALETTE.warning,
    EDITORIAL_PALETTE.pink,
    EDITORIAL_PALETTE.success,
  ];
  const byMarket = counter.paymentRailSplit.byMarket ?? [];
  const byRail = counter.paymentRailSplit.byRail ?? [];
  const nonLtkTotal = roundUsd(counter.paymentRailSplit.nonLtkTotalUsd ?? 0);

  let paymentRailSegments: ProportionSegmentDatum[] = [];
  if (scopeMode === 'studio' && byMarket.length > 1) {
    paymentRailSegments = byMarket.map((mkt, idx) => ({
      label: mkt.market,
      value: mkt.amountUsd,
      displayValue: formatEditorialUsd(mkt.amountUsd),
      color: dynamicPalette[idx % dynamicPalette.length],
      pct: nonLtkTotal > 0 ? Math.round((mkt.amountUsd / nonLtkTotal) * 100) : 0,
    }));
  } else if (byRail.length > 0) {
    paymentRailSegments = byRail.map((item, idx) => ({
      label: item.rail,
      value: item.amountUsd,
      displayValue: formatEditorialUsd(item.amountUsd),
      color: dynamicPalette[idx % dynamicPalette.length],
      pct: nonLtkTotal > 0 ? Math.round((item.amountUsd / nonLtkTotal) * 100) : 0,
    }));
  } else {
    const paypalUsd = roundUsd(counter.paymentRailSplit.paypal);
    const vgenPayUsd = roundUsd(counter.paymentRailSplit.vgenPayments);
    const stripeUsd = roundUsd(counter.paymentRailSplit.stripe);
    const railTotal = roundUsd(paypalUsd + vgenPayUsd + stripeUsd);
    paymentRailSegments = [
      {
        label: 'VGen Payments',
        value: vgenPayUsd,
        displayValue: formatEditorialUsd(vgenPayUsd),
        color: EDITORIAL_PALETTE.primary,
        pct: railTotal > 0 ? Math.round((vgenPayUsd / railTotal) * 100) : 0,
      },
      {
        label: 'PayPal',
        value: paypalUsd,
        displayValue: formatEditorialUsd(paypalUsd),
        color: EDITORIAL_PALETTE.blue,
        pct: railTotal > 0 ? Math.round((paypalUsd / railTotal) * 100) : 0,
      },
    ];
    if (stripeUsd > 0) {
      paymentRailSegments.push({
        label: 'Stripe',
        value: stripeUsd,
        displayValue: formatEditorialUsd(stripeUsd),
        color: EDITORIAL_PALETTE.teal,
        pct: railTotal > 0 ? Math.round((stripeUsd / railTotal) * 100) : 0,
      });
    }
  }

  const totalOrdersCount = counter.doneCount + counter.queueCount;
  const workloadSegments: ProportionSegmentDatum[] = [
    {
      label: 'Done',
      value: counter.doneCount,
      displayValue: `${counter.doneCount} order`,
      color: EDITORIAL_PALETTE.success,
      pct:
        totalOrdersCount > 0
          ? Math.round((counter.doneCount / totalOrdersCount) * 100)
          : 0,
    },
    {
      label: 'Queue Aktif',
      value: counter.queueCount,
      displayValue: `${counter.queueCount} order`,
      color: EDITORIAL_PALETTE.primary,
      pct:
        totalOrdersCount > 0
          ? Math.round((counter.queueCount / totalOrdersCount) * 100)
          : 0,
    },
  ];

  let rankedSectionTitle = 'Performa Akun (Top 5)';
  let rankedItems: RankedBarDatum[] = [];
  let conversionBadge: string | undefined;

  if (scopeMode === 'studio') {
    const perAccount = input.visibleAccounts.map((acc) => {
      const accCounter = computeAutoCounter({
        orders: scopedOrders,
        inboxEntries: scopedInboxes,
        accountId: acc.id,
        accounts: input.visibleAccounts.map((a) => ({
          id: a.id,
          platform: a.platform,
        })),
        fxRate: fx,
      });
      return {
        label: cleanStudioAccountDisplayName(acc.name),
        valueUsd: roundUsd(accCounter.realizedEarnUsd),
        badge: normalizePlatformDisplay(acc.platform),
        subtitle: `${accCounter.realizedEarnCount} order · ${accCounter.queueCount} queue`,
      };
    });
    rankedItems = collapseRankedItems(perAccount, 5);
  } else {
    rankedSectionTitle = 'Produk Terlaris (Top 5)';
    const productMap = new Map<string, { usd: number; count: number }>();

    for (const inb of scopedInboxes) {
      if ((inb.status ?? '').trim().toLowerCase() !== 'place order') continue;
      const platform =
        inb.platform ?? platformByAccountId.get(inb.accountId) ?? '';
      if (isFiverrPlatform(platform)) continue;
      const netUsd = resolveDailyNetUsd(inb, platform, fx);
      const productName = (inb.product || 'Komisi Custom').trim();
      const prev = productMap.get(productName) ?? { usd: 0, count: 0 };
      productMap.set(productName, {
        usd: roundUsd(prev.usd + netUsd),
        count: prev.count + 1,
      });
    }

    for (const ord of scopedOrders) {
      if (isCanceledStatus(ord.status)) continue;
      const platform =
        ord.platform ?? platformByAccountId.get(ord.accountId) ?? '';
      if (!isFiverrPlatform(platform)) continue;
      if (!isDoneStatus(ord.status, ord.isDone)) continue;
      const netUsd = resolveDailyNetUsd(ord, platform, fx);
      const productName = (ord.product || 'Order Fiverr').trim();
      const prev = productMap.get(productName) ?? { usd: 0, count: 0 };
      productMap.set(productName, {
        usd: roundUsd(prev.usd + netUsd),
        count: prev.count + 1,
      });
    }

    const rawProducts = Array.from(productMap.entries()).map(
      ([productName, agg]) => ({
        label: productName,
        valueUsd: agg.usd,
        badge: `${agg.count}x`,
      })
    );
    rankedItems = collapseRankedItems(rawProducts, 5);

    const totalInboxCount = scopedInboxes.length;
    const placeOrderCount = scopedInboxes.filter(
      (i) => (i.status ?? '').trim().toLowerCase() === 'place order'
    ).length;
    const ratioPct =
      totalInboxCount > 0
        ? Math.round((placeOrderCount / totalInboxCount) * 100)
        : 0;
    conversionBadge =
      totalInboxCount > 0
        ? `Order / Inbox: ${placeOrderCount} / ${totalInboxCount} (${ratioPct}%)`
        : `${counter.realizedEarnCount} Order Terealisasi`;
  }

  const focusedAcc =
    input.focusedAccount ??
    (scopeMode === 'account' ? accountById.get(input.accountId) : undefined);

  const scopeBadge =
    scopeMode === 'account' && focusedAcc
      ? cleanStudioAccountDisplayName(focusedAcc.name)
      : `Semua Akun (${input.visibleAccounts.length})`;

  const platformBadge =
    scopeMode === 'account' && focusedAcc
      ? normalizePlatformDisplay(focusedAcc.platform)
      : undefined;

  const picLabel =
    scopeMode === 'account' && focusedAcc?.adminName?.trim()
      ? `PIC: ${focusedAcc.adminName.trim()}`
      : input.coordinator?.trim()
        ? `Koordinator: ${input.coordinator.trim()}`
        : 'Santer Workspace Operations';

  return {
    scopeMode,
    studioId: input.studioId,
    studioLogoUrl: input.studioLogoUrl,
    headerTitle:
      scopeMode === 'account'
        ? 'Daily Sheet · Sorotan Akun'
        : 'Daily Sheet · Ringkasan Studio',
    scopeBadge,
    platformBadge,
    periodLabel: input.activeMonth,
    picLabel,
    fxRate: fx,
    counter,
    realizedEarnUsd,
    realizedEarnIdr,
    monthlyTargetUsd,
    targetProgressPct,
    weeklyTrend,
    paymentRailSegments,
    workloadSegments,
    workloadSummary: {
      doneCount: counter.doneCount,
      queueCount: counter.queueCount,
      wipCount: counter.wipCount,
      revisionCount: counter.revisionCount,
      waitlistCount: counter.waitlistCount,
      queueValueUsd: roundUsd(counter.queueValueUsd),
    },
    secondaryPills: [
      {
        label: 'Partial',
        valueUsd: roundUsd(counter.partialUsd),
        count: counter.partialCount,
      },
      {
        label: 'Boost / Tip',
        valueUsd: roundUsd(counter.boostUsd),
        count: counter.boostCount,
      },
    ],
    rankedSectionTitle,
    rankedItems,
    conversionBadge,
  };
}

// ============================================================================
// 2. WEEKLY REPORT VISUAL EXPORT DATA BUILDER
// ============================================================================

export interface WeeklyVisualOrderRow extends OrderSummaryRowInput {
  week?: number | string | null;
}

export interface WeeklyVisualInboxRow extends InboxSummaryRowInput {
  week?: number | string | null;
}

export interface WeeklyVisualExportInput {
  studioId: string;
  niche?: string;
  coordinator?: string;
  activeMonth: string;
  activeWeek: string;
  fxRate?: number;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  scopeMode: 'studio' | 'account';
  focusedAccountId?: string;
  focusedAccountName?: string;
  focusedAccountPlatform?: string;
  accounts: readonly StudioReportAccountInput[];
  orderEntries?: readonly WeeklyVisualOrderRow[];
  inboxEntries?: readonly WeeklyVisualInboxRow[];
  studioNotes?: readonly string[];
  scopeLabel?: string;
}

export interface WeeklyVisualExportData {
  scopeMode: 'studio' | 'account';
  studioId: string;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  headerTitle: string;
  scopeBadge: string;
  platformBadge?: string;
  periodLabel: string;
  picLabel: string;
  fxRate: number;
  heroKpis: {
    totalOmzetUsd: number;
    totalOmzetIdr: number;
    avgPerWeekUsd: number;
    activeWeeksCount: number;
    doneCount: number;
    activeQueueCount: number;
    potentialQueueUsd: number;
  };
  weeklyBars: VerticalBarDatum[];
  rankedTitle: string;
  rankedItems: RankedBarDatum[];
  statusSegments: ProportionSegmentDatum[];
  highlightNote: string;
  topContributor: {
    accountId: string;
    accountName: string;
    market: string;
    totalUsd: number;
    sharePct: number;
  } | null;
  includeSlide2: boolean;
  marketDonutSlices: DonutSliceDatum[];
  adminPicRanked: RankedBarDatum[];
}

export function buildWeeklyVisualExportData(
  input: WeeklyVisualExportInput
): WeeklyVisualExportData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);
  const effectiveAccounts =
    input.scopeMode === 'account' && input.focusedAccountId
      ? input.accounts.filter((a) => a.id === input.focusedAccountId)
      : input.accounts;

  const breakdown = buildStudioReportBreakdown(effectiveAccounts, fx);

  const weeklyValues = [
    breakdown.w1Usd,
    breakdown.w2Usd,
    breakdown.w3Usd,
    breakdown.w4Usd,
  ];
  const nonZeroWeeks = weeklyValues.filter((v) => v > 0).length;
  const divisor = nonZeroWeeks > 0 ? nonZeroWeeks : 4;
  const avgPerWeekUsd = roundUsd(breakdown.studioTotalUsd / divisor);

  const weeklyBars: VerticalBarDatum[] = [
    { label: 'W1', valueUsd: breakdown.w1Usd },
    { label: 'W2', valueUsd: breakdown.w2Usd },
    { label: 'W3', valueUsd: breakdown.w3Usd },
    { label: 'W4', valueUsd: breakdown.w4Usd },
  ];

  let rankedTitle = 'Top 5 Akun / Market';
  let rankedItems: RankedBarDatum[] = [];

  if (input.scopeMode === 'studio') {
    rankedItems = collapseRankedItems(
      breakdown.accountRows.map((row) => ({
        label: row.accountName,
        valueUsd: row.totalUsd,
        badge: row.market,
        subtitle: row.adminPic,
      })),
      5
    );
  } else {
    rankedTitle = 'Produk Terlaris Akun';
    const accId = input.focusedAccountId || breakdown.accountRows[0]?.id;
    const focusedAccRow = breakdown.accountRows[0];
    const productMap = new Map<string, { usd: number; count: number }>();

    const inboxes = (input.inboxEntries ?? []).filter(
      (i) =>
        (!accId || i.accountId === accId) &&
        (i.status ?? '').trim().toLowerCase() === 'place order'
    );
    const orders = (input.orderEntries ?? []).filter(
      (o) => (!accId || o.accountId === accId) && !isCanceledStatus(o.status)
    );

    const isFiverr = isFiverrPlatform(
      input.focusedAccountPlatform ?? focusedAccRow?.market ?? ''
    );

    if (isFiverr) {
      for (const ord of orders) {
        if (!isDoneStatus(ord.status, ord.isDone)) continue;
        const prod = (ord.product || 'Order Fiverr').trim();
        const val = resolveDailyNetUsd(
          ord,
          input.focusedAccountPlatform ?? focusedAccRow?.market ?? '',
          fx
        );
        const cur = productMap.get(prod) ?? { usd: 0, count: 0 };
        productMap.set(prod, {
          usd: roundUsd(cur.usd + val),
          count: cur.count + 1,
        });
      }
    } else if (inboxes.length > 0) {
      for (const inb of inboxes) {
        const prod = (inb.product || 'Komisi Custom').trim();
        const val = resolveDailyNetUsd(
          inb,
          input.focusedAccountPlatform ?? focusedAccRow?.market ?? '',
          fx
        );
        const cur = productMap.get(prod) ?? { usd: 0, count: 0 };
        productMap.set(prod, {
          usd: roundUsd(cur.usd + val),
          count: cur.count + 1,
        });
      }
    } else if (orders.length > 0) {
      for (const ord of orders) {
        const prod = (ord.product || 'Order Aktif').trim();
        const val = resolveDailyNetUsd(
          ord,
          input.focusedAccountPlatform ?? focusedAccRow?.market ?? '',
          fx
        );
        const cur = productMap.get(prod) ?? { usd: 0, count: 0 };
        productMap.set(prod, {
          usd: roundUsd(cur.usd + val),
          count: cur.count + 1,
        });
      }
    }

    if (productMap.size > 0) {
      rankedItems = collapseRankedItems(
        Array.from(productMap.entries()).map(([prod, agg]) => ({
          label: prod,
          valueUsd: agg.usd,
          badge: `${agg.count}x`,
        })),
        5
      );
    } else {
      rankedTitle = 'Kontribusi Mingguan (W1–W4)';
      rankedItems = weeklyBars.map((w) => ({
        label: `Minggu ${w.label}`,
        valueUsd: w.valueUsd,
        sharePct:
          breakdown.studioTotalUsd > 0
            ? Math.round((w.valueUsd / breakdown.studioTotalUsd) * 100)
            : 0,
      }));
    }
  }

  const statusTotal =
    breakdown.totalDone +
    breakdown.totalWip +
    breakdown.totalRevision +
    breakdown.totalWaitlist;

  const statusSegments: ProportionSegmentDatum[] = [
    {
      label: 'Done',
      value: breakdown.totalDone,
      displayValue: `${breakdown.totalDone} order`,
      color: EDITORIAL_PALETTE.success,
      pct:
        statusTotal > 0
          ? Math.round((breakdown.totalDone / statusTotal) * 100)
          : 0,
    },
    {
      label: 'WIP',
      value: breakdown.totalWip,
      displayValue: `${breakdown.totalWip} order`,
      color: EDITORIAL_PALETTE.primary,
      pct:
        statusTotal > 0
          ? Math.round((breakdown.totalWip / statusTotal) * 100)
          : 0,
    },
    {
      label: 'Revisi',
      value: breakdown.totalRevision,
      displayValue: `${breakdown.totalRevision} order`,
      color: EDITORIAL_PALETTE.warning,
      pct:
        statusTotal > 0
          ? Math.round((breakdown.totalRevision / statusTotal) * 100)
          : 0,
    },
    {
      label: 'Waitlist',
      value: breakdown.totalWaitlist,
      displayValue: `${breakdown.totalWaitlist} order`,
      color: EDITORIAL_PALETTE.blue,
      pct:
        statusTotal > 0
          ? Math.round((breakdown.totalWaitlist / statusTotal) * 100)
          : 0,
    },
  ];

  const sortedAccountsByRevenue = [...breakdown.accountRows].sort(
    (a, b) => b.totalUsd - a.totalUsd || a.accountName.localeCompare(b.accountName)
  );
  const topAccount =
    sortedAccountsByRevenue.find((row) => row.totalUsd > 0) ?? null;
  const topContributor = topAccount
    ? {
        accountId: topAccount.id,
        accountName: topAccount.accountName,
        market: topAccount.market,
        totalUsd: topAccount.totalUsd,
        sharePct: topAccount.sharePct,
      }
    : null;
  const peakWeek = weeklyBars.reduce(
    (best, cur) => (cur.valueUsd > best.valueUsd ? cur : best),
    weeklyBars[0] ?? { label: 'W1', valueUsd: 0 }
  );
  const firstNote = (input.studioNotes ?? [])
    .map((n) => (n || '').replace(/\s+/g, ' ').trim())
    .find(Boolean);

  const highlightNote = firstNote
    ? firstNote.length > 110
      ? `${firstNote.slice(0, 107)}…`
      : firstNote
    : topContributor && breakdown.studioTotalUsd > 0
      ? `Puncak omzet di ${peakWeek.label} (${formatEditorialUsd(peakWeek.valueUsd)}); kontributor utama ${topContributor.accountName} (${topContributor.sharePct}%).`
      : 'Belum ada realisasi omzet minggu ini.';

  const includeSlide2 =
    input.scopeMode === 'studio' && breakdown.accountRows.length > 1;

  const activeMarketRows = breakdown.marketRows.filter((m) => m.totalUsd > 0);
  const marketRowsForDonut =
    activeMarketRows.length > 0
      ? activeMarketRows
      : breakdown.marketRows.slice(0, 3);

  const marketDonutSlices: DonutSliceDatum[] = marketRowsForDonut.map(
    (m, idx) => ({
      label: m.market,
      valueUsd: m.totalUsd,
      sharePct: m.sharePct,
      color: CHART_PALETTE[idx % CHART_PALETTE.length]!,
      meta: `${m.accountCount} akun`,
    })
  );

  const adminPicRanked: RankedBarDatum[] = collapseRankedItems(
    breakdown.adminPicRows.map((pic) => ({
      label: pic.adminPic,
      valueUsd: pic.totalUsd,
      badge: `${pic.doneCount} Done / ${pic.queueCount} Aktif`,
      subtitle: `${pic.accountCount} akun · ${pic.markets.join(', ')}`,
    })),
    6
  );

  const singleAccountName =
    input.focusedAccountName ||
    breakdown.accountRows[0]?.accountName ||
    'Akun';
  const singleAccountPlatform =
    input.focusedAccountPlatform || breakdown.accountRows[0]?.market;

  return {
    scopeMode: input.scopeMode,
    studioId: input.studioId,
    studioLogoUrl: input.studioLogoUrl,
    brandLogoUrl: input.brandLogoUrl,
    headerTitle:
      input.scopeMode === 'account'
        ? 'Weekly Report · Fokus Akun'
        : 'Weekly Report · Ringkasan Studio',
    scopeBadge:
      input.scopeMode === 'account'
        ? singleAccountName
        : `Semua Akun (${breakdown.totalAccounts})`,
    platformBadge:
      input.scopeMode === 'account' ? singleAccountPlatform : undefined,
    periodLabel: `${input.activeMonth} · ${input.activeWeek.toUpperCase()}`,
    picLabel:
      input.scopeLabel ||
      (input.coordinator?.trim()
        ? `Koordinator: ${input.coordinator.trim()}`
        : input.niche || 'Creative Digital Studio'),
    fxRate: fx,
    heroKpis: {
      totalOmzetUsd: breakdown.studioTotalUsd,
      totalOmzetIdr: breakdown.studioTotalIdr,
      avgPerWeekUsd,
      activeWeeksCount: nonZeroWeeks,
      doneCount: breakdown.totalDone,
      activeQueueCount: breakdown.totalQueue,
      potentialQueueUsd: breakdown.totalPotentialQueueUsd,
    },
    weeklyBars,
    rankedTitle,
    rankedItems,
    statusSegments,
    highlightNote,
    topContributor,
    includeSlide2,
    marketDonutSlices,
    adminPicRanked,
  };
}

// ============================================================================
// 3. MONTHLY REPORT VISUAL EXPORT DATA BUILDER
// ============================================================================

export interface MonthlyOutsourceVisualSummary {
  briefCount: number;
  totalDealIdr: number;
  paidCount: number;
  paidIdr: number;
  unpaidCount: number;
  unpaidIdr: number;
  dalamCount: number;
  luarCount: number;
}

export interface MonthlyVisualExportInput {
  studioId: string;
  niche?: string;
  coordinator?: string;
  activeMonth: string;
  fxRate?: number;
  studioLogoUrl?: string;
  accounts: readonly StudioReportAccountInput[];
  monthlyTrend: ReadonlyArray<{
    label: string;
    usd: number;
    isActive?: boolean;
  }>;
  kasEquityIdr: number;
  cpmIdr: number;
  netProfitIdr?: number;
  adminMarketing?: readonly string[];
  talentProduksi?: readonly string[];
  monthlyGoal?: string;
  actionPlan?: readonly string[];
  studioNotes?: readonly string[];
  outsourceSummary?: MonthlyOutsourceVisualSummary;
}

export interface MonthlyVisualExportData {
  studioId: string;
  niche: string;
  coordinator: string;
  activeMonth: string;
  fxRate: number;
  studioLogoUrl?: string;
  teamSize: number;
  teamPills: string[];
  teamOverflowCount: number;
  heroKpis: {
    totalOmzetUsd: number;
    totalOmzetIdr: number;
    kasEquityIdr: number;
    cpmIdr: number;
    estimasiLabaIdr: number;
    isSurplus: boolean;
  };
  growthBars: VerticalBarDatum[];
  momGrowthPct: number;
  momBadgeLabel: string;
  marketDonutSlices: DonutSliceDatum[];
  topAccountRanked: RankedBarDatum[];
  outsource: {
    briefCount: number;
    totalDealIdr: number;
    paidCount: number;
    paidIdr: number;
    unpaidCount: number;
    unpaidIdr: number;
    executorSegments: ProportionSegmentDatum[];
  };
  evaluationBullets: string[];
}

export function buildMonthlyVisualExportData(
  input: MonthlyVisualExportInput
): MonthlyVisualExportData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);
  const breakdown = buildStudioReportBreakdown(input.accounts, fx);

  const totalOmzetUsd = breakdown.studioTotalUsd;
  const totalOmzetIdr = breakdown.studioTotalIdr;
  const kasEquityIdr = roundIdr(input.kasEquityIdr);
  const cpmIdr = Math.max(0, roundIdr(input.cpmIdr));
  const estimasiLabaIdr =
    input.netProfitIdr !== undefined
      ? roundIdr(input.netProfitIdr)
      : roundIdr(totalOmzetIdr - cpmIdr);

  // Team roster deduplication (Koordinator + Admin Marketing + Talent Produksi)
  const seenMembers = new Set<string>();
  const allMembers: string[] = [];
  const pushMember = (raw?: string | null) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenMembers.has(key)) return;
    seenMembers.add(key);
    allMembers.push(clean);
  };
  pushMember(input.coordinator);
  for (const m of input.adminMarketing ?? []) pushMember(m);
  for (const t of input.talentProduksi ?? []) pushMember(t);

  const maxVisibleTeamPills = 9;
  const teamPills = allMembers.slice(0, maxVisibleTeamPills);
  const teamOverflowCount = Math.max(0, allMembers.length - maxVisibleTeamPills);

  // 4-Month Growth Bars + MoM badge
  const trendSource =
    input.monthlyTrend.length > 0
      ? input.monthlyTrend
      : [{ label: input.activeMonth.slice(0, 3), usd: totalOmzetUsd, isActive: true }];

  const growthBars: VerticalBarDatum[] = trendSource.map((pt) => ({
    label: pt.label,
    valueUsd: roundUsd(pt.usd),
    isActive: pt.isActive,
  }));

  const activeIdx = trendSource.findIndex((t) => t.isActive);
  const currIdx = activeIdx >= 0 ? activeIdx : trendSource.length - 1;
  const currUsd = roundUsd(trendSource[currIdx]?.usd ?? totalOmzetUsd);
  const prevUsd =
    currIdx > 0 ? roundUsd(trendSource[currIdx - 1]?.usd ?? 0) : currUsd;
  const momGrowthPct =
    currIdx > 0 && prevUsd > 0
      ? Math.round(((currUsd - prevUsd) / prevUsd) * 100)
      : 0;
  const prevLabel =
    currIdx > 0 ? trendSource[currIdx - 1]?.label ?? 'Bulan Lalu' : 'Baseline';
  const momBadgeLabel =
    currIdx > 0 && prevUsd > 0
      ? `${momGrowthPct >= 0 ? '+' : ''}${momGrowthPct}% MoM vs ${prevLabel}`
      : `Periode ${input.activeMonth}`;

  // Market Donut Slices
  const activeMarkets = breakdown.marketRows.filter((m) => m.totalUsd > 0);
  const marketRowsForDonut =
    activeMarkets.length > 0 ? activeMarkets : breakdown.marketRows.slice(0, 4);

  const marketDonutSlices: DonutSliceDatum[] = marketRowsForDonut.map(
    (m, idx) => ({
      label: m.market,
      valueUsd: m.totalUsd,
      sharePct: m.sharePct,
      color: CHART_PALETTE[idx % CHART_PALETTE.length]!,
      meta: `${m.accountCount} akun`,
    })
  );

  // Slide 2 Top Left: Top Akun & Admin PIC
  const topAccountRanked = collapseRankedItems(
    breakdown.accountRows.map((acc) => ({
      label: acc.accountName,
      valueUsd: acc.totalUsd,
      badge: `${acc.adminPic} · ${acc.market}`,
    })),
    5
  );

  // Slide 2 Top Right: Lempar Kerjaan
  const out = input.outsourceSummary ?? {
    briefCount: 0,
    totalDealIdr: 0,
    paidCount: 0,
    paidIdr: 0,
    unpaidCount: 0,
    unpaidIdr: 0,
    dalamCount: 0,
    luarCount: 0,
  };
  const execTotal = out.dalamCount + out.luarCount;
  const executorSegments: ProportionSegmentDatum[] = [
    {
      label: 'Freelance Dalam',
      value: out.dalamCount,
      displayValue: `${out.dalamCount} slot`,
      color: EDITORIAL_PALETTE.primary,
      pct: execTotal > 0 ? Math.round((out.dalamCount / execTotal) * 100) : 0,
    },
    {
      label: 'Freelance Luar',
      value: out.luarCount,
      displayValue: `${out.luarCount} slot`,
      color: EDITORIAL_PALETTE.blue,
      pct: execTotal > 0 ? Math.round((out.luarCount / execTotal) * 100) : 0,
    },
  ];

  // Slide 2 Bottom: Scannable Evaluation Bullets (max 4 concise lines)
  const rawBullets: string[] = [];
  if (input.monthlyGoal?.trim()) {
    rawBullets.push(`Target Utama: ${input.monthlyGoal.trim()}`);
  }
  for (const n of input.studioNotes ?? []) {
    const clean = (n || '').replace(/\s+/g, ' ').trim();
    if (clean) rawBullets.push(clean);
  }
  for (const a of input.actionPlan ?? []) {
    const clean = (a || '').replace(/\s+/g, ' ').trim();
    if (clean) rawBullets.push(clean);
  }
  if (rawBullets.length === 0) {
    const topAcc = breakdown.accountRows[0];
    if (topAcc && totalOmzetUsd > 0) {
      rawBullets.push(
        `Kontributor tertinggi ${topAcc.accountName} (${topAcc.market}) sebesar ${formatEditorialUsd(topAcc.totalUsd)} (${topAcc.sharePct}%).`
      );
    }
    rawBullets.push(
      estimasiLabaIdr >= 0
        ? `Surplus estimasi bulanan ${formatEditorialIdr(estimasiLabaIdr)} setelah beban CPM ${formatEditorialIdr(cpmIdr)}.`
        : `Defisit estimasi ${formatEditorialIdr(estimasiLabaIdr)} terhadap beban CPM ${formatEditorialIdr(cpmIdr)} — fokus peningkatan slot aktif.`
    );
  }
  const evaluationBullets = rawBullets.slice(0, 4).map((b) =>
    b.length > 135 ? `${b.slice(0, 132)}…` : b
  );

  return {
    studioId: input.studioId,
    niche: input.niche?.trim() || 'Creative Digital Studio',
    coordinator: input.coordinator?.trim() || 'Koordinator Studio',
    activeMonth: input.activeMonth,
    fxRate: fx,
    studioLogoUrl: input.studioLogoUrl,
    teamSize: allMembers.length,
    teamPills,
    teamOverflowCount,
    heroKpis: {
      totalOmzetUsd,
      totalOmzetIdr,
      kasEquityIdr,
      cpmIdr,
      estimasiLabaIdr,
      isSurplus: estimasiLabaIdr >= 0,
    },
    growthBars,
    momGrowthPct,
    momBadgeLabel,
    marketDonutSlices,
    topAccountRanked,
    outsource: {
      briefCount: out.briefCount,
      totalDealIdr: roundIdr(out.totalDealIdr),
      paidCount: out.paidCount,
      paidIdr: roundIdr(out.paidIdr),
      unpaidCount: out.unpaidCount,
      unpaidIdr: roundIdr(out.unpaidIdr),
      executorSegments,
    },
    evaluationBullets,
  };
}

// ============================================================================
// 4. POSISI KAS & EKUITAS VISUAL EXPORT DATA BUILDER
// ============================================================================

export type EquityVisualCategory =
  | 'bank'
  | 'market_hold'
  | 'safety_fund'
  | 'receivable'
  | 'payable';

export interface EquityVisualItemInput {
  id: string;
  category: EquityVisualCategory;
  institutionName: string;
  accountHolder?: string | null;
  amountIDR: number;
  isValid: boolean;
  screenshotCount: number;
}

export interface EquityVisualExportInput {
  studioId: string;
  coordinator?: string;
  activeMonth: string;
  fxRate?: number;
  studioLogoUrl?: string;
  items: readonly EquityVisualItemInput[];
  fallbackSummary?: {
    kasBankIdr: number;
    asetTertahanIdr: number;
    danaPengamanIdr: number;
    piutangIdr: number;
    hutangIdr: number;
  };
}

export interface EquityVisualExportData {
  studioId: string;
  coordinator: string;
  activeMonth: string;
  fxRate: number;
  studioLogoUrl?: string;
  totalEquityIdr: number;
  totalEquityUsd: number;
  kasBankIdr: number;
  danaTertahanIdr: number;
  piutangIdr: number;
  hutangIdr: number;
  compositionSegments: ProportionSegmentDatum[];
  verification: {
    validCount: number;
    pendingCount: number;
    totalCount: number;
    validPct: number;
    totalScreenshots: number;
  };
  assetDonutSlices: DonutSliceDatum[];
  accountBalanceRanked: RankedBarDatum[];
}

export function buildEquityVisualExportData(
  input: EquityVisualExportInput
): EquityVisualExportData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);
  const items = input.items;

  let kasBankIdr = 0;
  let danaTertahanIdr = 0;
  let piutangIdr = 0;
  let hutangIdr = 0;
  let validCount = 0;
  let totalScreenshots = 0;

  if (items.length > 0) {
    for (const it of items) {
      const amt = Math.max(0, roundIdr(it.amountIDR));
      totalScreenshots += Math.max(0, Math.trunc(it.screenshotCount || 0));
      if (it.isValid) {
        validCount += 1;
        if (it.category === 'bank' || it.category === 'safety_fund') {
          kasBankIdr = roundIdr(kasBankIdr + amt);
        } else if (it.category === 'market_hold') {
          danaTertahanIdr = roundIdr(danaTertahanIdr + amt);
        } else if (it.category === 'receivable') {
          piutangIdr = roundIdr(piutangIdr + amt);
        } else if (it.category === 'payable') {
          hutangIdr = roundIdr(hutangIdr + amt);
        }
      }
    }
  } else if (input.fallbackSummary) {
    kasBankIdr = roundIdr(
      Math.max(0, input.fallbackSummary.kasBankIdr) +
        Math.max(0, input.fallbackSummary.danaPengamanIdr)
    );
    danaTertahanIdr = Math.max(0, roundIdr(input.fallbackSummary.asetTertahanIdr));
    piutangIdr = Math.max(0, roundIdr(input.fallbackSummary.piutangIdr));
    hutangIdr = Math.max(0, roundIdr(input.fallbackSummary.hutangIdr));
  }

  const totalEquityIdr = roundIdr(
    kasBankIdr + danaTertahanIdr + piutangIdr - hutangIdr
  );
  const totalEquityUsd = idrToUsd(Math.max(0, totalEquityIdr), fx);

  const totalCount = items.length;
  const pendingCount = Math.max(0, totalCount - validCount);
  const validPct =
    totalCount > 0 ? Math.round((validCount / totalCount) * 100) : 0;

  const grossComposition =
    kasBankIdr + danaTertahanIdr + piutangIdr + hutangIdr;

  const compositionSegments: ProportionSegmentDatum[] = [
    {
      label: 'Kas Bank',
      value: kasBankIdr,
      displayValue: formatEditorialIdrCompact(kasBankIdr),
      color: EDITORIAL_PALETTE.success,
      pct:
        grossComposition > 0
          ? Math.round((kasBankIdr / grossComposition) * 100)
          : 0,
    },
    {
      label: 'Dana Tertahan Market',
      value: danaTertahanIdr,
      displayValue: formatEditorialIdrCompact(danaTertahanIdr),
      color: '#D9B9D4',
      pct:
        grossComposition > 0
          ? Math.round((danaTertahanIdr / grossComposition) * 100)
          : 0,
    },
    {
      label: 'Piutang',
      value: piutangIdr,
      displayValue: formatEditorialIdrCompact(piutangIdr),
      color: EDITORIAL_PALETTE.blue,
      pct:
        grossComposition > 0
          ? Math.round((piutangIdr / grossComposition) * 100)
          : 0,
    },
    {
      label: 'Hutang',
      value: hutangIdr,
      displayValue: formatEditorialIdrCompact(hutangIdr),
      color: EDITORIAL_PALETTE.danger,
      pct:
        grossComposition > 0
          ? Math.round((hutangIdr / grossComposition) * 100)
          : 0,
    },
  ];

  // Asset Donut Slices (non-payable positive assets grouped by institutionName, max Top 6 + +N lainnya)
  const instMap = new Map<string, number>();
  for (const it of items) {
    if (it.category === 'payable') continue;
    const amt = Math.max(0, roundIdr(it.amountIDR));
    if (amt <= 0) continue;
    const key = (it.institutionName || 'Pos Kas').trim();
    instMap.set(key, roundIdr((instMap.get(key) ?? 0) + amt));
  }

  const collapsedInst = collapseRankedItems(
    Array.from(instMap.entries()).map(([label, amount]) => ({
      label,
      valueUsd: amount,
    })),
    6,
    { formatValue: formatEditorialIdrCompact, roundMode: 'idr' }
  );

  const assetDonutSlices: DonutSliceDatum[] = collapsedInst.map((row, idx) => ({
    label: row.label,
    valueUsd: row.valueUsd,
    formattedValue: formatEditorialIdrCompact(row.valueUsd),
    sharePct: row.sharePct,
    color: row.isOthersAggregate
      ? EDITORIAL_PALETTE.inkMuted
      : CHART_PALETTE[idx % CHART_PALETTE.length]!,
  }));

  // Right Ranked Bars: Saldo Utama per Rekening / Market (with ✓ Valid / Pending badge)
  const nonLiabilityItems = items.filter(
    (it) => it.category !== 'payable' && roundIdr(it.amountIDR) > 0
  );
  const accountBalanceRanked = collapseRankedItems(
    nonLiabilityItems.map((it) => ({
      label: (it.institutionName || 'Rekening / Market').trim(),
      valueUsd: Math.max(0, roundIdr(it.amountIDR)),
      badge: it.isValid ? '✓ Valid' : 'Pending SS',
      badgeTone: (it.isValid ? 'success' : 'warning') as RankedBadgeTone,
      subtitle: it.accountHolder || undefined,
    })),
    6,
    { formatValue: formatEditorialIdr, roundMode: 'idr' }
  );

  return {
    studioId: input.studioId,
    coordinator: input.coordinator?.trim() || 'Koordinator Studio',
    activeMonth: input.activeMonth,
    fxRate: fx,
    studioLogoUrl: input.studioLogoUrl,
    totalEquityIdr,
    totalEquityUsd,
    kasBankIdr,
    danaTertahanIdr,
    piutangIdr,
    hutangIdr,
    compositionSegments,
    verification: {
      validCount,
      pendingCount,
      totalCount,
      validPct,
      totalScreenshots,
    },
    assetDonutSlices,
    accountBalanceRanked,
  };
}

// ============================================================================
// 5. FINANCIAL FORECASTING (FF) VISUAL EXPORT DATA BUILDER
// ============================================================================

export const CANONICAL_FF_CATEGORIES = [
  'Tim Internal',
  'Pendamping',
  'SHU',
  'Support System',
  'Subscription',
  'Lainnya',
] as const;

export type CanonicalFFCategoryName = (typeof CANONICAL_FF_CATEGORIES)[number];

export interface FFCategorySummaryCardDatum {
  category: CanonicalFFCategoryName;
  totalIdr: number;
  paidIdr: number;
  unpaidIdr: number;
  sharePct: number;
  paidPct: number;
  itemCount: number;
  paidCount: number;
  color: string;
  topItems: Array<{
    label: string;
    amountIdr: number;
    isPaid: boolean;
  }>;
}

export interface FFTargetLadderStep {
  levelLabel: string;
  subtitle: string;
  targetIdr: number;
  achievedPct: number;
  isReached: boolean;
  gapIdr: number;
}

export interface FFVisualRevenueAccountInput {
  id: string;
  name: string;
  platform: string;
  monthlyUsd: number;
  monthlyIdr: number;
}

export interface FFVisualExportInput {
  studioId: string;
  coordinator?: string;
  activeMonth: string;
  fxRate?: number;
  studioLogoUrl?: string;
  expenseGroups: readonly FFExpenseGroupLike[];
  accounts: readonly FFVisualRevenueAccountInput[];
  kasIdr: number;
  nonKasEquityIdr: number;
  totalEquityIdr: number;
  equityValidPct?: number;
  notes?: readonly string[];
  monthlyTargetUsd?: number;
  adminTargetTotalUsd?: number;
  levelTargetsOverrideIdr?: {
    level1MinimalIdr?: number;
    level2AdminIdr?: number;
    level3UsahaIdr?: number;
  };
}

export interface FFVisualExportData {
  studioId: string;
  coordinator: string;
  activeMonth: string;
  fxRate: number;
  studioLogoUrl?: string;
  totalEstRevenueIdr: number;
  totalEstRevenueUsd: number;
  totalCpmIdr: number;
  paidCpmIdr: number;
  unpaidCpmIdr: number;
  paidPct: number;
  netProfitIdr: number;
  isSurplus: boolean;
  transferSegments: ProportionSegmentDatum[];
  categoryDonutSlices: DonutSliceDatum[];
  categoryCards: FFCategorySummaryCardDatum[];
  targetLadder: FFTargetLadderStep[];
  kasEquityStrip: {
    kasIdr: number;
    nonKasEquityIdr: number;
    totalEquityIdr: number;
    validPct: number;
  };
  topRevenueSources: RankedBarDatum[];
  coordinatorNotes: string[];
  includeSlide2: boolean;
}

const SUBSCRIPTION_KEYWORDS_RE =
  /\b(subscription|langganan|adobe|canva|figma|chatgpt|openai|notion|zoom|spotify|google\s*one|icloud|cloud|hosting|domain|vgen\s*plus|nitro|discord|capcut|midjourney|freepik|envato)\b/i;

export function classifyFFExpenseCategory(
  groupTitle: string,
  itemSubgroup?: string,
  itemName?: string
): CanonicalFFCategoryName {
  const cleanGroup = stripFFCategoryPrefix(groupTitle).toLowerCase();
  const itemContext = `${itemSubgroup ?? ''} ${itemName ?? ''}`.trim();

  if (/\bshu\b/.test(cleanGroup)) {
    return 'SHU';
  }
  if (
    cleanGroup.includes('tim internal') ||
    cleanGroup.includes('tim inti') ||
    cleanGroup.includes('gaji tim') ||
    cleanGroup.includes('karyawan')
  ) {
    return 'Tim Internal';
  }
  if (cleanGroup.includes('pendamping') || cleanGroup.includes('mentor')) {
    return 'Pendamping';
  }
  // Combined group "Support System & Langganan" from Payroll Database sync:
  // classify subscription-like subgroups/items into Subscription, rest into Support System.
  if (
    cleanGroup.includes('support') &&
    (cleanGroup.includes('langganan') || cleanGroup.includes('subscription'))
  ) {
    if (SUBSCRIPTION_KEYWORDS_RE.test(itemContext)) {
      return 'Subscription';
    }
    return 'Support System';
  }
  if (
    cleanGroup.includes('subscription') ||
    cleanGroup.includes('langganan')
  ) {
    return 'Subscription';
  }
  if (cleanGroup.includes('support') || cleanGroup.includes('operasional')) {
    return 'Support System';
  }
  return 'Lainnya';
}

export function buildFFVisualExportData(
  input: FFVisualExportInput
): FFVisualExportData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);

  const allExpenseItems = input.expenseGroups.flatMap((grp) => grp.items);
  const ffSummary = calculateStudioFFSummary(
    allExpenseItems,
    input.accounts.map((acc) => ({ nominal: Math.max(0, roundIdr(acc.monthlyIdr)) }))
  );

  const totalEstRevenueIdr = ffSummary.totalEstRevenueIdr;
  const totalEstRevenueUsd = roundUsd(
    input.accounts.reduce((s, a) => s + Math.max(0, roundUsd(a.monthlyUsd)), 0)
  );
  const totalCpmIdr = ffSummary.totalCpmIdr;
  const paidCpmIdr = ffSummary.totalPaidCpmIdr;
  const unpaidCpmIdr = ffSummary.totalUnpaidCpmIdr;
  const netProfitIdr = ffSummary.netProfitIdr;
  const paidPct =
    totalCpmIdr > 0 ? Math.round((paidCpmIdr / totalCpmIdr) * 100) : 0;

  // Transfer status segments
  const transferSegments: ProportionSegmentDatum[] = [
    {
      label: 'Sudah Ditransfer',
      value: paidCpmIdr,
      displayValue: formatEditorialIdrCompact(paidCpmIdr),
      color: EDITORIAL_PALETTE.success,
      pct: paidPct,
    },
    {
      label: 'Belum Ditransfer',
      value: unpaidCpmIdr,
      displayValue: formatEditorialIdrCompact(unpaidCpmIdr),
      color: EDITORIAL_PALETTE.warning,
      pct: totalCpmIdr > 0 ? Math.max(0, 100 - paidPct) : 0,
    },
  ];

  // Aggregate strictly across the 6 canonical categories
  const bucketMap = new Map<
    CanonicalFFCategoryName,
    {
      totalIdr: number;
      paidIdr: number;
      unpaidIdr: number;
      itemCount: number;
      paidCount: number;
      aggregatedEntities: Map<
        string,
        { label: string; amountIdr: number; paidIdr: number }
      >;
    }
  >();

  for (const cat of CANONICAL_FF_CATEGORIES) {
    bucketMap.set(cat, {
      totalIdr: 0,
      paidIdr: 0,
      unpaidIdr: 0,
      itemCount: 0,
      paidCount: 0,
      aggregatedEntities: new Map(),
    });
  }

  for (const grp of input.expenseGroups) {
    for (const item of grp.items) {
      const amt = Math.max(0, roundIdr(item.amount));
      const cat = classifyFFExpenseCategory(
        grp.title,
        item.subGroup,
        item.name
      );
      const bucket = bucketMap.get(cat)!;
      bucket.totalIdr = roundIdr(bucket.totalIdr + amt);
      if (item.is_paid) {
        bucket.paidIdr = roundIdr(bucket.paidIdr + amt);
        bucket.paidCount += 1;
      } else {
        bucket.unpaidIdr = roundIdr(bucket.unpaidIdr + amt);
      }
      if (amt > 0 || (item.name ?? '').trim().length > 0) {
        bucket.itemCount += 1;
      }

      // Group top entities inside category cleanly (by person subGroup for Tim Internal, else item label)
      if (amt > 0) {
        const displayKey =
          cat === 'Tim Internal' && item.subGroup?.trim()
            ? item.subGroup.trim()
            : item.subGroup?.trim() && item.name?.trim()
              ? `${item.subGroup.trim()} · ${item.name.trim()}`
              : (item.name || cat).trim();
        const normKey = displayKey.toLowerCase();
        const prev = bucket.aggregatedEntities.get(normKey) ?? {
          label: displayKey,
          amountIdr: 0,
          paidIdr: 0,
        };
        prev.amountIdr = roundIdr(prev.amountIdr + amt);
        if (item.is_paid) {
          prev.paidIdr = roundIdr(prev.paidIdr + amt);
        }
        bucket.aggregatedEntities.set(normKey, prev);
      }
    }
  }

  const categoryCards: FFCategorySummaryCardDatum[] =
    CANONICAL_FF_CATEGORIES.map((cat, idx) => {
      const b = bucketMap.get(cat)!;
      const topItems = Array.from(b.aggregatedEntities.values())
        .sort((x, y) => y.amountIdr - x.amountIdr)
        .slice(0, 3)
        .map((ent) => ({
          label: ent.label,
          amountIdr: ent.amountIdr,
          isPaid: ent.amountIdr > 0 && ent.paidIdr >= ent.amountIdr,
        }));

      return {
        category: cat,
        totalIdr: b.totalIdr,
        paidIdr: b.paidIdr,
        unpaidIdr: b.unpaidIdr,
        sharePct:
          totalCpmIdr > 0 ? Math.round((b.totalIdr / totalCpmIdr) * 100) : 0,
        paidPct:
          b.totalIdr > 0 ? Math.round((b.paidIdr / b.totalIdr) * 100) : 0,
        itemCount: b.itemCount,
        paidCount: b.paidCount,
        color: CHART_PALETTE[idx % CHART_PALETTE.length]!,
        topItems,
      };
    });

  const nonZeroCategoryCards = categoryCards.filter((c) => c.totalIdr > 0);
  const donutSource =
    nonZeroCategoryCards.length > 0
      ? nonZeroCategoryCards
      : categoryCards.slice(0, 4);

  const categoryDonutSlices: DonutSliceDatum[] = donutSource.map((c) => ({
    label: c.category,
    valueUsd: c.totalIdr,
    formattedValue: formatEditorialIdrCompact(c.totalIdr),
    sharePct: c.sharePct,
    color: c.color,
  }));

  // Target Level Ladder (Level 1 Minimal -> Level 2 Admin -> Level 3 Usaha)
  const fallbackBaseIdr =
    totalCpmIdr > 0
      ? totalCpmIdr
      : usdToIdr(input.monthlyTargetUsd && input.monthlyTargetUsd > 0 ? input.monthlyTargetUsd : 1500, fx);

  const l1Idr = Math.max(
    1,
    roundIdr(input.levelTargetsOverrideIdr?.level1MinimalIdr ?? fallbackBaseIdr)
  );

  const adminTargetIdr =
    input.adminTargetTotalUsd && input.adminTargetTotalUsd > 0
      ? usdToIdr(input.adminTargetTotalUsd, fx)
      : 0;
  const computedL2 = Math.max(
    roundIdr(l1Idr * 1.25),
    adminTargetIdr > l1Idr ? adminTargetIdr : 0
  );
  const l2Idr = Math.max(
    l1Idr + 1,
    roundIdr(input.levelTargetsOverrideIdr?.level2AdminIdr ?? computedL2)
  );

  const studioTargetIdr =
    input.monthlyTargetUsd && input.monthlyTargetUsd > 0
      ? usdToIdr(input.monthlyTargetUsd, fx)
      : 0;
  const computedL3 = Math.max(
    roundIdr(l2Idr * 1.25),
    roundIdr(l1Idr * 1.55),
    studioTargetIdr > l2Idr ? studioTargetIdr : 0
  );
  const l3Idr = Math.max(
    l2Idr + 1,
    roundIdr(input.levelTargetsOverrideIdr?.level3UsahaIdr ?? computedL3)
  );

  const makeStep = (
    levelLabel: string,
    subtitle: string,
    targetIdr: number
  ): FFTargetLadderStep => ({
    levelLabel,
    subtitle,
    targetIdr,
    achievedPct:
      targetIdr > 0
        ? Math.min(100, Math.round((totalEstRevenueIdr / targetIdr) * 100))
        : 0,
    isReached: totalEstRevenueIdr >= targetIdr,
    gapIdr: Math.max(0, roundIdr(targetIdr - totalEstRevenueIdr)),
  });

  const targetLadder: FFTargetLadderStep[] = [
    makeStep('Level 1 · Minimal', 'Tutup penuh beban CPM', l1Idr),
    makeStep('Level 2 · Admin', 'Target kuota & bonus tim', l2Idr),
    makeStep('Level 3 · Usaha', 'Surplus ekspansi studio', l3Idr),
  ];

  // Top 5 Revenue Sources
  const topRevenueSources = collapseRankedItems(
    input.accounts.map((acc) => ({
      label: cleanStudioAccountDisplayName(acc.name),
      valueUsd: Math.max(0, roundIdr(acc.monthlyIdr)),
      badge: `${normalizePlatformDisplay(acc.platform)} · ${formatEditorialUsd(acc.monthlyUsd)}`,
    })),
    5,
    { formatValue: formatEditorialIdrCompact, roundMode: 'idr' }
  );

  const cleanNotes = (input.notes ?? [])
    .map((n) => (n || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => (n.length > 120 ? `${n.slice(0, 117)}…` : n));

  const coordinatorNotes =
    cleanNotes.length > 0
      ? cleanNotes
      : [
          netProfitIdr >= 0
            ? `Proyeksi surplus ${formatEditorialIdrCompact(netProfitIdr)} (${paidPct}% beban CPM telah ditransfer).`
            : `Proyeksi masih defisit ${formatEditorialIdrCompact(Math.abs(netProfitIdr))} terhadap CPM — kejar pencapaian Level 1.`,
        ];

  return {
    studioId: input.studioId,
    coordinator: input.coordinator?.trim() || 'Koordinator Studio',
    activeMonth: input.activeMonth,
    fxRate: fx,
    studioLogoUrl: input.studioLogoUrl,
    totalEstRevenueIdr,
    totalEstRevenueUsd,
    totalCpmIdr,
    paidCpmIdr,
    unpaidCpmIdr,
    paidPct,
    netProfitIdr,
    isSurplus: netProfitIdr >= 0,
    transferSegments,
    categoryDonutSlices,
    categoryCards,
    targetLadder,
    kasEquityStrip: {
      kasIdr: roundIdr(input.kasIdr),
      nonKasEquityIdr: roundIdr(input.nonKasEquityIdr),
      totalEquityIdr: roundIdr(input.totalEquityIdr),
      validPct: Math.max(0, Math.min(100, Math.round(input.equityValidPct ?? 0))),
    },
    topRevenueSources,
    coordinatorNotes,
    includeSlide2: totalCpmIdr > 0,
  };
}
