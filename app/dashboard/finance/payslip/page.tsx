'use client';

import React, {
  useState,
  useRef,
  useMemo,
  useCallback,
  useEffect,
  memo,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  clearInvoiceDraftFromSession,
  clearPayslipDraftFromSession,
  loadPayslipDraftFromSession,
  resolveInitialInvoiceDraftFromSession,
  saveInvoiceDraftToSession,
  savePayslipDraftToSession,
  useWorkspaceStore,
  STUDIO_ID_TO_SLUG,
  STUDIO_ROSTERS,
  getSafeStudioMonthlyRecord,
  getStudioLogoSurface,
  getStudioLogoUrl,
  StudioId,
  StudioMonthlyRecord,
  OutsourceEntry,
  computeZeroRefPerformance,
  formatIDR,
  formatUSD,
  safeIDR,
  safeUSD,
} from '@/lib/workspace-store';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { UserAvatar } from '@/components/user-avatar';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import {
  calculatePayslipSummary,
  calculatePayslipTotal,
  resolveFxRate,
  usdToIdr,
} from '@/lib/finance-engine';
import { isMemberOfStudio } from '@/lib/rbac-scope';
import {
  buildInvoiceDraftFromDailyRows,
  convertInvoiceUnitPrice,
  getViewerAccessibleLtkAccounts,
  isTier4InvoiceOnlyMode,
  resolveLtkInvoiceLogoStudio,
  resolveLtkRowTransferred,
  type LtkDailyRowInput,
} from '@/lib/ltk-invoice-utils';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { fetchJsonCached, getCachedJson } from '@/lib/client-fetch-cache';
import {
  findMemberMatchingShuAmountIdr,
  formatTodayIndonesianWibDate,
  getDefaultStudioPayrollDatabase,
  isPendampingStatus,
  normalizePayrollStudioKey,
  resolveDefaultSignatureUrl,
  resolveSalaryBaseLabel,
  type PayrollMemberRow,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';

function StudioWatermarkBackdrop({ logoUrl }: { logoUrl?: string }) {
  return (
    <>
      {/* Razor-thin architectural Muted Helios top accent border */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] bg-gradient-to-r from-[#2A222D] via-[#8B6285] to-[#D4B8CF]"
      />
      {/* Ultra-soft dual corner ambient radial washes */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 z-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 100% 0%, rgba(139, 98, 133, 0.06) 0%, rgba(139, 98, 133, 0) 56%), radial-gradient(circle at 0% 100%, rgba(148, 138, 165, 0.05) 0%, rgba(148, 138, 165, 0) 56%)',
        }}
      />
      {/* Bespoke fine micro-dot & diagonal hairline paper texture */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 z-0 opacity-[0.03]"
        style={{
          backgroundImage:
            'radial-gradient(#2A222D 0.8px, transparent 0.8px), repeating-linear-gradient(135deg, rgba(42, 34, 45, 0.45) 0px, rgba(42, 34, 45, 0.45) 1px, transparent 1px, transparent 18px)',
          backgroundSize: '14px 14px, 26px 26px',
        }}
      />
      {/* Crisp unblurred studio logo watermark positioned cleanly at lower-right */}
      {logoUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute bottom-20 right-6 z-0 flex h-28 w-52 items-center justify-end overflow-hidden"
        >
          <img
            src={logoUrl}
            alt=""
            className="max-h-full max-w-full object-contain opacity-[0.045] grayscale-[30%] pointer-events-none select-none"
          />
        </div>
      )}
    </>
  );
}

export interface PayslipLineItem {
  id: string;
  label: string;
  amount: number;
  type: 'earning' | 'deduction';
  enabled: boolean;
  isCustom?: boolean;
}

interface PayslipData {
  name: string;
  role: string;
  studio: string;
  period: string;
}

interface StandardPayslipSeedMap {
  gajiPokok?: number;
  gajiPokokLabel?: string;
  bonus?: number;
  komisi?: number;
  lembur?: number;
  shu?: number;
  shuLabel?: string;
  tunjanganKos?: number;
  tunjanganMakanSiang?: number;
  tunjanganKomunikasi?: number;
  tunjanganLaundryTransport?: number;
  tunjanganKesehatan?: number;
  subsidiKos?: number;
  deduksi?: number;
  extraItems?: Array<{
    label: string;
    amount: number;
    type?: 'earning' | 'deduction';
  }>;
}

function buildStandardPayslipItems(
  seed: StandardPayslipSeedMap = {}
): PayslipLineItem[] {
  const gajiPokok = safeIDR(seed.gajiPokok ?? 0);
  const bonus = safeIDR(seed.bonus ?? 0);
  const komisi = safeIDR(seed.komisi ?? 0);
  const lembur = safeIDR(seed.lembur ?? 0);
  const shu = safeIDR(seed.shu ?? 0);
  const tunjanganKos = safeIDR(seed.tunjanganKos ?? 0);
  const tunjanganMakanSiang = safeIDR(seed.tunjanganMakanSiang ?? 0);
  const tunjanganKomunikasi = safeIDR(seed.tunjanganKomunikasi ?? 0);
  const tunjanganLaundryTransport = safeIDR(seed.tunjanganLaundryTransport ?? 0);
  const tunjanganKesehatan = safeIDR(seed.tunjanganKesehatan ?? 0);
  const subsidiKos = safeIDR(seed.subsidiKos ?? 0);
  const deduksi = safeIDR(seed.deduksi ?? 0);

  const base: PayslipLineItem[] = [
    {
      id: 'gaji-pokok',
      label: seed.gajiPokokLabel || 'Gaji Pokok',
      amount: gajiPokok,
      type: 'earning',
      enabled: true,
    },
    {
      id: 'bonus',
      label: 'Bonus',
      amount: bonus,
      type: 'earning',
      enabled: bonus > 0,
    },
    {
      id: 'komisi',
      label: 'Komisi',
      amount: komisi,
      type: 'earning',
      enabled: komisi > 0,
    },
    {
      id: 'lembur',
      label: 'Lembur',
      amount: lembur,
      type: 'earning',
      enabled: lembur > 0,
    },
    {
      id: 'shu',
      label: seed.shuLabel || 'SHU',
      amount: shu,
      type: 'earning',
      enabled: shu > 0,
    },
    {
      id: 'tunjangan-kos',
      label: 'Tunjangan Kos',
      amount: tunjanganKos,
      type: 'earning',
      enabled: tunjanganKos > 0,
    },
    {
      id: 'tunjangan-makan-siang',
      label: 'Tunjangan Makan Siang',
      amount: tunjanganMakanSiang,
      type: 'earning',
      enabled: tunjanganMakanSiang > 0,
    },
    {
      id: 'tunjangan-komunikasi',
      label: 'Tunjangan Komunikasi',
      amount: tunjanganKomunikasi,
      type: 'earning',
      enabled: tunjanganKomunikasi > 0,
    },
    {
      id: 'tunjangan-laundry-transport',
      label: 'Tunjangan Laundry / Transport',
      amount: tunjanganLaundryTransport,
      type: 'earning',
      enabled: tunjanganLaundryTransport > 0,
    },
    {
      id: 'tunjangan-kesehatan',
      label: 'Tunjangan Kesehatan',
      amount: tunjanganKesehatan,
      type: 'earning',
      enabled: tunjanganKesehatan > 0,
    },
    {
      id: 'subsidi-kos',
      label: 'Subsidi Kos',
      amount: subsidiKos,
      type: 'earning',
      enabled: subsidiKos > 0,
    },
    {
      id: 'deduksi',
      label: 'Deduksi',
      amount: deduksi,
      type: 'deduction',
      enabled: deduksi > 0,
    },
  ];

  const extras: PayslipLineItem[] = (seed.extraItems ?? [])
    .filter((ex) => safeIDR(ex.amount) > 0)
    .map((ex, idx) => ({
      id: `ff-custom-${idx}-${ex.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      label: ex.label,
      amount: safeIDR(ex.amount),
      type: ex.type ?? 'earning',
      enabled: true,
      isCustom: true,
    }));

  if (extras.length === 0) return base;
  // Insert extra earnings before Deduksi so deductions stay neatly at the bottom
  const dedIdx = base.findIndex((i) => i.id === 'deduksi');
  return [...base.slice(0, dedIdx), ...extras, ...base.slice(dedIdx)];
}

interface FfTeamPayrollPreset {
  id: string;
  name: string;
  role: string;
  items: PayslipLineItem[];
  totalNet: number;
  componentSummary: string[];
}

function normalizeNameKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesMatchFuzzy(a: string, b: string): boolean {
  const na = normalizeNameKey(a);
  const nb = normalizeNameKey(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const tokA = na.split(' ').filter((t) => t.length >= 3);
  const tokB = nb.split(' ').filter((t) => t.length >= 3);
  if (tokA.length === 0 || tokB.length === 0) return false;
  if (tokA[0] === tokB[0] && (tokA.length === 1 || tokB.length === 1)) {
    return true;
  }
  const shared = tokA.filter((t) => tokB.includes(t));
  return shared.length >= 2;
}

function parseSubGroupHeader(subGroup: string): {
  name: string;
  role: string;
} {
  const match = subGroup.match(/^([^(]+?)(?:\s*\(([^)]+)\))?$/);
  if (!match) return { name: subGroup.trim(), role: 'Tim Studio' };
  const name = match[1].trim();
  const role = match[2]?.trim() || 'Tim Studio';
  return { name, role };
}

function extractFfTeamPayrollFromRecord(
  record: StudioMonthlyRecord | undefined,
  studioId: StudioId
): FfTeamPayrollPreset[] {
  if (!record?.expenseGroups?.length) return [];

  const buckets = new Map<
    string,
    {
      name: string;
      role: string;
      rows: Array<{ label: string; amount: number }>;
    }
  >();

  const standaloneRows: Array<{ label: string; amount: number }> = [];

  for (const grp of record.expenseGroups) {
    for (const row of grp.items) {
      const amt = safeIDR(row.amount);
      if (row.subGroup && row.subGroup.trim()) {
        const parsed = parseSubGroupHeader(row.subGroup);
        const key = normalizeNameKey(parsed.name);
        if (!key) continue;
        const existing = buckets.get(key);
        if (existing) {
          existing.rows.push({ label: row.name, amount: amt });
          if (existing.role === 'Tim Studio' && parsed.role !== 'Tim Studio') {
            existing.role = parsed.role;
          }
        } else {
          buckets.set(key, {
            name: parsed.name,
            role: parsed.role,
            rows: [{ label: row.name, amount: amt }],
          });
        }
      } else {
        standaloneRows.push({ label: row.name, amount: amt });
      }
    }
  }

  // Also attach matching standalone SHU / Bonus / Komisi / Lembur rows for each person
  for (const [, bucket] of Array.from(buckets.entries())) {
    for (const sRow of standaloneRows) {
      const low = sRow.label.toLowerCase();
      if (
        (low.includes('shu') ||
          low.includes('bonus') ||
          low.includes('komisi') ||
          low.includes('lembur')) &&
        namesMatchFuzzy(sRow.label, bucket.name)
      ) {
        bucket.rows.push({ label: sRow.label, amount: sRow.amount });
      }
    }
  }

  const out: FfTeamPayrollPreset[] = [];
  for (const [key, bucket] of Array.from(buckets.entries())) {
    const seed: StandardPayslipSeedMap = { extraItems: [] };
    const summary: string[] = [];

    for (const row of bucket.rows) {
      const amt = safeIDR(row.amount);
      if (amt <= 0) continue;
      const low = row.label.toLowerCase();

      if (low.includes('uang saku')) {
        seed.gajiPokok = (seed.gajiPokok ?? 0) + amt;
        seed.gajiPokokLabel = 'Uang Saku';
        summary.push(`Uang Saku: ${formatIDR(amt)}`);
      } else if (low === 'gaji' || low.includes('gaji pokok')) {
        seed.gajiPokok = (seed.gajiPokok ?? 0) + amt;
        summary.push(`Gaji: ${formatIDR(amt)}`);
      } else if (low.includes('bonus')) {
        seed.bonus = (seed.bonus ?? 0) + amt;
        summary.push(`Bonus: ${formatIDR(amt)}`);
      } else if (low.includes('komisi')) {
        seed.komisi = (seed.komisi ?? 0) + amt;
        summary.push(`Komisi: ${formatIDR(amt)}`);
      } else if (low.includes('lembur') || low.includes('overtime')) {
        seed.lembur = (seed.lembur ?? 0) + amt;
        summary.push(`Lembur: ${formatIDR(amt)}`);
      } else if (low.includes('shu')) {
        seed.shu = (seed.shu ?? 0) + amt;
        if (low.includes('pendamping') || low.includes('mentor')) {
          seed.shuLabel = 'SHU Pendamping';
        }
        summary.push(`SHU: ${formatIDR(amt)}`);
      } else if (low.includes('subsidi kos')) {
        seed.subsidiKos = (seed.subsidiKos ?? 0) + amt;
        summary.push(`Subsidi Kos: ${formatIDR(amt)}`);
      } else if (low.includes('kos')) {
        seed.tunjanganKos = (seed.tunjanganKos ?? 0) + amt;
        summary.push(`Kos: ${formatIDR(amt)}`);
      } else if (low.includes('makan')) {
        seed.tunjanganMakanSiang = (seed.tunjanganMakanSiang ?? 0) + amt;
        summary.push(`Makan: ${formatIDR(amt)}`);
      } else if (
        low.includes('komunikasi') ||
        low.includes('pulsa') ||
        low.includes('kuota')
      ) {
        seed.tunjanganKomunikasi = (seed.tunjanganKomunikasi ?? 0) + amt;
        summary.push(`Komunikasi: ${formatIDR(amt)}`);
      } else if (low.includes('laundry') || low.includes('transport')) {
        seed.tunjanganLaundryTransport =
          (seed.tunjanganLaundryTransport ?? 0) + amt;
        summary.push(`Laundry/Transport: ${formatIDR(amt)}`);
      } else if (low.includes('kesehatan') || low.includes('bpjs')) {
        seed.tunjanganKesehatan = (seed.tunjanganKesehatan ?? 0) + amt;
        summary.push(`Kesehatan: ${formatIDR(amt)}`);
      } else if (
        low.includes('deduksi') ||
        low.includes('potongan') ||
        low.includes('kasbon')
      ) {
        seed.deduksi = (seed.deduksi ?? 0) + amt;
        summary.push(`Deduksi: -${formatIDR(amt)}`);
      } else {
        seed.extraItems?.push({ label: row.label, amount: amt, type: 'earning' });
        summary.push(`${row.label}: ${formatIDR(amt)}`);
      }
    }

    const items = buildStandardPayslipItems(seed);
    // If Gaji Pokok is 0 while other components exist, only enable Gaji Pokok if > 0
    const normalizedItems = items.map((it) =>
      it.id === 'gaji-pokok' ? { ...it, enabled: it.amount > 0 } : it
    );
    const totalNet = Math.max(0, calculatePayslipTotal(normalizedItems));

    out.push({
      id: `ff-${studioId}-${key}`,
      name: bucket.name,
      role: bucket.role,
      items: normalizedItems,
      totalNet,
      componentSummary: summary,
    });
  }

  return out;
}

const DEFAULT_PAYSLIP_ITEMS: PayslipLineItem[] = buildStandardPayslipItems({});

interface InvoiceLineItem {
  id: string;
  description: string;
  briefName: string;
  qty: number;
  unitPrice: number;
}

interface StudioInvoiceState {
  invoiceNumber: string;
  projectName: string;
  senderStudio: string;
  senderEmail: string;
  invoiceDate: string;
  dueDate: string;
  recipientCustom: string;
  recipientEmail: string;
  currency: 'IDR' | 'USD';
  taxPercent: number;
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  notes: string;
  items: InvoiceLineItem[];
  /** LTK source account (for per-account invoice branding, e.g. Graviora LTK - Admin 1 → Synestra logo). */
  ltkAccountId?: string;
  ltkAccountName?: string;
}

const DEFAULT_DATA: PayslipData = {
  name: '',
  role: '',
  studio: '',
  period: 'Oktober 2026',
};

const DEFAULT_INVOICE: StudioInvoiceState = {
  invoiceNumber: 'INV-001',
  projectName: '',
  senderStudio: '',
  senderEmail: '',
  invoiceDate: new Date().toISOString().slice(0, 10),
  dueDate: addDaysIso(new Date().toISOString().slice(0, 10), 7),
  recipientCustom: '',
  recipientEmail: '',
  currency: 'IDR',
  taxPercent: 0,
  bankName: 'BCA',
  bankAccountNumber: '',
  bankAccountHolder: '',
  notes:
    'Mohon sertakan nomor invoice pada berita transfer.\nPembayaran maksimal pada tanggal jatuh tempo.',
  items: [
    {
      id: 'inv-item-1',
      description: '',
      briefName: '',
      qty: 1,
      unitPrice: 0,
    },
  ],
};

function addDaysIso(baseIso: string, days: number): string {
  const dt = baseIso ? new Date(`${baseIso}T00:00:00`) : new Date();
  if (Number.isNaN(dt.getTime())) return baseIso;
  dt.setDate(dt.getDate() + days);
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(startIso: string, endIso: string): number | null {
  if (!startIso || !endIso) return null;
  const a = new Date(`${startIso}T00:00:00`).getTime();
  const b = new Date(`${endIso}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

const parseNominal = (raw: string): number => parseIdrInput(raw);

const formatInputDisplay = (value: number): string => formatIdrInput(value);

interface PayslipItemEditorRowProps {
  item: PayslipLineItem;
  onToggleEnabled: (id: string) => void;
  onUpdateLabel: (id: string, label: string) => void;
  onUpdateAmount: (id: string, rawValue: string) => void;
  onToggleType: (id: string) => void;
  onDelete?: (id: string) => void;
}

const PayslipItemEditorRow = memo(function PayslipItemEditorRow({
  item,
  onToggleEnabled,
  onUpdateLabel,
  onUpdateAmount,
  onToggleType,
  onDelete,
}: PayslipItemEditorRowProps) {
  const isDeduction = item.type === 'deduction';

  return (
    <div
      className={`rounded-xl border px-3 py-2.5 transition-all ${
        item.enabled
          ? isDeduction
            ? 'border-[#C0566B]/30 bg-[#C0566B]/[0.04] dark:bg-[#C0566B]/[0.08]'
            : 'border-zinc-200/80 dark:border-white/10 bg-white/85 dark:bg-[#19161D]'
          : 'border-zinc-200/50 dark:border-white/[0.05] bg-zinc-50/60 dark:bg-[#141217]/60 opacity-65'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {/* Clean ON/OFF Toggle Switch */}
        <button
          type="button"
          role="switch"
          aria-checked={item.enabled}
          aria-label={`Aktifkan ${item.label}`}
          onClick={() => onToggleEnabled(item.id)}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            item.enabled
              ? isDeduction
                ? 'bg-[#C0566B]'
                : 'bg-[#8B6285]'
              : 'bg-zinc-300 dark:bg-[#2E2836]'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              item.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
            }`}
          />
        </button>

        {/* Inline Editable Label Input */}
        <input
          type="text"
          value={item.label}
          onChange={(e) => onUpdateLabel(item.id, e.target.value)}
          placeholder="Nama komponen..."
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:border-zinc-200/80 dark:hover:border-white/10 focus:border-[#8B6285]/60 focus:bg-white dark:focus:bg-[#161419] focus:outline-none"
        />

        {/* Type Badge Toggle (+ PENERIMAAN / - DEDUKSI) */}
        <button
          type="button"
          onClick={() => onToggleType(item.id)}
          title="Klik untuk ubah tipe Penerimaan / Deduksi"
          className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide transition-colors ${
            isDeduction
              ? 'bg-[#C0566B]/15 text-[#B84A60] dark:text-[#E58A9C] hover:bg-[#C0566B]/25'
              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#6CC49B] hover:bg-[#5E9E7E]/25'
          }`}
        >
          {isDeduction ? '- DEDUKSI' : '+ PENERIMAAN'}
        </button>

        {/* Delete Button for Custom Items */}
        {item.isCustom && onDelete && (
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            title="Hapus komponen custom"
            aria-label={`Hapus ${item.label}`}
            className="shrink-0 flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors text-sm leading-none"
          >
            &times;
          </button>
        )}
      </div>

      {/* Formatted IDR Nominal Input */}
      <div className="mt-2 pl-11">
        <div className="relative flex items-center">
          <span
            className={`pointer-events-none absolute left-2.5 font-sans tracking-tight text-[11px] font-medium ${
              isDeduction ? 'text-[#B84A60] dark:text-[#E58A9C]' : 'text-zinc-400'
            }`}
          >
            {isDeduction ? '- Rp' : 'Rp'}
          </span>
          <input
            type="text"
            inputMode="numeric"
            value={formatInputDisplay(item.amount)}
            onChange={(e) => onUpdateAmount(item.id, e.target.value)}
            placeholder="0"
            className={`h-8 w-full rounded-lg border bg-white/90 dark:bg-zinc-900/70 pl-10 pr-2.5 text-right text-xs font-semibold tabular-nums text-zinc-900 dark:text-white transition focus:outline-none ${
              isDeduction
                ? 'border-[#C0566B]/30 focus:border-[#C0566B]'
                : 'border-zinc-200/80 dark:border-white/10 focus:border-[#8B6285]'
            }`}
          />
        </div>
      </div>
    </div>
  );
});

const INPUT_CLASS =
  'h-10 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-3 text-xs text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:border-zinc-900 dark:focus:border-white focus:outline-none';

const LABEL_CLASS =
  'mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300';

interface StudioStaffOption {
  id: string;
  full_name: string;
  role_label: string;
  email: string;
  tier?: number;
  studio_ids?: string[] | null;
  assigned_account_ids?: string[] | null;
}

export default function PayslipGeneratorPage() {
  const router = useRouter();
  const {
    store,
    hydrated,
    isAuthHydrated,
    setActiveStudio,
    activePeriodKey,
    ensureModuleLoaded,
  } = useWorkspaceStore();
  const activeStudioId: StudioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  const fxRate = resolveFxRate(store.fxRate);
  const record = getSafeStudioMonthlyRecord(store, activeMonth, activeStudioId);

  // Strict RBAC: Tier 4 Admins without finance_studio_ids are HARD-LOCKED to Invoice-Only Mode.
  // They NEVER see Tab 1 (Slip Gaji Tim) and NEVER fetch or compute FF salary/payroll data.
  const isInvoiceOnlyMode = useMemo(
    () => isTier4InvoiceOnlyMode(store.currentViewer),
    [store.currentViewer]
  );

  const accessibleLtkAccounts = useMemo(
    () =>
      getViewerAccessibleLtkAccounts(
        store.currentViewer,
        record.accounts ?? []
      ),
    [store.currentViewer, record.accounts]
  );

  const accessibleLtkAccountIds = useMemo(
    () => new Set(accessibleLtkAccounts.map((a) => a.id)),
    [accessibleLtkAccounts]
  );

  // Fail-closed guard: non-finance Tier 4 user with ZERO assigned LTK accounts
  // is immediately redirected back to Daily Sheet.
  const isBlockedTier4WithoutLtk =
    hydrated &&
    isAuthHydrated &&
    isInvoiceOnlyMode &&
    accessibleLtkAccounts.length === 0;

  useEffect(() => {
    if (!isBlockedTier4WithoutLtk) return;
    router.replace('/dashboard/ops/daily');
  }, [isBlockedTier4WithoutLtk, router]);

  const [activeTab, setActiveTab] = useState<'invoice' | 'payslip'>('invoice');
  const effectiveTab: 'invoice' | 'payslip' = isInvoiceOnlyMode
    ? 'invoice'
    : activeTab;
  const handleSelectTab = useCallback(
    (nextTab: 'invoice' | 'payslip') => {
      if (isInvoiceOnlyMode && nextTab !== 'invoice') return;
      setActiveTab(nextTab);
    },
    [isInvoiceOnlyMode]
  );

  // Collapsible LTK Daily Sheet Picker state
  const [ltkPickerOpen, setLtkPickerOpen] = useState(false);
  const [ltkPickerTab, setLtkPickerTab] = useState<'inbox' | 'order'>('inbox');
  const [ltkPickerAccountId, setLtkPickerAccountId] = useState<string>('ALL');
  const [ltkPickerClientFilter, setLtkPickerClientFilter] = useState<string>('ALL');
  const [ltkPickerUnpaidOnly, setLtkPickerUnpaidOnly] = useState<boolean>(false);
  const [selectedLtkRowKeys, setSelectedLtkRowKeys] = useState<string[]>([]);
  const [partialOrderIds, setPartialOrderIds] = useState<string[]>([]);

  const [form, setForm] = useState<PayslipData>({
    ...DEFAULT_DATA,
    studio: activeStudioId,
    period: activeMonth,
  });
  const [payslipItems, setPayslipItems] = useState<PayslipLineItem[]>(
    DEFAULT_PAYSLIP_ITEMS
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [ffSyncedAtLabel, setFfSyncedAtLabel] = useState<string | null>(null);
  const [studioStaffUsers, setStudioStaffUsers] = useState<StudioStaffOption[]>([]);
  const [studioTalents, setStudioTalents] = useState<
    Array<{ id: string; full_name: string; role_label?: string; is_active?: boolean }>
  >([]);
  const [studioPayrollDb, setStudioPayrollDb] =
    useState<StudioPayrollDatabase | null>(null);
  const [recipientBankInfo, setRecipientBankInfo] = useState<string>('');
  const [recipientSignatureUrl, setRecipientSignatureUrl] = useState<string | null>(
    null
  );
  const [showSignatureBlock, setShowSignatureBlock] = useState<boolean>(true);
  const [slipCityDate, setSlipCityDate] = useState<string>(
    () => `Magelang, ${formatTodayIndonesianWibDate()}`
  );
  const [invoice, setInvoice] = useState<StudioInvoiceState>({
    ...DEFAULT_INVOICE,
    senderStudio: `${activeStudioId} Studio`,
    senderEmail: `billing@${activeStudioId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')}.santer.local`,
  });
  const [exportingType, setExportingType] = useState<'png' | 'pdf' | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  const payslipRef = useRef<HTMLDivElement>(null);
  const invoiceRef = useRef<HTMLDivElement>(null);
  const studioFetchSeqRef = useRef(0);
  const isPayslipDirtyRef = useRef(false);
  const isCityDateDirtyRef = useRef(false);
  const lastHydratedContextKeyRef = useRef<string | null>(null);
  const draftHydratedRef = useRef(false);
  const ltkSourceSignatureRef = useRef<string | undefined>(undefined);
  const hasRestoredInvoiceDraftRef = useRef(false);
  const hasRestoredPayslipDraftRef = useRef(false);
  const hasRunInitialDraftMountRef = useRef(false);
  const prevStudioForCityDateRef = useRef<string | null>(null);

  // Auto-hydrate pending LTK draft & saved sessionStorage Invoice/Payslip drafts across refresh (NEVER delete on mount!)
  useEffect(() => {
    if (typeof window === 'undefined' || hasRunInitialDraftMountRef.current) return;
    hasRunInitialDraftMountRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const sourceParam = params.get('source');
    const accountParam = params.get('account');

    if (tabParam === 'invoice' || sourceParam === 'ltk') {
      setActiveTab('invoice');
    } else if (tabParam === 'payslip' && !isInvoiceOnlyMode) {
      setActiveTab('payslip');
    }
    if (sourceParam === 'ltk') {
      void ensureModuleLoaded('daily');
      if (accountParam) {
        setLtkPickerAccountId(accountParam);
      }
    }

    const resolvedInv = resolveInitialInvoiceDraftFromSession();
    if (resolvedInv.source === 'ltk_handoff') {
      const parsed = resolvedInv.ltkDraft;
      const hydratedInv: StudioInvoiceState = {
        ...DEFAULT_INVOICE,
        senderStudio: `${activeStudioId} Studio`,
        senderEmail: `billing@${activeStudioId
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '')}.santer.local`,
        recipientCustom: parsed.recipientName || DEFAULT_INVOICE.recipientCustom,
        projectName: parsed.projectRef || DEFAULT_INVOICE.projectName,
        invoiceDate: parsed.invoiceDate || DEFAULT_INVOICE.invoiceDate,
        dueDate: parsed.dueDate || DEFAULT_INVOICE.dueDate,
        currency: parsed.currency === 'IDR' ? 'IDR' : 'USD',
        items: parsed.items.map((it) => ({
          id: it.id,
          description: it.description,
          briefName: it.briefName,
          qty: Math.max(1, Number(it.qty) || 1),
          unitPrice: Number(it.unitPrice) || 0,
        })),
        ltkAccountId: parsed.accountId || undefined,
        ltkAccountName: parsed.accountName || undefined,
      };
      setActiveTab('invoice');
      setInvoice(hydratedInv);
      ltkSourceSignatureRef.current = resolvedInv.ltkSourceSignature;
      hasRestoredInvoiceDraftRef.current = true;
      saveInvoiceDraftToSession({
        invoice: hydratedInv,
        ltkSourceSignature: resolvedInv.ltkSourceSignature,
        updatedAt: new Date().toISOString(),
      });
      setSyncBanner(
        `Draft Invoice LTK (${parsed.accountName} · ${parsed.items.length} item) berhasil dimuat dari Daily Sheet.`
      );
      setTimeout(() => setSyncBanner(null), 4000);
    } else if (resolvedInv.source === 'session_draft') {
      setInvoice(resolvedInv.draft.invoice);
      ltkSourceSignatureRef.current = resolvedInv.draft.ltkSourceSignature;
      hasRestoredInvoiceDraftRef.current = true;
    } else if (sourceParam === 'ltk') {
      setInvoice((prev) => ({ ...prev, currency: 'IDR' }));
      setLtkPickerOpen(true);
    }

    if (!isInvoiceOnlyMode) {
      const savedPayslip = loadPayslipDraftFromSession();
      if (savedPayslip) {
        isPayslipDirtyRef.current = true;
        isCityDateDirtyRef.current = true;
        hasRestoredPayslipDraftRef.current = true;
        setActivePresetId(savedPayslip.activePresetId ?? null);
        setForm(savedPayslip.form);
        setPayslipItems(savedPayslip.payslipItems);
        setRecipientBankInfo(savedPayslip.recipientBankInfo || '');
        if (savedPayslip.slipCityDate) {
          setSlipCityDate(savedPayslip.slipCityDate);
        }
      }
    }

    draftHydratedRef.current = true;
  }, [ensureModuleLoaded, isInvoiceOnlyMode, activeStudioId]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    saveInvoiceDraftToSession({
      invoice,
      ltkSourceSignature: ltkSourceSignatureRef.current,
      updatedAt: new Date().toISOString(),
    });
  }, [invoice]);

  useEffect(() => {
    if (!draftHydratedRef.current || isInvoiceOnlyMode) return;
    savePayslipDraftToSession({
      studioId: activeStudioId,
      period: activeMonth,
      activePresetId,
      form,
      payslipItems,
      recipientBankInfo,
      slipCityDate,
      updatedAt: new Date().toISOString(),
    });
  }, [
    isInvoiceOnlyMode,
    activeStudioId,
    activeMonth,
    activePresetId,
    form,
    payslipItems,
    recipientBankInfo,
    slipCityDate,
  ]);

  // Ensure daily sheet rows are hydrated whenever LTK picker is opened
  useEffect(() => {
    if (!ltkPickerOpen) return;
    void ensureModuleLoaded('daily');
  }, [ltkPickerOpen, ensureModuleLoaded]);

  useEffect(() => {
    // STRICT RBAC: Never fetch studio staff, HR talents, or payroll database in Tier 4 Invoice-Only Mode.
    if (isInvoiceOnlyMode) {
      setStudioStaffUsers([]);
      setStudioTalents([]);
      setStudioPayrollDb(null);
      return;
    }
    const reqSeq = ++studioFetchSeqRef.current;
    let cancelled = false;
    if (
      prevStudioForCityDateRef.current !== null &&
      prevStudioForCityDateRef.current !== activeStudioId
    ) {
      isCityDateDirtyRef.current = false;
    }
    prevStudioForCityDateRef.current = activeStudioId;
    const slug = STUDIO_ID_TO_SLUG[activeStudioId];
    if (!slug) return;
    const payrollKey = normalizePayrollStudioKey(slug);
    const payrollUrl = `/api/payroll-database?studioId=${encodeURIComponent(payrollKey)}`;

    // Instant Stale-While-Revalidate seed so studio switches update templates & signatures immediately
    const cachedPayroll = getCachedJson<{
      ok?: boolean;
      database?: StudioPayrollDatabase;
    }>(payrollUrl);
    const immediateDb =
      cachedPayroll?.ok && cachedPayroll.database
        ? cachedPayroll.database
        : getDefaultStudioPayrollDatabase(payrollKey);
    setStudioPayrollDb(immediateDb);
    if (!isCityDateDirtyRef.current) {
      setSlipCityDate(
        `${immediateDb.studioCity || 'Magelang'}, ${formatTodayIndonesianWibDate()}`
      );
    }

    Promise.all([
      fetchJsonCached<{ ok?: boolean; studioUsers?: StudioStaffOption[] }>(
        `/api/accounts?studioId=${encodeURIComponent(slug)}`
      ),
      fetchJsonCached<{
        ok?: boolean;
        talents?: Array<{
          id: string;
          full_name: string;
          role_label?: string;
          is_active?: boolean;
        }>;
      }>(`/api/hr/talents?studioId=${encodeURIComponent(slug)}&activeOnly=1`),
      fetchJsonCached<{
        ok?: boolean;
        database?: StudioPayrollDatabase;
      }>(payrollUrl),
    ]).then(([accJson, talentJson, payrollJson]) => {
      if (cancelled || reqSeq !== studioFetchSeqRef.current) return;
      if (accJson?.ok && Array.isArray(accJson.studioUsers)) {
        setStudioStaffUsers(
          accJson.studioUsers.filter((u) => isMemberOfStudio(u, slug))
        );
      }
      if (talentJson?.ok && Array.isArray(talentJson.talents)) {
        setStudioTalents(talentJson.talents);
      } else {
        setStudioTalents([]);
      }
      const loadedPayrollDb: StudioPayrollDatabase =
        payrollJson?.ok && payrollJson.database
          ? payrollJson.database
          : getDefaultStudioPayrollDatabase(payrollKey);
      setStudioPayrollDb(loadedPayrollDb);
      if (!isCityDateDirtyRef.current) {
        setSlipCityDate(
          `${loadedPayrollDb.studioCity || 'Magelang'}, ${formatTodayIndonesianWibDate()}`
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeStudioId, isInvoiceOnlyMode]);

  const payslipLogoUrl = getStudioLogoUrl(form.studio, store.studioProfiles);
  const payslipLogoSurface = getStudioLogoSurface(form.studio);
  const payslipStudioProfile = store.studioProfiles?.[form.studio];
  const payslipStudioNiche =
    payslipStudioProfile?.niche ||
    STUDIO_ROSTERS[form.studio as StudioId]?.niche ||
    'SANTHER UNIT';

  // Graviora LTK - Admin 1 invoices use the Synestra Studio logo.
  const invoiceLogoStudio =
    resolveLtkInvoiceLogoStudio(activeStudioId, {
      id: invoice.ltkAccountId,
      name: invoice.ltkAccountName,
    }) ?? activeStudioId;
  const invoiceLogoUrl = getStudioLogoUrl(invoiceLogoStudio, store.studioProfiles);
  const invoiceLogoSurface = getStudioLogoSurface(invoiceLogoStudio);
  // Studio name/niche follow the invoice brand (Synestra for Graviora LTK - Admin 1).
  const invoiceStudioProfile = store.studioProfiles?.[invoiceLogoStudio];
  const invoiceStudioNiche =
    invoiceStudioProfile?.niche ||
    STUDIO_ROSTERS[invoiceLogoStudio]?.niche ||
    'SANTHER UNIT';
  // Default sender name/email follow the brand; a custom-typed sender is kept as-is.
  const defaultSenderEmailFor = (studio: string) =>
    `billing@${studio.toLowerCase().replace(/[^a-z0-9]+/g, '')}.santer.local`;
  const isDefaultSenderStudio = (raw: string) => {
    const clean = raw.trim().toLowerCase();
    const st = activeStudioId.toLowerCase();
    return clean === '' || clean === st || clean === `${st} studio`;
  };
  const invoiceSenderStudioDisplay =
    invoiceLogoStudio !== activeStudioId && isDefaultSenderStudio(invoice.senderStudio)
      ? `${invoiceLogoStudio} Studio`
      : invoice.senderStudio;
  const invoiceSenderEmailDisplay =
    invoiceLogoStudio !== activeStudioId &&
    (invoice.senderEmail.trim() === '' ||
      invoice.senderEmail.trim().toLowerCase() === defaultSenderEmailFor(activeStudioId))
      ? defaultSenderEmailFor(invoiceLogoStudio)
      : invoice.senderEmail;

  const ffTeamPayrollPresets = useMemo(
    () =>
      isInvoiceOnlyMode
        ? []
        : extractFfTeamPayrollFromRecord(record, activeStudioId),
    [isInvoiceOnlyMode, record, activeStudioId]
  );

  // Merge active studio's FF personnel + live public.users studio personnel (strictly active studio ONLY)
  const studioStaffDirectory = useMemo(() => {
    if (isInvoiceOnlyMode) return [];
    const entries: Array<{
      id: string;
      name: string;
      role: string;
      ffPreset: FfTeamPayrollPreset | null;
    }> = [];

    for (const preset of ffTeamPayrollPresets) {
      entries.push({
        id: preset.id,
        name: preset.name,
        role: preset.role,
        ffPreset: preset,
      });
    }

    for (const user of studioStaffUsers) {
      const matchedFf = ffTeamPayrollPresets.find((p) =>
        namesMatchFuzzy(p.name, user.full_name)
      );
      if (matchedFf) {
        const idx = entries.findIndex((e) => e.id === matchedFf.id);
        if (idx >= 0 && entries[idx].role === 'Tim Studio' && user.role_label) {
          entries[idx] = { ...entries[idx], role: user.role_label };
        }
        continue;
      }
      entries.push({
        id: `user-${user.id}`,
        name: user.full_name,
        role: user.role_label || 'Tim Studio',
        ffPreset: null,
      });
    }

    for (const talent of studioTalents) {
      if (talent.is_active === false || !talent.full_name?.trim()) continue;
      const alreadyIncluded = entries.some((e) =>
        namesMatchFuzzy(e.name, talent.full_name)
      );
      if (alreadyIncluded) continue;
      entries.push({
        id: `talent-${talent.id}`,
        name: talent.full_name.trim(),
        role: talent.role_label?.trim() || 'Artist / Talent',
        ffPreset: null,
      });
    }

    return entries;
  }, [isInvoiceOnlyMode, ffTeamPayrollPresets, studioStaffUsers, studioTalents]);

  // Keep Slip Gaji & Invoice synced on context change while preserving active user edits & restored sessionStorage drafts
  useEffect(() => {
    const contextKey = `${activeStudioId}::${activeMonth}::${activePeriodKey}`;
    const prevContext = lastHydratedContextKeyRef.current;
    const isInitialContext = prevContext === null;
    const isContextChanged = prevContext !== contextKey;
    if (isContextChanged) {
      lastHydratedContextKeyRef.current = contextKey;
      if (!isInitialContext || !hasRestoredPayslipDraftRef.current) {
        isPayslipDirtyRef.current = false;
      }
      if (!isInitialContext || !hasRestoredInvoiceDraftRef.current) {
        setInvoice((prev) => ({
          ...prev,
          senderStudio: `${activeStudioId} Studio`,
          senderEmail: `billing@${activeStudioId
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '')}.santer.local`,
        }));
      }
    }

    if (isInvoiceOnlyMode) return;
    if (hasRestoredPayslipDraftRef.current && isInitialContext) return;
    if (isPayslipDirtyRef.current && (!isContextChanged || isInitialContext)) return;

    const firstFf = ffTeamPayrollPresets[0] ?? null;
    const firstDir = studioStaffDirectory[0] ?? null;

    if (firstFf) {
      setActivePresetId(firstFf.id);
      setForm({
        name: firstFf.name,
        role: firstFf.role,
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(firstFf.items.map((it) => ({ ...it })));
      setFfSyncedAtLabel(`${activeMonth} · FF (${ffTeamPayrollPresets.length} staf)`);
    } else if (firstDir) {
      setActivePresetId(firstDir.id);
      setForm({
        name: firstDir.name,
        role: firstDir.role,
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(buildStandardPayslipItems({}));
      setFfSyncedAtLabel(null);
    } else {
      setActivePresetId(null);
      setForm({
        name: '',
        role: '',
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(buildStandardPayslipItems({}));
      setFfSyncedAtLabel(null);
    }
  }, [isInvoiceOnlyMode, activeStudioId, activeMonth, activePeriodKey, ffTeamPayrollPresets, studioStaffDirectory]);

  const payrollDbTimInti = useMemo(
    () =>
      (studioPayrollDb?.members ?? []).filter(
        (m) => m.isActive !== false && !isPendampingStatus(m.status)
      ),
    [studioPayrollDb]
  );

  const payrollDbPendamping = useMemo(
    () =>
      (studioPayrollDb?.members ?? []).filter(
        (m) => m.isActive !== false && isPendampingStatus(m.status)
      ),
    [studioPayrollDb]
  );

  const handleSelectPayrollDbMember = useCallback(
    (member: PayrollMemberRow) => {
      const baseLabel = resolveSalaryBaseLabel(member.status);
      const shuAmount = findMemberMatchingShuAmountIdr(studioPayrollDb, member);

      const nextItems: PayslipLineItem[] = [
        {
          id: 'gaji-pokok',
          label: baseLabel,
          amount: safeIDR(member.baseSalaryIdr),
          type: 'earning',
          enabled: member.baseSalaryIdr > 0,
        },
        {
          id: 'bonus',
          label: 'Bonus',
          amount: safeIDR(member.bonusIdr),
          type: 'earning',
          enabled: member.bonusIdr > 0,
        },
        {
          id: 'komisi',
          label: 'Komisi',
          amount: safeIDR(member.commissionIdr),
          type: 'earning',
          enabled: member.commissionIdr > 0,
        },
        {
          id: 'lembur',
          label: 'Lembur',
          amount: safeIDR(member.overtimeIdr),
          type: 'earning',
          enabled: member.overtimeIdr > 0,
        },
        {
          id: 'shu',
          label: 'SHU',
          amount: safeIDR(shuAmount),
          type: 'earning',
          enabled: shuAmount > 0,
        },
      ];

      const allowanceSpecs: Array<{ id: string; label: string; amount: number }> = [
        { id: 'tunj-kos', label: 'Tunjangan Kos', amount: safeIDR(member.allowanceKosIdr) },
        { id: 'tunj-makan', label: 'Tunjangan Makan Siang', amount: safeIDR(member.allowanceLunchIdr) },
        { id: 'tunj-komunikasi', label: 'Tunjangan Komunikasi', amount: safeIDR(member.allowanceCommIdr) },
        { id: 'tunj-transport', label: 'Tunjangan Laundry / Transport', amount: safeIDR(member.allowanceTransportIdr) },
        { id: 'tunj-kesehatan', label: 'Tunjangan Kesehatan', amount: safeIDR(member.allowanceHealthIdr) },
        { id: 'tunj-beras', label: 'Tunjangan Beras 2,5kg', amount: safeIDR(member.allowanceRiceIdr) },
      ];

      for (const al of allowanceSpecs) {
        if (al.amount > 0) {
          nextItems.push({
            id: al.id,
            label: al.label,
            amount: al.amount,
            type: 'earning',
            enabled: true,
            isCustom: true,
          });
        }
      }

      // Preserve standard toggleable Deduction row (OFF by default, editable anytime)
      nextItems.push({
        id: 'deduksi-subsidi',
        label: 'Potongan / Subsidi / Deduksi',
        amount: 0,
        type: 'deduction',
        enabled: false,
      });

      const bankText = [
        member.bankAccount?.trim(),
        member.bankHolder?.trim() ? `a/n ${member.bankHolder.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      setActivePresetId(`db-${member.id}`);
      isPayslipDirtyRef.current = false;
      setForm({
        name: member.name,
        role: member.role ? `${member.role} (${member.status})` : member.status,
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(nextItems);
      setRecipientBankInfo(bankText);
      setRecipientSignatureUrl(
        member.signatureUrl || resolveDefaultSignatureUrl(member.name)
      );
      setFfSyncedAtLabel(`Database Gaji & SHU · ${member.status}`);

      const totalNet = calculatePayslipSummary(nextItems).takeHomePayIdr;
      setSyncBanner(
        `Template ${member.name} (${member.status}) dimuat dari Database Gaji & SHU — Take Home Pay ${formatIDR(totalNet)}`
      );
      setTimeout(() => setSyncBanner(null), 3500);
    },
    [studioPayrollDb, activeStudioId, activeMonth]
  );

  const resolvedKoordinatorName =
    studioPayrollDb?.koordinatorName?.trim() ||
    record.coordinator ||
    'Koordinator Studio';
  const resolvedKoordinatorSigUrl =
    studioPayrollDb?.koordinatorSignatureUrl ||
    resolveDefaultSignatureUrl(resolvedKoordinatorName);
  const resolvedFinancePicName =
    studioPayrollDb?.financePicName?.trim() || 'Tim Keuangan';
  const resolvedFinancePicSigUrl =
    studioPayrollDb?.financePicSignatureUrl ||
    resolveDefaultSignatureUrl(resolvedFinancePicName);
  const resolvedRecipientSigUrl = useMemo(() => {
    if (recipientSignatureUrl) return recipientSignatureUrl;
    const matchedDbMember = (studioPayrollDb?.members ?? []).find(
      (m) => m.name.trim().toLowerCase() === form.name.trim().toLowerCase()
    );
    if (matchedDbMember?.signatureUrl) return matchedDbMember.signatureUrl;
    return resolveDefaultSignatureUrl(form.name);
  }, [recipientSignatureUrl, studioPayrollDb, form.name]);

  const handleLoadFfTeamMember = useCallback(
    (preset: FfTeamPayrollPreset) => {
      isPayslipDirtyRef.current = false;
      setActivePresetId(preset.id);
      setForm({
        name: preset.name,
        role: preset.role,
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(preset.items.map((it) => ({ ...it })));
      setRecipientSignatureUrl(null);
      setRecipientBankInfo('');
      setFfSyncedAtLabel(`${activeMonth} · FF Sync`);
      setSyncBanner(
        `Komponen FF ${preset.name} (${activeStudioId}) disinkronkan — Total ${formatIDR(preset.totalNet)}`
      );
      setTimeout(() => setSyncBanner(null), 3500);
    },
    [activeStudioId, activeMonth]
  );

  const handleSelectStudioStaffMember = useCallback(
    (member: {
      id: string;
      name: string;
      role: string;
      ffPreset: FfTeamPayrollPreset | null;
    }) => {
      if (member.ffPreset) {
        handleLoadFfTeamMember(member.ffPreset);
        return;
      }
      isPayslipDirtyRef.current = false;
      setActivePresetId(member.id);
      setForm({
        name: member.name,
        role: member.role,
        studio: activeStudioId,
        period: activeMonth,
      });
      setPayslipItems(buildStandardPayslipItems({}));
      setFfSyncedAtLabel(null);
    },
    [activeStudioId, activeMonth, handleLoadFfTeamMember]
  );

  const handleSyncActiveFromFf = useCallback(() => {
    const matched =
      ffTeamPayrollPresets.find((p) => namesMatchFuzzy(p.name, form.name)) ??
      ffTeamPayrollPresets[0] ??
      null;
    if (!matched) {
      setSyncBanner(
        `Belum ada pos gaji/honor di Financial Forecasting ${activeStudioId} (${activeMonth}).`
      );
      setTimeout(() => setSyncBanner(null), 3500);
      return;
    }
    handleLoadFfTeamMember(matched);
  }, [ffTeamPayrollPresets, form.name, activeStudioId, activeMonth, handleLoadFfTeamMember]);

  const inboxEntries = useMemo(
    () => store.inboxEntries[activeStudioId] ?? [],
    [store.inboxEntries, activeStudioId]
  );
  const orderEntries = useMemo(
    () => store.orderEntries[activeStudioId] ?? [],
    [store.orderEntries, activeStudioId]
  );
  const adminTargets = useMemo(
    () => store.adminPerformance[activeStudioId] ?? [],
    [store.adminPerformance, activeStudioId]
  );
  const artistTargets = useMemo(
    () => store.artistPerformance[activeStudioId] ?? [],
    [store.artistPerformance, activeStudioId]
  );

  // Scoped LTK Daily Sheet rows (Tier 1-3: all LTK accounts in active studio; Tier 4: assigned LTK accounts only)
  const resolvedLtkPickerAccountId =
    ltkPickerAccountId !== 'ALL' && accessibleLtkAccountIds.has(ltkPickerAccountId)
      ? ltkPickerAccountId
      : accessibleLtkAccounts.length === 1
        ? accessibleLtkAccounts[0].id
        : 'ALL';

  const scopedLtkInboxRows = useMemo(
    () =>
      inboxEntries.filter(
        (inb) =>
          accessibleLtkAccountIds.has(inb.accountId) &&
          (resolvedLtkPickerAccountId === 'ALL' ||
            inb.accountId === resolvedLtkPickerAccountId)
      ),
    [inboxEntries, accessibleLtkAccountIds, resolvedLtkPickerAccountId]
  );

  const scopedLtkOrderRows = useMemo(
    () =>
      orderEntries.filter(
        (ord) =>
          accessibleLtkAccountIds.has(ord.accountId) &&
          (resolvedLtkPickerAccountId === 'ALL' ||
            ord.accountId === resolvedLtkPickerAccountId)
      ),
    [orderEntries, accessibleLtkAccountIds, resolvedLtkPickerAccountId]
  );

  const ltkAvailableClients = useMemo(() => {
    const names = new Map<string, string>();
    for (const row of scopedLtkInboxRows) {
      const clean = (row.clientName ?? '').trim();
      if (clean && !names.has(clean.toLowerCase())) {
        names.set(clean.toLowerCase(), clean);
      }
    }
    for (const row of scopedLtkOrderRows) {
      const clean = (row.clientName ?? '').trim();
      if (clean && !names.has(clean.toLowerCase())) {
        names.set(clean.toLowerCase(), clean);
      }
    }
    return Array.from(names.values());
  }, [scopedLtkInboxRows, scopedLtkOrderRows]);

  const filteredLtkInboxRows = useMemo(() => {
    let rows = scopedLtkInboxRows;
    if (ltkPickerClientFilter !== 'ALL') {
      const target = ltkPickerClientFilter.toLowerCase();
      rows = rows.filter(
        (r) => (r.clientName ?? '').trim().toLowerCase() === target
      );
    }
    if (ltkPickerUnpaidOnly) {
      rows = rows.filter((r) => !resolveLtkRowTransferred(r));
    }
    return rows;
  }, [scopedLtkInboxRows, ltkPickerClientFilter, ltkPickerUnpaidOnly]);

  const filteredLtkOrderRows = useMemo(() => {
    let rows = scopedLtkOrderRows;
    if (ltkPickerClientFilter !== 'ALL') {
      const target = ltkPickerClientFilter.toLowerCase();
      rows = rows.filter(
        (r) => (r.clientName ?? '').trim().toLowerCase() === target
      );
    }
    if (ltkPickerUnpaidOnly) {
      rows = rows.filter((r) => !resolveLtkRowTransferred(r));
    }
    return rows;
  }, [scopedLtkOrderRows, ltkPickerClientFilter, ltkPickerUnpaidOnly]);

  const handleToggleLtkRow = useCallback((rowKey: string) => {
    setSelectedLtkRowKeys((prev) =>
      prev.includes(rowKey)
        ? prev.filter((k) => k !== rowKey)
        : [...prev, rowKey]
    );
  }, []);

  const handleTogglePartialOrder = useCallback((orderId: string) => {
    setPartialOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId]
    );
  }, []);

  const handleSelectAllForClient = useCallback(
    (clientName: string) => {
      const target = clientName.trim().toLowerCase();
      if (!target) return;
      const matchedKeys: string[] = [];
      for (const inb of scopedLtkInboxRows) {
        if ((inb.clientName ?? '').trim().toLowerCase() === target) {
          matchedKeys.push(`inbox:${inb.id}`);
        }
      }
      for (const ord of scopedLtkOrderRows) {
        if ((ord.clientName ?? '').trim().toLowerCase() === target) {
          matchedKeys.push(`order:${ord.id}`);
        }
      }
      setLtkPickerClientFilter(clientName);
      setSelectedLtkRowKeys((prev) =>
        Array.from(new Set([...prev, ...matchedKeys]))
      );
    },
    [scopedLtkInboxRows, scopedLtkOrderRows]
  );

  const handleApplySelectedLtkRows = useCallback(() => {
    if (selectedLtkRowKeys.length === 0) return;
    const keySet = new Set(selectedLtkRowKeys);
    const partialSet = new Set(partialOrderIds);
    const rows: LtkDailyRowInput[] = [];
    let primaryAccountId: string | undefined;

    for (const inb of scopedLtkInboxRows) {
      if (!keySet.has(`inbox:${inb.id}`)) continue;
      if (!primaryAccountId) primaryAccountId = inb.accountId;
      rows.push({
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
      });
    }

    for (const ord of scopedLtkOrderRows) {
      if (!keySet.has(`order:${ord.id}`)) continue;
      if (!primaryAccountId) primaryAccountId = ord.accountId;
      rows.push({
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
        usePartialAmount: partialSet.has(ord.id),
        status: ord.status,
        paymentMethod: ord.paymentMethod,
      });
    }

    if (rows.length === 0) return;
    const matchedAccount =
      accessibleLtkAccounts.find((a) => a.id === primaryAccountId) ??
      accessibleLtkAccounts[0];
    const cleanAccName = (matchedAccount?.name ?? 'LTK').split('/')[0]?.trim() || 'LTK';

    const draftCurrency: 'USD' | 'IDR' =
      invoice.currency === 'USD' ? 'USD' : 'IDR';
    const draft = buildInvoiceDraftFromDailyRows({
      studioId: activeStudioId,
      accountId: matchedAccount?.id,
      accountName: cleanAccName,
      periodKey: activePeriodKey || activeMonth,
      fxRate,
      currency: draftCurrency,
      rows,
    });

    setInvoice((prev) => ({
      ...prev,
      ltkAccountId: matchedAccount?.id,
      ltkAccountName: matchedAccount?.name ?? cleanAccName,
      currency: draft.currency,
      recipientCustom: draft.recipientName || prev.recipientCustom,
      projectName: draft.projectRef || prev.projectName,
      invoiceDate: draft.invoiceDate || prev.invoiceDate,
      dueDate: draft.dueDate || prev.dueDate,
      items: draft.items.map((it) => ({
        id: it.id,
        description: it.description,
        briefName: it.briefName,
        qty: it.qty,
        unitPrice: it.unitPrice,
      })),
    }));
    setLtkPickerOpen(false);
    setSelectedLtkRowKeys([]);
    setSyncBanner(
      `${draft.items.length} baris Daily Sheet LTK (${cleanAccName}) dimasukkan ke Invoice (${draft.currency}).`
    );
    setTimeout(() => setSyncBanner(null), 4000);
  }, [
    selectedLtkRowKeys,
    partialOrderIds,
    scopedLtkInboxRows,
    scopedLtkOrderRows,
    accessibleLtkAccounts,
    activeStudioId,
    activePeriodKey,
    activeMonth,
    fxRate,
    invoice.currency,
  ]);

  const handleChangeInvoiceCurrency = useCallback(
    (nextCurrency: 'USD' | 'IDR') => {
      setInvoice((prev) => {
        if (prev.currency === nextCurrency) return prev;
        return {
          ...prev,
          currency: nextCurrency,
          items: prev.items.map((item) => ({
            ...item,
            unitPrice: convertInvoiceUnitPrice(
              Number(item.unitPrice) || 0,
              prev.currency,
              nextCurrency,
              fxRate
            ),
          })),
        };
      });
    },
    [fxRate]
  );

  const perfSummary = useMemo(
    () =>
      isInvoiceOnlyMode
        ? {
            adminRows: [],
            artistRows: [],
            totalAdminBonusIDR: 0,
            totalArtistBonusIDR: 0,
          }
        : computeZeroRefPerformance({
            record,
            orderEntries,
            adminTargets,
            artistTargets,
            fxRate,
          }),
    [isInvoiceOnlyMode, record, orderEntries, adminTargets, artistTargets, fxRate]
  );

  const studioOutsourceEntries = useMemo(
    () => store.outsourceEntries[activeStudioId] ?? [],
    [store.outsourceEntries, activeStudioId]
  );

  const enabledPayslipItems = useMemo(
    () => payslipItems.filter((item) => item.enabled),
    [payslipItems]
  );

  const payslipSummary = useMemo(
    () => calculatePayslipSummary(payslipItems),
    [payslipItems]
  );

  const totalEarnings = payslipSummary.totalEarningsIdr;
  const totalDeductions = payslipSummary.totalDeductionsIdr;
  const netPay = payslipSummary.takeHomePayIdr;

  const invoiceSubtotal = useMemo(
    () =>
      invoice.items.reduce(
        (acc, item) => acc + (Number(item.qty) || 0) * (Number(item.unitPrice) || 0),
        0
      ),
    [invoice.items]
  );

  const invoiceTax = useMemo(
    () => (invoiceSubtotal * (Number(invoice.taxPercent) || 0)) / 100,
    [invoiceSubtotal, invoice.taxPercent]
  );

  const invoiceTotal = invoiceSubtotal + invoiceTax;

  const activeDurationDays = useMemo(
    () => diffDaysIso(invoice.invoiceDate, invoice.dueDate),
    [invoice.invoiceDate, invoice.dueDate]
  );

  const recipientMonogram = useMemo(() => {
    return (
      invoice.recipientCustom
        .trim()
        .split(/\s+/)
        .map((w) => w[0] ?? '')
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'CL'
    );
  }, [invoice.recipientCustom]);

  const slipReference = useMemo(() => {
    const cleanName =
      form.name
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6) || 'STAFF';
    const cleanPeriod =
      form.period
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6) || 'PERIOD';
    return `SW-SLIP-${cleanPeriod}-${cleanName}`;
  }, [form.name, form.period]);

  const handleTogglePayslipItem = useCallback((id: string) => {
    isPayslipDirtyRef.current = true;
    setPayslipItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, enabled: !item.enabled } : item
      )
    );
  }, []);

  const handleUpdatePayslipItemLabel = useCallback(
    (id: string, label: string) => {
      isPayslipDirtyRef.current = true;
      setPayslipItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, label } : item))
      );
    },
    []
  );

  const handleUpdatePayslipItemAmount = useCallback(
    (id: string, rawValue: string) => {
      isPayslipDirtyRef.current = true;
      const parsed = parseNominal(rawValue);
      setPayslipItems((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          // Auto-enable when entering a positive amount on an inactive zero row
          const nextEnabled =
            !item.enabled && item.amount === 0 && parsed > 0
              ? true
              : item.enabled;
          return { ...item, amount: parsed, enabled: nextEnabled };
        })
      );
    },
    []
  );

  const handleTogglePayslipItemType = useCallback((id: string) => {
    isPayslipDirtyRef.current = true;
    setPayslipItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              type: item.type === 'earning' ? 'deduction' : 'earning',
            }
          : item
      )
    );
  }, []);

  const { isBusy: isAddingPayslipItem, runLocked: runPayslipAddLocked } =
    useSubmitLock();

  const handleAddCustomPayslipItem = useCallback(() => {
    void runPayslipAddLocked(
      () => {
        isPayslipDirtyRef.current = true;
        setPayslipItems((prev) => {
          const customItem: PayslipLineItem = {
            id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: 'Komponen Tambahan',
            amount: 0,
            type: 'earning',
            enabled: true,
            isCustom: true,
          };
          const dedIdx = prev.findIndex((i) => i.type === 'deduction');
          if (dedIdx === -1) return [...prev, customItem];
          return [...prev.slice(0, dedIdx), customItem, ...prev.slice(dedIdx)];
        });
      },
      { minLockMs: 220 }
    );
  }, [runPayslipAddLocked]);

  const handleDeletePayslipItem = useCallback((id: string) => {
    isPayslipDirtyRef.current = true;
    setPayslipItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleReset = useCallback(() => {
    if (effectiveTab === 'payslip' && !isInvoiceOnlyMode) {
      clearPayslipDraftFromSession();
      hasRestoredPayslipDraftRef.current = false;
      isPayslipDirtyRef.current = false;
      isCityDateDirtyRef.current = false;
      const firstFf = ffTeamPayrollPresets[0] ?? null;
      if (firstFf) {
        handleLoadFfTeamMember(firstFf);
      } else {
        const firstDir = studioStaffDirectory[0] ?? null;
        setActivePresetId(firstDir?.id ?? null);
        setForm({
          name: firstDir?.name ?? '',
          role: firstDir?.role ?? '',
          studio: activeStudioId,
          period: activeMonth,
        });
        setPayslipItems(buildStandardPayslipItems({}));
      }
    } else {
      clearInvoiceDraftFromSession();
      hasRestoredInvoiceDraftRef.current = false;
      ltkSourceSignatureRef.current = undefined;
      setInvoice({
        ...DEFAULT_INVOICE,
        senderStudio: `${activeStudioId} Studio`,
        senderEmail: `billing@${activeStudioId
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '')}.santer.local`,
      });
    }
  }, [
    effectiveTab,
    isInvoiceOnlyMode,
    ffTeamPayrollPresets,
    studioStaffDirectory,
    activeStudioId,
    activeMonth,
    handleLoadFfTeamMember,
  ]);

  const handleLoadFromPerformance = useCallback(
    (
      personName: string,
      roleLabel: string,
      bonusIDR: number,
      baseSalaryIDR: number
    ) => {
      const matchedFf = ffTeamPayrollPresets.find((p) =>
        namesMatchFuzzy(p.name, personName)
      );

      setActivePresetId(matchedFf ? matchedFf.id : null);
      isPayslipDirtyRef.current = false;
      setForm({
        name: matchedFf?.name || personName,
        role: matchedFf?.role || roleLabel,
        studio: activeStudioId,
        period: activeMonth,
      });

      if (matchedFf) {
        const merged = matchedFf.items.map((item) => {
          if (item.id === 'komisi' && item.amount === 0 && bonusIDR > 0) {
            return { ...item, amount: safeIDR(bonusIDR), enabled: true };
          }
          return { ...item };
        });
        setPayslipItems(merged);
        const total = calculatePayslipSummary(merged).takeHomePayIdr;
        setSyncBanner(
          `FF & Komisi ${matchedFf.name} (${activeStudioId}) dimuat otomatis — Total ${formatIDR(total)}`
        );
      } else {
        setPayslipItems(
          buildStandardPayslipItems({
            gajiPokok: safeIDR(baseSalaryIDR),
            komisi: safeIDR(bonusIDR),
          })
        );
        setSyncBanner(
          `Komisi ${personName} (${formatIDR(bonusIDR)}) dimuat dari Performa Zero #REF! (${activeStudioId})`
        );
      }
      setTimeout(() => setSyncBanner(null), 3500);
    },
    [activeStudioId, activeMonth, ffTeamPayrollPresets]
  );

  const handleAddInvoiceItem = useCallback(() => {
    void runPayslipAddLocked(
      () => {
        setInvoice((prev) => ({
          ...prev,
          items: [
            ...prev.items,
            {
              id: `inv-item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              description: '',
              briefName: '',
              qty: 1,
              unitPrice: 0,
            },
          ],
        }));
      },
      { minLockMs: 220 }
    );
  }, [runPayslipAddLocked]);

  const handleUpdateInvoiceItem = useCallback(
    (id: string, patch: Partial<InvoiceLineItem>) => {
      setInvoice((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === id ? { ...item, ...patch } : item
        ),
      }));
    },
    []
  );

  const handleRemoveInvoiceItem = useCallback((id: string) => {
    setInvoice((prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.id !== id),
    }));
  }, []);

  const handleImportOutsourceToInvoice = useCallback(() => {
    if (studioOutsourceEntries.length === 0) return;
    const mapped: InvoiceLineItem[] = studioOutsourceEntries.map(
      (entry: OutsourceEntry, idx: number) => ({
        id: `inv-out-${entry.id}-${idx}`,
        description: `${entry.product} (${entry.freelancerName})`,
        briefName: `Klien: ${entry.clientName} · ${entry.platform}`,
        qty: 1,
        unitPrice:
          invoice.currency === 'IDR'
            ? safeIDR(entry.dealFeeIDR)
            : safeUSD(entry.realValueUSD),
      })
    );
    setInvoice((prev) => ({
      ...prev,
      senderStudio: activeStudioId,
      items: mapped,
    }));
    setSyncBanner(
      `${mapped.length} baris Lempar Kerjaan dari ${activeStudioId} diimpor ke Service List.`
    );
    setTimeout(() => setSyncBanner(null), 3500);
  }, [studioOutsourceEntries, invoice.currency, activeStudioId]);

  const handleExportCSV = useCallback(() => {
    if (effectiveTab === 'payslip' && !isInvoiceOnlyMode) {
      const activeComponentHeaders = enabledPayslipItems.map(
        (i) => `"${i.label.replace(/"/g, '""')} (${i.type === 'deduction' ? 'Deduksi' : 'Penerimaan'})"`
      );
      const headers = [
        'Referensi Slip',
        'Nama Lengkap',
        'Jabatan / Role',
        'Unit Studio',
        'Periode Gaji',
        ...activeComponentHeaders,
        'Total Penerimaan (IDR)',
        'Total Deduksi (IDR)',
        'Take Home Pay (IDR)',
      ];
      const row = [
        `"${slipReference}"`,
        `"${form.name.replace(/"/g, '""')}"`,
        `"${form.role.replace(/"/g, '""')}"`,
        `"${form.studio.replace(/"/g, '""')}"`,
        `"${form.period.replace(/"/g, '""')}"`,
        ...enabledPayslipItems.map((i) =>
          i.type === 'deduction' ? -safeIDR(i.amount) : safeIDR(i.amount)
        ),
        totalEarnings,
        totalDeductions,
        netPay,
      ];
      const csvContent = '\uFEFF' + headers.join(',') + '\n' + row.join(',');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `slip-gaji-${Date.now()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      clearPayslipDraftFromSession();
      hasRestoredPayslipDraftRef.current = false;
    } else {
      const headers = [
        'No Invoice',
        'Studio Pengirim',
        'Kepada (Bill To)',
        'Issue Date',
        'Due Date',
        'Description',
        'Brief',
        'Qty',
        `Price (${invoice.currency})`,
        `Total (${invoice.currency})`,
      ];
      const rows = invoice.items.map((item) => [
        `"${invoice.invoiceNumber}"`,
        `"${invoiceSenderStudioDisplay}"`,
        `"${invoice.recipientCustom}"`,
        `"${invoice.invoiceDate}"`,
        `"${invoice.dueDate}"`,
        `"${item.description.replace(/"/g, '""')}"`,
        `"${item.briefName.replace(/"/g, '""')}"`,
        item.qty,
        item.unitPrice,
        item.qty * item.unitPrice,
      ]);
      const csvContent =
        '\uFEFF' +
        headers.join(',') +
        '\n' +
        rows.map((r) => r.join(',')).join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `invoice-${invoice.invoiceNumber}-${Date.now()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      clearInvoiceDraftFromSession();
      hasRestoredInvoiceDraftRef.current = false;
      ltkSourceSignatureRef.current = undefined;
    }
  }, [
    effectiveTab,
    isInvoiceOnlyMode,
    form,
    slipReference,
    enabledPayslipItems,
    totalEarnings,
    totalDeductions,
    netPay,
    invoice,
    invoiceSenderStudioDisplay,
  ]);

  const handleDownloadPNG = useCallback(async () => {
    const targetRef =
      effectiveTab === 'payslip' && !isInvoiceOnlyMode
        ? payslipRef.current
        : invoiceRef.current;
    if (!targetRef) return;
    try {
      setExportingType('png');
      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(targetRef, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#FFFFFF',
      });
      const link = document.createElement('a');
      link.download =
        effectiveTab === 'payslip' && !isInvoiceOnlyMode
          ? `slip-gaji-${form.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`
          : `invoice-${invoice.invoiceNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      link.href = dataUrl;
      link.click();
      if (effectiveTab === 'payslip' && !isInvoiceOnlyMode) {
        clearPayslipDraftFromSession();
        hasRestoredPayslipDraftRef.current = false;
      } else {
        clearInvoiceDraftFromSession();
        hasRestoredInvoiceDraftRef.current = false;
        ltkSourceSignatureRef.current = undefined;
      }
    } catch (error) {
      console.error('Gagal mengunduh PNG:', error);
    } finally {
      setExportingType(null);
    }
  }, [effectiveTab, isInvoiceOnlyMode, form.name, invoice.invoiceNumber]);

  const handleDownloadPDF = useCallback(async () => {
    const targetRef =
      effectiveTab === 'payslip' && !isInvoiceOnlyMode
        ? payslipRef.current
        : invoiceRef.current;
    if (!targetRef) return;
    try {
      setExportingType('pdf');
      const [{ toPng }, { jsPDF }] = await Promise.all([
        import('html-to-image'),
        import('jspdf'),
      ]);
      const dataUrl = await toPng(targetRef, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#FFFFFF',
      });
      const rect = targetRef.getBoundingClientRect();
      const pdfWidth = 210;
      const pdfHeight = (rect.height * pdfWidth) / rect.width;
      const pdf = new jsPDF({
        orientation: pdfWidth > pdfHeight ? 'landscape' : 'portrait',
        unit: 'mm',
        format: [pdfWidth, Math.max(pdfHeight + 20, 160)],
      });
      pdf.addImage(dataUrl, 'PNG', 10, 10, pdfWidth - 20, pdfHeight - 10);
      pdf.save(
        effectiveTab === 'payslip' && !isInvoiceOnlyMode
          ? `slip-gaji-${form.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`
          : `invoice-${invoice.invoiceNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`
      );
      if (effectiveTab === 'payslip' && !isInvoiceOnlyMode) {
        clearPayslipDraftFromSession();
        hasRestoredPayslipDraftRef.current = false;
      } else {
        clearInvoiceDraftFromSession();
        hasRestoredInvoiceDraftRef.current = false;
        ltkSourceSignatureRef.current = undefined;
      }
    } catch (error) {
      console.error('Gagal mengunduh PDF:', error);
    } finally {
      setExportingType(null);
    }
  }, [effectiveTab, isInvoiceOnlyMode, form.name, invoice.invoiceNumber]);

  const formatMoney = useCallback(
    (amount: number) =>
      invoice.currency === 'IDR' ? formatIDR(amount) : formatUSD(amount),
    [invoice.currency]
  );

  // Fail-closed: non-finance Tier 4 user with zero assigned LTK accounts sees nothing while redirecting.
  if (isBlockedTier4WithoutLtk) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center p-6 text-xs text-zinc-500 dark:text-zinc-400">
        Mengalihkan ke Daily Sheet...
      </div>
    );
  }

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="mx-auto max-w-[1600px] px-0 py-4 md:px-6 md:py-6 space-y-5 md:space-y-6">
        {/* Clean Glassy V2 Header */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              {isInvoiceOnlyMode ? 'Invoice LTK' : 'Mutasi Gaji & Invoice'}
            </h1>
            <span className="glass-pill inline-flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
              <span>{activeStudioId}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Rounded Pill Switcher — HIDDEN in Tier 4 Invoice-Only Mode (ZERO Slip Gaji tab) */}
            {!isInvoiceOnlyMode && (
              <div className="sw-tab-group">
                <button
                  type="button"
                  onClick={() => handleSelectTab('invoice')}
                  className={
                    effectiveTab === 'invoice'
                      ? 'glass-pill-active'
                      : 'sw-tab px-3.5 py-1.5 text-xs'
                  }
                >
                  Invoice Antar-Studio
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectTab('payslip')}
                  className={
                    effectiveTab === 'payslip'
                      ? 'glass-pill-active'
                      : 'sw-tab px-3.5 py-1.5 text-xs'
                  }
                >
                  Slip Gaji Tim
                </button>
              </div>
            )}

            <GlobalCommandSearchTrigger
              activeStudioId={activeStudioId}
              onSelectStudio={setActiveStudio}
              showMonthSelector
              onReset={handleReset}
              resetLabel="Reset Draft"
              exportConfig={{
                fileNamePrefix:
                  effectiveTab === 'payslip' && !isInvoiceOnlyMode
                    ? `slip-gaji-${form.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
                    : `invoice-${invoice.invoiceNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                docTitle:
                  effectiveTab === 'payslip' && !isInvoiceOnlyMode
                    ? `Slip Gaji — ${form.name}`
                    : `Invoice ${invoice.invoiceNumber}`,
                onExportCsv: handleExportCSV,
                onExportPng: handleDownloadPNG,
                onExportPdf: handleDownloadPDF,
                onExportDoc: handleExportCSV,
              }}
            />
          </div>
        </header>

        {syncBanner && (
          <div className="glass-card border-[#7CA982]/35 bg-[#7CA982]/10 flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-[#4E7A56] dark:text-[#5E9E7E]">
            <span className="h-2 w-2 rounded-full bg-[#7CA982]" />
            <span>{syncBanner}</span>
          </div>
        )}

        {effectiveTab === 'invoice' || isInvoiceOnlyMode ? (
          /* ============================================================================
             CREATE INVOICE — SPLIT LAYOUT
             ============================================================================ */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* LEFT COLUMN: GLASSY FORM CARDS */}
            <div className="lg:col-span-6 space-y-5">
              {/* CARD 1: General Information */}
              <div className="glass-card p-5 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-900/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-200">
                    <svg
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
                      <path d="M8 7h8" />
                      <path d="M8 11h8" />
                      <path d="M8 15h4" />
                    </svg>
                  </div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    General Information
                  </h2>
                </div>

                {/* Bill To — 100% Custom Free-Text Recipient Inputs */}
                <div className="space-y-3">
                  <div className="flex items-center gap-3 rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-white/50 dark:bg-zinc-800/50 px-3 py-2.5">
                    <UserAvatar
                      name={invoice.recipientCustom || recipientMonogram}
                      email={invoice.recipientEmail}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {invoice.recipientCustom || 'Penerima / Klien Custom'}
                      </div>
                      <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                        {invoice.recipientEmail || 'Isi manual nama & alamat penerima di bawah'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={LABEL_CLASS}>
                        Nama Penerima / Klien <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={invoice.recipientCustom}
                        onChange={(e) =>
                          setInvoice({ ...invoice, recipientCustom: e.target.value })
                        }
                        placeholder="Nama klien / partner / penerima..."
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Email / Alamat</label>
                      <input
                        type="text"
                        value={invoice.recipientEmail}
                        onChange={(e) =>
                          setInvoice({ ...invoice, recipientEmail: e.target.value })
                        }
                        placeholder="email@klien.com atau alamat singkat"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Invoice Number & Project / Referensi */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>
                      Invoice Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={invoice.invoiceNumber}
                      onChange={(e) =>
                        setInvoice({ ...invoice, invoiceNumber: e.target.value })
                      }
                      className={`${INPUT_CLASS} font-sans tracking-tight font-medium`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>
                      Project / Referensi
                    </label>
                    <input
                      type="text"
                      value={invoice.projectName}
                      onChange={(e) =>
                        setInvoice({ ...invoice, projectName: e.target.value })
                      }
                      placeholder="Nama project / nomor PO..."
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Issue Date & Due Date + Quick Pills */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>
                      Issue Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={invoice.invoiceDate}
                      onChange={(e) =>
                        setInvoice({ ...invoice, invoiceDate: e.target.value })
                      }
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>
                      Due Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={invoice.dueDate}
                      onChange={(e) =>
                        setInvoice({ ...invoice, dueDate: e.target.value })
                      }
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                    <div className="mt-2 flex items-center gap-1.5">
                      {[3, 7, 14, 30].map((days) => {
                        const isMatched = activeDurationDays === days;
                        return (
                          <button
                            key={days}
                            type="button"
                            onClick={() =>
                              setInvoice((prev) => ({
                                ...prev,
                                dueDate: addDaysIso(prev.invoiceDate, days),
                              }))
                            }
                            className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all ${
                              isMatched
                                ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
                                : 'bg-white/60 dark:bg-zinc-800/60 text-zinc-600 dark:text-zinc-300 border border-zinc-200/60 dark:border-white/[0.06] hover:text-zinc-900 dark:hover:text-white'
                            }`}
                          >
                            {days}d
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* CARD 2: Service List */}
              <div className="glass-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]">
                      <svg
                        className="h-4 w-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect width="8" height="4" x="8" y="2" rx="1" />
                        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                        <path d="M9 12h6" />
                        <path d="M9 16h6" />
                      </svg>
                    </div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Service List
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {accessibleLtkAccounts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setLtkPickerOpen((prev) => !prev)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          ltkPickerOpen
                            ? 'border-[#845E7D] bg-[#845E7D] text-white'
                            : 'border-[#845E7D]/35 bg-[#845E7D]/10 text-[#6D4764] dark:text-[#E5C9E0] hover:bg-[#845E7D] hover:text-white'
                        }`}
                      >
                        <svg
                          className="h-3.5 w-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M12 5v14" />
                          <path d="m19 12-7 7-7-7" />
                        </svg>
                        <span>
                          Tarik dari Daily Sheet (LTK)
                        </span>
                      </button>
                    )}

                    {!isInvoiceOnlyMode && (
                      <button
                        type="button"
                        onClick={handleImportOutsourceToInvoice}
                        className="glass-pill inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
                      >
                        <svg
                          className="h-3.5 w-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" x2="12" y1="3" y2="15" />
                        </svg>
                        <span>Import list ({studioOutsourceEntries.length})</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Collapsible LTK Daily Sheet Picker */}
                {ltkPickerOpen && accessibleLtkAccounts.length > 0 && (
                  <div className="rounded-2xl border border-[#845E7D]/25 bg-[#845E7D]/[0.05] dark:bg-[#845E7D]/[0.08] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          Tarik Baris Daily Sheet LTK ({activeMonth})
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Pilih 1 atau beberapa baris Inbox / Order LTK untuk langsung masuk ke Invoice.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLtkPickerOpen(false)}
                        className="rounded-full px-2 py-0.5 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                      >
                        Tutup &times;
                      </button>
                    </div>

                    {/* Account & Client Quick Filters */}
                    <div className="flex flex-wrap items-center gap-2">
                      {accessibleLtkAccounts.length > 1 && (
                        <select
                          aria-label="Filter Akun LTK"
                          value={resolvedLtkPickerAccountId}
                          onChange={(e) => {
                            setLtkPickerAccountId(e.target.value);
                            setLtkPickerClientFilter('ALL');
                          }}
                          className="h-8 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 text-xs text-zinc-800 dark:text-zinc-100"
                        >
                          <option value="ALL">Semua Akun LTK ({accessibleLtkAccounts.length})</option>
                          {accessibleLtkAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name.split('/')[0]?.trim() || acc.name}
                            </option>
                          ))}
                        </select>
                      )}

                      {ltkAvailableClients.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label="Filter Klien LTK"
                            value={ltkPickerClientFilter}
                            onChange={(e) => setLtkPickerClientFilter(e.target.value)}
                            className="h-8 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 text-xs text-zinc-800 dark:text-zinc-100"
                          >
                            <option value="ALL">Semua Klien ({ltkAvailableClients.length})</option>
                            {ltkAvailableClients.map((client) => (
                              <option key={client} value={client}>
                                {client}
                              </option>
                            ))}
                          </select>
                          {ltkPickerClientFilter !== 'ALL' && (
                            <button
                              type="button"
                              onClick={() => handleSelectAllForClient(ltkPickerClientFilter)}
                              className="h-8 rounded-full border border-[#845E7D]/35 bg-white/85 dark:bg-zinc-900/70 px-3 text-[11px] font-semibold text-[#6D4764] dark:text-[#E5C9E0] hover:bg-[#845E7D] hover:text-white transition-colors"
                            >
                              Pilih Semua Klien Ini
                            </button>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setLtkPickerUnpaidOnly((prev) => !prev)}
                        className={`h-8 rounded-full px-3 text-[11px] font-semibold border transition-colors ${
                          ltkPickerUnpaidOnly
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-300 hover:border-amber-500/40'
                        }`}
                      >
                        {ltkPickerUnpaidOnly ? '✓ Belum Bayar Saja' : 'Belum Bayar Saja'}
                      </button>
                    </div>

                    {/* Sub-tabs: Inbox Progress vs Order Progress */}
                    <div className="flex items-center gap-1.5 border-b border-zinc-200/60 dark:border-white/10 pb-2">
                      <button
                        type="button"
                        onClick={() => setLtkPickerTab('inbox')}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                          ltkPickerTab === 'inbox'
                            ? 'bg-[#845E7D] text-white'
                            : 'bg-white/70 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-300'
                        }`}
                      >
                        Inbox Progress ({filteredLtkInboxRows.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLtkPickerTab('order')}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                          ltkPickerTab === 'order'
                            ? 'bg-[#845E7D] text-white'
                            : 'bg-white/70 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-300'
                        }`}
                      >
                        Order Progress ({filteredLtkOrderRows.length})
                      </button>
                    </div>

                    {/* Row Selection List */}
                    <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                      {ltkPickerTab === 'inbox' ? (
                        filteredLtkInboxRows.length === 0 ? (
                          <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                            Belum ada baris Inbox Progress untuk akun LTK pada filter ini.
                          </p>
                        ) : (
                          filteredLtkInboxRows.map((inb) => {
                            const rowKey = `inbox:${inb.id}`;
                            const checked = selectedLtkRowKeys.includes(rowKey);
                            const amountUsd =
                              inb.agreedValueUSD > 0
                                ? inb.agreedValueUSD
                                : inb.realValueUSD;
                            const exactIdr =
                              inb.agreedIdr && inb.agreedIdr > 0
                                ? inb.agreedIdr
                                : usdToIdr(amountUsd, fxRate);
                            const isPaid = resolveLtkRowTransferred(inb);
                            return (
                              <label
                                key={rowKey}
                                className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-[#845E7D]/50 bg-[#845E7D]/10 dark:bg-[#845E7D]/20'
                                    : 'border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/60 hover:bg-white dark:hover:bg-zinc-900'
                                }`}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleToggleLtkRow(rowKey)}
                                    className="h-3.5 w-3.5 accent-[#845E7D] rounded"
                                  />
                                  <span className="min-w-0">
                                    <span className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                                      <span className="truncate">
                                        {inb.clientName || 'Klien LTK'} · {inb.product || 'Commission'}
                                      </span>
                                      <span
                                        className={`inline-flex shrink-0 rounded-full px-1.5 py-0 text-[9.5px] font-semibold ${
                                          isPaid
                                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                        }`}
                                      >
                                        {isPaid ? 'Sudah Bayar' : 'Belum Bayar'}
                                      </span>
                                    </span>
                                    <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                                      W{inb.week} · {inb.date} · {inb.status}
                                    </span>
                                  </span>
                                </span>
                                <span className="shrink-0 text-right tabular-nums">
                                  <span className="block font-semibold text-zinc-900 dark:text-zinc-100">
                                    {formatIDR(exactIdr)}
                                  </span>
                                  <span className="block text-[10px] text-zinc-400">
                                    &asymp; {formatUSD(amountUsd)}
                                  </span>
                                </span>
                              </label>
                            );
                          })
                        )
                      ) : filteredLtkOrderRows.length === 0 ? (
                        <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                          Belum ada baris Order Progress untuk akun LTK pada filter ini.
                        </p>
                      ) : (
                        filteredLtkOrderRows.map((ord) => {
                          const rowKey = `order:${ord.id}`;
                          const checked = selectedLtkRowKeys.includes(rowKey);
                          const usePartial = partialOrderIds.includes(ord.id);
                          const hasPartial =
                            (ord.partialIdr ?? 0) > 0 || ord.partialUSD > 0;
                          const displayUsd =
                            usePartial && hasPartial
                              ? ord.partialUSD
                              : ord.realValueUSD;
                          const displayIdr =
                            usePartial && hasPartial
                              ? ord.partialIdr && ord.partialIdr > 0
                                ? ord.partialIdr
                                : usdToIdr(ord.partialUSD, fxRate)
                              : ord.realIdr && ord.realIdr > 0
                                ? ord.realIdr
                                : usdToIdr(ord.realValueUSD, fxRate);
                          const isPaid = resolveLtkRowTransferred(ord);
                          return (
                            <div
                              key={rowKey}
                              className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs transition-colors ${
                                checked
                                  ? 'border-[#845E7D]/50 bg-[#845E7D]/10 dark:bg-[#845E7D]/20'
                                  : 'border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/60 hover:bg-white dark:hover:bg-zinc-900'
                              }`}
                            >
                              <label className="flex flex-1 items-center gap-2.5 min-w-0 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleLtkRow(rowKey)}
                                  className="h-3.5 w-3.5 accent-[#845E7D] rounded"
                                />
                                <span className="min-w-0">
                                  <span className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                                    <span className="truncate">
                                      {ord.clientName || 'Klien LTK'} · {ord.product || 'Order'}
                                    </span>
                                    <span
                                      className={`inline-flex shrink-0 rounded-full px-1.5 py-0 text-[9.5px] font-semibold ${
                                        isPaid
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      }`}
                                    >
                                      {isPaid ? 'Sudah Bayar' : 'Belum Bayar'}
                                    </span>
                                  </span>
                                  <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                                    {ord.orderInDate} · {ord.status}
                                    {hasPartial
                                      ? ` · Partial ${formatIDR(
                                          ord.partialIdr && ord.partialIdr > 0
                                            ? ord.partialIdr
                                            : usdToIdr(ord.partialUSD, fxRate)
                                        )}`
                                      : ''}
                                  </span>
                                </span>
                              </label>
                              <div className="flex items-center gap-2 shrink-0">
                                {hasPartial && (
                                  <button
                                    type="button"
                                    onClick={() => handleTogglePartialOrder(ord.id)}
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border transition-colors ${
                                      usePartial
                                        ? 'border-[#845E7D] bg-[#845E7D] text-white'
                                        : 'border-zinc-300 dark:border-white/15 text-zinc-600 dark:text-zinc-300'
                                    }`}
                                  >
                                    {usePartial ? 'Partial ✓' : 'Pakai Partial'}
                                  </button>
                                )}
                                <span className="text-right tabular-nums">
                                  <span className="block font-semibold text-zinc-900 dark:text-zinc-100">
                                    {formatIDR(displayIdr)}
                                  </span>
                                  <span className="block text-[10px] text-zinc-400">
                                    &asymp; {formatUSD(displayUsd)}
                                  </span>
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Picker Footer Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-200/60 dark:border-white/10">
                      <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                        {selectedLtkRowKeys.length} baris dipilih
                      </span>
                      <div className="flex items-center gap-2">
                        {selectedLtkRowKeys.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedLtkRowKeys([])}
                            className="rounded-full px-3 py-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          >
                            Reset Pilihan
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={selectedLtkRowKeys.length === 0}
                          onClick={handleApplySelectedLtkRows}
                          className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none"
                        >
                          Masukkan ke Invoice ({selectedLtkRowKeys.length})
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Mata Uang Invoice Toggle (USD / IDR with live fxRate conversion) & Tax */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-8">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                        Mata Uang Invoice <span className="text-red-500">*</span>
                      </label>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        Kurs: 1 USD = {formatIDR(fxRate)}
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="Mata Uang Invoice"
                      className="grid grid-cols-2 gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-zinc-900/60 p-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleChangeInvoiceCurrency('USD')}
                        aria-pressed={invoice.currency === 'USD'}
                        className={`h-8 rounded-lg text-xs font-semibold transition-all ${
                          invoice.currency === 'USD'
                            ? 'bg-[#845E7D] text-white shadow-sm'
                            : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
                        }`}
                      >
                        USD ($)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeInvoiceCurrency('IDR')}
                        aria-pressed={invoice.currency === 'IDR'}
                        className={`h-8 rounded-lg text-xs font-semibold transition-all ${
                          invoice.currency === 'IDR'
                            ? 'bg-[#845E7D] text-white shadow-sm'
                            : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10'
                        }`}
                      >
                        IDR (Rp)
                      </button>
                    </div>
                  </div>
                  <div className="sm:col-span-4">
                    <label className={LABEL_CLASS}>Tax / PPh (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={invoice.taxPercent}
                      onChange={(e) =>
                        setInvoice({
                          ...invoice,
                          taxPercent: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className={`${INPUT_CLASS} text-right tabular-nums`}
                    />
                  </div>
                </div>

                {/* Items Grid */}
                <div className="space-y-2.5">
                  <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-1 text-[11px] font-medium text-zinc-400">
                    <div className="sm:col-span-5">Description</div>
                    <div className="sm:col-span-2">Qty</div>
                    <div className="sm:col-span-2">Price</div>
                    <div className="sm:col-span-3">Total</div>
                  </div>

                  {invoice.items.map((item) => {
                    const lineTotal =
                      (Number(item.qty) || 0) * (Number(item.unitPrice) || 0);
                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                      >
                        <div className="sm:col-span-5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRemoveInvoiceItem(item.id)}
                            disabled={invoice.items.length <= 1}
                            title="Hapus item"
                            className="shrink-0 rounded-full p-1.5 text-red-500 hover:bg-red-500/10 disabled:opacity-30"
                          >
                            <svg
                              className="h-3.5 w-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <path d="M3 6h18" />
                              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                            </svg>
                          </button>
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) =>
                              handleUpdateInvoiceItem(item.id, {
                                description: e.target.value,
                              })
                            }
                            placeholder="Description"
                            className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2.5 text-xs text-zinc-900 dark:text-white focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <input
                            type="number"
                            min={1}
                            value={item.qty}
                            onChange={(e) =>
                              handleUpdateInvoiceItem(item.id, {
                                qty: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2.5 text-right text-xs tabular-nums text-zinc-900 dark:text-white focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <input
                            type="text"
                            inputMode={invoice.currency === 'IDR' ? 'numeric' : 'decimal'}
                            value={
                              invoice.currency === 'IDR'
                                ? formatIdrInput(item.unitPrice)
                                : String(item.unitPrice)
                            }
                            onChange={(e) =>
                              handleUpdateInvoiceItem(item.id, {
                                unitPrice:
                                  invoice.currency === 'IDR'
                                    ? parseIdrInput(e.target.value)
                                    : Number(e.target.value.replace(/[^0-9.]/g, '')) || 0,
                              })
                            }
                            className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2 text-right text-xs tabular-nums text-zinc-900 dark:text-white focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <div className="flex h-9 items-center justify-end rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-zinc-900/5 dark:bg-white/5 px-2.5 text-xs font-medium tabular-nums text-zinc-700 dark:text-zinc-200">
                            {formatMoney(lineTotal)}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    disabled={isAddingPayslipItem}
                    onClick={handleAddInvoiceItem}
                    className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-zinc-300 dark:border-white/15 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 disabled:opacity-50 transition-colors"
                  >
                    + Tambah Item
                  </button>
                </div>
              </div>

              {/* CARD 3: Bank Detail & Payment Notes */}
              <div className="glass-card p-5 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-900/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-200">
                    <svg
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                    >
                      <rect width="20" height="14" x="2" y="5" rx="2" />
                      <line x1="2" x2="22" y1="10" y2="10" />
                    </svg>
                  </div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Bank Detail &amp; Sender
                  </h2>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={LABEL_CLASS}>Bank</label>
                    <input
                      type="text"
                      value={invoice.bankName}
                      onChange={(e) =>
                        setInvoice({ ...invoice, bankName: e.target.value })
                      }
                      className={`${INPUT_CLASS} font-semibold`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Account Number</label>
                    <input
                      type="text"
                      value={invoice.bankAccountNumber}
                      onChange={(e) =>
                        setInvoice({
                          ...invoice,
                          bankAccountNumber: e.target.value,
                        })
                      }
                      className={`${INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Account Holder</label>
                    <input
                      type="text"
                      value={invoice.bankAccountHolder}
                      onChange={(e) =>
                        setInvoice({
                          ...invoice,
                          bankAccountHolder: e.target.value,
                        })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>
                      From (Studio Aktif)
                    </label>
                    <div className="flex h-10 items-center justify-between rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.04] px-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      <span>{activeStudioId} Studio</span>
                      <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-[9.5px] font-semibold text-[#7E5A79] dark:text-[#C8A2C0]">
                        Terkunci ke Studio
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Sender Contact / Email</label>
                    <input
                      type="text"
                      value={invoice.senderEmail}
                      onChange={(e) =>
                        setInvoice({ ...invoice, senderEmail: e.target.value })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div>
                  <label className={LABEL_CLASS}>Invoice Notes</label>
                  <textarea
                    rows={2}
                    value={invoice.notes}
                    onChange={(e) =>
                      setInvoice({ ...invoice, notes: e.target.value })
                    }
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 p-3 text-xs text-zinc-900 dark:text-white focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: LIVE PAPER PREVIEW */}
            <div className="lg:col-span-6 lg:sticky lg:top-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Preview Invoice
                </h2>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  #{invoice.invoiceNumber}
                </span>
              </div>

              <div className="glass-card p-4 sm:p-5">
                {/* Exportable Crisp White Paper Card */}
                <div
                  ref={invoiceRef}
                  className="sw-paper-preview relative overflow-hidden rounded-2xl border border-zinc-200 bg-white p-7 text-slate-900 shadow-sm"
                >
                  <StudioWatermarkBackdrop logoUrl={invoiceLogoUrl} />

                  <div className="relative z-10">
                    {/* Top Mark & Studio */}
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        {invoiceLogoUrl ? (
                          <div className="flex items-center gap-3">
                            <span
                              className={`inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border p-1 shadow-xs ${
                                invoiceLogoSurface === 'dark'
                                  ? 'border-[#2E2836] bg-[#121015]'
                                  : 'border-slate-200 bg-white'
                              }`}
                            >
                              <img
                                src={invoiceLogoUrl}
                                alt={`${invoiceLogoStudio} logo`}
                                className="h-full w-full object-contain"
                              />
                            </span>
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold tracking-[0.14em] uppercase text-slate-900">
                                {invoiceLogoStudio.toUpperCase()} STUDIO
                              </p>
                              <p className="text-[10px] font-semibold tracking-[0.1em] uppercase truncate max-w-[230px] text-[#7E5A79]">
                                {invoiceStudioNiche}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#18181B] text-base font-serif text-white">
                            ✳
                          </div>
                        )}
                        <h3 className="mt-5 text-2xl font-semibold tracking-[-0.02em] text-slate-900">
                          Invoice
                        </h3>
                        <p className="mt-0.5 font-sans tracking-tight text-xs text-slate-500">
                          #{invoice.invoiceNumber}
                        </p>
                      </div>

                      <div className="text-right text-xs">
                        <p className="font-semibold text-slate-900">
                          {invoiceSenderStudioDisplay}
                        </p>
                        <p className="text-slate-500">{invoiceSenderEmailDisplay}</p>
                        <p className="mt-2 font-sans tracking-tight text-[11px] text-slate-400">
                          {invoice.projectName}
                        </p>
                      </div>
                    </div>

                  {/* Billed To & Dates */}
                  <div className="mt-6 grid grid-cols-3 gap-4 border-y border-slate-100 py-4 text-xs">
                    <div>
                      <p className="text-[11px] text-slate-400">Billed To</p>
                      <p className="mt-1 font-semibold text-slate-900">
                        {invoice.recipientCustom || '-'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {invoice.recipientEmail}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400">Issue Date</p>
                      <p className="mt-1 font-sans tracking-tight font-medium tabular-nums text-slate-900">
                        {invoice.invoiceDate}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] text-slate-400">Due Date</p>
                      <p className="mt-1 font-sans tracking-tight font-medium tabular-nums text-slate-900">
                        {invoice.dueDate}
                      </p>
                    </div>
                  </div>

                  {/* Details Table */}
                  <div className="mt-6">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Details
                    </h4>
                    <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-1">
                      <table className="mt-3 w-full min-w-[380px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400">
                          <th className="pb-2.5 font-medium">Description</th>
                          <th className="pb-2.5 text-center font-medium w-12">
                            QTY
                          </th>
                          <th className="pb-2.5 text-right font-medium">
                            Price
                          </th>
                          <th className="pb-2.5 text-right font-medium">
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {invoice.items.map((item) => {
                          const amt =
                            (Number(item.qty) || 0) * (Number(item.unitPrice) || 0);
                          return (
                            <tr key={item.id}>
                              <td className="py-3 pr-3 font-medium text-slate-800">
                                {item.description || 'Untitled Item'}
                                {item.briefName && (
                                  <span className="block text-[11px] font-normal text-slate-400">
                                    {item.briefName}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-center font-sans tracking-tight tabular-nums text-slate-600">
                                {item.qty}
                              </td>
                              <td className="py-3 text-right font-sans tracking-tight tabular-nums text-slate-600">
                                {formatMoney(item.unitPrice)}
                              </td>
                              <td className="py-3 text-right font-sans tracking-tight font-semibold tabular-nums text-slate-900">
                                {formatMoney(amt)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Summary Totals */}
                  <div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs">
                    <div className="flex items-center justify-between text-slate-500">
                      <span>Subtotal</span>
                      <span className="font-sans tracking-tight tabular-nums text-slate-800">
                        {formatMoney(invoiceSubtotal)}
                      </span>
                    </div>
                    {invoice.taxPercent > 0 && (
                      <div className="flex items-center justify-between text-slate-500">
                        <span>Tax ({invoice.taxPercent}%)</span>
                        <span className="font-sans tracking-tight tabular-nums text-slate-800">
                          {formatMoney(invoiceTax)}
                        </span>
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between rounded-xl bg-zinc-100 px-3.5 py-2.5">
                      <span className="font-semibold text-slate-900">
                        Total due
                      </span>
                      <span className="font-sans tracking-tight text-base font-bold tabular-nums text-zinc-900">
                        {formatMoney(invoiceTotal)}
                      </span>
                    </div>
                  </div>

                  {/* Note & Bank Transfer Callout Box */}
                  <div className="mt-6 rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-xs">
                    <p className="font-semibold text-slate-900">
                      Payment &amp; Note
                    </p>
                    <p className="mt-1.5 font-sans tracking-tight text-[12px] font-semibold text-zinc-900 tabular-nums">
                      Transfer ke: {invoice.bankName} {invoice.bankAccountNumber} · a/n{' '}
                      {invoice.bankAccountHolder}
                    </p>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] text-slate-500">
                      {invoice.notes
                        .split('\n')
                        .filter((l) => l.trim())
                        .map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                    </ul>
                  </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ============================================================================
             MUTASI & SLIP GAJI TIM — SPLIT LAYOUT
             ============================================================================ */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Left Column */}
            <div className="lg:col-span-5 space-y-5">
              {/* Active Studio Team Payroll & FF Sync (Strict Studio Isolation) */}
              <div className="glass-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 block">
                      Tim Studio ({activeStudioId})
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {ffSyncedAtLabel
                        ? `Tersinkron: ${ffSyncedAtLabel}`
                        : `Pilih personel ${activeStudioId} atau klik Sync dari FF`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncActiveFromFf}
                    className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
                  >
                    ↻ Sync dari FF
                  </button>
                </div>

                {/* Recipient Template Picker Powered by Database Gaji & SHU */}
                {(payrollDbTimInti.length > 0 || payrollDbPendamping.length > 0) && (
                  <div className="space-y-2.5 rounded-2xl border border-[#845E7D]/20 bg-[#845E7D]/[0.04] dark:bg-[#845E7D]/[0.08] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                        Template Database Gaji &amp; SHU ({activeStudioId})
                      </span>
                      <Link
                        href="/dashboard/finance?tab=database"
                        className="text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] hover:underline"
                      >
                        Kelola di FF &rarr; Database
                      </Link>
                    </div>

                    {payrollDbTimInti.length > 0 && (
                      <div className="space-y-1">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Tim Inti (Karyawan / Magang · {payrollDbTimInti.length})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {payrollDbTimInti.map((m) => {
                            const isSelected = activePresetId === `db-${m.id}`;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => handleSelectPayrollDbMember(m)}
                                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  isSelected
                                    ? 'border-transparent bg-[#8B6285] text-white'
                                    : 'border-zinc-200/80 dark:border-white/10 bg-white/85 dark:bg-[#161419] text-zinc-700 dark:text-zinc-200 hover:bg-[#8B6285] hover:text-white'
                                }`}
                              >
                                {m.name}
                                <span className="ml-1 opacity-75">
                                  · {m.role || m.status}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {payrollDbPendamping.length > 0 && (
                      <div className="space-y-1 pt-1.5 border-t border-zinc-200/60 dark:border-white/[0.06]">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Pendamping ({payrollDbPendamping.length})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {payrollDbPendamping.map((m) => {
                            const isSelected = activePresetId === `db-${m.id}`;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => handleSelectPayrollDbMember(m)}
                                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  isSelected
                                    ? 'border-transparent bg-[#8B6285] text-white'
                                    : 'border-zinc-200/80 dark:border-white/10 bg-white/85 dark:bg-[#161419] text-zinc-700 dark:text-zinc-200 hover:bg-[#8B6285] hover:text-white'
                                }`}
                              >
                                {m.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {studioStaffDirectory.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 py-3 px-3 text-[11px] text-zinc-500 dark:text-zinc-400 text-center">
                    Belum ada pos gaji personel di Financial Forecasting ({activeStudioId} · {activeMonth}). Anda dapat mengisi identitas &amp; komponen secara manual di bawah.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                      <span>Personel {activeStudioId} ({activeMonth})</span>
                      <span>{studioStaffDirectory.length} staf</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {studioStaffDirectory.map((member) => {
                        const isSelected = activePresetId === member.id;
                        return (
                          <button
                            key={member.id}
                            type="button"
                            onClick={() => handleSelectStudioStaffMember(member)}
                            title={
                              member.ffPreset
                                ? member.ffPreset.componentSummary.join(' · ')
                                : member.role
                            }
                            className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                              isSelected
                                ? 'border-transparent bg-[#8B6285] text-white'
                                : 'border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] text-zinc-700 dark:text-zinc-200 hover:bg-[#8B6285] hover:text-white dark:hover:bg-[#8B6285] dark:hover:text-white'
                            }`}
                          >
                            {member.name}
                            {member.ffPreset ? (
                              <span className="ml-1 tabular-nums font-semibold">
                                · {formatIDR(member.ffPreset.totalNet)}
                              </span>
                            ) : (
                              <span className="ml-1 opacity-75">· {member.role}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(perfSummary.adminRows.length > 0 ||
                  perfSummary.artistRows.length > 0) && (
                  <div className="space-y-1.5 pt-2 border-t border-zinc-200/60 dark:border-white/[0.06]">
                    <div className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                      Sync Komisi Performa ({activeStudioId})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {perfSummary.adminRows.map((adm) => (
                        <button
                          key={adm.id}
                          type="button"
                          onClick={() =>
                            handleLoadFromPerformance(
                              adm.adminName,
                              `Admin (${adm.accountName})`,
                              adm.bonusIDR,
                              3500000
                            )
                          }
                          className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-3 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
                        >
                          {adm.adminName} · {formatIDR(adm.bonusIDR)}
                        </button>
                      ))}
                      {perfSummary.artistRows.map((art) => (
                        <button
                          key={art.id}
                          type="button"
                          onClick={() =>
                            handleLoadFromPerformance(
                              art.artistName,
                              'Studio Illustrator / Artist',
                              art.bonusIDR,
                              4500000
                            )
                          }
                          className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-3 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
                        >
                          {art.artistName} · {formatIDR(art.bonusIDR)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Employee Info Card */}
              <div className="glass-card p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar name={form.name || 'Penerima'} size="md" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        Identitas Penerima
                      </h2>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {form.name || '-'} · {activeStudioId}
                      </p>
                    </div>
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Nama Lengkap</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => {
                      isPayslipDirtyRef.current = true;
                      setForm({ ...form, name: e.target.value });
                    }}
                    placeholder="Nama penerima slip gaji..."
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Jabatan / Role</label>
                  <input
                    type="text"
                    value={form.role}
                    onChange={(e) => {
                      isPayslipDirtyRef.current = true;
                      setForm({ ...form, role: e.target.value });
                    }}
                    placeholder="Jabatan / divisi..."
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={LABEL_CLASS}>Unit Studio</label>
                    <div className="flex h-10 items-center justify-between rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.04] px-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      <span className="truncate">{activeStudioId}</span>
                      <span className="ml-1 shrink-0 text-[9.5px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                        Aktif
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Periode</label>
                    <input
                      type="text"
                      value={form.period}
                      onChange={(e) => {
                        isPayslipDirtyRef.current = true;
                        setForm({ ...form, period: e.target.value });
                      }}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Rekening Penerima & Signature Footer Controls */}
                <div className="space-y-2.5 border-t border-zinc-200/60 dark:border-white/[0.06] pt-3">
                  <div>
                    <label className={LABEL_CLASS}>Rekening Transfer (Opsional)</label>
                    <input
                      type="text"
                      value={recipientBankInfo}
                      onChange={(e) => {
                        isPayslipDirtyRef.current = true;
                        setRecipientBankInfo(e.target.value);
                      }}
                      placeholder="Contoh: BNI 1852894772 · a/n Nama Penerima"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-7">
                      <label className={LABEL_CLASS}>Kota &amp; Tanggal Slip</label>
                      <input
                        type="text"
                        value={slipCityDate}
                        onChange={(e) => {
                          isCityDateDirtyRef.current = true;
                          setSlipCityDate(e.target.value);
                        }}
                        placeholder="Yogyakarta, 28 November 2026"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showSignatureBlock}
                        onClick={() => setShowSignatureBlock((prev) => !prev)}
                        className={`flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                          showSignatureBlock
                            ? 'border-[#845E7D]/40 bg-[#845E7D]/12 text-[#7E5A79] dark:text-[#DFC5DA]'
                            : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        <span>Tampilkan Blok TTD</span>
                        <span
                          className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                            showSignatureBlock
                              ? 'bg-[#845E7D] justify-end'
                              : 'bg-zinc-300 dark:bg-zinc-700 justify-start'
                          }`}
                        >
                          <span className="h-3 w-3 rounded-full bg-white shadow-xs" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Compensation & Deductions Card — Dynamic Toggleable Items */}
              <div className="glass-card p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Komponen Penerimaan &amp; Deduksi
                    </h2>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Toggle ON/OFF, ubah nama baris, atau tambah komponen baru
                    </p>
                  </div>
                  <span className="glass-pill text-[11px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                    {enabledPayslipItems.length}/{payslipItems.length} Aktif
                  </span>
                </div>

                <div className="space-y-2">
                  {payslipItems.map((item) => (
                    <PayslipItemEditorRow
                      key={item.id}
                      item={item}
                      onToggleEnabled={handleTogglePayslipItem}
                      onUpdateLabel={handleUpdatePayslipItemLabel}
                      onUpdateAmount={handleUpdatePayslipItemAmount}
                      onToggleType={handleTogglePayslipItemType}
                      onDelete={
                        item.isCustom ? handleDeletePayslipItem : undefined
                      }
                    />
                  ))}
                </div>

                <button
                  type="button"
                  disabled={isAddingPayslipItem}
                  onClick={handleAddCustomPayslipItem}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-[#8B6285]/45 bg-[#8B6285]/[0.04] py-2.5 text-xs font-semibold text-[#674463] dark:text-[#C8A2C0] hover:bg-[#8B6285] hover:text-white dark:hover:bg-[#8B6285] dark:hover:text-white disabled:opacity-50 transition-colors"
                >
                  + Tambah Komponen
                </button>
              </div>
            </div>

            {/* Right Column: Payslip Preview */}
            <div className="lg:col-span-7 lg:sticky lg:top-6 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Preview Slip Gaji
                </h2>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {slipReference}
                </span>
              </div>

              <div className="glass-card p-4 sm:p-5">
                <div
                  ref={payslipRef}
                  className="sw-paper-preview relative overflow-hidden rounded-2xl border border-zinc-200 bg-white p-7 text-slate-900 shadow-sm"
                >
                  <StudioWatermarkBackdrop logoUrl={payslipLogoUrl} />

                  <div className="relative z-10">
                    <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-5">
                      <div>
                        {payslipLogoUrl ? (
                          <div className="flex items-center gap-3">
                            <span
                              className={`inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border p-1 shadow-xs ${
                                payslipLogoSurface === 'dark'
                                  ? 'border-[#2E2836] bg-[#121015]'
                                  : 'border-slate-200 bg-white'
                              }`}
                            >
                              <img
                                src={payslipLogoUrl}
                                alt={`${form.studio} logo`}
                                className="h-full w-full object-contain"
                              />
                            </span>
                            <div className="min-w-0">
                              <span className="block font-bold text-xs tracking-[0.12em] uppercase text-slate-900">
                                {form.studio.toUpperCase()} STUDIO
                              </span>
                              <span className="block text-[10px] font-semibold tracking-[0.1em] uppercase truncate max-w-[240px] text-[#7E5A79]">
                                {payslipStudioNiche}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#18181B] text-sm font-serif text-white">
                              ✳
                            </span>
                            <span className="font-semibold text-sm text-slate-900">
                              Santher
                            </span>
                          </div>
                        )}
                        <h3 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-slate-900">
                          Slip Gaji &amp; Kompensasi
                        </h3>
                        <p className="text-xs text-slate-500">
                          {payslipLogoUrl
                            ? `${form.studio.toUpperCase()} STUDIO — ${payslipStudioNiche}`
                            : form.studio}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="inline-block rounded-full bg-[#5E9E7E]/15 px-2.5 py-1 font-sans tracking-tight text-[10px] font-semibold text-[#4E7A56]">
                          VERIFIED · PAID
                        </span>
                        <p className="mt-2 font-sans tracking-tight text-xs text-slate-500">
                          Periode: <strong className="text-slate-900">{form.period}</strong>
                        </p>
                        <p className="font-sans tracking-tight text-[11px] text-slate-400">
                          {slipReference}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-3 gap-4 rounded-xl bg-slate-50/90 p-4 text-xs">
                      <div>
                        <p className="text-[11px] text-slate-400">Penerima</p>
                        <p className="mt-0.5 font-semibold text-slate-900">
                          {form.name || '-'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-400">Jabatan</p>
                        <p className="mt-0.5 font-medium text-slate-800">
                          {form.role || '-'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-400">Unit Studio</p>
                        <p className="mt-0.5 font-medium text-slate-800">
                          {form.studio || '-'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 space-y-2 text-xs">
                      {enabledPayslipItems.length > 0 ? (
                        enabledPayslipItems.map((item) => {
                          const isDed = item.type === 'deduction';
                          return (
                            <div
                              key={item.id}
                              className="flex justify-between py-2 border-b border-slate-100"
                            >
                              <span className="text-slate-600">
                                {item.label.trim() || 'Komponen'}
                              </span>
                              <span
                                className={`font-sans tracking-tight font-medium tabular-nums ${
                                  isDed ? 'text-[#B84A60]' : 'text-slate-900'
                                }`}
                              >
                                {isDed
                                  ? `− ${formatIDR(item.amount)}`
                                  : formatIDR(item.amount)}
                              </span>
                            </div>
                          );
                        })
                      ) : (
                        <div className="py-4 text-center text-xs text-slate-400 border-b border-slate-100">
                          Aktifkan minimal satu komponen di panel kiri untuk
                          menampilkan rincian slip gaji.
                        </div>
                      )}

                      <div className="mt-4 flex items-center justify-between rounded-xl bg-[#141217] px-4 py-3.5 text-white">
                        <div>
                          <p className="text-xs font-semibold">
                            Total Diterima (Take Home Pay)
                          </p>
                          <p className="text-[11px] text-white/75">
                            {recipientBankInfo.trim()
                              ? `Transfer ke ${recipientBankInfo.trim()}`
                              : 'Transfer ke rekening terdaftar studio'}
                          </p>
                        </div>
                        <span className="font-sans tracking-tight text-xl font-bold tabular-nums">
                          {formatIDR(netPay)}
                        </span>
                      </div>

                      {/* 3-Column Signature Block directly below Total Diterima bar */}
                      {showSignatureBlock && (
                        <div className="mt-7 pt-5 border-t border-slate-100 grid grid-cols-3 gap-4 text-center text-[11px] text-slate-600">
                          {/* Left: Koordinator Studio */}
                          <div className="flex flex-col items-center">
                            <p className="h-4 text-[11px] text-slate-500">
                              Mengetahui,
                            </p>
                            <div className="my-2 flex h-14 w-full items-center justify-center">
                              {resolvedKoordinatorSigUrl && (
                                <img
                                  src={resolvedKoordinatorSigUrl}
                                  alt={`TTD ${resolvedKoordinatorName}`}
                                  crossOrigin="anonymous"
                                  className="mx-auto max-h-14 w-auto object-contain"
                                />
                              )}
                            </div>
                            <p className="font-semibold text-slate-900 leading-tight">
                              {resolvedKoordinatorName}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              {studioPayrollDb?.koordinatorTitle || 'Koordinator Studio'}
                            </p>
                          </div>

                          {/* Center: Tim Keuangan */}
                          <div className="flex flex-col items-center">
                            <p className="h-4 text-[11px] text-slate-500" aria-hidden="true">
                              &nbsp;
                            </p>
                            <div className="my-2 flex h-14 w-full items-center justify-center">
                              {resolvedFinancePicSigUrl && (
                                <img
                                  src={resolvedFinancePicSigUrl}
                                  alt={`TTD ${resolvedFinancePicName}`}
                                  crossOrigin="anonymous"
                                  className="mx-auto max-h-14 w-auto object-contain"
                                />
                              )}
                            </div>
                            <p className="font-semibold text-slate-900 leading-tight">
                              {resolvedFinancePicName}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              {studioPayrollDb?.financePicTitle || 'Tim Keuangan'}
                            </p>
                          </div>

                          {/* Right: Penerima (Ybs) */}
                          <div className="flex flex-col items-center">
                            <p className="h-4 text-[11px] text-slate-500 truncate max-w-full">
                              {slipCityDate || `${studioPayrollDb?.studioCity || 'Magelang'}, ${formatTodayIndonesianWibDate()}`}
                            </p>
                            <div className="my-2 flex h-14 w-full items-center justify-center">
                              {resolvedRecipientSigUrl && (
                                <img
                                  src={resolvedRecipientSigUrl}
                                  alt={`TTD ${form.name || 'Penerima'}`}
                                  crossOrigin="anonymous"
                                  className="mx-auto max-h-14 w-auto object-contain"
                                />
                              )}
                            </div>
                            <p className="font-semibold text-slate-900 leading-tight">
                              {form.name || '-'}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              Penerima
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
