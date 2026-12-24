'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BufferedNumberInput,
  BufferedTextInput,
} from '@/components/ui/buffered-input';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  useWorkspaceStore,
  STUDIO_ID_TO_SLUG,
  OUTSOURCE_FOCUS_AREAS,
  OUTSOURCE_PROGRESS_STATUSES,
  InboxProgressEntry,
  InboxEntryStatus,
  DailyPaymentMethod,
  OrderProgressEntry,
  OrderExecutorType,
  OrderEntryStatus,
  OutsourceEntry,
  OutsourceFreelancerSlot,
  OutsourceSlotProgress,
  FreelancerRecord,
  FreelanceCategory,
  AdminPerformanceTarget,
  ArtistPerformanceTarget,
  OvertimeEntry,
  MarketPlatform,
  computeAccountOrderCounter,
  computeOutsourceBudgetMetrics,
  computeOutsourceSummary,
  computeZeroRefPerformance,
  fetchStudioExtrasFromServer,
  filterAccountsForViewer,
  flushPendingSupabaseSync,
  getAccountMonthlyUsd,
  getNormalizedOutsourceFreelancers,
  getSafeStudioMonthlyRecord,
  getStudioLogoUrl,
  getViewerTier,
  isFiverrPlatform,
  saveStudioExtrasToServer,
  formatIDR,
  formatUSD,
  safeUSD,
  safeIDR,
  type StudioExtrasPayload,
} from '@/lib/workspace-store';
import { ReportExportBar, type DocSectionSpec } from '@/components/report-export-bar';
import { sanitizeExportFileSegment } from '@/lib/visual-export-data';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import {
  calculateNetWithCustomFee,
  calculateOrderFinancials,
  calculateOutsourceGuardrail,
  calculateOvertimeTotal,
  calculateTargetProgressPct,
  convertIdrToUsdExact,
  summarizeLtkOrdersIdr,
  isCarryOverOrderRow,
  getDefaultPaymentRailForPlatform,
  getPaymentRailOptionsForPlatform,
  getPlatformFeeSpec,
  idrToUsd,
  INBOX_FEE_CUT_OPTIONS,
  normalizePaymentRailLabel,
  normalizePlatformDisplay,
  resolveFxRate,
  roundUsd,
  sortInboxEntriesByWeekAsc,
  usdToIdr,
} from '@/lib/finance-engine';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import { isMemberOfStudio } from '@/lib/rbac-scope';
import {
  addFocusTagToPalette,
  filterFreelancersForVisibleAccounts,
  groupFreelancersByVisibleAccounts,
  normalizeFocusTagList,
  removeFocusTagFromPalette,
  resolveStudioFocusTagPalette,
  type ScopedFreelancerLike,
} from '@/lib/freelance-utils';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import {
  computeAdminSharePercentages,
  filterGroupedAdminTargetsForViewer,
  groupAdminTargetsByPerson,
  resolveTargetForAccountView,
  sumUniqueAdminTargets,
  updateAdminPersonTarget,
  type GroupedAdminTargetRow,
} from '@/lib/admin-target-sync';
import { UserAvatar } from '@/components/user-avatar';
import { buildDailySheetExportSlides } from '@/lib/executive-report-engine';
import {
  buildInvoiceDraftFromDailyRows,
  isLtkAccount,
  PENDING_LTK_INVOICE_DRAFT_KEY,
  resolveLtkRowTransferred,
} from '@/lib/ltk-invoice-utils';
import { extractCarryOverOriginPeriod } from '@/lib/daily-carryover';
import {
  computeOutsourceBudgetPedoman,
  DEFAULT_OUTSOURCE_DEADLINE,
  deriveOutsourceProjectFlags,
  doesOutsourceEntryHaveUnpaidArtist,
  formatOutsourceHeaderLabel,
  getDefaultBriefDateForPeriod,
  getTodayWibIsoDate,
  matchesAccountIdentity,
  ORDER_SORT_STORAGE_KEY,
  OUTSOURCE_SORT_STORAGE_KEY,
  resolveOutsourceActiveAccount,
  resolveOutsourceSlotIsDone,
  resolveOutsourceSlotIsPaid,
  sortDailyRowsByDate,
  type DailyDateSortDirection,
} from '@/lib/outsource-utils';
import { getPreviousPeriodKey } from '@/lib/ff-utils';
import {
  formatPeriodKeyToIndonesianLabel,
  formatShortPeriodPillLabel,
} from '@/lib/period-utils';

type DailySubTab = 'inbox_orders' | 'outsource' | 'freelance' | 'performance';

/**
 * Strips handler / admin names from account labels:
 * - "Contoh / AdminA" -> "Contoh"
 * - "Akun / Handler (DisplayName)" -> "DisplayName"
 */
function cleanAccountName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Akun';
  const parenAfterSlash = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (parenAfterSlash && parenAfterSlash[1]?.trim()) {
    return parenAfterSlash[1].trim();
  }
  const beforeSlash = trimmed.split('/')[0]?.trim();
  return beforeSlash || trimmed;
}

/** Formats integer IDR digits with Indonesian dot thousand separators (e.g. 1.650.000). */
function formatIdrDigits(value: number): string {
  return formatIdrInput(value);
}

/** Parses formatted IDR string (e.g. "1.650.000" or "1.650.000,00") back to non-negative integer. */
function parseIdrDigits(raw: string): number {
  return parseIdrInput(raw);
}

const ACCOUNT_CHART_PALETTE = [
  'var(--sw-chart-primary)',
  'var(--sw-chart-secondary)',
  '#6B8E7A',
  '#C99E7A',
  '#6C7AA1',
  '#A56C7A',
];

const INBOX_STATUSES: readonly InboxEntryStatus[] = [
  'Place Order',
  'Partial',
  'Ongoing',
  'Ghosting',
  'Cancelled',
];

const PAYMENT_METHODS: readonly DailyPaymentMethod[] = [
  'VGen Payments',
  'Paypal',
  'Stripe',
];

const ORDER_EXECUTORS: readonly OrderExecutorType[] = [
  'Team',
  'Freelance Dalam',
  'Freelance Luar',
];

const ORDER_STATUSES: readonly OrderEntryStatus[] = [
  'WIP',
  'Revision',
  'Waitlist',
  'Done',
];

function resolveInboxFeeSpec(
  platform?: MarketPlatform | string,
  paymentMethod?: DailyPaymentMethod,
  feePct?: number
): { multiplier: number; feePercent: number; badge: string } {
  const spec = getPlatformFeeSpec(platform, paymentMethod);
  const pct =
    feePct !== undefined && Number.isFinite(feePct) ? feePct : spec.feePercent;
  return {
    multiplier: 1 - pct / 100,
    feePercent: pct,
    badge: feePct !== undefined ? `-${pct}% ${spec.platform}` : spec.badge,
  };
}

function calcNetAfterFee(
  agreedUSD: number,
  platform?: MarketPlatform | string,
  paymentMethod?: DailyPaymentMethod,
  feePct?: number
): number {
  if (feePct !== undefined && Number.isFinite(feePct)) {
    return calculateNetWithCustomFee(agreedUSD, feePct);
  }
  return calculateOrderFinancials({
    platform,
    agreedUsd: agreedUSD,
    paymentMethod,
  }).netRealUsd;
}

function buildRailOptionsForRow(
  platform?: string | null,
  currentMethod?: string | null
): string[] {
  const base = [...getPaymentRailOptionsForPlatform(platform)];
  const currentNorm = normalizePaymentRailLabel(currentMethod, platform);
  if (currentMethod && !base.includes(currentMethod) && !base.includes(currentNorm)) {
    base.push(currentMethod);
  }
  return base;
}

const STALE_SEED_INBOX_PAIRS: Record<string, { agreed: number; real: number }> = {
  'AetherVT (EN Debut)': { agreed: 680, real: 650 },
  Kurogane_Ch: { agreed: 320, real: 310 },
  LumineStar: { agreed: 540, real: 520 },
  'Valkyrie Noctis': { agreed: 280, real: 280 },
  Sora_VT: { agreed: 220, real: 0 },
};

function generateUniqueEntryUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const hex = () =>
    Math.floor((1 + Math.random()) * 0x10000)
      .toString(16)
      .slice(1);
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${(
    8 + Math.floor(Math.random() * 4)
  ).toString(16)}${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function isStaleSeedInboxEntry(entry: InboxProgressEntry): boolean {
  const pair = STALE_SEED_INBOX_PAIRS[entry.clientName];
  return Boolean(
    pair &&
      entry.agreedValueUSD === pair.agreed &&
      entry.realValueUSD === pair.real &&
      /^inb-[a-z0-9-]+-[1-5]$/.test(entry.id)
  );
}

interface InboxProgressRowProps {
  inb: InboxProgressEntry;
  rowPlatform?: string;
  isLtkMode?: boolean;
  fxRate?: number;
  visibleAccounts: ReadonlyArray<{ id: string; name: string; platform: string }>;
  disabled: boolean;
  onPatch: (id: string, patch: Partial<InboxProgressEntry>) => void;
  onDelete: (id: string) => void;
  onCreateLtkInvoice?: (inb: InboxProgressEntry) => void;
}

const InboxProgressRow = memo(function InboxProgressRow({
  inb,
  rowPlatform,
  isLtkMode = false,
  fxRate = 17000,
  visibleAccounts,
  disabled,
  onPatch,
  onDelete,
  onCreateLtkInvoice,
}: InboxProgressRowProps) {
  const feeSpec = resolveInboxFeeSpec(rowPlatform, inb.paymentMethod, inb.feePct);
  const activeFeePct = inb.feePct ?? feeSpec.feePercent;
  const railOptions = buildRailOptionsForRow(rowPlatform, inb.paymentMethod);
  const normalizedCurrentPay = railOptions.includes(inb.paymentMethod)
    ? inb.paymentMethod
    : normalizePaymentRailLabel(inb.paymentMethod, rowPlatform);
  const fx = resolveFxRate(fxRate);
  const exactAgreedIdr =
    inb.agreedIdr && inb.agreedIdr > 0
      ? inb.agreedIdr
      : usdToIdr(inb.agreedValueUSD, fx);
  const isLtkTransferred = resolveLtkRowTransferred(inb);

  return (
    <tr className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors">
      <td className="py-2.5 px-3.5 text-[11px] whitespace-nowrap space-y-1">
        <div className="flex items-center gap-1.5">
          <select
            disabled={disabled}
            value={inb.week}
            aria-label="Week Inbox"
            onChange={(e) => {
              onPatch(inb.id, {
                week: Number(e.target.value) as 1 | 2 | 3 | 4,
              });
              void flushPendingSupabaseSync();
            }}
            className="rounded-full bg-zinc-900/5 dark:bg-white/10 px-2 py-0.5 font-semibold text-[11px] focus:outline-none disabled:opacity-60 cursor-pointer"
          >
            <option value={1} className="bg-white dark:bg-[#161419]">W1</option>
            <option value={2} className="bg-white dark:bg-[#161419]">W2</option>
            <option value={3} className="bg-white dark:bg-[#161419]">W3</option>
            <option value={4} className="bg-white dark:bg-[#161419]">W4</option>
          </select>
          <span className="text-zinc-500 dark:text-zinc-400 tabular-nums">
            {inb.date}
          </span>
        </div>
        <select
          disabled={disabled}
          value={inb.accountId}
          aria-label="Akun Inbox"
          onChange={(e) => {
            const nextAccId = e.target.value;
            const nextAcc = visibleAccounts.find((a) => a.id === nextAccId);
            const nextRail = getDefaultPaymentRailForPlatform(nextAcc?.platform);
            onPatch(inb.id, {
              accountId: nextAccId,
              paymentMethod: nextRail,
              realValueUSD: calcNetAfterFee(
                inb.agreedValueUSD,
                nextAcc?.platform,
                nextRail,
                inb.feePct
              ),
            });
            void flushPendingSupabaseSync();
          }}
          className="bg-transparent text-[10px] font-medium text-zinc-500 dark:text-zinc-400 focus:outline-none disabled:opacity-60"
        >
          {visibleAccounts.map((acc) => (
            <option
              key={acc.id}
              value={acc.id}
              className="bg-white dark:bg-[#161419]"
            >
              {cleanAccountName(acc.name)} · {normalizePlatformDisplay(acc.platform)}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2.5 px-3">
        <BufferedTextInput
          disabled={disabled}
          value={inb.clientName}
          onCommit={(nextVal) => onPatch(inb.id, { clientName: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          className="w-full bg-transparent font-medium text-zinc-900 dark:text-zinc-100 focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1.5 py-0.5 focus:outline-none disabled:opacity-60"
        />
      </td>
      <td className="py-2.5 px-3">
        <BufferedTextInput
          disabled={disabled}
          value={inb.product}
          onCommit={(nextVal) => onPatch(inb.id, { product: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          className="w-full bg-transparent text-zinc-600 dark:text-zinc-300 focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1.5 py-0.5 focus:outline-none disabled:opacity-60"
        />
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums">
        {isLtkMode ? (
          <div className="flex flex-col items-end gap-0.5">
            <div className="inline-flex items-center justify-end gap-1 rounded border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-1.5 py-0.5">
              <span className="text-[10px] font-medium text-zinc-400">Rp</span>
              <BufferedTextInput
                inputMode="numeric"
                disabled={disabled}
                value={exactAgreedIdr > 0 ? formatIdrInput(exactAgreedIdr) : ''}
                onCommit={(nextVal) => {
                  const nextIdr = parseIdrInput(nextVal);
                  const nextUsd = convertIdrToUsdExact(nextIdr, fx);
                  onPatch(inb.id, {
                    agreedIdr: nextIdr,
                    agreedValueUSD: nextUsd,
                    realValueUSD: nextUsd,
                    feePct: 0,
                  });
                }}
                onBlurAfterCommit={() => void flushPendingSupabaseSync()}
                placeholder="0"
                className="w-24 bg-transparent text-right text-xs font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
              />
            </div>
            <span className="text-[10px] text-zinc-400 tabular-nums">
              &asymp; {formatUSD(inb.agreedValueUSD)}
            </span>
          </div>
        ) : (
          <BufferedNumberInput
            step="any"
            disabled={disabled}
            value={inb.agreedValueUSD}
            parseValue={safeUSD}
            onCommit={(nextAgreed) =>
              onPatch(inb.id, {
                agreedValueUSD: nextAgreed,
                realValueUSD: calcNetAfterFee(
                  nextAgreed,
                  rowPlatform,
                  inb.paymentMethod,
                  inb.feePct
                ),
              })
            }
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            className="w-16 bg-transparent text-right focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 py-0.5 focus:outline-none disabled:opacity-60"
          />
        )}
      </td>
      <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
        {isLtkMode ? (
          <div className="flex flex-col items-end gap-0.5">
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {formatIDR(exactAgreedIdr)}
            </span>
            <span className="text-[10px] font-normal text-zinc-400">
              &asymp; {formatUSD(inb.agreedValueUSD)}
            </span>
            <span className="rounded-full bg-[#7CA982]/15 border border-[#7CA982]/30 px-1.5 py-0 text-[9.5px] font-semibold text-[#4E7A56] dark:text-[#86BA90] whitespace-nowrap">
              0% · Tanpa Fee LTK
            </span>
          </div>
        ) : (
          <div className="flex flex-col items-end gap-0.5">
            <BufferedNumberInput
              step="any"
              disabled={disabled}
              value={inb.realValueUSD}
              parseValue={safeUSD}
              onCommit={(nextReal) => onPatch(inb.id, { realValueUSD: nextReal })}
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              className="w-16 bg-transparent text-right focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 py-0.5 focus:outline-none disabled:opacity-60"
            />
            <select
              disabled={disabled}
              aria-label={`Potongan % Cut ${inb.clientName}`}
              value={activeFeePct}
              onChange={(e) => {
                const nextPct = Number(e.target.value);
                onPatch(inb.id, {
                  feePct: nextPct,
                  realValueUSD: calculateNetWithCustomFee(
                    inb.agreedValueUSD,
                    nextPct
                  ),
                });
                void flushPendingSupabaseSync();
              }}
              className="rounded-full bg-zinc-500/10 border border-zinc-500/20 px-1.5 py-0 text-[9.5px] font-semibold text-zinc-600 dark:text-zinc-300 focus:outline-none focus:border-[#845E7D] cursor-pointer disabled:opacity-60"
            >
              {!INBOX_FEE_CUT_OPTIONS.includes(activeFeePct as (typeof INBOX_FEE_CUT_OPTIONS)[number]) && (
                <option value={activeFeePct} className="bg-white dark:bg-[#161419]">
                  -{activeFeePct}%
                </option>
              )}
              {INBOX_FEE_CUT_OPTIONS.map((pct) => (
                <option
                  key={pct}
                  value={pct}
                  className="bg-white dark:bg-[#161419]"
                >
                  -{pct}%
                </option>
              ))}
            </select>
          </div>
        )}
      </td>
      <td className="py-2.5 px-3">
        <select
          disabled={disabled}
          value={inb.status}
          onChange={(e) => {
            onPatch(inb.id, {
              status: e.target.value as InboxEntryStatus,
            });
            void flushPendingSupabaseSync();
          }}
          className={`rounded-full text-[11px] font-semibold px-2.5 py-0.5 focus:outline-none disabled:opacity-60 ${
            inb.status === 'Place Order'
              ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
              : inb.status === 'Partial'
                ? 'bg-[#5C7FA3]/15 text-[#3F6285] dark:text-[#93B8DC] ring-1 ring-inset ring-[#5C7FA3]/30'
                : inb.status === 'Ongoing'
                  ? 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0]'
                  : inb.status === 'Cancelled'
                    ? 'bg-[#B56565]/15 text-[#9C4A4A] dark:text-[#D48A8A]'
                    : 'bg-[#D4B499]/18 text-[#967052] dark:text-[#D4B499]'
          }`}
        >
          {INBOX_STATUSES.map((st) => (
            <option
              key={st}
              value={st}
              className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
            >
              {st}
            </option>
          ))}
        </select>
      </td>
      <td className="py-2.5 px-3 text-[11px]">
        {isLtkMode ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const nextPaid = !isLtkTransferred;
              onPatch(inb.id, {
                isTransferred: nextPaid,
                paymentMethod: nextPaid ? 'Sudah Bayar' : 'Belum Bayar',
              });
              void flushPendingSupabaseSync();
            }}
            title="Klik untuk ubah status transfer LTK"
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors whitespace-nowrap disabled:opacity-60 ${
              isLtkTransferred
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                : 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            {isLtkTransferred ? '✓ Sudah Bayar' : '⏳ Belum Bayar'}
          </button>
        ) : (
          <select
            disabled={disabled}
            value={normalizedCurrentPay}
            onChange={(e) => {
              const nextPay = e.target.value as DailyPaymentMethod;
              onPatch(inb.id, {
                paymentMethod: nextPay,
                realValueUSD: calcNetAfterFee(
                  inb.agreedValueUSD,
                  rowPlatform,
                  nextPay,
                  inb.feePct
                ),
              });
              void flushPendingSupabaseSync();
            }}
            className="bg-transparent text-zinc-600 dark:text-zinc-300 focus:outline-none disabled:opacity-60"
          >
            {railOptions.map((pm) => (
              <option
                key={pm}
                value={pm}
                className="bg-white dark:bg-[#161419]"
              >
                {pm}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="py-2.5 px-2 text-center">
        <div className="inline-flex items-center justify-center gap-1">
          {onCreateLtkInvoice && (
            <button
              type="button"
              onClick={() => onCreateLtkInvoice(inb)}
              title={`Buat Invoice LTK untuk ${inb.clientName || 'klien ini'}`}
              className="rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2 py-0.5 text-[10px] font-semibold text-[#6D4764] dark:text-[#DFC1D9] hover:bg-[#845E7D] hover:text-white transition-colors whitespace-nowrap"
            >
              Invoice
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDelete(inb.id)}
            className="text-zinc-400 hover:text-red-500 text-sm disabled:opacity-30 disabled:pointer-events-none"
          >
            &times;
          </button>
        </div>
      </td>
    </tr>
  );
});

interface OrderProgressRowProps {
  ord: OrderProgressEntry;
  rowPlatform?: string;
  isLtkMode?: boolean;
  fxRate?: number;
  disabled: boolean;
  onPatch: (id: string, patch: Partial<OrderProgressEntry>) => void;
  onDelete: (id: string) => void;
  onCreateLtkInvoice?: (ord: OrderProgressEntry) => void;
}

const OrderProgressRow = memo(function OrderProgressRow({
  ord,
  rowPlatform,
  isLtkMode = false,
  fxRate = 17000,
  disabled,
  onPatch,
  onDelete,
  onCreateLtkInvoice,
}: OrderProgressRowProps) {
  const [revealTalent2, setRevealTalent2] = useState(() =>
    Boolean(ord.talent2?.trim())
  );
  const [revealTalent3, setRevealTalent3] = useState(() =>
    Boolean(ord.talent3?.trim())
  );
  const showTalent2 = revealTalent2 || Boolean(ord.talent2?.trim());
  const showTalent3 = revealTalent3 || Boolean(ord.talent3?.trim());
  const carryOverOrigin = extractCarryOverOriginPeriod(ord.notes);
  const railOptions = buildRailOptionsForRow(rowPlatform, ord.paymentMethod);
  const normalizedPay = railOptions.includes(ord.paymentMethod)
    ? ord.paymentMethod
    : normalizePaymentRailLabel(ord.paymentMethod, rowPlatform);
  const fx = resolveFxRate(fxRate);
  const exactRealIdr =
    ord.realIdr && ord.realIdr > 0
      ? ord.realIdr
      : usdToIdr(ord.realValueUSD, fx);
  const exactPartialIdr =
    ord.partialIdr && ord.partialIdr > 0
      ? ord.partialIdr
      : usdToIdr(ord.partialUSD, fx);
  const isLtkTransferred = resolveLtkRowTransferred(ord);
  return (
    <tr
      className={`transition-colors ${
        ord.isDone
          ? 'bg-[#7CA982]/[0.06] hover:bg-[#7CA982]/[0.1]'
          : 'hover:bg-white/70 dark:hover:bg-[#1C1920]'
      }`}
    >
      <td className="py-2.5 px-3.5 min-w-[185px] max-w-[260px]">
        <BufferedTextInput
          disabled={disabled}
          value={ord.clientName}
          onCommit={(nextVal) => onPatch(ord.id, { clientName: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          placeholder="Nama client"
          className="w-full min-w-[140px] bg-transparent font-medium text-zinc-900 dark:text-zinc-100 focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 focus:outline-none disabled:opacity-60"
        />
        <BufferedTextInput
          disabled={disabled}
          value={ord.product}
          onCommit={(nextVal) => onPatch(ord.id, { product: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          placeholder="Item / Produk"
          className="w-full min-w-[140px] bg-transparent text-[11px] text-zinc-500 dark:text-zinc-400 focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 focus:outline-none disabled:opacity-60"
        />
        {carryOverOrigin && (
          <div className="mt-1 flex items-center px-1">
            <span
              title={`Order carry-over dari periode ${carryOverOrigin}`}
              className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-[#845E7D]/30 bg-[#845E7D]/12 px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]"
            >
              Carry-Over {carryOverOrigin}
            </span>
          </div>
        )}
      </td>

      <td className="py-2.5 px-2.5">
        <select
          disabled={disabled}
          value={ord.executorType}
          onChange={(e) => {
            onPatch(ord.id, {
              executorType: e.target.value as OrderExecutorType,
            });
            void flushPendingSupabaseSync();
          }}
          className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
        >
          {ORDER_EXECUTORS.map((ex) => (
            <option key={ex} value={ex}>
              {ex}
            </option>
          ))}
        </select>
      </td>

      <td className="py-2.5 px-2.5">
        <div className="space-y-1">
          <BufferedTextInput
            list="santer-talent-list"
            disabled={disabled}
            value={ord.talent1}
            onCommit={(nextVal) => onPatch(ord.id, { talent1: nextVal })}
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            placeholder="Talent 1"
            className="w-28 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-0.5 text-[11px] font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
          />
          {showTalent2 ? (
            <div className="flex items-center gap-1">
              <BufferedTextInput
                list="santer-talent-list"
                disabled={disabled}
                value={ord.talent2}
                onCommit={(nextVal) => onPatch(ord.id, { talent2: nextVal })}
                onBlurAfterCommit={() => void flushPendingSupabaseSync()}
                placeholder="Talent 2"
                className="w-28 rounded-lg border border-zinc-200/60 dark:border-white/[0.06] bg-white/50 dark:bg-zinc-800/50 px-2 py-0.5 text-[10px] text-zinc-700 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
              />
              {!disabled && (
                <button
                  type="button"
                  title="Hapus Talent 2"
                  onClick={() => {
                    const nextT2 = (ord.talent3 ?? '').trim();
                    onPatch(ord.id, { talent2: nextT2, talent3: '' });
                    setRevealTalent2(Boolean(nextT2));
                    setRevealTalent3(false);
                    void flushPendingSupabaseSync();
                  }}
                  className="text-[11px] leading-none text-zinc-400 hover:text-red-500 px-0.5"
                >
                  &times;
                </button>
              )}
            </div>
          ) : (
            !disabled && (
              <button
                type="button"
                onClick={() => setRevealTalent2(true)}
                className="block rounded-md border border-dashed border-zinc-300/80 dark:border-white/15 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400 hover:border-[#845E7D] hover:text-[#845E7D] dark:hover:text-[#DFC5DA] transition-colors"
              >
                + Talent 2
              </button>
            )
          )}
          {showTalent2 &&
            (showTalent3 ? (
              <div className="flex items-center gap-1">
                <BufferedTextInput
                  list="santer-talent-list"
                  disabled={disabled}
                  value={ord.talent3 ?? ''}
                  onCommit={(nextVal) => onPatch(ord.id, { talent3: nextVal })}
                  onBlurAfterCommit={() => void flushPendingSupabaseSync()}
                  placeholder="Talent 3"
                  className="w-28 rounded-lg border border-zinc-200/60 dark:border-white/[0.06] bg-white/50 dark:bg-zinc-800/50 px-2 py-0.5 text-[10px] text-zinc-700 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
                />
                {!disabled && (
                  <button
                    type="button"
                    title="Hapus Talent 3"
                    onClick={() => {
                      onPatch(ord.id, { talent3: '' });
                      setRevealTalent3(false);
                      void flushPendingSupabaseSync();
                    }}
                    className="text-[11px] leading-none text-zinc-400 hover:text-red-500 px-0.5"
                  >
                    &times;
                  </button>
                )}
              </div>
            ) : (
              !disabled && (
                <button
                  type="button"
                  onClick={() => setRevealTalent3(true)}
                  className="block rounded-md border border-dashed border-zinc-300/80 dark:border-white/15 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400 hover:border-[#845E7D] hover:text-[#845E7D] dark:hover:text-[#DFC5DA] transition-colors"
                >
                  + Talent 3
                </button>
              )
            ))}
        </div>
      </td>

      <td className="py-2.5 px-2.5 text-[11px] tabular-nums">
        <div className="text-zinc-500 dark:text-zinc-400">
          {ord.orderInDate}
        </div>
        <BufferedTextInput
          type="date"
          disabled={disabled}
          value={ord.deadlineDate}
          onCommit={(nextVal) => onPatch(ord.id, { deadlineDate: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          className="bg-transparent font-medium text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
        />
      </td>

      <td className="py-2.5 px-2.5 text-right font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
        {isLtkMode ? (
          <div className="flex flex-col items-end gap-0.5">
            <div className="inline-flex items-center justify-end gap-1 rounded border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-1.5 py-0.5">
              <span className="text-[10px] font-medium text-zinc-400">Rp</span>
              <BufferedTextInput
                inputMode="numeric"
                disabled={disabled}
                value={exactRealIdr > 0 ? formatIdrInput(exactRealIdr) : ''}
                onCommit={(nextVal) => {
                  const nextIdr = parseIdrInput(nextVal);
                  const nextUsd = convertIdrToUsdExact(nextIdr, fx);
                  onPatch(ord.id, {
                    realIdr: nextIdr,
                    realValueUSD: nextUsd,
                    agreedValueUSD: nextUsd,
                  });
                }}
                onBlurAfterCommit={() => void flushPendingSupabaseSync()}
                placeholder="0"
                className="w-24 bg-transparent text-right text-xs font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
              />
            </div>
            <span className="text-[10px] font-normal text-zinc-400 tabular-nums">
              &asymp; {formatUSD(ord.realValueUSD)}
            </span>
          </div>
        ) : (
          <BufferedNumberInput
            step="any"
            disabled={disabled}
            value={ord.realValueUSD}
            parseValue={safeUSD}
            onCommit={(nextVal) => onPatch(ord.id, { realValueUSD: nextVal })}
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            className="w-16 bg-transparent text-right focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 focus:outline-none disabled:opacity-60"
          />
        )}
      </td>

      <td className="py-2.5 px-2.5 text-center">
        <select
          disabled={disabled}
          value={ord.status}
          onChange={(e) => {
            onPatch(ord.id, {
              status: e.target.value as OrderEntryStatus,
            });
            void flushPendingSupabaseSync();
          }}
          className={`rounded-full text-[11px] font-semibold px-2.5 py-0.5 focus:outline-none disabled:opacity-60 ${
            ord.status === 'Done'
              ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
              : ord.status === 'WIP'
                ? 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0]'
                : ord.status === 'Revision'
                  ? 'bg-[#D4B499]/18 text-[#967052] dark:text-[#D4B499]'
                  : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
          }`}
        >
          {ORDER_STATUSES.map((st) => (
            <option
              key={st}
              value={st}
              className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
            >
              {st}
            </option>
          ))}
        </select>
      </td>

      <td className="py-2.5 px-2 text-center">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onPatch(ord.id, { isDone: !ord.isDone });
            void flushPendingSupabaseSync();
          }}
          className={`rounded-full text-[11px] font-semibold px-2.5 py-0.5 transition-colors disabled:opacity-60 ${
            ord.isDone
              ? 'bg-[#7CA982]/20 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/30'
              : 'bg-zinc-900/5 dark:bg-white/10 text-zinc-500 dark:text-zinc-400'
          }`}
        >
          {ord.isDone ? '✓' : '—'}
        </button>
      </td>

      <td className="py-2.5 px-2.5 text-right tabular-nums text-zinc-600 dark:text-zinc-300">
        {isLtkMode ? (
          <div className="flex flex-col items-end gap-0.5">
            <div className="inline-flex items-center justify-end gap-1 rounded border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-1.5 py-0.5">
              <span className="text-[10px] font-medium text-zinc-400">Rp</span>
              <BufferedTextInput
                inputMode="numeric"
                disabled={disabled}
                value={exactPartialIdr > 0 ? formatIdrInput(exactPartialIdr) : ''}
                onCommit={(nextVal) => {
                  const nextIdr = parseIdrInput(nextVal);
                  const nextUsd = convertIdrToUsdExact(nextIdr, fx);
                  onPatch(ord.id, {
                    partialIdr: nextIdr,
                    partialUSD: nextUsd,
                  });
                }}
                onBlurAfterCommit={() => void flushPendingSupabaseSync()}
                placeholder="0"
                className="w-20 bg-transparent text-right text-xs text-zinc-700 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
              />
            </div>
            <span className="text-[10px] text-zinc-400 tabular-nums">
              &asymp; {formatUSD(ord.partialUSD)}
            </span>
          </div>
        ) : (
          <BufferedNumberInput
            step="any"
            disabled={disabled}
            value={ord.partialUSD}
            parseValue={safeUSD}
            onCommit={(nextVal) => onPatch(ord.id, { partialUSD: nextVal })}
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            className="w-14 bg-transparent text-right focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 focus:outline-none disabled:opacity-60"
          />
        )}
      </td>

      <td className="py-2.5 px-2.5 text-right tabular-nums text-[#4E7A56] dark:text-[#5E9E7E] font-semibold">
        <BufferedNumberInput
          step="any"
          disabled={disabled}
          value={ord.boostTipUSD}
          parseValue={safeUSD}
          onCommit={(nextVal) => onPatch(ord.id, { boostTipUSD: nextVal })}
          onBlurAfterCommit={() => void flushPendingSupabaseSync()}
          className="w-14 bg-transparent text-right focus:bg-white/80 dark:focus:bg-[#1C1920] rounded px-1 focus:outline-none disabled:opacity-60"
        />
      </td>

      <td className="py-2.5 px-2.5 text-[11px]">
        {isLtkMode ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const nextPaid = !isLtkTransferred;
              onPatch(ord.id, {
                isTransferred: nextPaid,
                paymentMethod: nextPaid ? 'Sudah Bayar' : 'Belum Bayar',
              });
              void flushPendingSupabaseSync();
            }}
            title="Klik untuk ubah status transfer LTK (Belum Bayar / Sudah Bayar)"
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors whitespace-nowrap disabled:opacity-60 ${
              isLtkTransferred
                ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                : 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            {isLtkTransferred ? '✓ Sudah Bayar' : '⏳ Belum Bayar'}
          </button>
        ) : (
          <select
            disabled={disabled}
            value={normalizedPay}
            onChange={(e) => {
              onPatch(ord.id, {
                paymentMethod: e.target.value as DailyPaymentMethod,
              });
              void flushPendingSupabaseSync();
            }}
            className="bg-transparent text-zinc-600 dark:text-zinc-300 focus:outline-none disabled:opacity-60"
          >
            {railOptions.map((pm) => (
              <option
                key={pm}
                value={pm}
                className="bg-white dark:bg-[#161419]"
              >
                {pm}
              </option>
            ))}
          </select>
        )}
      </td>

      <td className="py-2.5 px-2 text-center">
        <div className="inline-flex items-center justify-center gap-1">
          {onCreateLtkInvoice && (
            <button
              type="button"
              onClick={() => onCreateLtkInvoice(ord)}
              title={`Buat Invoice LTK untuk ${ord.clientName || 'order ini'}`}
              className="rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2 py-0.5 text-[10px] font-semibold text-[#6D4764] dark:text-[#DFC1D9] hover:bg-[#845E7D] hover:text-white transition-colors whitespace-nowrap"
            >
              Invoice
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onDelete(ord.id)}
            className="text-zinc-400 hover:text-red-500 text-sm disabled:opacity-30 disabled:pointer-events-none"
          >
            &times;
          </button>
        </div>
      </td>
    </tr>
  );
});

export default function DailySheetAdminPage() {
  const router = useRouter();
  const {
    store,
    hydrated,
    isAuthHydrated,
    liveHydrated,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    isTier4Admin,
    setActiveStudio,
    ensureModuleLoaded,
    refreshDailyPeriod,
    updateStudioInboxEntries,
    updateStudioOrderEntries,
    updateStudioOutsourceEntries,
    updateFreelancers,
    addFreelanceGroup,
    updateStudioAdminPerformance,
    updateStudioArtistPerformance,
    updateStudioOvertimeEntries,
    updateStudioMonthlyTarget,
    updateStudioTargetUsd,
    createStudioAccountLive,
    updateStudioAccountLive,
    deleteStudioAccountLive,
    syncStudioAccountsFromApi,
    applyStudioExtrasToStore,
    canAccessStudio,
    canAccessRoute,
  } = useWorkspaceStore();

  const reportContainerRef = useRef<HTMLDivElement>(null);
  const studioId = store.activeStudio;
  // Graviora: LTK figures shown as Earning (all LTK orders), not Omzet.
  const isGravioraStudio = (studioId ?? '').trim().toLowerCase() === 'graviora';
  const activeMonth = store.activeMonth;
  const periodPrefix = activePeriodKey || '2026-10';
  const fxRate = resolveFxRate(store.fxRate);
  const record = getSafeStudioMonthlyRecord(store, activeMonth, studioId);

  const previousPeriodKey = useMemo(
    () => getPreviousPeriodKey(periodPrefix),
    [periodPrefix]
  );
  const previousPeriodLabel = useMemo(
    () =>
      previousPeriodKey
        ? formatPeriodKeyToIndonesianLabel(previousPeriodKey)
        : '',
    [previousPeriodKey]
  );
  const previousPeriodShortLabel = useMemo(
    () =>
      previousPeriodLabel
        ? formatShortPeriodPillLabel(previousPeriodLabel)
        : '',
    [previousPeriodLabel]
  );

  const { isBusy: isPullingCarryOver, runLocked: runCarryOverLocked } =
    useSubmitLock();
  const [carryOverToast, setCarryOverToast] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [dailyLoadedPeriodKey, setDailyLoadedPeriodKey] = useState<string>('');
  const autoCarryOverAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setCarryOverToast(null);
  }, [studioId, periodPrefix]);

  const handlePullCarryOver = useCallback(() => {
    if (isPeriodLockedForCurrentUser || !previousPeriodKey) return;
    void runCarryOverLocked(async () => {
      setCarryOverToast(null);
      try {
        await flushPendingSupabaseSync();
        const res = await fetch('/api/daily/carry-over', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetPeriodKey: periodPrefix,
            studioId: STUDIO_ID_TO_SLUG[studioId] ?? studioId,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          carriedOrdersCount?: number;
          carriedOutsourcesCount?: number;
          error?: string;
        } | null;

        if (!res.ok || !json?.ok) {
          setCarryOverToast({
            tone: 'error',
            text:
              json?.error ||
              `Gagal menarik carry-over dari ${previousPeriodLabel}.`,
          });
          return;
        }

        invalidateClientFetchCache('/api/');
        await refreshDailyPeriod(periodPrefix);
        setDailyLoadedPeriodKey(periodPrefix);

        const ordersCount = Number(json.carriedOrdersCount ?? 0);
        const outsourcesCount = Number(json.carriedOutsourcesCount ?? 0);
        if (ordersCount === 0 && outsourcesCount === 0) {
          setCarryOverToast({
            tone: 'success',
            text: `Semua order belum Done dari ${previousPeriodLabel} sudah masuk.`,
          });
        } else {
          setCarryOverToast({
            tone: 'success',
            text: `${ordersCount} Order Progress & ${outsourcesCount} Lempar Kerjaan belum Done berhasil ditarik dari ${previousPeriodLabel}.`,
          });
        }
      } catch (err) {
        setCarryOverToast({
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Terjadi kesalahan jaringan saat menarik carry-over.',
        });
      }
    });
  }, [
    isPeriodLockedForCurrentUser,
    previousPeriodKey,
    previousPeriodLabel,
    periodPrefix,
    studioId,
    runCarryOverLocked,
    refreshDailyPeriod,
  ]);

  useEffect(() => {
    let cancelled = false;
    void ensureModuleLoaded('daily').then(() => {
      if (!cancelled && (isAuthHydrated || liveHydrated)) {
        setDailyLoadedPeriodKey(activePeriodKey || '2026-10');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activePeriodKey, isAuthHydrated, liveHydrated, ensureModuleLoaded]);

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  // Strict Tier 4 Admin account & market isolation
  const visibleAccounts = useMemo(
    () =>
      filterAccountsForViewer(
        store.currentViewer,
        studioId,
        record.accounts,
        store.studioAdmins
      ),
    [store.currentViewer, studioId, record.accounts, store.studioAdmins]
  );
  const visibleAccountIds = useMemo(
    () => new Set(visibleAccounts.map((acc) => acc.id)),
    [visibleAccounts]
  );

  const [activeTab, setActiveTab] = useState<DailySubTab>('inbox_orders');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('ALL');

  // Deep-link support from Weekly Report Per-Account Status Diagram (/dashboard/ops/daily?account=<id>)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const accParam = params.get('account');
    if (accParam && visibleAccounts.some((a) => a.id === accParam)) {
      setSelectedAccountId(accParam);
    }
  }, [visibleAccounts]);
  const effectiveAccountId = useMemo(() => {
    if (isTier4Admin) {
      if (
        selectedAccountId !== 'ALL' &&
        visibleAccounts.some((acc) => acc.id === selectedAccountId)
      ) {
        return selectedAccountId;
      }
      return visibleAccounts[0]?.id ?? '__NO_ASSIGNED_ACCOUNT__';
    }
    return selectedAccountId === 'ALL' ||
      visibleAccounts.some((acc) => acc.id === selectedAccountId)
      ? selectedAccountId
      : 'ALL';
  }, [isTier4Admin, selectedAccountId, visibleAccounts]);
  const [targetEarnUSD, setTargetEarnUSD] = useState<number>(
    () => store.monthlyTargetUSDByStudio?.[studioId] ?? 2000
  );
  const [showAdminDrawer, setShowAdminDrawer] = useState<boolean>(false);
  const [newAdminName, setNewAdminName] = useState<string>('');
  const [newAdminEmail, setNewAdminEmail] = useState<string>('');
  const [newAdminAccountsText, setNewAdminAccountsText] = useState<string>('');
  const [adminDrawerBusy, setAdminDrawerBusy] = useState<boolean>(false);
  const [adminDrawerError, setAdminDrawerError] = useState<string | null>(null);
  const [adminDrawerSuccess, setAdminDrawerSuccess] = useState<string | null>(
    null
  );
  const [extrasSaveState, setExtrasSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [extrasError, setExtrasError] = useState<string | null>(null);
  const pendingExtrasRetryRef = useRef<StudioExtrasPayload | null>(null);
  const extrasDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const viewerTier = getViewerTier(store.currentViewer);
  const viewerRoles = useMemo(
    () =>
      Array.isArray(store.currentViewer.roles) &&
      store.currentViewer.roles.length > 0
        ? store.currentViewer.roles
        : [store.currentViewer.role],
    [store.currentViewer]
  );
  const canEditTargets =
    viewerTier <= 3 && (!isPeriodLockedForCurrentUser || viewerTier === 1);
  const isPerformanceReadOnly = !canEditTargets;
  const canManageStudioAdmins =
    !isTier4Admin && !viewerRoles.includes('Admin') && !isPeriodLockedForCurrentUser;
  interface DailyStudioUserOption {
    id: string;
    full_name: string;
    email: string;
    role_label: string;
    division: string | null;
    tier: number;
    studio_ids?: string[] | null;
    assigned_account_ids: string[] | null;
  }
  const [studioUsers, setStudioUsers] = useState<DailyStudioUserOption[]>([]);
  const assignedStudioAdminsList = useMemo(
    () =>
      studioUsers.filter((u) => {
        const hasAssignedAcc = record.accounts.some((acc) =>
          (u.assigned_account_ids ?? []).includes(acc.id)
        );
        const roleLow = (u.role_label ?? '').toLowerCase();
        return hasAssignedAcc || roleLow.includes('admin');
      }),
    [studioUsers, record.accounts]
  );

  const commitDailyExtrasToServer = useCallback(
    async (patch: StudioExtrasPayload) => {
      const mergedRetry: StudioExtrasPayload = {
        ...(pendingExtrasRetryRef.current ?? {}),
        ...patch,
        ...(pendingExtrasRetryRef.current?.dailyParams || patch.dailyParams
          ? {
              dailyParams: {
                ...(pendingExtrasRetryRef.current?.dailyParams ?? {}),
                ...(patch.dailyParams ?? {}),
              },
            }
          : {}),
      };
      pendingExtrasRetryRef.current = mergedRetry;
      setExtrasSaveState('saving');
      setExtrasError(null);
      const res = await saveStudioExtrasToServer({
        periodKey: periodPrefix,
        studioId,
        patch,
      });
      if (res.stale) return res;
      if (!res.ok) {
        setExtrasSaveState('error');
        setExtrasError(
          res.error || 'Gagal menyimpan data performa/lembur ke server.'
        );
        return res;
      }
      pendingExtrasRetryRef.current = null;
      setExtrasError(null);
      setExtrasSaveState('saved');
      return res;
    },
    [periodPrefix, studioId]
  );

  const scheduleDailyExtrasSave = useCallback(
    (patch: StudioExtrasPayload, immediate = false) => {
      const mergedRetry: StudioExtrasPayload = {
        ...(pendingExtrasRetryRef.current ?? {}),
        ...patch,
        ...(pendingExtrasRetryRef.current?.dailyParams || patch.dailyParams
          ? {
              dailyParams: {
                ...(pendingExtrasRetryRef.current?.dailyParams ?? {}),
                ...(patch.dailyParams ?? {}),
              },
            }
          : {}),
      };
      pendingExtrasRetryRef.current = mergedRetry;
      setExtrasSaveState('saving');
      setExtrasError(null);
      if (extrasDebounceRef.current) {
        clearTimeout(extrasDebounceRef.current);
        extrasDebounceRef.current = null;
      }
      if (immediate) {
        const nextPatch = pendingExtrasRetryRef.current ?? patch;
        void commitDailyExtrasToServer(nextPatch);
        return;
      }
      extrasDebounceRef.current = setTimeout(() => {
        extrasDebounceRef.current = null;
        const nextPatch = pendingExtrasRetryRef.current ?? patch;
        void commitDailyExtrasToServer(nextPatch);
      }, 400);
    },
    [commitDailyExtrasToServer]
  );

  const handleRetryDailyExtras = useCallback(() => {
    const patch = pendingExtrasRetryRef.current;
    if (!patch) {
      setExtrasError(null);
      return;
    }
    void commitDailyExtrasToServer(patch);
  }, [commitDailyExtrasToServer]);

  async function handleAddStudioAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser || adminDrawerBusy) return;
    const cleanName = newAdminName.trim();
    const cleanEmail = newAdminEmail.trim().toLowerCase();
    if (!cleanName) return;
    const tokens = newAdminAccountsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const matchedAccounts =
      tokens.length > 0
        ? record.accounts.filter((acc) => {
            const cleanAcc = cleanAccountName(acc.name).toLowerCase();
            return tokens.some((tok) => {
              const t = tok.toLowerCase();
              return (
                acc.id.toLowerCase() === t ||
                acc.name.toLowerCase() === t ||
                cleanAcc === t ||
                cleanAcc.includes(t)
              );
            });
          })
        : [];
    const matchedIds = matchedAccounts.map((a) => a.id);

    setAdminDrawerError(null);
    setAdminDrawerSuccess(null);
    setAdminDrawerBusy(true);
    try {
      const existingUser = studioUsers.find(
        (u) =>
          (cleanEmail && u.email.toLowerCase() === cleanEmail) ||
          u.full_name.trim().toLowerCase() === cleanName.toLowerCase()
      );

      if (existingUser) {
        if (matchedAccounts.length === 0) {
          throw new Error(
            'Pilih minimal 1 akun studio yang cocok (contoh: nama akun atau ID akun) untuk ditugaskan ke admin ini.'
          );
        }
        for (const acc of matchedAccounts) {
          await updateStudioAccountLive(studioId, acc.id, {
            picUserId: existingUser.id,
            picAdminName: existingUser.full_name,
          });
        }
        invalidateClientFetchCache('/api/hr/members');
        invalidateClientFetchCache('/api/accounts');
        invalidateClientFetchCache('/api/auth/me');
        await loadStudioUsers(studioId, { forceFresh: true });
        setAdminDrawerSuccess(
          `Penugasan akun untuk ${existingUser.full_name} berhasil disimpan.`
        );
      } else {
        if (!cleanEmail || !cleanEmail.includes('@')) {
          throw new Error(
            'Email login yang valid wajib diisi untuk mendaftarkan Admin Studio baru.'
          );
        }
        const slug = STUDIO_ID_TO_SLUG[studioId];
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            full_name: cleanName,
            role_label: 'Admin Marketing',
            division: 'Admin',
            tier: 4,
            studio_ids: slug ? [slug] : [],
            assigned_account_ids: matchedIds,
            is_active: true,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !json?.ok) {
          throw new Error(
            json?.error ||
              `Gagal menyimpan Admin Studio baru ke database (HTTP ${res.status}).`
          );
        }
        invalidateClientFetchCache('/api/hr/members');
        invalidateClientFetchCache('/api/accounts');
        invalidateClientFetchCache('/api/auth/me');
        await loadStudioUsers(studioId, { forceFresh: true });
        setAdminDrawerSuccess(
          `Admin ${cleanName} berhasil didaftarkan ke database.`
        );
      }
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminAccountsText('');
    } catch (err) {
      setAdminDrawerError(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan Admin Studio ke database.'
      );
    } finally {
      setAdminDrawerBusy(false);
    }
  }

  async function handleUnassignStudioAdmin(userId: string, fullName: string) {
    if (isPeriodLockedForCurrentUser || adminDrawerBusy) return;
    const ownedAccounts = record.accounts.filter((acc) => {
      const userObj = studioUsers.find((u) => u.id === userId);
      return (
        acc.picUserId === userId ||
        Boolean(userObj?.assigned_account_ids?.includes(acc.id))
      );
    });
    if (ownedAccounts.length === 0) {
      setAdminDrawerError(
        `${fullName} tidak memiliki akun aktif di studio ${studioId} yang perlu dilepas.`
      );
      return;
    }
    setAdminDrawerError(null);
    setAdminDrawerSuccess(null);
    setAdminDrawerBusy(true);
    try {
      for (const acc of ownedAccounts) {
        await updateStudioAccountLive(studioId, acc.id, {
          picUserId: null,
          picAdminName: 'Belum ditugaskan',
        });
      }
      invalidateClientFetchCache('/api/hr/members');
      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/auth/me');
      await loadStudioUsers(studioId, { forceFresh: true });
      setAdminDrawerSuccess(
        `Penugasan akun studio untuk ${fullName} berhasil dilepas.`
      );
    } catch (err) {
      setAdminDrawerError(
        err instanceof Error ? err.message : 'Gagal melepas Admin Studio.'
      );
    } finally {
      setAdminDrawerBusy(false);
    }
  }

  // Store slices for current studio
  const rawInboxEntries = useMemo(
    () => store.inboxEntries[studioId] ?? [],
    [store.inboxEntries, studioId]
  );

  // Recalculate untouched seeded inbox rows using strict platform/PayPal fee cuts
  const inboxEntries = useMemo(() => {
    return rawInboxEntries.map((item) => {
      if (!isStaleSeedInboxEntry(item)) return item;
      const rowAcc = record.accounts.find((acc) => acc.id === item.accountId);
      return {
        ...item,
        realValueUSD: calcNetAfterFee(
          item.agreedValueUSD,
          rowAcc?.platform,
          item.paymentMethod
        ),
      };
    });
  }, [rawInboxEntries, record.accounts]);

  useEffect(() => {
    if (
      !hydrated ||
      activePeriodKey !== '2026-10' ||
      isPeriodLockedForCurrentUser ||
      rawInboxEntries.length === 0
    ) {
      return;
    }
    if (!rawInboxEntries.some(isStaleSeedInboxEntry)) return;
    updateStudioInboxEntries(studioId, (prev) =>
      prev.map((item) => {
        if (!isStaleSeedInboxEntry(item)) return item;
        const rowAcc = record.accounts.find((acc) => acc.id === item.accountId);
        return {
          ...item,
          realValueUSD: calcNetAfterFee(
            item.agreedValueUSD,
            rowAcc?.platform,
            item.paymentMethod
          ),
        };
      })
    );
  }, [
    hydrated,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    rawInboxEntries,
    studioId,
    record.accounts,
    updateStudioInboxEntries,
  ]);
  const allOrderEntries = useMemo(
    () => store.orderEntries[studioId] ?? [],
    [store.orderEntries, studioId]
  );
  const orderEntries = useMemo(() => {
    if (!isTier4Admin) return allOrderEntries;
    return allOrderEntries.filter((o) =>
      visibleAccounts.some((acc) =>
        matchesAccountIdentity({ accountId: o.accountId }, acc)
      )
    );
  }, [isTier4Admin, allOrderEntries, visibleAccounts]);

  const canManageAccounts =
    viewerTier === 1 || ((viewerTier === 2 || viewerTier === 3) && canAccessStudio(studioId));

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accFormName, setAccFormName] = useState('');
  const [accFormPlatform, setAccFormPlatform] = useState<MarketPlatform>('VGen');
  const [accFormStatus, setAccFormStatus] = useState<
    'Active' | 'Development' | 'Suspended'
  >('Active');
  const [accFormPicUserId, setAccFormPicUserId] = useState<string>('');
  const [accFormBusy, setAccFormBusy] = useState(false);
  const [accFormError, setAccFormError] = useState<string | null>(null);
  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<string | null>(
    null
  );

  const loadStudioUsers = React.useCallback(
    async (
      targetStudioId: typeof studioId,
      options?: { forceFresh?: boolean }
    ) => {
      const slug = STUDIO_ID_TO_SLUG[targetStudioId];
      if (!slug) return;
      try {
        const url = `/api/accounts?studioId=${encodeURIComponent(slug)}`;
        if (options?.forceFresh) {
          invalidateClientFetchCache('/api/accounts');
        }
        const json = options?.forceFresh
          ? ((await fetch(url, { cache: 'no-store' }).then((r) =>
              r.json()
            )) as {
              ok?: boolean;
              accounts?: Array<{
                id: string;
                studio_id?: string;
                name: string;
                platform: string;
                status?: string | null;
              }>;
              studioUsers?: DailyStudioUserOption[];
            })
          : await fetchJsonCached<{
              ok?: boolean;
              accounts?: Array<{
                id: string;
                studio_id?: string;
                name: string;
                platform: string;
                status?: string | null;
              }>;
              studioUsers?: DailyStudioUserOption[];
            }>(url);
        if (json?.ok) {
          if (Array.isArray(json.accounts) && json.accounts.length > 0) {
            syncStudioAccountsFromApi(
              targetStudioId,
              json.accounts,
              json.studioUsers
            );
          }
          if (Array.isArray(json.studioUsers)) {
            const accMap = new Map<string, string>();
            for (const acc of json.accounts ?? []) {
              if (acc.id) accMap.set(acc.id, slug);
            }
            setStudioUsers(
              json.studioUsers.filter((u) => isMemberOfStudio(u, slug, accMap))
            );
          }
        }
      } catch {
        // Offline / unconfigured fallback
      }
    },
    [syncStudioAccountsFromApi]
  );

  useEffect(() => {
    void loadStudioUsers(studioId);
  }, [studioId, loadStudioUsers]);

  const openAccountManagerModal = () => {
    setEditingAccountId(null);
    setAccFormName('');
    setAccFormPlatform('VGen');
    setAccFormStatus('Active');
    setAccFormPicUserId('');
    setAccFormError(null);
    setConfirmDeleteAccId(null);
    setAccountModalOpen(true);
    void loadStudioUsers(studioId, { forceFresh: true });
  };

  const startEditAccount = (acc: (typeof record.accounts)[number]) => {
    const matchedPic =
      studioUsers.find((u) => (u.assigned_account_ids ?? []).includes(acc.id)) ??
      studioUsers.find(
        (u) =>
          acc.adminName &&
          u.full_name.toLowerCase() === acc.adminName.toLowerCase()
      );
    setEditingAccountId(acc.id);
    setAccFormName(acc.name);
    setAccFormPlatform(normalizePlatformDisplay(acc.platform));
    setAccFormStatus(
      acc.status === 'Development' || acc.status === 'Suspended'
        ? acc.status
        : 'Active'
    );
    setAccFormPicUserId(matchedPic?.id ?? acc.picUserId ?? '');
    setAccFormError(null);
  };

  const { isBusy: isSubmittingDailyCreate, runLocked: runDailyCreateLocked } =
    useSubmitLock();
  const { isBusy: isAccountActionBusy, runLocked: runAccountActionLocked } =
    useSubmitLock();

  const handleSaveAccountForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAccounts || !accFormName.trim()) return;
    await runAccountActionLocked(async () => {
      setAccFormBusy(true);
      setAccFormError(null);
      try {
        const chosenPic = studioUsers.find((u) => u.id === accFormPicUserId);
        if (editingAccountId) {
          await updateStudioAccountLive(studioId, editingAccountId, {
            name: accFormName.trim(),
            platform: accFormPlatform,
            status: accFormStatus,
            picUserId: accFormPicUserId || null,
            picAdminName: chosenPic?.full_name || 'Belum ditugaskan',
          });
        } else {
          await createStudioAccountLive(studioId, {
            name: accFormName.trim(),
            platform: accFormPlatform,
            status: accFormStatus,
            picUserId: accFormPicUserId || null,
            picAdminName: chosenPic?.full_name || 'Belum ditugaskan',
          });
        }
        setEditingAccountId(null);
        setAccFormName('');
        setAccFormPlatform('VGen');
        setAccFormStatus('Active');
        setAccFormPicUserId('');
        await loadStudioUsers(studioId, { forceFresh: true });
      } catch (err) {
        setAccFormError(
          err instanceof Error ? err.message : 'Gagal menyimpan akun studio.'
        );
      } finally {
        setAccFormBusy(false);
      }
    });
  };

  const handleConfirmDeleteAccount = async (accountId: string) => {
    if (!canManageAccounts) return;
    await runAccountActionLocked(async () => {
      setAccFormBusy(true);
      setAccFormError(null);
      try {
        await deleteStudioAccountLive(studioId, accountId);
        setConfirmDeleteAccId(null);
        if (editingAccountId === accountId) {
          setEditingAccountId(null);
        }
        await loadStudioUsers(studioId, { forceFresh: true });
      } catch (err) {
        setAccFormError(
          err instanceof Error ? err.message : 'Gagal menghapus akun studio.'
        );
      } finally {
        setAccFormBusy(false);
      }
    });
  };

  const [selectedOutsourceAccountId, setSelectedOutsourceAccountId] =
    useState<string>('');
  const {
    effectiveAccountId: effectiveOutsourceAccountId,
    activeAccount: activeOutsourceAccount,
  } = useMemo(
    () =>
      resolveOutsourceActiveAccount({
        isTier4Admin,
        selectedAccountId: selectedOutsourceAccountId,
        visibleAccounts,
      }),
    [isTier4Admin, selectedOutsourceAccountId, visibleAccounts]
  );

  const [outsourceSortDir, setOutsourceSortDir] =
    useState<DailyDateSortDirection>('desc');
  const [orderSortDir, setOrderSortDir] =
    useState<DailyDateSortDirection>('desc');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedOut = window.localStorage.getItem(OUTSOURCE_SORT_STORAGE_KEY);
      if (savedOut === 'asc' || savedOut === 'desc') {
        setOutsourceSortDir(savedOut);
      }
      const savedOrd = window.localStorage.getItem(ORDER_SORT_STORAGE_KEY);
      if (savedOrd === 'asc' || savedOrd === 'desc') {
        setOrderSortDir(savedOrd);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleOutsourceSortDir = useCallback(() => {
    setOutsourceSortDir((prev) => {
      const next: DailyDateSortDirection = prev === 'desc' ? 'asc' : 'desc';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(OUTSOURCE_SORT_STORAGE_KEY, next);
        } catch {
          // ignore
        }
      }
      return next;
    });
  }, []);

  const toggleOrderSortDir = useCallback(() => {
    setOrderSortDir((prev) => {
      const next: DailyDateSortDirection = prev === 'desc' ? 'asc' : 'desc';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(ORDER_SORT_STORAGE_KEY, next);
        } catch {
          // ignore
        }
      }
      return next;
    });
  }, []);

  const [showAddArtistPerf, setShowAddArtistPerf] = useState(false);
  const [newArtistPerfName, setNewArtistPerfName] = useState('');
  const [newArtistPerfRole, setNewArtistPerfRole] =
    useState('Core Studio Artist');
  const [newArtistPerfTargetUsd, setNewArtistPerfTargetUsd] =
    useState<number>(600);
  const [newArtistPerfSharePct, setNewArtistPerfSharePct] =
    useState<number>(25);

  const outsourceEntries = useMemo(() => {
    const raw = store.outsourceEntries[studioId] ?? [];
    if (!isTier4Admin) return raw;
    if (visibleAccounts.length === 0) return [];
    return raw.filter((item) =>
      visibleAccounts.some((acc) =>
        matchesAccountIdentity(
          { accountId: item.accountId, accountName: item.accountName },
          acc,
          record.accounts
        )
      )
    );
  }, [
    store.outsourceEntries,
    studioId,
    isTier4Admin,
    visibleAccounts,
    record.accounts,
  ]);

  // Auto-pull missing unfinished carry-over rows once when opening an empty OPEN period (e.g. 2026-12)
  useEffect(() => {
    if (
      !hydrated ||
      !liveHydrated ||
      isPeriodLockedForCurrentUser ||
      !previousPeriodKey ||
      dailyLoadedPeriodKey !== periodPrefix
    ) {
      return;
    }
    if (orderEntries.length > 0 || outsourceEntries.length > 0) {
      return;
    }
    const attemptKey = `${periodPrefix}:${studioId}:${isTier4Admin ? Array.from(visibleAccountIds).sort().join(',') : 'ALL'}`;
    if (autoCarryOverAttemptedRef.current.has(attemptKey)) return;
    autoCarryOverAttemptedRef.current.add(attemptKey);

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/daily/carry-over', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetPeriodKey: periodPrefix,
            studioId: STUDIO_ID_TO_SLUG[studioId] ?? studioId,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          carriedOrdersCount?: number;
          carriedOutsourcesCount?: number;
        } | null;
        if (cancelled || !res.ok || !json?.ok) return;
        const ordersCount = Number(json.carriedOrdersCount ?? 0);
        const outsourcesCount = Number(json.carriedOutsourcesCount ?? 0);
        if (ordersCount > 0 || outsourcesCount > 0) {
          invalidateClientFetchCache('/api/');
          await refreshDailyPeriod(periodPrefix);
          if (!cancelled) {
            setCarryOverToast({
              tone: 'success',
              text: `${ordersCount} Order Progress & ${outsourcesCount} Lempar Kerjaan belum Done otomatis ditarik dari ${previousPeriodLabel}.`,
            });
          }
        }
      } catch {
        // Non-fatal auto-pull error; user can still click ↻ Carry-Over manually.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    hydrated,
    liveHydrated,
    isPeriodLockedForCurrentUser,
    previousPeriodKey,
    previousPeriodLabel,
    dailyLoadedPeriodKey,
    periodPrefix,
    studioId,
    isTier4Admin,
    visibleAccountIds,
    orderEntries.length,
    outsourceEntries.length,
    refreshDailyPeriod,
  ]);

  const filteredOutsourceEntries = useMemo(() => {
    let scoped = outsourceEntries;
    if (effectiveOutsourceAccountId !== 'ALL') {
      const targetAcc = visibleAccounts.find(
        (a) => a.id === effectiveOutsourceAccountId
      );
      if (!targetAcc) return [];
      const targetClean = cleanAccountName(targetAcc.name).toLowerCase();
      scoped = outsourceEntries.filter((item) => {
        if (
          matchesAccountIdentity(
            { accountId: item.accountId, accountName: item.accountName },
            targetAcc,
            record.accounts
          )
        ) {
          return true;
        }
        const rawName = (item.accountName ?? '').trim().toLowerCase();
        const cleanRaw = cleanAccountName(item.accountName ?? '').toLowerCase();
        return (
          (!item.accountId &&
            targetClean.length > 0 &&
            (rawName.includes(targetClean) ||
              (cleanRaw.length > 0 && targetClean.includes(cleanRaw))))
        );
      });
    }
    return sortDailyRowsByDate(
      scoped,
      outsourceSortDir,
      (row) => row.briefDate,
      (row) => row.deadline
    );
  }, [
    outsourceEntries,
    effectiveOutsourceAccountId,
    visibleAccounts,
    record.accounts,
    outsourceSortDir,
  ]);

  const [studioTargetUsd, setStudioTargetUsd] = useState<number>(
    () => store.studioTargetUSDByStudio?.[studioId] ?? 0
  );

  const allGroupedAdminTargets = useMemo<GroupedAdminTargetRow[]>(
    () =>
      groupAdminTargetsByPerson({
        studioId,
        studioSlug: STUDIO_ID_TO_SLUG[studioId],
        accounts: record.accounts,
        studioUsers,
        savedTargets: store.adminPerformance[studioId] ?? [],
      }),
    [studioId, record.accounts, studioUsers, store.adminPerformance]
  );

  const adminShareCalc = useMemo(
    () => computeAdminSharePercentages(allGroupedAdminTargets, studioTargetUsd),
    [allGroupedAdminTargets, studioTargetUsd]
  );
  const allGroupedAdminTargetsWithAutoShare = adminShareCalc.rows;

  const adminTargets = useMemo<GroupedAdminTargetRow[]>(
    () =>
      filterGroupedAdminTargetsForViewer(
        allGroupedAdminTargetsWithAutoShare,
        store.currentViewer,
        visibleAccountIds,
        isTier4Admin
      ),
    [
      allGroupedAdminTargetsWithAutoShare,
      store.currentViewer,
      visibleAccountIds,
      isTier4Admin,
    ]
  );

  const resolvedDailyTarget = useMemo(
    () =>
      resolveTargetForAccountView({
        accountId: effectiveAccountId,
        accounts: record.accounts,
        groupedTargets: allGroupedAdminTargetsWithAutoShare,
        studioTargetUsd,
        fallbackStudioTargetUsd:
          store.monthlyTargetUSDByStudio?.[studioId] ?? targetEarnUSD,
      }),
    [
      effectiveAccountId,
      record.accounts,
      allGroupedAdminTargetsWithAutoShare,
      studioTargetUsd,
      store.monthlyTargetUSDByStudio,
      studioId,
      targetEarnUSD,
    ]
  );

  // FIX 6: Load active studio_talents for active studio so newly added artists appear in Daily Sheet immediately
  const [studioTalents, setStudioTalents] = useState<
    Array<{ id: string; full_name: string; role_label?: string; is_active?: boolean }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    const slug = STUDIO_ID_TO_SLUG[studioId];
    if (!slug) return;
    const url = `/api/hr/talents?studioId=${encodeURIComponent(slug)}&activeOnly=1`;
    type TalentsResp = {
      ok?: boolean;
      talents?: Array<{
        id: string;
        full_name: string;
        role_label?: string;
        is_active?: boolean;
      }>;
    };
    const cached = getCachedJson<TalentsResp>(url);
    if (cached?.ok && Array.isArray(cached.talents)) {
      setStudioTalents(cached.talents);
      return;
    }
    void fetchJsonCached<TalentsResp>(url).then((json) => {
      if (cancelled) return;
      setStudioTalents(
        json?.ok && Array.isArray(json.talents) ? json.talents : []
      );
    });
    return () => {
      cancelled = true;
    };
  }, [studioId]);

  const artistTargets = useMemo(() => {
    const saved = store.artistPerformance[studioId] ?? [];
    const activeTalents = studioTalents.filter(
      (t) => t.is_active !== false && Boolean(t.full_name?.trim())
    );
    if (saved.length > 0) {
      const existingNames = new Set(
        saved.map((s) => s.artistName.trim().toLowerCase())
      );
      const extraFromTalents: ArtistPerformanceTarget[] = activeTalents
        .filter((t) => !existingNames.has(t.full_name.trim().toLowerCase()))
        .map((t) => ({
          id: `art-talent-${t.id}`,
          studioId,
          artistName: t.full_name.trim(),
          role: t.role_label?.trim() || 'Artist / Talent',
          targetUSD: 600,
          bonusPoolIDR: saved[0]?.bonusPoolIDR ?? 1000000,
          sharePct: 0,
        }));
      return extraFromTalents.length > 0
        ? [...saved, ...extraFromTalents]
        : saved;
    }
    const prodUsers = studioUsers.filter((u) => {
      const r = (u.role_label ?? '').toLowerCase();
      return (
        u.tier >= 3 &&
        !r.includes('admin') &&
        !r.includes('finance') &&
        !r.includes('koordinator')
      );
    });
    const combined: Array<{ id: string; name: string; role: string }> = [];
    const seen = new Set<string>();
    for (const u of prodUsers) {
      const key = u.full_name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push({
        id: `art-perf-${u.id}`,
        name: u.full_name.trim(),
        role: u.role_label || 'Studio Artist',
      });
    }
    for (const t of activeTalents) {
      const key = t.full_name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push({
        id: `art-talent-${t.id}`,
        name: t.full_name.trim(),
        role: t.role_label?.trim() || 'Artist / Talent',
      });
    }
    if (combined.length === 0) return [];
    const defaultShare = Math.round((100 / combined.length) * 10) / 10;
    return combined.map((c, idx) => ({
      id: c.id,
      studioId,
      artistName: c.name,
      role: c.role,
      targetUSD: idx === 0 ? 750 : 600,
      bonusPoolIDR: 1000000,
      sharePct: defaultShare,
    })) as ArtistPerformanceTarget[];
  }, [store.artistPerformance, studioId, studioUsers, studioTalents]);

  const overtimeEntries = useMemo(() => {
    const raw = store.overtimeEntries[studioId] ?? [];
    if (!isTier4Admin) return raw;
    const viewerLower = (store.currentViewer.name ?? '').trim().toLowerCase();
    const emailLocal = (store.currentViewer.email ?? '').split('@')[0]?.toLowerCase() ?? '';
    const firstTok = viewerLower.split(/\s+/)[0] ?? '';
    return raw.filter((ot) => {
      const m = ot.memberName.trim().toLowerCase();
      if (!m) return false;
      if (viewerLower && (m === viewerLower || viewerLower.includes(m) || m.includes(viewerLower))) {
        return true;
      }
      if (firstTok.length >= 3 && m.includes(firstTok)) return true;
      if (emailLocal.length >= 3 && m.includes(emailLocal)) return true;
      return false;
    });
  }, [store.overtimeEntries, studioId, isTier4Admin, store.currentViewer]);

  // FIX 1 & FIX 2: Live per-(studio_id, account_id) Database Freelance + dynamic per-studio custom_focus_tags
  const [liveFreelancers, setLiveFreelancers] = useState<ScopedFreelancerLike[]>([]);
  const [loadingFreelancers, setLoadingFreelancers] = useState(false);
  const [freelancerError, setFreelancerError] = useState<string | null>(null);
  const [freelancerToast, setFreelancerToast] = useState<string | null>(null);
  const [savingFreelancer, setSavingFreelancer] = useState(false);
  const [studioCustomFocusTags, setStudioCustomFocusTags] = useState<string[] | null>(
    null
  );
  const [studioNicheFromDb, setStudioNicheFromDb] = useState<string>('');
  const [newPaletteTagInput, setNewPaletteTagInput] = useState('');
  const [savingPaletteTags, setSavingPaletteTags] = useState(false);

  const activeStudioSlug = STUDIO_ID_TO_SLUG[studioId];

  useEffect(() => {
    if (!freelancerToast) return;
    const t = window.setTimeout(() => setFreelancerToast(null), 3000);
    return () => window.clearTimeout(t);
  }, [freelancerToast]);

  useEffect(() => {
    let cancelled = false;
    if (!activeStudioSlug) return;
    const url = `/api/freelancers?studioId=${encodeURIComponent(activeStudioSlug)}`;
    type FreelancersResp = {
      ok?: boolean;
      freelancers?: ScopedFreelancerLike[];
      customFocusTags?: string[];
      studioNiche?: string;
      error?: string;
    };

    const cached = getCachedJson<FreelancersResp>(url);
    if (cached?.ok) {
      setFreelancerError(null);
      setLiveFreelancers(
        Array.isArray(cached.freelancers) ? cached.freelancers : []
      );
      setStudioCustomFocusTags(
        Array.isArray(cached.customFocusTags) ? cached.customFocusTags : []
      );
      setStudioNicheFromDb(cached.studioNiche ?? '');
      setLoadingFreelancers(false);
      return;
    }

    setLoadingFreelancers(true);
    setFreelancerError(null);

    void fetchJsonCached<FreelancersResp>(url)
      .then((json) => {
        if (cancelled) return;
        if (!json || !json.ok) {
          setFreelancerError(
            json?.error || 'Gagal memuat database freelancer.'
          );
          setLiveFreelancers([]);
          return;
        }
        setLiveFreelancers(
          Array.isArray(json.freelancers) ? json.freelancers : []
        );
        setStudioCustomFocusTags(
          Array.isArray(json.customFocusTags) ? json.customFocusTags : []
        );
        setStudioNicheFromDb(json.studioNiche ?? '');
      })
      .finally(() => {
        if (!cancelled) setLoadingFreelancers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeStudioSlug]);

  const studioFocusTagPalette = useMemo(
    () =>
      resolveStudioFocusTagPalette(
        activeStudioSlug,
        studioCustomFocusTags,
        studioNicheFromDb || store.studioProfiles?.[studioId]?.niche
      ),
    [
      activeStudioSlug,
      studioCustomFocusTags,
      studioNicheFromDb,
      store.studioProfiles,
      studioId,
    ]
  );

  // Strictly scoped live freelancers for currently visible accounts of the active studio
  const scopedLiveFreelancers = useMemo(
    () =>
      filterFreelancersForVisibleAccounts(
        liveFreelancers,
        activeStudioSlug,
        visibleAccounts.map((a) => a.id)
      ),
    [liveFreelancers, activeStudioSlug, visibleAccounts]
  );

  // Combined talent suggestions for Order & Outsource forms (HR + live studioUsers + studioTalents + strictly scoped studio freelancers)
  const talentSuggestions = useMemo(() => {
    const hrNames = store.hrMembers
      .filter((m) => m.studioId === studioId)
      .map((m) => m.name);
    const liveNames = studioUsers.map((u) => u.full_name);
    const talentNames = studioTalents
      .filter((t) => t.is_active !== false)
      .map((t) => t.full_name);
    const flNames = scopedLiveFreelancers.map((f) => f.name);
    return Array.from(new Set([...liveNames, ...talentNames, ...hrNames, ...flNames]));
  }, [store.hrMembers, scopedLiveFreelancers, studioUsers, studioTalents, studioId]);

  // Filtered Inbox & Order entries by effectiveAccountId (and strictly visibleAccountIds for Tier 4 Admin)
  const scopedInboxEntries = useMemo(() => {
    if (!isTier4Admin) return inboxEntries;
    return inboxEntries.filter((i) => visibleAccountIds.has(i.accountId));
  }, [isTier4Admin, inboxEntries, visibleAccountIds]);

  const filteredInbox = useMemo(() => {
    const scoped =
      effectiveAccountId === 'ALL'
        ? scopedInboxEntries
        : scopedInboxEntries.filter((i) => i.accountId === effectiveAccountId);
    return sortInboxEntriesByWeekAsc(scoped);
  }, [scopedInboxEntries, effectiveAccountId]);

  const filteredOrders = useMemo(() => {
    const targetAcc =
      effectiveAccountId === 'ALL'
        ? null
        : (visibleAccounts.find((a) => a.id === effectiveAccountId) ?? null);
    const scoped =
      effectiveAccountId === 'ALL'
        ? orderEntries
        : targetAcc
          ? orderEntries.filter((o) =>
              matchesAccountIdentity({ accountId: o.accountId }, targetAcc)
            )
          : orderEntries.filter((o) => o.accountId === effectiveAccountId);
    return sortDailyRowsByDate(
      scoped,
      orderSortDir,
      (ord) => ord.orderInDate,
      (ord) => ord.deadlineDate
    );
  }, [orderEntries, effectiveAccountId, visibleAccounts, orderSortDir]);

  const validAccountIds = useMemo(
    () => visibleAccounts.map((a) => a.id),
    [visibleAccounts]
  );

  // Auto-Counter Metrics (Right Sticky Panel) — Platform-Specific Revenue Recognition (Upfront vs Fiverr On-Done)
  const orderCounter = useMemo(
    () =>
      computeAccountOrderCounter(orderEntries, effectiveAccountId, {
        accounts: visibleAccounts,
        inboxEntries: scopedInboxEntries,
        validAccountIds:
          effectiveAccountId === 'ALL' ? validAccountIds : undefined,
      }),
    [
      orderEntries,
      effectiveAccountId,
      visibleAccounts,
      scopedInboxEntries,
      validAccountIds,
    ]
  );

  const focusedAccountMeta = useMemo(
    () =>
      effectiveAccountId === 'ALL'
        ? null
        : (visibleAccounts.find((a) => a.id === effectiveAccountId) ?? null),
    [effectiveAccountId, visibleAccounts]
  );

  const isFocusedFiverr = focusedAccountMeta
    ? isFiverrPlatform(focusedAccountMeta.platform)
    : false;
  const isFocusedLtk = Boolean(
    focusedAccountMeta && isLtkAccount(focusedAccountMeta)
  );
  // Graviora LTK: Order Progress is the only section; every order nominal = Earning,
  // only `Sudah Bayar` orders = Omzet (see finance-engine summarizeAccountOrders).
  const isGravioraLtkFocus =
    isFocusedLtk && (studioId ?? '').trim().toLowerCase() === 'graviora';
  const hasFiverrInScope =
    effectiveAccountId === 'ALL'
      ? visibleAccounts.some((a) => isFiverrPlatform(a.platform))
      : isFocusedFiverr;

  const [ltkOrderPaymentFilter, setLtkOrderPaymentFilter] = useState<
    'all' | 'unpaid' | 'paid'
  >('all');

  useEffect(() => {
    setLtkOrderPaymentFilter('all');
  }, [studioId, effectiveAccountId]);

  const ltkOrderPaymentSummary = useMemo(() => {
    let paidCount = 0;
    let paidTotalIdr = 0;
    let unpaidCount = 0;
    let unpaidTotalIdr = 0;
    for (const ord of filteredOrders) {
      const exactIdr =
        ord.realIdr && ord.realIdr > 0
          ? ord.realIdr
          : usdToIdr(ord.realValueUSD, fxRate);
      if (resolveLtkRowTransferred(ord)) {
        paidCount += 1;
        paidTotalIdr += exactIdr;
      } else {
        unpaidCount += 1;
        unpaidTotalIdr += exactIdr;
      }
    }
    return {
      totalCount: filteredOrders.length,
      paidCount,
      paidTotalIdr,
      paidTotalUsd: convertIdrToUsdExact(paidTotalIdr, fxRate),
      unpaidCount,
      unpaidTotalIdr,
      unpaidTotalUsd: convertIdrToUsdExact(unpaidTotalIdr, fxRate),
    };
  }, [filteredOrders, fxRate]);

  // Graviora LTK card: IDR-first (sum of Real (Rp) as typed); USD derived from that total.
  // Only LTK accounts' orders (Semua Akun view also contains non-LTK orders).
  const ltkIdrTotals = useMemo(() => {
    const ltkIdsLower = new Set(
      visibleAccounts
        .filter((a) => isLtkAccount(a))
        .map((a) => a.id.trim().toLowerCase())
    );
    return summarizeLtkOrdersIdr(
      filteredOrders.filter((o) =>
        ltkIdsLower.has((o.accountId ?? '').trim().toLowerCase())
      ),
      fxRate
    );
  }, [filteredOrders, fxRate, visibleAccounts]);

  const displayedOrders = useMemo(() => {
    if (!isFocusedLtk || ltkOrderPaymentFilter === 'all') return filteredOrders;
    return filteredOrders.filter((ord) => {
      const paid = resolveLtkRowTransferred(ord);
      return ltkOrderPaymentFilter === 'paid' ? paid : !paid;
    });
  }, [isFocusedLtk, ltkOrderPaymentFilter, filteredOrders]);

  // Graviora LTK: Order Progress split per month — new orders of this month, and unfinished
  // orders carried over from earlier months (not counted as Earning again).
  const orderTableGroups = useMemo(() => {
    const emptyDefault = 'Belum ada order pada akun ini.';
    if (!isGravioraLtkFocus) {
      return [{ key: 'all', title: '', subtitle: '', rows: displayedOrders, emptyText: emptyDefault }];
    }
    const carried = displayedOrders.filter((o) => isCarryOverOrderRow(o));
    const current = displayedOrders.filter((o) => !isCarryOverOrderRow(o));
    const currentLabel = formatPeriodKeyToIndonesianLabel(periodPrefix);
    return [
      {
        key: 'carried',
        title: `Order Progress ${previousPeriodLabel || 'bulan lalu'} (lanjutan)`,
        subtitle: 'Belum selesai dari bulan lalu · tidak dihitung Earning bulan ini',
        rows: carried,
        emptyText: `Tidak ada order lanjutan dari ${previousPeriodLabel || 'bulan lalu'}.`,
      },
      {
        key: 'current',
        title: `Order Progress ${currentLabel}`,
        subtitle: 'Order baru bulan ini · dihitung Earning',
        rows: current,
        emptyText: `Belum ada order baru di ${currentLabel}.`,
      },
    ];
  }, [isGravioraLtkFocus, displayedOrders, periodPrefix, previousPeriodLabel]);

  const handleOpenLtkInvoiceFromInbox = useCallback(
    (inb: InboxProgressEntry) => {
      const targetAcc =
        visibleAccounts.find((a) => a.id === inb.accountId) ??
        focusedAccountMeta;
      if (!targetAcc || !isLtkAccount(targetAcc)) return;
      const draft = buildInvoiceDraftFromDailyRows({
        studioId,
        accountId: targetAcc.id,
        accountName: cleanAccountName(targetAcc.name),
        periodKey: periodPrefix,
        fxRate,
        currency: 'IDR',
        rows: [
          {
            source: 'inbox',
            id: inb.id,
            accountId: inb.accountId,
            date: inb.date,
            clientName: inb.clientName,
            product: inb.product,
            agreedValueUSD: inb.agreedValueUSD,
            realValueUSD: inb.realValueUSD,
            agreedIdr: inb.agreedIdr,
            isTransferred: inb.isTransferred,
            status: inb.status,
            paymentMethod: inb.paymentMethod,
          },
        ],
      });
      try {
        window.sessionStorage.setItem(
          PENDING_LTK_INVOICE_DRAFT_KEY,
          JSON.stringify(draft)
        );
      } catch {
        // Ignore sessionStorage errors in restricted browsing modes.
      }
      router.push(
        `/dashboard/finance/payslip?tab=invoice&source=ltk&account=${encodeURIComponent(
          targetAcc.id
        )}`
      );
    },
    [visibleAccounts, focusedAccountMeta, studioId, periodPrefix, fxRate, router]
  );

  const handleOpenLtkInvoiceFromOrder = useCallback(
    (ord: OrderProgressEntry) => {
      const targetAcc =
        visibleAccounts.find((a) => a.id === ord.accountId) ??
        focusedAccountMeta;
      if (!targetAcc || !isLtkAccount(targetAcc)) return;
      const draft = buildInvoiceDraftFromDailyRows({
        studioId,
        accountId: targetAcc.id,
        accountName: cleanAccountName(targetAcc.name),
        periodKey: periodPrefix,
        fxRate,
        currency: 'IDR',
        rows: [
          {
            source: 'order',
            id: ord.id,
            accountId: ord.accountId,
            orderInDate: ord.orderInDate,
            deadlineDate: ord.deadlineDate,
            clientName: ord.clientName,
            product: ord.product,
            realValueUSD: ord.realValueUSD,
            partialUSD: ord.partialUSD,
            realIdr: ord.realIdr,
            partialIdr: ord.partialIdr,
            isTransferred: ord.isTransferred,
            status: ord.status,
            paymentMethod: ord.paymentMethod,
          },
        ],
      });
      try {
        window.sessionStorage.setItem(
          PENDING_LTK_INVOICE_DRAFT_KEY,
          JSON.stringify(draft)
        );
      } catch {
        // Ignore sessionStorage errors in restricted browsing modes.
      }
      router.push(
        `/dashboard/finance/payslip?tab=invoice&source=ltk&account=${encodeURIComponent(
          targetAcc.id
        )}`
      );
    },
    [visibleAccounts, focusedAccountMeta, studioId, periodPrefix, fxRate, router]
  );

  const handleOpenLtkMultiInvoice = useCallback(() => {
    if (!focusedAccountMeta || !isLtkAccount(focusedAccountMeta)) return;
    try {
      window.sessionStorage.removeItem(PENDING_LTK_INVOICE_DRAFT_KEY);
    } catch {
      // Ignore storage errors.
    }
    router.push(
      `/dashboard/finance/payslip?tab=invoice&source=ltk&account=${encodeURIComponent(
        focusedAccountMeta.id
      )}`
    );
  }, [focusedAccountMeta, router]);

  // Outsource 4 Summary Blocks (strictly scoped to selected account pill)
  const outsourceSummary = useMemo(
    () => computeOutsourceSummary(filteredOutsourceEntries, fxRate),
    [filteredOutsourceEntries, fxRate]
  );

  // Strict (studio_id, account_id) isolated Freelance Directory tables (zero cross-studio/cross-account leakage)
  const visibleFreelanceAccountTables = useMemo(
    () =>
      groupFreelancersByVisibleAccounts(
        visibleAccounts,
        activeStudioSlug,
        scopedLiveFreelancers
      ),
    [visibleAccounts, activeStudioSlug, scopedLiveFreelancers]
  );

  // Editable Commission Rate (%) and Kurs (Rp/USD) for Performance formulas
  const [commissionRatePct, setCommissionRatePct] = useState<number>(5);
  const [perfKursOverride, setPerfKursOverride] = useState<number | null>(null);
  const effectivePerfKurs = resolveFxRate(perfKursOverride ?? fxRate);

  // Zero #REF! Performance & Bonus Engine — scoped to visibleAccounts for Tier 4 Admin
  const perfSummary = useMemo(
    () =>
      computeZeroRefPerformance({
        record: isTier4Admin ? { ...record, accounts: visibleAccounts } : record,
        orderEntries,
        inboxEntries: scopedInboxEntries,
        adminTargets,
        artistTargets,
        fxRate: effectivePerfKurs,
        commissionRatePct,
      }),
    [
      isTier4Admin,
      record,
      visibleAccounts,
      orderEntries,
      scopedInboxEntries,
      adminTargets,
      artistTargets,
      effectivePerfKurs,
      commissionRatePct,
    ]
  );

  // Per-Account Visual Studio Overview Breakdown (Semua Akun tab)
  const accountOverviewStats = useMemo(() => {
    const raw = visibleAccounts.map((acc, idx) => {
      const counter = computeAccountOrderCounter(orderEntries, acc.id, {
        accounts: visibleAccounts,
        inboxEntries: scopedInboxEntries,
      });
      const accIdLower = acc.id.trim().toLowerCase();
      const accOrders = orderEntries.filter(
        (o) => (o.accountId ?? '').trim().toLowerCase() === accIdLower
      );
      const wip = accOrders.filter((o) => !o.isDone && o.status === 'WIP').length;
      const revision = accOrders.filter(
        (o) => !o.isDone && o.status === 'Revision'
      ).length;
      const waitlist = accOrders.filter(
        (o) => !o.isDone && o.status === 'Waitlist'
      ).length;
      const done = accOrders.filter((o) => o.isDone || o.status === 'Done').length;
      const monthlyReportUSD = getAccountMonthlyUsd(acc);
      // Graviora: LTK accounts contribute Earning (all orders), not Omzet.
      // Graviora LTK accounts: IDR-first Earning (exact Real (Rp) sum), USD from Rupiah.
      const ltkAccIdr =
        isGravioraStudio && isLtkAccount(acc)
          ? summarizeLtkOrdersIdr(accOrders, fxRate).earningIdr +
            usdToIdr(
              Math.max(0, roundUsd(counter.targetEarnUSD - counter.ltkOrderEarnUSD)),
              fxRate
            )
          : null;
      const counterEarnUSD =
        ltkAccIdr !== null
          ? convertIdrToUsdExact(ltkAccIdr, fxRate)
          : isGravioraStudio
            ? counter.targetEarnUSD
            : counter.earnUSD;
      const earnUSD = safeUSD(
        counterEarnUSD > 0 ? counterEarnUSD : monthlyReportUSD
      );
      return {
        id: acc.id,
        accountName: cleanAccountName(acc.name),
        platform: normalizePlatformDisplay(acc.platform),
        earnUSD,
        earnIDR:
          ltkAccIdr !== null && counterEarnUSD > 0 ? ltkAccIdr : usdToIdr(earnUSD, fxRate),
        wip,
        revision,
        waitlist,
        done,
        totalOrders: wip + revision + waitlist + done,
        color: ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length],
      };
    });

    const totalEarn = raw.reduce((sum, item) => sum + item.earnUSD, 0);
    return raw
      .map((item) => ({
        ...item,
        sharePct:
          totalEarn > 0 ? Math.round((item.earnUSD / totalEarn) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.earnUSD - a.earnUSD);
  }, [visibleAccounts, orderEntries, scopedInboxEntries, fxRate, isGravioraStudio]);

  const pipelineStatusBreakdown = useMemo(() => {
    const wip = accountOverviewStats.reduce((s, a) => s + a.wip, 0);
    const revision = accountOverviewStats.reduce((s, a) => s + a.revision, 0);
    const waitlist = accountOverviewStats.reduce((s, a) => s + a.waitlist, 0);
    const done = accountOverviewStats.reduce((s, a) => s + a.done, 0);
    const total = wip + revision + waitlist + done;
    const visibleIdsLower = new Set(
      visibleAccounts.map((a) => a.id.trim().toLowerCase())
    );
    const unmatchedCount = orderEntries.filter(
      (o) => !visibleIdsLower.has((o.accountId ?? '').trim().toLowerCase())
    ).length;
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
    return {
      wip,
      revision,
      waitlist,
      done,
      total,
      unmatchedCount,
      wipPct: pct(wip),
      revisionPct: pct(revision),
      waitlistPct: pct(waitlist),
      donePct: pct(done),
    };
  }, [accountOverviewStats, visibleAccounts, orderEntries]);

  // Form states — Tab 1: Inbox & Orders
  const [showAddInbox, setShowAddInbox] = useState(false);
  const [newInboxAccountId, setNewInboxAccountId] = useState<string>('');
  const [newInboxWeek, setNewInboxWeek] = useState<1 | 2 | 3 | 4>(4);
  const [newInboxDate, setNewInboxDate] = useState(() => `${periodPrefix}-01`);
  const [newInboxClient, setNewInboxClient] = useState('');
  const [newInboxProduct, setNewInboxProduct] = useState('');
  const [newInboxAgreed, setNewInboxAgreed] = useState<number>(300);
  const [newInboxAgreedIdr, setNewInboxAgreedIdr] = useState<number>(1500000);
  const [newInboxIsTransferred, setNewInboxIsTransferred] =
    useState<boolean>(false);
  const [newInboxFeePct, setNewInboxFeePct] = useState<number>(10);
  const [newInboxReal, setNewInboxReal] = useState<number>(270);
  const [newInboxStatus, setNewInboxStatus] =
    useState<InboxEntryStatus>('Place Order');
  const [newInboxPayMethod, setNewInboxPayMethod] =
    useState<DailyPaymentMethod>('VGen Payments');

  const resolvedNewInboxAccountId = useMemo(() => {
    if (
      newInboxAccountId &&
      visibleAccounts.some((acc) => acc.id === newInboxAccountId)
    ) {
      return newInboxAccountId;
    }
    if (
      effectiveAccountId !== 'ALL' &&
      visibleAccounts.some((acc) => acc.id === effectiveAccountId)
    ) {
      return effectiveAccountId;
    }
    return visibleAccounts[0]?.id ?? '';
  }, [newInboxAccountId, effectiveAccountId, visibleAccounts]);

  const resolvedNewInboxAccount = useMemo(
    () =>
      visibleAccounts.find((acc) => acc.id === resolvedNewInboxAccountId) ??
      null,
    [visibleAccounts, resolvedNewInboxAccountId]
  );

  const isNewInboxLtk = Boolean(
    resolvedNewInboxAccount && isLtkAccount(resolvedNewInboxAccount)
  );

  const newInboxRailOptions = useMemo(
    () =>
      buildRailOptionsForRow(
        resolvedNewInboxAccount?.platform,
        newInboxPayMethod
      ),
    [resolvedNewInboxAccount?.platform, newInboxPayMethod]
  );

  useEffect(() => {
    if (!resolvedNewInboxAccount) return;
    const defaultRail = getDefaultPaymentRailForPlatform(
      resolvedNewInboxAccount.platform
    );
    const defaultFee = getPlatformFeeSpec(
      resolvedNewInboxAccount.platform,
      defaultRail
    ).feePercent;
    setNewInboxPayMethod(defaultRail);
    setNewInboxFeePct(defaultFee);
    setNewInboxReal(calculateNetWithCustomFee(newInboxAgreed, defaultFee));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedNewInboxAccount?.id, resolvedNewInboxAccount?.platform]);

  const [showAddOrder, setShowAddOrder] = useState(false);
  const [newOrdClient, setNewOrdClient] = useState('');
  const [newOrdProduct, setNewOrdProduct] = useState('');
  const [newOrdExecutor, setNewOrdExecutor] =
    useState<OrderExecutorType>('Team');
  const [newOrdTalent1, setNewOrdTalent1] = useState('');
  const [newOrdTalent2, setNewOrdTalent2] = useState('');
  const [newOrdTalent3, setNewOrdTalent3] = useState('');
  const [newOrdInDate, setNewOrdInDate] = useState(() => `${periodPrefix}-01`);
  const [newOrdDeadline, setNewOrdDeadline] = useState(
    () => `${periodPrefix}-15`
  );
  const [newOrdRealUSD, setNewOrdRealUSD] = useState<number>(450);
  const [newOrdRealIdr, setNewOrdRealIdr] = useState<number>(1500000);
  const [newOrdPartialIdr, setNewOrdPartialIdr] = useState<number>(0);
  const [newOrdIsTransferred, setNewOrdIsTransferred] =
    useState<boolean>(false);
  const [newOrdStatus, setNewOrdStatus] = useState<OrderEntryStatus>('WIP');
  const [newOrdPartialUSD, setNewOrdPartialUSD] = useState<number>(225);
  const [newOrdBoostUSD, setNewOrdBoostUSD] = useState<number>(0);
  const [newOrdPayMethod, setNewOrdPayMethod] =
    useState<DailyPaymentMethod>('VGen Payments');

  const newOrdTargetAccount = useMemo(
    () =>
      effectiveAccountId !== 'ALL'
        ? (visibleAccounts.find((a) => a.id === effectiveAccountId) ??
          visibleAccounts[0] ??
          null)
        : (visibleAccounts[0] ?? null),
    [effectiveAccountId, visibleAccounts]
  );
  const isNewOrdLtk = Boolean(
    newOrdTargetAccount && isLtkAccount(newOrdTargetAccount)
  );
  const newOrdRailOptions = useMemo(
    () =>
      buildRailOptionsForRow(newOrdTargetAccount?.platform, newOrdPayMethod),
    [newOrdTargetAccount?.platform, newOrdPayMethod]
  );

  useEffect(() => {
    if (!newOrdTargetAccount) return;
    setNewOrdPayMethod(
      getDefaultPaymentRailForPlatform(newOrdTargetAccount.platform)
    );
  }, [newOrdTargetAccount?.id, newOrdTargetAccount?.platform]);

  // Form & 2-Tab states — Tab 2: Outsource (Lempar Kerjaan)
  const [outsourceSubTab, setOutsourceSubTab] = useState<'project' | 'payment'>(
    'project'
  );
  const [outsourceDoneFilter, setOutsourceDoneFilter] = useState<
    'belum_done' | 'done' | 'all'
  >('belum_done');
  const [outsourcePayFilter, setOutsourcePayFilter] = useState<
    'unpaid' | 'paid' | 'all'
  >('unpaid');
  const [customFocusTagInput, setCustomFocusTagInput] = useState('');
  const [showAddOutsource, setShowAddOutsource] = useState(false);
  const [openFocusTagRowId, setOpenFocusTagRowId] = useState<string | null>(
    null
  );
  const [newOutAccountId, setNewOutAccountId] = useState('');
  const [newOutClient, setNewOutClient] = useState('');
  const [newOutFreelancer, setNewOutFreelancer] = useState('');
  const [newOutProduct, setNewOutProduct] = useState('');
  const [newOutDetails, setNewOutDetails] = useState('');
  const [newOutExecutor, setNewOutExecutor] = useState<
    'Freelance Dalam' | 'Freelance Luar'
  >('Freelance Luar');
  const [newOutBriefDate, setNewOutBriefDate] = useState(() =>
    getDefaultBriefDateForPeriod(periodPrefix)
  );
  const [newOutDeadline, setNewOutDeadline] = useState(
    DEFAULT_OUTSOURCE_DEADLINE
  );
  const [newOutRealUSD, setNewOutRealUSD] = useState<number>(320);
  const [newOutBudgetIDR, setNewOutBudgetIDR] = useState<number>(1700000);
  const [newOutDealIDR, setNewOutDealIDR] = useState<number>(1550000);
  const [newOutFocus, setNewOutFocus] = useState<string[]>([
    'Sketch',
    'Line Art',
  ]);

  // Keep + Tambah Brief account pre-selected & strictly scoped to visibleAccounts
  useEffect(() => {
    const preferredId =
      activeOutsourceAccount?.id ?? visibleAccounts[0]?.id ?? '';
    if (
      !newOutAccountId ||
      !visibleAccounts.some((acc) => acc.id === newOutAccountId) ||
      (activeOutsourceAccount && newOutAccountId !== activeOutsourceAccount.id)
    ) {
      setNewOutAccountId(preferredId);
    }
  }, [activeOutsourceAccount, visibleAccounts, newOutAccountId]);

  // Form states — Tab 3: Freelance Directory (Unified Add/Edit Modal + Dynamic Focus Tags)
  const [freelancerModalOpen, setFreelancerModalOpen] = useState(false);
  const [editingFreelancerId, setEditingFreelancerId] = useState<string | null>(
    null
  );
  const [flAccountId, setFlAccountId] = useState('');
  const [flName, setFlName] = useState('');
  const [flCat, setFlCat] = useState<FreelanceCategory>('Luar (Personal)');
  const [flWa, setFlWa] = useState('');
  const [flProducts, setFlProducts] = useState('');
  const [flFocus, setFlFocus] = useState<string[]>([]);
  const [flRating, setFlRating] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [flModalNewTag, setFlModalNewTag] = useState('');

  const persistStudioFocusTagPalette = async (nextTags: string[]) => {
    const clean = normalizeFocusTagList(nextTags);
    setStudioCustomFocusTags(clean);
    setSavingPaletteTags(true);
    try {
      const res = await fetch('/api/freelancers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_studio_tags',
          studio_id: activeStudioSlug,
          custom_focus_tags: clean,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        customFocusTags?: string[];
        error?: string;
      };
      if (!res.ok || !json?.ok) {
        setFreelancerError(json?.error || 'Gagal menyimpan daftar tag studio.');
      } else if (Array.isArray(json.customFocusTags)) {
        setStudioCustomFocusTags(json.customFocusTags);
      }
    } catch {
      setFreelancerError('Gagal menyimpan daftar tag studio.');
    } finally {
      setSavingPaletteTags(false);
    }
  };

  const handleAddTagToStudioPalette = async (
    rawTag: string,
    alsoSelectInModal = false
  ) => {
    const { tags: nextPalette, addedTag } = addFocusTagToPalette(
      studioFocusTagPalette,
      rawTag
    );
    if (!addedTag) return;
    if (alsoSelectInModal) {
      setFlFocus((prev) =>
        prev.some((t) => t.toLowerCase() === addedTag.toLowerCase())
          ? prev
          : [...prev, addedTag]
      );
      setFlModalNewTag('');
    } else {
      setNewPaletteTagInput('');
    }
    await persistStudioFocusTagPalette(nextPalette);
  };

  const handleRemoveTagFromStudioPalette = async (tagToRemove: string) => {
    const nextPalette = removeFocusTagFromPalette(
      studioFocusTagPalette,
      tagToRemove
    );
    await persistStudioFocusTagPalette(nextPalette);
  };

  const openAddFreelancerModal = (preselectedAccountId?: string) => {
    const fallbackAccountId =
      preselectedAccountId &&
      visibleAccounts.some((a) => a.id === preselectedAccountId)
        ? preselectedAccountId
        : (visibleAccounts[0]?.id ?? '');
    setEditingFreelancerId(null);
    setFlAccountId(fallbackAccountId);
    setFlName('');
    setFlCat('Luar (Personal)');
    setFlWa('');
    setFlProducts('');
    setFlFocus([]);
    setFlRating(5);
    setFlModalNewTag('');
    setFreelancerError(null);
    setFreelancerModalOpen(true);
  };

  const openEditFreelancerModal = (fl: ScopedFreelancerLike) => {
    setEditingFreelancerId(fl.id);
    setFlAccountId(fl.account_id);
    setFlName(fl.name);
    setFlCat(fl.category);
    setFlWa(fl.whatsapp_url || '');
    setFlProducts((fl.products ?? []).join(', '));
    setFlFocus([...(fl.focus_tags ?? [])]);
    setFlRating(fl.rating);
    setFlModalNewTag('');
    setFreelancerError(null);
    setFreelancerModalOpen(true);
  };

  const { isBusy: isSavingFreelancerLocked, runLocked: runFreelancerSaveLocked } =
    useSubmitLock();

  const handleSaveFreelancerModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = flName.trim();
    const resolvedAccountId = visibleAccounts.some((a) => a.id === flAccountId)
      ? flAccountId
      : (visibleAccounts[0]?.id ?? '');
    if (!cleanName) {
      setFreelancerError('Nama freelancer wajib diisi.');
      return;
    }
    if (!resolvedAccountId) {
      setFreelancerError('Akun market tujuan wajib dipilih.');
      return;
    }

    const parsedProducts = flProducts
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const normalizedFocus = normalizeFocusTagList(flFocus);

    await runFreelancerSaveLocked(async () => {
      setSavingFreelancer(true);
      setFreelancerError(null);
      try {
        const res = await fetch('/api/freelancers', {
          method: editingFreelancerId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(editingFreelancerId ? { id: editingFreelancerId } : {}),
            studio_id: activeStudioSlug,
            account_id: resolvedAccountId,
            name: cleanName,
            category: flCat,
            whatsapp_url: flWa.trim(),
            products: parsedProducts,
            focus_tags: normalizedFocus,
            rating: flRating,
            notes: '',
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          freelancer?: ScopedFreelancerLike;
          error?: string;
        };
        if (!res.ok || !json?.ok || !json.freelancer) {
          throw new Error(
            json?.error || `Gagal menyimpan data freelancer (HTTP ${res.status}).`
          );
        }
        const saved = json.freelancer;
        invalidateClientFetchCache('/api/freelancers');
        setLiveFreelancers((prev) =>
          editingFreelancerId
            ? prev.map((f) => (f.id === saved.id ? saved : f))
            : [...prev, saved].sort((a, b) => a.name.localeCompare(b.name))
        );
        setFreelancerModalOpen(false);
        setEditingFreelancerId(null);
        setFreelancerToast(
          `Freelancer ${saved.name} berhasil ${
            editingFreelancerId ? 'diperbarui' : 'ditambahkan'
          }.`
        );
      } catch (err) {
        setFreelancerError(
          err instanceof Error ? err.message : 'Gagal menyimpan data freelancer.'
        );
      } finally {
        setSavingFreelancer(false);
      }
    });
  };

  // Form states — Tab 4: Overtime
  const [showAddOvertime, setShowAddOvertime] = useState(false);
  const [newOtMember, setNewOtMember] = useState('');
  const [newOtRole, setNewOtRole] = useState<'Admin' | 'Artist' | 'Koordinator'>(
    'Artist'
  );
  const [newOtDate, setNewOtDate] = useState(() => `${periodPrefix}-01`);
  const [newOtHours, setNewOtHours] = useState<number>(3);
  const [newOtRate, setNewOtRate] = useState<number>(50000);
  const [newOtNote, setNewOtNote] = useState('');

  // Reset transient forms/selection & sync default period dates when studio or period changes
  useEffect(() => {
    setShowAddInbox(false);
    setShowAddOrder(false);
    setShowAddOutsource(false);
    setShowAddOvertime(false);
    setShowAdminDrawer(false);
    setFreelancerModalOpen(false);
    setEditingFreelancerId(null);
    setOpenFocusTagRowId(null);
    setNewInboxDate(`${periodPrefix}-01`);
    setNewOrdInDate(`${periodPrefix}-01`);
    setNewOrdDeadline(`${periodPrefix}-15`);
    setNewOutBriefDate(getDefaultBriefDateForPeriod(periodPrefix));
    setNewOutDeadline(DEFAULT_OUTSOURCE_DEADLINE);
    setNewOtDate(`${periodPrefix}-01`);
    setAdminDrawerError(null);
    setAdminDrawerSuccess(null);
    setExtrasError(null);
    setExtrasSaveState('idle');
    pendingExtrasRetryRef.current = null;
    if (extrasDebounceRef.current) {
      clearTimeout(extrasDebounceRef.current);
      extrasDebounceRef.current = null;
    }
    setCommissionRatePct(5);
    setPerfKursOverride(null);
    setTargetEarnUSD(store.monthlyTargetUSDByStudio?.[studioId] ?? 2000);
    setStudioTargetUsd(store.studioTargetUSDByStudio?.[studioId] ?? 0);
    setSelectedOutsourceAccountId('');
  }, [
    studioId,
    periodPrefix,
    store.monthlyTargetUSDByStudio,
    store.studioTargetUSDByStudio,
  ]);

  useEffect(() => {
    let cancelled = false;
    void fetchStudioExtrasFromServer(periodPrefix, studioId).then((res) => {
      if (cancelled || res.stale) return;
      if (!res.ok) {
        setExtrasError(res.error || 'Gagal memuat data performa & lembur dari server.');
        setExtrasSaveState('error');
        return;
      }
      if (res.persisted) {
        applyStudioExtrasToStore(
          studioId,
          periodPrefix,
          res.extras,
          res.customPlatforms
        );
        const dp = res.extras?.dailyParams;
        if (
          typeof dp?.studioTargetUsd === 'number' &&
          Number.isFinite(dp.studioTargetUsd)
        ) {
          setStudioTargetUsd(Math.max(0, dp.studioTargetUsd));
        } else {
          setStudioTargetUsd(0);
        }
        if (dp) {
          if (
            typeof dp.monthlyTargetUsd === 'number' &&
            Number.isFinite(dp.monthlyTargetUsd)
          ) {
            setTargetEarnUSD(Math.max(100, dp.monthlyTargetUsd));
          }
          if (
            typeof dp.commissionRatePct === 'number' &&
            Number.isFinite(dp.commissionRatePct)
          ) {
            setCommissionRatePct(Math.max(0, Math.min(100, dp.commissionRatePct)));
          }
          if (dp.perfKursOverride !== undefined) {
            setPerfKursOverride(dp.perfKursOverride);
          }
        }
      } else {
        setStudioTargetUsd(0);
        applyStudioExtrasToStore(studioId, periodPrefix, {
          dailyParams: { studioTargetUsd: 0 },
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studioId, periodPrefix, applyStudioExtrasToStore]);

  // Handlers — Tab 1: Inbox
  const handleAddInbox = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    if (!newInboxClient.trim()) return;
    const accId =
      resolvedNewInboxAccountId || (visibleAccounts[0]?.id ?? '');
    if (!accId) return;

    void runDailyCreateLocked(
      () => {
        const ltkIdr = safeIDR(newInboxAgreedIdr);
        const ltkUsd = convertIdrToUsdExact(ltkIdr, fxRate);
        const entry: InboxProgressEntry = isNewInboxLtk
          ? {
              id: generateUniqueEntryUuid(),
              studioId,
              accountId: accId,
              week: newInboxWeek,
              date: newInboxDate,
              clientName: newInboxClient.trim(),
              product: newInboxProduct.trim() || 'LTK Commission',
              agreedIdr: ltkIdr,
              agreedValueUSD: ltkUsd,
              realValueUSD: ltkUsd,
              feePct: 0,
              isTransferred: newInboxIsTransferred,
              status: newInboxStatus,
              paymentMethod: newInboxIsTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar',
            }
          : {
              id: generateUniqueEntryUuid(),
              studioId,
              accountId: accId,
              week: newInboxWeek,
              date: newInboxDate,
              clientName: newInboxClient.trim(),
              product: newInboxProduct.trim() || 'Custom Commission',
              agreedValueUSD: safeUSD(newInboxAgreed),
              realValueUSD: safeUSD(newInboxReal),
              feePct: newInboxFeePct,
              status: newInboxStatus,
              paymentMethod: newInboxPayMethod,
            };

        updateStudioInboxEntries(studioId, (prev) => [entry, ...prev]);
        void flushPendingSupabaseSync();
        setNewInboxClient('');
        setNewInboxProduct('');
        setNewInboxIsTransferred(false);
        setShowAddInbox(false);
      },
      { minLockMs: 250 }
    );
  };

  const handlePatchInbox = useCallback(
    (id: string, patch: Partial<InboxProgressEntry>) => {
      if (isPeriodLockedForCurrentUser) return;
      updateStudioInboxEntries(studioId, (prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    [isPeriodLockedForCurrentUser, studioId, updateStudioInboxEntries]
  );

  const handleDeleteInbox = useCallback(
    (id: string) => {
      if (isPeriodLockedForCurrentUser) return;
      updateStudioInboxEntries(studioId, (prev) =>
        prev.filter((item) => item.id !== id)
      );
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, studioId, updateStudioInboxEntries]
  );

  // Handlers — Tab 1: Order Progress
  const handleAddOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    if (!newOrdClient.trim()) return;
    const accId =
      effectiveAccountId !== 'ALL' &&
      visibleAccounts.some((a) => a.id === effectiveAccountId)
        ? effectiveAccountId
        : (visibleAccounts[0]?.id ?? '');
    if (!accId) return;

    void runDailyCreateLocked(
      () => {
        const ltkRealIdr = safeIDR(newOrdRealIdr);
        const ltkPartialIdr = safeIDR(newOrdPartialIdr);
        const ltkRealUsd = convertIdrToUsdExact(ltkRealIdr, fxRate);
        const ltkPartialUsd = convertIdrToUsdExact(ltkPartialIdr, fxRate);
        const entry: OrderProgressEntry = isNewOrdLtk
          ? {
              id: generateUniqueEntryUuid(),
              studioId,
              accountId: accId,
              clientName: newOrdClient.trim(),
              product: newOrdProduct.trim() || 'LTK Order',
              executorType: newOrdExecutor,
              talent1: newOrdTalent1.trim() || 'Ravier',
              talent2: newOrdTalent2.trim(),
              talent3: newOrdTalent3.trim(),
              orderInDate: newOrdInDate,
              deadlineDate: newOrdDeadline,
              agreedValueUSD: ltkRealUsd,
              realValueUSD: ltkRealUsd,
              realIdr: ltkRealIdr,
              partialIdr: ltkPartialIdr,
              isTransferred: newOrdIsTransferred,
              status: newOrdStatus,
              isDone: newOrdStatus === 'Done',
              partialUSD: ltkPartialUsd,
              boostTipUSD: safeUSD(newOrdBoostUSD),
              paymentMethod: newOrdIsTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar',
            }
          : {
              id: generateUniqueEntryUuid(),
              studioId,
              accountId: accId,
              clientName: newOrdClient.trim(),
              product: newOrdProduct.trim() || 'Anime Illustration',
              executorType: newOrdExecutor,
              talent1: newOrdTalent1.trim() || 'Ravier',
              talent2: newOrdTalent2.trim(),
              talent3: newOrdTalent3.trim(),
              orderInDate: newOrdInDate,
              deadlineDate: newOrdDeadline,
              realValueUSD: safeUSD(newOrdRealUSD),
              status: newOrdStatus,
              isDone: newOrdStatus === 'Done',
              partialUSD: safeUSD(newOrdPartialUSD),
              boostTipUSD: safeUSD(newOrdBoostUSD),
              paymentMethod: newOrdPayMethod,
            };

        updateStudioOrderEntries(studioId, (prev) => [entry, ...prev]);
        void flushPendingSupabaseSync();
        setNewOrdClient('');
        setNewOrdProduct('');
        setNewOrdTalent2('');
        setNewOrdTalent3('');
        setNewOrdPartialIdr(0);
        setNewOrdIsTransferred(false);
        setShowAddOrder(false);
      },
      { minLockMs: 250 }
    );
  };

  const handlePatchOrder = useCallback(
    (id: string, patch: Partial<OrderProgressEntry>) => {
      if (isPeriodLockedForCurrentUser) return;
      updateStudioOrderEntries(studioId, (prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const next = { ...item, ...patch };
          if (patch.isDone !== undefined) {
            next.status = patch.isDone
              ? 'Done'
              : item.status === 'Done'
                ? 'WIP'
                : item.status;
          } else if (patch.status !== undefined) {
            next.isDone = patch.status === 'Done';
          }
          return next;
        })
      );
    },
    [isPeriodLockedForCurrentUser, studioId, updateStudioOrderEntries]
  );

  const handleDeleteOrder = useCallback(
    (id: string) => {
      if (isPeriodLockedForCurrentUser) return;
      updateStudioOrderEntries(studioId, (prev) =>
        prev.filter((item) => item.id !== id)
      );
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, studioId, updateStudioOrderEntries]
  );

  // Handlers — Tab 2: Outsource (Lempar Kerjaan — Multi-Freelancer up to 3 + 30% Budget Guardrail)
  const handleAddOutsource = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    if (!newOutClient.trim()) return;
    void runDailyCreateLocked(
      () => {
        // Strictly resolve account ONLY from viewer's accessible visibleAccounts (never studio.accounts[0] or studioId!)
        const acc =
          visibleAccounts.find((a) => a.id === newOutAccountId) ??
          activeOutsourceAccount ??
          visibleAccounts[0] ??
          null;
        if (!acc) return;

        const realValUsd = safeUSD(newOutRealUSD);
        const dealIDR = safeIDR(newOutDealIDR);
        const guardrail = calculateOutsourceGuardrail({
          realValueUsd: realValUsd,
          freelancers: [{ dealFeeIdr: dealIDR }],
          fxRate,
        });
        const autoBudgetIDR = guardrail.maxBudgetIdr;
        const dealUSD = guardrail.freelancers[0]?.dealFeeUsd ?? 0;
        const initialFreelancerName = newOutFreelancer.trim() || 'Freelancer';
        const entryId = generateUniqueEntryUuid();

        const initialSlot: OutsourceFreelancerSlot = {
          id: `${entryId}-fl-1`,
          freelancerName: initialFreelancerName,
          roleTag: newOutFocus[0] ?? 'Full',
          progress: 'Queue',
          isDone: false,
          isPaid: false,
          dealFeeUSD: dealUSD,
          dealFeeIDR: dealIDR,
          executorType: newOutExecutor,
        };

        const resolvedBriefDate =
          newOutBriefDate.trim() || getDefaultBriefDateForPeriod(periodPrefix);

        const entry: OutsourceEntry = {
          id: entryId,
          studioId,
          accountId: acc.id,
          createdBy: store.currentViewer.dbUserId ?? null,
          briefDate: resolvedBriefDate,
          clientName: newOutClient.trim(),
          platform: acc.platform,
          accountName: acc.name,
          freelancerName: initialFreelancerName,
          product: newOutProduct.trim() || 'Character Illustration',
          details: newOutDetails.trim() || 'Brief via Discord Studio',
          executorType: newOutExecutor,
          deadline: newOutDeadline.trim(),
          realValueUSD: realValUsd,
          budgetFeeIDR: autoBudgetIDR,
          dealFeeIDR: dealIDR,
          focusAreas: newOutFocus.length > 0 ? newOutFocus : ['Full'],
          freelancers: [initialSlot],
          isDone: false,
          isPaid: false,
        };

        updateStudioOutsourceEntries(studioId, (prev) => [entry, ...prev]);
        void flushPendingSupabaseSync();
        setNewOutClient('');
        setNewOutProduct('');
        setNewOutDetails('');
        setNewOutBriefDate(getDefaultBriefDateForPeriod(periodPrefix));
        setNewOutDeadline(DEFAULT_OUTSOURCE_DEADLINE);
        setShowAddOutsource(false);
      },
      { minLockMs: 250 }
    );
  };

  const handlePatchOutsource = (
    id: string,
    patch: Partial<OutsourceEntry>
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, ...patch };
        if (patch.accountId !== undefined) {
          const matchedAcc = visibleAccounts.find(
            (a) => a.id === patch.accountId
          );
          if (matchedAcc) {
            next.accountId = matchedAcc.id;
            next.accountName = matchedAcc.name;
            next.platform = matchedAcc.platform;
          }
        }
        if (patch.realValueUSD !== undefined) {
          next.budgetFeeIDR = calculateOutsourceGuardrail({
            realValueUsd: patch.realValueUSD,
            freelancers: [],
            fxRate,
          }).maxBudgetIdr;
        }
        if (patch.isDone !== undefined || patch.isPaid !== undefined) {
          const currentSlots = getNormalizedOutsourceFreelancers(item, fxRate);
          const updatedSlots = currentSlots.map((slot) => ({
            ...slot,
            ...(patch.isDone !== undefined
              ? {
                  isDone: Boolean(patch.isDone),
                  progress: patch.isDone
                    ? ('Done' as OutsourceSlotProgress)
                    : slot.progress === 'Done'
                      ? ('WIP' as OutsourceSlotProgress)
                      : slot.progress,
                }
              : {}),
            ...(patch.isPaid !== undefined
              ? { isPaid: Boolean(patch.isPaid) }
              : {}),
          }));
          const derived = deriveOutsourceProjectFlags(updatedSlots);
          next.freelancers = updatedSlots;
          next.isDone = derived.isDone;
          next.isPaid = derived.isPaid;
        }
        return next;
      })
    );
  };

  const handleAddOutsourceFreelancerSlot = (entryId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.map((item) => {
        if (item.id !== entryId) return item;
        const currentSlots = getNormalizedOutsourceFreelancers(item, fxRate);
        if (currentSlots.length >= 3) return item;
        const nextSlot: OutsourceFreelancerSlot = {
          id: `${entryId}-fl-${generateUniqueEntryUuid().slice(0, 8)}`,
          freelancerName: '',
          roleTag: '',
          progress: 'Queue',
          isDone: false,
          isPaid: false,
          dealFeeUSD: 0,
          dealFeeIDR: 0,
          executorType: item.executorType,
        };
        const nextSlots = [...currentSlots, nextSlot];
        const derived = deriveOutsourceProjectFlags(nextSlots);
        return {
          ...item,
          freelancers: nextSlots,
          isDone: derived.isDone,
          isPaid: derived.isPaid,
        };
      })
    );
    void flushPendingSupabaseSync();
  };

  const handlePatchOutsourceFreelancerSlot = (
    entryId: string,
    slotId: string,
    patch: Partial<OutsourceFreelancerSlot>
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.map((item) => {
        if (item.id !== entryId) return item;
        const currentSlots = getNormalizedOutsourceFreelancers(item, fxRate);
        const nextSlots = currentSlots.map((slot) => {
          if (slot.id !== slotId) return slot;
          const updated = { ...slot, ...patch };
          if (patch.isDone !== undefined) {
            updated.isDone = Boolean(patch.isDone);
            updated.progress = patch.isDone
              ? 'Done'
              : slot.progress === 'Done'
                ? 'WIP'
                : slot.progress;
          } else if (patch.progress !== undefined) {
            updated.isDone = patch.progress === 'Done';
          }
          if (patch.isPaid !== undefined) {
            updated.isPaid = Boolean(patch.isPaid);
          }
          if (
            patch.dealFeeUSD !== undefined &&
            patch.dealFeeIDR === undefined
          ) {
            const usd = Math.max(0, safeUSD(patch.dealFeeUSD));
            updated.dealFeeUSD = usd;
            updated.dealFeeIDR = usdToIdr(usd, fxRate);
          } else if (
            patch.dealFeeIDR !== undefined &&
            patch.dealFeeUSD === undefined
          ) {
            const idr = Math.max(0, safeIDR(patch.dealFeeIDR));
            updated.dealFeeIDR = idr;
            updated.dealFeeUSD = idrToUsd(idr, fxRate);
          }
          return updated;
        });

        const guardrail = calculateOutsourceGuardrail({
          realValueUsd: item.realValueUSD,
          freelancers: nextSlots,
          fxRate,
        });
        const primaryName =
          nextSlots[0]?.freelancerName.trim() || item.freelancerName;
        const primaryExecutor =
          nextSlots[0]?.executorType ?? item.executorType;
        const derived = deriveOutsourceProjectFlags(nextSlots, {
          isDone: item.isDone,
          isPaid: item.isPaid,
        });

        return {
          ...item,
          freelancers: nextSlots,
          freelancerName: primaryName,
          executorType: primaryExecutor,
          dealFeeIDR: guardrail.totalDealIdr,
          budgetFeeIDR: guardrail.maxBudgetIdr,
          isDone: derived.isDone,
          isPaid: derived.isPaid,
        };
      })
    );
  };

  const handleRemoveOutsourceFreelancerSlot = (
    entryId: string,
    slotId: string
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.map((item) => {
        if (item.id !== entryId) return item;
        const currentSlots = getNormalizedOutsourceFreelancers(item, fxRate);
        if (currentSlots.length <= 1) return item;
        const nextSlots = currentSlots.filter((s) => s.id !== slotId);
        const guardrail = calculateOutsourceGuardrail({
          realValueUsd: item.realValueUSD,
          freelancers: nextSlots,
          fxRate,
        });
        const derived = deriveOutsourceProjectFlags(nextSlots);
        return {
          ...item,
          freelancers: nextSlots,
          freelancerName:
            nextSlots[0]?.freelancerName.trim() || item.freelancerName,
          dealFeeIDR: guardrail.totalDealIdr,
          budgetFeeIDR: guardrail.maxBudgetIdr,
          isDone: derived.isDone,
          isPaid: derived.isPaid,
        };
      })
    );
    void flushPendingSupabaseSync();
  };

  const handleToggleOutsourceFocus = (id: string, tag: string) => {
    if (isPeriodLockedForCurrentUser) return;
    const cleanTag = tag.trim();
    if (!cleanTag) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const exists = item.focusAreas.includes(cleanTag);
        const nextAreas = exists
          ? item.focusAreas.filter((t) => t !== cleanTag)
          : [...item.focusAreas, cleanTag];
        return {
          ...item,
          focusAreas: nextAreas,
        };
      })
    );
    void flushPendingSupabaseSync();
  };

  const handleDeleteOutsource = (id: string) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioOutsourceEntries(studioId, (prev) =>
      prev.filter((item) => item.id !== id)
    );
    void flushPendingSupabaseSync();
  };

  // Handlers — Tab 3: Live Database Freelance (strictly per studio_id + account_id, independent of month lock)
  const handleSetFreelancerRating = async (
    id: string,
    rating: 1 | 2 | 3 | 4 | 5
  ) => {
    const prevSnapshot = liveFreelancers;
    setLiveFreelancers((prev) =>
      prev.map((f) => (f.id === id ? { ...f, rating } : f))
    );
    try {
      const res = await fetch('/api/freelancers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, rating }),
      });
      if (!res.ok) {
        setLiveFreelancers(prevSnapshot);
      }
    } catch {
      setLiveFreelancers(prevSnapshot);
    }
  };

  const handleDeleteFreelancer = async (fl: ScopedFreelancerLike) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Hapus freelancer "${fl.name}" dari akun ini?`)
    ) {
      return;
    }
    const prevSnapshot = liveFreelancers;
    setLiveFreelancers((prev) => prev.filter((f) => f.id !== fl.id));
    try {
      const res = await fetch(
        `/api/freelancers?id=${encodeURIComponent(fl.id)}`,
        { method: 'DELETE' }
      );
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json?.ok) {
        setLiveFreelancers(prevSnapshot);
        setFreelancerError(json?.error || 'Gagal menghapus freelancer.');
      } else {
        invalidateClientFetchCache('/api/freelancers');
        setFreelancerToast(`Freelancer ${fl.name} dihapus.`);
      }
    } catch {
      setLiveFreelancers(prevSnapshot);
      setFreelancerError('Gagal menghapus freelancer.');
    }
  };

  const handleAddArtistPerfRow = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPerformanceReadOnly || !newArtistPerfName.trim()) return;
    const newRow: ArtistPerformanceTarget = {
      id: `art-perf-${generateUniqueEntryUuid()}`,
      studioId,
      artistName: newArtistPerfName.trim(),
      role: newArtistPerfRole.trim() || 'Core Studio Artist',
      targetUSD: Math.max(0, safeUSD(newArtistPerfTargetUsd)),
      bonusPoolIDR:
        perfSummary.artistRows[0]?.bonusPoolIDR ??
        artistTargets[0]?.bonusPoolIDR ??
        1000000,
      sharePct: Math.max(0, Math.min(100, safeUSD(newArtistPerfSharePct))),
    };
    const currentSaved = store.artistPerformance[studioId] ?? [];
    const base = currentSaved.length > 0 ? currentSaved : artistTargets;
    const nextList = [...base, newRow];
    updateStudioArtistPerformance(studioId, () => nextList);
    scheduleDailyExtrasSave({ artistPerformance: nextList }, true);
    setNewArtistPerfName('');
    setShowAddArtistPerf(false);
  };

  const handleRemoveArtistPerfRow = (artistRowId: string) => {
    if (isPerformanceReadOnly) return;
    const currentSaved = store.artistPerformance[studioId] ?? [];
    const base = currentSaved.length > 0 ? currentSaved : artistTargets;
    const nextList = base.filter((a) => a.id !== artistRowId);
    updateStudioArtistPerformance(studioId, () => nextList);
    scheduleDailyExtrasSave({ artistPerformance: nextList }, true);
  };

  // Handlers — Tab 4: Performance & Overtime
  const handleAddOvertime = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    if (!newOtMember.trim()) return;
    void runDailyCreateLocked(
      () => {
        const hrs = Math.max(1, safeIDR(newOtHours));
        const rate = Math.max(0, safeIDR(newOtRate));
        const item: OvertimeEntry = {
          id: `ot-${generateUniqueEntryUuid()}`,
          studioId,
          memberName: newOtMember.trim(),
          role: newOtRole,
          date: newOtDate,
          hours: hrs,
          projectNote: newOtNote.trim() || 'Lembur Produksi / Shift Malam',
          ratePerHourIDR: rate,
          totalOvertimeIDR: calculateOvertimeTotal(hrs, rate),
          isApproved: true,
        };
        const currentLogs = store.overtimeEntries[studioId] ?? [];
        const nextList = [item, ...currentLogs];
        updateStudioOvertimeEntries(studioId, () => nextList);
        scheduleDailyExtrasSave({ overtimeLogs: nextList }, true);
        setNewOtMember('');
        setNewOtNote('');
        setShowAddOvertime(false);
      },
      { minLockMs: 250 }
    );
  };

  // Export CSV & DOC specs
  const exportCsvRows = useMemo(() => {
    return orderEntries.map((o) => ({
      Studio: studioId,
      Account_ID: o.accountId,
      Client: o.clientName,
      Product: o.product,
      Executor: o.executorType,
      Talent_1: o.talent1,
      Talent_2: o.talent2,
      Talent_3: o.talent3 ?? '',
      Order_In: o.orderInDate,
      Deadline: o.deadlineDate,
      Real_Value_USD: o.realValueUSD,
      Status: o.status,
      Done: o.isDone ? 'YES' : 'NO',
      Partial_USD: o.partialUSD,
      Boost_Tip_USD: o.boostTipUSD,
      Payment_Method: o.paymentMethod,
    }));
  }, [orderEntries, studioId]);

  const exportDocSections: DocSectionSpec[] = useMemo(() => {
    return [
      {
        heading: `01. Order Progress & Auto-Counter (${studioId} · ${activeMonth})`,
        metrics: [
          {
            label: 'REALIZED EARN',
            value: `${formatUSD(orderCounter.earnUSD)} (${orderCounter.earnCount})`,
          },
          {
            label: 'BOOST / TIP',
            value: `${formatUSD(orderCounter.boostUSD)} (${orderCounter.boostCount})`,
          },
          {
            label: 'PARTIAL',
            value: `${formatUSD(orderCounter.partialUSD)} (${orderCounter.partialCount})`,
          },
          {
            label: 'QUEUE / DONE',
            value: `${orderCounter.queueCount} Queue / ${orderCounter.doneCount} Done`,
          },
        ],
        tableHeaders: [
          'Client',
          'Product',
          'Executor',
          'Talent (Max 3)',
          'Deadline',
          'Real ($)',
          'Status',
          'Payment',
        ],
        tableRows: orderEntries.map((o) => [
          o.clientName,
          o.product,
          o.executorType,
          [o.talent1, o.talent2, o.talent3].filter(Boolean).join(' / '),
          o.deadlineDate,
          formatUSD(o.realValueUSD),
          o.isDone ? '[✓] DONE' : o.status,
          o.paymentMethod,
        ]),
      },
      {
        heading: `02. Lempar Kerjaan (Outsource Summary — ${studioId})`,
        metrics: [
          {
            label: 'Transferred [✓]',
            value: `${formatIDR(
              outsourceSummary.transferSplit.transferredIDR
            )} (${outsourceSummary.transferSplit.transferredCount} Project)`,
          },
          {
            label: 'Belum Transfer [X]',
            value: `${formatIDR(
              outsourceSummary.transferSplit.belumTransferIDR
            )} (${outsourceSummary.transferSplit.belumTransferCount} Project)`,
          },
          {
            label: 'Dalam vs Luar Split',
            value: `Dalam ${outsourceSummary.dalamVsLuar.dalamPct}% / Luar ${outsourceSummary.dalamVsLuar.luarPct}%`,
          },
        ],
      },
      {
        heading: `03. Performa & Bonus Zero #REF! (${studioId})`,
        tableHeaders: [
          'Nama',
          'Divisi / Akun',
          'Pendapatan ($)',
          'Target ($)',
          'Bonus',
          'Komisi',
        ],
        tableRows: [
          ...perfSummary.adminRows.map((a) => [
            a.adminName,
            `Admin (${
              Array.isArray(a.accountNames) && a.accountNames.length > 0
                ? a.accountNames.join(', ')
                : cleanAccountName(a.accountName)
            })`,
            formatUSD(a.revenueUSD),
            formatUSD(a.targetUSD),
            a.bonusQualified ? formatIDR(a.bonusIDR) : 'SEMANGAT',
            a.komisiQualified ? formatIDR(a.komisiIDR) : 'KEJAR BONUS DULU YA!',
          ]),
          ...perfSummary.artistRows.map((ar) => [
            ar.artistName,
            `Artist (${ar.role})`,
            formatUSD(ar.revenueUSD),
            formatUSD(ar.targetUSD),
            ar.bonusQualified ? formatIDR(ar.bonusIDR) : 'SEMANGAT',
            ar.komisiQualified ? formatIDR(ar.komisiIDR) : 'KEJAR BONUS DULU YA!',
          ]),
        ],
      },
    ];
  }, [
    studioId,
    activeMonth,
    orderCounter,
    fxRate,
    orderEntries,
    outsourceSummary,
    perfSummary,
  ]);

  const dailyVisualFileName = useMemo(() => {
    const scopePart =
      effectiveAccountId === 'ALL'
        ? 'Semua_Akun'
        : cleanAccountName(focusedAccountMeta?.name ?? store.currentViewer.name);
    return `Santher_Daily_${sanitizeExportFileSegment(studioId)}_${sanitizeExportFileSegment(scopePart)}_${sanitizeExportFileSegment(activeMonth)}`;
  }, [
    effectiveAccountId,
    focusedAccountMeta?.name,
    store.currentViewer.name,
    studioId,
    activeMonth,
  ]);

  const buildDailyVisualInput = useCallback(
    () => ({
      studioId,
      coordinator: record.coordinator,
      activeMonth,
      fxRate,
      monthlyTargetUsd: resolvedDailyTarget.targetUsd,
      studioLogoUrl: getStudioLogoUrl(studioId, store.studioProfiles),
      accountId: effectiveAccountId,
      focusedAccount: focusedAccountMeta,
      visibleAccounts: visibleAccounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        platform: acc.platform,
        adminName: acc.adminName,
      })),
      inboxEntries: scopedInboxEntries,
      orderEntries,
    }),
    [
      studioId,
      record.coordinator,
      activeMonth,
      fxRate,
      resolvedDailyTarget.targetUsd,
      store.studioProfiles,
      effectiveAccountId,
      focusedAccountMeta,
      visibleAccounts,
      scopedInboxEntries,
      orderEntries,
    ]
  );

  const handleExportDailyVisualPng = useCallback(async () => {
    const { exportDailyVisualPng } = await import(
      '@/components/reports/daily-visual-export'
    );
    await exportDailyVisualPng(buildDailyVisualInput(), dailyVisualFileName);
  }, [buildDailyVisualInput, dailyVisualFileName]);

  const handleExportDailyVisualPdf = useCallback(async () => {
    const { exportDailyVisualPdf } = await import(
      '@/components/reports/daily-visual-export'
    );
    await exportDailyVisualPdf(buildDailyVisualInput(), dailyVisualFileName);
  }, [buildDailyVisualInput, dailyVisualFileName]);

  const railSplit = orderCounter.paymentRailSplit;
  const nonLtkMarkets = railSplit.byMarket;
  const nonLtkRails = railSplit.byRail;
  const nonLtkPaymentsUSD = railSplit.nonLtkTotalUsd;
  const studioHasLtk =
    effectiveAccountId === 'ALL' &&
    (railSplit.hasLtkActivity || visibleAccounts.some((a) => isLtkAccount(a)));
  const focusedMarketLabel = focusedAccountMeta
    ? normalizePlatformDisplay(focusedAccountMeta.platform)
    : null;
  const singleAccountRailRows = useMemo(() => {
    if (!focusedMarketLabel || focusedMarketLabel === 'LTK') return [];
    const defaultRails = getPaymentRailOptionsForPlatform(focusedMarketLabel);
    const byName = new Map<string, number>();
    for (const r of defaultRails) byName.set(r, 0);
    for (const item of nonLtkRails) {
      byName.set(
        item.rail,
        roundUsd((byName.get(item.rail) ?? 0) + item.amountUsd)
      );
    }
    const total = nonLtkPaymentsUSD;
    return Array.from(byName.entries()).map(([rail, amountUsd]) => ({
      rail,
      amountUsd,
      amountIdr: usdToIdr(amountUsd, fxRate),
      pct: total > 0 ? Math.round((amountUsd / total) * 100) : 0,
    }));
  }, [focusedMarketLabel, nonLtkRails, nonLtkPaymentsUSD, fxRate]);

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] p-8 flex items-center justify-center">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat Daily Sheet...
        </span>
      </div>
    );
  }

  // Graviora LTK focus: Earning/Omzet in exact Rupiah (+ any boost / legacy inbox extras).
  const ltkEarningIdr =
    ltkIdrTotals.earningIdr +
    usdToIdr(
      Math.max(0, roundUsd(orderCounter.targetEarnUSD - orderCounter.ltkOrderEarnUSD)),
      fxRate
    );
  const ltkEarningUsd = convertIdrToUsdExact(ltkEarningIdr, fxRate);
  const ltkOmzetIdr =
    ltkIdrTotals.paidIdr +
    usdToIdr(
      Math.max(0, roundUsd(orderCounter.earnUSD - orderCounter.ltkOrderPaidUSD)),
      fxRate
    );
  const ltkOmzetUsd = convertIdrToUsdExact(ltkOmzetIdr, fxRate);

  // Graviora: Target Bulanan uses Earning (LTK = all orders, paid + unpaid).
  const targetProgressPct = calculateTargetProgressPct(
    isGravioraLtkFocus ||
      (isGravioraStudio && !isFocusedFiverr && orderCounter.ltkOrderEarnCount > 0)
      ? ltkEarningUsd
      : isGravioraStudio
        ? orderCounter.targetEarnUSD
        : orderCounter.earnUSD,
    resolvedDailyTarget.targetUsd
  );

  const totalPaymentsUSD = safeUSD(
    orderCounter.paypalUSD + orderCounter.vgenPaymentsUSD
  );
  const vgenPayPct =
    totalPaymentsUSD > 0
      ? Math.round((orderCounter.vgenPaymentsUSD / totalPaymentsUSD) * 100)
      : 0;
  const paypalPct = totalPaymentsUSD > 0 ? 100 - vgenPayPct : 0;

  const focusedCleanAccountName =
    effectiveAccountId === 'ALL'
      ? `All ${studioId} Accounts`
      : cleanAccountName(
          visibleAccounts.find((a) => a.id === effectiveAccountId)?.name ??
            store.currentViewer.name
        );

  // Graviora (Semua Akun / non-LTK view): LTK part of the headline = Earning (all LTK orders).
  const showGravioraLtkEarning =
    isGravioraStudio &&
    !isFocusedFiverr &&
    orderCounter.ltkOrderEarnCount > 0;
  // Graviora Semua Akun: same IDR-first figure as the per-account LTK cards.
  const primaryEarnUSD = showGravioraLtkEarning ? ltkEarningUsd : orderCounter.earnUSD;
  const primaryEarnIDR = showGravioraLtkEarning
    ? ltkEarningIdr
    : usdToIdr(orderCounter.earnUSD, fxRate);

  const autoCounterCard = (
    <div className="sw-hero-card p-5 space-y-4 flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
          <div className="min-w-0">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 block">
              Order Auto-Counter
            </span>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {focusedCleanAccountName}
            </h3>
          </div>
          {isFocusedFiverr && (
            <span className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold border bg-[#D4B499]/18 text-[#8A6544] border-[#D4B499]/35 dark:text-[#D4B499] shrink-0">
              Fiverr · On-Done
            </span>
          )}
        </div>

        {/* Primary Metric Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {isGravioraLtkFocus ? (
            <>
              <div
                data-testid="ltk-earning-card"
                className="rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 block">
                    Earning (Semua Order)
                  </span>
                  <span className="text-[10px] font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                    {orderCounter.ltkOrderEarnCount}x
                  </span>
                </div>
                <span className="sw-metric text-[19px] leading-none">
                  {formatIDR(ltkEarningIdr)}
                </span>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                  {formatUSD(ltkEarningUsd)} · dasar target &amp; laporan
                </span>
              </div>
              <div
                data-testid="ltk-omzet-card"
                className="rounded-xl border border-[#7CA982]/25 bg-[#5E9E7E]/10 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#4E7A56] dark:text-[#5E9E7E] block">
                    Omzet (Sudah Bayar)
                  </span>
                  <span className="text-[10px] font-semibold tabular-nums text-[#4E7A56] dark:text-[#5E9E7E]">
                    {orderCounter.earnCount}x
                  </span>
                </div>
                <span className="sw-metric text-[19px] leading-none">
                  {formatIDR(ltkOmzetIdr)}
                </span>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                  {formatUSD(ltkOmzetUsd)} · uang sudah masuk
                </span>
              </div>
            </>
          ) : (
          <>
          <div className="rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 block">
                {isFocusedFiverr
                  ? 'Earn (Done + Boost)'
                  : showGravioraLtkEarning
                    ? 'Earning (Inbox + Boost + Order LTK)'
                    : 'Realized Earn (Inbox + Boost)'}
              </span>
              <span className="text-[10px] font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                {showGravioraLtkEarning
                  ? Math.max(
                      0,
                      orderCounter.earnCount -
                        orderCounter.ltkOrderPaidCount +
                        orderCounter.ltkOrderEarnCount
                    )
                  : orderCounter.earnCount}
                x
              </span>
            </div>
            <span
              data-testid="daily-earn-metric"
              className="sw-metric text-[19px] leading-none"
            >
              {formatUSD(primaryEarnUSD)}
            </span>
            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
              {formatIDR(primaryEarnIDR)}
            </span>
            {showGravioraLtkEarning && (
              <span className="block text-[10px] font-medium text-[#4E7A56] dark:text-[#5E9E7E] tabular-nums mt-0.5">
                Omzet (Sudah Bayar): {formatUSD(ltkOmzetUsd)} · {formatIDR(ltkOmzetIdr)}
              </span>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 block">
                Boost / Tip
              </span>
              <span className="text-[10px] font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                {orderCounter.boostCount}x
              </span>
            </div>
            <span className="sw-metric text-[19px] leading-none">
              {formatUSD(orderCounter.boostUSD)}
            </span>
            <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
              {formatIDR(usdToIdr(orderCounter.boostUSD, fxRate))}
            </span>
          </div>
          </>
          )}

          <div className="sm:col-span-2 rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 block">
                {orderCounter.pendingFiverrUSD > 0 || hasFiverrInScope
                  ? 'Partial / On-Progress (Pending Done)'
                  : 'Partial (Order Progress)'}
              </span>
              <span className="text-[10px] font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                {orderCounter.partialCount}x
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="sw-metric text-[20px] leading-none">
                {formatUSD(
                  roundUsd(orderCounter.pendingFiverrUSD + orderCounter.partialUSD)
                )}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                {formatIDR(
                  usdToIdr(
                    roundUsd(
                      orderCounter.pendingFiverrUSD + orderCounter.partialUSD
                    ),
                    fxRate
                  )
                )}
              </span>
            </div>
            {(orderCounter.pendingFiverrUSD > 0 || hasFiverrInScope) && (
              <span className="block text-[10px] font-medium text-[#8A6544] dark:text-[#D4B499] mt-1">
                Fiverr: masuk omset saat Done
                {orderCounter.pendingFiverrCount > 0
                  ? ` (${orderCounter.pendingFiverrCount} order)`
                  : ''}
              </span>
            )}
          </div>
        </div>

        {/* Queue vs Done Counter Strip */}
        <div className="grid grid-cols-2 gap-3 text-xs border-t border-zinc-200/60 dark:border-white/[0.06] pt-3">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-white/[0.03] px-3.5 py-2.5">
            <div className="min-w-0">
              <span className="text-zinc-500 dark:text-zinc-400 block">
                Queue
              </span>
              <span className="text-[10px] text-zinc-400 block truncate">
                {orderCounter.wipCount} WIP · {orderCounter.revisionCount} Rev
                {orderCounter.queueValueUSD > 0
                  ? ` · ${formatUSD(orderCounter.queueValueUSD)} backlog`
                  : ''}
              </span>
            </div>
            <span className="font-bold text-sm tabular-nums text-zinc-900 dark:text-zinc-100 shrink-0">
              {orderCounter.queueCount}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#7CA982]/25 bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] px-3.5 py-2.5">
            <div className="min-w-0">
              <span className="font-semibold block">Done</span>
              {orderCounter.doneValueUSD > 0 && (
                <span className="text-[10px] opacity-80 tabular-nums block truncate">
                  {formatUSD(orderCounter.doneValueUSD)} delivered
                </span>
              )}
            </div>
            <span className="font-bold text-sm tabular-nums shrink-0">
              {orderCounter.doneCount}
            </span>
          </div>
        </div>
      </div>

      {/* Target Block (Single Source of Truth synced with Performa Admin Marketing) */}
      <div className="rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-white/50 dark:bg-white/[0.03] p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 block">
              Target Bulanan
            </span>
            {resolvedDailyTarget.badgeLabel && (
              <span className="text-[10px] font-medium text-[#7E5A79] dark:text-[#DFC5DA] block truncate">
                {resolvedDailyTarget.badgeLabel}
              </span>
            )}
          </div>
          <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 shrink-0">
            {targetProgressPct}% Tercapai
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          {effectiveAccountId === 'ALL' ? (
            <div className="flex flex-col">
              <span
                data-testid="daily-studio-total-target"
                className="text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100"
              >
                {formatUSD(resolvedDailyTarget.targetUsd)}
              </span>
              {canEditTargets && (
                <button
                  type="button"
                  onClick={() => setActiveTab('performance')}
                  className="text-left text-[10px] font-semibold text-[#6B4666] dark:text-[#DFC5DA] hover:underline"
                >
                  Atur per PIC di Performa &rarr;
                </button>
              )}
            </div>
          ) : canEditTargets ? (
            <div className="flex items-center rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1">
              <span className="text-xs text-zinc-400 mr-1">$</span>
              <input
                type="number"
                step="50"
                min={0}
                value={resolvedDailyTarget.targetUsd}
                onChange={(e) => {
                  if (!canEditTargets) return;
                  const nextVal = Math.max(0, safeUSD(e.target.value));
                  const nextList = updateAdminPersonTarget(
                    allGroupedAdminTargets,
                    resolvedDailyTarget.personKey ?? effectiveAccountId,
                    nextVal
                  );
                  const nextStudioTotal = sumUniqueAdminTargets(nextList);
                  setTargetEarnUSD(nextStudioTotal);
                  updateStudioAdminPerformance(studioId, () => nextList);
                  updateStudioMonthlyTarget(studioId, nextStudioTotal);
                  scheduleDailyExtrasSave(
                    {
                      adminPerformance: nextList,
                      dailyParams: { monthlyTargetUsd: nextStudioTotal },
                    },
                    false
                  );
                }}
                onBlur={(e) => {
                  if (!canEditTargets) return;
                  const nextVal = Math.max(0, safeUSD(e.target.value));
                  const nextList = updateAdminPersonTarget(
                    allGroupedAdminTargets,
                    resolvedDailyTarget.personKey ?? effectiveAccountId,
                    nextVal
                  );
                  const nextStudioTotal = sumUniqueAdminTargets(nextList);
                  scheduleDailyExtrasSave(
                    {
                      adminPerformance: nextList,
                      dailyParams: { monthlyTargetUsd: nextStudioTotal },
                    },
                    true
                  );
                }}
                aria-label="Set Target USD"
                className="w-24 bg-transparent text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none"
              />
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="flex items-center rounded-lg border border-zinc-200/60 dark:border-white/10 bg-zinc-100/70 dark:bg-white/[0.04] px-2.5 py-1 opacity-75">
                <span className="text-xs text-zinc-400 mr-1">$</span>
                <input
                  type="number"
                  disabled
                  readOnly
                  value={resolvedDailyTarget.targetUsd}
                  aria-label="Set Target USD"
                  className="w-20 bg-transparent text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100 cursor-not-allowed"
                />
              </div>
              <span className="text-[10px] font-medium text-zinc-400">
                Read-only
              </span>
            </div>
          )}
          <span className="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
            {formatIDR(usdToIdr(resolvedDailyTarget.targetUsd, fxRate))}
          </span>
        </div>

        <div className="w-full h-2 rounded-full bg-zinc-200/70 dark:bg-zinc-700 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#845E7D] dark:bg-[#C8A2C0] transition-all"
            style={{ width: `${targetProgressPct}%` }}
          />
        </div>
        {extrasError && activeTab !== 'performance' && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-300"
          >
            <span className="truncate">{extrasError}</span>
            <button
              type="button"
              onClick={handleRetryDailyExtras}
              className="shrink-0 font-semibold underline"
            >
              Coba Lagi
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const paymentSplitCard = isFocusedLtk ? (
    <div className="glass-card p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
        <div>
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Status Pembayaran LTK
          </h4>
          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
            Lempar Terima Kerja · 0% Fee (IDR-First)
          </p>
        </div>
        <span className="rounded-full bg-[#7CA982]/15 border border-[#7CA982]/30 px-2.5 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#86BA90]">
          0% Fee · IDR
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 text-xs">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-emerald-800 dark:text-emerald-300">
              ✓ Sudah Bayar (Transferred)
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">
              {ltkOrderPaymentSummary.paidCount} order
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-sm font-bold text-zinc-900 dark:text-white">
              {formatIDR(ltkOrderPaymentSummary.paidTotalIdr)}
            </span>
            <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              &asymp; {formatUSD(ltkOrderPaymentSummary.paidTotalUsd)}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.08] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              ⏳ Belum Bayar (Dana Tertahan / Piutang)
            </span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
              {ltkOrderPaymentSummary.unpaidCount} order
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-sm font-bold text-zinc-900 dark:text-white">
              {formatIDR(ltkOrderPaymentSummary.unpaidTotalIdr)}
            </span>
            <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              &asymp; {formatUSD(ltkOrderPaymentSummary.unpaidTotalUsd)}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-200/60 dark:border-white/[0.06]">
        {canAccessRoute('/dashboard/finance/equity') ? (
          <Link
            href="/dashboard/finance/equity"
            className="text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] hover:underline"
          >
            Buka Posisi Kas &amp; Ekuitas &rarr;
          </Link>
        ) : (
          <span className="text-[10.5px] text-zinc-400">
            Tagih transfer via Invoice LTK
          </span>
        )}
        <button
          type="button"
          onClick={handleOpenLtkMultiInvoice}
          className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
        >
          Buat Invoice LTK
        </button>
      </div>
    </div>
  ) : effectiveAccountId === 'ALL' ? (
    <div className="glass-card p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Payment per Market
          </h4>
          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
            Distribusi pembayaran seluruh market aktif (non-LTK)
          </p>
        </div>
        <span className="text-xs font-semibold tabular-nums text-zinc-600 dark:text-zinc-300 shrink-0">
          {formatUSD(nonLtkPaymentsUSD)}
        </span>
      </div>

      {/* Multi-Market Proportion Bar */}
      <div className="h-2.5 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.08] overflow-hidden flex">
        {nonLtkMarkets.map((mkt, idx) => (
          <div
            key={mkt.market}
            className="h-full transition-all"
            style={{
              width: `${mkt.pct}%`,
              backgroundColor:
                ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length],
            }}
            title={`${mkt.market} ${mkt.pct}% (${formatUSD(mkt.amountUsd)})`}
          />
        ))}
      </div>

      {nonLtkMarkets.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400 py-1">
          Belum ada transaksi marketplace non-LTK terhitung pada periode ini.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 text-xs">
          {nonLtkMarkets.map((mkt, idx) => {
            const swatch =
              ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length];
            return (
              <div
                key={mkt.market}
                className="rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: swatch }}
                      />
                      {mkt.market}
                    </span>
                    <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                      {formatIDR(mkt.amountIdr)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-zinc-900 dark:text-zinc-100 text-sm tabular-nums">
                      {formatUSD(mkt.amountUsd)}
                    </span>
                    <span className="block text-[11px] font-semibold text-[#845E7D] dark:text-[#C8A2C0]">
                      {mkt.pct}%
                    </span>
                  </div>
                </div>
                {mkt.rails.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1 border-t border-zinc-200/50 dark:border-white/[0.05]">
                    {mkt.rails.map((r) => (
                      <span
                        key={`${mkt.market}-${r.rail}`}
                        className="inline-flex items-center gap-1 rounded-full bg-zinc-100 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300 tabular-nums"
                      >
                        <span className="font-medium">{r.rail}</span>
                        <span className="font-semibold text-zinc-900 dark:text-white">
                          {formatUSD(r.amountUsd)}
                        </span>
                        <span className="text-zinc-400">({r.pct}%)</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {studioHasLtk && (
        <div className="flex items-center justify-between rounded-xl border border-dashed border-[#845E7D]/35 bg-[#845E7D]/[0.06] px-3 py-2 text-[11px]">
          <span className="font-medium text-[#7E5A79] dark:text-[#DFC5DA]">
            LTK (Alur Invoice Terpisah)
          </span>
          <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
            {railSplit.ltkExcludedUsd > 0
              ? formatUSD(railSplit.ltkExcludedUsd)
              : 'Via Invoice LTK'}
          </span>
        </div>
      )}
    </div>
  ) : (
    <div className="glass-card p-5 space-y-3.5">
      <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
        <div>
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Payment Rail · {focusedMarketLabel ?? 'Market'}
          </h4>
        </div>
        <span className="text-xs font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
          {formatUSD(nonLtkPaymentsUSD)}
        </span>
      </div>

      {/* Dynamic Market Rail Proportion Bar */}
      <div className="h-2.5 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.08] overflow-hidden flex">
        {singleAccountRailRows.map((item, idx) => (
          <div
            key={item.rail}
            className="h-full transition-all"
            style={{
              width: `${item.pct}%`,
              backgroundColor:
                ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length],
            }}
            title={`${item.rail} ${item.pct}%`}
          />
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        {singleAccountRailRows.map((item, idx) => {
          const swatch =
            ACCOUNT_CHART_PALETTE[idx % ACCOUNT_CHART_PALETTE.length];
          return (
            <div
              key={item.rail}
              className="flex items-center justify-between rounded-xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3"
            >
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: swatch }}
                  />
                  {item.rail}
                </span>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                  {formatIDR(item.amountIdr)}
                </span>
              </div>
              <div className="text-right shrink-0">
                <span className="font-bold text-zinc-900 dark:text-zinc-100 text-sm tabular-nums">
                  {formatUSD(item.amountUsd)}
                </span>
                <span className="block text-[11px] font-semibold text-[#845E7D] dark:text-[#C8A2C0]">
                  {item.pct}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="pb-10 text-zinc-900 dark:text-zinc-100">
      <datalist id="santer-talent-list">
        {talentSuggestions.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      <div
        ref={reportContainerRef}
        className="max-w-[1600px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* =====================================================================
            CLEAN GLASSY V2 HEADER
        ===================================================================== */}
        <header className="space-y-2.5 sm:space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="sw-greeting text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight">
                Daily Sheet
              </h1>
              <span className="glass-pill text-[11px] xl:text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {activeMonth}
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              <ReportExportBar
                fileNamePrefix={dailyVisualFileName}
                csvRows={exportCsvRows}
                docTitle={`Daily Sheet — ${studioId}`}
                docSubtitle={`Periode: ${activeMonth} | Koordinator: ${record.coordinator} | ${effectiveAccountId === 'ALL' ? `Semua Akun (${visibleAccounts.length})` : focusedCleanAccountName}`}
                docSections={exportDocSections}
                onCustomPngExport={handleExportDailyVisualPng}
                onCustomPdfExport={handleExportDailyVisualPdf}
              />

              <GlobalCommandSearchTrigger
                activeStudioId={studioId}
                onSelectStudio={setActiveStudio}
                showMonthSelector
                showFxEditor
                customActions={
                  canManageStudioAdmins ? (
                    <button
                      type="button"
                      onClick={() => setShowAdminDrawer((p) => !p)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                        showAdminDrawer
                          ? 'bg-[#845E7D] text-white'
                          : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]'
                      }`}
                    >
                      + Admin Studio ({assignedStudioAdminsList.length})
                    </button>
                  ) : undefined
                }
                exportConfig={{
                  fileNamePrefix: dailyVisualFileName,
                  csvRows: exportCsvRows,
                  docTitle: `Daily Sheet — ${studioId}`,
                  docSubtitle: `Periode: ${activeMonth} | Koordinator: ${record.coordinator} | Zero #REF! Relational Ledger`,
                  docSections: exportDocSections,
                  executiveSlides: buildDailySheetExportSlides({
                    studioId,
                    activeMonth,
                    fxRate,
                    accountScopeLabel:
                      effectiveAccountId === 'ALL'
                        ? `Semua Akun (${visibleAccounts.length})`
                        : focusedCleanAccountName,
                    earnUSD: orderCounter.earnUSD,
                    boostUSD: orderCounter.boostUSD,
                    partialUSD: orderCounter.partialUSD,
                    milestoneUSD: orderCounter.milestoneUSD,
                    queueCount: orderCounter.queueCount,
                    doneCount: orderCounter.doneCount,
                    vgenPaymentsUSD: orderCounter.vgenPaymentsUSD,
                    paypalUSD: orderCounter.paypalUSD,
                    inboxEntries: filteredInbox,
                    orderEntries: filteredOrders,
                    accountPlatforms: Object.fromEntries(
                      visibleAccounts.map((acc) => [acc.id, acc.platform])
                    ),
                  }),
                  onCustomPngExport: handleExportDailyVisualPng,
                  onCustomPdfExport: handleExportDailyVisualPdf,
                }}
              />
            </div>
          </div>

          {/* 4 Pill Sub-Tabs */}
          <div className="flex overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 whitespace-nowrap pb-1">
            {(
              [
                {
                  id: 'inbox_orders',
                  label: isGravioraLtkFocus
                    ? 'Order Progress'
                    : 'Inbox & Order Progress',
                },
                {
                  id: 'outsource',
                  label: 'Lempar Kerjaan',
                },
                {
                  id: 'freelance',
                  label: 'Database Freelance',
                },
                {
                  id: 'performance',
                  label: 'Performa, Bonus & Lembur',
                },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={
                    isActive
                      ? 'glass-pill-active'
                      : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
                  }
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </header>

        {showAdminDrawer && canManageStudioAdmins && (
          <section className="glass-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Admin Studio ({studioId}) — Dikelola Koordinator
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Tersinkronisasi langsung dengan database public.users &amp; public.accounts ({studioId})
              </span>
            </div>

            {adminDrawerError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300"
              >
                <span>{adminDrawerError}</span>
                <button
                  type="button"
                  onClick={() => setAdminDrawerError(null)}
                  className="font-bold opacity-75 hover:opacity-100"
                >
                  &times;
                </button>
              </div>
            )}
            {adminDrawerSuccess && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <span>{adminDrawerSuccess}</span>
                <button
                  type="button"
                  onClick={() => setAdminDrawerSuccess(null)}
                  className="font-bold opacity-75 hover:opacity-100"
                >
                  &times;
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => void handleAddStudioAdmin(e)}
              className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Nama Admin
                </label>
                <input
                  type="text"
                  required
                  disabled={adminDrawerBusy}
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  placeholder="Nama lengkap admin..."
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Email Login (wajib untuk user baru)
                </label>
                <input
                  type="email"
                  disabled={adminDrawerBusy}
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="admin@santer.local"
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Akun Market (pisah koma)
                </label>
                <input
                  type="text"
                  disabled={adminDrawerBusy}
                  value={newAdminAccountsText}
                  onChange={(e) => setNewAdminAccountsText(e.target.value)}
                  placeholder="Contoh: VGen, Fiverr"
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={adminDrawerBusy}
                  className="glass-pill-active w-full disabled:opacity-50"
                >
                  {adminDrawerBusy ? 'Menyimpan...' : '+ Simpan Admin'}
                </button>
              </div>
            </form>

            {assignedStudioAdminsList.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {assignedStudioAdminsList.map((adm) => (
                  <span
                    key={adm.id}
                    className="inline-flex items-center gap-2 rounded-full border border-white/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-3 py-1 text-xs"
                  >
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {adm.full_name}
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {adm.email}
                    </span>
                    <button
                      type="button"
                      disabled={adminDrawerBusy}
                      onClick={() =>
                        void handleUnassignStudioAdmin(adm.id, adm.full_name)
                      }
                      aria-label={`Lepas penugasan ${adm.full_name}`}
                      className="text-zinc-400 hover:text-red-500 font-bold disabled:opacity-40"
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {/* =====================================================================
            SUB-TAB 01: INBOX & ORDER PROGRESS + VISUAL STUDIO OVERVIEW
        ===================================================================== */}
        {activeTab === 'inbox_orders' && (
          <div className="space-y-4 xl:space-y-5">
            {/* Account Filter Pill Strip — Clean Account Names Only, Zero UPFRONT badges */}
            <div className="flex overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 whitespace-nowrap pb-1">
              {!isTier4Admin && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAccountId('ALL');
                    const firstAcc = visibleAccounts[0];
                    if (firstAcc) {
                      const defaultPay: DailyPaymentMethod = 'VGen Payments';
                      setNewInboxAccountId(firstAcc.id);
                      setNewInboxPayMethod(defaultPay);
                      setNewInboxReal(
                        calcNetAfterFee(
                          newInboxAgreed,
                          firstAcc.platform,
                          defaultPay
                        )
                      );
                    }
                  }}
                  className={
                    effectiveAccountId === 'ALL'
                      ? 'glass-pill-active'
                      : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
                  }
                >
                  Semua Akun ({visibleAccounts.length})
                </button>
              )}
              {visibleAccounts.length === 0 ? (
                <span className="glass-pill text-zinc-500 dark:text-zinc-400">
                  Belum ada akun marketplace yang ditugaskan untuk{' '}
                  {store.currentViewer.name}
                </span>
              ) : (
                visibleAccounts.map((acc) => {
                  const isActive = effectiveAccountId === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        setSelectedAccountId(acc.id);
                        const defaultPay: DailyPaymentMethod = 'VGen Payments';
                        setNewInboxAccountId(acc.id);
                        setNewInboxPayMethod(defaultPay);
                        setNewInboxReal(
                          calcNetAfterFee(
                            newInboxAgreed,
                            acc.platform,
                            defaultPay
                          )
                        );
                      }}
                      className={`inline-flex items-center gap-1.5 ${
                        isActive
                          ? 'glass-pill-active'
                          : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
                      }`}
                    >
                      <span>
                        {cleanAccountName(acc.name)} · {normalizePlatformDisplay(acc.platform)}
                      </span>
                    </button>
                  );
                })
              )}
              {canManageAccounts && (
                <button
                  type="button"
                  onClick={openAccountManagerModal}
                  className="glass-pill shrink-0 border border-[#845E7D]/35 text-[#7E5A79] dark:text-[#DFC5DA] hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-white font-semibold transition-colors"
                >
                  + Kelola / Tambah Akun
                </button>
              )}
            </div>

            {effectiveAccountId === 'ALL' ? (
              <div className="space-y-5">
                {/* TOP ROW: Balanced 12-Col Visual Studio Overview (Compact Auto-Counter + Scrollable Accounts) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Top/Left: Order Auto-Counter KPIs */}
                  <div className="lg:col-span-6 min-w-0 flex flex-col">
                    {autoCounterCard}
                  </div>

                  {/* Top/Right: Payment Rail Split + Visual Account Contribution Chart */}
                  <div className="lg:col-span-6 min-w-0 flex flex-col gap-5">
                    {paymentSplitCard}

                    {/* Visual Account Contribution Donut + Ranked Breakdown */}
                    <div className="glass-card p-5 flex flex-col justify-between gap-4 min-w-0">
                      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
                        <div>
                          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            Account Earnings Contribution
                          </h4>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            Klik akun untuk membuka Inbox &amp; Order Progress
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {accountOverviewStats.length > 4 && (
                            <span className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                              Scroll ↓
                            </span>
                          )}
                          <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                            {accountOverviewStats.length} Akun
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                        <div className="sm:col-span-5 h-[170px] w-full min-w-0 relative">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={
                                  accountOverviewStats.some((a) => a.earnUSD > 0)
                                    ? accountOverviewStats
                                    : [{ accountName: 'Empty', earnUSD: 1, color: '#52525b' }]
                                }
                                dataKey="earnUSD"
                                nameKey="accountName"
                                innerRadius={48}
                                outerRadius={72}
                                paddingAngle={2}
                                stroke="transparent"
                                isAnimationActive={false}
                              >
                                {(accountOverviewStats.some((a) => a.earnUSD > 0)
                                  ? accountOverviewStats
                                  : [{ accountName: 'Empty', earnUSD: 1, color: '#52525b' }]
                                ).map((entry) => (
                                  <Cell
                                    key={entry.accountName}
                                    fill={entry.color}
                                  />
                                ))}
                              </Pie>
                              <Tooltip
                                formatter={(value: unknown) => [
                                  formatUSD(Number(value ?? 0)),
                                  'Earn',
                                ]}
                                contentStyle={{
                                  backgroundColor: 'var(--surface-elevated)',
                                  borderColor: 'var(--border-strong)',
                                  borderRadius: '12px',
                                  fontSize: '12px',
                                  color: 'var(--ink-primary)',
                                }}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                            <span className="text-[10px] uppercase tracking-wider text-zinc-400">
                              Studio
                            </span>
                            <span className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                              {formatUSD(
                                accountOverviewStats.reduce(
                                  (s, a) => s + a.earnUSD,
                                  0
                                )
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="sm:col-span-7 space-y-2 min-w-0 max-h-[190px] overflow-y-auto pr-1 sw-table-scroll">
                          {accountOverviewStats.map((acc) => (
                            <button
                              key={acc.id}
                              type="button"
                              onClick={() => setSelectedAccountId(acc.id)}
                              className="w-full text-left rounded-xl border border-zinc-200/70 dark:border-white/[0.07] bg-white/60 dark:bg-white/[0.025] hover:border-[#845E7D]/50 hover:bg-white/90 dark:hover:bg-white/[0.05] px-3 py-2 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <span
                                    className="h-2.5 w-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: acc.color }}
                                  />
                                  <span className="font-semibold text-zinc-900 dark:text-white truncate">
                                    {acc.accountName}
                                  </span>
                                  <span className="text-[10px] text-zinc-400 shrink-0">
                                    {acc.platform}
                                  </span>
                                </span>
                                <span className="font-bold tabular-nums text-zinc-900 dark:text-white shrink-0">
                                  {formatUSD(acc.earnUSD)}{' '}
                                  <span className="text-[10px] font-medium text-zinc-400">
                                    ({acc.sharePct}%)
                                  </span>
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 w-full rounded-full bg-zinc-200/75 dark:bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${Math.max(acc.sharePct, acc.earnUSD > 0 ? 4 : 0)}%`,
                                    backgroundColor: acc.color,
                                  }}
                                />
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* BOTTOM FULL-WIDTH: Order Pipeline & Status Visual Breakdown */}
                <section className="glass-card p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Order Pipeline &amp; Status Visual Breakdown
                      </h3>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Distribusi WIP, Revision, Waitlist, dan Done lintas seluruh akun {studioId}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pipelineStatusBreakdown.unmatchedCount > 0 && (
                        <span
                          title="Order dengan account_id yang tidak cocok dengan akun studio ini diisolasi agar tidak mengacaukan total akun."
                          className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300"
                        >
                          {pipelineStatusBreakdown.unmatchedCount} Unmatched
                        </span>
                      )}
                      <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-3 py-1 text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                        {pipelineStatusBreakdown.total} Total Orders
                      </span>
                    </div>
                  </div>

                  {/* 4 Status Visual Metric Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-[#845E7D]/25 bg-[#845E7D]/[0.07] dark:bg-[#845E7D]/[0.12] px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0] block">
                          WIP
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {pipelineStatusBreakdown.wipPct}% share
                        </span>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                        {pipelineStatusBreakdown.wip}
                      </span>
                    </div>
                    <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.07] dark:bg-amber-500/[0.10] px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 block">
                          Revision
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {pipelineStatusBreakdown.revisionPct}% share
                        </span>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                        {pipelineStatusBreakdown.revision}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-300/60 dark:border-white/10 bg-zinc-100/70 dark:bg-white/[0.04] px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300 block">
                          Waitlist
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {pipelineStatusBreakdown.waitlistPct}% share
                        </span>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-zinc-800 dark:text-zinc-200">
                        {pipelineStatusBreakdown.waitlist}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#7CA982]/30 bg-[#5E9E7E]/[0.10] px-3.5 py-2.5 flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-medium text-[#4E7A56] dark:text-[#7CA982] block">
                          Done
                        </span>
                        <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {pipelineStatusBreakdown.donePct}% share
                        </span>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                        {pipelineStatusBreakdown.done}
                      </span>
                    </div>
                  </div>

                  {/* Full-width Studio Pipeline Stacked Bar */}
                  <div className="h-3 w-full rounded-full bg-zinc-200/75 dark:bg-white/[0.07] overflow-hidden flex">
                    {pipelineStatusBreakdown.wipPct > 0 && (
                      <div
                        className="h-full bg-[#845E7D]"
                        style={{ width: `${pipelineStatusBreakdown.wipPct}%` }}
                        title={`WIP: ${pipelineStatusBreakdown.wip}`}
                      />
                    )}
                    {pipelineStatusBreakdown.revisionPct > 0 && (
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${pipelineStatusBreakdown.revisionPct}%` }}
                        title={`Revision: ${pipelineStatusBreakdown.revision}`}
                      />
                    )}
                    {pipelineStatusBreakdown.waitlistPct > 0 && (
                      <div
                        className="h-full bg-zinc-400"
                        style={{ width: `${pipelineStatusBreakdown.waitlistPct}%` }}
                        title={`Waitlist: ${pipelineStatusBreakdown.waitlist}`}
                      />
                    )}
                    {pipelineStatusBreakdown.donePct > 0 && (
                      <div
                        className="h-full bg-[#5E9E7E]"
                        style={{ width: `${pipelineStatusBreakdown.donePct}%` }}
                        title={`Done: ${pipelineStatusBreakdown.done}`}
                      />
                    )}
                  </div>

                  {/* Per-Account Pipeline Distribution Table */}
                  <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-1">
                    <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] whitespace-nowrap text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          <th className="py-2.5 px-3">Account</th>
                          <th className="py-2.5 px-3 text-center">WIP</th>
                          <th className="py-2.5 px-3 text-center">Revision</th>
                          <th className="py-2.5 px-3 text-center">Waitlist</th>
                          <th className="py-2.5 px-3 text-center">Done</th>
                          <th className="py-2.5 px-3 w-44">Pipeline Mix</th>
                          <th className="py-2.5 px-3 text-right">
                            {isGravioraStudio ? 'Earning' : 'Realized Earn'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                        {accountOverviewStats.map((acc) => {
                          const t = Math.max(acc.totalOrders, 1);
                          return (
                            <tr
                              key={acc.id}
                              onClick={() => setSelectedAccountId(acc.id)}
                              className="cursor-pointer hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                            >
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="h-2 w-2 rounded-full shrink-0"
                                    style={{ backgroundColor: acc.color }}
                                  />
                                  <span className="font-semibold text-zinc-900 dark:text-white">
                                    {acc.accountName}
                                  </span>
                                  <span className="rounded-full bg-zinc-100 dark:bg-white/10 px-2 py-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                                    {acc.platform}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                                {acc.wip}
                              </td>
                              <td className="py-2.5 px-3 text-center font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                                {acc.revision}
                              </td>
                              <td className="py-2.5 px-3 text-center font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                                {acc.waitlist}
                              </td>
                              <td className="py-2.5 px-3 text-center font-semibold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                                {acc.done}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="h-2 w-full rounded-full bg-zinc-200/75 dark:bg-white/[0.08] overflow-hidden flex">
                                  {acc.wip > 0 && (
                                    <div
                                      className="h-full bg-[#845E7D]"
                                      style={{ width: `${(acc.wip / t) * 100}%` }}
                                    />
                                  )}
                                  {acc.revision > 0 && (
                                    <div
                                      className="h-full bg-amber-500"
                                      style={{ width: `${(acc.revision / t) * 100}%` }}
                                    />
                                  )}
                                  {acc.waitlist > 0 && (
                                    <div
                                      className="h-full bg-zinc-400"
                                      style={{ width: `${(acc.waitlist / t) * 100}%` }}
                                    />
                                  )}
                                  {acc.done > 0 && (
                                    <div
                                      className="h-full bg-[#5E9E7E]"
                                      style={{ width: `${(acc.done / t) * 100}%` }}
                                    />
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-bold tabular-nums text-zinc-900 dark:text-white">
                                {formatUSD(acc.earnUSD)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            ) : (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
              {/* LEFT / CENTER 8 COLS: Inbox Progress + Order Progress Master Table */}
              <div className="xl:col-span-8 space-y-6">
                {/* 1A. INBOX PROGRESS TABLE (hidden for Graviora LTK: Order Progress only) */}
                {!isGravioraLtkFocus && (
                <section className="glass-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Inbox Progress (W1–W4)
                      </h2>
                      <span className="rounded-full bg-[#845E7D]/15 border border-[#845E7D]/25 px-2 py-0.5 text-[10px] font-medium text-[#845E7D] dark:text-[#C8A2C0]">
                        Auto-Fee Active
                      </span>
                      {isFocusedFiverr && (
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold border bg-[#D4B499]/18 border-[#D4B499]/35 text-[#8A6544] dark:text-[#D4B499]">
                          Fiverr: masuk omset saat Done
                        </span>
                      )}
                      {isFocusedLtk && (
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold border bg-[#7CA982]/15 border-[#7CA982]/35 text-[#4E7A56] dark:text-[#86BA90]">
                          LTK Invoice Ready
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isFocusedLtk && focusedAccountMeta && (
                        <button
                          type="button"
                          onClick={handleOpenLtkMultiInvoice}
                          className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 text-[#6D4764] dark:text-[#E5C9E0] hover:bg-[#845E7D] hover:text-white px-3.5 py-1.5 text-xs font-semibold transition-colors"
                        >
                          Buat Invoice LTK
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isPeriodLockedForCurrentUser}
                        onClick={() => setShowAddInbox((p) => !p)}
                        className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none"
                      >
                        + Tambah Inbox
                      </button>
                    </div>
                  </div>

                  {showAddInbox && !isPeriodLockedForCurrentUser && (
                    <form
                      onSubmit={handleAddInbox}
                      className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                    >
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Akun
                        </label>
                        <select
                          value={resolvedNewInboxAccountId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setNewInboxAccountId(nextId);
                            const nextAcc = visibleAccounts.find(
                              (a) => a.id === nextId
                            );
                            setNewInboxReal(
                              calcNetAfterFee(
                                newInboxAgreed,
                                nextAcc?.platform,
                                newInboxPayMethod
                              )
                            );
                          }}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        >
                          {visibleAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {cleanAccountName(acc.name)} ({normalizePlatformDisplay(acc.platform)})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Minggu
                        </label>
                        <select
                          value={newInboxWeek}
                          onChange={(e) =>
                            setNewInboxWeek(
                              Number(e.target.value) as 1 | 2 | 3 | 4
                            )
                          }
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        >
                          <option value={1}>Week 1</option>
                          <option value={2}>Week 2</option>
                          <option value={3}>Week 3</option>
                          <option value={4}>Week 4</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Nama Klien
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Username klien..."
                          value={newInboxClient}
                          onChange={(e) => setNewInboxClient(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Produk / Komisi
                        </label>
                        <input
                          type="text"
                          placeholder="VTuber Model / Sheet..."
                          value={newInboxProduct}
                          onChange={(e) => setNewInboxProduct(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                        />
                      </div>
                      {isNewInboxLtk ? (
                        <>
                          <div className="sm:col-span-4">
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                Nominal (Rp)
                              </label>
                              <span className="rounded-full bg-[#7CA982]/15 border border-[#7CA982]/30 px-2 py-0 text-[9.5px] font-semibold text-[#4E7A56] dark:text-[#86BA90]">
                                0% · Tanpa Fee LTK (&asymp;{' '}
                                {formatUSD(
                                  convertIdrToUsdExact(
                                    newInboxAgreedIdr,
                                    fxRate
                                  )
                                )}
                                )
                              </span>
                            </div>
                            <div className="flex items-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5">
                              <span className="text-xs font-medium text-zinc-400 mr-1.5">
                                Rp
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                placeholder="1.500.000"
                                value={
                                  newInboxAgreedIdr > 0
                                    ? formatIdrInput(newInboxAgreedIdr)
                                    : ''
                                }
                                onChange={(e) =>
                                  setNewInboxAgreedIdr(
                                    parseIdrInput(e.target.value)
                                  )
                                }
                                className="w-full bg-transparent text-xs text-right tabular-nums focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Status Payment (Transfer)
                            </label>
                            <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] p-0.5">
                              <button
                                type="button"
                                onClick={() => setNewInboxIsTransferred(false)}
                                className={`rounded-lg py-1 text-[11px] font-semibold transition-colors ${
                                  !newInboxIsTransferred
                                    ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                                }`}
                              >
                                Belum Bayar
                              </button>
                              <button
                                type="button"
                                onClick={() => setNewInboxIsTransferred(true)}
                                className={`rounded-lg py-1 text-[11px] font-semibold transition-colors ${
                                  newInboxIsTransferred
                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                                }`}
                              >
                                Sudah Bayar
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Agreed ($)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={newInboxAgreed}
                              onChange={(e) => {
                                const nextAgreed = safeUSD(e.target.value);
                                setNewInboxAgreed(nextAgreed);
                                setNewInboxReal(
                                  calculateNetWithCustomFee(
                                    nextAgreed,
                                    newInboxFeePct
                                  )
                                );
                              }}
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                Real ($)
                              </label>
                              <select
                                aria-label="Pilih % Cut Inbox Baru"
                                value={newInboxFeePct}
                                onChange={(e) => {
                                  const nextPct = Number(e.target.value);
                                  setNewInboxFeePct(nextPct);
                                  setNewInboxReal(
                                    calculateNetWithCustomFee(
                                      newInboxAgreed,
                                      nextPct
                                    )
                                  );
                                }}
                                className="rounded-full bg-zinc-500/12 border border-zinc-500/20 px-1.5 py-0 text-[9.5px] font-semibold text-zinc-600 dark:text-zinc-300 focus:outline-none cursor-pointer"
                              >
                                {INBOX_FEE_CUT_OPTIONS.map((pct) => (
                                  <option
                                    key={pct}
                                    value={pct}
                                    className="bg-white dark:bg-[#161419]"
                                  >
                                    -{pct}%
                                  </option>
                                ))}
                              </select>
                            </div>
                            <input
                              type="number"
                              step="any"
                              value={newInboxReal}
                              onChange={(e) =>
                                setNewInboxReal(safeUSD(e.target.value))
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Payment Rail
                            </label>
                            <select
                              value={newInboxPayMethod}
                              onChange={(e) => {
                                const nextPay = e.target
                                  .value as DailyPaymentMethod;
                                setNewInboxPayMethod(nextPay);
                              }}
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                            >
                              {newInboxRailOptions.map((pm) => (
                                <option key={pm} value={pm}>
                                  {pm}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Status
                        </label>
                        <select
                          value={newInboxStatus}
                          onChange={(e) =>
                            setNewInboxStatus(e.target.value as InboxEntryStatus)
                          }
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        >
                          {INBOX_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3 sm:col-start-10 flex gap-1.5">
                        <button
                          type="submit"
                          className="flex-1 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] py-1.5 px-3 text-xs font-semibold transition-colors"
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddInbox(false)}
                          className="rounded-full bg-zinc-200/70 dark:bg-zinc-700/70 px-2.5 py-1.5 text-xs"
                        >
                          &times;
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                    <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] whitespace-nowrap text-[11px] font-medium text-zinc-500 dark:text-zinc-400 bg-white/60 dark:bg-[#1C1920]">
                          <th className="py-2.5 px-3.5">Week / Akun</th>
                          <th className="py-2.5 px-3">Client Name</th>
                          <th className="py-2.5 px-3">Product</th>
                          <th className="py-2.5 px-3 text-right">
                            {isFocusedLtk ? 'Nominal (Rp)' : 'Agreed ($)'}
                          </th>
                          <th className="py-2.5 px-3 text-right">
                            {isFocusedLtk ? 'Real (Rp · 0% Fee)' : 'Real ($)'}
                          </th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3">
                            {isFocusedLtk ? 'Status Payment' : 'Payment Rail'}
                          </th>
                          <th className="py-2.5 px-2 text-center">
                            {isFocusedLtk ? 'Aksi' : '×'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                        {filteredInbox.length === 0 ? (
                          <tr>
                            <td
                              colSpan={8}
                              className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400"
                            >
                              Belum ada data inbox pada filter akun ini. Klik
                              &ldquo;+ Tambah Inbox&rdquo; untuk mencatat chat
                              masuk.
                            </td>
                          </tr>
                        ) : (
                          filteredInbox.map((inb) => {
                            const rowAcc = record.accounts.find(
                              (a) => a.id === inb.accountId
                            );
                            const rowIsLtk = Boolean(
                              isFocusedLtk || (rowAcc && isLtkAccount(rowAcc))
                            );
                            return (
                              <InboxProgressRow
                                key={inb.id}
                                inb={inb}
                                rowPlatform={rowAcc?.platform}
                                isLtkMode={rowIsLtk}
                                fxRate={fxRate}
                                visibleAccounts={visibleAccounts}
                                disabled={isPeriodLockedForCurrentUser}
                                onPatch={handlePatchInbox}
                                onDelete={handleDeleteInbox}
                                onCreateLtkInvoice={
                                  rowIsLtk
                                    ? handleOpenLtkInvoiceFromInbox
                                    : undefined
                                }
                              />
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
                )}

                {/* 1B. ORDER PROGRESS MASTER TABLE */}
                <section className="glass-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Order Progress
                    </h2>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleOrderSortDir}
                        title="Ubah urutan tanggal Order Progress"
                        className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-white/[0.04] hover:border-[#845E7D]/50 px-3 py-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 transition-colors"
                      >
                        {orderSortDir === 'desc'
                          ? 'Urutan: Terbaru → Lama'
                          : 'Urutan: Lama → Terbaru'}
                      </button>
                      {!isPeriodLockedForCurrentUser && previousPeriodKey && (
                        <button
                          type="button"
                          disabled={isPullingCarryOver}
                          onClick={handlePullCarryOver}
                          title={`Tarik Order Progress & Lempar Kerjaan belum Done dari ${previousPeriodLabel}`}
                          className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D] hover:text-white px-3 py-1.5 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] transition-colors disabled:opacity-45 disabled:pointer-events-none"
                        >
                          {isPullingCarryOver
                            ? 'Menarik...'
                            : `↻ Carry-Over ${previousPeriodShortLabel}`}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isPeriodLockedForCurrentUser}
                        onClick={() => setShowAddOrder((p) => !p)}
                        className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none"
                      >
                        + Tambah Order
                      </button>
                    </div>
                  </div>

                  {isFocusedLtk && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/40 dark:bg-white/[0.02] px-5 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setLtkOrderPaymentFilter('all')}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                            ltkOrderPaymentFilter === 'all'
                              ? 'bg-[#845E7D] text-white'
                              : 'bg-zinc-900/5 dark:bg-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/10'
                          }`}
                        >
                          Semua ({ltkOrderPaymentSummary.totalCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLtkOrderPaymentFilter('unpaid')}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                            ltkOrderPaymentFilter === 'unpaid'
                              ? 'bg-amber-500 text-white'
                              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25'
                          }`}
                        >
                          Belum Bayar ({ltkOrderPaymentSummary.unpaidCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLtkOrderPaymentFilter('paid')}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                            ltkOrderPaymentFilter === 'paid'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                          }`}
                        >
                          Sudah Bayar ({ltkOrderPaymentSummary.paidCount})
                        </button>
                      </div>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        Input IDR-First · Kurs {formatIDR(fxRate)}/USD
                      </span>
                    </div>
                  )}

                  {carryOverToast && (
                    <div
                      className={`flex items-center justify-between gap-3 border-b px-5 py-2 text-xs font-medium ${
                        carryOverToast.tone === 'success'
                          ? 'border-[#7CA982]/30 bg-[#5E9E7E]/10 text-[#4E7A56] dark:text-[#7CA982]'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <span>{carryOverToast.text}</span>
                      <button
                        type="button"
                        onClick={() => setCarryOverToast(null)}
                        className="px-1 font-bold opacity-75 hover:opacity-100"
                      >
                        &times;
                      </button>
                    </div>
                  )}

                  {showAddOrder && !isPeriodLockedForCurrentUser && (
                    <form
                      onSubmit={handleAddOrder}
                      className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                    >
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Client Name
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Nama klien..."
                          value={newOrdClient}
                          onChange={(e) => setNewOrdClient(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Product
                        </label>
                        <input
                          type="text"
                          placeholder="VTuber Model / Character Sheet"
                          value={newOrdProduct}
                          onChange={(e) => setNewOrdProduct(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Executor
                        </label>
                        <select
                          value={newOrdExecutor}
                          onChange={(e) =>
                            setNewOrdExecutor(
                              e.target.value as OrderExecutorType
                            )
                          }
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        >
                          {ORDER_EXECUTORS.map((ex) => (
                            <option key={ex} value={ex}>
                              {ex}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Talent 1
                        </label>
                        <input
                          type="text"
                          list="santer-talent-list"
                          placeholder="Pilih/ketik talent"
                          value={newOrdTalent1}
                          onChange={(e) => setNewOrdTalent1(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Talent 2 (Opsional)
                        </label>
                        <input
                          type="text"
                          list="santer-talent-list"
                          placeholder="Talent 2"
                          value={newOrdTalent2}
                          onChange={(e) => setNewOrdTalent2(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Talent 3 (Opsional)
                        </label>
                        <input
                          type="text"
                          list="santer-talent-list"
                          placeholder="Talent 3"
                          value={newOrdTalent3}
                          onChange={(e) => setNewOrdTalent3(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                          Deadline
                        </label>
                        <input
                          type="date"
                          value={newOrdDeadline}
                          onChange={(e) => setNewOrdDeadline(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      {isNewOrdLtk ? (
                        <>
                          <div className="sm:col-span-3">
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                Nominal / Real (Rp)
                              </label>
                              <span className="text-[10px] text-zinc-400 tabular-nums">
                                &asymp;{' '}
                                {formatUSD(
                                  convertIdrToUsdExact(newOrdRealIdr, fxRate)
                                )}
                              </span>
                            </div>
                            <div className="flex items-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5">
                              <span className="text-xs font-medium text-zinc-400 mr-1.5">
                                Rp
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                placeholder="1.500.000"
                                value={
                                  newOrdRealIdr > 0
                                    ? formatIdrInput(newOrdRealIdr)
                                    : ''
                                }
                                onChange={(e) =>
                                  setNewOrdRealIdr(
                                    parseIdrInput(e.target.value)
                                  )
                                }
                                className="w-full bg-transparent text-xs text-right tabular-nums focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="sm:col-span-3">
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                Partial (Rp)
                              </label>
                              <span className="text-[10px] text-zinc-400 tabular-nums">
                                &asymp;{' '}
                                {formatUSD(
                                  convertIdrToUsdExact(newOrdPartialIdr, fxRate)
                                )}
                              </span>
                            </div>
                            <div className="flex items-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5">
                              <span className="text-xs font-medium text-zinc-400 mr-1.5">
                                Rp
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                placeholder="0"
                                value={
                                  newOrdPartialIdr > 0
                                    ? formatIdrInput(newOrdPartialIdr)
                                    : ''
                                }
                                onChange={(e) =>
                                  setNewOrdPartialIdr(
                                    parseIdrInput(e.target.value)
                                  )
                                }
                                className="w-full bg-transparent text-xs text-right tabular-nums focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Boost / Tip ($)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={newOrdBoostUSD}
                              onChange={(e) =>
                                setNewOrdBoostUSD(safeUSD(e.target.value))
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Status Payment
                            </label>
                            <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] p-0.5">
                              <button
                                type="button"
                                onClick={() => setNewOrdIsTransferred(false)}
                                className={`rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                                  !newOrdIsTransferred
                                    ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                    : 'text-zinc-500'
                                }`}
                              >
                                Belum
                              </button>
                              <button
                                type="button"
                                onClick={() => setNewOrdIsTransferred(true)}
                                className={`rounded-lg py-1 text-[10px] font-semibold transition-colors ${
                                  newOrdIsTransferred
                                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                                    : 'text-zinc-500'
                                }`}
                              >
                                Sudah
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Real Value ($)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={newOrdRealUSD}
                              onChange={(e) =>
                                setNewOrdRealUSD(safeUSD(e.target.value))
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Partial ($)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={newOrdPartialUSD}
                              onChange={(e) =>
                                setNewOrdPartialUSD(safeUSD(e.target.value))
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Boost / Tip ($)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={newOrdBoostUSD}
                              onChange={(e) =>
                                setNewOrdBoostUSD(safeUSD(e.target.value))
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                              Payment
                            </label>
                            <select
                              value={newOrdPayMethod}
                              onChange={(e) =>
                                setNewOrdPayMethod(
                                  e.target.value as DailyPaymentMethod
                                )
                              }
                              className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                            >
                              {newOrdRailOptions.map((pm) => (
                                <option key={pm} value={pm}>
                                  {pm}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                      <div className="sm:col-span-2 flex gap-1.5">
                        <button
                          type="submit"
                          className="flex-1 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] py-1.5 px-3 text-xs font-semibold transition-colors"
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddOrder(false)}
                          className="rounded-full bg-zinc-200/70 dark:bg-zinc-700/70 px-2.5 py-1.5 text-xs"
                        >
                          &times;
                        </button>
                      </div>
                    </form>
                  )}

                  {orderTableGroups.map((group) => (
                    <div key={group.key} className={group.title ? 'pt-1' : undefined}>
                      {group.title && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/60 dark:border-white/[0.06] px-4 pt-3 pb-2">
                          <h3 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                            {group.title}{' '}
                            <span className="font-normal text-zinc-500 dark:text-zinc-400">
                              ({group.rows.length})
                            </span>
                          </h3>
                          {group.subtitle && (
                            <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                              {group.subtitle}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                        <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] whitespace-nowrap text-[11px] font-medium text-zinc-500 dark:text-zinc-400 bg-white/60 dark:bg-[#1C1920]">
                              <th className="py-2.5 px-3.5 min-w-[185px]">Client &amp; Product</th>
                              <th className="py-2.5 px-2.5">Executor</th>
                              <th className="py-2.5 px-2.5">Talent (Max 3)</th>
                              <th className="py-2.5 px-2.5">Order / DL</th>
                              <th className="py-2.5 px-2.5 text-right">
                                {isFocusedLtk ? 'Real (Rp)' : 'Real ($)'}
                              </th>
                              <th className="py-2.5 px-2.5 text-center">Status</th>
                              <th className="py-2.5 px-2 text-center">Done</th>
                              <th className="py-2.5 px-2.5 text-right">
                                {isFocusedLtk ? 'Partial (Rp)' : 'Partial ($)'}
                              </th>
                              <th className="py-2.5 px-2.5 text-right">Boost ($)</th>
                              <th className="py-2.5 px-2.5">
                                {isFocusedLtk ? 'Payment (Transfer)' : 'Rail'}
                              </th>
                              <th className="py-2.5 px-2 text-center">
                                {isFocusedLtk ? 'Aksi' : '×'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                            {group.rows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={11}
                                  className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400"
                                >
                                  {isFocusedLtk && ltkOrderPaymentFilter !== 'all'
                                    ? `Tidak ada order LTK berstatus ${
                                        ltkOrderPaymentFilter === 'paid'
                                          ? 'Sudah Bayar'
                                          : 'Belum Bayar'
                                      }.`
                                    : group.emptyText}
                                </td>
                              </tr>
                            ) : (
                              group.rows.map((ord) => {
                                const ordAcc = record.accounts.find(
                                  (a) => a.id === ord.accountId
                                );
                                const rowIsLtk = Boolean(
                                  isFocusedLtk || (ordAcc && isLtkAccount(ordAcc))
                                );
                                return (
                                  <OrderProgressRow
                                    key={ord.id}
                                    ord={ord}
                                    rowPlatform={ordAcc?.platform}
                                    isLtkMode={rowIsLtk}
                                    fxRate={fxRate}
                                    disabled={isPeriodLockedForCurrentUser}
                                    onPatch={handlePatchOrder}
                                    onDelete={handleDeleteOrder}
                                    onCreateLtkInvoice={
                                      rowIsLtk
                                        ? handleOpenLtkInvoiceFromOrder
                                        : undefined
                                    }
                                  />
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </section>
              </div>

              {/* RIGHT STICKY PANEL (4 COLS): AUTO-COUNTER CARD + PAYMENT METHOD SPLIT */}
              <aside className="xl:col-span-4 xl:sticky xl:top-6 order-first xl:order-none space-y-5">
                {autoCounterCard}
                {paymentSplitCard}
              </aside>
            </div>
            )}
          </div>
        )}

        {/* =====================================================================
            SUB-TAB 02: LEMPAR KERJAAN (4-COL TOP SUMMARY STRIP + FULL-WIDTH TABLE)
        ===================================================================== */}
        {activeTab === 'outsource' && (
          <div className="space-y-5">
            {/* ACCOUNT FILTER PILLS FOR LEMPAR KERJAAN (STRICT PER-ACCOUNT FOCUS) */}
            <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 sm:gap-1.5 whitespace-nowrap pb-1">
              {visibleAccounts.length === 0 ? (
                <span className="glass-pill text-zinc-500 dark:text-zinc-400">
                  Belum ada akun marketplace yang ditugaskan untuk{' '}
                  {store.currentViewer.name}
                </span>
              ) : (
                <>
                  {visibleAccounts.map((acc) => {
                    const isActive = effectiveOutsourceAccountId === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => setSelectedOutsourceAccountId(acc.id)}
                        className={`inline-flex items-center gap-1.5 ${
                          isActive
                            ? 'glass-pill-active'
                            : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
                        }`}
                      >
                        <span>
                          {cleanAccountName(acc.name)} · {acc.platform}
                        </span>
                      </button>
                    );
                  })}
                  {!isTier4Admin && (
                    <button
                      type="button"
                      onClick={() => setSelectedOutsourceAccountId('ALL')}
                      className={
                        effectiveOutsourceAccountId === 'ALL'
                          ? 'glass-pill-active'
                          : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
                      }
                    >
                      Semua Akun (Studio)
                    </button>
                  )}
                </>
              )}
              {canManageAccounts && (
                <button
                  type="button"
                  onClick={openAccountManagerModal}
                  className="glass-pill shrink-0 border border-[#845E7D]/35 text-[#7E5A79] dark:text-[#DFC5DA] hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-white font-semibold transition-colors"
                >
                  + Kelola / Tambah Akun
                </button>
              )}
            </div>

            {/* TOP HORIZONTAL 4-COLUMN COMPACT SUMMARY STRIP */}
            <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
              {/* Summary 1: Lemparan per Akun */}
              <div className="glass-card p-4 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Lemparan per Akun
                  </span>
                  <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                    {outsourceSummary.totalCount} Brief
                  </span>
                </div>
                <div className="space-y-1.5 max-h-[108px] overflow-y-auto pr-0.5 text-xs">
                  {outsourceSummary.byAccount.length === 0 ? (
                    <p className="text-[11px] text-zinc-400 py-2">
                      Belum ada lemparan.
                    </p>
                  ) : (
                    outsourceSummary.byAccount.map((a) => (
                      <div
                        key={a.accountName}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                          {cleanAccountName(a.accountName)}
                        </span>
                        <span className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="text-[10.5px] text-zinc-400">
                            {a.projectCount}x
                          </span>
                          <span className="font-semibold text-zinc-900 dark:text-white">
                            {formatIDR(a.totalDealIDR)}
                          </span>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Summary 2: Status Transfer */}
              <div className="glass-card p-4 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Status Transfer
                  </span>
                  <span className="text-[10.5px] text-zinc-400 tabular-nums">
                    {outsourceSummary.transferSplit.transferredCount}/
                    {outsourceSummary.transferSplit.totalTrackableSlots} Lunas
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] px-3 py-2">
                    <span className="text-[10px] font-medium block">
                      Transferred
                    </span>
                    <span className="text-xs font-bold tabular-nums block truncate mt-0.5">
                      {formatIDR(outsourceSummary.transferSplit.transferredIDR)}
                    </span>
                    <span className="text-[10px] opacity-80">
                      {outsourceSummary.transferSplit.transferredCount} Lunas
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#D4B499]/15 text-[#8A6544] dark:text-[#D4B499] px-3 py-2">
                    <span className="text-[10px] font-medium block">
                      Belum Transfer
                    </span>
                    <span className="text-xs font-bold tabular-nums block truncate mt-0.5">
                      {formatIDR(
                        outsourceSummary.transferSplit.belumTransferIDR
                      )}
                    </span>
                    <span className="text-[10px] opacity-80">
                      {outsourceSummary.transferSplit.belumTransferCount} Antre
                    </span>
                  </div>
                </div>
              </div>

              {/* Summary 3: Freelance Dalam vs Luar */}
              <div className="glass-card p-4 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Freelance Dalam vs Luar
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-zinc-200/70 dark:border-white/10 bg-white/60 dark:bg-white/[0.03] px-3 py-2">
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block">
                      Dalam (Studio)
                    </span>
                    <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {outsourceSummary.dalamVsLuar.dalamPct}%{' '}
                      <span className="text-[10px] font-normal text-zinc-400">
                        ({outsourceSummary.dalamVsLuar.dalamCount})
                      </span>
                    </span>
                    <span className="block text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums truncate">
                      {formatIDR(outsourceSummary.dalamVsLuar.dalamIDR)}
                    </span>
                  </div>
                  <div className="rounded-xl border border-zinc-200/70 dark:border-white/10 bg-white/60 dark:bg-white/[0.03] px-3 py-2">
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block">
                      Luar (Personal)
                    </span>
                    <span className="text-sm font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {outsourceSummary.dalamVsLuar.luarPct}%{' '}
                      <span className="text-[10px] font-normal text-zinc-400">
                        ({outsourceSummary.dalamVsLuar.luarCount})
                      </span>
                    </span>
                    <span className="block text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums truncate">
                      {formatIDR(outsourceSummary.dalamVsLuar.luarIDR)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Summary 4: Project per Freelancer */}
              <div className="glass-card p-4 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Project per Freelancer
                  </span>
                  <span className="text-[10.5px] text-zinc-400 tabular-nums">
                    {outsourceSummary.byFreelancer.length} Talent
                  </span>
                </div>
                <div className="space-y-1.5 max-h-[108px] overflow-y-auto pr-0.5 text-xs">
                  {outsourceSummary.byFreelancer.length === 0 ? (
                    <p className="text-[11px] text-zinc-400 py-2">
                      Belum ada freelancer ditugaskan.
                    </p>
                  ) : (
                    outsourceSummary.byFreelancer.map((fl) => (
                      <div
                        key={fl.freelancerName}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <UserAvatar
                            name={fl.freelancerName}
                            size="sm"
                            className="!w-5 !h-5 !text-[8px]"
                          />
                          <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {fl.freelancerName}
                          </span>
                        </div>
                        <span className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="text-[10px] text-zinc-400">
                            {fl.doneCount}/{fl.projectCount}
                          </span>
                          <span className="font-semibold text-zinc-900 dark:text-white">
                            {formatIDR(fl.totalDealIDR)}
                          </span>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>

            {/* 2-TAB SWITCHER: DONE PROJECT (PRODUCTION) VS PEMBAYARAN (PAID / UNPAID) */}
            {(() => {
              const belumDoneCount = filteredOutsourceEntries.filter(
                (r) => !r.isDone
              ).length;
              const doneProjectCount = filteredOutsourceEntries.filter(
                (r) => r.isDone
              ).length;
              const unpaidCount = filteredOutsourceEntries.filter((r) =>
                doesOutsourceEntryHaveUnpaidArtist(
                  r,
                  getNormalizedOutsourceFreelancers(r, fxRate)
                )
              ).length;
              const paidCount = filteredOutsourceEntries.length - unpaidCount;

              const displayedOutsourceEntries =
                outsourceSubTab === 'project'
                  ? filteredOutsourceEntries.filter((r) =>
                      outsourceDoneFilter === 'belum_done'
                        ? !r.isDone
                        : outsourceDoneFilter === 'done'
                          ? r.isDone
                          : true
                    )
                  : filteredOutsourceEntries.filter((r) => {
                      const hasUnpaid = doesOutsourceEntryHaveUnpaidArtist(
                        r,
                        getNormalizedOutsourceFreelancers(r, fxRate)
                      );
                      return outsourcePayFilter === 'unpaid'
                        ? hasUnpaid
                        : outsourcePayFilter === 'paid'
                          ? !hasUnpaid
                          : true;
                    });

              return (
                <section className="glass-card overflow-hidden">
                  {/* Top Bar: 2 Sub-Tabs + Header Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200/60 dark:border-white/[0.06] px-3.5 sm:px-5 py-2.5 sm:py-3">
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                      <div
                        role="tablist"
                        aria-label="Tab Lempar Kerjaan"
                        className="flex max-w-full overflow-x-auto no-scrollbar rounded-full bg-zinc-900/5 dark:bg-white/[0.06] p-1 border border-zinc-200/70 dark:border-white/10 whitespace-nowrap"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={outsourceSubTab === 'project'}
                          onClick={() => setOutsourceSubTab('project')}
                          className={`shrink-0 rounded-full px-2.5 sm:px-3.5 py-1 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all ${
                            outsourceSubTab === 'project'
                              ? 'bg-[#845E7D] text-white shadow-sm'
                              : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          Done Project
                          <span className="ml-1 opacity-80 tabular-nums text-[10px]">
                            ({doneProjectCount}/{filteredOutsourceEntries.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={outsourceSubTab === 'payment'}
                          onClick={() => setOutsourceSubTab('payment')}
                          className={`shrink-0 rounded-full px-2.5 sm:px-3.5 py-1 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all ${
                            outsourceSubTab === 'payment'
                              ? 'bg-[#845E7D] text-white shadow-sm'
                              : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          Pembayaran
                          <span className="ml-1 opacity-80 tabular-nums text-[10px]">
                            ({unpaidCount} Unpaid)
                          </span>
                        </button>
                      </div>

                      <h2 className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 hidden sm:inline">
                        {formatOutsourceHeaderLabel({
                          studioId,
                          isTier4Admin,
                          effectiveAccountId: effectiveOutsourceAccountId,
                          activeAccountName: activeOutsourceAccount?.name,
                        })}
                      </h2>
                      {outsourceSummary.overBudgetCount > 0 && (
                        <span className="rounded-full bg-[#B56565]/15 border border-[#D48A8A]/30 px-2.5 py-0.5 text-[10px] font-semibold text-[#9C4A4A] dark:text-[#D48A8A]">
                          {outsourceSummary.overBudgetCount} Over Budget
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleOutsourceSortDir}
                        title="Ubah urutan tanggal Lempar Kerjaan"
                        className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-white/[0.04] hover:border-[#845E7D]/50 px-3 py-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 transition-colors"
                      >
                        {outsourceSortDir === 'desc'
                          ? 'Urutan: Terbaru → Lama'
                          : 'Urutan: Lama → Terbaru'}
                      </button>
                      {outsourceSubTab === 'project' &&
                        !isPeriodLockedForCurrentUser &&
                        previousPeriodKey && (
                          <button
                            type="button"
                            disabled={isPullingCarryOver}
                            onClick={handlePullCarryOver}
                            title={`Tarik Order Progress & Lempar Kerjaan belum Done dari ${previousPeriodLabel}`}
                            className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D] hover:text-white px-3 py-1.5 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] transition-colors disabled:opacity-45 disabled:pointer-events-none"
                          >
                            {isPullingCarryOver
                              ? 'Menarik...'
                              : `↻ Carry-Over ${previousPeriodShortLabel}`}
                          </button>
                        )}
                      <button
                        type="button"
                        disabled={isPeriodLockedForCurrentUser}
                        onClick={() =>
                          setShowAddOutsource((prev) => {
                            const next = !prev;
                            if (next) {
                              const todayWib = getTodayWibIsoDate();
                              setNewOutBriefDate(
                                todayWib.startsWith(periodPrefix)
                                  ? todayWib
                                  : getDefaultBriefDateForPeriod(periodPrefix)
                              );
                            }
                            return next;
                          })
                        }
                        className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-40 disabled:pointer-events-none"
                      >
                        + Tambah Brief
                      </button>
                    </div>
                  </div>

                  {/* Compact Status Filter Strip per Sub-Tab */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/50 dark:border-white/[0.05] bg-zinc-50/60 dark:bg-white/[0.015] px-5 py-2.5">
                    {outsourceSubTab === 'project' ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            {
                              id: 'belum_done',
                              label: `Belum Done (${belumDoneCount})`,
                            },
                            { id: 'done', label: `Done (${doneProjectCount})` },
                            {
                              id: 'all',
                              label: `Semua (${filteredOutsourceEntries.length})`,
                            },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setOutsourceDoneFilter(f.id)}
                            className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                              outsourceDoneFilter === f.id
                                ? 'bg-[#141217] text-white dark:bg-[#DFC5DA] dark:text-[#141217]'
                                : 'bg-white/80 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300 border border-zinc-200/70 dark:border-white/10 hover:border-[#845E7D]/50'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: 'unpaid', label: `Unpaid (${unpaidCount})` },
                            { id: 'paid', label: `Paid (${paidCount})` },
                            {
                              id: 'all',
                              label: `Semua (${filteredOutsourceEntries.length})`,
                            },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setOutsourcePayFilter(f.id)}
                            className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                              outsourcePayFilter === f.id
                                ? 'bg-[#141217] text-white dark:bg-[#DFC5DA] dark:text-[#141217]'
                                : 'bg-white/80 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300 border border-zinc-200/70 dark:border-white/10 hover:border-[#845E7D]/50'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {(() => {
                      let totalPedomanIdr = 0;
                      let totalDealAllIdr = 0;
                      let overCount = 0;
                      for (const entry of displayedOutsourceEntries) {
                        const p = computeOutsourceBudgetPedoman({
                          realValueUsd: entry.realValueUSD,
                          slots: getNormalizedOutsourceFreelancers(entry),
                          fxRate,
                        });
                        totalPedomanIdr += p.maxBudgetIdr;
                        totalDealAllIdr += p.totalDealIdr;
                        if (p.isOverBudget) overCount += 1;
                      }
                      const totalOver = totalDealAllIdr > totalPedomanIdr;
                      return (
                        <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
                          <span className="text-zinc-500 dark:text-zinc-400">
                            {outsourceSubTab === 'project'
                              ? 'Edit inline Brief, Deadline, Tags, Fee Rp & Done per Artist'
                              : 'Guardrail 30%, Deal Fee Rp per Artist & Status Transfer'}
                          </span>
                          {displayedOutsourceEntries.length > 0 && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                overCount > 0 || totalOver
                                  ? 'border-[#D48A8A]/40 bg-[#B56565]/12 text-[#9C4A4A] dark:text-[#D48A8A]'
                                  : 'border-[#7CA982]/35 bg-[#5E9E7E]/12 text-[#4E7A56] dark:text-[#7CA982]'
                              }`}
                            >
                              Pedoman 30%: {formatIDR(totalPedomanIdr)} · Deal:{' '}
                              {formatIDR(totalDealAllIdr)}
                              {overCount > 0 ? ` · ${overCount} Over` : ' · Aman'}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>

              {carryOverToast && (
                <div
                  className={`flex items-center justify-between gap-3 border-b px-5 py-2 text-xs font-medium ${
                    carryOverToast.tone === 'success'
                      ? 'border-[#7CA982]/30 bg-[#5E9E7E]/10 text-[#4E7A56] dark:text-[#7CA982]'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <span>{carryOverToast.text}</span>
                  <button
                    type="button"
                    onClick={() => setCarryOverToast(null)}
                    className="px-1 font-bold opacity-75 hover:opacity-100"
                  >
                    &times;
                  </button>
                </div>
              )}

              {showAddOutsource && !isPeriodLockedForCurrentUser && (
                <form
                  onSubmit={handleAddOutsource}
                  className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Akun Marketplace
                    </label>
                    {visibleAccounts.length <= 1 ? (
                      <div className="w-full rounded-xl border border-[#845E7D]/30 bg-[#845E7D]/10 px-3 py-1.5 text-xs font-semibold text-[#7E5A79] dark:text-[#DFC5DA] truncate">
                        {visibleAccounts[0]
                          ? `${cleanAccountName(visibleAccounts[0].name)} · ${normalizePlatformDisplay(visibleAccounts[0].platform)}`
                          : 'Belum ada akun'}
                      </div>
                    ) : (
                      <select
                        value={newOutAccountId}
                        onChange={(e) => setNewOutAccountId(e.target.value)}
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                      >
                        {visibleAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {cleanAccountName(acc.name)} ·{' '}
                            {normalizePlatformDisplay(acc.platform)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Client Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Nama klien..."
                      value={newOutClient}
                      onChange={(e) => setNewOutClient(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Freelancer Awal (#1)
                    </label>
                    <input
                      type="text"
                      list="santer-talent-list"
                      value={newOutFreelancer}
                      onChange={(e) => setNewOutFreelancer(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Product
                    </label>
                    <input
                      type="text"
                      placeholder="Character Sheet / Rigging"
                      value={newOutProduct}
                      onChange={(e) => setNewOutProduct(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Tgl Lempar
                    </label>
                    <input
                      type="date"
                      value={newOutBriefDate}
                      onChange={(e) => setNewOutBriefDate(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Deadline (Opsional)
                    </label>
                    <input
                      type="date"
                      value={newOutDeadline}
                      onChange={(e) => setNewOutDeadline(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Tipe Eksekutor
                    </label>
                    <select
                      value={newOutExecutor}
                      onChange={(e) =>
                        setNewOutExecutor(
                          e.target.value as
                            | 'Freelance Dalam'
                            | 'Freelance Luar'
                        )
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                    >
                      <option value="Freelance Luar">Freelance Luar</option>
                      <option value="Freelance Dalam">Freelance Dalam</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Detail Brief
                    </label>
                    <input
                      type="text"
                      placeholder="Catatan fokus pengerjaan..."
                      value={newOutDetails}
                      onChange={(e) => setNewOutDetails(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Real ($)
                    </label>
                    <BufferedNumberInput
                      min={0}
                      maxDecimals={2}
                      formatThousands
                      value={newOutRealUSD}
                      onCommit={(v) => {
                        setNewOutRealUSD(v);
                        setNewOutBudgetIDR(
                          calculateOutsourceGuardrail({
                            realValueUsd: v,
                            freelancers: [],
                            fxRate,
                          }).maxBudgetIdr
                        );
                      }}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 py-1.5 text-xs text-right tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Deal Awal (Rp)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatIdrDigits(newOutDealIDR)}
                      onChange={(e) =>
                        setNewOutDealIDR(parseIdrDigits(e.target.value))
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right font-semibold tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-1 flex gap-1">
                    <button
                      type="submit"
                      disabled={visibleAccounts.length === 0}
                      className="flex-1 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 py-1.5 px-2.5 text-xs font-semibold disabled:opacity-40"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddOutsource(false)}
                      className="rounded-full bg-zinc-200/70 dark:bg-zinc-700/70 px-2 py-1.5 text-xs"
                    >
                      &times;
                    </button>
                  </div>
                  {(() => {
                    const draftPedoman = computeOutsourceBudgetPedoman({
                      realValueUsd: newOutRealUSD,
                      slots: [
                        {
                          id: 'draft-1',
                          freelancerName: newOutFreelancer || 'Artist #1',
                          dealFeeIDR: newOutDealIDR,
                        },
                      ],
                      fxRate,
                    });
                    return (
                      <div className="sm:col-span-12 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/60 dark:border-white/[0.07] bg-zinc-50/80 dark:bg-[#161419]/70 px-3 py-1.5 text-[11px]">
                        <span className="text-zinc-500 dark:text-zinc-400">
                          Pedoman Budget Fee 30% (Auto):{' '}
                          <strong className="text-[#7E5A79] dark:text-[#DFC5DA] tabular-nums">
                            {formatUSD(draftPedoman.maxBudgetUsd)} ·{' '}
                            {formatIDR(draftPedoman.maxBudgetIdr)}
                          </strong>
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                            draftPedoman.isOverBudget
                              ? 'bg-[#B56565]/15 text-[#9C4A4A] dark:text-[#D48A8A]'
                              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                          }`}
                        >
                          {draftPedoman.isOverBudget
                            ? `OVER +${formatIDR(draftPedoman.overByIdr)} (${draftPedoman.utilizationPct}%)`
                            : `AMAN · Sisa ${formatIDR(draftPedoman.remainingIdr)} (${draftPedoman.utilizationPct}%)`}
                        </span>
                      </div>
                    );
                  })()}
                </form>
              )}

              {/* TAB 1: DONE PROJECT (PRODUCTION & ARTIST PROGRESS) vs TAB 2: PEMBAYARAN (PAID / UNPAID) */}
              {outsourceSubTab === 'project' ? (
                <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                  <table className="w-full min-w-[960px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        <th className="py-3 px-4 min-w-[185px]">Client &amp; Akun</th>
                        <th className="py-3 px-4 min-w-[235px]">Brief &amp; Deadline</th>
                        <th className="py-3 px-4 min-w-[430px]">
                          Artist, Progress &amp; Done per Artist (Max 3)
                        </th>
                        <th className="py-3 px-4 text-right min-w-[140px]">
                          Status Project
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                      {displayedOutsourceEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="py-10 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                          >
                            {filteredOutsourceEntries.length === 0
                              ? 'Belum ada brief Lempar Kerjaan untuk akun ini. Klik "+ Tambah Brief" untuk mengalokasikan freelancer.'
                              : 'Tidak ada brief yang cocok dengan filter status saat ini.'}
                          </td>
                        </tr>
                      ) : (
                        displayedOutsourceEntries.map((row) => {
                          const m = computeOutsourceBudgetMetrics(row, fxRate);
                          const canAddSlot = m.slots.length < 3;
                          const isTagPopoverOpen = openFocusTagRowId === row.id;
                          const doneArtistsCount = m.slots.filter((s) =>
                            resolveOutsourceSlotIsDone(s)
                          ).length;
                          const paidArtistsCount = m.slots.filter((s) =>
                            resolveOutsourceSlotIsPaid(s, row.isPaid)
                          ).length;
                          const resolvedRowAccountId =
                            row.accountId &&
                            visibleAccounts.some((a) => a.id === row.accountId)
                              ? row.accountId
                              : (visibleAccounts.find(
                                  (a) =>
                                    cleanAccountName(a.name).toLowerCase() ===
                                    cleanAccountName(row.accountName).toLowerCase()
                                )?.id ?? visibleAccounts[0]?.id ?? '');
                          const isAccountSelectLocked =
                            isPeriodLockedForCurrentUser ||
                            (isTier4Admin && visibleAccounts.length <= 1);

                          return (
                            <tr
                              key={row.id}
                              className={`transition-colors align-top ${
                                row.isDone
                                  ? 'bg-[#7CA982]/[0.05] hover:bg-[#7CA982]/[0.09]'
                                  : 'hover:bg-white/70 dark:hover:bg-[#1C1920]'
                              }`}
                            >
                              {/* Col 1: Editable Client & Scoped Account */}
                              <td className="py-3 px-4 space-y-1.5">
                                <BufferedTextInput
                                  disabled={isPeriodLockedForCurrentUser}
                                  value={row.clientName}
                                  placeholder="Nama client..."
                                  onCommit={(nextVal) =>
                                    handlePatchOutsource(row.id, {
                                      clientName: nextVal,
                                    })
                                  }
                                  onBlurAfterCommit={() =>
                                    void flushPendingSupabaseSync()
                                  }
                                  aria-label={`Client Lempar Kerjaan ${row.clientName}`}
                                  className="w-full rounded-lg border border-transparent hover:border-zinc-200/80 dark:hover:border-white/10 focus:border-[#845E7D] bg-transparent focus:bg-white dark:focus:bg-[#161419] px-1.5 py-0.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
                                />
                                <div>
                                  <select
                                    disabled={isAccountSelectLocked}
                                    value={resolvedRowAccountId}
                                    aria-label={`Akun Lempar Kerjaan ${row.clientName}`}
                                    onChange={(e) => {
                                      handlePatchOutsource(row.id, {
                                        accountId: e.target.value,
                                      });
                                      void flushPendingSupabaseSync();
                                    }}
                                    className="max-w-full rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/90 dark:bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-zinc-700 dark:text-zinc-200 focus:outline-none focus:border-[#845E7D] disabled:opacity-70"
                                  >
                                    {visibleAccounts.map((acc) => (
                                      <option
                                        key={acc.id}
                                        value={acc.id}
                                        className="bg-white dark:bg-[#161419]"
                                      >
                                        {cleanAccountName(acc.name)} ·{' '}
                                        {normalizePlatformDisplay(acc.platform)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {extractCarryOverOriginPeriod(row.notes) && (
                                  <div>
                                    <span
                                      title={`Brief carry-over dari periode ${extractCarryOverOriginPeriod(row.notes)}`}
                                      className="inline-flex rounded-full border border-[#845E7D]/30 bg-[#845E7D]/12 px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]"
                                    >
                                      Carry-Over{' '}
                                      {extractCarryOverOriginPeriod(row.notes)}
                                    </span>
                                  </div>
                                )}
                              </td>

                              {/* Col 2: Editable Brief, Tgl Lempar, Deadline & Focus Tags */}
                              <td className="py-3 px-4 space-y-1.5 max-w-[290px]">
                                <BufferedTextInput
                                  disabled={isPeriodLockedForCurrentUser}
                                  value={row.product}
                                  placeholder="Judul brief / produk..."
                                  onCommit={(nextVal) =>
                                    handlePatchOutsource(row.id, {
                                      product: nextVal,
                                    })
                                  }
                                  onBlurAfterCommit={() =>
                                    void flushPendingSupabaseSync()
                                  }
                                  aria-label={`Brief ${row.clientName}`}
                                  className="w-full rounded-lg border border-transparent hover:border-zinc-200/80 dark:hover:border-white/10 focus:border-[#845E7D] bg-transparent focus:bg-white dark:focus:bg-[#161419] px-1.5 py-0.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
                                />
                                <div className="flex flex-wrap items-center gap-1.5 relative">
                                  <label
                                    title="Tanggal brief dilempar ke artist"
                                    className="inline-flex items-center gap-1 rounded-md border border-[#845E7D]/25 bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/12 px-1.5 py-0.5 text-[10px] text-[#7E5A79] dark:text-[#DFC5DA] tabular-nums"
                                  >
                                    <span className="font-semibold text-[9.5px] opacity-85">
                                      Tgl Lempar
                                    </span>
                                    <input
                                      type="date"
                                      disabled={isPeriodLockedForCurrentUser}
                                      aria-label={`Tanggal Lempar ${row.clientName}`}
                                      value={row.briefDate || ''}
                                      onChange={(e) => {
                                        handlePatchOutsource(row.id, {
                                          briefDate: e.target.value,
                                        });
                                        void flushPendingSupabaseSync();
                                      }}
                                      className="bg-transparent text-[10px] font-medium text-zinc-700 dark:text-zinc-100 focus:outline-none disabled:opacity-60 cursor-pointer"
                                    />
                                  </label>
                                  <label
                                    title="Deadline pengerjaan"
                                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums"
                                  >
                                    <span className="font-semibold text-[9.5px] opacity-80">
                                      {row.deadline ? 'DL' : '+ DL'}
                                    </span>
                                    <input
                                      type="date"
                                      disabled={isPeriodLockedForCurrentUser}
                                      aria-label={`Deadline ${row.clientName}`}
                                      value={row.deadline || ''}
                                      onChange={(e) => {
                                        handlePatchOutsource(row.id, {
                                          deadline: e.target.value,
                                        });
                                        void flushPendingSupabaseSync();
                                      }}
                                      className="bg-transparent text-[10px] font-medium text-zinc-700 dark:text-zinc-200 focus:outline-none disabled:opacity-60 cursor-pointer"
                                    />
                                  </label>
                                  {row.focusAreas.map((tag) => (
                                    <span
                                      key={tag}
                                      className="inline-flex items-center gap-1 rounded-full bg-[#845E7D]/12 text-[#7E5A79] dark:text-[#C8A2C0] px-2 py-0.5 text-[9.5px] font-medium"
                                    >
                                      {tag}
                                      {!isPeriodLockedForCurrentUser && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleToggleOutsourceFocus(
                                              row.id,
                                              tag
                                            )
                                          }
                                          aria-label={`Hapus tag ${tag}`}
                                          className="hover:text-rose-500 font-bold leading-none"
                                        >
                                          &times;
                                        </button>
                                      )}
                                    </span>
                                  ))}
                                  <button
                                    type="button"
                                    disabled={isPeriodLockedForCurrentUser}
                                    onClick={() => {
                                      setCustomFocusTagInput('');
                                      setOpenFocusTagRowId((prev) =>
                                        prev === row.id ? null : row.id
                                      );
                                    }}
                                    className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none ${
                                      isTagPopoverOpen
                                        ? 'border-[#845E7D] bg-[#845E7D] text-white'
                                        : 'border-zinc-200/80 dark:border-white/10 text-zinc-500 hover:border-[#845E7D]/50 hover:text-[#845E7D] dark:text-zinc-400'
                                    }`}
                                  >
                                    + tag
                                  </button>
                                </div>

                                {isTagPopoverOpen && !isPeriodLockedForCurrentUser && (
                                  <div className="mt-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] p-2.5 shadow-lg space-y-2">
                                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                                      <span>Focus Tags</span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenFocusTagRowId(null)}
                                        className="font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                                      >
                                        Tutup
                                      </button>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {OUTSOURCE_FOCUS_AREAS.map((tag) => {
                                        const active =
                                          row.focusAreas.includes(tag);
                                        return (
                                          <button
                                            key={tag}
                                            type="button"
                                            onClick={() =>
                                              handleToggleOutsourceFocus(
                                                row.id,
                                                tag
                                              )
                                            }
                                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                              active
                                                ? 'bg-[#845E7D] text-white font-semibold'
                                                : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10'
                                            }`}
                                          >
                                            {tag}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <div className="flex items-center gap-1 pt-1 border-t border-zinc-200/60 dark:border-white/[0.06]">
                                      <input
                                        type="text"
                                        value={customFocusTagInput}
                                        onChange={(e) =>
                                          setCustomFocusTagInput(e.target.value)
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            if (customFocusTagInput.trim()) {
                                              handleToggleOutsourceFocus(
                                                row.id,
                                                customFocusTagInput.trim()
                                              );
                                              setCustomFocusTagInput('');
                                            }
                                          }
                                        }}
                                        placeholder="Tag custom..."
                                        className="flex-1 min-w-0 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-[#1C1920] px-2 py-1 text-[10.5px] focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (customFocusTagInput.trim()) {
                                            handleToggleOutsourceFocus(
                                              row.id,
                                              customFocusTagInput.trim()
                                            );
                                            setCustomFocusTagInput('');
                                          }
                                        }}
                                        className="rounded-lg bg-[#845E7D] px-2 py-1 text-[10px] font-semibold text-white"
                                      >
                                        +
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </td>

                              {/* Col 3: All Artist Slots (1..3) Editable Inline + Per-Artist Done & Paid Toggles */}
                              <td className="py-3 px-4 space-y-2">
                                {m.slots.map((slot, idx) => {
                                  const slotDone = resolveOutsourceSlotIsDone(slot);
                                  const slotPaid = resolveOutsourceSlotIsPaid(
                                    slot,
                                    row.isPaid
                                  );
                                  return (
                                    <div
                                      key={slot.id}
                                      className={`flex flex-wrap items-center gap-1.5 rounded-xl border px-2 py-1.5 ${
                                        slotDone
                                          ? 'border-[#7CA982]/35 bg-[#5E9E7E]/[0.06]'
                                          : 'border-zinc-200/70 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.02]'
                                      }`}
                                    >
                                      <UserAvatar
                                        name={slot.freelancerName || `#${idx + 1}`}
                                        size="sm"
                                        className="!w-5 !h-5 !text-[8.5px] shrink-0"
                                      />
                                      <input
                                        type="text"
                                        list="santer-talent-list"
                                        disabled={isPeriodLockedForCurrentUser}
                                        placeholder={`Artist #${idx + 1}...`}
                                        value={slot.freelancerName}
                                        onChange={(e) =>
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            { freelancerName: e.target.value }
                                          )
                                        }
                                        onBlur={() =>
                                          void flushPendingSupabaseSync()
                                        }
                                        className="w-28 rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white dark:bg-[#161419] px-2 py-0.5 text-[11.5px] font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#845E7D] disabled:opacity-60"
                                      />
                                      <input
                                        type="text"
                                        disabled={isPeriodLockedForCurrentUser}
                                        placeholder="Stage/Role..."
                                        value={slot.roleTag}
                                        onChange={(e) =>
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            { roleTag: e.target.value }
                                          )
                                        }
                                        onBlur={() =>
                                          void flushPendingSupabaseSync()
                                        }
                                        className="w-20 rounded-lg border border-zinc-200/60 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-1.5 py-0.5 text-[10.5px] text-zinc-700 dark:text-zinc-300 focus:outline-none focus:border-[#845E7D] disabled:opacity-60"
                                      />
                                      <select
                                        disabled={isPeriodLockedForCurrentUser}
                                        value={slot.progress}
                                        aria-label={`Progress Artist ${idx + 1}`}
                                        onChange={(e) => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            {
                                              progress: e.target
                                                .value as OutsourceSlotProgress,
                                            }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold focus:outline-none disabled:opacity-60 ${
                                          slotDone
                                            ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                            : slot.progress === 'WIP' ||
                                                slot.progress === 'Sketch/Draft'
                                              ? 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0]'
                                              : slot.progress === 'Revision'
                                                ? 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499]'
                                                : 'bg-zinc-100 text-zinc-700 dark:bg-white/[0.08] dark:text-zinc-300'
                                        }`}
                                      >
                                        {OUTSOURCE_PROGRESS_STATUSES.map(
                                          (st) => (
                                            <option
                                              key={st}
                                              value={st}
                                              className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-zinc-100"
                                            >
                                              {st}
                                            </option>
                                          )
                                        )}
                                      </select>
                                      <select
                                        disabled={isPeriodLockedForCurrentUser}
                                        value={
                                          slot.executorType ?? row.executorType
                                        }
                                        aria-label={`Tipe Executor Artist ${idx + 1}`}
                                        onChange={(e) => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            {
                                              executorType: e.target.value as
                                                | 'Freelance Dalam'
                                                | 'Freelance Luar',
                                            }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        className="rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300 focus:outline-none disabled:opacity-60"
                                      >
                                        <option value="Freelance Luar">Luar</option>
                                        <option value="Freelance Dalam">Dalam</option>
                                      </select>

                                      {/* Individual Per-Artist Deal Fee (Rp) */}
                                      <div className="inline-flex items-center rounded-lg border border-zinc-200/75 dark:border-white/10 bg-white dark:bg-[#161419] px-1.5 py-0.5">
                                        <span className="text-[9.5px] text-zinc-400 mr-0.5">
                                          Rp
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          disabled={isPeriodLockedForCurrentUser}
                                          value={formatIdrDigits(slot.dealFeeIDR)}
                                          onChange={(e) =>
                                            handlePatchOutsourceFreelancerSlot(
                                              row.id,
                                              slot.id,
                                              {
                                                dealFeeIDR: parseIdrDigits(
                                                  e.target.value
                                                ),
                                              }
                                            )
                                          }
                                          onBlur={() =>
                                            void flushPendingSupabaseSync()
                                          }
                                          aria-label={`Fee Rp Artist ${idx + 1} ${row.clientName}`}
                                          className="w-20 bg-transparent text-right text-[10.5px] font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
                                        />
                                      </div>

                                      {/* Per-Artist Done Checkbox/Pill Toggle */}
                                      <button
                                        type="button"
                                        disabled={isPeriodLockedForCurrentUser}
                                        onClick={() => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            { isDone: !slotDone }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        title={
                                          slotDone
                                            ? 'Tandai artist belum selesai'
                                            : 'Tandai artist Done'
                                        }
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                                          slotDone
                                            ? 'border-[#7CA982]/40 bg-[#5E9E7E] text-white'
                                            : 'border-zinc-300/80 dark:border-white/15 bg-white dark:bg-[#161419] text-zinc-600 dark:text-zinc-300 hover:border-[#5E9E7E]'
                                        }`}
                                      >
                                        <span>{slotDone ? '✓' : '○'}</span>
                                        <span>Done</span>
                                      </button>

                                      {/* Per-Artist Transfer / Paid Pill Toggle */}
                                      <button
                                        type="button"
                                        disabled={isPeriodLockedForCurrentUser}
                                        onClick={() => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            { isPaid: !slotPaid }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        title={
                                          slotPaid
                                            ? 'Tandai artist belum ditransfer'
                                            : 'Tandai artist sudah ditransfer (Paid)'
                                        }
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                                          slotPaid
                                            ? 'border-[#7CA982]/40 bg-[#5E9E7E]/20 text-[#4E7A56] dark:text-[#7CA982]'
                                            : 'border-[#D4B499]/50 bg-[#D4B499]/15 text-[#8A6544] dark:text-[#D4B499] hover:bg-[#D4B499]/25'
                                        }`}
                                      >
                                        <span>{slotPaid ? '✓ Paid' : 'Transfer'}</span>
                                      </button>

                                      {m.slots.length > 1 && (
                                        <button
                                          type="button"
                                          disabled={isPeriodLockedForCurrentUser}
                                          onClick={() =>
                                            handleRemoveOutsourceFreelancerSlot(
                                              row.id,
                                              slot.id
                                            )
                                          }
                                          title="Hapus slot artist"
                                          className="ml-auto rounded-full px-1 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 text-xs transition-colors disabled:opacity-30"
                                        >
                                          &times;
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}

                                <div className="flex items-center gap-2 pt-0.5">
                                  {canAddSlot ? (
                                    <button
                                      type="button"
                                      disabled={isPeriodLockedForCurrentUser}
                                      onClick={() =>
                                        handleAddOutsourceFreelancerSlot(row.id)
                                      }
                                      className="rounded-full bg-zinc-100 hover:bg-[#845E7D]/15 text-zinc-700 hover:text-[#845E7D] dark:bg-white/[0.06] dark:text-zinc-300 dark:hover:text-[#C8A2C0] border border-zinc-200/70 dark:border-white/10 px-2.5 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none"
                                    >
                                      + Artist ({m.slots.length}/3)
                                    </button>
                                  ) : (
                                    <span className="text-[10px] text-zinc-400">
                                      3/3 Artist terisi
                                    </span>
                                  )}
                                  <span className="text-[10px] text-zinc-400 tabular-nums">
                                    {doneArtistsCount}/{m.slots.length} artist done ·{' '}
                                    {paidArtistsCount}/{m.slots.length} paid
                                  </span>
                                </div>
                              </td>

                              {/* Col 4: Project-Level Done Toggle + Delete */}
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isPeriodLockedForCurrentUser}
                                    onClick={() => {
                                      handlePatchOutsource(row.id, {
                                        isDone: !row.isDone,
                                      });
                                      void flushPendingSupabaseSync();
                                    }}
                                    title="Toggle status selesai proyek"
                                    className={`rounded-full text-[10.5px] font-semibold px-3 py-1 transition-colors disabled:opacity-60 ${
                                      row.isDone
                                        ? 'bg-[#5E9E7E]/20 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/40'
                                        : 'bg-[#845E7D]/12 text-[#7E5A79] dark:text-[#DFC5DA] border border-[#845E7D]/30 hover:bg-[#845E7D]/20'
                                    }`}
                                  >
                                    {row.isDone ? 'DONE ✓' : 'AKTIF'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isPeriodLockedForCurrentUser}
                                    onClick={() => handleDeleteOutsource(row.id)}
                                    aria-label={`Hapus brief ${row.clientName}`}
                                    className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 text-sm transition-colors disabled:opacity-30 disabled:pointer-events-none"
                                  >
                                    &times;
                                  </button>
                                </div>
                                {(() => {
                                  const pedoman = computeOutsourceBudgetPedoman({
                                    realValueUsd: row.realValueUSD,
                                    slots: m.slots,
                                    fxRate,
                                  });
                                  return (
                                    <div className="mt-1.5 space-y-1 text-right tabular-nums">
                                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                        {row.isPaid ? 'Paid ✓' : 'Unpaid'} · Deal{' '}
                                        <strong className="text-zinc-900 dark:text-zinc-100">
                                          {formatIDR(pedoman.totalDealIdr)}
                                        </strong>
                                      </div>
                                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                        Pedoman 30%: {formatIDR(pedoman.maxBudgetIdr)}
                                      </div>
                                      <div>
                                        <span
                                          className={`inline-flex rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
                                            pedoman.isOverBudget
                                              ? 'border-[#D48A8A]/40 bg-[#B56565]/15 text-[#9C4A4A] dark:text-[#D48A8A]'
                                              : 'border-[#7CA982]/35 bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                          }`}
                                        >
                                          {pedoman.isOverBudget
                                            ? `OVER +${formatIDR(pedoman.overByIdr)}`
                                            : `AMAN · Sisa ${formatIDR(pedoman.remainingIdr)}`}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                /* TAB 2: PEMBAYARAN (PAID / UNPAID) — FEE, GUARDRAIL 30% & SETTLEMENT */
                <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                  <table className="w-full min-w-[940px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        <th className="py-3 px-4 min-w-[170px]">Client &amp; Akun</th>
                        <th className="py-3 px-4 min-w-[230px]">
                          Brief &amp; Artist (Dalam/Luar)
                        </th>
                        <th className="py-3 px-4 min-w-[190px]">
                          Real $ &amp; Budget 30%
                        </th>
                        <th className="py-3 px-4 text-right min-w-[185px]">
                          Deal Fee (Rp)
                        </th>
                        <th className="py-3 px-4 text-right min-w-[140px]">
                          Status Pembayaran
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                      {displayedOutsourceEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-10 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                          >
                            {filteredOutsourceEntries.length === 0
                              ? 'Belum ada brief Lempar Kerjaan untuk akun ini.'
                              : 'Tidak ada brief yang cocok dengan filter pembayaran saat ini.'}
                          </td>
                        </tr>
                      ) : (
                        displayedOutsourceEntries.map((row) => {
                          const m = computeOutsourceBudgetMetrics(row, fxRate);
                          return (
                            <tr
                              key={row.id}
                              className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors align-top"
                            >
                              {/* Col 1: Client & Akun */}
                              <td className="py-3 px-4">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {row.clientName || 'Tanpa Nama'}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                  <span className="rounded-full bg-zinc-100 dark:bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                                    {cleanAccountName(row.accountName)} ·{' '}
                                    {normalizePlatformDisplay(row.platform)}
                                  </span>
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                      row.isDone
                                        ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                        : 'bg-zinc-200/70 dark:bg-white/[0.08] text-zinc-500 dark:text-zinc-300'
                                    }`}
                                  >
                                    {row.isDone ? 'Done ✓' : 'Aktif'}
                                  </span>
                                </div>
                              </td>

                              {/* Col 2: Brief & Artists (Dalam vs Luar) */}
                              <td className="py-3 px-4 space-y-1.5">
                                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                                  {row.product}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                                  {row.briefDate && (
                                    <span className="rounded bg-[#845E7D]/10 px-1.5 py-0.5 text-[#7E5A79] dark:text-[#DFC5DA] font-medium">
                                      Tgl Lempar: {row.briefDate}
                                    </span>
                                  )}
                                  {row.deadline && (
                                    <span className="rounded bg-zinc-100 dark:bg-white/[0.06] px-1.5 py-0.5 font-medium">
                                      DL: {row.deadline}
                                    </span>
                                  )}
                                </div>
                                <div className="space-y-1">
                                  {m.slots.map((slot, idx) => (
                                    <div
                                      key={slot.id}
                                      className="flex items-center justify-between gap-2 text-[11px]"
                                    >
                                      <span className="truncate text-zinc-700 dark:text-zinc-300 font-medium">
                                        {idx + 1}.{' '}
                                        {slot.freelancerName || 'Belum diisi'}
                                        {slot.roleTag ? ` (${slot.roleTag})` : ''}
                                      </span>
                                      <select
                                        disabled={isPeriodLockedForCurrentUser}
                                        value={
                                          slot.executorType ?? row.executorType
                                        }
                                        aria-label={`Executor Pembayaran Artist ${idx + 1}`}
                                        onChange={(e) => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            {
                                              executorType: e.target.value as
                                                | 'Freelance Dalam'
                                                | 'Freelance Luar',
                                            }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        className="shrink-0 rounded-full border border-zinc-200/70 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.06] px-2 py-0.5 text-[9.5px] font-semibold text-zinc-600 dark:text-zinc-300 focus:outline-none disabled:opacity-60"
                                      >
                                        <option value="Freelance Luar">
                                          Luar
                                        </option>
                                        <option value="Freelance Dalam">
                                          Dalam
                                        </option>
                                      </select>
                                    </div>
                                  ))}
                                </div>
                              </td>

                              {/* Col 3: Real $ & Guardrail 30% */}
                              <td className="py-3 px-4">
                                {(() => {
                                  const pedoman = computeOutsourceBudgetPedoman({
                                    realValueUsd: row.realValueUSD,
                                    slots: m.slots,
                                    fxRate,
                                  });
                                  return (
                                    <>
                                      <div className="flex items-center gap-1.5">
                                        <label className="inline-flex items-center rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-0.5 text-[11px]">
                                          <span className="text-zinc-400 mr-0.5">$</span>
                                          <BufferedNumberInput
                                            min={0}
                                            maxDecimals={2}
                                            formatThousands
                                            disabled={isPeriodLockedForCurrentUser}
                                            value={row.realValueUSD}
                                            onCommit={(nextUsd) =>
                                              handlePatchOutsource(row.id, {
                                                realValueUSD: nextUsd,
                                              })
                                            }
                                            onBlurAfterCommit={() =>
                                              void flushPendingSupabaseSync()
                                            }
                                            aria-label={`Real Value USD ${row.clientName}`}
                                            className="w-16 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60"
                                          />
                                        </label>
                                        <span
                                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                                            pedoman.isOverBudget
                                              ? 'bg-[#B56565]/15 text-[#9C4A4A] dark:text-[#D48A8A] border border-[#D48A8A]/35'
                                              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/30'
                                          }`}
                                          title={`Pedoman 30%: ${formatIDR(pedoman.maxBudgetIdr)} | Total Deal: ${formatIDR(pedoman.totalDealIdr)}`}
                                        >
                                          {pedoman.isOverBudget
                                            ? `Over (${pedoman.utilizationPct}%)`
                                            : `Aman (${pedoman.utilizationPct}%)`}
                                        </span>
                                      </div>
                                      <div className="text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-1">
                                        Pedoman 30%: {formatIDR(pedoman.maxBudgetIdr)}
                                      </div>
                                      <div
                                        className={`text-[10px] font-semibold tabular-nums mt-0.5 ${
                                          pedoman.isOverBudget
                                            ? 'text-[#9C4A4A] dark:text-[#D48A8A]'
                                            : 'text-[#4E7A56] dark:text-[#7CA982]'
                                        }`}
                                      >
                                        {pedoman.isOverBudget
                                          ? `Lebih ${formatIDR(pedoman.overByIdr)} dari batas 30%`
                                          : `Sisa ${formatIDR(pedoman.remainingIdr)} dari batas 30%`}
                                      </div>
                                    </>
                                  );
                                })()}
                              </td>

                              {/* Col 4: Editable Per-Artist Deal Fee (Rp) + Per-Artist Paid Toggle & Total */}
                              <td className="py-3 px-4 text-right space-y-1.5">
                                {m.slots.map((slot, idx) => {
                                  const slotPaid = resolveOutsourceSlotIsPaid(
                                    slot,
                                    row.isPaid
                                  );
                                  return (
                                    <div
                                      key={slot.id}
                                      className="flex items-center justify-end gap-1.5"
                                    >
                                      <span
                                        className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400 truncate max-w-[82px]"
                                        title={slot.freelancerName || `Artist #${idx + 1}`}
                                      >
                                        {slot.freelancerName?.trim() || `#${idx + 1}`}
                                      </span>
                                      <div className="inline-flex items-center rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-0.5">
                                        <span className="text-[10px] text-zinc-400 mr-1">
                                          Rp
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          disabled={isPeriodLockedForCurrentUser}
                                          value={formatIdrDigits(slot.dealFeeIDR)}
                                          onChange={(e) =>
                                            handlePatchOutsourceFreelancerSlot(
                                              row.id,
                                              slot.id,
                                              {
                                                dealFeeIDR: parseIdrDigits(
                                                  e.target.value
                                                ),
                                              }
                                            )
                                          }
                                          onBlur={() =>
                                            void flushPendingSupabaseSync()
                                          }
                                          aria-label={`Deal Fee IDR Artist ${idx + 1} ${row.clientName}`}
                                          className="w-24 bg-transparent text-right text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none disabled:opacity-60"
                                        />
                                      </div>
                                      <button
                                        type="button"
                                        disabled={isPeriodLockedForCurrentUser}
                                        onClick={() => {
                                          handlePatchOutsourceFreelancerSlot(
                                            row.id,
                                            slot.id,
                                            { isPaid: !slotPaid }
                                          );
                                          void flushPendingSupabaseSync();
                                        }}
                                        title={
                                          slotPaid
                                            ? 'Tandai artist belum ditransfer'
                                            : 'Tandai artist sudah ditransfer'
                                        }
                                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                                          slotPaid
                                            ? 'border-[#7CA982]/40 bg-[#5E9E7E]/20 text-[#4E7A56] dark:text-[#7CA982]'
                                            : 'border-[#D4B499]/50 bg-[#D4B499]/15 text-[#8A6544] dark:text-[#D4B499] hover:bg-[#D4B499]/25'
                                        }`}
                                      >
                                        {slotPaid ? '✓ Paid' : 'Transfer'}
                                      </button>
                                    </div>
                                  );
                                })}
                                <div className="text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                                  Total:{' '}
                                  <strong className="text-zinc-900 dark:text-white">
                                    {formatIDR(m.totalDealIDR)}
                                  </strong>{' '}
                                  ({formatUSD(m.totalDealUSD)})
                                </div>
                              </td>

                              {/* Col 5: Status Pembayaran Toggle (All Slots) + Delete */}
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                {(() => {
                                  const derivedPay = deriveOutsourceProjectFlags(
                                    m.slots,
                                    { isDone: row.isDone, isPaid: row.isPaid }
                                  );
                                  const isAllPaid = derivedPay.isPaid;
                                  const isPartialPaid =
                                    !isAllPaid && derivedPay.paidArtistCount > 0;
                                  return (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isPeriodLockedForCurrentUser}
                                        onClick={() => {
                                          handlePatchOutsource(row.id, {
                                            isPaid: !isAllPaid,
                                          });
                                          void flushPendingSupabaseSync();
                                        }}
                                        title={
                                          isAllPaid
                                            ? 'Tandai semua artist belum dibayar'
                                            : 'Tandai semua artist lunas (Paid)'
                                        }
                                        className={`rounded-full text-[10.5px] font-semibold px-3 py-1 transition-colors disabled:opacity-60 tabular-nums ${
                                          isAllPaid
                                            ? 'bg-[#5E9E7E]/20 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/40'
                                            : isPartialPaid
                                              ? 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#DFC5DA] border border-[#845E7D]/35 hover:bg-[#845E7D]/25'
                                              : 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] border border-[#D4B499]/35 hover:bg-[#D4B499]/30'
                                        }`}
                                      >
                                        {isAllPaid
                                          ? 'PAID ✓'
                                          : isPartialPaid
                                            ? `${derivedPay.paidArtistCount}/${m.slots.length} PAID`
                                            : 'UNPAID'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isPeriodLockedForCurrentUser}
                                        onClick={() => handleDeleteOutsource(row.id)}
                                        aria-label={`Hapus brief ${row.clientName}`}
                                        className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 text-sm transition-colors disabled:opacity-30 disabled:pointer-events-none"
                                      >
                                        &times;
                                      </button>
                                    </div>
                                  );
                                })()}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
                </section>
              );
            })()}
          </div>
        )}

        {/* =====================================================================
            SUB-TAB 03: DATABASE FREELANCE (STRICTLY PER STUDIO + ACCOUNT)
        ===================================================================== */}
        {activeTab === 'freelance' && (
          <div className="space-y-5">
            {/* Top Controls: Studio Scope + Add Freelancer (Operational directory — independent of month lock) */}
            <div className="glass-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Database Freelancer
                  </h2>
                  <span className="glass-pill text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                    {isTier4Admin
                      ? `${visibleFreelanceAccountTables.length} Akun Anda`
                      : `${studioId} · ${visibleFreelanceAccountTables.length} Akun`}
                  </span>
                  <span className="rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                    {scopedLiveFreelancers.length} Freelancer
                  </span>
                </div>

                <button
                  type="button"
                  disabled={visibleAccounts.length === 0}
                  onClick={() => openAddFreelancerModal()}
                  className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-40 disabled:pointer-events-none"
                >
                  + Tambah Freelancer
                </button>
              </div>

              {/* Compact Kelola Focus Tags Bar (Per-Studio Dynamic Niche Palette) */}
              <div className="border-t border-zinc-200/60 dark:border-white/[0.06] pt-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                    Kelola Tag Fokus ({studioId})
                  </span>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAddTagToStudioPalette(newPaletteTagInput, false);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={newPaletteTagInput}
                      onChange={(e) => setNewPaletteTagInput(e.target.value)}
                      placeholder="Tambah tag baru..."
                      className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1 text-[11px] w-44 focus:border-[#845E7D] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingPaletteTags || !newPaletteTagInput.trim()}
                      className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
                    >
                      +
                    </button>
                  </form>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {studioFocusTagPalette.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.05] pl-2.5 pr-1.5 py-0.5 text-[10.5px] font-medium text-zinc-700 dark:text-zinc-200"
                    >
                      <span>{tag}</span>
                      <button
                        type="button"
                        disabled={savingPaletteTags}
                        onClick={() => void handleRemoveTagFromStudioPalette(tag)}
                        aria-label={`Hapus tag ${tag}`}
                        title={`Hapus tag "${tag}" dari palet studio`}
                        className="rounded-full px-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-500 transition-colors"
                      >
                        &times;
                      </button>
                    </span>
                  ))}
                  {studioFocusTagPalette.length === 0 && (
                    <span className="text-[11px] text-zinc-400">
                      Belum ada tag. Tambahkan tag custom di sebelah kanan.
                    </span>
                  )}
                </div>
              </div>
            </div>

            {freelancerToast && (
              <div className="glass-card border-[#7CA982]/35 px-4 py-2.5 flex items-center justify-between text-xs font-medium text-[#4E7A56] dark:text-[#7CA982]">
                <span>{freelancerToast}</span>
                <button
                  type="button"
                  onClick={() => setFreelancerToast(null)}
                  className="px-1 opacity-70 hover:opacity-100"
                >
                  &times;
                </button>
              </div>
            )}

            {freelancerError && (
              <div className="glass-card border-rose-500/35 px-4 py-2.5 flex items-center justify-between text-xs text-rose-700 dark:text-rose-300">
                <span>{freelancerError}</span>
                <button
                  type="button"
                  onClick={() => setFreelancerError(null)}
                  className="px-1 opacity-70 hover:opacity-100"
                >
                  &times;
                </button>
              </div>
            )}

            {/* Strictly Per-(studio_id, account_id) Freelancer Tables */}
            {loadingFreelancers ? (
              <div className="glass-card p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                Memuat Database Freelancer ({studioId})...
              </div>
            ) : visibleFreelanceAccountTables.length === 0 ? (
              <div className="glass-card p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                Belum ada tabel freelancer untuk akun yang ditugaskan kepada Anda.
              </div>
            ) : (
              visibleFreelanceAccountTables.map(({ account, freelancers: members }) => (
                <section
                  key={account.id}
                  className="glass-card overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-3.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        FREELANCE {cleanAccountName(account.name).toUpperCase()}
                      </span>
                      <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                        {normalizePlatformDisplay(account.platform)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300 tabular-nums">
                        {members.length} Freelancer
                      </span>
                      <button
                        type="button"
                        onClick={() => openAddFreelancerModal(account.id)}
                        className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D] hover:text-white px-2.5 py-1 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] transition-colors"
                      >
                        + Tambah
                      </button>
                    </div>
                  </div>

                  <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                    <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          <th className="py-2.5 px-4">Nama Freelancer</th>
                          <th className="py-2.5 px-3">Kategori</th>
                          <th className="py-2.5 px-3">WhatsApp</th>
                          <th className="py-2.5 px-3">Spesialisasi</th>
                          <th className="py-2.5 px-3">Focus Tags</th>
                          <th className="py-2.5 px-3 text-center">Rating</th>
                          <th className="py-2.5 px-3 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                        {members.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="py-6 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                            >
                              Belum ada data freelancer untuk akun ini. Klik &lsquo;+ Tambah Freelancer&rsquo;.
                            </td>
                          </tr>
                        ) : (
                          members.map((fl) => (
                            <tr
                              key={fl.id}
                              className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                            >
                              <td className="py-3 px-4 font-semibold text-zinc-900 dark:text-zinc-100">
                                {fl.name}
                              </td>
                              <td className="py-3 px-3">
                                <span
                                  className={`inline-block rounded-full text-[10px] font-semibold px-2.5 py-0.5 ${
                                    fl.category === 'Dalam (Studio)'
                                      ? 'bg-[#845E7D] text-white dark:bg-[#845E7D] dark:text-zinc-100'
                                      : 'bg-zinc-900/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-300'
                                  }`}
                                >
                                  {fl.category}
                                </span>
                              </td>
                              <td className="py-3 px-3 text-xs">
                                {fl.whatsapp_url ? (
                                  <a
                                    href={fl.whatsapp_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-medium text-zinc-700 dark:text-zinc-300 underline hover:text-zinc-900 dark:hover:text-white"
                                  >
                                    {fl.whatsapp_url.replace(/^https?:\/\//, '')} &nearr;
                                  </a>
                                ) : (
                                  <span className="text-zinc-400">-</span>
                                )}
                              </td>
                              <td className="py-3 px-3 text-zinc-600 dark:text-zinc-300">
                                {fl.products.length > 0 ? fl.products.join(' · ') : '-'}
                              </td>
                              <td className="py-3 px-3">
                                {fl.focus_tags.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {fl.focus_tags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded-full bg-[#845E7D]/15 border border-[#845E7D]/25 px-2.5 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]"
                                      >
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-zinc-400">-</span>
                                )}
                              </td>
                              <td className="py-3 px-3 text-center">
                                <div className="inline-flex items-center gap-0.5">
                                  {([1, 2, 3, 4, 5] as const).map((star) => (
                                    <button
                                      key={star}
                                      type="button"
                                      onClick={() =>
                                        void handleSetFreelancerRating(fl.id, star)
                                      }
                                      className={`text-sm leading-none transition-transform hover:scale-110 ${
                                        star <= fl.rating
                                          ? 'text-[#D4B499]'
                                          : 'text-zinc-300 dark:text-zinc-700'
                                      }`}
                                    >
                                      ★
                                    </button>
                                  ))}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditFreelancerModal(fl)}
                                    className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.06] hover:border-[#845E7D]/50 hover:text-[#845E7D] dark:hover:text-[#C8A2C0] px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteFreelancer(fl)}
                                    aria-label={`Hapus ${fl.name}`}
                                    className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 text-sm transition-colors"
                                  >
                                    &times;
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))
            )}

            {/* Unified Tambah / Edit Freelancer Modal (Scoped Accounts + Dynamic Focus Tags) */}
            {freelancerModalOpen && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
                onClick={() => setFreelancerModalOpen(false)}
              >
                <form
                  onSubmit={(e) => void handleSaveFreelancerModal(e)}
                  onClick={(e) => e.stopPropagation()}
                  className="sw-modal-surface w-full max-w-lg rounded-2xl border p-5 space-y-4 max-h-[90vh] overflow-y-auto"
                >
                  <div className="flex items-center justify-between border-b border-zinc-200/70 dark:border-white/10 pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                        {editingFreelancerId ? 'Edit Freelancer' : 'Tambah Freelancer Baru'}
                      </h3>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Tersimpan langsung ke database studio {studioId} (terisolasi per akun)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFreelancerModalOpen(false)}
                      className="rounded-full px-2 py-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-white text-base"
                    >
                      &times;
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Nama Freelancer *
                      </label>
                      <input
                        type="text"
                        required
                        value={flName}
                        onChange={(e) => setFlName(e.target.value)}
                        placeholder="Nama freelancer..."
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Akun Market ({studioId}) *
                      </label>
                      <select
                        value={
                          visibleAccounts.some((a) => a.id === flAccountId)
                            ? flAccountId
                            : (visibleAccounts[0]?.id ?? '')
                        }
                        disabled={isTier4Admin && visibleAccounts.length <= 1}
                        onChange={(e) => setFlAccountId(e.target.value)}
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2.5 py-1.5 text-xs focus:outline-none disabled:opacity-65"
                      >
                        {visibleAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {cleanAccountName(acc.name)} ({normalizePlatformDisplay(acc.platform)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Kategori
                      </label>
                      <select
                        value={flCat}
                        onChange={(e) =>
                          setFlCat(e.target.value as FreelanceCategory)
                        }
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2.5 py-1.5 text-xs focus:outline-none"
                      >
                        <option value="Luar (Personal)">Luar (Personal)</option>
                        <option value="Dalam (Studio)">Dalam (Studio)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Rating
                      </label>
                      <div className="flex items-center gap-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1">
                        {([1, 2, 3, 4, 5] as const).map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setFlRating(star)}
                            className={`text-base leading-none transition-transform hover:scale-110 ${
                              star <= flRating
                                ? 'text-[#D4B499]'
                                : 'text-zinc-300 dark:text-zinc-700'
                            }`}
                          >
                            ★
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Link WhatsApp (URL)
                      </label>
                      <input
                        type="text"
                        value={flWa}
                        onChange={(e) => setFlWa(e.target.value)}
                        placeholder="0896xxxx atau https://wa.me/62896xxxx"
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Products / Spesialisasi (pisahkan dengan koma)
                      </label>
                      <input
                        type="text"
                        value={flProducts}
                        onChange={(e) => setFlProducts(e.target.value)}
                        placeholder="Contoh: Mixing, Mastering, Acoustic Guitar / Character Sheet..."
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2 space-y-2">
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Focus Tags (klik untuk aktif/nonaktif, atau tambah tag custom)
                      </label>

                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(
                          new Set([...studioFocusTagPalette, ...flFocus])
                        ).map((tag) => {
                          const has = flFocus.some(
                            (t) => t.toLowerCase() === tag.toLowerCase()
                          );
                          return (
                            <span
                              key={tag}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                has
                                  ? 'bg-[#845E7D] text-white font-semibold'
                                  : 'bg-zinc-100 dark:bg-white/10 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setFlFocus((prev) =>
                                    prev.some(
                                      (t) => t.toLowerCase() === tag.toLowerCase()
                                    )
                                      ? removeFocusTagFromPalette(prev, tag)
                                      : [...prev, tag]
                                  )
                                }
                              >
                                {tag}
                              </button>
                              {has && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFlFocus((prev) =>
                                      removeFocusTagFromPalette(prev, tag)
                                    )
                                  }
                                  aria-label={`Lepas tag ${tag}`}
                                  className="ml-0.5 rounded-full px-0.5 text-white/80 hover:text-white"
                                >
                                  &times;
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        <input
                          type="text"
                          value={flModalNewTag}
                          onChange={(e) => setFlModalNewTag(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddTagToStudioPalette(flModalNewTag, true);
                            }
                          }}
                          placeholder="Tambah tag baru..."
                          className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs focus:border-[#845E7D] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!flModalNewTag.trim() || savingPaletteTags}
                          onClick={() =>
                            void handleAddTagToStudioPalette(flModalNewTag, true)
                          }
                          className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  {freelancerError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                    >
                      {freelancerError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                    <button
                      type="button"
                      disabled={savingFreelancer || isSavingFreelancerLocked}
                      onClick={() => setFreelancerModalOpen(false)}
                      className="rounded-full border border-zinc-200/80 dark:border-white/10 px-4 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5 disabled:opacity-50"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={savingFreelancer || isSavingFreelancerLocked}
                      className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {savingFreelancer || isSavingFreelancerLocked
                        ? 'Menyimpan...'
                        : editingFreelancerId
                          ? 'Simpan Perubahan'
                          : 'Simpan Freelancer'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            SUB-TAB 04: PERFORMA, BONUS & LEMBUR (EXACT SHEET FORMULAS)
        ===================================================================== */}
        {activeTab === 'performance' && (
          <div className="space-y-6">
            {isPerformanceReadOnly && (
              <div className="glass-card flex items-center justify-between px-5 py-3 border border-[#D4B499]/35 bg-[#D4B499]/12 text-xs font-medium text-[#967052] dark:text-[#D4B499]">
                <span>
                  {viewerTier > 3
                    ? 'Mode View Only (Tier 4 Admin) — Target, Bonus & Performance Record hanya dapat diubah oleh Second Line ke atas.'
                    : 'Periode Terkunci (Read-Only) — Performance Record tidak dapat diubah.'}
                </span>
                <span className="rounded-full bg-[#D4B499]/18 px-2.5 py-0.5 font-sans tracking-tight text-[10px] font-semibold uppercase">
                  Read-Only
                </span>
              </div>
            )}

            {extrasError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/12 px-5 py-3 text-xs text-rose-700 dark:text-rose-300"
              >
                <span className="font-medium">{extrasError}</span>
                <button
                  type="button"
                  onClick={handleRetryDailyExtras}
                  className="rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-[11px] font-semibold hover:bg-rose-500/25"
                >
                  Coba Lagi
                </button>
              </div>
            )}

            {/* Transparent Formula & Editable Rate / Kurs Strip */}
            <section className="glass-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1 text-[11px] text-zinc-600 dark:text-zinc-300">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-[10px] font-semibold text-[#845E7D] dark:text-[#C8A2C0]">
                    BONUS
                  </span>
                  <code className="text-[11px] text-zinc-700 dark:text-zinc-200">
                    IF(Pendapatan &lt; Target, &quot;SEMANGAT&quot;, BonusPool &times; Persentase%)
                  </code>
                  {extrasSaveState === 'saving' && (
                    <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-[10px] font-semibold text-[#845E7D] dark:text-[#DFC5DA]">
                      Menyimpan...
                    </span>
                  )}
                  {extrasSaveState === 'saved' && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Tersimpan
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#5E9E7E]/15 px-2 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                    KOMISI
                  </span>
                  <code className="text-[11px] text-zinc-700 dark:text-zinc-200">
                    IF((Pendapatan - Target) &times; {commissionRatePct}% &times; Kurs &le; 0, &quot;KEJAR BONUS DULU YA!&quot;, (Pendapatan - Target) &times; {commissionRatePct}% &times; Kurs)
                  </code>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0 text-xs">
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5">
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Target Studio
                  </span>
                  <span className="text-[11px] text-zinc-400">$</span>
                  <input
                    type="number"
                    min={0}
                    step="100"
                    disabled={!canEditTargets}
                    value={studioTargetUsd > 0 ? studioTargetUsd : ''}
                    placeholder={String(adminShareCalc.sumAdminTargetsUsd || 0)}
                    onChange={(e) => {
                      if (!canEditTargets) return;
                      const raw = e.target.value.trim();
                      const nextVal = raw === '' ? 0 : Math.max(0, safeUSD(raw));
                      setStudioTargetUsd(nextVal);
                      updateStudioTargetUsd(studioId, nextVal);
                      const recomputed = computeAdminSharePercentages(
                        allGroupedAdminTargets,
                        nextVal
                      );
                      updateStudioAdminPerformance(studioId, () => recomputed.rows);
                      const effectiveMonthly =
                        nextVal > 0 ? nextVal : recomputed.sumAdminTargetsUsd;
                      if (effectiveMonthly > 0) {
                        setTargetEarnUSD(effectiveMonthly);
                        updateStudioMonthlyTarget(studioId, effectiveMonthly);
                      }
                      scheduleDailyExtrasSave(
                        {
                          adminPerformance: recomputed.rows,
                          dailyParams: {
                            studioTargetUsd: nextVal,
                            ...(effectiveMonthly > 0
                              ? { monthlyTargetUsd: effectiveMonthly }
                              : {}),
                          },
                        },
                        false
                      );
                    }}
                    onBlur={() => {
                      if (!canEditTargets) return;
                      const recomputed = computeAdminSharePercentages(
                        allGroupedAdminTargets,
                        studioTargetUsd
                      );
                      const effectiveMonthly =
                        studioTargetUsd > 0
                          ? studioTargetUsd
                          : recomputed.sumAdminTargetsUsd;
                      scheduleDailyExtrasSave(
                        {
                          adminPerformance: recomputed.rows,
                          dailyParams: {
                            studioTargetUsd,
                            ...(effectiveMonthly > 0
                              ? { monthlyTargetUsd: effectiveMonthly }
                              : {}),
                          },
                        },
                        true
                      );
                    }}
                    aria-label="Target Studio USD"
                    className="w-20 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </label>

                <label className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5">
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Komisi
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    disabled={isPerformanceReadOnly}
                    value={commissionRatePct}
                    onChange={(e) => {
                      if (isPerformanceReadOnly) return;
                      const nextPct = Math.max(
                        0,
                        Math.min(100, safeUSD(e.target.value))
                      );
                      setCommissionRatePct(nextPct);
                      scheduleDailyExtrasSave(
                        { dailyParams: { commissionRatePct: nextPct } },
                        false
                      );
                    }}
                    onBlur={() => {
                      if (isPerformanceReadOnly) return;
                      scheduleDailyExtrasSave(
                        { dailyParams: { commissionRatePct } },
                        true
                      );
                    }}
                    className="w-12 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60"
                  />
                  <span className="text-[11px] text-zinc-400">%</span>
                </label>

                <label className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5">
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Kurs Rp
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    disabled={isPerformanceReadOnly}
                    value={formatIdrDigits(effectivePerfKurs)}
                    onChange={(e) => {
                      if (isPerformanceReadOnly) return;
                      const nextKurs = parseIdrDigits(e.target.value);
                      const resolvedVal = nextKurs > 0 ? nextKurs : null;
                      setPerfKursOverride(resolvedVal);
                      scheduleDailyExtrasSave(
                        { dailyParams: { perfKursOverride: resolvedVal } },
                        false
                      );
                    }}
                    onBlur={() => {
                      if (isPerformanceReadOnly) return;
                      scheduleDailyExtrasSave(
                        { dailyParams: { perfKursOverride } },
                        true
                      );
                    }}
                    className="w-20 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60"
                  />
                </label>
              </div>
            </section>

            {/* Table 1: ADMIN PERFORMANCE */}
            <section className="glass-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Performa Admin Marketing
                  </h2>
                  {!isTier4Admin && (() => {
                    const totalSharePct = adminShareCalc.totalSharePct;
                    const needsAdjust =
                      perfSummary.adminRows.length > 0 &&
                      Math.abs(totalSharePct - 100) > 0.1;
                    return (
                      <>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium tabular-nums ${
                            needsAdjust
                              ? 'bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300'
                              : 'bg-zinc-100 dark:bg-white/[0.08] text-zinc-600 dark:text-zinc-300'
                          }`}
                        >
                          Total Share: {totalSharePct}%
                        </span>
                        {adminShareCalc.status === 'under' && (
                          <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                            Kurang {formatUSD(Math.abs(adminShareCalc.deltaUsd))} dari Target Studio
                          </span>
                        )}
                        {adminShareCalc.status === 'over' && (
                          <span className="rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                            Melebihi Target Studio +{formatUSD(adminShareCalc.deltaUsd)}
                          </span>
                        )}
                        {adminShareCalc.status === 'matched' && (
                          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                            Sesuai Target Studio
                          </span>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isPerformanceReadOnly && canManageStudioAdmins && (
                    <button
                      type="button"
                      onClick={() => setShowAdminDrawer(true)}
                      className="glass-pill text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
                    >
                      + Admin Studio ({assignedStudioAdminsList.length})
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/35 bg-[#845E7D]/[0.08] dark:bg-[#845E7D]/[0.14] px-3 py-1 text-xs">
                    <span className="text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                      Bonus Pool (G$8): Rp
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      disabled={isPerformanceReadOnly}
                      value={formatIdrDigits(
                        perfSummary.adminRows[0]?.bonusPoolIDR ?? 1650000
                      )}
                      onChange={(e) => {
                        if (isPerformanceReadOnly) return;
                        const val = parseIdrDigits(e.target.value);
                        const nextList = allGroupedAdminTargetsWithAutoShare.map(
                          (it) => ({
                            ...it,
                            bonusPoolIDR: val,
                          })
                        );
                        updateStudioAdminPerformance(studioId, () => nextList);
                        scheduleDailyExtrasSave(
                          { adminPerformance: nextList },
                          false
                        );
                      }}
                      onBlur={() => {
                        if (isPerformanceReadOnly) return;
                        scheduleDailyExtrasSave(
                          { adminPerformance: allGroupedAdminTargetsWithAutoShare },
                          true
                        );
                      }}
                      aria-label="Bonus Pool Admin IDR"
                      className="w-24 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60"
                    />
                  </label>
                </div>
              </div>

              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[920px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-4">Nama Admin</th>
                      <th className="py-3 px-3">Akun</th>
                      <th className="py-3 px-3 text-right">Pendapatan ($)</th>
                      <th className="py-3 px-3 text-right">Target ($)</th>
                      <th className="py-3 px-3 text-right">Persentase (%)</th>
                      <th className="py-3 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                        BONUS
                      </th>
                      <th className="py-3 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                        KOMISI ({commissionRatePct}%)
                      </th>
                      <th className="py-3 px-3">Catatan &amp; Rating</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {perfSummary.adminRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                        >
                          Belum ada data Admin Marketing untuk akun Anda pada studio ini.
                        </td>
                      </tr>
                    ) : (
                    perfSummary.adminRows.map((row) => {
                      const metaTarget = allGroupedAdminTargetsWithAutoShare.find(
                        (a) =>
                          a.id === row.id ||
                          (row.personKey && a.personKey === row.personKey) ||
                          a.accountId === row.accountId
                      );
                      const rowAccountPills =
                        Array.isArray(row.accountNames) &&
                        row.accountNames.length > 0
                          ? row.accountNames
                          : [cleanAccountName(row.accountName)];
                      const patchAdminRow = (
                        patch: Partial<AdminPerformanceTarget>,
                        immediate = false
                      ) => {
                        if (isPerformanceReadOnly) return;
                        const patchedList = allGroupedAdminTargetsWithAutoShare.map(
                          (it) =>
                            it.id === row.id ||
                            (row.personKey && it.personKey === row.personKey)
                              ? { ...it, ...patch }
                              : it
                        );
                        const recomputed = computeAdminSharePercentages(
                          patchedList,
                          studioTargetUsd
                        );
                        updateStudioAdminPerformance(studioId, () => recomputed.rows);
                        const effectiveMonthly =
                          studioTargetUsd > 0
                            ? studioTargetUsd
                            : recomputed.sumAdminTargetsUsd;
                        const targetChanged = patch.targetUSD !== undefined;
                        if (targetChanged && effectiveMonthly > 0) {
                          setTargetEarnUSD(effectiveMonthly);
                          updateStudioMonthlyTarget(studioId, effectiveMonthly);
                        }
                        scheduleDailyExtrasSave(
                          {
                            adminPerformance: recomputed.rows,
                            ...(targetChanged && effectiveMonthly > 0
                              ? {
                                  dailyParams: {
                                    ...(studioTargetUsd > 0
                                      ? { studioTargetUsd }
                                      : {}),
                                    monthlyTargetUsd: effectiveMonthly,
                                  },
                                }
                              : {}),
                          },
                          immediate
                        );
                      };
                      return (
                      <tr
                        key={row.personKey || row.id}
                        className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-zinc-900 dark:text-zinc-100">
                          {row.adminName}
                        </td>
                        <td className="py-3 px-3 text-zinc-600 dark:text-zinc-300">
                          <div className="flex flex-wrap items-center gap-1">
                            {rowAccountPills.map((accLabel) => (
                              <span
                                key={`${row.id}-${accLabel}`}
                                className="inline-flex items-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-zinc-700 dark:text-zinc-200 whitespace-nowrap"
                              >
                                {accLabel}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {formatUSD(row.revenueUSD)}
                          <div className="text-[10.5px] font-normal text-zinc-500 dark:text-zinc-400">
                            {formatIDR(row.revenueIDR)}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <div className="inline-flex items-center justify-end rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1">
                            <span className="text-zinc-400 mr-1">$</span>
                            <input
                              type="number"
                              step="50"
                              min={0}
                              disabled={isPerformanceReadOnly}
                              value={row.targetUSD}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchAdminRow(
                                  { targetUSD: safeUSD(e.target.value) },
                                  false
                                );
                              }}
                              onBlur={() => {
                                if (isPerformanceReadOnly) return;
                                const effectiveMonthly =
                                  studioTargetUsd > 0
                                    ? studioTargetUsd
                                    : adminShareCalc.sumAdminTargetsUsd;
                                scheduleDailyExtrasSave(
                                  {
                                    adminPerformance: allGroupedAdminTargetsWithAutoShare,
                                    dailyParams: {
                                      ...(studioTargetUsd > 0
                                        ? { studioTargetUsd }
                                        : {}),
                                      ...(effectiveMonthly > 0
                                        ? { monthlyTargetUsd: effectiveMonthly }
                                        : {}),
                                    },
                                  },
                                  true
                                );
                              }}
                              aria-label={`Target USD ${row.adminName}`}
                              className="w-16 bg-transparent text-right font-semibold focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <span
                            title="Dihitung otomatis dari Target Admin ÷ Target Studio"
                            aria-label={`Persentase Bonus ${row.adminName}`}
                            className="inline-flex items-center justify-end rounded-lg border border-zinc-200/70 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] px-2.5 py-1 font-semibold text-zinc-700 dark:text-zinc-200"
                          >
                            {row.sharePct}%
                          </span>
                        </td>
                        {/* Kolom BONUS */}
                        <td className="py-3 px-4 text-right">
                          {row.bonusQualified ? (
                            <div>
                              <span className="font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                                {formatIDR(row.bonusIDR)}
                              </span>
                              <div className="text-[10px] text-zinc-400 tabular-nums">
                                {row.sharePct}% &times; {formatIDR(row.bonusPoolIDR)}
                              </div>
                            </div>
                          ) : (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span className="inline-block rounded-full bg-[#D4B499]/20 border border-[#D4B499]/35 px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide text-[#967052] dark:text-[#D4B499]">
                                SEMANGAT
                              </span>
                              <span className="text-[10px] text-zinc-400 tabular-nums">
                                Rp 0
                              </span>
                            </div>
                          )}
                        </td>
                        {/* Kolom KOMISI */}
                        <td className="py-3 px-4 text-right">
                          {row.komisiQualified ? (
                            <div>
                              <span className="font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                                {formatIDR(row.komisiIDR)}
                              </span>
                              <div className="text-[10px] text-zinc-400 tabular-nums">
                                +{formatUSD(row.revenueUSD - row.targetUSD)} &times;{' '}
                                {commissionRatePct}%
                              </div>
                            </div>
                          ) : (
                            <span className="inline-block rounded-full bg-zinc-100 dark:bg-white/[0.07] border border-zinc-200/80 dark:border-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                              KEJAR BONUS DULU YA!
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 min-w-[160px]">
                            <select
                              disabled={isPerformanceReadOnly}
                              aria-label={`Rating ${row.adminName}`}
                              value={metaTarget?.rating ?? 5}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchAdminRow(
                                  { rating: Number(e.target.value) || 5 },
                                  true
                                );
                              }}
                              className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-1.5 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-300 focus:outline-none disabled:opacity-60"
                            >
                              {[5, 4, 3, 2, 1].map((n) => (
                                <option key={n} value={n}>
                                  {n}★
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              disabled={isPerformanceReadOnly}
                              value={metaTarget?.notes ?? ''}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchAdminRow({ notes: e.target.value }, false);
                              }}
                              onBlur={() => {
                                if (isPerformanceReadOnly) return;
                                scheduleDailyExtrasSave(
                                  {
                                    adminPerformance: allGroupedAdminTargets,
                                    dailyParams: {
                                      monthlyTargetUsd: sumUniqueAdminTargets(
                                        allGroupedAdminTargets
                                      ),
                                    },
                                  },
                                  true
                                );
                              }}
                              placeholder="Catatan evaluasi..."
                              aria-label={`Catatan ${row.adminName}`}
                              className="w-full min-w-[100px] rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2 py-1 text-[11px] focus:outline-none disabled:opacity-60"
                            />
                          </div>
                        </td>
                      </tr>
                    );
                    })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Table 2: ARTIST PERFORMANCE (Hidden strictly from Tier 4 Admin) */}
            {!isTier4Admin && (
            <section className="glass-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Performa Artist Produksi
                  </h2>
                  <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2.5 py-0.5 text-[10.5px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                    Total Share:{' '}
                    {Math.round(
                      perfSummary.artistRows.reduce((s, r) => s + r.sharePct, 0) *
                        10
                    ) / 10}
                    %
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isPerformanceReadOnly && (
                    <button
                      type="button"
                      onClick={() => setShowAddArtistPerf((p) => !p)}
                      className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3 py-1 text-xs font-semibold transition-colors"
                    >
                      + Tambah Artist
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/35 bg-[#845E7D]/[0.08] dark:bg-[#845E7D]/[0.14] px-3 py-1 text-xs">
                    <span className="text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                      Bonus Pool (G$8): Rp
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      disabled={isPerformanceReadOnly}
                      value={formatIdrDigits(
                        perfSummary.artistRows[0]?.bonusPoolIDR ?? 1000000
                      )}
                      onChange={(e) => {
                        if (isPerformanceReadOnly) return;
                        const val = parseIdrDigits(e.target.value);
                        const saved = store.artistPerformance[studioId] ?? [];
                        const base = saved.length > 0 ? saved : artistTargets;
                        const nextList = base.map((it) => ({
                          ...it,
                          bonusPoolIDR: val,
                        }));
                        updateStudioArtistPerformance(studioId, () => nextList);
                        scheduleDailyExtrasSave(
                          { artistPerformance: nextList },
                          false
                        );
                      }}
                      onBlur={() => {
                        const saved = store.artistPerformance[studioId] ?? [];
                        scheduleDailyExtrasSave(
                          {
                            artistPerformance:
                              saved.length > 0 ? saved : artistTargets,
                          },
                          true
                        );
                      }}
                      aria-label="Bonus Pool Artist IDR"
                      className="w-24 bg-transparent text-right font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-60"
                    />
                  </label>
                </div>
              </div>

              {!isPerformanceReadOnly && showAddArtistPerf && (
                <form
                  onSubmit={handleAddArtistPerfRow}
                  className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Nama Artist
                    </label>
                    <input
                      type="text"
                      required
                      list="santer-talent-list"
                      placeholder="Pilih atau ketik nama talent..."
                      value={newArtistPerfName}
                      onChange={(e) => setNewArtistPerfName(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Role
                    </label>
                    <input
                      type="text"
                      value={newArtistPerfRole}
                      onChange={(e) => setNewArtistPerfRole(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Target ($)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="50"
                      value={newArtistPerfTargetUsd}
                      onChange={(e) => setNewArtistPerfTargetUsd(safeUSD(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Share %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={newArtistPerfSharePct}
                      onChange={(e) => setNewArtistPerfSharePct(safeUSD(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 py-1.5 text-xs text-right tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-1.5">
                    <button
                      type="submit"
                      className="flex-1 rounded-full bg-[#845E7D] text-white py-1.5 px-3 text-xs font-semibold"
                    >
                      Tambah
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddArtistPerf(false)}
                      className="rounded-full bg-zinc-200/70 dark:bg-zinc-700/70 px-2.5 py-1.5 text-xs"
                    >
                      &times;
                    </button>
                  </div>
                </form>
              )}

              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[960px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] whitespace-nowrap bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-4">Nama Artist</th>
                      <th className="py-3 px-3">Role</th>
                      <th className="py-3 px-3 text-center">Assigned</th>
                      <th className="py-3 px-3 text-right">Pendapatan ($)</th>
                      <th className="py-3 px-3 text-right">Target ($)</th>
                      <th className="py-3 px-3 text-right">Persentase (%)</th>
                      <th className="py-3 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                        BONUS
                      </th>
                      <th className="py-3 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                        KOMISI ({commissionRatePct}%)
                      </th>
                      <th className="py-3 px-3">Catatan &amp; Rating</th>
                      {!isPerformanceReadOnly && (
                        <th className="py-3 px-2 text-center w-10"></th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {perfSummary.artistRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isPerformanceReadOnly ? 9 : 10}
                          className="py-8 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                        >
                          Belum ada data Artist Produksi untuk studio {studioId}. Klik &ldquo;+ Tambah Artist&rdquo; untuk menambahkan talent.
                        </td>
                      </tr>
                    ) : (
                    perfSummary.artistRows.map((row) => {
                      const metaTarget = artistTargets.find((a) => a.id === row.id);
                      const patchArtistRow = (
                        patch: Partial<ArtistPerformanceTarget>,
                        immediate = false
                      ) => {
                        const saved = store.artistPerformance[studioId] ?? [];
                        const base = saved.length > 0 ? saved : artistTargets;
                        const nextList = base.map((it) =>
                          it.id === row.id ? { ...it, ...patch } : it
                        );
                        updateStudioArtistPerformance(studioId, () => nextList);
                        scheduleDailyExtrasSave(
                          { artistPerformance: nextList },
                          immediate
                        );
                      };
                      return (
                      <tr
                        key={row.id}
                        className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-zinc-900 dark:text-zinc-100">
                          {row.artistName}
                        </td>
                        <td className="py-3 px-3 text-zinc-600 dark:text-zinc-300">
                          {row.role}
                        </td>
                        <td className="py-3 px-3 text-center font-medium tabular-nums">
                          {row.orderCount} Order
                        </td>
                        <td className="py-3 px-3 text-right font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {formatUSD(row.revenueUSD)}
                          <div className="text-[10.5px] font-normal text-zinc-500 dark:text-zinc-400">
                            {formatIDR(row.revenueIDR)}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <div className="inline-flex items-center justify-end rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1">
                            <span className="text-zinc-400 mr-1">$</span>
                            <input
                              type="number"
                              step="50"
                              min={0}
                              disabled={isPerformanceReadOnly}
                              value={row.targetUSD}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchArtistRow(
                                  { targetUSD: safeUSD(e.target.value) },
                                  false
                                );
                              }}
                              onBlur={() => {
                                const saved =
                                  store.artistPerformance[studioId] ?? [];
                                scheduleDailyExtrasSave(
                                  {
                                    artistPerformance:
                                      saved.length > 0 ? saved : artistTargets,
                                  },
                                  true
                                );
                              }}
                              aria-label={`Target USD ${row.artistName}`}
                              className="w-16 bg-transparent text-right font-semibold focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                            />
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <div className="inline-flex items-center justify-end rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1">
                            <input
                              type="number"
                              step="1"
                              min={0}
                              max={100}
                              disabled={isPerformanceReadOnly}
                              value={row.sharePct}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                const val = Math.max(
                                  0,
                                  Math.min(100, safeUSD(e.target.value))
                                );
                                patchArtistRow({ sharePct: val }, false);
                              }}
                              onBlur={() => {
                                const saved =
                                  store.artistPerformance[studioId] ?? [];
                                scheduleDailyExtrasSave(
                                  {
                                    artistPerformance:
                                      saved.length > 0 ? saved : artistTargets,
                                  },
                                  true
                                );
                              }}
                              aria-label={`Persentase Bonus ${row.artistName}`}
                              className="w-14 bg-transparent text-right font-semibold focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                            />
                            <span className="text-zinc-400 ml-0.5">%</span>
                          </div>
                        </td>
                        {/* Kolom BONUS */}
                        <td className="py-3 px-4 text-right">
                          {row.bonusQualified ? (
                            <div>
                              <span className="font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                                {formatIDR(row.bonusIDR)}
                              </span>
                              <div className="text-[10px] text-zinc-400 tabular-nums">
                                {row.sharePct}% &times; {formatIDR(row.bonusPoolIDR)}
                              </div>
                            </div>
                          ) : (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span className="inline-block rounded-full bg-[#D4B499]/20 border border-[#D4B499]/35 px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide text-[#967052] dark:text-[#D4B499]">
                                SEMANGAT
                              </span>
                              <span className="text-[10px] text-zinc-400 tabular-nums">
                                Rp 0
                              </span>
                            </div>
                          )}
                        </td>
                        {/* Kolom KOMISI */}
                        <td className="py-3 px-4 text-right">
                          {row.komisiQualified ? (
                            <div>
                              <span className="font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                                {formatIDR(row.komisiIDR)}
                              </span>
                              <div className="text-[10px] text-zinc-400 tabular-nums">
                                +{formatUSD(row.revenueUSD - row.targetUSD)} &times;{' '}
                                {commissionRatePct}%
                              </div>
                            </div>
                          ) : (
                            <span className="inline-block rounded-full bg-zinc-100 dark:bg-white/[0.07] border border-zinc-200/80 dark:border-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                              KEJAR BONUS DULU YA!
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 min-w-[160px]">
                            <select
                              disabled={isPerformanceReadOnly}
                              aria-label={`Rating ${row.artistName}`}
                              value={metaTarget?.rating ?? 5}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchArtistRow(
                                  { rating: Number(e.target.value) || 5 },
                                  true
                                );
                              }}
                              className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-1.5 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-300 focus:outline-none disabled:opacity-60"
                            >
                              {[5, 4, 3, 2, 1].map((n) => (
                                <option key={n} value={n}>
                                  {n}★
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              disabled={isPerformanceReadOnly}
                              value={metaTarget?.notes ?? ''}
                              onChange={(e) => {
                                if (isPerformanceReadOnly) return;
                                patchArtistRow({ notes: e.target.value }, false);
                              }}
                              onBlur={() => {
                                const saved =
                                  store.artistPerformance[studioId] ?? [];
                                scheduleDailyExtrasSave(
                                  {
                                    artistPerformance:
                                      saved.length > 0 ? saved : artistTargets,
                                  },
                                  true
                                );
                              }}
                              placeholder="Catatan evaluasi..."
                              aria-label={`Catatan ${row.artistName}`}
                              className="w-full min-w-[100px] rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2 py-1 text-[11px] focus:outline-none disabled:opacity-60"
                            />
                          </div>
                        </td>
                        {!isPerformanceReadOnly && (
                          <td className="py-3 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveArtistPerfRow(row.id)}
                              aria-label={`Hapus ${row.artistName}`}
                              className="text-zinc-400 hover:text-rose-500 text-sm"
                            >
                              &times;
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                    })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            )}

            {/* Table 3: LEMBUR (OVERTIME TRACKER) */}
            <section className="glass-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Catatan Lembur ({studioId})
                </h2>

                {!isPerformanceReadOnly && (
                  <button
                    type="button"
                    onClick={() => setShowAddOvertime((p) => !p)}
                    className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    + Tambah Lembur
                  </button>
                )}
              </div>

              {!isPerformanceReadOnly && showAddOvertime && (
                <form
                  onSubmit={handleAddOvertime}
                  className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Nama Member
                    </label>
                    <input
                      type="text"
                      required
                      list="santer-talent-list"
                      placeholder="Pilih member..."
                      value={newOtMember}
                      onChange={(e) => setNewOtMember(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Role
                    </label>
                    <select
                      value={newOtRole}
                      onChange={(e) =>
                        setNewOtRole(
                          e.target.value as 'Admin' | 'Artist' | 'Koordinator'
                        )
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs"
                    >
                      <option value="Artist">Artist</option>
                      <option value="Admin">Admin</option>
                      <option value="Koordinator">Koordinator</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Jam Lembur
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={newOtHours}
                      onChange={(e) => setNewOtHours(safeIDR(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                      Catatan Proyek
                    </label>
                    <input
                      type="text"
                      placeholder="Rush Delivery / Shift Malam..."
                      value={newOtNote}
                      onChange={(e) => setNewOtNote(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-1.5">
                    <button
                      type="submit"
                      className="flex-1 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 py-1.5 px-3 text-xs font-semibold"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddOvertime(false)}
                      className="rounded-full bg-zinc-200/70 dark:bg-zinc-700/70 px-2.5 py-1.5 text-xs"
                    >
                      &times;
                    </button>
                  </div>
                </form>
              )}

              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] whitespace-nowrap bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-2.5 px-4">Nama Member</th>
                      <th className="py-2.5 px-3">Role</th>
                      <th className="py-2.5 px-3">Tanggal</th>
                      <th className="py-2.5 px-3">Catatan Proyek</th>
                      <th className="py-2.5 px-3 text-center">Durasi</th>
                      <th className="py-2.5 px-3 text-right">Rate / Jam</th>
                      <th className="py-2.5 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                        Total Lembur
                      </th>
                      <th className="py-2.5 px-3 text-center">Approval</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {overtimeEntries.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400"
                        >
                          Belum ada catatan lembur pada periode {activeMonth}.
                        </td>
                      </tr>
                    ) : (
                    overtimeEntries.map((ot) => (
                      <tr
                        key={ot.id}
                        className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-zinc-900 dark:text-zinc-100">
                          {ot.memberName}
                        </td>
                        <td className="py-3 px-3 text-zinc-600 dark:text-zinc-300">
                          {ot.role}
                        </td>
                        <td className="py-3 px-3 text-zinc-500 dark:text-zinc-400 tabular-nums">
                          {ot.date}
                        </td>
                        <td className="py-3 px-3 text-zinc-600 dark:text-zinc-300">
                          {ot.projectNote}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold tabular-nums">
                          {ot.hours} Jam
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-zinc-600 dark:text-zinc-300">
                          {formatIDR(ot.ratePerHourIDR)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {formatIDR(ot.totalOvertimeIDR)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isPerformanceReadOnly}
                              onClick={() => {
                                if (isPerformanceReadOnly) return;
                                const currentLogs =
                                  store.overtimeEntries[studioId] ?? [];
                                const nextList = currentLogs.map((x) =>
                                  x.id === ot.id
                                    ? { ...x, isApproved: !x.isApproved }
                                    : x
                                );
                                updateStudioOvertimeEntries(
                                  studioId,
                                  () => nextList
                                );
                                scheduleDailyExtrasSave(
                                  { overtimeLogs: nextList },
                                  true
                                );
                              }}
                              className={`rounded-full text-[11px] font-semibold px-2.5 py-0.5 disabled:opacity-65 disabled:cursor-not-allowed ${
                                ot.isApproved
                                  ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                                  : 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499]'
                              }`}
                            >
                              {ot.isApproved ? 'APPROVED ✓' : 'PENDING'}
                            </button>
                            {!isPerformanceReadOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  const currentLogs =
                                    store.overtimeEntries[studioId] ?? [];
                                  const nextList = currentLogs.filter(
                                    (x) => x.id !== ot.id
                                  );
                                  updateStudioOvertimeEntries(
                                    studioId,
                                    () => nextList
                                  );
                                  scheduleDailyExtrasSave(
                                    { overtimeLogs: nextList },
                                    true
                                  );
                                }}
                                aria-label={`Hapus lembur ${ot.memberName}`}
                                className="text-zinc-400 hover:text-rose-500 text-xs"
                              >
                                &times;
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* =====================================================================
          MODAL KELOLA / TAMBAH AKUN MARKETPLACE STUDIO (UNLOCKED BY PERIOD)
      ===================================================================== */}
      {accountModalOpen && canManageAccounts && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={() => setAccountModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Kelola Akun ${studioId}`}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] px-5 py-4 shrink-0">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  Kelola &amp; Tambah Akun Marketplace — {studioId}
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Sinkron langsung dengan public.accounts &amp; penugasan Admin (tidak terkunci tutup buku).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {accFormError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {accFormError}
                </div>
              )}

              {/* Create / Edit Account Form */}
              <form
                onSubmit={(e) => void handleSaveAccountForm(e)}
                className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.03] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#7E5A79] dark:text-[#C8A2C0]">
                    {editingAccountId ? 'Edit Akun Terpilih' : '+ Tambah Akun Baru'}
                  </span>
                  {editingAccountId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAccountId(null);
                        setAccFormName('');
                        setAccFormPlatform('VGen');
                        setAccFormStatus('Active');
                        setAccFormPicUserId('');
                      }}
                      className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                    >
                      Batal Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Nama Akun *
                    </label>
                    <input
                      type="text"
                      required
                      value={accFormName}
                      onChange={(e) => setAccFormName(e.target.value)}
                      placeholder="Contoh: Viora, Ravier, Tasyakura"
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Platform
                    </label>
                    <select
                      value={accFormPlatform}
                      onChange={(e) => setAccFormPlatform(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs focus:outline-none"
                    >
                      {[
                        'VGen',
                        'Website',
                        'Fiverr',
                        'Etsy',
                        'LTK',
                        'Ko-fi',
                        'Lain-lain',
                      ].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Status Akun
                    </label>
                    <select
                      value={accFormStatus}
                      onChange={(e) =>
                        setAccFormStatus(
                          e.target.value as 'Active' | 'Development' | 'Suspended'
                        )
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs focus:outline-none"
                    >
                      <option value="Active">Active</option>
                      <option value="Development">Development</option>
                      <option value="Suspended">Suspended</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      PIC Admin ({studioUsers.length} personil studio)
                    </label>
                    <select
                      value={accFormPicUserId}
                      onChange={(e) => setAccFormPicUserId(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs focus:outline-none"
                    >
                      <option value="">Belum ditugaskan</option>
                      {studioUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} (
                          {Number(u.tier) === 1
                            ? `${u.role_label || 'Super Admin'} · Semua Studio`
                            : u.role_label}
                          )
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={accFormBusy || !accFormName.trim()}
                    className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-5 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
                  >
                    {accFormBusy
                      ? 'Menyimpan...'
                      : editingAccountId
                        ? 'Simpan Perubahan Akun'
                        : '+ Tambah Akun'}
                  </button>
                </div>
              </form>

              {/* Existing Live Studio Accounts List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Daftar Akun Aktif ({record.accounts.length})
                  </h3>
                </div>
                {record.accounts.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">
                    Belum ada akun di studio {studioId}.
                  </p>
                ) : (
                  <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] rounded-2xl border border-zinc-200/80 dark:border-white/10 overflow-hidden">
                    {record.accounts.map((acc) => {
                      const matchedPic =
                        studioUsers.find((u) =>
                          (u.assigned_account_ids ?? []).includes(acc.id)
                        )?.full_name ?? acc.adminName;
                      const stLabel = acc.status ?? 'Active';
                      const isConfirming = confirmDeleteAccId === acc.id;
                      return (
                        <div
                          key={acc.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-white/80 dark:bg-white/[0.02]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                                {cleanAccountName(acc.name)}
                              </span>
                              <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                                {normalizePlatformDisplay(acc.platform)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  stLabel === 'Suspended'
                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                    : stLabel === 'Development'
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                }`}
                              >
                                {stLabel}
                              </span>
                            </div>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                              PIC Admin: {matchedPic || 'Belum ditugaskan'}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={accFormBusy}
                              onClick={() => startEditAccount(acc)}
                              className="rounded-full border border-zinc-200/80 dark:border-white/10 px-3 py-1 text-[11px] font-medium hover:border-[#845E7D]/60"
                            >
                              Edit
                            </button>
                            {isConfirming ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={accFormBusy}
                                  onClick={() => void handleConfirmDeleteAccount(acc.id)}
                                  className="rounded-full bg-rose-600 text-white px-2.5 py-1 text-[10.5px] font-semibold"
                                >
                                  Yakin Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAccId(null)}
                                  className="rounded-full bg-zinc-200 dark:bg-white/10 px-2 py-1 text-[10.5px]"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={accFormBusy || record.accounts.length <= 1}
                                onClick={() => setConfirmDeleteAccId(acc.id)}
                                title={
                                  record.accounts.length <= 1
                                    ? 'Sisakan minimal 1 akun studio'
                                    : `Hapus akun ${acc.name}`
                                }
                                className="rounded-full border border-rose-200 dark:border-rose-500/25 px-2.5 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 disabled:opacity-40"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
