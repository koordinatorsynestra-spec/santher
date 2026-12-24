// ============================================================================
// SANTHER — SINGLE SOURCE OF TRUTH FINANCIAL ENGINE
// Pure TypeScript · Zero React/UI Imports · Cent-Accurate USD & Integer IDR
// ============================================================================

export const DEFAULT_FX_RATE = 17000;
export const DEFAULT_OUTSOURCE_BUDGET_RATE = 0.3;
export const DEFAULT_ADMIN_COMMISSION_RATE = 0.05;
export const MAX_OUTSOURCE_FREELANCERS = 3;

// ============================================================================
// 1. STRICT FINANCIAL PRECISION HELPERS
// ============================================================================

/**
 * Strict 2-decimal USD rounding using Number.EPSILON to eliminate IEEE-754 drift.
 * Safely coerces NaN / Infinity / null / undefined to 0.
 */
export function roundUsd(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return 0;
  const sign = num < 0 ? -1 : 1;
  const rounded = (sign * Math.round((Math.abs(num) + Number.EPSILON) * 100)) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Strict integer IDR rounding. Safely coerces NaN / Infinity / null / undefined to 0.
 */
export function roundIdr(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return 0;
  const rounded = Math.round(num);
  return rounded === 0 ? 0 : rounded;
}

/**
 * Resolves a valid positive FX rate, falling back to DEFAULT_FX_RATE (Rp 17.000 / $1).
 */
export function resolveFxRate(fxRate?: unknown): number {
  const num = Number(fxRate);
  return Number.isFinite(num) && num > 0 ? num : DEFAULT_FX_RATE;
}

/**
 * Converts USD to integer IDR using cent-rounded USD and explicit period FX rate.
 */
export function usdToIdr(usd: number, fxRate: number = DEFAULT_FX_RATE): number {
  return roundIdr(roundUsd(usd) * resolveFxRate(fxRate));
}

/**
 * Converts integer IDR to cent-rounded USD using explicit period FX rate.
 */
export function idrToUsd(idr: number, fxRate: number = DEFAULT_FX_RATE): number {
  return roundUsd(roundIdr(idr) / resolveFxRate(fxRate));
}

/**
 * Pure helper converting non-negative integer IDR to cent-accurate USD
 * using the active period FX rate (used by LTK IDR-first entries).
 */
export function convertIdrToUsdExact(
  idr: number,
  fxRate: number = DEFAULT_FX_RATE
): number {
  return roundUsd(Math.max(0, roundIdr(idr)) / resolveFxRate(fxRate));
}

/**
 * Minimal pure IDR formatter (zero Intl drift across Node/Browser) used for labels.
 * Standardized to Indonesian dot (.) thousands separator: `Rp 141.371.216`.
 */
export function formatEngineIdr(value: number): string {
  const rounded = roundIdr(value);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded).toString();
  const formatted = abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}Rp ${formatted}`;
}

/**
 * Minimal pure USD formatter (zero Intl drift across Node/Browser) used for labels.
 * Standardized to US comma (,) thousands separator + 2 decimal places when fractional: `$8,315.95`.
 */
export function formatEngineUsd(value: number, alwaysTwoDecimals = false): string {
  const rounded = roundUsd(value);
  if (rounded === 0) return alwaysTwoDecimals ? '$0.00' : '$0';
  const sign = rounded < 0 ? '-' : '';
  const fixed = Math.abs(rounded).toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!alwaysTwoDecimals && decPart === '00') {
    return `${sign}$${groupedInt}`;
  }
  return `${sign}$${groupedInt}.${decPart}`;
}

// ============================================================================
// 2. MARKETPLACE FEE & NET REAL VALUE
// ============================================================================

export const CANONICAL_DISPLAY_MARKETS = [
  'VGen',
  'Website',
  'Fiverr',
  'Etsy',
  'Ko-fi',
  'LTK',
  'Lain-lain',
] as const;

export type CanonicalDisplayMarket = (typeof CANONICAL_DISPLAY_MARKETS)[number];

export type CanonicalPlatform =
  | 'VGen'
  | 'PayPal-VGen'
  | 'Ko-fi'
  | 'Website'
  | 'Lain-lain'
  | 'Open Market'
  | 'Draw Market'
  | 'LTK'
  | 'Fiverr'
  | 'Etsy';

export interface PlatformFeeSpec {
  platform: CanonicalPlatform;
  feeRate: number;
  feePercent: number;
  netMultiplier: number;
  badge: string;
  recognitionMode: 'on_done' | 'upfront';
}

/**
 * Canonical Santher market taxonomy normalizer:
 * - Maps legacy `'Open Market'` (case-insensitive) -> `'Website'`
 * - Maps legacy `'Draw Market'` / `'Other'` / `'Lainnya'` / unknown custom markets -> `'Lain-lain'`
 * - Preserves `'VGen'`, `'Fiverr'`, `'Etsy'`, `'Ko-fi'`, `'LTK'`
 */
export function normalizePlatformDisplay(
  platform?: string | null
): CanonicalDisplayMarket {
  const norm = (platform ?? '').trim().toLowerCase();
  if (!norm) return 'Lain-lain';
  if (norm.includes('vgen')) return 'VGen';
  if (norm.includes('fiverr')) return 'Fiverr';
  if (norm.includes('etsy')) return 'Etsy';
  if (norm.includes('ko-fi') || norm.includes('kofi')) return 'Ko-fi';
  if (norm.includes('ltk')) return 'LTK';
  if (
    norm === 'website' ||
    norm.includes('website') ||
    norm.includes('open market') ||
    norm.includes('openmarket') ||
    norm === 'open'
  ) {
    return 'Website';
  }
  return 'Lain-lain';
}

/**
 * Returns true if the platform string belongs to Fiverr (On-Done recognition & -20% fee).
 */
export function isFiverrPlatform(platform?: string | null): boolean {
  return (platform ?? '').trim().toLowerCase().includes('fiverr');
}

/**
 * Platform-specific revenue recognition mode:
 * - Fiverr ('on_done'): counted ONLY when status is Done / Completed.
 * - All non-Fiverr markets ('upfront'): counted immediately on active/non-canceled order.
 */
export function getPlatformRecognitionMode(
  platform?: string | null
): 'on_done' | 'upfront' {
  return isFiverrPlatform(platform) ? 'on_done' : 'upfront';
}

/**
 * Resolves exact Santher marketplace fee multiplier & badge case-insensitively:
 * - VGen, PayPal-VGen, Ko-fi, Website ('Open Market'), Lain-lain ('Draw Market'), LTK: -10% fee (0.90) Upfront
 * - Fiverr: -20% fee (0.80) On-Done
 * - Etsy: -35% fee (0.65) Upfront
 */
export function getPlatformFeeRule(
  platform?: string | null,
  paymentMethod?: string | null
): PlatformFeeSpec {
  const norm = (platform ?? '').trim().toLowerCase();
  const payNorm = (paymentMethod ?? '').trim().toLowerCase();

  if (norm.includes('fiverr')) {
    return {
      platform: 'Fiverr',
      feeRate: 0.2,
      feePercent: 20,
      netMultiplier: 0.8,
      badge: '-20% Fiverr',
      recognitionMode: 'on_done',
    };
  }
  if (norm.includes('etsy')) {
    return {
      platform: 'Etsy',
      feeRate: 0.35,
      feePercent: 35,
      netMultiplier: 0.65,
      badge: '-35% Etsy',
      recognitionMode: 'upfront',
    };
  }
  if (norm.includes('ko-fi') || norm.includes('kofi')) {
    return {
      platform: 'Ko-fi',
      feeRate: 0.1,
      feePercent: 10,
      netMultiplier: 0.9,
      badge: '-10% Ko-fi',
      recognitionMode: 'upfront',
    };
  }
  if (
    norm === 'website' ||
    norm.includes('website') ||
    norm.includes('open market') ||
    norm.includes('openmarket') ||
    norm === 'open'
  ) {
    return {
      platform: 'Website',
      feeRate: 0.1,
      feePercent: 10,
      netMultiplier: 0.9,
      badge: '-10% Website',
      recognitionMode: 'upfront',
    };
  }
  if (
    norm === 'lain-lain' ||
    norm === 'lainnya' ||
    norm === 'other' ||
    norm.includes('lain-lain') ||
    norm.includes('draw market') ||
    norm.includes('drawmarket') ||
    norm === 'draw'
  ) {
    return {
      platform: 'Lain-lain',
      feeRate: 0.1,
      feePercent: 10,
      netMultiplier: 0.9,
      badge: '-10% Lain-lain',
      recognitionMode: 'upfront',
    };
  }
  if (norm.includes('ltk')) {
    return {
      platform: 'LTK',
      feeRate: 0,
      feePercent: 0,
      netMultiplier: 1,
      badge: '0% · Tanpa Fee LTK',
      recognitionMode: 'upfront',
    };
  }
  if (norm.includes('paypal') || payNorm.includes('paypal')) {
    return {
      platform: 'PayPal-VGen',
      feeRate: 0.1,
      feePercent: 10,
      netMultiplier: 0.9,
      badge: '-10% VGen (PayPal)',
      recognitionMode: 'upfront',
    };
  }
  if (norm.includes('vgen') || !norm) {
    return {
      platform: 'VGen',
      feeRate: 0.1,
      feePercent: 10,
      netMultiplier: 0.9,
      badge: '-10% VGen',
      recognitionMode: 'upfront',
    };
  }
  return {
    platform: 'Lain-lain',
    feeRate: 0.1,
    feePercent: 10,
    netMultiplier: 0.9,
    badge: '-10% Lain-lain',
    recognitionMode: 'upfront',
  };
}

export function getPlatformFeeSpec(
  platform?: string | null,
  paymentMethod?: string | null
): PlatformFeeSpec {
  return getPlatformFeeRule(platform, paymentMethod);
}

/** Allowed selectable Inbox Progress % Cut values (5%–50%, step 5%). */
export const INBOX_FEE_CUT_OPTIONS = [
  5, 10, 15, 20, 25, 30, 35, 40, 45, 50,
] as const;

export type InboxFeeCutOption = (typeof INBOX_FEE_CUT_OPTIONS)[number];

/**
 * Normalizes an optional custom fee percentage (0..100). Returns undefined when omitted/invalid.
 */
export function normalizeCustomFeePct(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100) return undefined;
  return Math.round(num * 100) / 100;
}

/**
 * Pure helper computing cent-accurate Net Real USD with an explicit % Cut:
 * `roundUsd(agreedUsd * (1 - feePct / 100))`.
 */
export function calculateNetWithCustomFee(
  agreedUsd: number,
  feePct: number
): number {
  const cleanAgreed = Math.max(0, roundUsd(agreedUsd));
  const cleanPct = Math.min(100, Math.max(0, Number(feePct) || 0));
  return roundUsd(cleanAgreed * (1 - cleanPct / 100));
}

/**
 * Platform-aware Payment Rail options per canonical market.
 * LTK is intentionally separated into its dedicated Invoice LTK workflow.
 */
export const PAYMENT_RAIL_OPTIONS_BY_MARKET: Record<
  CanonicalDisplayMarket,
  readonly string[]
> = {
  VGen: ['VGen Payments', 'PayPal', 'Stripe'],
  Etsy: ['Etsy Payments', 'PayPal', 'Bank Transfer'],
  Fiverr: ['Fiverr Balance', 'PayPal', 'Payoneer'],
  'Ko-fi': ['PayPal', 'Stripe', 'Ko-fi Balance'],
  Website: ['PayPal', 'Stripe', 'Wise', 'Bank Transfer'],
  'Lain-lain': ['PayPal', 'Stripe', 'Wise', 'Bank Transfer'],
  LTK: ['LTK (Invoice)'],
};

export function getPaymentRailOptionsForPlatform(
  platform?: string | null
): readonly string[] {
  const market = normalizePlatformDisplay(platform);
  return PAYMENT_RAIL_OPTIONS_BY_MARKET[market] ?? PAYMENT_RAIL_OPTIONS_BY_MARKET.VGen;
}

export function getDefaultPaymentRailForPlatform(
  platform?: string | null
): string {
  return getPaymentRailOptionsForPlatform(platform)[0] ?? 'VGen Payments';
}

export function normalizePaymentRailLabel(
  rawMethod?: string | null,
  platform?: string | null
): string {
  const trimmed = (rawMethod ?? '').trim();
  const low = trimmed.toLowerCase();
  if (!trimmed) return getDefaultPaymentRailForPlatform(platform);
  if (low === 'paypal' || low === 'pay pal') return 'PayPal';
  if (low === 'vgen payments' || low === 'vgen payment' || low === 'vgen') {
    return 'VGen Payments';
  }
  if (low === 'stripe') return 'Stripe';
  if (low === 'etsy payments' || low === 'etsy payment') return 'Etsy Payments';
  if (low === 'fiverr balance' || low === 'fiverr') return 'Fiverr Balance';
  if (low === 'payoneer') return 'Payoneer';
  if (low === 'ko-fi balance' || low === 'kofi balance') return 'Ko-fi Balance';
  if (low === 'wise' || low === 'transferwise') return 'Wise';
  if (low === 'bank transfer' || low === 'bank' || low === 'transfer bank') {
    return 'Bank Transfer';
  }
  if (low === 'sudah bayar') return 'Sudah Bayar';
  if (low === 'belum bayar') return 'Belum Bayar';
  if (low.includes('ltk')) return 'LTK (Invoice)';
  return trimmed;
}

export interface OrderFinancialInput {
  platform?: string | null;
  agreedUsd: number;
  boostTipUsd?: number;
  paymentMethod?: string | null;
  feePct?: number | null;
  fxRate?: number;
}

export interface OrderFinancialResult {
  platform: CanonicalPlatform;
  feeRate: number;
  feePercent: number;
  netMultiplier: number;
  badge: string;
  agreedUsd: number;
  feeUsd: number;
  netRealUsd: number;
  boostTipUsd: number;
  totalNetWithTipUsd: number;
  netRealIdr: number;
  totalNetWithTipIdr: number;
}

/**
 * Calculates platform fee deduction, cent-accurate Net Real Value (USD & IDR),
 * and Boost/Tip total for a single marketplace order.
 */
export function calculateOrderFinancials(
  input: OrderFinancialInput
): OrderFinancialResult {
  const spec = getPlatformFeeSpec(input.platform, input.paymentMethod);
  const agreedUsd = Math.max(0, roundUsd(input.agreedUsd));
  const boostTipUsd = Math.max(0, roundUsd(input.boostTipUsd ?? 0));
  const customFeePct = normalizeCustomFeePct(input.feePct);
  const feePercent = customFeePct !== undefined ? customFeePct : spec.feePercent;
  const feeRate = feePercent / 100;
  const netMultiplier = 1 - feeRate;
  const netRealUsd =
    customFeePct !== undefined
      ? calculateNetWithCustomFee(agreedUsd, customFeePct)
      : roundUsd(agreedUsd * spec.netMultiplier);
  const feeUsd = roundUsd(agreedUsd - netRealUsd);
  const totalNetWithTipUsd = roundUsd(netRealUsd + boostTipUsd);
  const fx = resolveFxRate(input.fxRate);
  const badge =
    customFeePct !== undefined ? `-${feePercent}% ${spec.platform}` : spec.badge;

  return {
    platform: spec.platform,
    feeRate,
    feePercent,
    netMultiplier,
    badge,
    agreedUsd,
    feeUsd,
    netRealUsd,
    boostTipUsd,
    totalNetWithTipUsd,
    netRealIdr: usdToIdr(netRealUsd, fx),
    totalNetWithTipIdr: usdToIdr(totalNetWithTipUsd, fx),
  };
}

// ============================================================================
// 3. REVENUE RECOGNITION — UPFRONT VS ON-DONE (FIVERR)
// ============================================================================

export interface OrderRecognitionInput {
  platform?: string | null;
  status?: string | null;
  isDone?: boolean;
  agreedUsd?: number;
  realValueUsd?: number;
  boostTipUsd?: number;
  paymentMethod?: string | null;
  fxRate?: number;
}

export interface RecognizedRevenueResult {
  recognized: boolean;
  isCanceled: boolean;
  recognitionMode: 'on_done' | 'upfront';
  netRealUsd: number;
  recognizedUsd: number;
  recognizedBoostTipUsd: number;
  totalRecognizedUsd: number;
  totalRecognizedIdr: number;
  pendingFiverrUsd: number;
}

function isCanceledOrRefundedStatus(status?: string | null): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return (
    norm === 'canceled' ||
    norm === 'cancelled' ||
    norm === 'refunded' ||
    norm === 'refund' ||
    norm === 'batal'
  );
}

function isDoneOrCompletedStatus(
  status?: string | null,
  isDone?: boolean
): boolean {
  if (isDone === true) return true;
  const norm = (status ?? '').trim().toLowerCase();
  return norm === 'done' || norm === 'completed' || norm === 'selesai';
}

/**
 * Determines whether an order is recognized as realized revenue:
 * - Canceled / Refunded -> ALWAYS false.
 * - Fiverr -> true ONLY when status is 'Done' / 'Completed' (or isDone === true).
 * - All non-Fiverr platforms -> true immediately upon Place Order / active status.
 */
export function isOrderRecognizedAsRevenue(
  order: Pick<OrderRecognitionInput, 'platform' | 'status' | 'isDone'>
): boolean {
  if (isCanceledOrRefundedStatus(order.status)) {
    return false;
  }
  if (isFiverrPlatform(order.platform)) {
    return isDoneOrCompletedStatus(order.status, order.isDone);
  }
  return true;
}

/**
 * Computes recognized revenue vs held pendingFiverrUsd for a single order.
 * If realValueUsd is omitted, derives Net Real Value from agreedUsd via calculateOrderFinancials.
 */
export function calculateRecognizedRevenue(
  order: OrderRecognitionInput
): RecognizedRevenueResult {
  const mode = getPlatformRecognitionMode(order.platform);
  const fx = resolveFxRate(order.fxRate);
  const canceled = isCanceledOrRefundedStatus(order.status);

  const netRealUsd =
    order.realValueUsd !== undefined && order.realValueUsd !== null
      ? Math.max(0, roundUsd(order.realValueUsd))
      : calculateOrderFinancials({
          platform: order.platform,
          agreedUsd: order.agreedUsd ?? 0,
          boostTipUsd: order.boostTipUsd ?? 0,
          paymentMethod: order.paymentMethod,
          fxRate: fx,
        }).netRealUsd;

  const boostTipUsd = Math.max(0, roundUsd(order.boostTipUsd ?? 0));

  if (canceled) {
    return {
      recognized: false,
      isCanceled: true,
      recognitionMode: mode,
      netRealUsd,
      recognizedUsd: 0,
      recognizedBoostTipUsd: 0,
      totalRecognizedUsd: 0,
      totalRecognizedIdr: 0,
      pendingFiverrUsd: 0,
    };
  }

  const recognized = isOrderRecognizedAsRevenue(order);
  if (recognized) {
    const totalRecognizedUsd = roundUsd(netRealUsd + boostTipUsd);
    return {
      recognized: true,
      isCanceled: false,
      recognitionMode: mode,
      netRealUsd,
      recognizedUsd: netRealUsd,
      recognizedBoostTipUsd: boostTipUsd,
      totalRecognizedUsd,
      totalRecognizedIdr: usdToIdr(totalRecognizedUsd, fx),
      pendingFiverrUsd: 0,
    };
  }

  // Non-canceled Fiverr order in Queue / WIP / Revision / Waitlist
  return {
    recognized: false,
    isCanceled: false,
    recognitionMode: 'on_done',
    netRealUsd,
    recognizedUsd: 0,
    recognizedBoostTipUsd: 0,
    totalRecognizedUsd: 0,
    totalRecognizedIdr: 0,
    pendingFiverrUsd: netRealUsd,
  };
}

// ============================================================================
// 4. ACCOUNT, WEEKLY & MONTHLY REVENUE AGGREGATION
// ============================================================================

export interface OrderSummaryRowInput {
  accountId: string;
  clientName?: string;
  product?: string;
  platform?: string | null;
  status?: string | null;
  isDone?: boolean;
  agreedValueUSD?: number;
  realValueUSD?: number;
  boostTipUSD?: number;
  partialUSD?: number;
  paymentMethod?: string | null;
  /** LTK only: transfer status (`Sudah Bayar` = true). Falls back to `paymentMethod`. */
  isTransferred?: boolean | null;
  /** Order notes; a `[Carry-Over YYYY-MM]` tag marks a row moved from an earlier month. */
  notes?: string | null;
  /** LTK carry-over row that was already paid when moved (Omzet counted in origin month). */
  carriedPaid?: boolean | null;
}

const LTK_CARRY_OVER_TAG_REGEX = /\[Carry-Over\s+\d{4}-\d{2}\]/i;

/** True for an Order Progress row carried over from an earlier month (`[Carry-Over YYYY-MM]`). */
export function isCarryOverOrderRow(row: { notes?: string | null }): boolean {
  return LTK_CARRY_OVER_TAG_REGEX.test(row.notes ?? '');
}

/**
 * LTK carry-over rule: a carried row was already counted as Earning in its origin month,
 * so it is never Earning again. It counts as Omzet in the new month only when it is
 * marked `Sudah Bayar` after the move (not when it was already paid before the move).
 */
export function resolveLtkOrderRecognition(row: {
  notes?: string | null;
  isTransferred?: boolean | null;
  paymentMethod?: string | null;
  carriedPaid?: boolean | null;
}): { countsAsEarning: boolean; countsAsOmzet: boolean; isCarryOver: boolean } {
  const isCarryOver = isCarryOverOrderRow(row);
  const paid = isLtkOrderTransferred(row);
  return {
    isCarryOver,
    countsAsEarning: !isCarryOver,
    countsAsOmzet: paid && !(isCarryOver && row.carriedPaid === true),
  };
}

/**
 * LTK order transfer status: explicit `isTransferred` wins, otherwise
 * `paymentMethod === 'Sudah Bayar'` (mirrors ltk-invoice-utils.resolveLtkRowTransferred).
 */
export function isLtkOrderTransferred(row: {
  isTransferred?: boolean | null;
  paymentMethod?: string | null;
}): boolean {
  if (typeof row.isTransferred === 'boolean') return row.isTransferred;
  return (row.paymentMethod ?? '').trim().toLowerCase() === 'sudah bayar';
}

const LTK_EARNING_MONTHS: Record<string, number> = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2,
  maret: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  agustus: 8, august: 8, agu: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  desember: 12, december: 12, des: 12, dec: 12,
};

/**
 * IDR-first LTK totals (exact Rupiah as typed in Order Progress, `realIdr`), excluding
 * canceled/refunded rows. USD is derived from the IDR total (`convertIdrToUsdExact`),
 * so the Rupiah figure always equals the sum of the rows' Real (Rp).
 */
export function summarizeLtkOrdersIdr(
  orders: ReadonlyArray<{
    status?: string | null;
    realIdr?: number | null;
    realValueUSD?: number | null;
    isTransferred?: boolean | null;
    paymentMethod?: string | null;
    notes?: string | null;
    carriedPaid?: boolean | null;
  }>,
  fxRate: number = DEFAULT_FX_RATE
): { earningIdr: number; earningUsd: number; paidIdr: number; paidUsd: number } {
  const fx = resolveFxRate(fxRate);
  let earningIdr = 0;
  let paidIdr = 0;
  for (const ord of orders) {
    if (isCanceledOrRefundedStatus(ord.status)) continue;
    const idr =
      typeof ord.realIdr === 'number' && ord.realIdr > 0
        ? Math.round(ord.realIdr)
        : usdToIdr(Math.max(0, Number(ord.realValueUSD) || 0), fx);
    const rec = resolveLtkOrderRecognition(ord);
    if (rec.countsAsEarning) earningIdr += idr;
    if (rec.countsAsOmzet) paidIdr += idr;
  }
  return {
    earningIdr,
    earningUsd: convertIdrToUsdExact(earningIdr, fx),
    paidIdr,
    paidUsd: convertIdrToUsdExact(paidIdr, fx),
  };
}

/** First period where Graviora LTK revenue is reported as Earning (all LTK orders). */
export const GRAVIORA_LTK_EARNING_FROM_PERIOD = '2026-12';

function toPeriodKey(monthLabel: string | null | undefined): string | null {
  const clean = (monthLabel ?? '').trim();
  if (!clean) return null;
  const iso = /^(\d{4})-(\d{2})/.exec(clean);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const parts = clean.toLowerCase().split(/\s+/);
  if (parts.length >= 2) {
    const m = LTK_EARNING_MONTHS[parts[0]];
    const y = Number(parts[parts.length - 1]);
    if (m && Number.isInteger(y)) return `${y}-${String(m).padStart(2, '0')}`;
  }
  return null;
}

/**
 * Graviora reports LTK as Earning (all LTK orders, paid + unpaid) in Posisi Kas,
 * Weekly & Monthly Report from period 2026-12 onward. Older periods keep Omzet.
 * Unparseable month labels are treated as current (in scope).
 */
export function isGravioraLtkEarningScope(
  studioId: string | null | undefined,
  monthLabel?: string | null
): boolean {
  if ((studioId ?? '').trim().toLowerCase() !== 'graviora') return false;
  const key = toPeriodKey(monthLabel);
  return key === null || key >= GRAVIORA_LTK_EARNING_FROM_PERIOD;
}

/**
 * Revenue figure for reports: Omzet (`weeklyRollupUsd`) plus unpaid LTK orders when
 * `ltkAsEarning` (Graviora). Legacy LTK Inbox months are not double-counted.
 */
export function resolveReportRevenueUsd(
  summary: Pick<AccountOrdersSummary, 'weeklyRollupUsd' | 'realizedEarnUsd' | 'targetEarnUsd'>,
  ltkAsEarning: boolean
): number {
  if (!ltkAsEarning) return summary.weeklyRollupUsd;
  const unpaidLtk = Math.max(0, roundUsd(summary.targetEarnUsd - summary.realizedEarnUsd));
  return roundUsd(summary.weeklyRollupUsd + unpaidLtk);
}

export interface InboxSummaryRowInput {
  accountId: string;
  clientName?: string;
  product?: string;
  platform?: string | null;
  status?: string | null;
  agreedValueUSD?: number;
  realValueUSD?: number;
  feePct?: number | null;
  paymentMethod?: string | null;
}

export interface PaymentRailItemSummary {
  rail: string;
  market: CanonicalDisplayMarket;
  amountUsd: number;
  amountIdr: number;
  pct: number;
}

export interface PaymentMarketSummary {
  market: CanonicalDisplayMarket;
  amountUsd: number;
  amountIdr: number;
  pct: number;
  rails: Array<{
    rail: string;
    amountUsd: number;
    amountIdr: number;
    pct: number;
  }>;
}

export interface AccountOrdersSummary {
  realizedUsd: number;
  realizedEarnUsd: number;
  realizedEarnCount: number;
  pendingFiverrUsd: number;
  pendingFiverrCount: number;
  boostTipUsd: number;
  boostUsd: number;
  boostCount: number;
  partialUsd: number;
  partialCount: number;
  milestoneUsd: number;
  milestoneCount: number;
  /** @deprecated Alias for `milestoneUsd` (strictly Inbox `Place Order` rows whose product contains "milestone"). */
  milestoneTotalUsd: number;
  weeklyRollupUsd: number;
  totalRecognizedUsd: number;
  totalRecognizedIdr: number;
  potentialQueueUsd: number;
  queueValueUsd: number;
  doneValueUsd: number;
  upfrontInboxUsd: number;
  upfrontInboxCount: number;
  /** LTK: total nominal of every non-canceled LTK order (Earning, paid + unpaid). */
  ltkOrderEarnUsd: number;
  ltkOrderEarnCount: number;
  /** LTK: nominal of LTK orders marked `Sudah Bayar` (Omzet). Included in realizedEarnUsd. */
  ltkOrderPaidUsd: number;
  ltkOrderPaidCount: number;
  /**
   * Target basis: realized Omzet, but LTK counted as Earning (all LTK orders, paid + unpaid).
   * Legacy LTK Inbox months are not double-counted (max of order earning vs inbox + paid).
   */
  targetEarnUsd: number;
  paymentRailSplit: {
    paypalUsd: number;
    vgenPaymentsUsd: number;
    stripeUsd: number;
    paypal: number;
    vgenPayments: number;
    stripe: number;
    byMarket: PaymentMarketSummary[];
    byRail: PaymentRailItemSummary[];
    nonLtkTotalUsd: number;
    ltkExcludedUsd: number;
    hasLtkActivity: boolean;
  };
  statusCounts: {
    queueCount: number;
    wipCount: number;
    revisionCount: number;
    waitlistCount: number;
    doneCount: number;
    canceledCount: number;
  };
}

export interface AutoCounterResult {
  realizedEarnUsd: number;
  realizedEarnCount: number;
  partialUsd: number;
  partialCount: number;
  boostUsd: number;
  boostCount: number;
  milestoneUsd: number;
  milestoneCount: number;
  /** @deprecated Alias for `milestoneUsd`. */
  milestoneTotalUsd: number;
  pendingFiverrUsd: number;
  pendingFiverrCount: number;
  queueCount: number;
  queueValueUsd: number;
  doneCount: number;
  doneValueUsd: number;
  wipCount: number;
  revisionCount: number;
  waitlistCount: number;
  canceledCount: number;
  paymentRailSplit: {
    paypal: number;
    vgenPayments: number;
    stripe: number;
    byMarket: PaymentMarketSummary[];
    byRail: PaymentRailItemSummary[];
    nonLtkTotalUsd: number;
    ltkExcludedUsd: number;
    hasLtkActivity: boolean;
  };
  weeklyRollupUsd: number;
  /** LTK: total nominal of every non-canceled LTK order (Earning, paid + unpaid). */
  ltkOrderEarnUsd: number;
  ltkOrderEarnCount: number;
  /** LTK: nominal of LTK orders marked `Sudah Bayar` (Omzet). Included in realizedEarnUsd. */
  ltkOrderPaidUsd: number;
  ltkOrderPaidCount: number;
  /**
   * Target basis: realized Omzet, but LTK counted as Earning (all LTK orders, paid + unpaid).
   * Legacy LTK Inbox months are not double-counted (max of order earning vs inbox + paid).
   */
  targetEarnUsd: number;
}

/**
 * Canonical Santher Auto-Counter & Revenue Rollup (Google Sheet COUNTER & P METHOD parity):
 *
 * 1. UPFRONT PLATFORMS (VGen, Website, Ko-fi, LTK, Etsy, Lain-lain, plus legacy Open Market / Draw Market):
 *    - Inbox Progress (`inboxEntries` where `status === 'Place Order'` OR `status === 'Partial'`)
 *      is the SOLE source of `realizedEarnUsd` (+ `realizedEarnCount`), `paymentRailSplit`, and W1–W4 `weeklyRollupUsd`.
 *    - `'Partial'` inbox rows count as realized milestone/partial cash-in payments ONLY and remain excluded
 *      from `newChatCount` / `newOrderCount`.
 *    - `milestoneUsd` (+ `milestoneCount`): sum of `inbox.realValueUSD` ONLY for `inboxEntries`
 *      where `status === 'Place Order'` AND `product.trim().toLowerCase().includes('milestone')`.
 *      NEVER equals `realizedEarnUsd + partialUsd + boostUsd`.
 *    - Order Progress (`orders`) is strictly a production/carry-over work tracker:
 *      contributes `partialUsd` (+ `partialCount`), `boostUsd` (+ `boostCount`),
 *      and workload indicators (`queueCount` / `queueValueUsd` & `doneCount` / `doneValueUsd`).
 *      NEVER adds `order.realValueUSD` or `partialUsd` into `realizedEarnUsd`, `paymentRailSplit`, or `weeklyRollupUsd`.
 *      `order.boostUsd > 0` (net USD, 0 fee cut) IS included once in `realizedEarnUsd`, `weeklyRollupUsd`,
 *      and `paymentRailSplit` under that order's `paymentMethod`.
 *    - LTK exception (Graviora, Order-Progress-only flow): every non-canceled LTK order's
 *      `realValueUSD` counts as Earning (`ltkOrderEarnUsd`), and ONLY orders marked
 *      `Sudah Bayar` (`isTransferred`) count as Omzet — added once to `realizedEarnUsd`,
 *      `weeklyRollupUsd` and `paymentRailSplit.ltkExcludedUsd` (`ltkOrderPaidUsd`).
 *      Legacy LTK Inbox `Place Order` rows still count (historical months).
 *
 * 2. FIVERR (On-Done, -20%):
 *    - `realizedEarnUsd` (+ `realizedEarnCount`), `paymentRailSplit`, and `weeklyRollupUsd` count
 *      ONLY completed (`isDone === true` or `status === 'Done'`) Fiverr orders (`realValueUSD` + `boostUsd`).
 *    - Unchecked Fiverr orders stay in `pendingFiverrUsd` (and `partialUsd` if entered) with $0 realized.
 */
export function summarizeAccountOrders(
  orders: readonly OrderSummaryRowInput[],
  fxRate: number = DEFAULT_FX_RATE,
  options?: {
    accountId?: string;
    accounts?: ReadonlyArray<{ id: string; platform: string }>;
    inboxEntries?: readonly InboxSummaryRowInput[];
  }
): AccountOrdersSummary {
  const fx = resolveFxRate(fxRate);
  const filterAccId =
    options?.accountId && options.accountId !== 'ALL'
      ? options.accountId
      : undefined;

  const filteredOrders = filterAccId
    ? orders.filter((o) => o.accountId === filterAccId)
    : orders;

  const platformByAccountId = new Map<string, string>();
  for (const acc of options?.accounts ?? []) {
    platformByAccountId.set(acc.id, acc.platform);
  }

  let realizedUsd = 0;
  let realizedEarnCount = 0;
  let boostTipUsd = 0;
  let boostCount = 0;
  let partialUsd = 0;
  let partialCount = 0;
  let milestoneUsd = 0;
  let milestoneCount = 0;
  let weeklyRollupUsd = 0;
  let pendingFiverrUsd = 0;
  let pendingFiverrCount = 0;
  let potentialQueueUsd = 0;
  let queueValueUsd = 0;
  let doneValueUsd = 0;
  let upfrontInboxUsd = 0;
  let upfrontInboxCount = 0;
  let ltkOrderEarnUsd = 0;
  let ltkOrderEarnCount = 0;
  let ltkOrderPaidUsd = 0;
  let ltkOrderPaidCount = 0;
  let ltkInboxUsd = 0;

  let paypalUsd = 0;
  let vgenPaymentsUsd = 0;
  let stripeUsd = 0;
  let ltkExcludedUsd = 0;
  let hasLtkActivity = false;

  const marketRailMap = new Map<CanonicalDisplayMarket, Map<string, number>>();
  for (const acc of options?.accounts ?? []) {
    if (normalizePlatformDisplay(acc.platform) === 'LTK') {
      hasLtkActivity = true;
    }
  }

  let wipCount = 0;
  let revisionCount = 0;
  let waitlistCount = 0;
  let doneCount = 0;
  let canceledCount = 0;

  const attributePaymentRail = (
    method: string | null | undefined,
    amountUsd: number,
    platform?: string | null
  ) => {
    if (amountUsd <= 0) return;
    const m = (method ?? '').trim().toLowerCase();
    if (m.includes('paypal')) {
      paypalUsd = roundUsd(paypalUsd + amountUsd);
    } else if (m.includes('stripe')) {
      stripeUsd = roundUsd(stripeUsd + amountUsd);
    } else {
      vgenPaymentsUsd = roundUsd(vgenPaymentsUsd + amountUsd);
    }

    const canonicalMarket = normalizePlatformDisplay(platform || 'VGen');
    if (canonicalMarket === 'LTK') {
      ltkExcludedUsd = roundUsd(ltkExcludedUsd + amountUsd);
      hasLtkActivity = true;
      return;
    }

    const railLabel = normalizePaymentRailLabel(method, canonicalMarket);
    const railBucket = marketRailMap.get(canonicalMarket) ?? new Map<string, number>();
    railBucket.set(railLabel, roundUsd((railBucket.get(railLabel) ?? 0) + amountUsd));
    marketRailMap.set(canonicalMarket, railBucket);
  };

  // 1. Order Progress (`order_entries`)
  for (const row of filteredOrders) {
    const platform = row.platform ?? platformByAccountId.get(row.accountId) ?? '';
    const isFiverr = isFiverrPlatform(platform);
    const canceled = isCanceledOrRefundedStatus(row.status);
    if (canceled) {
      canceledCount += 1;
      continue;
    }

    const netVal =
      row.realValueUSD !== undefined && row.realValueUSD !== null
        ? Math.max(0, roundUsd(row.realValueUSD))
        : calculateOrderFinancials({
            platform,
            agreedUsd: row.agreedValueUSD ?? 0,
            boostTipUsd: row.boostTipUSD ?? 0,
            paymentMethod: row.paymentMethod,
            fxRate: fx,
          }).netRealUsd;

    const partVal = Math.max(0, roundUsd(row.partialUSD ?? 0));
    const boostVal = Math.max(0, roundUsd(row.boostTipUSD ?? 0));
    const normStatus = (row.status ?? '').trim().toLowerCase();
    const isCompleted = isDoneOrCompletedStatus(row.status, row.isDone);

    if (isCompleted) {
      doneCount += 1;
      doneValueUsd = roundUsd(doneValueUsd + netVal);
    } else {
      if (normStatus === 'wip') {
        wipCount += 1;
      } else if (normStatus === 'revision') {
        revisionCount += 1;
      } else {
        waitlistCount += 1;
      }
      queueValueUsd = roundUsd(queueValueUsd + netVal);
    }

    if (isFiverr) {
      // Fiverr On-Done (-20%): realized ONLY when Done (`realValueUSD` + net `boostUsd`, added at most once)
      if (isCompleted) {
        realizedUsd = roundUsd(realizedUsd + netVal);
        realizedEarnCount += 1;
        weeklyRollupUsd = roundUsd(weeklyRollupUsd + netVal);
        attributePaymentRail(row.paymentMethod, netVal, platform);
        if (boostVal > 0) {
          boostTipUsd = roundUsd(boostTipUsd + boostVal);
          boostCount += 1;
          realizedUsd = roundUsd(realizedUsd + boostVal);
          weeklyRollupUsd = roundUsd(weeklyRollupUsd + boostVal);
          attributePaymentRail(row.paymentMethod, boostVal, platform);
        }
        if (partVal > 0) {
          partialUsd = roundUsd(partialUsd + partVal);
          partialCount += 1;
        }
      } else {
        pendingFiverrUsd = roundUsd(pendingFiverrUsd + netVal);
        pendingFiverrCount += 1;
        potentialQueueUsd = roundUsd(potentialQueueUsd + netVal);
        if (partVal > 0) {
          partialUsd = roundUsd(partialUsd + partVal);
          partialCount += 1;
        }
      }
    } else {
      // Upfront platforms: Order Progress is work tracker (+ Partial & Boost)
      // NEVER add order.realValueUSD or partialUsd to realizedUsd, weeklyRollupUsd, or paymentRailSplit.
      // order.boostUsd > 0 IS treated as net USD cash-in and included once in realizedUsd, weeklyRollupUsd & paymentRailSplit.
      // LTK exception: order nominal = Earning; only `Sudah Bayar` orders = Omzet (realized).
      if (normalizePlatformDisplay(platform) === 'LTK') {
        hasLtkActivity = true;
        const ltkRec = resolveLtkOrderRecognition(row);
        if (ltkRec.countsAsEarning) {
          ltkOrderEarnUsd = roundUsd(ltkOrderEarnUsd + netVal);
          ltkOrderEarnCount += 1;
        }
        if (netVal > 0 && ltkRec.countsAsOmzet) {
          ltkOrderPaidUsd = roundUsd(ltkOrderPaidUsd + netVal);
          ltkOrderPaidCount += 1;
          realizedUsd = roundUsd(realizedUsd + netVal);
          realizedEarnCount += 1;
          weeklyRollupUsd = roundUsd(weeklyRollupUsd + netVal);
          attributePaymentRail(row.paymentMethod, netVal, platform);
        }
      }
      if (partVal > 0) {
        partialUsd = roundUsd(partialUsd + partVal);
        partialCount += 1;
      }
      if (boostVal > 0) {
        boostTipUsd = roundUsd(boostTipUsd + boostVal);
        boostCount += 1;
        realizedUsd = roundUsd(realizedUsd + boostVal);
        weeklyRollupUsd = roundUsd(weeklyRollupUsd + boostVal);
        attributePaymentRail(row.paymentMethod, boostVal, platform);
      }
    }
  }

  // 2. Inbox Progress (`inbox_entries`) — SOLE revenue, Milestone & payment rail source for Upfront platforms
  const scopedInboxes = filterAccId
    ? (options?.inboxEntries ?? []).filter((i) => i.accountId === filterAccId)
    : (options?.inboxEntries ?? []);

  for (const inb of scopedInboxes) {
    const inbStatusLow = (inb.status ?? '').trim().toLowerCase();
    const isPlaceOrder = inbStatusLow === 'place order';
    const isPartialPayment = inbStatusLow === 'partial';
    if (!isPlaceOrder && !isPartialPayment) continue;

    const platform = inb.platform ?? platformByAccountId.get(inb.accountId) ?? '';
    const netVal =
      inb.realValueUSD !== undefined && inb.realValueUSD !== null
        ? Math.max(0, roundUsd(inb.realValueUSD))
        : calculateOrderFinancials({
            platform,
            agreedUsd: inb.agreedValueUSD ?? 0,
            paymentMethod: inb.paymentMethod,
            feePct: inb.feePct,
            fxRate: fx,
          }).netRealUsd;

    const isMilestoneProduct = (inb.product ?? '')
      .trim()
      .toLowerCase()
      .includes('milestone');

    if (isFiverrPlatform(platform)) {
      // Fiverr revenue is recognized strictly from completed Order Progress rows (zero double-counting)
      continue;
    }

    if (isPlaceOrder && isMilestoneProduct) {
      milestoneUsd = roundUsd(milestoneUsd + netVal);
      milestoneCount += 1;
    }

    if (normalizePlatformDisplay(platform) === 'LTK') {
      ltkInboxUsd = roundUsd(ltkInboxUsd + netVal);
    }
    upfrontInboxUsd = roundUsd(upfrontInboxUsd + netVal);
    upfrontInboxCount += 1;
    realizedUsd = roundUsd(realizedUsd + netVal);
    realizedEarnCount += 1;
    weeklyRollupUsd = roundUsd(weeklyRollupUsd + netVal);
    attributePaymentRail(inb.paymentMethod, netVal, platform);
  }

  const queueCount = roundIdr(wipCount + revisionCount + waitlistCount);
  const ltkRealizedUsd = roundUsd(ltkInboxUsd + ltkOrderPaidUsd);
  const targetEarnUsd = roundUsd(
    realizedUsd - ltkRealizedUsd + Math.max(ltkOrderEarnUsd, ltkRealizedUsd)
  );
  const totalRecognizedUsd = weeklyRollupUsd;

  let nonLtkTotalUsd = 0;
  for (const railMap of Array.from(marketRailMap.values())) {
    for (const amt of Array.from(railMap.values())) {
      nonLtkTotalUsd = roundUsd(nonLtkTotalUsd + amt);
    }
  }

  const byMarket: PaymentMarketSummary[] = Array.from(marketRailMap.entries())
    .map(([market, railMap]) => {
      let marketTotal = 0;
      for (const amt of Array.from(railMap.values())) {
        marketTotal = roundUsd(marketTotal + amt);
      }
      const rails = Array.from(railMap.entries())
        .map(([rail, amountUsd]) => ({
          rail,
          amountUsd: roundUsd(amountUsd),
          amountIdr: usdToIdr(amountUsd, fx),
          pct: marketTotal > 0 ? Math.round((amountUsd / marketTotal) * 100) : 0,
        }))
        .sort((a, b) => b.amountUsd - a.amountUsd);
      return {
        market,
        amountUsd: marketTotal,
        amountIdr: usdToIdr(marketTotal, fx),
        pct: nonLtkTotalUsd > 0 ? Math.round((marketTotal / nonLtkTotalUsd) * 100) : 0,
        rails,
      };
    })
    .sort((a, b) => b.amountUsd - a.amountUsd);

  const byRail: PaymentRailItemSummary[] = [];
  for (const mkt of byMarket) {
    for (const r of mkt.rails) {
      byRail.push({
        rail: r.rail,
        market: mkt.market,
        amountUsd: r.amountUsd,
        amountIdr: r.amountIdr,
        pct: nonLtkTotalUsd > 0 ? Math.round((r.amountUsd / nonLtkTotalUsd) * 100) : 0,
      });
    }
  }
  byRail.sort((a, b) => b.amountUsd - a.amountUsd);

  return {
    realizedUsd,
    realizedEarnUsd: realizedUsd,
    realizedEarnCount,
    pendingFiverrUsd,
    pendingFiverrCount,
    boostTipUsd,
    boostUsd: boostTipUsd,
    boostCount,
    partialUsd,
    partialCount,
    milestoneUsd,
    milestoneCount,
    milestoneTotalUsd: milestoneUsd,
    weeklyRollupUsd,
    totalRecognizedUsd,
    totalRecognizedIdr: usdToIdr(totalRecognizedUsd, fx),
    potentialQueueUsd,
    queueValueUsd,
    doneValueUsd,
    upfrontInboxUsd,
    upfrontInboxCount,
    ltkOrderEarnUsd,
    ltkOrderEarnCount,
    ltkOrderPaidUsd,
    ltkOrderPaidCount,
    targetEarnUsd,
    paymentRailSplit: {
      paypalUsd,
      vgenPaymentsUsd,
      stripeUsd,
      paypal: paypalUsd,
      vgenPayments: vgenPaymentsUsd,
      stripe: stripeUsd,
      byMarket,
      byRail,
      nonLtkTotalUsd,
      ltkExcludedUsd,
      hasLtkActivity,
    },
    statusCounts: {
      queueCount,
      wipCount,
      revisionCount,
      waitlistCount,
      doneCount,
      canceledCount,
    },
  };
}

/**
 * Direct canonical Auto-Counter helper wrapping `summarizeAccountOrders`
 * with clean camelCase fields matching the Google Sheet COUNTER & P METHOD block.
 */
export function computeAutoCounter(params: {
  orders: readonly OrderSummaryRowInput[];
  inboxEntries?: readonly InboxSummaryRowInput[];
  accountId?: string;
  accounts?: ReadonlyArray<{ id: string; platform: string }>;
  fxRate?: number;
}): AutoCounterResult {
  const s = summarizeAccountOrders(params.orders, params.fxRate ?? DEFAULT_FX_RATE, {
    accountId: params.accountId,
    accounts: params.accounts,
    inboxEntries: params.inboxEntries,
  });

  return {
    realizedEarnUsd: s.realizedEarnUsd,
    realizedEarnCount: s.realizedEarnCount,
    partialUsd: s.partialUsd,
    partialCount: s.partialCount,
    boostUsd: s.boostUsd,
    boostCount: s.boostCount,
    milestoneUsd: s.milestoneUsd,
    milestoneCount: s.milestoneCount,
    milestoneTotalUsd: s.milestoneUsd,
    pendingFiverrUsd: s.pendingFiverrUsd,
    pendingFiverrCount: s.pendingFiverrCount,
    queueCount: s.statusCounts.queueCount,
    queueValueUsd: s.queueValueUsd,
    doneCount: s.statusCounts.doneCount,
    doneValueUsd: s.doneValueUsd,
    wipCount: s.statusCounts.wipCount,
    revisionCount: s.statusCounts.revisionCount,
    waitlistCount: s.statusCounts.waitlistCount,
    canceledCount: s.statusCounts.canceledCount,
    paymentRailSplit: {
      paypal: s.paymentRailSplit.paypal,
      vgenPayments: s.paymentRailSplit.vgenPayments,
      stripe: s.paymentRailSplit.stripe,
      byMarket: s.paymentRailSplit.byMarket,
      byRail: s.paymentRailSplit.byRail,
      nonLtkTotalUsd: s.paymentRailSplit.nonLtkTotalUsd,
      ltkExcludedUsd: s.paymentRailSplit.ltkExcludedUsd,
      hasLtkActivity: s.paymentRailSplit.hasLtkActivity,
    },
    weeklyRollupUsd: s.weeklyRollupUsd,
    ltkOrderEarnUsd: s.ltkOrderEarnUsd,
    ltkOrderEarnCount: s.ltkOrderEarnCount,
    ltkOrderPaidUsd: s.ltkOrderPaidUsd,
    ltkOrderPaidCount: s.ltkOrderPaidCount,
    targetEarnUsd: s.targetEarnUsd,
  };
}

/**
 * Target Bulanan progress percentage — Realized Earn (Inbox + Boost) / Monthly Target (clamped 0–100%).
 * Partial and Order Progress carry-overs MUST NEVER inflate target progress %.
 */
export function calculateTargetProgressPct(
  realizedEarnUsd: number,
  monthlyTargetUsd: number
): number {
  const target = Math.max(0, roundUsd(monthlyTargetUsd));
  if (target <= 0) return 0;
  const realized = Math.max(0, roundUsd(realizedEarnUsd));
  return Math.min(100, Math.round((realized / target) * 100));
}

/**
 * Normalizes a week label/number (W1–W4 / 1–4) into ascending sort rank 1..4.
 */
export function normalizeInboxWeekRank(week: unknown): number {
  if (typeof week === 'number' && Number.isFinite(week)) {
    const truncated = Math.trunc(week);
    if (truncated >= 1 && truncated <= 4) return truncated;
  }
  const str = String(week ?? '')
    .trim()
    .toUpperCase();
  if (str === 'W1' || str === '1' || str === 'WEEK 1') return 1;
  if (str === 'W2' || str === '2' || str === 'WEEK 2') return 2;
  if (str === 'W3' || str === '3' || str === 'WEEK 3') return 3;
  if (str === 'W4' || str === '4' || str === 'WEEK 4') return 4;
  return 99;
}

/**
 * Sorts Inbox Progress entries strictly in ascending Week order (W1 -> W2 -> W3 -> W4),
 * secondary by date ASC, with stable tie-breaking on original array index so rows never jump while editing.
 */
export function sortInboxEntriesByWeekAsc<
  T extends { week?: number | string | null; date?: string | null }
>(entries: readonly T[]): T[] {
  return entries
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const wa = normalizeInboxWeekRank(a.item.week);
      const wb = normalizeInboxWeekRank(b.item.week);
      if (wa !== wb) return wa - wb;
      const da = (a.item.date ?? '').trim();
      const db = (b.item.date ?? '').trim();
      if (da !== db) return da.localeCompare(db);
      return a.idx - b.idx;
    })
    .map((wrapped) => wrapped.item);
}

export interface StudioAccountLedgerInput {
  id?: string;
  name?: string;
  platform?: string;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  nominalIdrOverride?: number | null;
}

export type LedgerWeekKey = 'w1' | 'w2' | 'w3' | 'w4';

export interface AccountMonthlyTotals {
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  monthlyUsd: number;
  monthlyIdr: number;
}

/**
 * Calculates single-account monthly USD & IDR totals with optional explicit IDR override.
 */
export function summarizeAccountMonthly(
  account: StudioAccountLedgerInput,
  fxRate: number = DEFAULT_FX_RATE
): AccountMonthlyTotals {
  const w1Usd = roundUsd(account.w1);
  const w2Usd = roundUsd(account.w2);
  const w3Usd = roundUsd(account.w3);
  const w4Usd = roundUsd(account.w4);
  const monthlyUsd = roundUsd(w1Usd + w2Usd + w3Usd + w4Usd);
  const monthlyIdr =
    account.nominalIdrOverride !== undefined &&
    account.nominalIdrOverride !== null &&
    account.nominalIdrOverride >= 0
      ? roundIdr(account.nominalIdrOverride)
      : usdToIdr(monthlyUsd, fxRate);

  return { w1Usd, w2Usd, w3Usd, w4Usd, monthlyUsd, monthlyIdr };
}

export interface StudioWeeklySummary {
  weekUsd: number;
  weekIdr: number;
  recognizedFromOrdersUsd: number;
  pendingFiverrUsd: number;
  isManualOverride: boolean;
}

/**
 * Summarizes a studio's weekly revenue from either live OrderProgress entries
 * (with optional manualWeeklyOverride) or structured account weekly columns.
 */
export function summarizeStudioWeekly(
  orders: readonly OrderSummaryRowInput[],
  manualWeeklyOverride?: number | null,
  fxRate: number = DEFAULT_FX_RATE,
  options?: {
    accounts?: ReadonlyArray<{ id: string; platform: string }>;
    inboxEntries?: readonly InboxSummaryRowInput[];
  }
): StudioWeeklySummary {
  const fx = resolveFxRate(fxRate);
  const orderSummary = summarizeAccountOrders(orders, fx, options);
  const hasOverride =
    manualWeeklyOverride !== undefined &&
    manualWeeklyOverride !== null &&
    Number.isFinite(Number(manualWeeklyOverride));
  const weekUsd = hasOverride
    ? Math.max(0, roundUsd(manualWeeklyOverride))
    : orderSummary.totalRecognizedUsd;

  return {
    weekUsd,
    weekIdr: usdToIdr(weekUsd, fx),
    recognizedFromOrdersUsd: orderSummary.totalRecognizedUsd,
    pendingFiverrUsd: orderSummary.pendingFiverrUsd,
    isManualOverride: hasOverride,
  };
}

/**
 * Sums a specific week column (w1..w4) across a studio's account ledger.
 */
export function summarizeStudioLedgerWeek(
  accounts: readonly StudioAccountLedgerInput[],
  week: LedgerWeekKey
): number {
  return roundUsd(
    accounts.reduce((sum, acc) => roundUsd(sum + roundUsd(acc[week])), 0)
  );
}

export interface StudioMonthlySummary {
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  totalUsd: number;
  totalIdr: number;
}

/**
 * Summarizes a studio's monthly W1–W4 USD & IDR totals across all its accounts.
 */
export function summarizeStudioMonthly(
  accounts: readonly StudioAccountLedgerInput[],
  fxRate: number = DEFAULT_FX_RATE
): StudioMonthlySummary {
  const fx = resolveFxRate(fxRate);
  let w1Usd = 0;
  let w2Usd = 0;
  let w3Usd = 0;
  let w4Usd = 0;
  let totalUsd = 0;
  let totalIdr = 0;

  for (const acc of accounts) {
    const accSum = summarizeAccountMonthly(acc, fx);
    w1Usd = roundUsd(w1Usd + accSum.w1Usd);
    w2Usd = roundUsd(w2Usd + accSum.w2Usd);
    w3Usd = roundUsd(w3Usd + accSum.w3Usd);
    w4Usd = roundUsd(w4Usd + accSum.w4Usd);
    totalUsd = roundUsd(totalUsd + accSum.monthlyUsd);
    totalIdr = roundIdr(totalIdr + accSum.monthlyIdr);
  }

  return { w1Usd, w2Usd, w3Usd, w4Usd, totalUsd, totalIdr };
}

// ============================================================================
// 5. LEMPAR KERJAAN / OUTSOURCE 30% GUARDRAIL
// ============================================================================

export interface OutsourceFreelancerInput {
  id?: string;
  freelancerName?: string;
  roleTag?: string;
  progress?: string;
  dealFeeUsd?: number;
  dealFeeIdr?: number;
  /** Compatibility aliases matching store OutsourceFreelancerSlot */
  dealFeeUSD?: number;
  dealFeeIDR?: number;
  executorType?: 'Freelance Dalam' | 'Freelance Luar';
}

export interface NormalizedOutsourceFreelancer {
  id: string;
  freelancerName: string;
  roleTag: string;
  progress: string;
  dealFeeUsd: number;
  dealFeeIdr: number;
  executorType?: 'Freelance Dalam' | 'Freelance Luar';
}

export interface OutsourceGuardrailInput {
  realValueUsd: number;
  freelancers: readonly OutsourceFreelancerInput[];
  fxRate?: number;
  budgetRate?: number;
}

export interface OutsourceGuardrailResult {
  realValueUsd: number;
  maxBudgetUsd: number;
  maxBudgetIdr: number;
  totalDealUsd: number;
  totalDealIdr: number;
  remainingBudgetUsd: number;
  remainingBudgetIdr: number;
  status: 'AMAN' | 'OVER_BUDGET';
  isOverBudget: boolean;
  rawUtilizationPct: number;
  utilizationPct: number;
  freelancers: NormalizedOutsourceFreelancer[];
}

/**
 * Enforces the Santher Lempar Kerjaan 30% Budget Guardrail:
 * - Clamps assigned freelancers to at most 3 slots.
 * - maxBudgetUsd = roundUsd(realValueUsd * 0.30).
 * - status = 'AMAN' when totalDealUsd <= maxBudgetUsd, else 'OVER_BUDGET'.
 */
export function calculateOutsourceGuardrail(
  input: OutsourceGuardrailInput
): OutsourceGuardrailResult {
  const fx = resolveFxRate(input.fxRate);
  const rate =
    input.budgetRate !== undefined &&
    Number.isFinite(input.budgetRate) &&
    input.budgetRate >= 0
      ? input.budgetRate
      : DEFAULT_OUTSOURCE_BUDGET_RATE;

  const realValueUsd = Math.max(0, roundUsd(input.realValueUsd));
  const maxBudgetUsd = roundUsd(realValueUsd * rate);
  const maxBudgetIdr = usdToIdr(maxBudgetUsd, fx);

  const clampedSlots = (input.freelancers ?? []).slice(
    0,
    MAX_OUTSOURCE_FREELANCERS
  );

  const normalizedFreelancers: NormalizedOutsourceFreelancer[] =
    clampedSlots.map((slot, idx) => {
      const explicitUsd = slot.dealFeeUsd ?? slot.dealFeeUSD;
      const explicitIdr = slot.dealFeeIdr ?? slot.dealFeeIDR;
      const hasUsd =
        explicitUsd !== undefined &&
        explicitUsd !== null &&
        Number.isFinite(Number(explicitUsd)) &&
        Number(explicitUsd) > 0;
      const hasIdr =
        explicitIdr !== undefined &&
        explicitIdr !== null &&
        Number.isFinite(Number(explicitIdr)) &&
        Number(explicitIdr) > 0;

      let dealFeeUsd = 0;
      let dealFeeIdr = 0;

      if (hasUsd) {
        dealFeeUsd = Math.max(0, roundUsd(explicitUsd));
        dealFeeIdr = hasIdr
          ? Math.max(0, roundIdr(explicitIdr))
          : usdToIdr(dealFeeUsd, fx);
      } else if (hasIdr) {
        dealFeeIdr = Math.max(0, roundIdr(explicitIdr));
        dealFeeUsd = idrToUsd(dealFeeIdr, fx);
      }

      return {
        id: slot.id || `fl-${idx + 1}`,
        freelancerName: slot.freelancerName ?? '',
        roleTag: slot.roleTag ?? '',
        progress: slot.progress ?? 'WIP',
        dealFeeUsd,
        dealFeeIdr,
        executorType: slot.executorType,
      };
    });

  const totalDealUsd = roundUsd(
    normalizedFreelancers.reduce((sum, fl) => roundUsd(sum + fl.dealFeeUsd), 0)
  );
  const totalDealIdr = roundIdr(
    normalizedFreelancers.reduce((sum, fl) => roundIdr(sum + fl.dealFeeIdr), 0)
  );
  const remainingBudgetUsd = roundUsd(maxBudgetUsd - totalDealUsd);
  const remainingBudgetIdr = roundIdr(maxBudgetIdr - totalDealIdr);

  const isOverBudget = totalDealUsd > maxBudgetUsd;
  const status: 'AMAN' | 'OVER_BUDGET' = isOverBudget ? 'OVER_BUDGET' : 'AMAN';

  const rawUtilizationPct =
    maxBudgetUsd > 0
      ? Math.round((totalDealUsd / maxBudgetUsd) * 100)
      : totalDealUsd > 0
        ? 100
        : 0;
  const utilizationPct = Math.min(100, Math.max(0, rawUtilizationPct));

  return {
    realValueUsd,
    maxBudgetUsd,
    maxBudgetIdr,
    totalDealUsd,
    totalDealIdr,
    remainingBudgetUsd,
    remainingBudgetIdr,
    status,
    isOverBudget,
    rawUtilizationPct,
    utilizationPct,
    freelancers: normalizedFreelancers,
  };
}

// ============================================================================
// 6. ADMIN & ARTIST PERFORMANCE — BONUS & COMMISSION (SPREADSHEET PARITY)
// ============================================================================

export interface AdminPerformanceInput {
  pendapatanUsd: number;
  targetUsd: number;
  poolIdr: number;
  /** Share ratio (e.g., 0.5 for 50%, 1 for 100%). Values > 1 are normalized as percentage/100. */
  percentageShare: number;
  fxRate?: number;
  /** Commission rate as decimal (default 0.05 = 5%). Values > 1 are normalized as rate/100. */
  commissionRate?: number;
}

export interface PerformancePayoutBlock {
  eligible: boolean;
  label: string;
  amountIdr: number;
}

export interface AdminPerformanceResult {
  pendapatanUsd: number;
  pendapatanIdr: number;
  targetUsd: number;
  excessUsd: number;
  bonus: PerformancePayoutBlock;
  komisi: PerformancePayoutBlock;
  totalTakeHomeIdr: number;
}

/**
 * Exact Santher spreadsheet parity for Bonus & Komisi:
 * - Bonus: pendapatanUsd < targetUsd -> { eligible: false, label: 'SEMANGAT', amountIdr: 0 }
 *          else -> { eligible: true, label: formatted, amountIdr: roundIdr(poolIdr * shareRatio) }
 * - Komisi: raw = (pendapatanUsd - targetUsd) * 0.05 * fxRate.
 *          If raw <= 0 -> { eligible: false, label: 'KEJAR BONUS DULU YA!', amountIdr: 0 }
 *          else -> { eligible: true, label: formatted, amountIdr: roundIdr(raw) }
 */
export function calculateAdminPerformance(
  input: AdminPerformanceInput
): AdminPerformanceResult {
  const pendapatanUsd = Math.max(0, roundUsd(input.pendapatanUsd));
  const targetUsd = Math.max(0, roundUsd(input.targetUsd));
  const poolIdr = Math.max(0, roundIdr(input.poolIdr));
  const fx = resolveFxRate(input.fxRate);

  const rawShare = Number.isFinite(input.percentageShare)
    ? Math.max(0, input.percentageShare)
    : 0;
  const shareRatio = rawShare > 1 ? Math.min(1, rawShare / 100) : rawShare;

  const rawCommRate =
    input.commissionRate !== undefined && Number.isFinite(input.commissionRate)
      ? Math.max(0, input.commissionRate)
      : DEFAULT_ADMIN_COMMISSION_RATE;
  const commRate = rawCommRate > 1 ? rawCommRate / 100 : rawCommRate;

  // 1. Bonus: =IF(Pendapatan < Target, "SEMANGAT", Pool * Share)
  const bonusEligible = pendapatanUsd >= targetUsd;
  const bonusAmountIdr = bonusEligible ? roundIdr(poolIdr * shareRatio) : 0;
  const bonus: PerformancePayoutBlock = bonusEligible
    ? {
        eligible: true,
        label: formatEngineIdr(bonusAmountIdr),
        amountIdr: bonusAmountIdr,
      }
    : {
        eligible: false,
        label: 'SEMANGAT',
        amountIdr: 0,
      };

  // 2. Komisi: =IF((Pendapatan - Target) * 5% * Kurs <= 0, "KEJAR BONUS DULU YA!", ...)
  const excessUsd = roundUsd(pendapatanUsd - targetUsd);
  const rawCommission = excessUsd * commRate * fx;
  const komisiEligible = rawCommission > 0;
  const komisiAmountIdr = komisiEligible ? roundIdr(rawCommission) : 0;
  const komisi: PerformancePayoutBlock = komisiEligible
    ? {
        eligible: true,
        label: formatEngineIdr(komisiAmountIdr),
        amountIdr: komisiAmountIdr,
      }
    : {
        eligible: false,
        label: 'KEJAR BONUS DULU YA!',
        amountIdr: 0,
      };

  return {
    pendapatanUsd,
    pendapatanIdr: usdToIdr(pendapatanUsd, fx),
    targetUsd,
    excessUsd,
    bonus,
    komisi,
    totalTakeHomeIdr: roundIdr(bonus.amountIdr + komisi.amountIdr),
  };
}

// ============================================================================
// 7. FINANCIAL FORECASTING (CPM, NET PROFIT) & PAYSLIP AGGREGATION
// ============================================================================

export interface FFExpenseLineInput {
  nominal?: number;
  amount?: number;
  isPaid?: boolean;
  is_paid?: boolean;
}

export interface FFRevenueLineInput {
  nominal?: number;
  amount?: number;
}

export interface StudioFFSummaryResult {
  totalCpmIdr: number;
  totalPaidCpmIdr: number;
  totalUnpaidCpmIdr: number;
  totalEstRevenueIdr: number;
  netProfitIdr: number;
}

/**
 * Computes Financial Forecasting CPM (total, paid, unpaid), estimated revenue,
 * and Net Profit (Surplus / Deficit) for a studio.
 */
export function calculateStudioFFSummary(
  expenseItems: readonly FFExpenseLineInput[],
  revenueItems: readonly FFRevenueLineInput[]
): StudioFFSummaryResult {
  let totalCpmIdr = 0;
  let totalPaidCpmIdr = 0;

  for (const item of expenseItems ?? []) {
    const val = Math.max(0, roundIdr(item.nominal ?? item.amount ?? 0));
    totalCpmIdr = roundIdr(totalCpmIdr + val);
    const paid = Boolean(item.isPaid ?? item.is_paid);
    if (paid) {
      totalPaidCpmIdr = roundIdr(totalPaidCpmIdr + val);
    }
  }

  const totalUnpaidCpmIdr = roundIdr(totalCpmIdr - totalPaidCpmIdr);

  let totalEstRevenueIdr = 0;
  for (const rev of revenueItems ?? []) {
    const val = Math.max(0, roundIdr(rev.nominal ?? rev.amount ?? 0));
    totalEstRevenueIdr = roundIdr(totalEstRevenueIdr + val);
  }

  const netProfitIdr = roundIdr(totalEstRevenueIdr - totalCpmIdr);

  return {
    totalCpmIdr,
    totalPaidCpmIdr,
    totalUnpaidCpmIdr,
    totalEstRevenueIdr,
    netProfitIdr,
  };
}

/**
 * Calculates Cash/Equity runway ratio against monthly CPM (e.g. 2.9x months).
 */
export function calculateRunwayRatio(
  cashOrEquityIdr: number,
  cpmIdr: number
): number {
  const safeCpm = roundIdr(cpmIdr);
  if (safeCpm <= 0) return 0;
  return Math.round((roundIdr(cashOrEquityIdr) / safeCpm) * 10) / 10;
}

export interface PayslipComponentInput {
  amount: number;
  type: 'earning' | 'deduction';
  enabled: boolean;
}

export interface PayslipCalculationSummary {
  totalEarningsIdr: number;
  totalDeductionsIdr: number;
  netPayIdr: number;
  takeHomePayIdr: number;
}

/**
 * Computes detailed Slip Gaji earnings, deductions, raw net pay, and non-negative take-home pay.
 */
export function calculatePayslipSummary(
  items: readonly PayslipComponentInput[]
): PayslipCalculationSummary {
  let totalEarningsIdr = 0;
  let totalDeductionsIdr = 0;

  for (const item of items ?? []) {
    if (!item.enabled) continue;
    const amt = Math.max(0, roundIdr(item.amount));
    if (item.type === 'deduction') {
      totalDeductionsIdr = roundIdr(totalDeductionsIdr + amt);
    } else {
      totalEarningsIdr = roundIdr(totalEarningsIdr + amt);
    }
  }

  const netPayIdr = roundIdr(totalEarningsIdr - totalDeductionsIdr);
  return {
    totalEarningsIdr,
    totalDeductionsIdr,
    netPayIdr,
    takeHomePayIdr: Math.max(0, netPayIdr),
  };
}

/**
 * Returns exact Slip Gaji total: roundIdr(SUM(enabled earnings) - SUM(enabled deductions)).
 */
export function calculatePayslipTotal(
  items: readonly PayslipComponentInput[]
): number {
  return calculatePayslipSummary(items).netPayIdr;
}

// ============================================================================
// 8. RUMAH TANGGA AUTO-GROUP & SUMMARY (ZERO NaN / #NUM!)
// ============================================================================

export interface HouseholdJournalInput {
  id?: string;
  tgl?: string;
  uraian?: string;
  posting?: string;
  category?: string;
  akun?: string;
  debet?: number;
  kredit?: number;
  verified?: boolean;
}

export interface HouseholdJournalGroup<T extends HouseholdJournalInput = HouseholdJournalInput> {
  category: string;
  rows: T[];
  count: number;
  subtotalDebetIdr: number;
  subtotalKreditIdr: number;
  netIdr: number;
}

export interface HouseholdJournalGroupResult<T extends HouseholdJournalInput = HouseholdJournalInput> {
  groups: Record<string, HouseholdJournalGroup<T>>;
  orderedGroups: HouseholdJournalGroup<T>[];
  totalDebetIdr: number;
  totalKreditIdr: number;
  saldoAkhirIdr: number;
  postingIncomeIdr: number;
  postingExpenseIdr: number;
}

const DEFAULT_OPENING_BALANCE_POSTING = 'Saldo Awal';

/**
 * Pure group-by category/pos aggregator from raw Rumah Tangga Debet & Kredit journal rows.
 * Strictly handles empty arrays, missing fields, and zero rows with 0 — NEVER NaN or #NUM!.
 */
export function groupHouseholdJournals<T extends HouseholdJournalInput>(
  rows: readonly T[],
  options?: {
    seedCategories?: readonly string[];
    incomeCategories?: readonly string[];
    openingBalanceCategory?: string;
  }
): HouseholdJournalGroupResult<T> {
  const openingCat = (
    options?.openingBalanceCategory ?? DEFAULT_OPENING_BALANCE_POSTING
  ).toLowerCase();
  const incomeSet = new Set(
    (
      options?.incomeCategories ?? [
        'Iuran Kontribusi Rumah',
        'Pemasukan Lain-Lain',
      ]
    ).map((c) => c.toLowerCase())
  );

  const groups: Record<string, HouseholdJournalGroup<T>> = {};
  const categoryOrder: string[] = [];

  const ensureBucket = (category: string): HouseholdJournalGroup<T> => {
    if (!groups[category]) {
      groups[category] = {
        category,
        rows: [],
        count: 0,
        subtotalDebetIdr: 0,
        subtotalKreditIdr: 0,
        netIdr: 0,
      };
      categoryOrder.push(category);
    }
    return groups[category];
  };

  for (const cat of options?.seedCategories ?? []) {
    ensureBucket(cat);
  }

  let totalDebetIdr = 0;
  let totalKreditIdr = 0;
  let postingIncomeIdr = 0;
  let postingExpenseIdr = 0;

  for (const row of rows ?? []) {
    const category = (row.posting ?? row.category ?? 'Lain-lain').trim() || 'Lain-lain';
    const deb = Math.max(0, roundIdr(row.debet ?? 0));
    const kre = Math.max(0, roundIdr(row.kredit ?? 0));

    totalDebetIdr = roundIdr(totalDebetIdr + deb);
    totalKreditIdr = roundIdr(totalKreditIdr + kre);

    if (category.toLowerCase() !== openingCat) {
      postingIncomeIdr = roundIdr(postingIncomeIdr + deb);
      postingExpenseIdr = roundIdr(postingExpenseIdr + kre);
    }

    const bucket = ensureBucket(category);
    bucket.rows.push(row);
    bucket.count += 1;
    bucket.subtotalDebetIdr = roundIdr(bucket.subtotalDebetIdr + deb);
    bucket.subtotalKreditIdr = roundIdr(bucket.subtotalKreditIdr + kre);
  }

  for (const cat of categoryOrder) {
    const bucket = groups[cat];
    const catLower = cat.toLowerCase();
    if (catLower === openingCat) {
      bucket.netIdr = roundIdr(
        bucket.subtotalDebetIdr - bucket.subtotalKreditIdr
      );
    } else if (incomeSet.has(catLower)) {
      bucket.netIdr = bucket.subtotalDebetIdr;
    } else if (bucket.subtotalKreditIdr > 0 && bucket.subtotalDebetIdr === 0) {
      bucket.netIdr = bucket.subtotalKreditIdr;
    } else {
      bucket.netIdr = roundIdr(
        bucket.subtotalDebetIdr - bucket.subtotalKreditIdr
      );
    }
  }

  return {
    groups,
    orderedGroups: categoryOrder.map((c) => groups[c]),
    totalDebetIdr,
    totalKreditIdr,
    saldoAkhirIdr: roundIdr(totalDebetIdr - totalKreditIdr),
    postingIncomeIdr,
    postingExpenseIdr,
  };
}

export interface HouseholdSummaryInput<T extends HouseholdJournalInput = HouseholdJournalInput> {
  expenses: ReadonlyArray<{ amount: number; checked?: boolean }>;
  incomes: ReadonlyArray<{ amount: number; checked?: boolean }>;
  journal: readonly T[];
  kasAwalRumahTangga?: number;
  biayaAdminBankJenius?: number;
  tunai?: number;
  tabunganJeniusRumahTangga?: number;
  tabunganJeniusMakanSiang?: number;
  tabunganTunai?: number;
  syncPostingToFF?: boolean;
  seedCategories?: readonly string[];
  incomeCategories?: readonly string[];
}

export interface HouseholdSummaryResult<T extends HouseholdJournalInput = HouseholdJournalInput> {
  journalSummary: HouseholdJournalGroupResult<T>;
  totalEstimasiPengeluaran: number;
  totalCheckedExpense: number;
  totalEstimasiPendapatan: number;
  estimasiLaba: number;
  pemasukanKas: number;
  danaTerpakai: number;
  totalKasRumahTangga: number;
  totalKasAwalTabungan: number;
}

/**
 * Computes complete Rumah Tangga Financial Forecasting & realized Posting Keuangan summary.
 * Zero NaN guarantees on empty inputs; accurately preserves negative balances.
 */
export function calculateHouseholdSummary<T extends HouseholdJournalInput>(
  input: HouseholdSummaryInput<T>
): HouseholdSummaryResult<T> {
  const journalSummary = groupHouseholdJournals(input.journal ?? [], {
    seedCategories: input.seedCategories,
    incomeCategories: input.incomeCategories,
  });

  let totalEstimasiPengeluaran = 0;
  let totalCheckedExpense = 0;
  for (const exp of input.expenses ?? []) {
    const amt = Math.max(0, roundIdr(exp.amount));
    totalEstimasiPengeluaran = roundIdr(totalEstimasiPengeluaran + amt);
    if (exp.checked) {
      totalCheckedExpense = roundIdr(totalCheckedExpense + amt);
    }
  }

  let totalEstimasiPendapatan = 0;
  for (const inc of input.incomes ?? []) {
    const amt = Math.max(0, roundIdr(inc.amount));
    totalEstimasiPendapatan = roundIdr(totalEstimasiPendapatan + amt);
  }

  const estimasiLaba = roundIdr(
    totalEstimasiPendapatan - totalEstimasiPengeluaran
  );

  const pemasukanKas = input.syncPostingToFF
    ? journalSummary.postingIncomeIdr
    : totalEstimasiPendapatan;
  const danaTerpakai = input.syncPostingToFF
    ? journalSummary.postingExpenseIdr
    : totalCheckedExpense;

  const totalKasRumahTangga = roundIdr(
    roundIdr(input.kasAwalRumahTangga ?? 0) +
      pemasukanKas -
      danaTerpakai -
      roundIdr(input.biayaAdminBankJenius ?? 0) +
      roundIdr(input.tunai ?? 0)
  );

  const totalKasAwalTabungan = roundIdr(
    roundIdr(input.tabunganJeniusRumahTangga ?? 0) +
      roundIdr(input.tabunganJeniusMakanSiang ?? 0) +
      roundIdr(input.tabunganTunai ?? 0)
  );

  return {
    journalSummary,
    totalEstimasiPengeluaran,
    totalCheckedExpense,
    totalEstimasiPendapatan,
    estimasiLaba,
    pemasukanKas,
    danaTerpakai,
    totalKasRumahTangga,
    totalKasAwalTabungan,
  };
}

/**
 * Calculates Overtime (Lembur) payout: hours * ratePerHourIdr, clamped >= 0.
 */
export function calculateOvertimeTotal(
  hours: number,
  ratePerHourIdr: number
): number {
  const safeHours = Number.isFinite(Number(hours))
    ? Math.max(0, Number(hours))
    : 0;
  const safeRate = Math.max(0, roundIdr(ratePerHourIdr));
  return roundIdr(safeHours * safeRate);
}

// ============================================================================
// 8. STUDIO REPORT PER-MARKET & PER-ADMIN-PIC AGGREGATION (ZERO DOUBLE-COUNTING)
// ============================================================================

export interface StudioReportAccountInput {
  id: string;
  name: string;
  adminName?: string | null;
  platform?: string | null;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  nominalIdrOverride?: number | null;
  inProgress?: number;
  inRevision?: number;
  waitlist?: number;
  delivered?: number;
  potentialQueueUsd?: number;
  newChatCount?: number;
  newOrderCount?: number;
  newPaymentCount?: number;
  completedCount?: number;
  completedEarnUsd?: number;
  adminNotes?: readonly string[];
}

export interface StudioAccountNormalizedRow {
  id: string;
  accountName: string;
  market: CanonicalDisplayMarket;
  adminPic: string;
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  totalUsd: number;
  totalIdr: number;
  sharePct: number;
  wipCount: number;
  revisionCount: number;
  waitlistCount: number;
  doneCount: number;
  queueCount: number;
  potentialQueueUsd: number;
  newChatCount: number;
  newOrderCount: number;
  newPaymentCount: number;
  completedCount: number;
  completedEarnUsd: number;
  adminNotes: string[];
}

export interface StudioMarketBreakdownRow {
  market: CanonicalDisplayMarket;
  accountCount: number;
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  totalUsd: number;
  totalIdr: number;
  sharePct: number;
  wipCount: number;
  revisionCount: number;
  waitlistCount: number;
  doneCount: number;
  queueCount: number;
  potentialQueueUsd: number;
}

export interface StudioAdminPicBreakdownRow {
  adminPic: string;
  accountCount: number;
  accounts: StudioAccountNormalizedRow[];
  markets: CanonicalDisplayMarket[];
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  totalUsd: number;
  totalIdr: number;
  sharePct: number;
  wipCount: number;
  revisionCount: number;
  waitlistCount: number;
  doneCount: number;
  queueCount: number;
  potentialQueueUsd: number;
  newChatCount: number;
  newOrderCount: number;
  newPaymentCount: number;
  completedCount: number;
  completedEarnUsd: number;
  adminNotes: string[];
}

export interface StudioReportBreakdownResult {
  studioTotalUsd: number;
  studioTotalIdr: number;
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  totalAccounts: number;
  totalWip: number;
  totalRevision: number;
  totalWaitlist: number;
  totalQueue: number;
  totalDone: number;
  totalPotentialQueueUsd: number;
  accountRows: StudioAccountNormalizedRow[];
  marketRows: StudioMarketBreakdownRow[];
  adminPicRows: StudioAdminPicBreakdownRow[];
}

export function cleanStudioAccountDisplayName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Akun';
  const parenAfterSlash = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (parenAfterSlash && parenAfterSlash[1]?.trim()) {
    return parenAfterSlash[1].trim();
  }
  const beforeSlash = trimmed.split('/')[0]?.trim();
  return beforeSlash || trimmed;
}

export function normalizeAdminPicDisplayName(raw?: string | null): string {
  const clean = (raw ?? '').trim();
  if (!clean) return 'Belum di-assign';
  const low = clean.toLowerCase();
  if (
    low === '-' ||
    low === 'belum ditugaskan' ||
    low === 'belum di-assign' ||
    low === 'belum diassign' ||
    low === 'unassigned'
  ) {
    return 'Belum di-assign';
  }
  return clean;
}

/**
 * Pure, single-pass, zero-double-counting aggregator for Weekly & Monthly Studio Vector PDFs.
 * Guarantees:
 *   - sum(accountRows.totalUsd) === studioTotalUsd
 *   - sum(marketRows.totalUsd) === studioTotalUsd
 *   - sum(adminPicRows.totalUsd) === studioTotalUsd
 */
export function buildStudioReportBreakdown(
  accounts: readonly StudioReportAccountInput[],
  fxRate: number = DEFAULT_FX_RATE
): StudioReportBreakdownResult {
  const fx = resolveFxRate(fxRate);
  const seenIds = new Set<string>();
  const uniqueAccounts: StudioReportAccountInput[] = [];
  for (const acc of accounts) {
    const id = (acc.id || acc.name || '').trim();
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    uniqueAccounts.push(acc);
  }

  let studioTotalUsd = 0;
  let w1Total = 0;
  let w2Total = 0;
  let w3Total = 0;
  let w4Total = 0;

  const prelimRows = uniqueAccounts.map((acc) => {
    const monthly = summarizeAccountMonthly(
      {
        id: acc.id,
        name: acc.name,
        platform: acc.platform ?? undefined,
        w1: acc.w1,
        w2: acc.w2,
        w3: acc.w3,
        w4: acc.w4,
        nominalIdrOverride: acc.nominalIdrOverride,
      },
      fx
    );
    studioTotalUsd = roundUsd(studioTotalUsd + monthly.monthlyUsd);
    w1Total = roundUsd(w1Total + monthly.w1Usd);
    w2Total = roundUsd(w2Total + monthly.w2Usd);
    w3Total = roundUsd(w3Total + monthly.w3Usd);
    w4Total = roundUsd(w4Total + monthly.w4Usd);

    const wipCount = Math.max(0, Math.round(Number(acc.inProgress) || 0));
    const revisionCount = Math.max(0, Math.round(Number(acc.inRevision) || 0));
    const waitlistCount = Math.max(0, Math.round(Number(acc.waitlist) || 0));
    const doneCount = Math.max(0, Math.round(Number(acc.delivered) || 0));
    const queueCount = wipCount + revisionCount + waitlistCount;
    const potentialQueueUsd = Math.max(0, roundUsd(acc.potentialQueueUsd ?? 0));

    return {
      id: acc.id,
      accountName: cleanStudioAccountDisplayName(acc.name),
      market: normalizePlatformDisplay(acc.platform),
      adminPic: normalizeAdminPicDisplayName(acc.adminName),
      w1Usd: monthly.w1Usd,
      w2Usd: monthly.w2Usd,
      w3Usd: monthly.w3Usd,
      w4Usd: monthly.w4Usd,
      totalUsd: monthly.monthlyUsd,
      totalIdr: monthly.monthlyIdr,
      wipCount,
      revisionCount,
      waitlistCount,
      doneCount,
      queueCount,
      potentialQueueUsd,
      newChatCount: Math.max(0, Math.round(Number(acc.newChatCount) || 0)),
      newOrderCount: Math.max(0, Math.round(Number(acc.newOrderCount) || 0)),
      newPaymentCount: Math.max(0, Math.round(Number(acc.newPaymentCount) || 0)),
      completedCount: Math.max(0, Math.round(Number(acc.completedCount) || 0)),
      completedEarnUsd: Math.max(0, roundUsd(acc.completedEarnUsd ?? 0)),
      adminNotes: (acc.adminNotes ?? [])
        .map((n) => (n ?? '').trim())
        .filter(Boolean),
    };
  });

  const accountRows: StudioAccountNormalizedRow[] = prelimRows.map((r) => ({
    ...r,
    sharePct:
      studioTotalUsd > 0 ? roundUsd((r.totalUsd / studioTotalUsd) * 100) : 0,
  }));

  // 1. Per-Market Breakdown across all 7 canonical markets
  const marketMap = new Map<CanonicalDisplayMarket, StudioMarketBreakdownRow>();
  for (const m of CANONICAL_DISPLAY_MARKETS) {
    marketMap.set(m, {
      market: m,
      accountCount: 0,
      w1Usd: 0,
      w2Usd: 0,
      w3Usd: 0,
      w4Usd: 0,
      totalUsd: 0,
      totalIdr: 0,
      sharePct: 0,
      wipCount: 0,
      revisionCount: 0,
      waitlistCount: 0,
      doneCount: 0,
      queueCount: 0,
      potentialQueueUsd: 0,
    });
  }

  for (const row of accountRows) {
    const bucket = marketMap.get(row.market)!;
    bucket.accountCount += 1;
    bucket.w1Usd = roundUsd(bucket.w1Usd + row.w1Usd);
    bucket.w2Usd = roundUsd(bucket.w2Usd + row.w2Usd);
    bucket.w3Usd = roundUsd(bucket.w3Usd + row.w3Usd);
    bucket.w4Usd = roundUsd(bucket.w4Usd + row.w4Usd);
    bucket.totalUsd = roundUsd(bucket.totalUsd + row.totalUsd);
    bucket.totalIdr = roundIdr(bucket.totalIdr + row.totalIdr);
    bucket.wipCount += row.wipCount;
    bucket.revisionCount += row.revisionCount;
    bucket.waitlistCount += row.waitlistCount;
    bucket.doneCount += row.doneCount;
    bucket.queueCount += row.queueCount;
    bucket.potentialQueueUsd = roundUsd(
      bucket.potentialQueueUsd + row.potentialQueueUsd
    );
  }

  const marketRows = Array.from(marketMap.values())
    .map((m) => ({
      ...m,
      sharePct:
        studioTotalUsd > 0 ? roundUsd((m.totalUsd / studioTotalUsd) * 100) : 0,
    }))
    .sort((a, b) => {
      if (b.totalUsd !== a.totalUsd) return b.totalUsd - a.totalUsd;
      if (b.accountCount !== a.accountCount) return b.accountCount - a.accountCount;
      return (
        CANONICAL_DISPLAY_MARKETS.indexOf(a.market) -
        CANONICAL_DISPLAY_MARKETS.indexOf(b.market)
      );
    });

  // 2. Per-Admin-PIC Breakdown (case-insensitive grouping, clean display name preserved)
  const picMap = new Map<string, StudioAdminPicBreakdownRow>();
  for (const row of accountRows) {
    const key = row.adminPic.toLowerCase();
    let bucket = picMap.get(key);
    if (!bucket) {
      bucket = {
        adminPic: row.adminPic,
        accountCount: 0,
        accounts: [],
        markets: [],
        w1Usd: 0,
        w2Usd: 0,
        w3Usd: 0,
        w4Usd: 0,
        totalUsd: 0,
        totalIdr: 0,
        sharePct: 0,
        wipCount: 0,
        revisionCount: 0,
        waitlistCount: 0,
        doneCount: 0,
        queueCount: 0,
        potentialQueueUsd: 0,
        newChatCount: 0,
        newOrderCount: 0,
        newPaymentCount: 0,
        completedCount: 0,
        completedEarnUsd: 0,
        adminNotes: [],
      };
      picMap.set(key, bucket);
    }

    bucket.accountCount += 1;
    bucket.accounts.push(row);
    if (!bucket.markets.includes(row.market)) {
      bucket.markets.push(row.market);
    }
    bucket.w1Usd = roundUsd(bucket.w1Usd + row.w1Usd);
    bucket.w2Usd = roundUsd(bucket.w2Usd + row.w2Usd);
    bucket.w3Usd = roundUsd(bucket.w3Usd + row.w3Usd);
    bucket.w4Usd = roundUsd(bucket.w4Usd + row.w4Usd);
    bucket.totalUsd = roundUsd(bucket.totalUsd + row.totalUsd);
    bucket.totalIdr = roundIdr(bucket.totalIdr + row.totalIdr);
    bucket.wipCount += row.wipCount;
    bucket.revisionCount += row.revisionCount;
    bucket.waitlistCount += row.waitlistCount;
    bucket.doneCount += row.doneCount;
    bucket.queueCount += row.queueCount;
    bucket.potentialQueueUsd = roundUsd(
      bucket.potentialQueueUsd + row.potentialQueueUsd
    );
    bucket.newChatCount += row.newChatCount;
    bucket.newOrderCount += row.newOrderCount;
    bucket.newPaymentCount += row.newPaymentCount;
    bucket.completedCount += row.completedCount;
    bucket.completedEarnUsd = roundUsd(
      bucket.completedEarnUsd + row.completedEarnUsd
    );
    for (const note of row.adminNotes) {
      const labeledNote =
        bucket.accountCount > 1 ? `[${row.accountName}] ${note}` : note;
      if (!bucket.adminNotes.includes(labeledNote)) {
        bucket.adminNotes.push(labeledNote);
      }
    }
  }

  const adminPicRows = Array.from(picMap.values())
    .map((p) => ({
      ...p,
      sharePct:
        studioTotalUsd > 0 ? roundUsd((p.totalUsd / studioTotalUsd) * 100) : 0,
    }))
    .sort((a, b) => {
      if (b.totalUsd !== a.totalUsd) return b.totalUsd - a.totalUsd;
      const aUnassigned = a.adminPic === 'Belum di-assign' ? 1 : 0;
      const bUnassigned = b.adminPic === 'Belum di-assign' ? 1 : 0;
      if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;
      return a.adminPic.localeCompare(b.adminPic);
    });

  const totalWip = accountRows.reduce((s, r) => s + r.wipCount, 0);
  const totalRevision = accountRows.reduce((s, r) => s + r.revisionCount, 0);
  const totalWaitlist = accountRows.reduce((s, r) => s + r.waitlistCount, 0);
  const totalDone = accountRows.reduce((s, r) => s + r.doneCount, 0);
  const totalQueue = totalWip + totalRevision + totalWaitlist;
  const totalPotentialQueueUsd = roundUsd(
    accountRows.reduce((s, r) => s + r.potentialQueueUsd, 0)
  );
  const studioTotalIdr = roundIdr(
    accountRows.reduce((s, r) => s + r.totalIdr, 0)
  );

  return {
    studioTotalUsd,
    studioTotalIdr,
    w1Usd: w1Total,
    w2Usd: w2Total,
    w3Usd: w3Total,
    w4Usd: w4Total,
    totalAccounts: accountRows.length,
    totalWip,
    totalRevision,
    totalWaitlist,
    totalQueue,
    totalDone,
    totalPotentialQueueUsd,
    accountRows,
    marketRows,
    adminPicRows,
  };
}
