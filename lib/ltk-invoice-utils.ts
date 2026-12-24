// ============================================================================
// SANTHER — LTK DAILY-TO-INVOICE BRIDGE & TIER 4 INVOICE-ONLY RBAC
// Pure TypeScript · Zero React/Next/Supabase runtime imports · Shared across
// Daily Sheet, Invoice Generator, Middleware, Layout, Mobile Nav & Vitest.
// ============================================================================

import {
  convertIdrToUsdExact,
  DEFAULT_FX_RATE,
  normalizePlatformDisplay,
  resolveFxRate,
  roundIdr,
  roundUsd,
  usdToIdr,
} from './finance-engine';
import { formatPeriodKeyToIndonesianLabel } from './period-utils';

export const PENDING_LTK_INVOICE_DRAFT_KEY = 'sw_pending_ltk_invoice_draft';
export const LTK_UNPAID_EQUITY_LABEL = 'Dana Tertahan LTK (Belum Bayar)';

export interface LtkAccountLike {
  id?: string | null;
  platform?: string | null;
  name?: string | null;
}

export interface LtkDailyInboxRowInput {
  source: 'inbox';
  id: string;
  accountId: string;
  date?: string | null;
  clientName: string;
  product: string;
  agreedValueUSD?: number;
  realValueUSD?: number;
  agreedIdr?: number;
  isTransferred?: boolean;
  status?: string | null;
  paymentMethod?: string | null;
}

export interface LtkDailyOrderRowInput {
  source: 'order';
  id: string;
  accountId: string;
  orderInDate?: string | null;
  deadlineDate?: string | null;
  clientName: string;
  product: string;
  realValueUSD?: number;
  partialUSD?: number;
  realIdr?: number;
  partialIdr?: number;
  isTransferred?: boolean;
  usePartialAmount?: boolean;
  status?: string | null;
  paymentMethod?: string | null;
}

/**
 * Resolves LTK transfer payment status (`Sudah Bayar` = true, `Belum Bayar` = false).
 * Defaults to `false` (`Belum Bayar`) when unset.
 */
export function resolveLtkRowTransferred(row: {
  isTransferred?: boolean | null;
  paymentMethod?: string | null;
}): boolean {
  if (typeof row.isTransferred === 'boolean') return row.isTransferred;
  return (row.paymentMethod ?? '').trim().toLowerCase() === 'sudah bayar';
}

export type LtkDailyRowInput = LtkDailyInboxRowInput | LtkDailyOrderRowInput;

export interface LtkInvoiceDraftLineItem {
  id: string;
  description: string;
  briefName: string;
  qty: number;
  unitPrice: number;
  unitPriceUsd: number;
  source: 'inbox' | 'order';
  sourceRowId: string;
  clientName: string;
}

export interface LtkInvoiceDraftPayload {
  studioId: string;
  accountId?: string;
  accountName: string;
  periodKey: string;
  periodLabel: string;
  currency: 'USD' | 'IDR';
  fxRate: number;
  recipientName: string;
  projectRef: string;
  invoiceDate: string;
  dueDate: string;
  items: LtkInvoiceDraftLineItem[];
}

export interface Tier4InvoiceViewerLike {
  tier?: number | null;
  isCustomTier?: number | null;
  role?: string | null;
  roles?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  financeStudios?: readonly string[] | null;
  assigned_account_ids?: readonly string[] | null;
  assignedAccounts?: readonly string[] | null;
}

/**
 * Returns true when an account's normalized platform is `'LTK'` (case-insensitive)
 * OR its display name explicitly denotes LTK (`/\bltk\b/i`).
 * Strictly excludes VGen, Fiverr, Etsy, Ko-fi, Website, and Lain-lain accounts.
 */
export function isLtkAccount(
  account: LtkAccountLike | null | undefined
): boolean {
  if (!account) return false;
  const rawPlatform = (account.platform ?? '').trim();
  if (rawPlatform && normalizePlatformDisplay(rawPlatform) === 'LTK') {
    return true;
  }
  const rawName = (account.name ?? '').trim();
  if (rawName && /\bltk\b/i.test(rawName)) {
    return true;
  }
  return false;
}

function getTodayWibIso(now: Date = new Date()): string {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(wibMs).toISOString().slice(0, 10);
}

function addDaysIsoString(baseIso: string, days: number): string {
  const match = (baseIso ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return baseIso;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)
  );
  return dt.toISOString().slice(0, 10);
}

function resolveIsoDate(raw?: string | null): string | null {
  const clean = (raw ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : null;
}

/**
 * Builds a clean, pre-populated Invoice draft payload from 1 or more LTK Daily Sheet
 * Inbox Progress and/or Order Progress rows, defaulting to `'IDR'` and preserving exact
 * integer Rupiah amounts (`agreedIdr`, `realIdr`, `partialIdr`) with zero rounding drift.
 */
export function buildInvoiceDraftFromDailyRows(params: {
  studioId: string;
  accountId?: string;
  accountName: string;
  periodKey: string;
  fxRate?: number;
  currency?: 'USD' | 'IDR';
  rows: readonly LtkDailyRowInput[];
  now?: Date;
}): LtkInvoiceDraftPayload {
  const fx = resolveFxRate(params.fxRate ?? DEFAULT_FX_RATE);
  const currency: 'USD' | 'IDR' = params.currency ?? 'IDR';
  const cleanAccountName = (params.accountName ?? '').trim() || 'LTK';
  const periodLabel = /^\d{4}-\d{2}$/.test((params.periodKey ?? '').trim())
    ? formatPeriodKeyToIndonesianLabel(params.periodKey)
    : (params.periodKey ?? '').trim() || 'Periode Aktif';

  const uniqueClients: string[] = [];
  const seenClientKeys = new Set<string>();
  let firstRowDate: string | null = null;

  const items: LtkInvoiceDraftLineItem[] = params.rows.map((row, idx) => {
    const cleanClient = (row.clientName ?? '').trim();
    if (cleanClient) {
      const clientKey = cleanClient.toLowerCase();
      if (!seenClientKeys.has(clientKey)) {
        seenClientKeys.add(clientKey);
        uniqueClients.push(cleanClient);
      }
    }

    const cleanProduct = (row.product ?? '').trim() || 'LTK Commission';

    if (row.source === 'inbox') {
      const rowDate = resolveIsoDate(row.date);
      if (!firstRowDate && rowDate) firstRowDate = rowDate;

      const exactAgreedIdr =
        typeof row.agreedIdr === 'number' &&
        Number.isFinite(row.agreedIdr) &&
        row.agreedIdr > 0
          ? roundIdr(row.agreedIdr)
          : 0;
      const agreedUsd = roundUsd(row.agreedValueUSD ?? 0);
      const realUsd = roundUsd(row.realValueUSD ?? 0);
      const unitPriceUsd =
        agreedUsd > 0
          ? agreedUsd
          : realUsd > 0
            ? realUsd
            : exactAgreedIdr > 0
              ? convertIdrToUsdExact(exactAgreedIdr, fx)
              : 0;
      const unitPrice =
        currency === 'IDR'
          ? exactAgreedIdr > 0
            ? exactAgreedIdr
            : usdToIdr(unitPriceUsd, fx)
          : unitPriceUsd;

      const descParts = [cleanProduct];
      if (rowDate) descParts.push(`(${rowDate})`);

      return {
        id: `ltk-inb-${row.id}-${idx}`,
        description: descParts.join(' '),
        briefName: cleanClient
          ? `LTK Inbox · ${cleanClient}`
          : `LTK Inbox · ${cleanAccountName}`,
        qty: 1,
        unitPrice,
        unitPriceUsd,
        source: 'inbox',
        sourceRowId: row.id,
        clientName: cleanClient,
      };
    }

    // Order Progress row
    const rowDate =
      resolveIsoDate(row.orderInDate) ?? resolveIsoDate(row.deadlineDate);
    if (!firstRowDate && rowDate) firstRowDate = rowDate;

    const exactRealIdr =
      typeof row.realIdr === 'number' &&
      Number.isFinite(row.realIdr) &&
      row.realIdr > 0
        ? roundIdr(row.realIdr)
        : 0;
    const exactPartialIdr =
      typeof row.partialIdr === 'number' &&
      Number.isFinite(row.partialIdr) &&
      row.partialIdr > 0
        ? roundIdr(row.partialIdr)
        : 0;
    const realUsd = Math.max(0, roundUsd(row.realValueUSD ?? 0));
    const partialUsd = Math.max(0, roundUsd(row.partialUSD ?? 0));
    const hasPartial = exactPartialIdr > 0 || partialUsd > 0;
    const hasReal = exactRealIdr > 0 || realUsd > 0;
    const pullPartial =
      hasPartial && (row.usePartialAmount === true || !hasReal);

    const chosenExactIdr = pullPartial ? exactPartialIdr : exactRealIdr;
    const chosenFallbackUsd = pullPartial ? partialUsd : realUsd;
    const unitPriceUsd =
      chosenFallbackUsd > 0
        ? chosenFallbackUsd
        : chosenExactIdr > 0
          ? convertIdrToUsdExact(chosenExactIdr, fx)
          : 0;
    const unitPrice =
      currency === 'IDR'
        ? chosenExactIdr > 0
          ? chosenExactIdr
          : usdToIdr(unitPriceUsd, fx)
        : unitPriceUsd;

    const description = pullPartial
      ? `${cleanProduct} (Partial)`
      : cleanProduct;

    return {
      id: `ltk-ord-${row.id}-${idx}`,
      description,
      briefName: cleanClient
        ? `LTK Order · ${cleanClient}`
        : `LTK Order · ${cleanAccountName}`,
      qty: 1,
      unitPrice,
      unitPriceUsd,
      source: 'order',
      sourceRowId: row.id,
      clientName: cleanClient,
    };
  });

  const recipientName = uniqueClients.join(', ');
  const invoiceDate = firstRowDate ?? getTodayWibIso(params.now);
  const dueDate = addDaysIsoString(invoiceDate, 7);

  return {
    studioId: params.studioId,
    accountId: params.accountId,
    accountName: cleanAccountName,
    periodKey: params.periodKey,
    periodLabel,
    currency,
    fxRate: fx,
    recipientName,
    projectRef: `LTK · ${cleanAccountName} · ${periodLabel}`,
    invoiceDate,
    dueDate,
    items,
  };
}

export interface UnpaidLtkOrderLike {
  id: string;
  accountId: string;
  clientName?: string | null;
  product?: string | null;
  realValueUSD?: number;
  partialUSD?: number;
  realIdr?: number;
  partialIdr?: number;
  isTransferred?: boolean | null;
  paymentMethod?: string | null;
  status?: string | null;
}

export interface UnpaidLtkOrderItemSummary {
  id: string;
  clientName: string;
  product: string;
  accountName: string;
  amountIdr: number;
  amountUsd: number;
  status: string;
}

export interface UnpaidLtkOrdersSummary {
  count: number;
  totalIdr: number;
  totalUsd: number;
  items: UnpaidLtkOrderItemSummary[];
}

/**
 * Pure helper scanning all Order Progress rows belonging to LTK accounts in the active
 * studio & period where `!isTransferred` (`Belum Bayar`), returning exact IDR & USD totals
 * for syncing to `Posisi Kas & Ekuitas` (`Dana Tertahan / HOLD`).
 */
export function summarizeUnpaidLtkOrders(
  studioInput: {
    accounts: readonly LtkAccountLike[];
    orders: readonly UnpaidLtkOrderLike[];
  },
  fxRate: number = DEFAULT_FX_RATE
): UnpaidLtkOrdersSummary {
  const fx = resolveFxRate(fxRate);
  const ltkAccountById = new Map<string, LtkAccountLike>();
  for (const acc of studioInput.accounts ?? []) {
    if (acc?.id && isLtkAccount(acc)) {
      ltkAccountById.set(acc.id, acc);
    }
  }

  if (ltkAccountById.size === 0) {
    return { count: 0, totalIdr: 0, totalUsd: 0, items: [] };
  }

  const items: UnpaidLtkOrderItemSummary[] = [];

  for (const ord of studioInput.orders ?? []) {
    const matchedAcc = ltkAccountById.get(ord.accountId);
    if (!matchedAcc) continue;

    const statusLower = (ord.status ?? '').trim().toLowerCase();
    if (
      statusLower === 'canceled' ||
      statusLower === 'cancelled' ||
      statusLower === 'refunded' ||
      statusLower === 'batal'
    ) {
      continue;
    }

    if (resolveLtkRowTransferred(ord)) continue;

    const exactRealIdr =
      typeof ord.realIdr === 'number' &&
      Number.isFinite(ord.realIdr) &&
      ord.realIdr > 0
        ? roundIdr(ord.realIdr)
        : 0;
    const exactPartialIdr =
      typeof ord.partialIdr === 'number' &&
      Number.isFinite(ord.partialIdr) &&
      ord.partialIdr > 0
        ? roundIdr(ord.partialIdr)
        : 0;
    const realUsd = Math.max(0, roundUsd(ord.realValueUSD ?? 0));
    const partialUsd = Math.max(0, roundUsd(ord.partialUSD ?? 0));

    const amountIdr =
      exactRealIdr > 0
        ? exactRealIdr
        : realUsd > 0
          ? usdToIdr(realUsd, fx)
          : exactPartialIdr > 0
            ? exactPartialIdr
            : partialUsd > 0
              ? usdToIdr(partialUsd, fx)
              : 0;

    const amountUsd =
      exactRealIdr > 0
        ? convertIdrToUsdExact(exactRealIdr, fx)
        : realUsd > 0
          ? realUsd
          : amountIdr > 0
            ? convertIdrToUsdExact(amountIdr, fx)
            : 0;

    const rawAccName = (matchedAcc.name ?? 'LTK').trim();
    const cleanAccName = rawAccName.split('/')[0]?.trim() || rawAccName || 'LTK';

    items.push({
      id: ord.id,
      clientName: (ord.clientName ?? '').trim() || 'Klien LTK',
      product: (ord.product ?? '').trim() || 'Order LTK',
      accountName: cleanAccName,
      amountIdr,
      amountUsd,
      status: (ord.status ?? 'WIP').trim() || 'WIP',
    });
  }

  const totalIdr = items.reduce((sum, item) => sum + item.amountIdr, 0);
  const totalUsd =
    totalIdr > 0 ? convertIdrToUsdExact(totalIdr, fx) : 0;

  return {
    count: items.length,
    totalIdr,
    totalUsd,
    items,
  };
}

/**
 * Converts a line item price cleanly between USD and IDR using `fxRate`.
 */
export function convertInvoiceUnitPrice(
  amount: number,
  fromCurrency: 'USD' | 'IDR',
  toCurrency: 'USD' | 'IDR',
  fxRate: number = DEFAULT_FX_RATE
): number {
  if (fromCurrency === toCurrency) {
    return toCurrency === 'IDR' ? roundIdr(amount) : roundUsd(amount);
  }
  const fx = resolveFxRate(fxRate);
  if (toCurrency === 'IDR') {
    return usdToIdr(amount, fx);
  }
  return roundUsd(roundIdr(amount) / fx);
}

function getEffectiveViewerTier(viewer: Tier4InvoiceViewerLike): number {
  if (typeof viewer.tier === 'number' && Number.isFinite(viewer.tier)) {
    return viewer.tier;
  }
  if (
    typeof viewer.isCustomTier === 'number' &&
    Number.isFinite(viewer.isCustomTier)
  ) {
    return viewer.isCustomTier;
  }
  const roles = viewer.roles ?? (viewer.role ? [viewer.role] : []);
  if (roles.some((r) => ['Super Admin', 'Owner'].includes(r))) {
    return 1;
  }
  if (roles.includes('Kepala Unit')) return 2;
  if (
    roles.some((r) =>
      ['Koordinator', 'Secondline', 'Manajemen', 'Finance'].includes(r)
    )
  ) {
    return 3;
  }
  return 4;
}

export function viewerHasFinanceAccess(
  viewer: Tier4InvoiceViewerLike | null | undefined
): boolean {
  if (!viewer) return false;
  const finIds = viewer.finance_studio_ids ?? viewer.financeStudios ?? [];
  return Array.isArray(finIds) && finIds.filter((s) => Boolean(String(s ?? '').trim())).length > 0;
}

/**
 * Returns the subset of `studioAccounts` that are LTK accounts AND assigned to a Tier 4 viewer
 * (or all LTK accounts in `studioAccounts` for Tier 1–3).
 */
export function getViewerAccessibleLtkAccounts<T extends LtkAccountLike>(
  viewer: Tier4InvoiceViewerLike | null | undefined,
  studioAccounts: readonly T[]
): T[] {
  if (!viewer || !Array.isArray(studioAccounts) || studioAccounts.length === 0) {
    return [];
  }
  const ltkAccounts = studioAccounts.filter((acc) => isLtkAccount(acc));
  const tier = getEffectiveViewerTier(viewer);
  if (tier <= 3) return ltkAccounts;

  const assigned = (
    viewer.assigned_account_ids ??
    viewer.assignedAccounts ??
    []
  )
    .map((x) => String(x ?? '').trim().toLowerCase())
    .filter(Boolean);

  if (assigned.length === 0) return [];
  const assignedSet = new Set(assigned);

  return ltkAccounts.filter((acc) => {
    const idLow = (acc.id ?? '').trim().toLowerCase();
    const nameLow = (acc.name ?? '').trim().toLowerCase();
    return (
      (Boolean(idLow) && assignedSet.has(idLow)) ||
      (Boolean(nameLow) && assignedSet.has(nameLow))
    );
  });
}

/**
 * Returns true if `viewer` is a Tier 4 Admin who is permitted to open `/dashboard/finance/payslip`:
 * - Either has explicit `finance_studio_ids` (PIC Keuangan dual-role), OR
 * - Has at least one assigned account matching `isLtkAccount` (Invoice-Only Mode).
 */
export function canTier4UseInvoiceOnlyMode(
  viewer: Tier4InvoiceViewerLike | null | undefined,
  studioAccounts: readonly LtkAccountLike[]
): boolean {
  if (!viewer) return false;
  if (getEffectiveViewerTier(viewer) !== 4) return false;
  if (viewerHasFinanceAccess(viewer)) return true;
  return getViewerAccessibleLtkAccounts(viewer, studioAccounts).length > 0;
}

/**
 * Strictly determines whether the Payslip/Invoice page MUST lock into Invoice-Only Mode
 * (ZERO Slip Gaji Tim tab, ZERO FF payroll extraction, ZERO team salary data):
 * `true` ONLY when `viewer.tier === 4 && !hasFinanceAccess`.
 */
export function isTier4InvoiceOnlyMode(
  viewer: Tier4InvoiceViewerLike | null | undefined
): boolean {
  if (!viewer) return false;
  return getEffectiveViewerTier(viewer) === 4 && !viewerHasFinanceAccess(viewer);
}

/**
 * Invoice logo override for LTK invoices.
 * Graviora LTK - Admin 1 (`acc-graviora-ltk`) bills under the Synestra Studio logo.
 * Returns the studio whose logo to use, or `null` to keep the active studio's logo.
 */
export function resolveLtkInvoiceLogoStudio(
  studioId: string | null | undefined,
  account: { id?: string | null; name?: string | null } | null | undefined
): 'Synestra' | null {
  if ((studioId ?? '').trim().toLowerCase() !== 'graviora' || !account) return null;
  const id = (account.id ?? '').trim().toLowerCase();
  const name = (account.name ?? '').trim().toLowerCase();
  if (id === 'acc-graviora-ltk') return 'Synestra';
  if (/\bltk\b/.test(name) && /\badmin\s*1\b/.test(name)) return 'Synestra';
  return null;
}
