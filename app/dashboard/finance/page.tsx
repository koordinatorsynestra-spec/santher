'use client';

import Link from 'next/link';
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { ReportExportBar, type DocSectionSpec } from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { sanitizeExportFileSegment } from '@/lib/visual-export-data';
import { StudioAvatar } from '@/components/studio-avatar';
import {
  BufferedIdrInput,
  BufferedNumberInput,
  BufferedTextInput,
  flushAllBufferedInputs,
} from '@/components/ui/buffered-input';
import {
  fetchJsonCached,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import { isTier4InvoiceOnlyMode } from '@/lib/ltk-invoice-utils';
import { PayrollDatabasePanel } from '@/components/finance/payroll-database-panel';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { buildForecastingExportSlides } from '@/lib/executive-report-engine';
import {
  calculateStudioFFSummary,
  normalizePlatformDisplay,
  resolveFxRate,
  roundIdr,
} from '@/lib/finance-engine';
import {
  addCategoryGroup,
  addItemToGroup,
  addSubgroupToGroup,
  buildOpenMonthStarterExpenseGroups,
  computeVisualFFRowNumbers,
  deleteCategoryGroup,
  deleteSubgroupInGroup,
  formatFFCategoryTitle,
  getVisualSubgroups,
  hasDuplicateCategoryTitle,
  hasPersistedFFExpenseItems,
  moveCategoryGroup,
  moveItemWithinSubgroup,
  moveSubgroupInGroup,
  renameCategoryGroupWithResult,
  renameSubgroupInGroup,
  reorderCategoryGroupToTarget,
  reorderSubgroupToTarget,
  stripFFCategoryPrefix,
  syncMembersIntoTimInternalGroup,
} from '@/lib/ff-utils';
import {
  buildFFExpensesFromPayrollDatabase,
  mergePayrollFFGroupsWithStats,
  normalizePayrollStudioKey,
  type PayrollFFBuildResult,
  type PayrollFFMergeStats,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import {
  applyMonthlyOverrideToWeeks,
  computeFFBottomSummary,
  fetchStudioExtrasFromServer,
  flushPendingSupabaseSync,
  formatIDR,
  formatUSD,
  getAccountMonthlyIdr,
  getAccountMonthlyUsd,
  getSafeStudioMonthlyRecord,
  getStudioLogoUrl,
  getStudioMonthlyUsd,
  getStudioTotalEquityIdr,
  getStudioVerifiedEquity,
  getStudioWeeklyUsd,
  safeNonNegNum,
  saveStudioExtrasToServer,
  STUDIO_ID_TO_SLUG,
  useWorkspaceStore,
  useWorkspaceSyncStatus,
  type AttachmentMeta,
  type EquityAttachmentKey,
  type EquityState,
  type ExpenseGroup,
  type ExpenseItem,
  type MarketPlatform,
  type NoteEntry,
  type StudioAccount,
  type StudioExtrasPayload,
  type StudioId,
} from '@/lib/workspace-store';

const EQUITY_FIELDS: ReadonlyArray<{
  key: keyof EquityState;
  label: string;
  hint: string;
  isLiability?: boolean;
}> = [
  {
    key: 'aset_tertahan',
    label: 'Aset Tertahan',
    hint: 'VGen / Paypal pending clearance',
  },
  {
    key: 'kas_bank',
    label: 'Kas Bank',
    hint: 'Saldo likuid rekening operasional',
  },
  {
    key: 'dana_pengaman',
    label: 'Dana Pengaman',
    hint: 'Cadangan darurat studio',
  },
  {
    key: 'piutang',
    label: 'Piutang',
    hint: 'Tagihan klien / invoice berjalan',
  },
  {
    key: 'hutang',
    label: 'Hutang',
    hint: 'Kewajiban tertunda (-)',
    isLiability: true,
  },
];

const PLATFORM_OPTIONS: readonly MarketPlatform[] = [
  'VGen',
  'Website',
  'Fiverr',
  'Etsy',
  'Ko-fi',
  'LTK',
  'Lain-lain',
];

const GLASS_CARD =
  'sw-card overflow-hidden';

const FLUSH_INPUT_CLASS =
  'h-9 w-full bg-transparent px-3 text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 transition-colors focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

interface EquityRowProps {
  fieldKey: keyof EquityState;
  label: string;
  hint: string;
  isLiability?: boolean;
  value: number;
  onChange: (field: keyof EquityState, raw: string) => void;
}

const EquityRow = memo(function EquityRow({
  fieldKey,
  label,
  hint,
  isLiability,
  value,
  onChange,
}: EquityRowProps) {
  const inputId = `equity-${fieldKey}`;
  return (
    <div className="grid grid-cols-1 items-center md:grid-cols-12 hover:bg-white/70 dark:hover:bg-[#1C1920]">
      <label
        htmlFor={inputId}
        className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-1 md:px-5 md:py-2.5 md:col-span-5"
      >
        <span className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
          {label}
        </span>
        <span className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 truncate">
          {hint}
        </span>
      </label>
      <div className="flex items-center border-t border-zinc-200/40 dark:border-white/[0.04] md:col-span-7 md:border-l md:border-t-0 md:border-zinc-200/60 md:dark:border-white/[0.06]">
        <span
          className={`pl-4 font-sans tracking-tight text-xs tabular-nums shrink-0 ${
            isLiability
              ? 'text-[#B56565] dark:text-[#D48A8A] font-semibold'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          {isLiability ? '- Rp' : 'Rp'}
        </span>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          value={formatIdrInput(value)}
          onChange={(e) => onChange(fieldKey, String(parseIdrInput(e.target.value)))}
          placeholder="0"
          className={`${FLUSH_INPUT_CLASS} pr-4 md:pr-5 text-right font-sans tracking-tight tabular-nums font-medium`}
        />
      </div>
    </div>
  );
});

interface AttachmentCellProps {
  id: string;
  attKey: EquityAttachmentKey;
  label: string;
  subtitle: string;
  fileMeta: AttachmentMeta | null;
  onSelect: (key: EquityAttachmentKey, meta: AttachmentMeta | null) => void;
}

const AttachmentCell = memo(function AttachmentCell({
  id,
  attKey,
  label,
  subtitle,
  fileMeta,
  onSelect,
}: AttachmentCellProps) {
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    onSelect(attKey, {
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type || 'image/*',
      lastModified: file.lastModified,
    });
    event.target.value = '';
  }

  return (
    <label
      htmlFor={id}
      className="group flex cursor-pointer flex-col justify-between gap-2.5 p-5 transition-colors hover:bg-white/70 dark:hover:bg-[#1C1920]"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-medium text-zinc-900 dark:text-white">
            {label}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {subtitle}
          </p>
        </div>
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/5 text-zinc-600 dark:text-zinc-300 group-hover:bg-[#845E7D] group-hover:text-white dark:group-hover:text-zinc-100 transition-colors">
          <svg
            className="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2"
            />
          </svg>
        </span>
      </div>

      <input
        id={id}
        type="file"
        accept="image/*,.pdf"
        onChange={handleFileChange}
        className="sr-only"
      />

      {fileMeta ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/5 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xs font-medium text-zinc-900 dark:text-white">
              {fileMeta.fileName}
            </span>
            <span className="shrink-0 font-sans tracking-tight text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {formatFileSize(fileMeta.fileSize)}
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelect(attKey, null);
            }}
            aria-label={`Hapus lampiran ${label}`}
            className="shrink-0 rounded-full px-1.5 text-zinc-500 hover:bg-red-50 hover:text-red-600"
          >
            &times;
          </button>
        </div>
      ) : (
        <span className="font-sans tracking-tight text-xs text-zinc-400">
          + Pilih screenshot (PNG, JPG, PDF)
        </span>
      )}
    </label>
  );
});

interface ExpenseItemRowProps {
  groupId: string;
  rowNumber: number;
  item: ExpenseItem;
  disabled?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMove?: (groupId: string, itemId: string, direction: -1 | 1) => void;
  onUpdate: (
    groupId: string,
    itemId: string,
    patch: Partial<Omit<ExpenseItem, 'id'>>
  ) => void;
  onRemove: (groupId: string, itemId: string) => void;
}

const ExpenseItemRow = memo(function ExpenseItemRow({
  groupId,
  rowNumber,
  item,
  disabled = false,
  canMoveUp = false,
  canMoveDown = false,
  onMove,
  onUpdate,
  onRemove,
}: ExpenseItemRowProps) {
  return (
    <div className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors">
      {/* Compact 2-Row Mobile Layout (< md) */}
      <div className="md:hidden px-3.5 py-2.5 space-y-2">
        {/* Line 1: #index + editable Item Name on left, reorder + delete on far right */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-6 shrink-0 font-sans text-[11px] font-medium tabular-nums text-zinc-400">
              #{rowNumber}
            </span>
            <BufferedTextInput
              disabled={disabled}
              value={item.name}
              onCommit={(nextName) =>
                onUpdate(groupId, item.id, { name: nextName })
              }
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              placeholder="Nama pengeluaran..."
              className="h-7 w-full min-w-0 bg-transparent text-[13px] font-medium text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none disabled:opacity-60"
            />
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {onMove && (
              <>
                <button
                  type="button"
                  disabled={disabled || !canMoveUp}
                  onClick={() => onMove(groupId, item.id, -1)}
                  title="Geser ke atas"
                  aria-label="Geser ke atas"
                  className="rounded px-1 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={disabled || !canMoveDown}
                  onClick={() => onMove(groupId, item.id, 1)}
                  title="Geser ke bawah"
                  aria-label="Geser ke bawah"
                  className="rounded px-1 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                >
                  ↓
                </button>
              </>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRemove(groupId, item.id)}
              aria-label={`Hapus ${item.name || 'item'}`}
              className="shrink-0 rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600 disabled:opacity-30 disabled:pointer-events-none"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Line 2: Checkbox + Paid/Unpaid pill on left, Rp + formatted input on right (1 single row) */}
        <div className="flex items-center justify-between gap-2 pl-8">
          <div className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onUpdate(groupId, item.id, { is_paid: !item.is_paid })
              }
              className={`h-5 w-5 shrink-0 rounded-md font-sans tracking-tight text-[11px] font-bold flex items-center justify-center transition-colors disabled:opacity-60 ${
                item.is_paid
                  ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
                  : 'border border-zinc-300 dark:border-white/20 bg-white/70 dark:bg-transparent text-transparent hover:text-zinc-400'
              }`}
              title={item.is_paid ? 'Sudah Dibayar [✓]' : 'Belum Dibayar [X]'}
            >
              ✓
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onUpdate(groupId, item.id, { is_paid: !item.is_paid })
              }
              className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-sans tracking-tight text-[10px] font-semibold transition-colors disabled:opacity-60 ${
                item.is_paid
                  ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/25'
                  : 'bg-[#D4B499]/18 text-[#967052] dark:text-[#D4B499] border border-[#D4B499]/25'
              }`}
            >
              {item.is_paid ? 'Paid ✓' : 'Unpaid'}
            </button>
          </div>

          <div className="flex-1 flex items-center justify-end gap-1.5 min-w-0">
            <span className="shrink-0 font-sans tracking-tight text-xs tabular-nums text-zinc-400">
              Rp
            </span>
            <BufferedIdrInput
              disabled={disabled}
              value={item.amount}
              onCommit={(nextAmount) =>
                onUpdate(groupId, item.id, { amount: nextAmount })
              }
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              placeholder="0"
              aria-label={`Nominal ${item.name || 'pengeluaran'}`}
              className="h-8 w-full max-w-[140px] rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2.5 text-right font-sans tracking-tight text-[13px] font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-[#845E7D] focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>
      </div>

      {/* Desktop Tabular Grid Layout (md:+) — Preserved Intact */}
      <div className="hidden md:grid md:grid-cols-12 items-center">
        <div className="flex items-center gap-2.5 px-5 py-2 md:col-span-5">
          <span className="w-7 shrink-0 font-sans text-[11px] font-medium tabular-nums text-zinc-400">
            #{rowNumber}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onUpdate(groupId, item.id, { is_paid: !item.is_paid })
            }
            className={`h-5 w-5 shrink-0 rounded-md font-sans tracking-tight text-[11px] font-bold flex items-center justify-center transition-colors disabled:opacity-60 ${
              item.is_paid
                ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
                : 'border border-zinc-300 dark:border-white/20 bg-white/70 dark:bg-transparent text-transparent hover:text-zinc-400'
            }`}
            title={item.is_paid ? 'Sudah Dibayar [✓]' : 'Belum Dibayar [X]'}
          >
            ✓
          </button>
          <BufferedTextInput
            disabled={disabled}
            value={item.name}
            onCommit={(nextName) =>
              onUpdate(groupId, item.id, { name: nextName })
            }
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            placeholder="Nama pengeluaran..."
            className="h-7 w-full bg-transparent text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="flex items-center md:col-span-4 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <span className="pl-3 font-sans tracking-tight text-xs tabular-nums text-zinc-400">
            Rp
          </span>
          <BufferedIdrInput
            disabled={disabled}
            value={item.amount}
            onCommit={(nextAmount) =>
              onUpdate(groupId, item.id, { amount: nextAmount })
            }
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            placeholder="0"
            className={`${FLUSH_INPUT_CLASS} text-right font-sans tracking-tight tabular-nums disabled:opacity-60`}
          />
        </div>

        <div className="flex items-center justify-between gap-1.5 px-4 py-2 md:col-span-3 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <span
            className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-sans tracking-tight text-[10px] font-semibold ${
              item.is_paid
                ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/25'
                : 'bg-[#D4B499]/18 text-[#967052] dark:text-[#D4B499] border border-[#D4B499]/25'
            }`}
          >
            {item.is_paid ? 'Paid ✓' : 'Unpaid'}
          </span>

          <div className="flex items-center gap-0.5">
            {onMove && (
              <>
                <button
                  type="button"
                  disabled={disabled || !canMoveUp}
                  onClick={() => onMove(groupId, item.id, -1)}
                  title="Geser baris ke atas"
                  aria-label="Geser baris ke atas"
                  className="rounded px-1 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={disabled || !canMoveDown}
                  onClick={() => onMove(groupId, item.id, 1)}
                  title="Geser baris ke bawah"
                  aria-label="Geser baris ke bawah"
                  className="rounded px-1 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                >
                  ↓
                </button>
              </>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRemove(groupId, item.id)}
              className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600 disabled:opacity-30 disabled:pointer-events-none"
            >
              &times;
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

interface AccountForecastRowProps {
  acc: StudioAccount;
  rowNumber: number;
  fxRate: number;
  canRemove: boolean;
  disabled?: boolean;
  onUpdateMeta: (
    accountId: string,
    patch: Partial<Pick<StudioAccount, 'name' | 'platform' | 'handle'>>
  ) => void;
  onOverrideMonthlyUsd: (accountId: string, raw: string) => void;
  onOverrideMonthlyIdr: (accountId: string, raw: string) => void;
  onRemove: (accountId: string) => void;
}

const AccountForecastRow = memo(function AccountForecastRow({
  acc,
  rowNumber,
  fxRate,
  canRemove,
  disabled = false,
  onUpdateMeta,
  onOverrideMonthlyUsd,
  onOverrideMonthlyIdr,
  onRemove,
}: AccountForecastRowProps) {
  const monthlyUsd = getAccountMonthlyUsd(acc);
  const monthlyIdr = getAccountMonthlyIdr(acc, fxRate);

  return (
    <div className="hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors">
      {/* Compact 2-Row Mobile Layout (< md) */}
      <div className="md:hidden px-3.5 py-2.5 space-y-2">
        {/* Line 1: #rowNumber + Account Name + Platform + Delete */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-6 shrink-0 font-sans text-[11px] font-medium tabular-nums text-zinc-400">
              #{rowNumber}
            </span>
            <BufferedTextInput
              disabled={disabled}
              value={acc.name}
              onCommit={(nextName) => onUpdateMeta(acc.id, { name: nextName })}
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              placeholder="Nama Akun / Pengelola"
              className="h-7 w-full min-w-0 bg-transparent text-[13px] font-medium text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none disabled:opacity-60"
            />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <select
              disabled={disabled}
              value={normalizePlatformDisplay(acc.platform)}
              onChange={(e) =>
                onUpdateMeta(acc.id, {
                  platform: e.target.value as MarketPlatform,
                })
              }
              className="h-7 rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
            >
              {PLATFORM_OPTIONS.map((plat) => (
                <option
                  key={plat}
                  value={plat}
                  className="bg-white dark:bg-[#161419]"
                >
                  {plat}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onRemove(acc.id)}
              disabled={disabled || !canRemove}
              title="Hapus akun"
              className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600 disabled:opacity-30"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Line 2: USD & formatted IDR aligned in ONE row */}
        <div className="flex items-center justify-between gap-2 pl-8">
          <div className="shrink-0 flex items-center gap-1">
            <span className="font-sans tracking-tight text-xs tabular-nums text-zinc-400">
              $
            </span>
            <BufferedNumberInput
              min={0}
              step="any"
              disabled={disabled}
              value={monthlyUsd}
              onCommit={(nextVal) => onOverrideMonthlyUsd(acc.id, String(nextVal))}
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              placeholder="0"
              aria-label={`Nominal USD ${acc.name}`}
              className="h-8 w-20 rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 text-right font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 focus:border-[#845E7D] focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="flex-1 flex items-center justify-end gap-1.5 min-w-0">
            <span className="shrink-0 font-sans tracking-tight text-[11px] tabular-nums text-zinc-400">
              Rp
            </span>
            <BufferedIdrInput
              disabled={disabled}
              value={monthlyIdr}
              onCommit={(nextIdr) =>
                onOverrideMonthlyIdr(acc.id, String(nextIdr))
              }
              onBlurAfterCommit={() => void flushPendingSupabaseSync()}
              aria-label={`Nominal IDR ${acc.name}`}
              className="h-8 w-full max-w-[140px] rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2.5 text-right font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-800 dark:text-zinc-200 focus:border-[#845E7D] focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>
      </div>

      {/* Desktop Tabular Grid Layout (md:+) — Preserved Intact */}
      <div className="hidden md:grid md:grid-cols-12 items-center">
        <div className="flex items-center md:col-span-4">
          <span className="pl-5 font-sans text-[11px] font-medium tabular-nums text-zinc-400 shrink-0">
            #{rowNumber}
          </span>
          <BufferedTextInput
            disabled={disabled}
            value={acc.name}
            onCommit={(nextName) => onUpdateMeta(acc.id, { name: nextName })}
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            placeholder="Nama Akun / Pengelola"
            className={`${FLUSH_INPUT_CLASS} pl-2.5 font-medium disabled:opacity-60`}
          />
        </div>

        <div className="md:col-span-2 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <select
            disabled={disabled}
            value={normalizePlatformDisplay(acc.platform)}
            onChange={(e) =>
              onUpdateMeta(acc.id, {
                platform: e.target.value as MarketPlatform,
              })
            }
            className="h-9 w-full bg-transparent px-3 text-xs font-sans tracking-tight text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
          >
            {PLATFORM_OPTIONS.map((plat) => (
              <option
                key={plat}
                value={plat}
                className="bg-white dark:bg-[#161419]"
              >
                {plat}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-end px-3 py-2 md:col-span-2 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <span
            title={`W1: $${acc.w1} | W2: $${acc.w2} | W3: $${acc.w3} | W4: $${acc.w4}`}
            className="truncate font-sans tracking-tight text-xs tabular-nums text-zinc-500 dark:text-zinc-400"
          >
            {acc.w1} / {acc.w2} / {acc.w3} / {acc.w4}
          </span>
        </div>

        <div className="flex items-center md:col-span-2 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <span className="pl-3 font-sans tracking-tight text-xs tabular-nums text-zinc-400">
            $
          </span>
          <BufferedNumberInput
            min={0}
            step="any"
            disabled={disabled}
            value={monthlyUsd}
            onCommit={(nextVal) => onOverrideMonthlyUsd(acc.id, String(nextVal))}
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            placeholder="0"
            className="h-9 w-full bg-transparent px-3 text-right font-sans tracking-tight text-[13px] font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="flex items-center justify-between px-3 py-1 md:col-span-2 md:border-l border-zinc-200/60 dark:border-white/[0.06]">
          <span className="font-sans tracking-tight text-[11px] tabular-nums text-zinc-400">
            Rp
          </span>
          <BufferedIdrInput
            disabled={disabled}
            value={monthlyIdr}
            onCommit={(nextIdr) =>
              onOverrideMonthlyIdr(acc.id, String(nextIdr))
            }
            onBlurAfterCommit={() => void flushPendingSupabaseSync()}
            aria-label={`Nominal IDR ${acc.name}`}
            className="h-8 w-full bg-transparent px-1.5 text-right font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-800 dark:text-zinc-200 focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => onRemove(acc.id)}
            disabled={disabled || !canRemove}
            title="Hapus akun"
            className="ml-1 shrink-0 rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600 disabled:opacity-30"
          >
            &times;
          </button>
        </div>
      </div>
    </div>
  );
});

interface NoteRowProps {
  note: NoteEntry;
  index: number;
  disabled?: boolean;
  onUpdate: (noteId: string, text: string) => void;
  onRemove: (noteId: string) => void;
}

const NoteRow = memo(function NoteRow({
  note,
  index,
  disabled = false,
  onUpdate,
  onRemove,
}: NoteRowProps) {
  return (
    <div className="flex items-center hover:bg-white/70 dark:hover:bg-[#1C1920]">
      <span className="w-12 shrink-0 text-center font-sans tracking-tight text-xs tabular-nums text-zinc-400">
        {String(index + 1).padStart(2, '0')}
      </span>
      <BufferedTextInput
        disabled={disabled}
        value={note.text}
        onCommit={(nextText) => onUpdate(note.id, nextText)}
        onBlurAfterCommit={() => void flushPendingSupabaseSync()}
        placeholder="Tulis catatan forecast studio..."
        className={`${FLUSH_INPUT_CLASS} border-l border-zinc-200/60 dark:border-white/[0.06] disabled:opacity-60`}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => onRemove(note.id)}
        className="px-5 text-zinc-400 hover:text-red-600 disabled:opacity-30 disabled:pointer-events-none"
      >
        &times;
      </button>
    </div>
  );
});

const FFSyncErrorBanner = memo(function FFSyncErrorBanner() {
  const { syncError, clearSyncError } = useWorkspaceSyncStatus();
  if (!syncError) return null;
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b border-red-400/40 bg-red-500/12 px-5 py-2.5 text-xs text-red-700 dark:text-red-300"
    >
      <span className="font-medium">
        Gagal menyimpan ke Supabase (<code className="font-mono">ff_items</code>):{' '}
        {syncError}
      </span>
      <button
        type="button"
        onClick={() => clearSyncError()}
        className="px-1.5 font-bold opacity-75 hover:opacity-100 shrink-0"
        aria-label="Tutup pesan error sync"
      >
        &times;
      </button>
    </div>
  );
});

export default function FinancialForecastingPage() {
  const {
    store,
    activePeriodKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    setActiveStudio,
    updateStudioRecord,
    createStudioAccountLive,
    updateStudioAccountLive,
    deleteStudioAccountLive,
    applyStudioExtrasToStore,
  } = useWorkspaceStore();
  const reportContainerRef = useRef<HTMLDivElement | null>(null);
  const [extrasSaveState, setExtrasSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [extrasError, setExtrasError] = useState<string | null>(null);
  const pendingExtrasRetryRef = useRef<StudioExtrasPayload | null>(null);
  const extrasDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [accountActionBusy, setAccountActionBusy] = useState(false);
  const [accountActionError, setAccountActionError] = useState<string | null>(
    null
  );
  const [collapsedSubGroups, setCollapsedSubGroups] = useState<
    Record<string, boolean>
  >({});
  const [draftCollapsedGroups, setDraftCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // FIX 6 & FIX 9: Active studio staff + studio_talents for quick-pick subgroup & HR sync
  const [studioHrCandidates, setStudioHrCandidates] = useState<
    Array<{ id: string; name: string; role: string; source: 'staff' | 'talent' }>
  >([]);
  const [addingSubgroupGroupId, setAddingSubgroupGroupId] = useState<string | null>(null);
  const [newSubgroupName, setNewSubgroupName] = useState('');
  const [renamingSubgroupKey, setRenamingSubgroupKey] = useState<string | null>(null);
  const [renameSubgroupDraft, setRenameSubgroupDraft] = useState('');
  const [hrSyncBanner, setHrSyncBanner] = useState<string | null>(null);
  const [copyBanner, setCopyBanner] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isLoadingPayrollDb, setIsLoadingPayrollDb] = useState(false);
  const [isApplyingPayrollDb, setIsApplyingPayrollDb] = useState(false);
  const [syncDbPreview, setSyncDbPreview] = useState<{
    db: StudioPayrollDatabase;
    built: PayrollFFBuildResult;
    mergeStats: PayrollFFMergeStats;
    source: 'database' | 'seed';
  } | null>(null);

  const canViewDatabaseTab = useMemo(
    () => !isTier4InvoiceOnlyMode(store.currentViewer),
    [store.currentViewer]
  );
  const [activeFinanceTab, setActiveFinanceTab] = useState<
    'forecasting' | 'database'
  >('forecasting');
  const effectiveFinanceTab: 'forecasting' | 'database' = canViewDatabaseTab
    ? activeFinanceTab
    : 'forecasting';

  useEffect(() => {
    if (typeof window === 'undefined' || !canViewDatabaseTab) return;
    const tabParam = new URLSearchParams(window.location.search).get('tab');
    if (tabParam === 'database') {
      setActiveFinanceTab('database');
    }
  }, [canViewDatabaseTab]);

  // Category ("Tab") CRUD + Drag-and-Drop reordering state for Categories & Sub-Bagian
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryTitle, setNewCategoryTitle] = useState('');
  const [renamingCategoryId, setRenamingCategoryId] = useState<string | null>(null);
  const [renameCategoryDraft, setRenameCategoryDraft] = useState('');
  const [draggingCategoryId, setDraggingCategoryId] = useState<string | null>(null);
  const [dragOverCategoryId, setDragOverCategoryId] = useState<string | null>(null);
  const [draggingSubgroup, setDraggingSubgroup] = useState<{
    groupId: string;
    name: string;
  } | null>(null);
  const [dragOverSubgroup, setDragOverSubgroup] = useState<{
    groupId: string;
    name: string;
  } | null>(null);

  const studioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  const fxRate = resolveFxRate(store.fxRate);
  const record = useMemo(
    () => getSafeStudioMonthlyRecord(store, activeMonth, studioId),
    [store, activeMonth, studioId]
  );

  const isOpenPeriod =
    activePeriodStatus === 'OPEN' && !isPeriodLockedForCurrentUser;
  const hasSavedExpenseRows = useMemo(
    () => hasPersistedFFExpenseItems(record.expenseGroups),
    [record.expenseGroups]
  );
  const isUsingStarterDraft = isOpenPeriod && !hasSavedExpenseRows;

  // Purely local Rp 0 Unpaid Starter Template for blank OPEN months (ZERO DB writes until first edit/Save)
  const hrCandidateNamesKey = useMemo(
    () => studioHrCandidates.map((c) => c.name).join('||'),
    [studioHrCandidates]
  );
  const starterDraftGroups = useMemo<ExpenseGroup[]>(() => {
    const names = hrCandidateNamesKey ? hrCandidateNamesKey.split('||') : [];
    return buildOpenMonthStarterExpenseGroups(names);
  }, [studioId, activePeriodKey, hrCandidateNamesKey]);

  const displayedExpenseGroups = useMemo<ExpenseGroup[]>(() => {
    if (!isUsingStarterDraft) {
      return record.expenseGroups;
    }
    return starterDraftGroups.map((grp) => ({
      ...grp,
      isOpen: !(draftCollapsedGroups[grp.id] ?? false),
    }));
  }, [
    isUsingStarterDraft,
    record.expenseGroups,
    starterDraftGroups,
    draftCollapsedGroups,
  ]);

  useEffect(() => {
    setHasUnsavedChanges(false);
    setAddingSubgroupGroupId(null);
    setRenamingSubgroupKey(null);
    setHrSyncBanner(null);
    setCopyBanner(null);
    setDraftCollapsedGroups({});
    setExtrasError(null);
    setExtrasSaveState('idle');
    setAccountActionError(null);
    pendingExtrasRetryRef.current = null;
    if (extrasDebounceRef.current) {
      clearTimeout(extrasDebounceRef.current);
      extrasDebounceRef.current = null;
    }
  }, [studioId, activeMonth, activePeriodKey]);

  useEffect(() => {
    if (!activePeriodKey || !/^\d{4}-(0[1-9]|1[0-2])$/.test(activePeriodKey)) {
      return;
    }
    let cancelled = false;
    void fetchStudioExtrasFromServer(activePeriodKey, studioId).then((res) => {
      if (cancelled || res.stale) return;
      if (!res.ok) {
        setExtrasError(res.error || 'Gagal memuat catatan & override FF.');
        setExtrasSaveState('error');
        return;
      }
      if (res.persisted) {
        applyStudioExtrasToStore(
          studioId,
          activePeriodKey,
          res.extras,
          res.customPlatforms
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studioId, activePeriodKey, applyStudioExtrasToStore]);

  useEffect(() => {
    let cancelled = false;
    const slug = STUDIO_ID_TO_SLUG[studioId];
    if (!slug) return;

    Promise.all([
      fetchJsonCached<{
        studioUsers?: Array<{
          id: string;
          full_name: string;
          role_label?: string;
          is_active?: boolean;
        }>;
      }>(`/api/accounts?studioId=${encodeURIComponent(slug)}`),
      fetchJsonCached<{
        talents?: Array<{
          id: string;
          full_name: string;
          role_label?: string;
          is_active?: boolean;
        }>;
      }>(`/api/hr/talents?studioId=${encodeURIComponent(slug)}&activeOnly=1`),
    ]).then(([accJson, talentJson]) => {
      if (cancelled) return;
      const seen = new Set<string>();
      const list: Array<{
        id: string;
        name: string;
        role: string;
        source: 'staff' | 'talent';
      }> = [];
      const staffRows = Array.isArray(accJson?.studioUsers)
        ? (accJson.studioUsers as Array<{
            id: string;
            full_name: string;
            role_label?: string;
            is_active?: boolean;
          }>)
        : [];
      for (const u of staffRows) {
        const clean = (u.full_name ?? '').trim();
        if (!clean || u.is_active === false) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          id: `staff-${u.id}`,
          name: clean,
          role: u.role_label?.trim() || 'Tim Studio',
          source: 'staff',
        });
      }
      const talentRows = Array.isArray(talentJson?.talents)
        ? (talentJson.talents as Array<{
            id: string;
            full_name: string;
            role_label?: string;
            is_active?: boolean;
          }>)
        : [];
      for (const t of talentRows) {
        const clean = (t.full_name ?? '').trim();
        if (!clean || t.is_active === false) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          id: `talent-${t.id}`,
          name: clean,
          role: t.role_label?.trim() || 'Artist / Talent',
          source: 'talent',
        });
      }
      setStudioHrCandidates(list);
    }).catch(() => {
      // Fail safely without unhandled rejection if offline/auth switches mid-fetch
    });

    return () => {
      cancelled = true;
    };
  }, [studioId]);

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  // Live read-only synced Kas + Equity summary from Posisi Kas & Ekuitas (single source of truth)
  const equityItems = useMemo(
    () => store.equityItemsByStudio[studioId] ?? [],
    [store.equityItemsByStudio, studioId]
  );
  const syncedEquitySummary = useMemo(
    () => getStudioVerifiedEquity(equityItems),
    [equityItems]
  );
  const syncedKasIdr = roundIdr(
    syncedEquitySummary.byCategoryVerifiedIDR.bank +
      syncedEquitySummary.byCategoryVerifiedIDR.safety_fund
  );
  const syncedNonKasEquityIdr = roundIdr(
    syncedEquitySummary.byCategoryVerifiedIDR.market_hold +
      syncedEquitySummary.byCategoryVerifiedIDR.receivable -
      syncedEquitySummary.byCategoryVerifiedIDR.payable
  );
  const syncedValidPct =
    syncedEquitySummary.totalCount > 0
      ? Math.round(
          (syncedEquitySummary.verifiedCount / syncedEquitySummary.totalCount) *
            100
        )
      : 0;

  const totalEquityIdr =
    equityItems.length > 0
      ? syncedEquitySummary.verifiedNetIDR
      : getStudioTotalEquityIdr(record.equity);
  const totalRevenueUsd = useMemo(() => getStudioMonthlyUsd(record), [record]);
  const ffSummary = useMemo(
    () =>
      calculateStudioFFSummary(
        displayedExpenseGroups.flatMap((grp) => grp.items),
        record.accounts.map((acc) => ({
          nominal: getAccountMonthlyIdr(acc, fxRate),
        }))
      ),
    [displayedExpenseGroups, record.accounts, fxRate]
  );
  const expenseTotals = useMemo(
    () => ({
      total: ffSummary.totalCpmIdr,
      paid: ffSummary.totalPaidCpmIdr,
      unpaid: ffSummary.totalUnpaidCpmIdr,
    }),
    [ffSummary]
  );
  const totalRevenueIdr = ffSummary.totalEstRevenueIdr;
  const projectedNetIdr = ffSummary.netProfitIdr;

  const ffBottomSummary = useMemo(
    () =>
      computeFFBottomSummary({
        expenseGroups: displayedExpenseGroups,
        totalRevenueIdr,
        equityItems,
        fallbackEquity: record.equity,
      }),
    [displayedExpenseGroups, totalRevenueIdr, equityItems, record.equity]
  );

  const forecastingSlides = useMemo(
    () =>
      buildForecastingExportSlides({
        studioId,
        activeMonth,
        fxRate,
        record,
        totalEquityIdr,
        totalRevenueUsd,
        totalRevenueIdr,
        expenseTotalIdr: expenseTotals.total,
        projectedNetIdr,
      }),
    [
      studioId,
      activeMonth,
      fxRate,
      record,
      totalEquityIdr,
      totalRevenueUsd,
      totalRevenueIdr,
      expenseTotals.total,
      projectedNetIdr,
    ]
  );

  const expenseItemNumbers = useMemo(
    () => computeVisualFFRowNumbers(displayedExpenseGroups),
    [displayedExpenseGroups]
  );

  const totalExpenseItemCount = expenseItemNumbers.size;
  const allGroupsClosed =
    displayedExpenseGroups.length > 0 &&
    displayedExpenseGroups.every((grp) => !grp.isOpen);

  const w1Total = getStudioWeeklyUsd(record, 'w1');
  const w2Total = getStudioWeeklyUsd(record, 'w2');
  const w3Total = getStudioWeeklyUsd(record, 'w3');
  const w4Total = getStudioWeeklyUsd(record, 'w4');

  const exportCsvRows = useMemo(() => {
    const rows: Array<Record<string, string | number>> = [];

    for (const field of EQUITY_FIELDS) {
      rows.push({
        Category: 'Equity',
        Item: field.label,
        Platform: '-',
        Status: field.isLiability ? 'Liability (-)' : 'Asset (+)',
        Amount_USD: 0,
        Amount_IDR: record.equity[field.key],
      });
    }
    rows.push({
      Category: 'Equity Summary',
      Item: 'Total Equity Studio',
      Platform: '-',
      Status: 'Calculated',
      Amount_USD: 0,
      Amount_IDR: totalEquityIdr,
    });

    displayedExpenseGroups.forEach((grp, grpIdx) => {
      const displayTitle = formatFFCategoryTitle(grp.title, grpIdx);
      for (const item of grp.items) {
        rows.push({
          Category: displayTitle,
          Item: item.name || 'Unnamed Expense',
          Platform: '-',
          Status: item.is_paid ? 'Paid' : 'Unpaid',
          Amount_USD: 0,
          Amount_IDR: item.amount,
        });
      }
    });

    for (const acc of record.accounts) {
      const mUsd = getAccountMonthlyUsd(acc);
      const mIdr = getAccountMonthlyIdr(acc, fxRate);
      rows.push({
        Category: 'Revenue Forecast',
        Item: acc.name,
        Platform: acc.platform,
        Status: `W1:$${acc.w1} W2:$${acc.w2} W3:$${acc.w3} W4:$${acc.w4}`,
        Amount_USD: mUsd,
        Amount_IDR: mIdr,
      });
    }

    return rows;
  }, [record, displayedExpenseGroups, totalEquityIdr, fxRate]);

  const exportDocSections: DocSectionSpec[] = useMemo(
    () => [
      {
        heading: 'Total Equity & Posisi Kas Studio',
        metrics: [
          {
            label: 'Aset Tertahan',
            value: formatIDR(record.equity.aset_tertahan),
          },
          { label: 'Kas Bank', value: formatIDR(record.equity.kas_bank) },
          {
            label: 'Dana Pengaman',
            value: formatIDR(record.equity.dana_pengaman),
          },
          { label: 'Piutang', value: formatIDR(record.equity.piutang) },
          { label: 'Hutang (-)', value: formatIDR(record.equity.hutang) },
          { label: 'Total Equity Studio', value: formatIDR(totalEquityIdr) },
        ],
      },
      {
        heading: 'Estimasi Pengeluaran Bulanan',
        metrics: [
          { label: 'Total Pengeluaran', value: formatIDR(expenseTotals.total) },
          { label: 'Sudah Dibayar (Paid)', value: formatIDR(expenseTotals.paid) },
          {
            label: 'Belum Dibayar (Unpaid)',
            value: formatIDR(expenseTotals.unpaid),
          },
        ],
        tableHeaders: ['Kategori', 'Item Pengeluaran', 'Status', 'Nominal (IDR)'],
        tableRows: displayedExpenseGroups.flatMap((grp, grpIdx) =>
          grp.items.map((it) => [
            formatFFCategoryTitle(grp.title, grpIdx),
            it.name || '-',
            it.is_paid ? 'Sudah Dibayar' : 'Belum Dibayar',
            formatIDR(it.amount),
          ])
        ),
      },
      {
        heading: 'Estimasi Pendapatan Bulanan',
        tableHeaders: [
          'Akun / Pengelola',
          'Platform',
          'W1–W4 (USD)',
          'Monthly Total (USD)',
          'Konversi (IDR)',
        ],
        tableRows: (record.accounts ?? []).map((acc) => {
          const mUsd = getAccountMonthlyUsd(acc);
          const mIdr = getAccountMonthlyIdr(acc, fxRate);
          return [
            acc.name,
            acc.platform,
            `$${acc.w1} / $${acc.w2} / $${acc.w3} / $${acc.w4}`,
            formatUSD(mUsd),
            formatIDR(mIdr),
          ];
        }),
        metrics: [
          { label: 'Total Omset Bulanan (USD)', value: formatUSD(totalRevenueUsd) },
          { label: 'Total Omset Bulanan (IDR)', value: formatIDR(totalRevenueIdr) },
          { label: 'Projected Net Cashflow', value: formatIDR(projectedNetIdr) },
        ],
      },
      {
        heading: 'Catatan Tambahan',
        notes: (record.notes ?? []).map((n) => n.text).filter(Boolean),
      },
    ],
    [
      record,
      totalEquityIdr,
      expenseTotals,
      fxRate,
      totalRevenueUsd,
      totalRevenueIdr,
      projectedNetIdr,
    ]
  );

  const handleStudioSelect = useCallback(
    (nextStudio: StudioId) => {
      setActiveStudio(nextStudio);
    },
    [setActiveStudio]
  );

  // Materializes the local Starter Draft only on the user's FIRST real edit (zero DB pollution while untouched)
  const updateExpenseGroups = useCallback(
    (updater: (currentGroups: ExpenseGroup[]) => ExpenseGroup[]) => {
      updateStudioRecord(studioId, activeMonth, (rec) => {
        const baseGroups = hasPersistedFFExpenseItems(rec.expenseGroups)
          ? rec.expenseGroups
          : starterDraftGroups;
        return {
          ...rec,
          expenseGroups: updater(baseGroups),
        };
      });
    },
    [studioId, activeMonth, starterDraftGroups, updateStudioRecord]
  );

  const handleToggleExpenseGroup = useCallback(
    (groupId: string) => {
      if (isUsingStarterDraft) {
        setDraftCollapsedGroups((prev) => ({
          ...prev,
          [groupId]: !prev[groupId],
        }));
        return;
      }
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        expenseGroups: rec.expenseGroups.map((grp) =>
          grp.id === groupId ? { ...grp, isOpen: !grp.isOpen } : grp
        ),
      }));
    },
    [isUsingStarterDraft, studioId, activeMonth, updateStudioRecord]
  );

  const handleToggleSubGroup = useCallback((subKey: string) => {
    setCollapsedSubGroups((prev) => ({
      ...prev,
      [subKey]: !prev[subKey],
    }));
  }, []);

  const handleToggleAllExpenseSections = useCallback(
    (expand: boolean) => {
      if (isUsingStarterDraft) {
        setDraftCollapsedGroups(() => {
          const next: Record<string, boolean> = {};
          for (const grp of starterDraftGroups) {
            next[grp.id] = !expand;
          }
          return next;
        });
      } else {
        updateStudioRecord(studioId, activeMonth, (rec) => ({
          ...rec,
          expenseGroups: rec.expenseGroups.map((grp) => ({
            ...grp,
            isOpen: expand,
          })),
        }));
      }
      setCollapsedSubGroups((prev) => {
        const next = { ...prev };
        for (const grp of displayedExpenseGroups) {
          for (const item of grp.items) {
            if (item.subGroup) {
              next[`${studioId}::${grp.id}::${item.subGroup}`] = !expand;
            }
          }
        }
        return next;
      });
    },
    [
      isUsingStarterDraft,
      starterDraftGroups,
      studioId,
      activeMonth,
      displayedExpenseGroups,
      updateStudioRecord,
    ]
  );

  const handleAddExpenseItem = useCallback(
    (groupId: string, subGroup?: string) => {
      if (isPeriodLockedForCurrentUser) return;
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId ? addItemToGroup(grp, subGroup) : grp
        )
      );
      if (subGroup) {
        setCollapsedSubGroups((prev) => ({
          ...prev,
          [`${studioId}::${groupId}::${subGroup}`]: false,
        }));
      }
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [studioId, isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleAddSubgroup = useCallback(
    (groupId: string, rawName: string, starterLabel = 'Gaji') => {
      if (isPeriodLockedForCurrentUser) return;
      const cleanName = rawName.trim();
      if (!cleanName) return;
      updateExpenseGroups((groups) =>
        groups.map((grp) => {
          if (grp.id !== groupId) return grp;
          return addSubgroupToGroup(grp, cleanName, starterLabel).group;
        })
      );
      setCollapsedSubGroups((prev) => ({
        ...prev,
        [`${studioId}::${groupId}::${cleanName}`]: false,
      }));
      setNewSubgroupName('');
      setAddingSubgroupGroupId(null);
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [studioId, isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleRenameSubgroup = useCallback(
    (groupId: string, oldName: string, nextName: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const clean = nextName.trim();
      if (!clean || clean === oldName) {
        setRenamingSubgroupKey(null);
        return;
      }
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId ? renameSubgroupInGroup(grp, oldName, clean) : grp
        )
      );
      setRenamingSubgroupKey(null);
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleDeleteSubgroup = useCallback(
    (groupId: string, subGroupName: string) => {
      if (isPeriodLockedForCurrentUser) return;
      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          `Hapus seluruh sub-bagian "${subGroupName}" beserta semua barisnya?`
        )
      ) {
        return;
      }
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? deleteSubgroupInGroup(grp, subGroupName).group
            : grp
        )
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleMoveSubgroup = useCallback(
    (groupId: string, subGroupName: string, direction: -1 | 1) => {
      if (isPeriodLockedForCurrentUser) return;
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? moveSubgroupInGroup(grp, subGroupName, direction)
            : grp
        )
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleAddCategory = useCallback(
    (rawTitle: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const clean = stripFFCategoryPrefix(rawTitle);
      if (!clean) return;
      if (hasDuplicateCategoryTitle(displayedExpenseGroups, clean)) {
        setCopyBanner({
          tone: 'error',
          text: `Kategori "${clean}" sudah ada di periode ini. Gunakan nama kategori yang berbeda.`,
        });
        return;
      }
      let didAdd = false;
      updateExpenseGroups((groups) => {
        const res = addCategoryGroup(groups, clean, 'Item Baru');
        didAdd = res.added;
        return res.groups;
      });
      if (didAdd) {
        setCopyBanner(null);
        setHasUnsavedChanges(true);
        void flushPendingSupabaseSync();
      }
      setNewCategoryTitle('');
      setShowAddCategory(false);
    },
    [displayedExpenseGroups, isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleRenameCategory = useCallback(
    (groupId: string, rawNewTitle: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const clean = stripFFCategoryPrefix(rawNewTitle);
      if (!clean) {
        setRenamingCategoryId(null);
        return;
      }
      if (hasDuplicateCategoryTitle(displayedExpenseGroups, clean, groupId)) {
        setCopyBanner({
          tone: 'error',
          text: `Nama kategori "${clean}" sudah digunakan kategori lain di periode ini. Pilih nama yang berbeda.`,
        });
        return;
      }
      let didRename = false;
      updateExpenseGroups((groups) => {
        const res = renameCategoryGroupWithResult(groups, groupId, clean);
        didRename = res.renamed;
        return res.groups;
      });
      if (!didRename) {
        setCopyBanner({
          tone: 'error',
          text: `Nama kategori "${clean}" sudah digunakan kategori lain di periode ini. Pilih nama yang berbeda.`,
        });
        return;
      }
      setCopyBanner(null);
      setRenamingCategoryId(null);
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [displayedExpenseGroups, isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleDeleteCategory = useCallback(
    (groupId: string, displayTitle: string, itemCount: number) => {
      if (isPeriodLockedForCurrentUser) return;
      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          `Hapus seluruh kategori "${displayTitle}" beserta ${itemCount} item di dalamnya?`
        )
      ) {
        return;
      }
      updateExpenseGroups((groups) =>
        deleteCategoryGroup(groups, groupId).groups
      );
      if (renamingCategoryId === groupId) {
        setRenamingCategoryId(null);
      }
      if (addingSubgroupGroupId === groupId) {
        setAddingSubgroupGroupId(null);
      }
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [
      isPeriodLockedForCurrentUser,
      updateExpenseGroups,
      renamingCategoryId,
      addingSubgroupGroupId,
    ]
  );

  const handleMoveCategory = useCallback(
    (groupId: string, direction: -1 | 1) => {
      if (isPeriodLockedForCurrentUser) return;
      updateExpenseGroups((groups) =>
        moveCategoryGroup(groups, groupId, direction)
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleDropCategory = useCallback(
    (sourceGroupId: string, targetGroupId: string) => {
      setDraggingCategoryId(null);
      setDragOverCategoryId(null);
      if (
        isPeriodLockedForCurrentUser ||
        !sourceGroupId ||
        !targetGroupId ||
        sourceGroupId === targetGroupId
      ) {
        return;
      }
      updateExpenseGroups((groups) =>
        reorderCategoryGroupToTarget(groups, sourceGroupId, targetGroupId)
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleDropSubgroup = useCallback(
    (groupId: string, sourceSubgroupName: string, targetSubgroupName: string) => {
      setDraggingSubgroup(null);
      setDragOverSubgroup(null);
      if (
        isPeriodLockedForCurrentUser ||
        !sourceSubgroupName ||
        !targetSubgroupName ||
        sourceSubgroupName === targetSubgroupName
      ) {
        return;
      }
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? reorderSubgroupToTarget(
                grp,
                sourceSubgroupName,
                targetSubgroupName
              )
            : grp
        )
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleMoveExpenseItem = useCallback(
    (groupId: string, itemId: string, direction: -1 | 1) => {
      if (isPeriodLockedForCurrentUser) return;
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? moveItemWithinSubgroup(grp, itemId, direction)
            : grp
        )
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleSyncTimFromHr = useCallback(
    (groupId: string) => {
      if (isPeriodLockedForCurrentUser) return;
      if (studioHrCandidates.length === 0) {
        setHrSyncBanner('Tidak ada personel / talent aktif baru ditemukan di HR untuk studio ini.');
        return;
      }
      let addedCount = 0;
      updateExpenseGroups((groups) =>
        groups.map((grp) => {
          if (grp.id !== groupId) return grp;
          const res = syncMembersIntoTimInternalGroup(
            grp,
            studioHrCandidates.map((c) => c.name)
          );
          addedCount = res.addedNames.length;
          return res.group;
        })
      );
      if (addedCount > 0) {
        setHasUnsavedChanges(true);
        void flushPendingSupabaseSync();
        setHrSyncBanner(`+${addedCount} personel/talent dari HR berhasil ditambahkan ke Tim Internal.`);
      } else {
        setHrSyncBanner('Semua personel & talent aktif studio ini sudah ada di daftar Tim Internal.');
      }
    },
    [
      isPeriodLockedForCurrentUser,
      studioHrCandidates,
      updateExpenseGroups,
    ]
  );

  const handleUpdateExpenseItem = useCallback(
    (
      groupId: string,
      itemId: string,
      patch: Partial<Omit<ExpenseItem, 'id'>>
    ) => {
      if (isPeriodLockedForCurrentUser) return;
      const didEditSyncedContent =
        patch.name !== undefined || patch.amount !== undefined;
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? {
                ...grp,
                items: grp.items.map((item) => {
                  if (item.id !== itemId) return item;
                  const markManualOverride =
                    didEditSyncedContent && item.syncSource === 'payroll_db';
                  return {
                    ...item,
                    ...patch,
                    ...(markManualOverride ? { isManualOverride: true } : {}),
                  };
                }),
              }
            : grp
        )
      );
      setHasUnsavedChanges(true);
      if (patch.is_paid !== undefined) {
        void flushPendingSupabaseSync();
      }
    },
    [isPeriodLockedForCurrentUser, updateExpenseGroups]
  );

  const handleRemoveExpenseItem = useCallback(
    (groupId: string, itemId: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const targetGroup = displayedExpenseGroups.find((g) => g.id === groupId);
      const targetItem = targetGroup?.items.find((it) => it.id === itemId);
      const itemLabel =
        (targetItem?.name ?? '').trim() ||
        (targetItem?.subGroup ?? '').trim() ||
        'item ini';
      const amountSuffix =
        targetItem && Number(targetItem.amount) > 0
          ? ` (${formatIDR(targetItem.amount)})`
          : '';
      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          `Hapus baris pengeluaran "${itemLabel}"${amountSuffix}? Baris yang dihapus akan disinkronkan ke Supabase.`
        )
      ) {
        return;
      }
      updateExpenseGroups((groups) =>
        groups.map((grp) =>
          grp.id === groupId
            ? {
                ...grp,
                items: grp.items.filter((item) => item.id !== itemId),
              }
            : grp
        )
      );
      setHasUnsavedChanges(true);
      void flushPendingSupabaseSync();
    },
    [
      displayedExpenseGroups,
      isPeriodLockedForCurrentUser,
      updateExpenseGroups,
    ]
  );

  const buildNominalIdrOverridesMap = useCallback(
    (accounts: readonly StudioAccount[]): Record<string, number> => {
      const map: Record<string, number> = {};
      for (const acc of accounts) {
        if (
          typeof acc.nominalIdrOverride === 'number' &&
          Number.isFinite(acc.nominalIdrOverride) &&
          acc.nominalIdrOverride >= 0
        ) {
          map[acc.id] = Math.round(acc.nominalIdrOverride);
        }
      }
      return map;
    },
    []
  );

  const commitFfExtrasToServer = useCallback(
    async (patch: StudioExtrasPayload) => {
      pendingExtrasRetryRef.current = {
        ...(pendingExtrasRetryRef.current ?? {}),
        ...patch,
      };
      setExtrasSaveState('saving');
      setExtrasError(null);
      const res = await saveStudioExtrasToServer({
        periodKey: activePeriodKey,
        studioId,
        patch,
      });
      if (res.stale) return res;
      if (!res.ok) {
        setExtrasSaveState('error');
        setExtrasError(
          res.error || 'Gagal menyimpan catatan tambahan / override IDR ke server.'
        );
        return res;
      }
      pendingExtrasRetryRef.current = null;
      setExtrasError(null);
      setExtrasSaveState('saved');
      return res;
    },
    [activePeriodKey, studioId]
  );

  const scheduleFfExtrasSave = useCallback(
    (patch: StudioExtrasPayload, immediate = false) => {
      pendingExtrasRetryRef.current = {
        ...(pendingExtrasRetryRef.current ?? {}),
        ...patch,
      };
      setExtrasSaveState('saving');
      setExtrasError(null);
      if (extrasDebounceRef.current) {
        clearTimeout(extrasDebounceRef.current);
        extrasDebounceRef.current = null;
      }
      if (immediate) {
        const mergedPatch = pendingExtrasRetryRef.current ?? patch;
        void commitFfExtrasToServer(mergedPatch);
        return;
      }
      extrasDebounceRef.current = setTimeout(() => {
        extrasDebounceRef.current = null;
        const mergedPatch = pendingExtrasRetryRef.current ?? patch;
        void commitFfExtrasToServer(mergedPatch);
      }, 400);
    },
    [commitFfExtrasToServer]
  );

  const handleRetryFfExtras = useCallback(() => {
    const patch: StudioExtrasPayload = pendingExtrasRetryRef.current ?? {
      ffAdditionalNotes: record.notes,
      nominalIdrOverrides: buildNominalIdrOverridesMap(record.accounts),
    };
    void commitFfExtrasToServer(patch);
  }, [buildNominalIdrOverridesMap, commitFfExtrasToServer, record.accounts, record.notes]);

  const handleOverrideAccountMonthlyUsd = useCallback(
    (accountId: string, raw: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const targetMonthly = safeNonNegNum(raw);
      const nextAccounts = record.accounts.map((acc) => {
        if (acc.id !== accountId) return acc;
        const weeks = applyMonthlyOverrideToWeeks(acc, targetMonthly);
        return { ...acc, ...weeks, nominalIdrOverride: undefined };
      });
      const hadOverride = record.accounts.some(
        (acc) => acc.id === accountId && acc.nominalIdrOverride !== undefined
      );
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        accounts: nextAccounts,
      }));
      if (hadOverride) {
        scheduleFfExtrasSave(
          { nominalIdrOverrides: buildNominalIdrOverridesMap(nextAccounts) },
          false
        );
      }
      setHasUnsavedChanges(true);
    },
    [
      studioId,
      activeMonth,
      isPeriodLockedForCurrentUser,
      record.accounts,
      updateStudioRecord,
      scheduleFfExtrasSave,
      buildNominalIdrOverridesMap,
    ]
  );

  const handleOverrideAccountMonthlyIdr = useCallback(
    (accountId: string, raw: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const targetIdr = parseIdrInput(raw);
      const nextAccounts = record.accounts.map((acc) =>
        acc.id === accountId
          ? { ...acc, nominalIdrOverride: targetIdr >= 0 ? targetIdr : 0 }
          : acc
      );
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        accounts: nextAccounts,
      }));
      scheduleFfExtrasSave(
        { nominalIdrOverrides: buildNominalIdrOverridesMap(nextAccounts) },
        false
      );
      setHasUnsavedChanges(true);
    },
    [
      studioId,
      activeMonth,
      isPeriodLockedForCurrentUser,
      record.accounts,
      updateStudioRecord,
      scheduleFfExtrasSave,
      buildNominalIdrOverridesMap,
    ]
  );

  const handleUpdateAccountMeta = useCallback(
    (
      accountId: string,
      patch: Partial<Pick<StudioAccount, 'name' | 'platform' | 'handle'>>
    ) => {
      if (isPeriodLockedForCurrentUser) return;
      setAccountActionError(null);
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        accounts: rec.accounts.map((acc) =>
          acc.id === accountId ? { ...acc, ...patch } : acc
        ),
      }));
      if (patch.name !== undefined || patch.platform !== undefined) {
        void updateStudioAccountLive(studioId, accountId, {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.platform !== undefined ? { platform: patch.platform } : {}),
        }).catch((err) => {
          setAccountActionError(
            err instanceof Error
              ? err.message
              : 'Gagal memperbarui akun studio ke server.'
          );
        });
      }
      setHasUnsavedChanges(true);
    },
    [
      studioId,
      activeMonth,
      isPeriodLockedForCurrentUser,
      updateStudioRecord,
      updateStudioAccountLive,
    ]
  );

  const handleAddAccount = useCallback(async () => {
    if (isPeriodLockedForCurrentUser || accountActionBusy) return;
    setAccountActionError(null);
    setAccountActionBusy(true);
    try {
      await createStudioAccountLive(studioId, {
        name: `Akun Baru ${record.accounts.length + 1}`,
        platform: 'VGen',
        status: 'Active',
        picAdminName: record.coordinator,
      });
    } catch (err) {
      setAccountActionError(
        err instanceof Error
          ? err.message
          : 'Gagal menambahkan akun baru ke database.'
      );
    } finally {
      setAccountActionBusy(false);
    }
  }, [
    studioId,
    record.accounts.length,
    record.coordinator,
    isPeriodLockedForCurrentUser,
    accountActionBusy,
    createStudioAccountLive,
  ]);

  const handleRemoveAccount = useCallback(
    async (accountId: string) => {
      if (isPeriodLockedForCurrentUser || accountActionBusy) return;
      if (record.accounts.length <= 1) return;
      setAccountActionError(null);
      setAccountActionBusy(true);
      try {
        await deleteStudioAccountLive(studioId, accountId);
      } catch (err) {
        setAccountActionError(
          err instanceof Error
            ? err.message
            : 'Gagal menghapus akun studio dari database.'
        );
      } finally {
        setAccountActionBusy(false);
      }
    },
    [
      studioId,
      record.accounts.length,
      isPeriodLockedForCurrentUser,
      accountActionBusy,
      deleteStudioAccountLive,
    ]
  );

  const handleAddNote = useCallback(() => {
    if (isPeriodLockedForCurrentUser) return;
    const baseNotes = record.notes ?? [];
    const nextNotes: NoteEntry[] = [
      ...baseNotes,
      { id: createId('note'), text: '' },
    ];
    updateStudioRecord(studioId, activeMonth, (rec) => ({
      ...rec,
      notes: nextNotes,
    }));
    scheduleFfExtrasSave({ ffAdditionalNotes: nextNotes }, true);
    setHasUnsavedChanges(true);
  }, [
    studioId,
    activeMonth,
    isPeriodLockedForCurrentUser,
    record.notes,
    updateStudioRecord,
    scheduleFfExtrasSave,
  ]);

  const handleUpdateNote = useCallback(
    (noteId: string, text: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const nextNotes = (record.notes ?? []).map((n) =>
        n.id === noteId ? { ...n, text } : n
      );
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        notes: nextNotes,
      }));
      scheduleFfExtrasSave({ ffAdditionalNotes: nextNotes }, false);
      setHasUnsavedChanges(true);
    },
    [
      studioId,
      activeMonth,
      isPeriodLockedForCurrentUser,
      record.notes,
      updateStudioRecord,
      scheduleFfExtrasSave,
    ]
  );

  const handleRemoveNote = useCallback(
    (noteId: string) => {
      if (isPeriodLockedForCurrentUser) return;
      const baseNotes = record.notes ?? [];
      const nextNotes: NoteEntry[] =
        baseNotes.length > 1
          ? baseNotes.filter((n) => n.id !== noteId)
          : baseNotes.length === 1
            ? [{ id: baseNotes[0].id, text: '' }]
            : [];
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        notes: nextNotes,
      }));
      scheduleFfExtrasSave({ ffAdditionalNotes: nextNotes }, true);
      setHasUnsavedChanges(true);
    },
    [
      studioId,
      activeMonth,
      isPeriodLockedForCurrentUser,
      record.notes,
      updateStudioRecord,
      scheduleFfExtrasSave,
    ]
  );

  const { isBusy: isSyncingFF, runLocked: runSyncFFLocked } = useSubmitLock();

  const handleOpenSyncFromDatabase = useCallback(async () => {
    if (!isOpenPeriod || isPeriodLockedForCurrentUser || isLoadingPayrollDb) {
      return;
    }
    setCopyBanner(null);
    setIsLoadingPayrollDb(true);
    try {
      // Always invalidate client cache so freshly saved Database Studio numbers are pulled live
      invalidateClientFetchCache('/api/payroll-database');
      const studioKey = normalizePayrollStudioKey(
        STUDIO_ID_TO_SLUG[studioId] ?? studioId
      );
      const res = await fetch(
        `/api/payroll-database?studioId=${encodeURIComponent(studioKey)}`,
        { cache: 'no-store' }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.database) {
        setCopyBanner({
          tone: 'error',
          text:
            json?.error ||
            `Gagal memuat Database Studio untuk ${studioId}.`,
        });
        return;
      }
      const loadedDb = json.database as StudioPayrollDatabase;
      const built = buildFFExpensesFromPayrollDatabase(loadedDb, {
        periodKey: activePeriodKey,
      });
      const previewMerge = mergePayrollFFGroupsWithStats(
        record.expenseGroups,
        built.groups
      );
      setSyncDbPreview({
        db: loadedDb,
        built,
        mergeStats: previewMerge.stats,
        source: json.source === 'database' ? 'database' : 'seed',
      });
    } catch (err) {
      setCopyBanner({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat membaca Database Studio.',
      });
    } finally {
      setIsLoadingPayrollDb(false);
    }
  }, [
    activePeriodKey,
    isOpenPeriod,
    isPeriodLockedForCurrentUser,
    isLoadingPayrollDb,
    record.expenseGroups,
    studioId,
  ]);

  const handleConfirmSyncFromDatabase = useCallback(async () => {
    if (!syncDbPreview || !isOpenPeriod || isPeriodLockedForCurrentUser) return;
    setIsApplyingPayrollDb(true);
    setCopyBanner(null);
    try {
      flushAllBufferedInputs();
      const timestamp = new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date());

      let appliedStats: PayrollFFMergeStats = syncDbPreview.mergeStats;
      updateStudioRecord(studioId, activeMonth, (rec) => {
        const merged = mergePayrollFFGroupsWithStats(
          rec.expenseGroups,
          syncDbPreview.built.groups
        );
        appliedStats = merged.stats;
        return {
          ...rec,
          updatedAt: timestamp,
          expenseGroups: merged.groups,
        };
      });

      const flushRes = await flushPendingSupabaseSync();
      if (!flushRes.ok) {
        setHasUnsavedChanges(true);
        setCopyBanner({
          tone: 'error',
          text:
            flushRes.error ||
            'Gagal menyimpan hasil Sync Database ke Supabase (ff_items). Silakan periksa koneksi atau klik Simpan & Sync ulang.',
        });
        return;
      }

      setHasUnsavedChanges(false);
      setDraftCollapsedGroups({});
      const { summary } = syncDbPreview.built;
      setSyncDbPreview(null);
      setActiveFinanceTab('forecasting');
      setCopyBanner({
        tone: 'success',
        text: `Sync Database ${studioId} tersimpan ke Supabase — ${appliedStats.addedCount} pos baru ditambahkan Unpaid, ${appliedStats.updatedInPlaceCount} pos diperbarui in-place (${appliedStats.preservedPaidCount} Paid & ${appliedStats.preservedManualItemsCount} pos manual di seluruh kategori tetap terjaga; Total DB ${formatIDR(summary.totalIdr)}).`,
      });
    } catch (err) {
      setHasUnsavedChanges(true);
      setCopyBanner({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal menerapkan hasil Sync dari Database.',
      });
    } finally {
      setIsApplyingPayrollDb(false);
    }
  }, [
    syncDbPreview,
    isOpenPeriod,
    isPeriodLockedForCurrentUser,
    studioId,
    activeMonth,
    updateStudioRecord,
  ]);

  const ffExportFileName = useMemo(
    () =>
      `Santher_FF_${sanitizeExportFileSegment(studioId)}_${sanitizeExportFileSegment(activeMonth)}`,
    [studioId, activeMonth]
  );

  const buildFFExportPayload = useCallback(() => {
    const adminTargets = store.adminPerformance?.[studioId] ?? [];
    const adminTargetTotalUsd = adminTargets.reduce(
      (sum, row) => sum + Math.max(0, Number(row.targetUSD) || 0),
      0
    );
    return {
      studioId,
      coordinator: record.coordinator,
      activeMonth,
      fxRate,
      studioLogoUrl: getStudioLogoUrl(studioId, store.studioProfiles),
      expenseGroups: displayedExpenseGroups,
      accounts: (record.accounts ?? []).map((acc) => ({
        id: acc.id,
        name: acc.name,
        platform: acc.platform,
        monthlyUsd: getAccountMonthlyUsd(acc),
        monthlyIdr: getAccountMonthlyIdr(acc, fxRate),
      })),
      kasIdr: syncedKasIdr,
      nonKasEquityIdr: syncedNonKasEquityIdr,
      totalEquityIdr,
      equityValidPct: syncedValidPct,
      notes: (record.notes ?? []).map((n) => n.text),
      monthlyTargetUsd: store.monthlyTargetUSDByStudio?.[studioId],
      adminTargetTotalUsd,
    };
  }, [
    studioId,
    record.coordinator,
    record.accounts,
    record.notes,
    activeMonth,
    fxRate,
    store.studioProfiles,
    store.adminPerformance,
    store.monthlyTargetUSDByStudio,
    displayedExpenseGroups,
    syncedKasIdr,
    syncedNonKasEquityIdr,
    totalEquityIdr,
    syncedValidPct,
  ]);

  const handleExportFFVisualPng = useCallback(async () => {
    const { exportFFVisualPng } = await import(
      '@/components/reports/ff-visual-export'
    );
    await exportFFVisualPng(buildFFExportPayload(), ffExportFileName);
  }, [buildFFExportPayload, ffExportFileName]);

  const handleExportFFVisualPdf = useCallback(async () => {
    const { exportFFVisualPdf } = await import(
      '@/components/reports/ff-visual-export'
    );
    await exportFFVisualPdf(buildFFExportPayload(), ffExportFileName);
  }, [buildFFExportPayload, ffExportFileName]);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    flushAllBufferedInputs();
    void runSyncFFLocked(async () => {
      const timestamp = new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date());

      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        updatedAt: timestamp,
        ...(!hasPersistedFFExpenseItems(rec.expenseGroups) && isOpenPeriod
          ? { expenseGroups: starterDraftGroups }
          : {}),
      }));
      if (extrasDebounceRef.current) {
        clearTimeout(extrasDebounceRef.current);
        extrasDebounceRef.current = null;
      }
      const [flushRes, extrasRes] = await Promise.all([
        flushPendingSupabaseSync(),
        commitFfExtrasToServer({
          ffAdditionalNotes:
            pendingExtrasRetryRef.current?.ffAdditionalNotes ?? record.notes,
          nominalIdrOverrides:
            pendingExtrasRetryRef.current?.nominalIdrOverrides ??
            buildNominalIdrOverridesMap(record.accounts),
        }),
      ]);
      if (!flushRes.ok) {
        setHasUnsavedChanges(true);
        setCopyBanner({
          tone: 'error',
          text:
            flushRes.error ||
            'Gagal menyimpan Financial Forecasting ke Supabase (ff_items).',
        });
        return;
      }
      if (!extrasRes.ok && !extrasRes.stale) {
        setHasUnsavedChanges(true);
        setCopyBanner({
          tone: 'error',
          text:
            extrasRes.error ||
            'FF tersimpan, tetapi catatan tambahan / override IDR gagal disimpan ke server.',
        });
        return;
      }
      setHasUnsavedChanges(false);
    });
  }

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div
        ref={reportContainerRef}
        className="max-w-[1480px] 2xl:max-w-[1540px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* Cohesive Flush-Aligned Workspace Header & Structured Toolbar */}
        <div className="space-y-3">
          {/* Top Row: Title + Studio/Period Pill (Left) & Exports + Search (Right) */}
          <header className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
                {effectiveFinanceTab === 'database'
                  ? 'Database Studio'
                  : 'Financial Forecasting'}
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/60 dark:bg-white/5 border border-white/80 dark:border-white/10 pl-1 pr-2.5 py-0.5 font-sans tracking-tight text-[11px] xl:text-xs text-zinc-600 dark:text-zinc-300">
                <StudioAvatar
                  studioId={studioId}
                  sizeClass="w-5 h-5 xl:w-6 xl:h-6"
                  roundedClass="rounded-lg"
                  textClass="text-[9px] font-bold"
                />
                <span className="truncate">
                  {studioId} · {activeMonth}
                </span>
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              <ReportExportBar
                fileNamePrefix={ffExportFileName}
                csvRows={exportCsvRows}
                docTitle={`Financial Forecasting — ${studioId}`}
                docSubtitle={`${activeMonth} · Koor: ${record.coordinator} · Rp ${fxRate}/USD`}
                docSections={exportDocSections}
                onCustomPngExport={handleExportFFVisualPng}
                onCustomPdfExport={handleExportFFVisualPdf}
              />

              <GlobalCommandSearchTrigger
                activeStudioId={studioId}
                onSelectStudio={handleStudioSelect}
                activeMonth={activeMonth}
                showFxEditor
                exportConfig={{
                  fileNamePrefix: ffExportFileName,
                  csvRows: exportCsvRows,
                  docTitle: `Financial Forecasting — ${studioId}`,
                  docSubtitle: `${activeMonth} · Koor: ${record.coordinator} · Rp ${fxRate}/USD`,
                  docSections: exportDocSections,
                  executiveSlides: forecastingSlides,
                  onCustomPngExport: handleExportFFVisualPng,
                  onCustomPdfExport: handleExportFFVisualPdf,
                }}
              />
            </div>
          </header>

          {/* Second Row: Full-Width Structured Toolbar Card (Flush with KAS + EQUITY Card Below) */}
          <nav
            aria-label="Navigasi Forecasting dan Database Studio"
            className="w-full rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white/95 dark:bg-[#1C1720]/95 px-3 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
          >
            {/* Left Group: Crisp Segmented Switcher (Forecasting | Database Studio) */}
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.05] p-1">
              <button
                type="button"
                onClick={() => setActiveFinanceTab('forecasting')}
                aria-pressed={effectiveFinanceTab === 'forecasting'}
                className={`rounded-lg px-4 sm:px-5 py-2 text-sm font-bold transition-all ${
                  effectiveFinanceTab === 'forecasting'
                    ? 'bg-[#6B4666] text-white shadow-sm'
                    : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/10'
                }`}
              >
                Forecasting
              </button>

              {canViewDatabaseTab && (
                <button
                  type="button"
                  onClick={() => setActiveFinanceTab('database')}
                  aria-pressed={effectiveFinanceTab === 'database'}
                  className={`rounded-lg px-4 sm:px-5 py-2 text-sm font-bold transition-all ${
                    effectiveFinanceTab === 'database'
                      ? 'bg-[#6B4666] text-white shadow-sm'
                      : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/10'
                  }`}
                >
                  Database Studio
                </button>
              )}
            </div>

            {/* Right Group: Source of Truth Hint + Theme-Safe High-Contrast Sync CTA */}
            <div className="flex flex-wrap items-center gap-2.5 ml-auto">
              <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.05] px-3 py-1.5 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[#047857] dark:bg-[#10B981]"
                />
                Source of Truth: Database Studio
              </span>

              {isOpenPeriod && !isPeriodLockedForCurrentUser ? (
                <button
                  type="button"
                  disabled={isLoadingPayrollDb}
                  onClick={() => void handleOpenSyncFromDatabase()}
                  title={`Tarik rincian Tim Inti, Pendamping, SHU & Support System dari Database Studio ${studioId}`}
                  className={`inline-flex items-center gap-2 rounded-xl border px-5 py-2 text-sm font-bold transition-all opacity-100 ${
                    isLoadingPayrollDb
                      ? 'bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 border-zinc-300/80 dark:border-white/10 cursor-wait'
                      : 'sw-btn-solid-emerald bg-[#047857] hover:bg-[#065F46] dark:bg-[#059669] dark:hover:bg-[#10B981] text-white border-emerald-800/20 dark:border-emerald-400/25 shadow-sm'
                  }`}
                >
                  <svg
                    className={`h-4 w-4 shrink-0 ${isLoadingPayrollDb ? 'animate-spin' : ''}`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.25}
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                    />
                  </svg>
                  <span>
                    {isLoadingPayrollDb
                      ? 'Memuat Database...'
                      : '↻ Sync dari Database'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Periode ini berstatus LOCKED (Tutup Buku). Sync dari Database dinonaktifkan."
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300/80 dark:border-white/10 bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 px-4 py-2 text-xs font-bold cursor-not-allowed opacity-100"
                >
                  <span>🔒 Periode Terkunci</span>
                </button>
              )}
            </div>
          </nav>
        </div>

        {copyBanner && (
          <div
            role={copyBanner.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-3 rounded-2xl border px-5 py-3 text-xs font-medium shadow-sm ${
              copyBanner.tone === 'success'
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-500/45 bg-rose-500/12 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span>{copyBanner.text}</span>
            <button
              type="button"
              onClick={() => setCopyBanner(null)}
              aria-label="Tutup notifikasi"
              className="px-1.5 font-bold opacity-75 hover:opacity-100 shrink-0"
            >
              &times;
            </button>
          </div>
        )}

        {effectiveFinanceTab === 'database' && canViewDatabaseTab ? (
          <PayrollDatabasePanel
            activeStudioId={studioId}
            onDatabaseSaved={() => {
              invalidateClientFetchCache('/api/payroll-database');
            }}
          />
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4 xl:space-y-5">
          {/* Compact Read-Only Synced Kas + Equity Summary Strip (Managed in Posisi Kas & Ekuitas) */}
          <section className="glass-card px-3.5 py-3 xl:px-5 xl:py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
              <div className="min-w-0">
                <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 block truncate">
                  Kas + Equity Terverifikasi ({studioId})
                </span>
                <span className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-zinc-900 dark:text-white block truncate">
                  {formatIDR(totalEquityIdr)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                <span className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50/90 dark:bg-white/[0.05] px-2.5 py-1 font-medium text-zinc-700 dark:text-zinc-200">
                  Kas: <strong className="text-zinc-900 dark:text-white">{formatIDR(syncedKasIdr)}</strong>
                </span>
                <span className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50/90 dark:bg-white/[0.05] px-2.5 py-1 font-medium text-zinc-700 dark:text-zinc-200">
                  Equity: <strong className="text-zinc-900 dark:text-white">{formatIDR(syncedNonKasEquityIdr)}</strong>
                </span>
                <span
                  className={`rounded-full border px-2.5 py-1 font-semibold ${
                    syncedValidPct === 100
                      ? 'bg-[#5E9E7E]/15 border-[#7CA982]/35 text-[#4E7A56] dark:text-[#7CA982]'
                      : 'bg-[#D4B499]/18 border-[#D4B499]/35 text-[#8A6544] dark:text-[#D4B499]'
                  }`}
                >
                  {syncedValidPct}% Valid ({syncedEquitySummary.verifiedCount}/{syncedEquitySummary.totalCount} SS)
                </span>
              </div>
            </div>

            <Link
              href="/dashboard/finance/equity"
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-4 py-2 text-xs font-semibold transition-colors shrink-0"
            >
              Kelola Kas &amp; Bukti SS &rarr;
            </Link>
          </section>

          {/* Dynamic Estimasi Pengeluaran */}
          <section className={GLASS_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Estimasi Pengeluaran Bulanan
                </h2>
                <span className="rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                  {totalExpenseItemCount} Pos Rincian
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 font-sans tracking-tight text-xs tabular-nums">
                <span className="text-[#4E7A56] dark:text-[#5E9E7E] font-medium">
                  Paid: {formatIDR(expenseTotals.paid)}
                </span>
                <span className="text-[#967052] dark:text-[#D4B499] font-medium">
                  Unpaid: {formatIDR(expenseTotals.unpaid)}
                </span>
                <button
                  type="button"
                  disabled={isPeriodLockedForCurrentUser}
                  onClick={() => {
                    setShowAddCategory((prev) => !prev);
                    setNewCategoryTitle('');
                  }}
                  className="rounded-full border border-[#845E7D]/40 bg-[#845E7D]/12 px-3 py-1 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] hover:bg-[#845E7D] hover:text-white transition-colors disabled:opacity-40 disabled:pointer-events-none"
                >
                  + Tambah Kategori
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleAllExpenseSections(allGroupsClosed)}
                  className="glass-pill text-[11px] font-semibold"
                >
                  {allGroupsClosed ? 'Expand All' : 'Minimize All'}
                </button>
              </div>
            </div>

            {isUsingStarterDraft && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.10] px-5 py-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="rounded-full bg-emerald-600/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                    Draft Template Rp 0
                  </span>
                  <p className="text-xs text-zinc-700 dark:text-zinc-200">
                    Bulan ini masih kosong — klik{' '}
                    <strong className="font-semibold text-emerald-700 dark:text-emerald-300">
                      ↻ Sync dari Database
                    </strong>{' '}
                    untuk mengisi otomatis dari Database Studio {studioId}.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isLoadingPayrollDb}
                  onClick={() => void handleOpenSyncFromDatabase()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white shadow-sm transition-colors disabled:opacity-50 disabled:pointer-events-none shrink-0"
                >
                  {isLoadingPayrollDb
                    ? 'Memuat Database...'
                    : '↻ Sync dari Database'}
                </button>
              </div>
            )}

            <FFSyncErrorBanner />

            {showAddCategory && !isPeriodLockedForCurrentUser && (
              <div className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.1] px-5 py-3">
                <div
                  role="group"
                  aria-label="Tambah kategori baru"
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newCategoryTitle}
                    onChange={(e) => setNewCategoryTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAddCategory(newCategoryTitle);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowAddCategory(false);
                        setNewCategoryTitle('');
                      }
                    }}
                    placeholder="Nama kategori baru (mis. Marketing & Ads, R&D, Operasional Kantor)..."
                    className="flex-1 min-w-[220px] rounded-xl border border-zinc-200/80 dark:border-white/15 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs text-zinc-900 dark:text-white focus:border-[#845E7D] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleAddCategory(newCategoryTitle);
                    }}
                    className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                  >
                    Simpan Kategori
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowAddCategory(false);
                      setNewCategoryTitle('');
                    }}
                    className="rounded-full bg-zinc-200/70 dark:bg-white/10 px-3 py-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}

            {hrSyncBanner && (
              <div className="flex items-center justify-between gap-3 border-b border-[#7CA982]/30 bg-[#5E9E7E]/10 px-5 py-2 text-xs text-[#4E7A56] dark:text-[#7CA982]">
                <span>{hrSyncBanner}</span>
                <button
                  type="button"
                  onClick={() => setHrSyncBanner(null)}
                  className="px-1 font-bold opacity-70 hover:opacity-100"
                >
                  &times;
                </button>
              </div>
            )}

            <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
              {displayedExpenseGroups.map((group, groupIdx) => {
                const displayCategoryTitle = formatFFCategoryTitle(
                  group.title,
                  groupIdx
                );
                const cleanCategoryTitle = stripFFCategoryPrefix(group.title);
                const groupSubtotal = calculateStudioFFSummary(
                  group.items,
                  []
                ).totalCpmIdr;
                const groupPaidCount = group.items.filter(
                  (i) => i.is_paid
                ).length;

                const { subGroups, ungrouped: ungroupedItems } =
                  getVisualSubgroups(group.items);
                const isTimInternalGroup = cleanCategoryTitle
                  .toLowerCase()
                  .includes('tim internal');
                const existingSubgroupNamesLower = new Set(
                  subGroups.map((sg) => sg.name.trim().toLowerCase())
                );
                const availableHrQuickPicks = studioHrCandidates.filter(
                  (c) => !existingSubgroupNamesLower.has(c.name.trim().toLowerCase())
                );
                const isAddingSubgroupHere = addingSubgroupGroupId === group.id;
                const isRenamingThisCategory = renamingCategoryId === group.id;
                const isCategoryDropTarget =
                  Boolean(draggingCategoryId) &&
                  draggingCategoryId !== group.id &&
                  dragOverCategoryId === group.id;

                return (
                  <div
                    key={group.id}
                    onDragOver={(e) => {
                      if (!draggingCategoryId || draggingCategoryId === group.id) {
                        return;
                      }
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverCategoryId !== group.id) {
                        setDragOverCategoryId(group.id);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        dragOverCategoryId === group.id &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDragOverCategoryId(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!draggingCategoryId) return;
                      e.preventDefault();
                      const sourceId =
                        draggingCategoryId ||
                        e.dataTransfer.getData('application/x-ff-category');
                      handleDropCategory(sourceId, group.id);
                    }}
                    className={`transition-colors ${
                      isCategoryDropTarget
                        ? 'ring-2 ring-inset ring-[#845E7D]/70 bg-[#845E7D]/[0.06]'
                        : ''
                    } ${draggingCategoryId === group.id ? 'opacity-60' : ''}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-100/70 dark:bg-[#1C1920] px-5 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        {!isPeriodLockedForCurrentUser && (
                          <span
                            draggable
                            onClick={(e) => e.stopPropagation()}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDraggingSubgroup(null);
                              setDragOverSubgroup(null);
                              setDraggingCategoryId(group.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData(
                                'application/x-ff-category',
                                group.id
                              );
                            }}
                            onDragEnd={() => {
                              setDraggingCategoryId(null);
                              setDragOverCategoryId(null);
                            }}
                            title="Seret untuk mengurutkan kategori"
                            aria-label={`Seret kategori ${displayCategoryTitle}`}
                            className="cursor-grab active:cursor-grabbing select-none rounded px-1 py-0.5 text-xs leading-none text-zinc-400 hover:bg-zinc-200/80 dark:hover:bg-white/10 hover:text-zinc-700 dark:hover:text-zinc-200"
                          >
                            ⋮⋮
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => handleToggleExpenseGroup(group.id)}
                          className="flex items-center gap-2 text-left text-[13px] font-semibold text-zinc-900 dark:text-white"
                        >
                          <svg
                            className={`h-3.5 w-3.5 text-zinc-500 transition-transform ${
                              group.isOpen ? 'rotate-90' : ''
                            }`}
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.75}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M9 5l7 7-7 7"
                            />
                          </svg>
                        </button>

                        {isRenamingThisCategory && !isPeriodLockedForCurrentUser ? (
                          <div
                            role="group"
                            aria-label="Ubah nama kategori"
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-1.5"
                          >
                            <span className="text-[13px] font-semibold text-[#845E7D] dark:text-[#C8A2C0] tabular-nums">
                              {groupIdx + 1}.
                            </span>
                            <input
                              type="text"
                              autoFocus
                              value={renameCategoryDraft}
                              onChange={(e) =>
                                setRenameCategoryDraft(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleRenameCategory(
                                    group.id,
                                    renameCategoryDraft
                                  );
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setRenamingCategoryId(null);
                                }
                              }}
                              className="rounded-lg border border-[#845E7D] bg-white dark:bg-[#161419] px-2 py-0.5 text-xs font-semibold text-zinc-900 dark:text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                handleRenameCategory(
                                  group.id,
                                  renameCategoryDraft
                                );
                              }}
                              className="rounded-full bg-[#845E7D] px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenamingCategoryId(null);
                              }}
                              className="rounded-full px-1.5 py-0.5 text-[10px] text-zinc-500 hover:text-zinc-800 dark:hover:text-white"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleExpenseGroup(group.id)}
                            className="flex items-center gap-2 text-left text-[13px] font-semibold text-zinc-900 dark:text-white min-w-0"
                          >
                            <span className="truncate">
                              {displayCategoryTitle}
                            </span>
                            <span className="font-sans tracking-tight text-[11px] whitespace-nowrap text-zinc-400 shrink-0">
                              ({group.items.length} item)
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="hidden sm:inline-block shrink-0 whitespace-nowrap rounded-full bg-white/70 dark:bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                          {groupPaidCount}/{group.items.length} Paid
                        </span>
                        <span className="font-sans tracking-tight text-xs font-semibold whitespace-nowrap tabular-nums text-zinc-900 dark:text-white">
                          {formatIDR(groupSubtotal)}
                        </span>

                        {!isPeriodLockedForCurrentUser && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={groupIdx === 0}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveCategory(group.id, -1);
                              }}
                              title="Geser kategori ke atas"
                              aria-label={`Geser kategori ${displayCategoryTitle} ke atas`}
                              className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={groupIdx === displayedExpenseGroups.length - 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveCategory(group.id, 1);
                              }}
                              title="Geser kategori ke bawah"
                              aria-label={`Geser kategori ${displayCategoryTitle} ke bawah`}
                              className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingCategoryId(group.id);
                                setRenameCategoryDraft(cleanCategoryTitle);
                              }}
                              title={`Ubah nama kategori ${displayCategoryTitle}`}
                              aria-label={`Ubah nama kategori ${displayCategoryTitle}`}
                              className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white"
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteCategory(
                                  group.id,
                                  displayCategoryTitle,
                                  group.items.length
                                );
                              }}
                              title={`Hapus kategori ${displayCategoryTitle}`}
                              aria-label={`Hapus kategori ${displayCategoryTitle}`}
                              className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600"
                            >
                              &times;
                            </button>
                          </div>
                        )}

                        {isTimInternalGroup && !isPeriodLockedForCurrentUser && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSyncTimFromHr(group.id);
                            }}
                            title="Tambahkan anggota & talent aktif dari HR ke Tim Internal (tanpa duplikasi)"
                            className="rounded-full border border-[#7CA982]/40 bg-[#5E9E7E]/12 px-2.5 py-1 text-[10.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982] hover:bg-[#5E9E7E]/20 transition-colors"
                          >
                            ↻ Sync Tim &amp; Talent dari HR
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isPeriodLockedForCurrentUser}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddingSubgroupGroupId(
                              isAddingSubgroupHere ? null : group.id
                            );
                            setNewSubgroupName('');
                          }}
                          className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 px-2.5 py-1 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] hover:bg-[#845E7D] hover:text-white transition-colors disabled:opacity-40 disabled:pointer-events-none"
                        >
                          + Tambah Sub-Bagian / Orang
                        </button>
                        <button
                          type="button"
                          disabled={isPeriodLockedForCurrentUser}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddExpenseItem(group.id);
                          }}
                          className="glass-pill disabled:opacity-40 disabled:pointer-events-none"
                        >
                          + Item
                        </button>
                      </div>
                    </div>

                    {isAddingSubgroupHere && !isPeriodLockedForCurrentUser && (
                      <div className="border-t border-zinc-200/60 dark:border-white/[0.06] bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.1] px-5 py-3 space-y-2.5">
                        <div
                          role="group"
                          aria-label="Tambah sub-bagian baru"
                          className="flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newSubgroupName}
                            onChange={(e) => setNewSubgroupName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                handleAddSubgroup(
                                  group.id,
                                  newSubgroupName,
                                  isTimInternalGroup ? 'Gaji' : 'Item Baru'
                                );
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setAddingSubgroupGroupId(null);
                                setNewSubgroupName('');
                              }
                            }}
                            placeholder="Ketik nama personel / sub-bagian baru..."
                            className="flex-1 min-w-[200px] rounded-xl border border-zinc-200/80 dark:border-white/15 bg-white dark:bg-[#161419] px-3 py-1.5 text-xs text-zinc-900 dark:text-white focus:border-[#845E7D] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleAddSubgroup(
                                group.id,
                                newSubgroupName,
                                isTimInternalGroup ? 'Gaji' : 'Item Baru'
                              );
                            }}
                            className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                          >
                            Simpan Sub-Bagian
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setAddingSubgroupGroupId(null);
                              setNewSubgroupName('');
                            }}
                            className="rounded-full bg-zinc-200/70 dark:bg-white/10 px-3 py-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200"
                          >
                            Batal
                          </button>
                        </div>

                        {availableHrQuickPicks.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mr-1">
                              Quick-pick dari HR ({studioId}):
                            </span>
                            {availableHrQuickPicks.map((cand) => (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() =>
                                  handleAddSubgroup(
                                    group.id,
                                    cand.name,
                                    isTimInternalGroup ? 'Gaji' : 'Item Baru'
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/90 dark:bg-[#161419] px-2.5 py-0.5 text-[10.5px] font-medium text-zinc-800 dark:text-zinc-200 hover:border-[#845E7D] hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] transition-colors"
                              >
                                <span>+ {cand.name}</span>
                                <span className="text-[9.5px] opacity-65">
                                  ({cand.source === 'talent' ? 'Talent' : cand.role})
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {group.isOpen && (
                      <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                        {subGroups.map((sg, sgIdx) => {
                          const sgName = sg.name;
                          const sgItems = sg.items;
                          const sgSubtotal = calculateStudioFFSummary(
                            sgItems,
                            []
                          ).totalCpmIdr;
                          const sgKey = `${studioId}::${group.id}::${sgName}`;
                          const isSubCollapsed = Boolean(collapsedSubGroups[sgKey]);
                          const isRenamingThis = renamingSubgroupKey === sgKey;
                          const isDraggingThisSubgroup =
                            draggingSubgroup?.groupId === group.id &&
                            draggingSubgroup?.name === sgName;
                          const isSubgroupDropTarget =
                            draggingSubgroup?.groupId === group.id &&
                            draggingSubgroup?.name !== sgName &&
                            dragOverSubgroup?.groupId === group.id &&
                            dragOverSubgroup?.name === sgName;

                          return (
                            <div
                              key={sgName}
                              onDragOver={(e) => {
                                if (
                                  !draggingSubgroup ||
                                  draggingSubgroup.groupId !== group.id ||
                                  draggingSubgroup.name === sgName
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                if (
                                  dragOverSubgroup?.groupId !== group.id ||
                                  dragOverSubgroup?.name !== sgName
                                ) {
                                  setDragOverSubgroup({
                                    groupId: group.id,
                                    name: sgName,
                                  });
                                }
                              }}
                              onDragLeave={(e) => {
                                if (
                                  dragOverSubgroup?.groupId === group.id &&
                                  dragOverSubgroup?.name === sgName &&
                                  !e.currentTarget.contains(
                                    e.relatedTarget as Node | null
                                  )
                                ) {
                                  setDragOverSubgroup(null);
                                }
                              }}
                              onDrop={(e) => {
                                if (
                                  !draggingSubgroup ||
                                  draggingSubgroup.groupId !== group.id
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                e.stopPropagation();
                                handleDropSubgroup(
                                  group.id,
                                  draggingSubgroup.name,
                                  sgName
                                );
                              }}
                              className={`transition-colors ${
                                isSubgroupDropTarget
                                  ? 'ring-2 ring-inset ring-[#845E7D]/70 bg-[#845E7D]/[0.09]'
                                  : ''
                              } ${isDraggingThisSubgroup ? 'opacity-60' : ''}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#845E7D]/[0.05] dark:bg-white/[0.025] px-5 py-2 pl-7">
                                <div className="flex items-center gap-2 min-w-0">
                                  {!isPeriodLockedForCurrentUser && (
                                    <span
                                      draggable
                                      onClick={(e) => e.stopPropagation()}
                                      onDragStart={(e) => {
                                        e.stopPropagation();
                                        setDraggingCategoryId(null);
                                        setDragOverCategoryId(null);
                                        setDraggingSubgroup({
                                          groupId: group.id,
                                          name: sgName,
                                        });
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData(
                                          'application/x-ff-subgroup',
                                          sgName
                                        );
                                      }}
                                      onDragEnd={() => {
                                        setDraggingSubgroup(null);
                                        setDragOverSubgroup(null);
                                      }}
                                      title="Seret untuk mengurutkan sub-bagian"
                                      aria-label={`Seret sub-bagian ${sgName}`}
                                      className="cursor-grab active:cursor-grabbing select-none rounded px-1 py-0.5 text-[11px] leading-none text-zinc-400 hover:bg-zinc-200/80 dark:hover:bg-white/10 hover:text-zinc-700 dark:hover:text-zinc-200"
                                    >
                                      ⋮⋮
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSubGroup(sgKey)}
                                    className="flex items-center gap-2 text-left text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                                  >
                                    <svg
                                      className={`h-3 w-3 text-[#845E7D] dark:text-[#C8A2C0] transition-transform ${
                                        !isSubCollapsed ? 'rotate-90' : ''
                                      }`}
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth={2}
                                    >
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        d="M9 5l7 7-7 7"
                                      />
                                    </svg>
                                  </button>

                                  {isRenamingThis && !isPeriodLockedForCurrentUser ? (
                                    <div
                                      role="group"
                                      aria-label="Ubah nama sub-bagian"
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex items-center gap-1.5"
                                    >
                                      <input
                                        type="text"
                                        autoFocus
                                        value={renameSubgroupDraft}
                                        onChange={(e) =>
                                          setRenameSubgroupDraft(e.target.value)
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            handleRenameSubgroup(
                                              group.id,
                                              sgName,
                                              renameSubgroupDraft
                                            );
                                          } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setRenamingSubgroupKey(null);
                                          }
                                        }}
                                        className="rounded-lg border border-[#845E7D] bg-white dark:bg-[#161419] px-2 py-0.5 text-xs font-semibold text-zinc-900 dark:text-white focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          handleRenameSubgroup(
                                            group.id,
                                            sgName,
                                            renameSubgroupDraft
                                          );
                                        }}
                                        className="rounded-full bg-[#845E7D] px-2 py-0.5 text-[10px] font-semibold text-white"
                                      >
                                        Simpan
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setRenamingSubgroupKey(null);
                                        }}
                                        className="rounded-full px-1.5 py-0.5 text-[10px] text-zinc-500 hover:text-zinc-800 dark:hover:text-white"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleSubGroup(sgKey)}
                                      className="flex items-center gap-2 text-left text-xs font-semibold text-zinc-800 dark:text-zinc-200"
                                    >
                                      <span>{sgName}</span>
                                      <span className="text-[10.5px] font-normal text-zinc-500 dark:text-zinc-400">
                                        ({sgItems.length} item)
                                      </span>
                                    </button>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                                    Subtotal: {formatIDR(sgSubtotal)}
                                  </span>

                                  {!isPeriodLockedForCurrentUser && (
                                    <div className="flex items-center gap-0.5">
                                      <button
                                        type="button"
                                        disabled={sgIdx === 0}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleMoveSubgroup(group.id, sgName, -1);
                                        }}
                                        title="Geser sub-bagian ke atas"
                                        aria-label={`Geser ${sgName} ke atas`}
                                        className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                      >
                                        ↑
                                      </button>
                                      <button
                                        type="button"
                                        disabled={sgIdx === subGroups.length - 1}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleMoveSubgroup(group.id, sgName, 1);
                                        }}
                                        title="Geser sub-bagian ke bawah"
                                        aria-label={`Geser ${sgName} ke bawah`}
                                        className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                      >
                                        ↓
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setRenamingSubgroupKey(sgKey);
                                          setRenameSubgroupDraft(sgName);
                                        }}
                                        title={`Ubah nama ${sgName}`}
                                        aria-label={`Ubah nama ${sgName}`}
                                        className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white"
                                      >
                                        ✎
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDeleteSubgroup(group.id, sgName);
                                        }}
                                        title={`Hapus sub-bagian ${sgName}`}
                                        aria-label={`Hapus sub-bagian ${sgName}`}
                                        className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600"
                                      >
                                        &times;
                                      </button>
                                    </div>
                                  )}

                                  <button
                                    type="button"
                                    disabled={isPeriodLockedForCurrentUser}
                                    onClick={() =>
                                      handleAddExpenseItem(group.id, sgName)
                                    }
                                    className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-[#845E7D] hover:text-white transition-colors disabled:opacity-40 disabled:pointer-events-none"
                                  >
                                    + Baris
                                  </button>
                                </div>
                              </div>

                              {!isSubCollapsed && (
                                <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06] pl-2">
                                  {sgItems.map((item, itemIdx) => (
                                    <ExpenseItemRow
                                      key={item.id}
                                      groupId={group.id}
                                      rowNumber={
                                        expenseItemNumbers.get(item.id) ?? 1
                                      }
                                      item={item}
                                      disabled={isPeriodLockedForCurrentUser}
                                      canMoveUp={itemIdx > 0}
                                      canMoveDown={itemIdx < sgItems.length - 1}
                                      onMove={handleMoveExpenseItem}
                                      onUpdate={handleUpdateExpenseItem}
                                      onRemove={handleRemoveExpenseItem}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {ungroupedItems.map((item, itemIdx) => (
                          <ExpenseItemRow
                            key={item.id}
                            groupId={group.id}
                            rowNumber={expenseItemNumbers.get(item.id) ?? 1}
                            item={item}
                            disabled={isPeriodLockedForCurrentUser}
                            canMoveUp={itemIdx > 0}
                            canMoveDown={itemIdx < ungroupedItems.length - 1}
                            onMove={handleMoveExpenseItem}
                            onUpdate={handleUpdateExpenseItem}
                            onRemove={handleRemoveExpenseItem}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex items-center justify-between bg-zinc-900/[0.03] dark:bg-white/[0.04] px-5 py-3.5">
                <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                  Total Estimasi Pengeluaran ({studioId})
                </span>
                <span className="font-sans tracking-tight text-base font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatIDR(expenseTotals.total)}
                </span>
              </div>
            </div>
          </section>

          {/* Multi-Account Revenue Forecast */}
          <section className={GLASS_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Progress Omset &amp; Estimasi Pendapatan ({record.accounts.length}{' '}
                  Stream)
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="font-sans tracking-tight text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                  W1 {formatUSD(w1Total)} · W2 {formatUSD(w2Total)} · W3{' '}
                  {formatUSD(w3Total)} · W4 {formatUSD(w4Total)}
                </span>
                <button
                  type="button"
                  disabled={isPeriodLockedForCurrentUser || accountActionBusy}
                  onClick={() => void handleAddAccount()}
                  className="glass-pill-active disabled:opacity-40 disabled:pointer-events-none"
                >
                  {accountActionBusy ? 'Menyimpan...' : '+ Tambah Akun'}
                </button>
              </div>
            </div>

            {accountActionError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 border-b border-red-400/40 bg-red-500/12 px-5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                <span className="font-medium">{accountActionError}</span>
                <button
                  type="button"
                  onClick={() => setAccountActionError(null)}
                  className="px-1.5 font-bold opacity-75 hover:opacity-100 shrink-0"
                  aria-label="Tutup error akun"
                >
                  &times;
                </button>
              </div>
            )}

            <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
              <div className="hidden grid-cols-12 bg-zinc-100/70 dark:bg-[#1C1920] px-5 py-2.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 md:grid">
                <div className="col-span-4">Akun / Stream</div>
                <div className="col-span-2">Platform</div>
                <div className="col-span-2 text-right pr-3">W1–W4</div>
                <div className="col-span-2 text-right pr-3">Total (USD)</div>
                <div className="col-span-2 text-right">Nominal (IDR)</div>
              </div>

              {record.accounts.map((acc, accIdx) => (
                <AccountForecastRow
                  key={acc.id}
                  acc={acc}
                  rowNumber={accIdx + 1}
                  fxRate={fxRate}
                  canRemove={record.accounts.length > 1}
                  disabled={isPeriodLockedForCurrentUser}
                  onUpdateMeta={handleUpdateAccountMeta}
                  onOverrideMonthlyUsd={handleOverrideAccountMonthlyUsd}
                  onOverrideMonthlyIdr={handleOverrideAccountMonthlyIdr}
                  onRemove={handleRemoveAccount}
                />
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-900/[0.03] dark:bg-white/[0.04] px-5 py-3.5">
                <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                  Total Omset ({studioId} · {activeMonth})
                </span>
                <div className="flex items-center gap-4 font-sans tracking-tight">
                  <span className="text-sm font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">
                    {formatUSD(totalRevenueUsd)}
                  </span>
                  <span className="text-base font-bold tabular-nums text-zinc-900 dark:text-white">
                    {formatIDR(totalRevenueIdr)}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* FF Bottom Summary: Estimasi Laba Banner + Notes Koordinator & Total Kas Studio */}
          <section
            aria-label="Ringkasan Financial Forecasting"
            className="space-y-4"
          >
            {/* Full-Width Highlight Banner — Estimasi Laba */}
            <div
              className={`sw-card px-5 py-4 flex flex-wrap items-center justify-between gap-3 border ${
                ffBottomSummary.estimasiLabaIdr >= 0
                  ? 'border-[#5E9E7E]/35 bg-gradient-to-r from-[#5E9E7E]/[0.12] via-transparent to-transparent dark:from-[#5E9E7E]/[0.16] dark:via-transparent dark:to-transparent'
                  : 'border-[#B56565]/35 bg-gradient-to-r from-[#B56565]/[0.12] via-transparent to-transparent dark:from-[#B56565]/[0.16] dark:via-transparent dark:to-transparent'
              }`}
            >
              <div>
                <h2 className="text-sm sm:text-base font-bold tracking-tight text-zinc-900 dark:text-white">
                  Estimasi Laba
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Estimasi Pendapatan ({formatIDR(ffBottomSummary.totalPendapatanIdr)}) &minus; Estimasi Pengeluaran ({formatIDR(ffBottomSummary.totalPengeluaranIdr)})
                </p>
              </div>
              <span
                className={`font-sans tracking-tight text-xl sm:text-2xl font-extrabold tabular-nums ${
                  ffBottomSummary.estimasiLabaIdr >= 0
                    ? 'text-[#3F6B54] dark:text-[#7CA982]'
                    : 'text-[#9C4A4A] dark:text-[#D48A8A]'
                }`}
              >
                {formatIDR(ffBottomSummary.estimasiLabaIdr)}
              </span>
            </div>

            {/* 2-Column Bottom Detail Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Left Card (lg:col-span-5) — NOTES KOORDINATOR */}
              <div className="lg:col-span-5 sw-card overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] px-5 py-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-800 dark:text-zinc-100">
                      Notes Koordinator
                    </h3>
                    <span className="rounded-full bg-[#845E7D]/12 px-2 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                      Live Sync
                    </span>
                  </div>

                  <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    <div className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          Transferred
                        </p>
                        <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                          Total pengeluaran FF berstatus Paid
                        </p>
                      </div>
                      <span className="font-sans tracking-tight text-xs sm:text-sm font-bold tabular-nums text-[#3F6B54] dark:text-[#7CA982] shrink-0">
                        {formatIDR(ffBottomSummary.transferredIdr)}
                      </span>
                    </div>

                    {[
                      {
                        label: 'Target MINIMAL (Level 1)',
                        hint: `Batas 100% CPM (${formatIDR(ffBottomSummary.targetMinimalThresholdIdr)})`,
                        gapIdr: ffBottomSummary.targetMinimalGapIdr,
                      },
                      {
                        label: 'Target ADMIN (Level 2)',
                        hint: `Batas 125% CPM (${formatIDR(ffBottomSummary.targetAdminThresholdIdr)})`,
                        gapIdr: ffBottomSummary.targetAdminGapIdr,
                      },
                      {
                        label: 'Target USAHA (Level 3)',
                        hint: `Batas 150% CPM (${formatIDR(ffBottomSummary.targetUsahaThresholdIdr)})`,
                        gapIdr: ffBottomSummary.targetUsahaGapIdr,
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-3 px-5 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                            {row.label}
                          </p>
                          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                            {row.hint}
                          </p>
                        </div>
                        <span
                          className={`font-sans tracking-tight text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
                            row.gapIdr >= 0
                              ? 'text-[#3F6B54] dark:text-[#7CA982]'
                              : 'text-[#9C4A4A] dark:text-[#D48A8A]'
                          }`}
                        >
                          {row.gapIdr > 0 ? '+' : ''}
                          {formatIDR(row.gapIdr)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border-t border-zinc-200/60 dark:border-white/[0.06] bg-zinc-50/80 dark:bg-white/[0.02] px-5 py-2.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>Sisa Unpaid Pengeluaran</span>
                  <span className="font-semibold tabular-nums text-[#8A6544] dark:text-[#D4B499]">
                    {formatIDR(ffBottomSummary.unpaidPengeluaranIdr)}
                  </span>
                </div>
              </div>

              {/* Right Card (lg:col-span-7) — TOTAL KAS STUDIO */}
              <div className="lg:col-span-7 sw-card overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] px-5 py-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-800 dark:text-zinc-100">
                      Total Kas Studio ({studioId})
                    </h3>
                    <Link
                      href="/dashboard/finance/equity"
                      className="text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] hover:underline"
                    >
                      Auto-Sync Posisi Kas &rarr;
                    </Link>
                  </div>

                  {/* Sub-section A — LABA DITAHAN PER AWAL BULAN */}
                  <div className="border-b border-zinc-200/60 dark:border-white/[0.06]">
                    <div className="bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.10] px-5 py-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#7E5A79] dark:text-[#DFC5DA]">
                        Laba Ditahan Per Awal Bulan
                      </span>
                    </div>
                    <div className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                      {ffBottomSummary.labaDitahanItems.length === 0 ? (
                        <div className="px-5 py-2.5 text-xs text-zinc-400 dark:text-zinc-500">
                          Belum ada pos dana tertahan / aset non-bank untuk periode ini.
                        </div>
                      ) : (
                        ffBottomSummary.labaDitahanItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 px-5 py-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                                {item.label}
                              </span>
                              {item.amountUsd > 0 && (
                                <span className="shrink-0 rounded-full border border-[#845E7D]/25 bg-[#845E7D]/10 px-2 py-0.2 text-[10px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                                  {formatUSD(item.amountUsd)}
                                </span>
                              )}
                            </div>
                            <span
                              className={`shrink-0 font-sans tracking-tight font-semibold tabular-nums ${
                                item.isLiability
                                  ? 'text-[#9C4A4A] dark:text-[#D48A8A]'
                                  : 'text-zinc-900 dark:text-zinc-100'
                              }`}
                            >
                              {formatIDR(item.amountIdr)}
                            </span>
                          </div>
                        ))
                      )}
                      <div className="flex items-center justify-between bg-zinc-50/90 dark:bg-white/[0.03] px-5 py-2.5 text-xs font-bold">
                        <span className="uppercase tracking-wide text-zinc-700 dark:text-zinc-200">
                          Total Asset
                        </span>
                        <span className="font-sans tracking-tight tabular-nums text-zinc-900 dark:text-white">
                          {formatIDR(ffBottomSummary.totalAssetIdr)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Sub-section B — KAS TABUNGAN PER AWAL BULAN */}
                  <div className="border-b border-zinc-200/60 dark:border-white/[0.06]">
                    <div className="bg-[#5E9E7E]/[0.07] dark:bg-[#5E9E7E]/[0.10] px-5 py-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#3F6B54] dark:text-[#8FC6A8]">
                        Kas Tabungan Per Awal Bulan
                      </span>
                    </div>
                    <div className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                      {ffBottomSummary.kasTabunganItems.length === 0 ? (
                        <div className="px-5 py-2.5 text-xs text-zinc-400 dark:text-zinc-500">
                          Belum ada pos rekening bank / kas tabungan untuk periode ini.
                        </div>
                      ) : (
                        ffBottomSummary.kasTabunganItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 px-5 py-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                                {item.label}
                              </span>
                              {item.amountUsd > 0 && (
                                <span className="shrink-0 rounded-full border border-[#5E9E7E]/25 bg-[#5E9E7E]/10 px-2 py-0.2 text-[10px] font-semibold tabular-nums text-[#3F6B54] dark:text-[#8FC6A8]">
                                  {formatUSD(item.amountUsd)}
                                </span>
                              )}
                            </div>
                            <span className="shrink-0 font-sans tracking-tight font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                              {formatIDR(item.amountIdr)}
                            </span>
                          </div>
                        ))
                      )}
                      <div className="flex items-center justify-between bg-zinc-50/90 dark:bg-white/[0.03] px-5 py-2.5 text-xs font-bold">
                        <span className="uppercase tracking-wide text-zinc-700 dark:text-zinc-200">
                          Total Kas Awal Tabungan
                        </span>
                        <span className="font-sans tracking-tight tabular-nums text-zinc-900 dark:text-white">
                          {formatIDR(ffBottomSummary.totalKasAwalTabunganIdr)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Highlight Rows: Total Kekayaan & Estimasi Kas Akhir Bulan */}
                <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-3 bg-emerald-500/[0.11] dark:bg-emerald-500/[0.14] px-5 py-3">
                    <span className="text-xs font-bold uppercase tracking-wide text-emerald-900 dark:text-emerald-200">
                      Total Kekayaan (Laba + Tabungan)
                    </span>
                    <span className="font-sans tracking-tight text-sm sm:text-base font-extrabold tabular-nums text-emerald-800 dark:text-emerald-200">
                      {formatIDR(ffBottomSummary.totalKekayaanIdr)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 bg-sky-500/[0.11] dark:bg-sky-500/[0.14] px-5 py-3">
                    <span className="text-xs font-bold uppercase tracking-wide text-sky-900 dark:text-sky-200">
                      Estimasi Kas Akhir Bulan (Laba + Tabungan)
                    </span>
                    <span className="font-sans tracking-tight text-sm sm:text-base font-extrabold tabular-nums text-sky-800 dark:text-sky-200">
                      {formatIDR(ffBottomSummary.estimasiKasAkhirBulanIdr)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Catatan Tambahan */}
          <section className={GLASS_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Catatan Tambahan
                </h2>
                {extrasSaveState === 'saving' && (
                  <span className="rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                    Menyimpan...
                  </span>
                )}
                {extrasSaveState === 'saved' && (
                  <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Tersimpan
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={isPeriodLockedForCurrentUser}
                onClick={handleAddNote}
                className="glass-pill disabled:opacity-40 disabled:pointer-events-none"
              >
                + Catatan
              </button>
            </div>

            {extrasError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 border-b border-red-400/40 bg-red-500/12 px-5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                <span className="font-medium">{extrasError}</span>
                <button
                  type="button"
                  onClick={handleRetryFfExtras}
                  className="rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-[11px] font-semibold text-red-700 dark:text-red-200 hover:bg-red-500/25"
                >
                  Coba Lagi
                </button>
              </div>
            )}

            <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
              {(record.notes ?? []).map((note, idx) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  index={idx}
                  disabled={isPeriodLockedForCurrentUser}
                  onUpdate={handleUpdateNote}
                  onRemove={handleRemoveNote}
                />
              ))}
            </div>
          </section>

          {/* Summary Bar: Static at bottom on mobile (< md), Sticky on Desktop (md:+) */}
          <div className="static md:sticky md:bottom-3 md:z-20 rounded-2xl border border-white/80 dark:border-white/10 bg-white/80 dark:bg-zinc-900/85 backdrop-blur-2xl px-4 sm:px-5 py-3.5 shadow-[0_12px_40px_rgba(0,0,0,0.08)]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid grid-cols-2 gap-4 sm:flex sm:items-center sm:gap-7">
                <div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Total Equity
                  </p>
                  <p className="font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatIDR(totalEquityIdr)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Omset Bulanan
                  </p>
                  <p className="font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatUSD(totalRevenueUsd)} ({formatIDR(totalRevenueIdr)})
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Pengeluaran
                  </p>
                  <p className="font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatIDR(expenseTotals.total)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Net Cashflow
                  </p>
                  <p
                    className={`font-sans tracking-tight text-xs font-bold tabular-nums ${
                      projectedNetIdr >= 0
                        ? 'text-[#4E7A56] dark:text-[#5E9E7E]'
                        : 'text-[#B56565] dark:text-[#D48A8A]'
                    }`}
                  >
                    {formatIDR(projectedNetIdr)}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3">
                {record.updatedAt && (
                  <span className="font-sans tracking-tight text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                    {record.updatedAt}
                  </span>
                )}
                <button
                  type="submit"
                  disabled={isPeriodLockedForCurrentUser || isSyncingFF}
                  className="glass-pill-active disabled:opacity-40 disabled:pointer-events-none"
                >
                  {isSyncingFF ? 'Menyimpan...' : 'Simpan & Sync'}
                </button>
              </div>
            </div>
          </div>

          {/* Floating Unsaved Changes Action Pill — Only visible when dirty */}
          {hasUnsavedChanges && !isPeriodLockedForCurrentUser && (
            <div className="fixed bottom-20 inset-x-3 z-40 md:bottom-6 md:left-auto md:right-6 md:w-auto">
              <div className="flex items-center justify-between gap-3 rounded-full border border-[#C99EC2]/40 bg-[#161419]/95 px-4 py-2 text-white shadow-[0_16px_40px_rgba(20,18,23,0.45)] backdrop-blur-xl">
                <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-[#F3EEF2]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#D4B499] animate-pulse" />
                  <span className="truncate">Perubahan belum disimpan</span>
                </span>
                <button
                  type="submit"
                  disabled={isSyncingFF}
                  className="shrink-0 rounded-full bg-[#845E7D] hover:bg-[#9B7093] disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors"
                >
                  {isSyncingFF ? 'Menyimpan...' : 'Simpan & Sync'}
                </button>
              </div>
            </div>
          )}
        </form>
        )}

        {/* Sync dari Database Gaji & SHU Confirmation Modal */}
        {syncDbPreview && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 p-4 backdrop-blur-md"
            onClick={() => !isApplyingPayrollDb && setSyncDbPreview(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Konfirmasi Sync dari Database Gaji & SHU"
              onClick={(e) => e.stopPropagation()}
              className="sw-modal-surface w-full max-w-md rounded-[24px] border p-5 text-zinc-900 dark:text-[#F3EEF2] space-y-4"
            >
              <div className="flex items-start justify-between gap-3 border-b border-zinc-200/80 dark:border-white/[0.08] pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                    Konfirmasi Sync dari Database ({studioId})
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Sumber:{' '}
                    {syncDbPreview.source === 'database'
                      ? 'Database Gaji & SHU Tersimpan'
                      : 'Default Seed Studio'}{' '}
                    · Target Periode: {activeMonth}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isApplyingPayrollDb}
                  onClick={() => setSyncDbPreview(null)}
                  className="rounded-full px-2 py-0.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                >
                  &times;
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] p-3">
                  <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    Tim Inti
                  </span>
                  <strong className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                    {syncDbPreview.built.summary.timIntiCount} Personel
                  </strong>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] p-3">
                  <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    Pendamping
                  </span>
                  <strong className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                    {syncDbPreview.built.summary.pendampingCount} Pendamping
                  </strong>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] p-3">
                  <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    Pos SHU
                  </span>
                  <strong className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                    {syncDbPreview.built.summary.shuRowCount} Pos
                  </strong>
                  <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                    Pool {formatIDR(syncDbPreview.built.summary.shuPoolIdr)}
                  </span>
                </div>
                <div className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] p-3">
                  <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    Support &amp; Langganan
                  </span>
                  <strong className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                    {syncDbPreview.built.summary.fixedExpenseCount} Pos
                  </strong>
                </div>
              </div>

              <div className="rounded-2xl border border-[#845E7D]/25 bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.10] px-3.5 py-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-semibold">
                  <span>Total Nilai Database Studio</span>
                  <span className="tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                    {formatIDR(syncDbPreview.built.summary.totalIdr)}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  <strong>{syncDbPreview.mergeStats.addedCount} pos baru</strong>{' '}
                  akan ditambahkan berstatus <strong>Unpaid</strong>, dan{' '}
                  <strong>
                    {syncDbPreview.mergeStats.updatedInPlaceCount} pos sync
                  </strong>{' '}
                  diperbarui <em>in-place</em> tanpa mengubah UUID. Status{' '}
                  <strong>Paid</strong> serta nominal/label yang diubah manual
                  tetap dipertahankan. Seluruh pos manual di{' '}
                  <strong>semua kategori</strong> (Tim Inti, Freelance, Entertain,
                  Operasional, Subscription, Lainnya, &amp; kategori kustom) serta{' '}
                  <strong>Estimasi Pendapatan</strong> tetap aman tidak terhapus.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isApplyingPayrollDb}
                  onClick={() => setSyncDbPreview(null)}
                  className="rounded-full border border-zinc-200/80 dark:border-white/15 px-4 py-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isApplyingPayrollDb}
                  onClick={() => void handleConfirmSyncFromDatabase()}
                  className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50"
                >
                  {isApplyingPayrollDb
                    ? 'Menerapkan...'
                    : `Terapkan ${syncDbPreview.built.summary.totalRowCount} Pos`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
