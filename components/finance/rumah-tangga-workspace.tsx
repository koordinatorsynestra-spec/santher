'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatIDR,
  formatUSD,
  reportWorkspaceSyncError,
  safeIDR,
  safeUSD,
  useWorkspaceStore,
} from '@/lib/workspace-store';
import { type DocSectionSpec } from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { buildHouseholdExportSlides } from '@/lib/executive-report-engine';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import {
  calculateHouseholdSummary,
  idrToUsd,
} from '@/lib/finance-engine';
import {
  UPLOAD_STATUS_CONVERTING,
  uploadCompressedWebpToStorage,
} from '@/lib/storage-upload';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import {
  resolveHydratedHouseholdJournalFields,
  type HouseholdJournalMetaMap,
} from '@/lib/persistence-audit-utils';
import type { RumahUsahaUnitId } from '@/lib/auth/session-guard';

type Currency = 'IDR' | 'USD';
type HouseholdTab = 'forecasting' | 'journal' | 'posting' | 'notes';
type SaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error';

function formatWibHHmm(iso?: string | null): string {
  const dt = iso ? new Date(iso) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  })
    .format(dt)
    .replace('.', ':');
}

type ExpenseCategoryKey =
  | 'Biaya Utilitas & Tagihan Rumah'
  | 'Biaya Kebutuhan Rumah Tangga'
  | 'Biaya Maintanence & Perawatan Rumah'
  | 'Biaya Konsumsi'
  | 'Biaya Entertainment'
  | 'Biaya Operasional & Administrasi'
  | 'Biaya Lain-lain';

type PostingCategory =
  | 'Saldo Awal'
  | 'Iuran Kontribusi Rumah'
  | 'Pemasukan Lain-Lain'
  | ExpenseCategoryKey;

interface ForecastExpenseItem {
  id: string;
  no: number;
  category: ExpenseCategoryKey;
  label: string;
  amount: number;
  checked: boolean;
}

interface ForecastIncomeItem {
  id: string;
  label: string;
  amount: number;
  checked: boolean;
}

interface JournalRow {
  id: string;
  tgl: string;
  uraian: string;
  posting: PostingCategory;
  akun: 'Jenius' | 'Tunai';
  debet: number;
  kredit: number;
  verified: boolean;
  proofUrl?: string | null;
}

interface PaymentScheduleAccount {
  id: string;
  kebutuhan: string;
  jadwal: string;
  nomorRekening: string;
}

interface WeeklySnackPlan {
  week: string;
  items: { id: string; name: string; qty: string }[];
}

interface HouseholdNeedItem {
  id: string;
  no: number;
  name: string;
  qty: string;
  checked: boolean;
}

interface GlobalHouseholdState {
  expenses: ForecastExpenseItem[];
  incomes: ForecastIncomeItem[];
  kasAwalRumahTangga: number;
  biayaAdminBankJenius: number;
  tunai: number;
  tabunganJeniusRumahTangga: number;
  tabunganJeniusMakanSiang: number;
  tabunganTunai: number;
  syncPostingToFF: boolean;
  journal: JournalRow[];
  schedules: PaymentScheduleAccount[];
  weeklySnacks: WeeklySnackPlan[];
  needsList: HouseholdNeedItem[];
}

const RUMAH_USAHA_META: Record<
  RumahUsahaUnitId,
  {
    title: string;
    scopeLabel: string;
    badgeLabel: string;
    incomeTitle: string;
    journalTitle: string;
  }
> = {
  santer: {
    title: 'Financial Rumah Tangga',
    scopeLabel: 'Santer Workspace',
    badgeLabel: 'Santer Workspace · Synestra, Imajiro, Clove, Graviora',
    incomeTitle: 'Estimasi Pendapatan (Kontribusi Unit)',
    journalTitle: 'Jurnal Keuangan Rumah Tangga (Fluktuatif)',
  },
};

const EXPENSE_CATEGORIES: readonly ExpenseCategoryKey[] = [
  'Biaya Utilitas & Tagihan Rumah',
  'Biaya Kebutuhan Rumah Tangga',
  'Biaya Maintanence & Perawatan Rumah',
  'Biaya Konsumsi',
  'Biaya Entertainment',
  'Biaya Operasional & Administrasi',
  'Biaya Lain-lain',
] as const;

const POSTING_CATEGORIES: readonly PostingCategory[] = [
  'Saldo Awal',
  'Iuran Kontribusi Rumah',
  'Pemasukan Lain-Lain',
  ...EXPENSE_CATEGORIES,
] as const;

const POSTING_DISPLAY_GROUPS: ReadonlyArray<{
  category: PostingCategory;
  type: 'income' | 'expense';
}> = [
  { category: 'Iuran Kontribusi Rumah', type: 'income' },
  { category: 'Pemasukan Lain-Lain', type: 'income' },
  { category: 'Biaya Utilitas & Tagihan Rumah', type: 'expense' },
  { category: 'Biaya Kebutuhan Rumah Tangga', type: 'expense' },
  { category: 'Biaya Maintanence & Perawatan Rumah', type: 'expense' },
  { category: 'Biaya Konsumsi', type: 'expense' },
  { category: 'Biaya Entertainment', type: 'expense' },
  { category: 'Biaya Operasional & Administrasi', type: 'expense' },
  { category: 'Biaya Lain-lain', type: 'expense' },
] as const;

const STRUCTURE_REFERENCE: ReadonlyArray<{
  category: PostingCategory;
  type: 'Kas Awal' | 'Pemasukan' | 'Pengeluaran';
  subItems: string;
  keterangan: string;
}> = [
  {
    category: 'Saldo Awal',
    type: 'Kas Awal',
    subItems: '#Saldo Awal JENIUS, #Saldo Awal TUNAI',
    keterangan: 'Saldo bawaan awal bulan di rekening operasional Jenius & Tunai',
  },
  {
    category: 'Iuran Kontribusi Rumah',
    type: 'Pemasukan',
    subItems: 'Kontribusi studio/project di bawah naungan Rumah Usaha terkait',
    keterangan: 'Setoran iuran bulanan rumah tangga dari seluruh unit aktif',
  },
  {
    category: 'Pemasukan Lain-Lain',
    type: 'Pemasukan',
    subItems: 'Refund, Koreksi Saldo, Dana Tambahan',
    keterangan: 'Pemasukan di luar iuran rutin bulanan',
  },
  {
    category: 'Biaya Utilitas & Tagihan Rumah',
    type: 'Pengeluaran',
    subItems: '1. Biaya Listrik, 2. Biaya Air Galon, 3. Biaya Internet & WiFi, 4. Utilitas Lainnya',
    keterangan: 'Tagihan utilitas dasar basecamp (PLN, Galon, WiFi)',
  },
  {
    category: 'Biaya Kebutuhan Rumah Tangga',
    type: 'Pengeluaran',
    subItems: '5. Kebutuhan Bulanan, 6. Iuran Sampah & Keamanan, 7. Perlengkapan Rumah, 8. Elektronik, 9. Lainnya',
    keterangan: 'Daftar kebutuhan rumah tangga bulanan, perlengkapan & iuran lingkungan',
  },
  {
    category: 'Biaya Maintanence & Perawatan Rumah',
    type: 'Pengeluaran',
    subItems: '10. Perawatan Rumah, 11. Perawatan Peralatan, 12. Laundry & Kebersihan, 13. Perawatan Fasilitas',
    keterangan: 'Servis bangunan, AC, peralatan bersama, laundry & pemeliharaan fasilitas',
  },
  {
    category: 'Biaya Konsumsi',
    type: 'Pengeluaran',
    subItems: '14. Snack Mingguan, 15. Konsumsi Meeting, 16. Konsumsi Kunjungan, 17. Konsumsi Lainnya',
    keterangan: 'Logistik snack minggu 1–4 serta jamuan meeting dan tamu studio',
  },
  {
    category: 'Biaya Entertainment',
    type: 'Pengeluaran',
    subItems: '18. Entertainment',
    keterangan: 'Makan bersama, outing tim, dan aktivitas kebersamaan studio',
  },
  {
    category: 'Biaya Operasional & Administrasi',
    type: 'Pengeluaran',
    subItems: '19. Pajak & Admin Bank, 20. Biaya Administrasi, 21. Operasional Lainnya',
    keterangan: 'Biaya administrasi bank, materai, dan kebutuhan administrasi umum',
  },
  {
    category: 'Biaya Lain-lain',
    type: 'Pengeluaran',
    subItems: '22. Pengeluaran lain-lain',
    keterangan: 'Pos tak terduga dan pengeluaran domestik insidental lainnya',
  },
];

function buildExpenseTemplate(zeroAmounts: boolean): ForecastExpenseItem[] {
  const base: ForecastExpenseItem[] = [
    { id: 'exp-1', no: 1, category: 'Biaya Utilitas & Tagihan Rumah', label: 'Biaya Listrik', amount: 3_000_000, checked: false },
    { id: 'exp-2', no: 2, category: 'Biaya Utilitas & Tagihan Rumah', label: 'Biaya Air Galon', amount: 150_000, checked: true },
    { id: 'exp-3', no: 3, category: 'Biaya Utilitas & Tagihan Rumah', label: 'Biaya Internet dan WiFi', amount: 1_000_000, checked: false },
    { id: 'exp-4', no: 4, category: 'Biaya Utilitas & Tagihan Rumah', label: 'Biaya Utilitas Lainnya', amount: 0, checked: false },

    { id: 'exp-5', no: 5, category: 'Biaya Kebutuhan Rumah Tangga', label: 'Kebutuhan Bulanan', amount: 2_000_000, checked: false },
    { id: 'exp-6', no: 6, category: 'Biaya Kebutuhan Rumah Tangga', label: 'Iuran Sampah dan Keamanan Rumah', amount: 180_000, checked: true },
    { id: 'exp-7', no: 7, category: 'Biaya Kebutuhan Rumah Tangga', label: 'Perlengkapan Rumah', amount: 0, checked: false },
    { id: 'exp-8', no: 8, category: 'Biaya Kebutuhan Rumah Tangga', label: 'Perlengkapan Elektronik', amount: 1_000_000, checked: false },
    { id: 'exp-9', no: 9, category: 'Biaya Kebutuhan Rumah Tangga', label: 'Perlengkapan Rumah Lainnya', amount: 200_000, checked: false },

    { id: 'exp-10', no: 10, category: 'Biaya Maintanence & Perawatan Rumah', label: 'Perawatan Rumah', amount: 1_000_000, checked: false },
    { id: 'exp-11', no: 11, category: 'Biaya Maintanence & Perawatan Rumah', label: 'Perawatan Peralatan', amount: 0, checked: false },
    { id: 'exp-12', no: 12, category: 'Biaya Maintanence & Perawatan Rumah', label: 'Laundry dan Kebersihan', amount: 0, checked: false },
    { id: 'exp-13', no: 13, category: 'Biaya Maintanence & Perawatan Rumah', label: 'Perawatan Fasilitas', amount: 0, checked: false },

    { id: 'exp-14', no: 14, category: 'Biaya Konsumsi', label: 'Snack Mingguan', amount: 500_000, checked: false },
    { id: 'exp-15', no: 15, category: 'Biaya Konsumsi', label: 'Konsumsi Meeting', amount: 200_000, checked: false },
    { id: 'exp-16', no: 16, category: 'Biaya Konsumsi', label: 'Konsumsi Kunjungan', amount: 200_000, checked: false },
    { id: 'exp-17', no: 17, category: 'Biaya Konsumsi', label: 'Konsumsi Lainnya', amount: 0, checked: false },

    { id: 'exp-18', no: 18, category: 'Biaya Entertainment', label: 'Entertainment', amount: 1_000_000, checked: false },

    { id: 'exp-19', no: 19, category: 'Biaya Operasional & Administrasi', label: 'Biaya Pajak dan Admin Bank', amount: 10_000, checked: false },
    { id: 'exp-20', no: 20, category: 'Biaya Operasional & Administrasi', label: 'Biaya Administrasi', amount: 0, checked: false },
    { id: 'exp-21', no: 21, category: 'Biaya Operasional & Administrasi', label: 'Biaya Operasional Lainnya', amount: 0, checked: false },

    { id: 'exp-22', no: 22, category: 'Biaya Lain-lain', label: 'Pengeluaran lain-lain', amount: 0, checked: false },
  ];
  if (!zeroAmounts) return base;
  return base.map((item) => ({ ...item, amount: 0, checked: false }));
}

function buildInitialHouseholdState(unit: RumahUsahaUnitId): GlobalHouseholdState {
  const unitIncomes: ForecastIncomeItem[] = [
    { id: 'inc-snt-1', label: 'Kontribusi Synestra Studio', amount: 0, checked: false },
    { id: 'inc-snt-2', label: 'Kontribusi Imajiro Studio', amount: 0, checked: false },
    { id: 'inc-snt-3', label: 'Kontribusi Clove Studio', amount: 0, checked: false },
    { id: 'inc-snt-4', label: 'Kontribusi Graviora Project', amount: 0, checked: false },
  ];

  return {
    expenses: buildExpenseTemplate(true),
    incomes: unitIncomes,
    kasAwalRumahTangga: 0,
    biayaAdminBankJenius: 0,
    tunai: 0,
    tabunganJeniusRumahTangga: 0,
    tabunganJeniusMakanSiang: 0,
    tabunganTunai: 0,
    syncPostingToFF: false,
    journal: [
      { id: `${unit}-jrn-1`, tgl: '1', uraian: '#Saldo Awal JENIUS', posting: 'Saldo Awal', akun: 'Jenius', debet: 0, kredit: 0, verified: false },
      { id: `${unit}-jrn-2`, tgl: '1', uraian: '#Saldo Awal TUNAI', posting: 'Saldo Awal', akun: 'Tunai', debet: 0, kredit: 0, verified: false },
    ],
    schedules: [
      { id: `${unit}-sch-1`, kebutuhan: 'No Meter PLN', jadwal: 'Setiap tanggal 1', nomorRekening: '-' },
      { id: `${unit}-sch-2`, kebutuhan: 'Wifi / Internet', jadwal: 'Setiap tanggal 1', nomorRekening: '-' },
      { id: `${unit}-sch-3`, kebutuhan: 'Air Galon & Kebutuhan Harian', jadwal: '-', nomorRekening: '-' },
      { id: `${unit}-sch-4`, kebutuhan: 'Iuran Sampah & Keamanan', jadwal: 'Setiap tanggal 1', nomorRekening: '-' },
    ],
    weeklySnacks: [
      { week: 'Minggu Pertama', items: [{ id: `${unit}-snk-1`, name: 'Snack Minggu 1', qty: '1 paket' }] },
      { week: 'Minggu Kedua', items: [{ id: `${unit}-snk-2`, name: 'Snack Minggu 2', qty: '1 paket' }] },
      { week: 'Minggu Ketiga', items: [{ id: `${unit}-snk-3`, name: 'Snack Minggu 3', qty: '1 paket' }] },
      { week: 'Minggu Keempat', items: [{ id: `${unit}-snk-4`, name: 'Snack Minggu 4', qty: '1 paket' }] },
    ],
    needsList: [
      { id: `${unit}-need-1`, no: 1, name: 'Kebutuhan kebersihan & perlengkapan dasar', qty: '1', checked: false },
      { id: `${unit}-need-2`, no: 2, name: 'Tissue, sabun & refill pengharum', qty: '1', checked: false },
      { id: `${unit}-need-3`, no: 3, name: 'Obat-obatan & P3K basecamp', qty: '1', checked: false },
    ],
  };
}

export function RumahTanggaWorkspace({ unit }: { unit: RumahUsahaUnitId }) {
  const { store, hydrated, activePeriodKey, isPeriodLockedForCurrentUser } =
    useWorkspaceStore();
  const fxRate = store.fxRate || 16500;
  const meta = RUMAH_USAHA_META[unit];
  const reportContainerRef = useRef<HTMLDivElement>(null);
  const journalSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ffSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeTab, setActiveTab] = useState<HouseholdTab>('forecasting');
  const [currency, setCurrency] = useState<Currency>('IDR');
  const [data, setData] = useState<GlobalHouseholdState>(() =>
    buildInitialHouseholdState(unit)
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [uploadingJournalId, setUploadingJournalId] = useState<string | null>(null);
  const { isBusy: isUploadingProofBusy, runLocked: runProofUploadLocked } =
    useSubmitLock();
  const { isBusy: isMutatingJournalBusy, runLocked: runJournalMutationLocked } =
    useSubmitLock();
  const { isBusy: isMutatingScheduleBusy, runLocked: runScheduleMutationLocked } =
    useSubmitLock();

  // Tab 2: New journal entry bar
  const [showAddJournal, setShowAddJournal] = useState(false);
  const [newTgl, setNewTgl] = useState('');
  const [newUraian, setNewUraian] = useState('');
  const [newPosting, setNewPosting] = useState<PostingCategory>('Biaya Kebutuhan Rumah Tangga');
  const [newAkun, setNewAkun] = useState<'Jenius' | 'Tunai'>('Jenius');
  const [newDebet, setNewDebet] = useState('');
  const [newKredit, setNewKredit] = useState('');

  // Tab 4: Add new schedule item
  const [newSchedNeed, setNewSchedNeed] = useState('');
  const [newSchedDate, setNewSchedDate] = useState('');
  const [newSchedRek, setNewSchedRek] = useState('');

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const saveSeqRef = useRef<number>(0);
  const pendingFfPayloadRef = useRef<{
    periodKey: string;
    unit: RumahUsahaUnitId;
    ffState: Record<string, unknown>;
  } | null>(null);
  const pendingJournalPayloadRef = useRef<{
    periodKey: string;
    unit: RumahUsahaUnitId;
    journal: JournalRow[];
  } | null>(null);
  const lastFailedPutRef = useRef<Record<string, unknown> | null>(null);

  const executeHouseholdPut = useCallback(
    async (
      bodyPayload: Record<string, unknown>,
      options?: { keepalive?: boolean }
    ) => {
      const seq = ++saveSeqRef.current;
      lastFailedPutRef.current = bodyPayload;
      if (!options?.keepalive) {
        setSaveStatus('saving');
        setSaveError(null);
      }

      try {
        const res = await fetch('/api/finance/rumah-tangga', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          keepalive: options?.keepalive,
          body: JSON.stringify(bodyPayload),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          updatedAt?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal menyimpan data Rumah Tangga (HTTP ${res.status}).`
          );
        }
        if (saveSeqRef.current === seq) {
          invalidateClientFetchCache('/api/finance/rumah-tangga');
          lastFailedPutRef.current = null;
          setLastSavedWib(formatWibHHmm(json.updatedAt));
          setSaveStatus('saved');
          setSaveError(null);
        }
      } catch (err: unknown) {
        if (saveSeqRef.current === seq && !options?.keepalive) {
          setSaveStatus('error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Gagal menyimpan data Rumah Tangga ke database.'
          );
          reportWorkspaceSyncError(err);
        }
      }
    },
    []
  );

  const flushPendingHouseholdSaves = useCallback(
    (keepalive = false) => {
      if (ffSyncTimerRef.current) {
        clearTimeout(ffSyncTimerRef.current);
        ffSyncTimerRef.current = null;
      }
      if (journalSyncTimerRef.current) {
        clearTimeout(journalSyncTimerRef.current);
        journalSyncTimerRef.current = null;
      }
      if (pendingFfPayloadRef.current) {
        const p = pendingFfPayloadRef.current;
        pendingFfPayloadRef.current = null;
        void executeHouseholdPut(
          { periodKey: p.periodKey, unit: p.unit, ffState: p.ffState },
          { keepalive }
        );
      }
      if (pendingJournalPayloadRef.current) {
        const p = pendingJournalPayloadRef.current;
        pendingJournalPayloadRef.current = null;
        void executeHouseholdPut(
          { periodKey: p.periodKey, unit: p.unit, journal: p.journal },
          { keepalive }
        );
      }
    },
    [executeHouseholdPut]
  );

  const handleRetryHousehold = useCallback(() => {
    if (lastFailedPutRef.current) {
      void executeHouseholdPut(lastFailedPutRef.current);
      return;
    }
    setReloadNonce((n) => n + 1);
  }, [executeHouseholdPut]);

  // Hydrate strictly scoped by activePeriodKey AND rumah_usaha_id = unit via RBAC API
  useEffect(() => {
    if (!hydrated || !activePeriodKey) return;
    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    const baseState = buildInitialHouseholdState(unit);
    setData(baseState);
    setSaveStatus('loading');
    setSaveError(null);

    void fetch(
      `/api/finance/rumah-tangga?periodKey=${encodeURIComponent(activePeriodKey)}&unit=${encodeURIComponent(unit)}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          ffState?: Record<string, unknown> | null;
          journalMeta?: HouseholdJournalMetaMap | null;
          journals?: Array<{
            id: string;
            entry_date?: string | null;
            description: string;
            pos_category: string;
            akun?: string;
            debet_idr: number;
            kredit_idr: number;
            verified?: boolean;
            proof_url?: string | null;
          }>;
          updatedAt?: string | null;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !payload.ok) {
          throw new Error(
            payload.error ||
              `Gagal memuat data Rumah Tangga (HTTP ${res.status}).`
          );
        }

        setData((prev) => {
          let merged: GlobalHouseholdState = { ...prev };
          if (payload.ffState) {
            const st = payload.ffState;
            merged = {
              ...merged,
              expenses: Array.isArray(st.expenses)
                ? (st.expenses as ForecastExpenseItem[])
                : merged.expenses,
              incomes: Array.isArray(st.incomes)
                ? (st.incomes as ForecastIncomeItem[])
                : merged.incomes,
              kasAwalRumahTangga:
                typeof st.kasAwalRumahTangga === 'number'
                  ? st.kasAwalRumahTangga
                  : merged.kasAwalRumahTangga,
              biayaAdminBankJenius:
                typeof st.biayaAdminBankJenius === 'number'
                  ? st.biayaAdminBankJenius
                  : merged.biayaAdminBankJenius,
              tunai: typeof st.tunai === 'number' ? st.tunai : merged.tunai,
              tabunganJeniusRumahTangga:
                typeof st.tabunganJeniusRumahTangga === 'number'
                  ? st.tabunganJeniusRumahTangga
                  : merged.tabunganJeniusRumahTangga,
              tabunganJeniusMakanSiang:
                typeof st.tabunganJeniusMakanSiang === 'number'
                  ? st.tabunganJeniusMakanSiang
                  : merged.tabunganJeniusMakanSiang,
              tabunganTunai:
                typeof st.tabunganTunai === 'number'
                  ? st.tabunganTunai
                  : merged.tabunganTunai,
              syncPostingToFF:
                typeof st.syncPostingToFF === 'boolean'
                  ? st.syncPostingToFF
                  : merged.syncPostingToFF,
              schedules: Array.isArray(st.schedules)
                ? (st.schedules as PaymentScheduleAccount[])
                : merged.schedules,
              weeklySnacks: Array.isArray(st.weeklySnacks)
                ? (st.weeklySnacks as WeeklySnackPlan[])
                : merged.weeklySnacks,
              needsList: Array.isArray(st.needsList)
                ? (st.needsList as HouseholdNeedItem[])
                : merged.needsList,
            };
          }

          if (Array.isArray(payload.journals) && payload.journals.length > 0) {
            merged.journal = payload.journals.map((r) => {
              const hydratedFields = resolveHydratedHouseholdJournalFields({
                id: r.id,
                proofUrl: r.proof_url,
                rowAkun: r.akun,
                rowVerified: r.verified,
                journalMeta: payload.journalMeta,
              });
              return {
                id: r.id,
                tgl: r.entry_date?.slice(8, 10) || '01',
                uraian: r.description,
                posting: (POSTING_CATEGORIES.includes(
                  r.pos_category as PostingCategory
                )
                  ? r.pos_category
                  : 'Biaya Lain-lain') as PostingCategory,
                akun: hydratedFields.akun,
                debet: Number(r.debet_idr) || 0,
                kredit: Number(r.kredit_idr) || 0,
                verified: hydratedFields.verified,
                proofUrl: r.proof_url,
              };
            });
          }

          return merged;
        });

        if (payload.updatedAt) {
          setLastSavedWib(formatWibHHmm(payload.updatedAt));
          setSaveStatus('saved');
        } else {
          setLastSavedWib('');
          setSaveStatus('idle');
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || loadSeqRef.current !== myLoadSeq) return;
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data Rumah Tangga dari server.'
        );
      });

    return () => {
      controller.abort();
      flushPendingHouseholdSaves(true);
    };
  }, [hydrated, activePeriodKey, unit, reloadNonce, flushPendingHouseholdSaves]);

  useEffect(() => {
    const onPageHide = () => flushPendingHouseholdSaves(true);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flushPendingHouseholdSaves(true);
    };
  }, [flushPendingHouseholdSaves]);

  const updateData = useCallback(
    (updater: (prev: GlobalHouseholdState) => GlobalHouseholdState) => {
      if (isPeriodLockedForCurrentUser) return;
      setData((prev) => {
        const next = updater(prev);
        if (next.journal !== prev.journal) {
          if (journalSyncTimerRef.current) {
            clearTimeout(journalSyncTimerRef.current);
          }
          const journalSnapshot = next.journal;
          pendingJournalPayloadRef.current = {
            periodKey: activePeriodKey,
            unit,
            journal: journalSnapshot,
          };
          setSaveStatus('saving');
          journalSyncTimerRef.current = setTimeout(() => {
            journalSyncTimerRef.current = null;
            pendingJournalPayloadRef.current = null;
            void executeHouseholdPut({
              periodKey: activePeriodKey,
              unit,
              journal: journalSnapshot,
            });
          }, 450);
        } else {
          if (ffSyncTimerRef.current) {
            clearTimeout(ffSyncTimerRef.current);
          }
          const { journal: _omitJournal, ...ffPayload } = next;
          void _omitJournal;
          const ffRecord = ffPayload as unknown as Record<string, unknown>;
          pendingFfPayloadRef.current = {
            periodKey: activePeriodKey,
            unit,
            ffState: ffRecord,
          };
          setSaveStatus('saving');
          ffSyncTimerRef.current = setTimeout(() => {
            ffSyncTimerRef.current = null;
            pendingFfPayloadRef.current = null;
            void executeHouseholdPut({
              periodKey: activePeriodKey,
              unit,
              ffState: ffRecord,
            });
          }, 450);
        }
        return next;
      });
    },
    [activePeriodKey, unit, isPeriodLockedForCurrentUser, executeHouseholdPut]
  );

  const handleUploadJournalProof = async (
    rowId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isPeriodLockedForCurrentUser) return;
    await runProofUploadLocked(async () => {
      setUploadingJournalId(rowId);
      try {
        const uploaded = await uploadCompressedWebpToStorage({
          file,
          bucket: 'proofs',
          studioId: `ru-${unit}`,
          periodKey: activePeriodKey || '2026-10',
          profile: 'proof',
        });
        updateData((prev) => ({
          ...prev,
          journal: prev.journal.map((x) =>
            x.id === rowId ? { ...x, proofUrl: uploaded.url, verified: true } : x
          ),
        }));
      } catch (err) {
        console.error('Upload bukti jurnal RT gagal:', err);
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Gagal mengunggah bukti transaksi Rumah Tangga.'
        );
        reportWorkspaceSyncError(err);
      } finally {
        setUploadingJournalId(null);
      }
    });
  };

  const fmt = useCallback(
    (idr: number) => {
      const absStr =
        currency === 'IDR'
          ? formatIDR(Math.abs(idr))
          : formatUSD(idrToUsd(Math.abs(idr), fxRate));
      return idr < 0 ? `(${absStr})` : absStr;
    },
    [currency, fxRate]
  );

  // ===========================================================================
  // LIVE CALCULATIONS ACROSS TABS 2 -> 3 -> 1 (Delegated to lib/finance-engine.ts)
  // ===========================================================================
  const householdSummary = useMemo(
    () =>
      calculateHouseholdSummary({
        expenses: data.expenses,
        incomes: data.incomes,
        journal: data.journal,
        kasAwalRumahTangga: data.kasAwalRumahTangga,
        biayaAdminBankJenius: data.biayaAdminBankJenius,
        tunai: data.tunai,
        tabunganJeniusRumahTangga: data.tabunganJeniusRumahTangga,
        tabunganJeniusMakanSiang: data.tabunganJeniusMakanSiang,
        tabunganTunai: data.tabunganTunai,
        syncPostingToFF: data.syncPostingToFF,
        seedCategories: POSTING_CATEGORIES,
        incomeCategories: ['Iuran Kontribusi Rumah', 'Pemasukan Lain-Lain'],
      }),
    [data]
  );

  const journalTotals = useMemo(
    () => ({
      totalDebet: householdSummary.journalSummary.totalDebetIdr,
      totalKredit: householdSummary.journalSummary.totalKreditIdr,
      saldoAkhir: householdSummary.journalSummary.saldoAkhirIdr,
      postingIncome: householdSummary.journalSummary.postingIncomeIdr,
      postingExpense: householdSummary.journalSummary.postingExpenseIdr,
    }),
    [householdSummary.journalSummary]
  );

  const postingGroups = useMemo(() => {
    const map = new Map<
      PostingCategory,
      { rows: JournalRow[]; subtotalDebet: number; subtotalKredit: number; net: number }
    >();
    for (const cat of POSTING_CATEGORIES) {
      const grp = householdSummary.journalSummary.groups[cat];
      map.set(cat, {
        rows: grp?.rows ?? [],
        subtotalDebet: grp?.subtotalDebetIdr ?? 0,
        subtotalKredit: grp?.subtotalKreditIdr ?? 0,
        net: grp?.netIdr ?? 0,
      });
    }
    return map;
  }, [householdSummary.journalSummary]);

  const ffMetrics = useMemo(
    () => ({
      totalEstimasiPengeluaran: householdSummary.totalEstimasiPengeluaran,
      totalCheckedExpense: householdSummary.totalCheckedExpense,
      totalEstimasiPendapatan: householdSummary.totalEstimasiPendapatan,
      estimasiLaba: householdSummary.estimasiLaba,
      pemasukanKas: householdSummary.pemasukanKas,
      danaTerpakai: householdSummary.danaTerpakai,
      totalKasRumahTangga: householdSummary.totalKasRumahTangga,
      totalKasAwalTabungan: householdSummary.totalKasAwalTabungan,
    }),
    [householdSummary]
  );

  const groupedForecastExpenses = useMemo(() => {
    const map = new Map<ExpenseCategoryKey, ForecastExpenseItem[]>();
    for (const c of EXPENSE_CATEGORIES) map.set(c, []);
    for (const item of data.expenses) {
      map.get(item.category)?.push(item);
    }
    return map;
  }, [data.expenses]);

  const handleAddJournalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    const uraian = newUraian.trim();
    if (!uraian) return;
    const row: JournalRow = {
      id: `${unit}-jrn-${Date.now().toString(36)}`,
      tgl: newTgl.trim() || String(new Date().getDate()),
      uraian,
      posting: newPosting,
      akun: newAkun,
      debet: Math.max(0, parseIdrInput(newDebet)),
      kredit: Math.max(0, parseIdrInput(newKredit)),
      verified: false,
    };
    void runJournalMutationLocked(async () => {
      if (journalSyncTimerRef.current) {
        clearTimeout(journalSyncTimerRef.current);
        journalSyncTimerRef.current = null;
      }
      pendingJournalPayloadRef.current = null;
      const nextJournal = [...data.journal, row];
      setData((prev) => ({
        ...prev,
        journal: [...prev.journal, row],
      }));
      setNewTgl('');
      setNewUraian('');
      setNewDebet('');
      setNewKredit('');
      setShowAddJournal(false);
      await executeHouseholdPut({
        periodKey: activePeriodKey,
        unit,
        journal: nextJournal,
      });
    });
  };

  const handleDeleteJournalRow = (rowId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    void runJournalMutationLocked(async () => {
      if (journalSyncTimerRef.current) {
        clearTimeout(journalSyncTimerRef.current);
        journalSyncTimerRef.current = null;
      }
      pendingJournalPayloadRef.current = null;
      setData((prev) => ({
        ...prev,
        journal: prev.journal.filter((x) => x.id !== rowId),
      }));
      await executeHouseholdPut({
        periodKey: activePeriodKey,
        unit,
        deleteJournalId: rowId,
      });
    });
  };

  const handleCopyAccount = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in insecure context.
    }
  };

  const handleAddSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    const cleanNeed = newSchedNeed.trim();
    if (!cleanNeed) return;
    const cleanDate = newSchedDate.trim() || '-';
    const cleanRek = newSchedRek.trim() || '-';
    void runScheduleMutationLocked(
      async () => {
        if (ffSyncTimerRef.current) {
          clearTimeout(ffSyncTimerRef.current);
          ffSyncTimerRef.current = null;
        }
        pendingFfPayloadRef.current = null;
        const newItem: PaymentScheduleAccount = {
          id: `${unit}-sch-${Date.now().toString(36)}`,
          kebutuhan: cleanNeed,
          jadwal: cleanDate,
          nomorRekening: cleanRek,
        };
        const { journal: _omitJournal, ...restState } = data;
        void _omitJournal;
        const ffRecord = {
          ...restState,
          schedules: [...data.schedules, newItem],
        } as unknown as Record<string, unknown>;
        setData((prev) => ({
          ...prev,
          schedules: [...prev.schedules, newItem],
        }));
        setNewSchedNeed('');
        setNewSchedDate('');
        setNewSchedRek('');
        await executeHouseholdPut({
          periodKey: activePeriodKey,
          unit,
          ffState: ffRecord,
        });
      },
      { minLockMs: 300 }
    );
  };

  const exportCsvRows = useMemo(() => {
    if (activeTab === 'journal' || activeTab === 'posting') {
      return data.journal.map((r) => ({
        TGL: r.tgl,
        URAIAN: r.uraian,
        POSTING: r.posting,
        AKUN: r.akun,
        DEBET_IDR: r.debet,
        KREDIT_IDR: r.kredit,
        VERIFIED: r.verified ? 'v' : '',
      }));
    }
    return data.expenses.map((e) => ({
      No: e.no,
      Kategori: e.category,
      Item: e.label,
      Estimasi_IDR: e.amount,
      Tercentang: e.checked ? 'YA' : 'TIDAK',
    }));
  }, [activeTab, data]);

  const exportDocSections: DocSectionSpec[] = useMemo(
    () => [
      {
        heading: `01. FF Rumah Tangga — ${meta.title}`,
        metrics: [
          { label: 'Total Estimasi Pendapatan', value: fmt(ffMetrics.totalEstimasiPendapatan) },
          { label: 'Total Estimasi Pengeluaran', value: fmt(ffMetrics.totalEstimasiPengeluaran) },
          { label: 'Estimasi Laba', value: fmt(ffMetrics.estimasiLaba) },
          { label: 'Total Kas Rumah Tangga', value: fmt(ffMetrics.totalKasRumahTangga) },
        ],
      },
      {
        heading: `02. ${meta.journalTitle}`,
        tableHeaders: ['TGL', 'Uraian', 'Posting', 'Akun', 'Debet', 'Kredit', 'V'],
        tableRows: data.journal.map((r) => [
          r.tgl,
          r.uraian,
          r.posting,
          r.akun,
          fmt(r.debet),
          fmt(r.kredit),
          r.verified ? 'v' : '-',
        ]),
      },
    ],
    [fmt, ffMetrics, data.journal, meta.title, meta.journalTitle]
  );

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] p-8 flex items-center justify-center">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat {meta.title}...
        </span>
      </div>
    );
  }

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div
        ref={reportContainerRef}
        className="max-w-[1600px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5 md:space-y-6"
      >
        {/* ================= HEADER + 4-TAB CONNECTED WORKFLOW ================= */}
        <header className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
                {meta.title}
              </h1>
              <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {meta.badgeLabel} · {store.activeMonth}
              </span>
              {data.syncPostingToFF && (
                <span className="rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/30 px-3 py-1 text-[11px] font-semibold">
                  Realisasi Posting Tersinkron ✓
                </span>
              )}
              {isPeriodLockedForCurrentUser && (
                <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 px-3 py-1 text-[11px] font-semibold">
                  🔒 Periode Terkunci (Read-Only)
                </span>
              )}
              {saveStatus === 'loading' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Memuat...
                </span>
              )}
              {saveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#845E7D] animate-pulse" />
                  Menyimpan...
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                  Tersimpan ✓{lastSavedWib ? ` ${lastSavedWib} WIB` : ''}
                </span>
              )}
              {saveStatus === 'error' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                  Gagal Sinkronisasi
                </span>
              )}
            </div>

            <GlobalCommandSearchTrigger
              studioScopeLabel={meta.scopeLabel}
              allowStudioSwitch={false}
              showMonthSelector
              showCurrencyToggle
              currency={currency}
              onCurrencyChange={(c) => setCurrency(c as Currency)}
              exportConfig={{
                fileNamePrefix: `Santer_Household_${activeTab}`,
                csvRows: exportCsvRows,
                docTitle: `Financial Rumah Tangga — ${meta.title}`,
                docSubtitle: `Workflow 4-Tab Terhubung (FF, Jurnal, Posting, Notes) | Kurs Rp ${fxRate.toLocaleString('id-ID')}/USD`,
                docSections: exportDocSections,
                executiveSlides: buildHouseholdExportSlides({
                  activeMonth: store.activeMonth,
                  fxRate,
                  totalEstimasiPengeluaran: ffMetrics.totalEstimasiPengeluaran,
                  totalEstimasiPendapatan: ffMetrics.totalEstimasiPendapatan,
                  estimasiLaba: ffMetrics.estimasiLaba,
                  kasAwalJenius: data.kasAwalRumahTangga,
                  danaTerpakai: ffMetrics.danaTerpakai,
                  totalKasRumahTangga: ffMetrics.totalKasRumahTangga,
                  tabunganJenius: data.tabunganJeniusRumahTangga,
                  tabunganTunai: data.tunai + data.tabunganTunai,
                  expenseCategories: EXPENSE_CATEGORIES.map((category) => ({
                    category,
                    estimasi: (groupedForecastExpenses.get(category) ?? []).reduce(
                      (s, it) => s + Math.max(0, safeIDR(it.amount)),
                      0
                    ),
                    aktual: postingGroups.get(category)?.subtotalKredit ?? 0,
                  })),
                  incomes: data.incomes.map((i) => ({
                    label: i.label,
                    amount: i.amount,
                    checked: i.checked,
                  })),
                }),
              }}
            />
          </div>

          {saveError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="text-xs text-rose-700 dark:text-rose-200">
                <strong className="font-semibold">
                  Sinkronisasi {meta.title} Gagal:
                </strong>{' '}
                {saveError}
              </div>
              <button
                type="button"
                onClick={handleRetryHousehold}
                className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0"
              >
                Coba Simpan Ulang
              </button>
            </div>
          )}

          {/* 4 Connected Horizontal Internal Tabs */}
          <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 sm:gap-1.5 whitespace-nowrap pb-1">
            {(
              [
                { id: 'forecasting', label: '1. FF Rumah Tangga' },
                { id: 'journal', label: `2. Jurnal Keuangan (${data.journal.length})` },
                { id: 'posting', label: '3. Posting Keuangan (Auto-Grouped)' },
                { id: 'notes', label: '4. Notes, Rekening & Rincian' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={activeTab === tab.id ? 'glass-pill-active' : 'glass-pill'}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </header>

        {/* =====================================================================
            TAB 1: FF RUMAH TANGGA (FORECASTING & KAS)
        ===================================================================== */}
        {activeTab === 'forecasting' && (
          <div className="space-y-6">
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl p-5 bg-white dark:bg-[#161419] border border-zinc-200/80 dark:border-white/10 shadow-[0_8px_30px_rgb(0,0,0,0.04)] space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Estimasi Pendapatan
                </div>
                <div className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-[#F3EEF2] truncate">
                  {fmt(ffMetrics.totalEstimasiPendapatan)}
                </div>
                <div className="text-[11px] text-[#4E7A56] dark:text-[#7CA982] font-medium tabular-nums">
                  Aktual Posting: {fmt(journalTotals.postingIncome)}
                </div>
              </div>

              <div className="rounded-2xl p-5 bg-white dark:bg-[#161419] border border-zinc-200/80 dark:border-white/10 shadow-[0_8px_30px_rgb(0,0,0,0.04)] space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Estimasi Pengeluaran
                </div>
                <div className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-[#F3EEF2] truncate">
                  {fmt(ffMetrics.totalEstimasiPengeluaran)}
                </div>
                <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium tabular-nums">
                  Aktual Posting: {fmt(journalTotals.postingExpense)}
                </div>
              </div>

              <div className="rounded-2xl p-5 bg-white dark:bg-[#161419] border border-zinc-200/80 dark:border-white/10 shadow-[0_8px_30px_rgb(0,0,0,0.04)] space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Estimasi Laba Bersih
                </div>
                <div
                  className={`text-xl sm:text-2xl font-bold tracking-tight tabular-nums truncate ${
                    ffMetrics.estimasiLaba >= 0
                      ? 'text-[#4E7A56] dark:text-[#7CA982]'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmt(ffMetrics.estimasiLaba)}
                </div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Pendapatan &minus; Pengeluaran
                </div>
              </div>
            </section>

            <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* LEFT COLUMN (7 Cols): Estimasi Pengeluaran */}
              <div className="xl:col-span-7 glass-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Estimasi Pengeluaran (22 Pos · 7 Kategori)
                  </h2>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span className="glass-pill text-zinc-700 dark:text-zinc-200">
                      Estimasi: <strong>{fmt(ffMetrics.totalEstimasiPengeluaran)}</strong>
                    </span>
                    <span className="rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 px-3 py-1 font-semibold">
                      Aktual Posting: {fmt(journalTotals.postingExpense)}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {EXPENSE_CATEGORIES.map((category) => {
                    const items = groupedForecastExpenses.get(category) ?? [];
                    const catEstimasi = items.reduce(
                      (s, it) => s + Math.max(0, safeIDR(it.amount)),
                      0
                    );
                    const catAktual = postingGroups.get(category)?.subtotalKredit ?? 0;

                    return (
                      <div key={category}>
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-900/[0.03] dark:bg-white/[0.04] px-5 py-2.5 text-xs">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {category}
                          </span>
                          <div className="flex items-center gap-3 tabular-nums">
                            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              Aktual Tab 3:{' '}
                              <strong className="text-zinc-900 dark:text-zinc-100">
                                {fmt(catAktual)}
                              </strong>
                            </span>
                            <span className="font-sans tracking-tight font-bold text-zinc-900 dark:text-white">
                              {fmt(catEstimasi)}
                            </span>
                          </div>
                        </div>

                        <div className="divide-y divide-zinc-200/40 dark:divide-white/5">
                          {items.map((item) => (
                            <div
                              key={item.id}
                              className={`flex items-center justify-between gap-3 px-5 py-2 transition-colors ${
                                item.checked
                                  ? 'bg-[#7CA982]/[0.06]'
                                  : 'hover:bg-white/70 dark:hover:bg-[#1C1920]'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <button
                                  type="button"
                                  disabled={isPeriodLockedForCurrentUser}
                                  onClick={() =>
                                    updateData((prev) => ({
                                      ...prev,
                                      expenses: prev.expenses.map((x) =>
                                        x.id === item.id ? { ...x, checked: !x.checked } : x
                                      ),
                                    }))
                                  }
                                  aria-label={`Centang ${item.label}`}
                                  className={`h-5 w-5 shrink-0 rounded-md border text-[11px] font-bold transition-colors disabled:opacity-50 ${
                                    item.checked
                                      ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 border-transparent'
                                      : 'bg-white/75 dark:bg-[#161419] border-zinc-300 dark:border-white/20 text-transparent hover:text-zinc-400'
                                  }`}
                                >
                                  ✓
                                </button>
                                <span className="w-5 shrink-0 font-sans tracking-tight text-[11px] text-zinc-400 tabular-nums">
                                  {item.no}.
                                </span>
                                <span className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                                  {item.label}
                                </span>
                              </div>

                              <div className="flex items-center shrink-0">
                                <span className="text-[11px] text-zinc-400 mr-1">
                                  {currency === 'IDR' ? 'Rp' : '$'}
                                </span>
                                <input
                                  type="text"
                                  disabled={isPeriodLockedForCurrentUser}
                                  inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
                                  aria-label={`Estimasi ${item.label}`}
                                  value={
                                    currency === 'IDR'
                                      ? formatIdrInput(item.amount)
                                      : String(safeUSD(item.amount / fxRate))
                                  }
                                  onChange={(e) => {
                                    const nextIdr =
                                      currency === 'IDR'
                                        ? parseIdrInput(e.target.value)
                                        : Math.max(
                                            0,
                                            safeIDR(
                                              (Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) *
                                                fxRate
                                            )
                                          );
                                    updateData((prev) => ({
                                      ...prev,
                                      expenses: prev.expenses.map((x) =>
                                        x.id === item.id ? { ...x, amount: nextIdr } : x
                                      ),
                                    }));
                                  }}
                                  className="w-28 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight text-xs font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between border-t border-zinc-200/70 dark:border-white/15 bg-zinc-900/[0.04] dark:bg-white/[0.05] px-5 py-3.5 text-xs font-bold">
                  <span>TOTAL ESTIMASI PENGELUARAN</span>
                  <span className="text-sm font-sans tracking-tight tabular-nums">
                    {fmt(ffMetrics.totalEstimasiPengeluaran)}
                  </span>
                </div>
              </div>

              {/* RIGHT COLUMN (5 Cols): Estimasi Pendapatan + Bottom Cards */}
              <div className="xl:col-span-5 space-y-6">
                <div className="glass-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {meta.incomeTitle}
                    </h2>
                    <span className="rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/30 px-3 py-1 text-xs font-semibold tabular-nums">
                      Aktual Posting: {fmt(journalTotals.postingIncome)}
                    </span>
                  </div>

                  <div className="divide-y divide-zinc-200/50 dark:divide-white/10">
                    {data.incomes.map((inc) => (
                      <div
                        key={inc.id}
                        className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            disabled={isPeriodLockedForCurrentUser}
                            onClick={() =>
                              updateData((prev) => ({
                                ...prev,
                                incomes: prev.incomes.map((x) =>
                                  x.id === inc.id ? { ...x, checked: !x.checked } : x
                                ),
                              }))
                            }
                            aria-label={`Centang ${inc.label}`}
                            className={`h-5 w-5 shrink-0 rounded-md border text-[11px] font-bold transition-colors disabled:opacity-50 ${
                              inc.checked
                                ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 border-transparent'
                                : 'bg-white/75 dark:bg-[#161419] border-zinc-300 dark:border-white/20 text-transparent hover:text-zinc-400'
                            }`}
                          >
                            ✓
                          </button>
                          <span className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            {inc.label}
                          </span>
                        </div>

                        <div className="flex items-center shrink-0">
                          <span className="text-[11px] text-zinc-400 mr-1">
                            {currency === 'IDR' ? 'Rp' : '$'}
                          </span>
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
                            aria-label={`Estimasi ${inc.label}`}
                            value={
                              currency === 'IDR'
                                ? formatIdrInput(inc.amount)
                                : String(safeUSD(inc.amount / fxRate))
                            }
                            onChange={(e) => {
                              const nextIdr =
                                currency === 'IDR'
                                  ? parseIdrInput(e.target.value)
                                  : Math.max(
                                      0,
                                      safeIDR(
                                        (Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) *
                                          fxRate
                                      )
                                    );
                              updateData((prev) => ({
                                ...prev,
                                incomes: prev.incomes.map((x) =>
                                  x.id === inc.id ? { ...x, amount: nextIdr } : x
                                ),
                              }));
                            }}
                            className="w-28 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight text-xs font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-zinc-200/70 dark:border-white/15 bg-zinc-900/[0.04] dark:bg-white/[0.05] px-5 py-3.5 text-xs font-bold">
                    <span>TOTAL ESTIMASI PENDAPATAN</span>
                    <span className="text-sm font-sans tracking-tight tabular-nums text-[#4E7A56] dark:text-[#5E9E7E]">
                      {fmt(ffMetrics.totalEstimasiPendapatan)}
                    </span>
                  </div>
                </div>

                {/* NOTES Card (Transferred) */}
                <div className="glass-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      NOTES · Transferred
                    </h3>
                    <button
                      type="button"
                      disabled={isPeriodLockedForCurrentUser}
                      onClick={() =>
                        updateData((prev) => ({
                          ...prev,
                          syncPostingToFF: !prev.syncPostingToFF,
                        }))
                      }
                      className={data.syncPostingToFF ? 'glass-pill-active' : 'glass-pill'}
                    >
                      {data.syncPostingToFF ? 'Sumber: Aktual Jurnal (Tab 3)' : 'Sumber: Item Tercentang'}
                    </button>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-zinc-600 dark:text-zinc-300">
                      {data.syncPostingToFF
                        ? 'Total Aktual Pengeluaran Jurnal'
                        : 'Auto-sum Item Pengeluaran Tercentang [✓]'}
                    </span>
                    <span className="text-xl font-bold font-sans tracking-tight tabular-nums text-zinc-900 dark:text-white">
                      {fmt(ffMetrics.danaTerpakai)}
                    </span>
                  </div>
                </div>

                {/* TOTAL KAS RUMAH TANGGA Card */}
                <div className="glass-card overflow-hidden">
                  <div className="border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-3.5 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      TOTAL KAS RUMAH TANGGA
                    </h3>
                    <span className="text-[11px] font-sans tracking-tight text-zinc-500 dark:text-zinc-400">
                      {data.syncPostingToFF ? 'Mode: Sinkron Jurnal' : 'Mode: Forecasting'}
                    </span>
                  </div>
                  <div className="divide-y divide-zinc-200/50 dark:divide-white/10 text-xs">
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="font-medium text-zinc-600 dark:text-zinc-300">
                        KAS AWAL RUMAH TANGGA
                      </span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.kasAwalRumahTangga)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            kasAwalRumahTangga: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">PEMASUKAN</span>
                      <span className="font-sans tracking-tight font-semibold tabular-nums text-[#4E7A56] dark:text-[#5E9E7E]">
                        + {fmt(ffMetrics.pemasukanKas)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">DANA TERPAKAI</span>
                      <span className="font-sans tracking-tight font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        - {fmt(ffMetrics.danaTerpakai)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">
                        BIAYA ADMIN BANK JENIUS
                      </span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.biayaAdminBankJenius)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            biayaAdminBankJenius: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">TUNAI</span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.tunai)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            tunai: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-5 py-3.5 font-bold">
                      <span>TOTAL KAS JENIUS &amp; RUMAH TANGGA</span>
                      <span className="text-base font-sans tracking-tight tabular-nums">
                        {fmt(ffMetrics.totalKasRumahTangga)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* KAS TABUNGAN PER AWAL BULAN Card */}
                <div className="glass-card overflow-hidden">
                  <div className="border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-3.5">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      KAS TABUNGAN PER AWAL BULAN
                    </h3>
                  </div>
                  <div className="divide-y divide-zinc-200/50 dark:divide-white/10 text-xs">
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">
                        KAS AWAL JENIUS - RUMAH TANGGA
                      </span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.tabunganJeniusRumahTangga)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            tabunganJeniusRumahTangga: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">
                        KAS AWAL JENIUS - MAKAN SIANG
                      </span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.tabunganJeniusMakanSiang)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            tabunganJeniusMakanSiang: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between px-5 py-2.5">
                      <span className="text-zinc-600 dark:text-zinc-300">TUNAI</span>
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        inputMode="numeric"
                        value={formatIdrInput(data.tabunganTunai)}
                        onChange={(e) =>
                          updateData((prev) => ({
                            ...prev,
                            tabunganTunai: parseIdrInput(e.target.value),
                          }))
                        }
                        className="w-32 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-2.5 py-1 text-right font-sans tracking-tight font-semibold tabular-nums focus:outline-none disabled:opacity-60"
                      />
                    </div>
                    <div className="flex items-center justify-between bg-zinc-900/[0.04] dark:bg-white/[0.05] px-5 py-3 font-bold">
                      <span>TOTAL KAS AWAL TABUNGAN</span>
                      <span className="text-sm font-sans tracking-tight tabular-nums">
                        {fmt(ffMetrics.totalKasAwalTabungan)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 2: JURNAL KEUANGAN (FLUKTUATIF)
        ===================================================================== */}
        {activeTab === 'journal' && (
          <div className="space-y-6">
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="glass-card p-5 space-y-1">
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Total Debet (Pemasukan)
                </div>
                <div className="text-2xl font-bold font-sans tracking-tight tabular-nums text-[#4E7A56] dark:text-[#5E9E7E]">
                  {fmt(journalTotals.totalDebet)}
                </div>
              </div>
              <div className="glass-card p-5 space-y-1">
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Total Kredit (Pengeluaran)
                </div>
                <div className="text-2xl font-bold font-sans tracking-tight tabular-nums text-rose-600 dark:text-rose-400">
                  {fmt(journalTotals.totalKredit)}
                </div>
              </div>
              <div
                className={`rounded-2xl p-5 border backdrop-blur-xl space-y-1 shadow-[0_8px_30px_rgb(0,0,0,0.04)] ${
                  journalTotals.saldoAkhir < 0
                    ? 'bg-rose-600/90 text-white border-rose-400/50'
                    : 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 border-transparent'
                }`}
              >
                <div className="text-xs font-sans tracking-tight uppercase tracking-wider opacity-80">
                  SALDO AKHIR &gt;&gt;&gt;
                </div>
                <div className="text-2xl font-bold font-sans tracking-tight tabular-nums">
                  {fmt(journalTotals.saldoAkhir)}
                </div>
              </div>
            </section>

            <section className="glass-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {meta.journalTitle}
                </h2>
                {!isPeriodLockedForCurrentUser && (
                  <button
                    type="button"
                    onClick={() => setShowAddJournal((p) => !p)}
                    className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    + Tambah Transaksi
                  </button>
                )}
              </div>

              {showAddJournal && !isPeriodLockedForCurrentUser && (
                <form
                  onSubmit={handleAddJournalSubmit}
                  className="grid grid-cols-1 gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] p-4 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-1">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      TGL
                    </label>
                    <input
                      type="text"
                      value={newTgl}
                      onChange={(e) => setNewTgl(e.target.value)}
                      placeholder="17"
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      URAIAN
                    </label>
                    <input
                      type="text"
                      required
                      value={newUraian}
                      onChange={(e) => setNewUraian(e.target.value)}
                      placeholder="Deskripsi transaksi..."
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      POSTING
                    </label>
                    <select
                      value={newPosting}
                      onChange={(e) => setNewPosting(e.target.value as PostingCategory)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                    >
                      {POSTING_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-1">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      AKUN
                    </label>
                    <select
                      value={newAkun}
                      onChange={(e) => setNewAkun(e.target.value as 'Jenius' | 'Tunai')}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-1.5 text-xs focus:outline-none"
                    >
                      <option value="Jenius">Jenius</option>
                      <option value="Tunai">Tunai</option>
                    </select>
                  </div>
                  <div className="sm:col-span-1">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      DEBET
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newDebet ? formatIdrInput(newDebet) : ''}
                      onChange={(e) =>
                        setNewDebet(
                          e.target.value.replace(/\D/g, '')
                            ? String(parseIdrInput(e.target.value))
                            : ''
                        )
                      }
                      placeholder="0"
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-1.5 text-xs text-right tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      KREDIT
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newKredit ? formatIdrInput(newKredit) : ''}
                      onChange={(e) =>
                        setNewKredit(
                          e.target.value.replace(/\D/g, '')
                            ? String(parseIdrInput(e.target.value))
                            : ''
                        )
                      }
                      placeholder="0"
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-1.5 text-xs text-right tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-1.5">
                    <button
                      type="submit"
                      disabled={isMutatingJournalBusy || isPeriodLockedForCurrentUser}
                      className="glass-pill-active flex-1 disabled:opacity-50"
                    >
                      {isMutatingJournalBusy ? 'Menyimpan...' : 'Simpan'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddJournal(false)}
                      className="glass-pill"
                    >
                      Batal
                    </button>
                  </div>
                </form>
              )}

              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-3 w-16 text-center">TGL</th>
                      <th className="py-3 px-4">URAIAN</th>
                      <th className="py-3 px-3">POSTING</th>
                      <th className="py-3 px-3 w-28">AKUN</th>
                      <th className="py-3 px-3 text-right">DEBET ({currency})</th>
                      <th className="py-3 px-3 text-right">KREDIT ({currency})</th>
                      <th className="py-3 px-3 text-center w-20">VERIFIED</th>
                      <th className="py-3 px-2 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {data.journal.map((row) => (
                      <tr
                        key={row.id}
                        className="group hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                      >
                        <td className="py-2 px-2 text-center">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            value={row.tgl}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id ? { ...x, tgl: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-12 rounded bg-transparent text-center font-sans tracking-tight text-xs focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            value={row.uraian}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id ? { ...x, uraian: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-full rounded bg-transparent px-1.5 py-1 font-medium text-zinc-900 dark:text-zinc-100 focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <select
                            disabled={isPeriodLockedForCurrentUser}
                            value={row.posting}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id
                                    ? { ...x, posting: e.target.value as PostingCategory }
                                    : x
                                ),
                              }))
                            }
                            className="rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-[11px] focus:outline-none"
                          >
                            {POSTING_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <select
                            disabled={isPeriodLockedForCurrentUser}
                            value={row.akun}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id
                                    ? { ...x, akun: e.target.value as 'Jenius' | 'Tunai' }
                                    : x
                                ),
                              }))
                            }
                            className="rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-[11px] focus:outline-none"
                          >
                            <option value="Jenius">Jenius</option>
                            <option value="Tunai">Tunai</option>
                          </select>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
                            value={
                              currency === 'IDR'
                                ? formatIdrInput(row.debet)
                                : String(safeUSD(row.debet / fxRate))
                            }
                            onChange={(e) => {
                              const nextVal =
                                currency === 'IDR'
                                  ? parseIdrInput(e.target.value)
                                  : Math.max(
                                      0,
                                      safeIDR(
                                        (Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) *
                                          fxRate
                                      )
                                    );
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id ? { ...x, debet: nextVal } : x
                                ),
                              }));
                            }}
                            className="w-28 rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-right font-sans tracking-tight tabular-nums text-[#4E7A56] dark:text-[#5E9E7E] focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-3 text-right">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
                            value={
                              currency === 'IDR'
                                ? formatIdrInput(row.kredit)
                                : String(safeUSD(row.kredit / fxRate))
                            }
                            onChange={(e) => {
                              const nextVal =
                                currency === 'IDR'
                                  ? parseIdrInput(e.target.value)
                                  : Math.max(
                                      0,
                                      safeIDR(
                                        (Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) *
                                          fxRate
                                      )
                                    );
                              updateData((prev) => ({
                                ...prev,
                                journal: prev.journal.map((x) =>
                                  x.id === row.id ? { ...x, kredit: nextVal } : x
                                ),
                              }));
                            }}
                            className="w-28 rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-right font-sans tracking-tight tabular-nums text-rose-600 dark:text-rose-400 focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <div className="inline-flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              disabled={isPeriodLockedForCurrentUser}
                              onClick={() =>
                                updateData((prev) => ({
                                  ...prev,
                                  journal: prev.journal.map((x) =>
                                    x.id === row.id ? { ...x, verified: !x.verified } : x
                                  ),
                                }))
                              }
                              className={`h-6 w-6 rounded-full border text-xs font-bold transition-colors ${
                                row.verified
                                  ? 'bg-[#7CA982]/20 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/30 border-transparent'
                                  : 'bg-white/70 dark:bg-[#161419] border-zinc-300 dark:border-white/20 text-zinc-400'
                              }`}
                            >
                              {row.verified ? 'v' : '·'}
                            </button>
                            <label
                              title={row.proofUrl ? 'Ganti bukti transaksi' : 'Upload bukti (WebP -> proofs)'}
                              className={`cursor-pointer rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50 ${isUploadingProofBusy ? 'opacity-60 pointer-events-none' : ''}`}
                            >
                              {uploadingJournalId === row.id
                                ? UPLOAD_STATUS_CONVERTING
                                : row.proofUrl
                                  ? 'SS ✓'
                                  : 'SS'}
                              <input
                                type="file"
                                accept="image/*"
                                disabled={isPeriodLockedForCurrentUser || isUploadingProofBusy}
                                onChange={(e) => void handleUploadJournalProof(row.id, e)}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </td>
                        <td className="py-2 px-2 text-center">
                          {!isPeriodLockedForCurrentUser && (
                            <button
                              type="button"
                              disabled={isMutatingJournalBusy}
                              onClick={() => handleDeleteJournalRow(row.id)}
                              aria-label={`Hapus ${row.uraian}`}
                              className="text-sm text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-red-500 disabled:opacity-40"
                            >
                              ×
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 3: POSTING KEUANGAN (AUTO-GROUPED, ZERO #NUM!)
        ===================================================================== */}
        {activeTab === 'posting' && (
          <div className="space-y-6">
            <section className="glass-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Auto-Grouped dari Jurnal Keuangan ({data.journal.length} Entri)
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Total Pemasukan: <strong>{fmt(journalTotals.postingIncome)}</strong> · Total Pengeluaran:{' '}
                  <strong>{fmt(journalTotals.postingExpense)}</strong>
                </p>
              </div>
              <button
                type="button"
                disabled={isPeriodLockedForCurrentUser}
                onClick={() => {
                  updateData((prev) => ({ ...prev, syncPostingToFF: true }));
                  setActiveTab('forecasting');
                }}
                className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-5 py-2 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                Sinkronkan Realisasi Posting ke FF Rumah Tangga &rarr;
              </button>
            </section>

            <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {POSTING_DISPLAY_GROUPS.map((group) => {
                const bucket = postingGroups.get(group.category);
                const rows = bucket?.rows ?? [];
                const subtotal = bucket?.net ?? 0;

                return (
                  <div key={group.category} className="glass-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-3.5">
                      <div>
                        <span
                          className={`mr-2 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            group.type === 'income'
                              ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {group.type === 'income' ? 'Pemasukan' : 'Biaya'}
                        </span>
                        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {group.category}
                        </span>
                      </div>
                      <span className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3 py-1 text-xs font-sans tracking-tight font-bold tabular-nums">
                        {fmt(subtotal)}
                      </span>
                    </div>

                    {rows.length === 0 ? (
                      <div className="py-5 text-center text-xs text-zinc-400">
                        Belum ada transaksi pada pos {group.category}.
                      </div>
                    ) : (
                      <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                        <table className="w-full min-w-[360px] text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                              <th className="py-2.5 px-4 w-16">TGL</th>
                              <th className="py-2.5 px-3">URAIAN</th>
                              <th className="py-2.5 px-4 text-right">JUMLAH</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200/50 dark:divide-white/10">
                            {rows.map((r) => {
                              const amount = group.type === 'income' ? r.debet : r.kredit;
                              return (
                                <tr key={r.id} className="hover:bg-white/70 dark:hover:bg-[#1C1920]">
                                  <td className="py-2.5 px-4 font-sans tracking-tight text-zinc-500 dark:text-zinc-400">
                                    {r.tgl}
                                  </td>
                                  <td className="py-2.5 px-3 font-medium text-zinc-900 dark:text-zinc-100">
                                    {r.uraian}
                                  </td>
                                  <td className="py-2.5 px-4 text-right font-sans tracking-tight font-semibold tabular-nums">
                                    {fmt(amount)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 4: NOTES, REKENING & RINCIAN KEBUTUHAN
        ===================================================================== */}
        {activeTab === 'notes' && (
          <div className="space-y-6">
            <section className="glass-card overflow-hidden">
              <div className="border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Tabel NOTES Rekening &amp; Jadwal Pembayaran Rutin ({meta.title})
                </h2>
              </div>
              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-5">Kebutuhan / Pos</th>
                      <th className="py-3 px-4">Jadwal Rutin</th>
                      <th className="py-3 px-4">Nomor Rekening / Tujuan</th>
                      <th className="py-3 px-4 text-right">Salin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {data.schedules.map((sch) => (
                      <tr key={sch.id} className="hover:bg-white/70 dark:hover:bg-[#1C1920]">
                        <td className="py-2.5 px-5 font-semibold">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            value={sch.kebutuhan}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                schedules: prev.schedules.map((x) =>
                                  x.id === sch.id ? { ...x, kebutuhan: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-full bg-transparent focus:outline-none"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-zinc-600 dark:text-zinc-300">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            value={sch.jadwal}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                schedules: prev.schedules.map((x) =>
                                  x.id === sch.id ? { ...x, jadwal: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-full bg-transparent focus:outline-none"
                          />
                        </td>
                        <td className="py-2.5 px-4 font-sans tracking-tight text-zinc-800 dark:text-zinc-200">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            value={sch.nomorRekening}
                            onChange={(e) =>
                              updateData((prev) => ({
                                ...prev,
                                schedules: prev.schedules.map((x) =>
                                  x.id === sch.id ? { ...x, nomorRekening: e.target.value } : x
                                ),
                              }))
                            }
                            className="w-full bg-transparent focus:outline-none"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleCopyAccount(sch.id, sch.nomorRekening)}
                            className="glass-pill text-[11px] font-medium"
                          >
                            {copiedId === sch.id ? 'Tersalin ✓' : 'Copy'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {!isPeriodLockedForCurrentUser && (
                <form
                  onSubmit={handleAddSchedule}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 border-t border-zinc-200/60 dark:border-white/[0.06] bg-white/40 dark:bg-white/[0.02] p-4"
                >
                  <input
                    type="text"
                    value={newSchedNeed}
                    onChange={(e) => setNewSchedNeed(e.target.value)}
                    placeholder="Kebutuhan baru..."
                    className="sm:col-span-4 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newSchedDate}
                    onChange={(e) => setNewSchedDate(e.target.value)}
                    placeholder="Jadwal (cth: Setiap tanggal 1)..."
                    className="sm:col-span-3 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newSchedRek}
                    onChange={(e) => setNewSchedRek(e.target.value)}
                    placeholder="Nomor rekening / Keterangan..."
                    className="sm:col-span-3 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={
                      isMutatingScheduleBusy || isPeriodLockedForCurrentUser
                    }
                    className="sm:col-span-2 glass-pill-active disabled:opacity-50"
                  >
                    {isMutatingScheduleBusy ? 'Menyimpan...' : '+ Tambah Rekening'}
                  </button>
                </form>
              )}
            </section>

            <section className="glass-card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Rincian Snack Mingguan (Minggu 1 – Minggu 4)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {data.weeklySnacks.map((plan) => (
                  <div
                    key={plan.week}
                    className="rounded-2xl border border-white/80 dark:border-white/10 bg-white/60 dark:bg-zinc-900/50 p-4 space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-zinc-900 dark:text-white border-b border-zinc-200/60 dark:border-white/[0.06] pb-2">
                      {plan.week}
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {plan.items.map((snk) => (
                        <li key={snk.id} className="flex items-center justify-between gap-2">
                          <span className="text-zinc-700 dark:text-zinc-200">{snk.name}</span>
                          <span className="rounded-full bg-zinc-900/5 dark:bg-white/10 px-2.5 py-0.5 font-sans tracking-tight text-[11px] font-semibold">
                            {snk.qty}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>

            <section className="glass-card overflow-hidden">
              <div className="border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Daftar Kebutuhan Rumah Tangga ({data.needsList.length} Item)
                </h2>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  ✓ {data.needsList.filter((n) => n.checked).length}/{data.needsList.length} Terbeli
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-x-6 px-5 py-3">
                {data.needsList.map((need) => (
                  <div
                    key={need.id}
                    className="flex items-center justify-between gap-3 py-2 border-b border-zinc-200/50 dark:border-white/10 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={isPeriodLockedForCurrentUser}
                        onClick={() =>
                          updateData((prev) => ({
                            ...prev,
                            needsList: prev.needsList.map((x) =>
                              x.id === need.id ? { ...x, checked: !x.checked } : x
                            ),
                          }))
                        }
                        className={`h-5 w-5 rounded-md border text-[11px] font-bold transition-colors ${
                          need.checked
                            ? 'bg-[#7CA982]/20 text-[#4E7A56] dark:text-[#5E9E7E] border border-[#7CA982]/30 border-transparent'
                            : 'bg-white/75 dark:bg-[#161419] border-zinc-300 dark:border-white/20 text-transparent'
                        }`}
                      >
                        ✓
                      </button>
                      <span className="font-sans tracking-tight text-zinc-400 w-5">{need.no}.</span>
                      <span
                        className={
                          need.checked
                            ? 'line-through text-zinc-400'
                            : 'font-medium text-zinc-800 dark:text-zinc-200'
                        }
                      >
                        {need.name}
                      </span>
                    </div>
                    <span className="rounded-full bg-zinc-900/5 dark:bg-white/10 px-2.5 py-0.5 font-sans tracking-tight text-[11px] font-semibold">
                      {need.qty}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="glass-card overflow-hidden">
              <div className="border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Struktur Sub-Bagian Jurnal Keuangan Rumah Tangga
                </h2>
              </div>
              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-5">Kategori Posting</th>
                      <th className="py-3 px-3">Tipe</th>
                      <th className="py-3 px-4">Sub-bagian / Akun</th>
                      <th className="py-3 px-5">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {STRUCTURE_REFERENCE.map((ref) => (
                      <tr key={ref.category} className="hover:bg-white/70 dark:hover:bg-[#1C1920]">
                        <td className="py-3 px-5 font-semibold text-zinc-900 dark:text-zinc-100">
                          {ref.category}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                              ref.type === 'Pemasukan'
                                ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                                : ref.type === 'Pengeluaran'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0]'
                            }`}
                          >
                            {ref.type}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-zinc-700 dark:text-zinc-300">
                          {ref.subItems}
                        </td>
                        <td className="py-3 px-5 text-zinc-500 dark:text-zinc-400">
                          {ref.keterangan}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
