'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  computeAgeYears,
  computeCareerYears,
  computeFixedExpenseRowTotalIdr,
  computeMemberTotalIdr,
  computeShuDistribution,
  getDefaultStudioPayrollDatabase,
  isPendampingStatus,
  mergeHrContactIntoMembers,
  normalizePayrollStudioKey,
  resolveSalaryBaseLabel,
  type PayrollFixedExpenseRow,
  type PayrollMemberRow,
  type PayrollShuShareRow,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';
import {
  formatIDR,
  STUDIO_ID_TO_SLUG,
  type StudioId,
} from '@/lib/workspace-store';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import { BufferedNumberInput } from '@/components/ui/buffered-input';
import { SignaturePadModal } from '@/components/finance/signature-pad-modal';

export interface PayrollDatabasePanelProps {
  activeStudioId: StudioId;
  onDatabaseSaved?: (saved: StudioPayrollDatabase) => void;
}

type MemberFilterMode = 'ALL' | 'TIM_INTI' | 'PENDAMPING';
type TableViewMode = 'PAYROLL' | 'IDENTITY' | 'FULL';

interface PayrollApiResponse {
  ok?: boolean;
  source?: 'database' | 'seed';
  database?: StudioPayrollDatabase;
  updatedAt?: string | null;
  hrSynced?: boolean;
  error?: string;
}

const STATUS_OPTIONS = [
  'Karyawan',
  'Magang Kerja',
  'Magang Sekolah',
  'Pendamping',
] as const;

const FIXED_CATEGORY_OPTIONS = [
  'Support System',
  'Subscription',
  'Operasional',
  'Lainnya',
] as const;

const TOP_INPUT =
  'h-8 w-full rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/85 dark:bg-zinc-900/70 px-2.5 text-xs text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:border-[#845E7D] focus:outline-none';

const TOP_LABEL =
  'mb-0.5 block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400';

const CELL_TEXT_INPUT =
  'h-7 w-full rounded-md border border-transparent bg-transparent px-1.5 text-[11.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 hover:border-zinc-200/80 dark:hover:border-white/15 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none';

const NUM_COLS: ReadonlyArray<{
  key: keyof PayrollMemberRow;
  label: string;
  shortLabel: string;
}> = [
  { key: 'baseSalaryIdr', label: 'Gaji / US', shortLabel: 'Gaji / US' },
  { key: 'bonusIdr', label: 'Bonus', shortLabel: 'Bonus' },
  { key: 'commissionIdr', label: 'Komisi', shortLabel: 'Komisi' },
  { key: 'overtimeIdr', label: 'Lembur', shortLabel: 'Lembur' },
  { key: 'allowanceKosIdr', label: 'Kos', shortLabel: 'Kos' },
  { key: 'allowanceLunchIdr', label: 'Makan', shortLabel: 'Makan' },
  { key: 'allowanceCommIdr', label: 'Kom.', shortLabel: 'Kom.' },
  { key: 'allowanceTransportIdr', label: 'Trans.', shortLabel: 'Trans.' },
  { key: 'allowanceHealthIdr', label: 'Kes.', shortLabel: 'Kes.' },
  { key: 'allowanceRiceIdr', label: 'Beras', shortLabel: 'Beras' },
];

export function PayrollDatabasePanel({
  activeStudioId,
  onDatabaseSaved,
}: PayrollDatabasePanelProps) {
  const studioSlug = STUDIO_ID_TO_SLUG[activeStudioId] ?? activeStudioId;
  const studioKey = normalizePayrollStudioKey(studioSlug);
  const apiUrl = `/api/payroll-database?studioId=${encodeURIComponent(studioKey)}`;

  // Stale-While-Revalidate initial state: NEVER show a blocking loading screen on studio switch
  const [db, setDb] = useState<StudioPayrollDatabase>(() => {
    const cached = getCachedJson<PayrollApiResponse>(apiUrl);
    return cached?.ok && cached.database
      ? cached.database
      : getDefaultStudioPayrollDatabase(studioKey);
  });
  const [sourceLabel, setSourceLabel] = useState<'seed' | 'database'>(() => {
    const cached = getCachedJson<PayrollApiResponse>(apiUrl);
    return cached?.source === 'database' ? 'database' : 'seed';
  });
  const [updatedAt, setUpdatedAt] = useState<string | null>(() => {
    const cached = getCachedJson<PayrollApiResponse>(apiUrl);
    return cached?.updatedAt ?? null;
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSyncingContact, setIsSyncingContact] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [banner, setBanner] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [memberFilter, setMemberFilter] = useState<MemberFilterMode>('ALL');
  const [tableView, setTableView] = useState<TableViewMode>('PAYROLL');
  const [sigTarget, setSigTarget] = useState<
    | { kind: 'koordinator' }
    | { kind: 'finance' }
    | { kind: 'member'; memberId: string }
    | null
  >(null);

  const fetchSeqRef = useRef(0);
  const dirtyRef = useRef(false);

  // Instant Stale-While-Revalidate studio load with request-generation + dirty-form guard
  useEffect(() => {
    const seq = ++fetchSeqRef.current;
    dirtyRef.current = false;
    setBanner(null);

    const cached = getCachedJson<PayrollApiResponse>(apiUrl);
    if (cached?.ok && cached.database) {
      setDb(cached.database);
      setSourceLabel(cached.source === 'database' ? 'database' : 'seed');
      setUpdatedAt(cached.updatedAt ?? null);
      setDirty(false);
    } else {
      setDb(getDefaultStudioPayrollDatabase(studioKey));
      setSourceLabel('seed');
      setUpdatedAt(null);
      setDirty(false);
    }

    setIsSyncing(true);
    let cancelled = false;

    fetchJsonCached<PayrollApiResponse>(apiUrl)
      .then((json) => {
        if (cancelled || seq !== fetchSeqRef.current) return;
        // Preserve in-progress user edits if user already typed before background fetch finished
        if (dirtyRef.current) return;
        if (json?.ok && json.database) {
          setDb(json.database);
          setSourceLabel(json.source === 'database' ? 'database' : 'seed');
          setUpdatedAt(json.updatedAt ?? null);
          setDirty(false);
        } else if (json?.error) {
          setBanner({ tone: 'error', text: String(json.error) });
        }
      })
      .finally(() => {
        if (!cancelled && seq === fetchSeqRef.current) {
          setIsSyncing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiUrl, studioKey]);

  const mutateDb = useCallback(
    (updater: (prev: StudioPayrollDatabase) => StudioPayrollDatabase) => {
      dirtyRef.current = true;
      setDb((prev) => updater(prev));
      setDirty(true);
    },
    []
  );

  const handleSyncFromHr = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setIsSyncing(true);
    setBanner(null);
    invalidateClientFetchCache('/api/payroll-database');
    try {
      const json = await fetchJsonCached<PayrollApiResponse>(apiUrl, {
        force: true,
      });
      if (seq !== fetchSeqRef.current) return;
      if (json?.ok && json.database) {
        dirtyRef.current = false;
        setDb(json.database);
        setSourceLabel(json.source === 'database' ? 'database' : 'seed');
        setUpdatedAt(json.updatedAt ?? null);
        setDirty(false);
        setBanner({
          tone: 'success',
          text: `Sinkronisasi HR ${activeStudioId} selesai — Koordinator: ${json.database.koordinatorName || '-'} · Tim Keuangan: ${json.database.financePicName || '-'} · ${json.database.members.length} personel.`,
        });
      } else {
        setBanner({
          tone: 'error',
          text: json?.error || `Gagal sinkronisasi data HR untuk ${activeStudioId}.`,
        });
      }
    } catch {
      if (seq === fetchSeqRef.current) {
        setBanner({
          tone: 'error',
          text: 'Terjadi kesalahan jaringan saat menyinkronkan data HR.',
        });
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setIsSyncing(false);
      }
    }
  }, [apiUrl, activeStudioId]);

  const persistDatabase = useCallback(
    async (target: StudioPayrollDatabase, successText: string) => {
      setSaving(true);
      setBanner(null);
      try {
        const res = await fetch('/api/payroll-database', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            studioId: studioKey,
            database: { ...target, studioId: studioKey },
          }),
        });
        const json = (await res.json().catch(() => null)) as PayrollApiResponse | null;
        if (!res.ok || !json?.ok) {
          setBanner({
            tone: 'error',
            text: json?.error || 'Gagal menyimpan Database Studio.',
          });
          return;
        }
        invalidateClientFetchCache('/api/payroll-database');
        if (json.database) {
          setDb(json.database);
          onDatabaseSaved?.(json.database);
        }
        setSourceLabel('database');
        setUpdatedAt(json.updatedAt ?? new Date().toISOString());
        dirtyRef.current = false;
        setDirty(false);
        setBanner({ tone: 'success', text: successText });
      } catch (err) {
        setBanner({
          tone: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Terjadi kesalahan jaringan saat menyimpan database.',
        });
      } finally {
        setSaving(false);
      }
    },
    [studioKey, onDatabaseSaved]
  );

  const handleSaveDatabase = useCallback(
    () =>
      persistDatabase(
        db,
        `Database Studio ${activeStudioId} berhasil disimpan ke server.`
      ),
    [persistDatabase, db, activeStudioId]
  );

  // "Singkronkan": tarik ulang WA, rekening, atas nama & alamat dari Data Diri HR
  const handleSyncContactFromHr = useCallback(async () => {
    setIsSyncingContact(true);
    setBanner(null);
    invalidateClientFetchCache('/api/payroll-database');
    try {
      const json = await fetchJsonCached<PayrollApiResponse>(apiUrl, {
        force: true,
      });
      if (!json?.ok || !json.database) {
        setBanner({
          tone: 'error',
          text:
            json?.error ||
            `Gagal mengambil data HR untuk ${activeStudioId}. Coba lagi.`,
        });
        return;
      }
      const { members, changedCount } = mergeHrContactIntoMembers(
        db.members,
        json.database.members
      );
      if (changedCount === 0) {
        setBanner({
          tone: 'success',
          text: `Data personel ${activeStudioId} sudah sama dengan Data Diri HR.`,
        });
        return;
      }
      const nextDb: StudioPayrollDatabase = { ...db, members };
      if (dirtyRef.current) {
        // Ada perubahan lain yang belum disimpan: terapkan saja, user yang menekan Simpan.
        mutateDb(() => nextDb);
        setBanner({
          tone: 'success',
          text: `${changedCount} personel diperbarui dari Data Diri HR. Klik "Simpan Database" untuk menyimpan bersama perubahan lain.`,
        });
        return;
      }
      setDb(nextDb);
      await persistDatabase(
        nextDb,
        `${changedCount} personel disinkronkan dari Data Diri HR (WA, rekening, alamat, L/P, tanggal masuk/lahir, status) dan disimpan.`
      );
    } catch {
      setBanner({
        tone: 'error',
        text: 'Terjadi kesalahan jaringan saat menyinkronkan data dari HR.',
      });
    } finally {
      setIsSyncingContact(false);
    }
  }, [apiUrl, activeStudioId, db, mutateDb, persistDatabase]);

  const handleResetToSeed = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Reset seluruh data Database ${activeStudioId} ke Default Seed? (Klik Simpan Database setelah reset untuk menyimpan ke server.)`
      )
    ) {
      return;
    }
    dirtyRef.current = true;
    setDb(getDefaultStudioPayrollDatabase(studioKey));
    setDirty(true);
    setBanner({
      tone: 'success',
      text: `Data ${activeStudioId} di-reset ke Default Seed. Klik "Simpan Database" untuk menyimpan perubahan.`,
    });
  }, [activeStudioId, studioKey]);

  const handlePatchMember = useCallback(
    (memberId: string, patch: Partial<PayrollMemberRow>) => {
      mutateDb((prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.id === memberId ? { ...m, ...patch } : m
        ),
      }));
    },
    [mutateDb]
  );

  const handleAddMember = useCallback(() => {
    const newId = `${studioKey}-m-${Date.now()}`;
    const newRow: PayrollMemberRow = {
      id: newId,
      name: '',
      gender: '',
      status: memberFilter === 'PENDAMPING' ? 'Pendamping' : 'Karyawan',
      role: memberFilter === 'PENDAMPING' ? 'Pendamping' : '',
      address: '',
      email: '',
      phone: '',
      bankAccount: '',
      bankHolder: '',
      joinDate: '',
      birthDate: '',
      baseSalaryIdr: 0,
      bonusIdr: 0,
      commissionIdr: 0,
      overtimeIdr: 0,
      allowanceKosIdr: 0,
      allowanceLunchIdr: 0,
      allowanceCommIdr: 0,
      allowanceTransportIdr: 0,
      allowanceHealthIdr: 0,
      allowanceRiceIdr: 0,
      manualShuIdr: 0,
      signatureUrl: null,
      isActive: true,
    };
    mutateDb((prev) => ({
      ...prev,
      members: [...prev.members, newRow],
    }));
  }, [studioKey, memberFilter, mutateDb]);

  const handleDeleteMember = useCallback(
    (memberId: string) => {
      mutateDb((prev) => ({
        ...prev,
        members: prev.members.filter((m) => m.id !== memberId),
      }));
    },
    [mutateDb]
  );

  const handlePatchFixedExpense = useCallback(
    (id: string, patch: Partial<PayrollFixedExpenseRow>) => {
      mutateDb((prev) => ({
        ...prev,
        fixedExpenses: prev.fixedExpenses.map((fe) =>
          fe.id === id ? { ...fe, ...patch } : fe
        ),
      }));
    },
    [mutateDb]
  );

  const handleAddFixedExpense = useCallback(() => {
    const newRow: PayrollFixedExpenseRow = {
      id: `${studioKey}-fe-${Date.now()}`,
      category: 'Support System',
      label: '',
      dueDate: '',
      bankAccount: '',
      bankHolder: '',
      qty: 1,
      unitPriceIdr: 0,
    };
    mutateDb((prev) => ({
      ...prev,
      fixedExpenses: [...prev.fixedExpenses, newRow],
    }));
  }, [studioKey, mutateDb]);

  const handleDeleteFixedExpense = useCallback(
    (id: string) => {
      mutateDb((prev) => ({
        ...prev,
        fixedExpenses: prev.fixedExpenses.filter((fe) => fe.id !== id),
      }));
    },
    [mutateDb]
  );

  const handlePatchShuShare = useCallback(
    (id: string, patch: Partial<PayrollShuShareRow>) => {
      mutateDb((prev) => ({
        ...prev,
        shuShares: prev.shuShares.map((s) =>
          s.id === id ? { ...s, ...patch } : s
        ),
      }));
    },
    [mutateDb]
  );

  const handleAddShuShare = useCallback(() => {
    const newRow: PayrollShuShareRow = {
      id: `${studioKey}-shu-${Date.now()}`,
      name: '',
      percentage: 0,
      bankAccount: '',
    };
    mutateDb((prev) => ({
      ...prev,
      shuShares: [...prev.shuShares, newRow],
    }));
  }, [studioKey, mutateDb]);

  const handleDeleteShuShare = useCallback(
    (id: string) => {
      mutateDb((prev) => ({
        ...prev,
        shuShares: prev.shuShares.filter((s) => s.id !== id),
      }));
    },
    [mutateDb]
  );

  const visibleMembers = useMemo(() => {
    if (memberFilter === 'TIM_INTI') {
      return db.members.filter((m) => !isPendampingStatus(m.status));
    }
    if (memberFilter === 'PENDAMPING') {
      return db.members.filter((m) => isPendampingStatus(m.status));
    }
    return db.members;
  }, [db.members, memberFilter]);

  const timIntiCount = useMemo(
    () => db.members.filter((m) => !isPendampingStatus(m.status)).length,
    [db.members]
  );
  const pendampingCount = useMemo(
    () => db.members.filter((m) => isPendampingStatus(m.status)).length,
    [db.members]
  );

  const memberColumnTotals = useMemo(() => {
    return visibleMembers.reduce(
      (acc, m) => ({
        baseSalaryIdr: acc.baseSalaryIdr + (m.baseSalaryIdr || 0),
        bonusIdr: acc.bonusIdr + (m.bonusIdr || 0),
        commissionIdr: acc.commissionIdr + (m.commissionIdr || 0),
        overtimeIdr: acc.overtimeIdr + (m.overtimeIdr || 0),
        allowanceKosIdr: acc.allowanceKosIdr + (m.allowanceKosIdr || 0),
        allowanceLunchIdr: acc.allowanceLunchIdr + (m.allowanceLunchIdr || 0),
        allowanceCommIdr: acc.allowanceCommIdr + (m.allowanceCommIdr || 0),
        allowanceTransportIdr:
          acc.allowanceTransportIdr + (m.allowanceTransportIdr || 0),
        allowanceHealthIdr: acc.allowanceHealthIdr + (m.allowanceHealthIdr || 0),
        allowanceRiceIdr: acc.allowanceRiceIdr + (m.allowanceRiceIdr || 0),
        grandTotalIdr: acc.grandTotalIdr + computeMemberTotalIdr(m),
      }),
      {
        baseSalaryIdr: 0,
        bonusIdr: 0,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        grandTotalIdr: 0,
      }
    );
  }, [visibleMembers]);

  const fixedExpenseGrandTotal = useMemo(
    () =>
      db.fixedExpenses.reduce(
        (sum, fe) => sum + computeFixedExpenseRowTotalIdr(fe),
        0
      ),
    [db.fixedExpenses]
  );

  const shuDist = useMemo(
    () => computeShuDistribution(db.shuPoolIdr, db.shuShares),
    [db.shuPoolIdr, db.shuShares]
  );

  const sigModalMeta = useMemo(() => {
    if (!sigTarget) return null;
    if (sigTarget.kind === 'koordinator') {
      return {
        personName: db.koordinatorName || 'Koordinator Studio',
        roleLabel: db.koordinatorTitle || 'Koordinator Studio',
        currentUrl: db.koordinatorSignatureUrl,
      };
    }
    if (sigTarget.kind === 'finance') {
      return {
        personName: db.financePicName || 'Tim Keuangan',
        roleLabel: db.financePicTitle || 'Tim Keuangan',
        currentUrl: db.financePicSignatureUrl,
      };
    }
    const found = db.members.find((m) => m.id === sigTarget.memberId);
    if (!found) return null;
    return {
      personName: found.name || 'Personel Studio',
      roleLabel: found.role ? `${found.role} (${found.status})` : found.status,
      currentUrl: found.signatureUrl,
    };
  }, [sigTarget, db]);

  return (
    <div className="space-y-4">
      {/* Compact Single-Card Top Studio Bar: Identitas, Penanda Tangan & Actions */}
      <section className="glass-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
              Database Studio — {activeStudioId}
            </h2>
            <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
              {sourceLabel === 'database' ? 'Tersimpan di DB' : 'Default Seed'}
            </span>
            {isSyncing && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-300">
                <span className="h-1.5 w-1.5 rounded-full bg-[#845E7D] animate-pulse" />
                Syncing...
              </span>
            )}
            {dirty && (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                Belum disimpan
              </span>
            )}
            {updatedAt && (
              <span className="hidden sm:inline text-[11px] text-zinc-400 tabular-nums">
                · Update{' '}
                {new Intl.DateTimeFormat('id-ID', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }).format(new Date(updatedAt))}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSyncFromHr()}
              disabled={isSyncing || saving}
              title="Tarik ulang Koordinator, Tim Keuangan & daftar staf aktif dari HR"
              className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D] hover:text-white px-3 py-1.5 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] transition-colors disabled:opacity-50"
            >
              ↻ Sync dari HR
            </button>
            <button
              type="button"
              onClick={handleResetToSeed}
              disabled={saving}
              className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/80 dark:bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
            >
              Reset Default
            </button>
            <button
              type="button"
              onClick={() => void handleSaveDatabase()}
              disabled={saving}
              className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3.5 py-1.5 text-[11px] font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Database'}
            </button>
          </div>
        </div>

        {/* Compact 12-Col Inline Studio Identity + Signatories Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <label className={TOP_LABEL}>Nama Studio</label>
            <input
              type="text"
              value={db.studioName}
              onChange={(e) =>
                mutateDb((prev) => ({ ...prev, studioName: e.target.value }))
              }
              className={TOP_INPUT}
            />
          </div>
          <div className="lg:col-span-3">
            <label className={TOP_LABEL}>Alamat Studio</label>
            <input
              type="text"
              value={db.studioAddress}
              onChange={(e) =>
                mutateDb((prev) => ({ ...prev, studioAddress: e.target.value }))
              }
              placeholder="Alamat operasional studio..."
              className={TOP_INPUT}
            />
          </div>
          <div className="lg:col-span-1">
            <label className={TOP_LABEL}>Kota Slip</label>
            <input
              type="text"
              value={db.studioCity}
              onChange={(e) =>
                mutateDb((prev) => ({ ...prev, studioCity: e.target.value }))
              }
              className={TOP_INPUT}
            />
          </div>

          <div className="lg:col-span-3">
            <label className={TOP_LABEL}>Koordinator Studio</label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={db.koordinatorName}
                onChange={(e) =>
                  mutateDb((prev) => ({
                    ...prev,
                    koordinatorName: e.target.value,
                  }))
                }
                placeholder="Nama Koordinator..."
                className={TOP_INPUT}
              />
              <button
                type="button"
                onClick={() => setSigTarget({ kind: 'koordinator' })}
                title="Klik untuk ganti / coret TTD Koordinator"
                className="flex h-8 w-14 shrink-0 items-center justify-center rounded-lg border border-zinc-200/80 dark:border-white/15 bg-white px-1 hover:border-[#845E7D] transition-colors"
              >
                {db.koordinatorSignatureUrl ? (
                  <img
                    src={db.koordinatorSignatureUrl}
                    alt={`TTD ${db.koordinatorName}`}
                    crossOrigin="anonymous"
                    className="max-h-6 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[9.5px] font-semibold text-zinc-400">
                    + TTD
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="lg:col-span-3">
            <label className={TOP_LABEL}>Tim Keuangan</label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={db.financePicName}
                onChange={(e) =>
                  mutateDb((prev) => ({
                    ...prev,
                    financePicName: e.target.value,
                  }))
                }
                placeholder="Nama Tim Keuangan..."
                className={TOP_INPUT}
              />
              <button
                type="button"
                onClick={() => setSigTarget({ kind: 'finance' })}
                title="Klik untuk ganti / coret TTD Tim Keuangan"
                className="flex h-8 w-14 shrink-0 items-center justify-center rounded-lg border border-zinc-200/80 dark:border-white/15 bg-white px-1 hover:border-[#845E7D] transition-colors"
              >
                {db.financePicSignatureUrl ? (
                  <img
                    src={db.financePicSignatureUrl}
                    alt={`TTD ${db.financePicName}`}
                    crossOrigin="anonymous"
                    className="max-h-6 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[9.5px] font-semibold text-zinc-400">
                    + TTD
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {banner && (
        <div
          className={`glass-card flex items-center justify-between gap-3 px-4 py-2 text-xs font-medium ${
            banner.tone === 'success'
              ? 'border-[#7CA982]/35 bg-[#5E9E7E]/10 text-[#4E7A56] dark:text-[#7CA982]'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="px-1 font-bold opacity-75 hover:opacity-100"
          >
            &times;
          </button>
        </div>
      )}

      {/* TABEL 1 — Database Personel (3-Mode View Switcher: All 26 Google Sheet Columns) */}
      <section className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200/60 dark:border-white/[0.06] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
              Tabel 1 — Database Personel
            </h3>

            {/* Role Filter */}
            <div className="sw-tab-group">
              {(
                [
                  ['ALL', `Semua (${db.members.length})`],
                  ['TIM_INTI', `Tim Inti (${timIntiCount})`],
                  ['PENDAMPING', `Pendamping (${pendampingCount})`],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setMemberFilter(mode)}
                  className={
                    memberFilter === mode
                      ? 'glass-pill-active px-2.5 py-0.5 text-[10.5px]'
                      : 'sw-tab px-2.5 py-0.5 text-[10.5px]'
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 3-Mode View Switcher */}
            <div className="sw-tab-group" role="tablist" aria-label="Tampilan kolom personel">
              {(
                [
                  ['PAYROLL', 'Gaji & Tunjangan'],
                  ['IDENTITY', 'Identitas, Kontak & Rekening'],
                  ['FULL', 'Full Sheet (25 Kolom)'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={tableView === mode}
                  onClick={() => setTableView(mode)}
                  className={
                    tableView === mode
                      ? 'glass-pill-active px-2.5 py-0.5 text-[10.5px]'
                      : 'sw-tab px-2.5 py-0.5 text-[10.5px]'
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {(tableView === 'IDENTITY' || tableView === 'FULL') && (
              <button
                type="button"
                onClick={() => void handleSyncContactFromHr()}
                disabled={isSyncingContact || isSyncing || saving}
                title="Ambil ulang dari Data Diri HR: No WA, No Rekening, Atas Nama, Alamat, L/P, Tgl Masuk, Tgl Lahir & Status (kecuali Pendamping)"
                className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D] hover:text-white px-3 py-1 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] transition-colors disabled:opacity-50"
              >
                {isSyncingContact ? 'Menyinkronkan...' : '⇄ Singkronkan'}
              </button>
            )}

            <button
              type="button"
              onClick={handleAddMember}
              className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1 text-[11px] font-semibold transition-colors"
            >
              + Tambah Personel
            </button>
          </div>
        </div>

        {/* VIEW 1: GAJI & TUNJANGAN (SHU lives strictly in Tabel 3 — Fits 100% Width Cleanly) */}
        {tableView === 'PAYROLL' && (
          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-full min-w-[1100px] text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-[#1C1720] text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <th className="py-2 px-2 w-8 text-center">#</th>
                  <th className="py-2 px-2 min-w-[185px]">Nama &amp; Status / Peran</th>
                  {NUM_COLS.map((col) => (
                    <th key={col.key} className="py-2 px-1 text-right w-[78px]">
                      {col.shortLabel}
                    </th>
                  ))}
                  <th className="py-2 px-2.5 text-right min-w-[105px]">Total</th>
                  <th className="py-2 px-1.5 text-center w-14">TTD</th>
                  <th className="py-2 px-1.5 text-center w-8">&times;</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                {visibleMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={15}
                      className="py-7 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada data personel pada filter ini. Klik &ldquo;+ Tambah Personel&rdquo; atau &ldquo;↻ Sync dari HR&rdquo;.
                    </td>
                  </tr>
                ) : (
                  visibleMembers.map((m, idx) => {
                    const rowTotal = computeMemberTotalIdr(m);
                    const baseLabel = resolveSalaryBaseLabel(m.status);
                    return (
                      <tr
                        key={m.id}
                        className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.025] transition-colors"
                      >
                        <td className="py-1.5 px-2 text-center text-[10.5px] tabular-nums text-zinc-400">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.name}
                            onChange={(e) =>
                              handlePatchMember(m.id, { name: e.target.value })
                            }
                            placeholder="Nama lengkap..."
                            className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[12px] font-semibold text-zinc-900 dark:text-white hover:border-zinc-200/80 dark:hover:border-white/15 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                          <div className="mt-0.5 flex items-center gap-1">
                            <select
                              aria-label={`Status ${m.name}`}
                              value={m.status}
                              onChange={(e) =>
                                handlePatchMember(m.id, { status: e.target.value })
                              }
                              className="rounded-full bg-[#845E7D]/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] focus:outline-none"
                            >
                              {STATUS_OPTIONS.map((st) => (
                                <option
                                  key={st}
                                  value={st}
                                  className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-white"
                                >
                                  {st}
                                </option>
                              ))}
                              {!STATUS_OPTIONS.includes(
                                m.status as (typeof STATUS_OPTIONS)[number]
                              ) && <option value={m.status}>{m.status}</option>}
                            </select>
                            <input
                              type="text"
                              value={m.role}
                              onChange={(e) =>
                                handlePatchMember(m.id, { role: e.target.value })
                              }
                              placeholder="Peran..."
                              className="min-w-0 flex-1 rounded bg-transparent px-1 text-[10px] text-zinc-500 dark:text-zinc-400 focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                            />
                          </div>
                        </td>

                        {NUM_COLS.map((col) => {
                          const rawVal = Number(m[col.key] ?? 0);
                          const isZero = rawVal === 0;
                          return (
                            <td
                              key={col.key}
                              className="py-1.5 px-0.5 text-right tabular-nums"
                              title={
                                col.key === 'baseSalaryIdr' ? baseLabel : col.label
                              }
                            >
                              <input
                                type="text"
                                inputMode="numeric"
                                value={rawVal > 0 ? formatIdrInput(rawVal) : ''}
                                placeholder="0"
                                onChange={(e) =>
                                  handlePatchMember(m.id, {
                                    [col.key]: parseIdrInput(e.target.value),
                                  } as Partial<PayrollMemberRow>)
                                }
                                className={`h-7 w-[76px] rounded-md border border-transparent bg-transparent px-1 text-right text-[11.5px] tabular-nums hover:border-zinc-200/80 dark:hover:border-white/15 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none ${
                                  isZero
                                    ? 'text-zinc-300 dark:text-zinc-600 placeholder:text-zinc-300 dark:placeholder:text-zinc-600'
                                    : 'font-medium text-zinc-900 dark:text-zinc-100'
                                }`}
                              />
                            </td>
                          );
                        })}

                        <td className="py-1.5 px-2.5 text-right text-[12px] font-bold tabular-nums whitespace-nowrap text-zinc-900 dark:text-white">
                          {formatIDR(rowTotal)}
                        </td>

                        <td className="py-1.5 px-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setSigTarget({ kind: 'member', memberId: m.id })
                            }
                            title={
                              m.signatureUrl
                                ? `Ganti TTD ${m.name}`
                                : `Tambah TTD ${m.name}`
                            }
                            className="inline-flex h-6 w-12 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/15 bg-white px-0.5 hover:border-[#845E7D] transition-colors"
                          >
                            {m.signatureUrl ? (
                              <img
                                src={m.signatureUrl}
                                alt={`TTD ${m.name}`}
                                crossOrigin="anonymous"
                                className="max-h-5 max-w-full object-contain"
                              />
                            ) : (
                              <span className="text-[9px] font-semibold text-zinc-400">
                                + TTD
                              </span>
                            )}
                          </button>
                        </td>

                        <td className="py-1.5 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteMember(m.id)}
                            aria-label={`Hapus ${m.name}`}
                            className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 transition-colors"
                          >
                            &times;
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {visibleMembers.length > 0 && (
                <tfoot>
                  <tr className="border-t border-zinc-200/80 dark:border-white/10 bg-zinc-50/95 dark:bg-[#1C1720] text-[11px] font-bold tabular-nums text-zinc-800 dark:text-zinc-100">
                    <td colSpan={2} className="py-2 px-3">
                      TOTAL ({visibleMembers.length} Personel)
                    </td>
                    {NUM_COLS.map((col) => {
                      const val =
                        memberColumnTotals[
                          col.key as keyof typeof memberColumnTotals
                        ] ?? 0;
                      return (
                        <td
                          key={col.key}
                          className={`py-2 px-1 text-right ${
                            val === 0 ? 'text-zinc-300 dark:text-zinc-600 font-normal' : ''
                          }`}
                        >
                          {val > 0 ? formatIdrInput(val) : '0'}
                        </td>
                      );
                    })}
                    <td className="py-2 px-2.5 text-right text-[#7E5A79] dark:text-[#DFC5DA] whitespace-nowrap">
                      {formatIDR(memberColumnTotals.grandTotalIdr)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* VIEW 2: IDENTITAS, KONTAK & REKENING (All Google Sheet Green Columns Directly Editable) */}
        {tableView === 'IDENTITY' && (
          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-full min-w-[1160px] text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-[#1C1720] text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <th className="py-2 px-2 w-8 text-center">#</th>
                  <th className="py-2 px-2 min-w-[165px]">Nama Lengkap</th>
                  <th className="py-2 px-1.5 w-14 text-center">L/P</th>
                  <th className="py-2 px-2 min-w-[140px]">Status &amp; Peran</th>
                  <th className="py-2 px-2 min-w-[195px]">No Rekening &amp; Atas Nama</th>
                  <th className="py-2 px-2 min-w-[180px]">Email &amp; No Telp</th>
                  <th className="py-2 px-2 min-w-[165px]">Alamat</th>
                  <th className="py-2 px-2 min-w-[135px]">Tgl Masuk &amp; Usia Karir</th>
                  <th className="py-2 px-2 min-w-[135px]">Tgl Lahir &amp; Usia</th>
                  <th className="py-2 px-1.5 text-center w-14">TTD</th>
                  <th className="py-2 px-1.5 text-center w-8">&times;</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                {visibleMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={11}
                      className="py-7 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada data personel pada filter ini.
                    </td>
                  </tr>
                ) : (
                  visibleMembers.map((m, idx) => {
                    const careerYears = computeCareerYears(m.joinDate);
                    const ageYears = computeAgeYears(m.birthDate);
                    return (
                      <tr
                        key={m.id}
                        className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.025] transition-colors align-top"
                      >
                        <td className="py-2 px-2 text-center text-[10.5px] tabular-nums text-zinc-400">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.name}
                            onChange={(e) =>
                              handlePatchMember(m.id, { name: e.target.value })
                            }
                            placeholder="Nama lengkap..."
                            className={`${CELL_TEXT_INPUT} font-semibold`}
                          />
                        </td>
                        <td className="py-1.5 px-1.5 text-center">
                          <select
                            aria-label={`Gender ${m.name}`}
                            value={m.gender}
                            onChange={(e) =>
                              handlePatchMember(m.id, { gender: e.target.value })
                            }
                            className="h-7 rounded-md border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 px-1 text-[11px] font-medium text-zinc-800 dark:text-zinc-100 focus:border-[#845E7D] focus:outline-none"
                          >
                            <option value="">-</option>
                            <option value="L">L</option>
                            <option value="P">P</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          <select
                            aria-label={`Status ${m.name}`}
                            value={m.status}
                            onChange={(e) =>
                              handlePatchMember(m.id, { status: e.target.value })
                            }
                            className="h-6 w-full rounded-md bg-[#845E7D]/12 px-1.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] focus:outline-none"
                          >
                            {STATUS_OPTIONS.map((st) => (
                              <option
                                key={st}
                                value={st}
                                className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-white"
                              >
                                {st}
                              </option>
                            ))}
                            {!STATUS_OPTIONS.includes(
                              m.status as (typeof STATUS_OPTIONS)[number]
                            ) && <option value={m.status}>{m.status}</option>}
                          </select>
                          <input
                            type="text"
                            value={m.role}
                            onChange={(e) =>
                              handlePatchMember(m.id, { role: e.target.value })
                            }
                            placeholder="Peran / Jabatan..."
                            className="h-6 w-full rounded border border-transparent bg-transparent px-1 text-[10.5px] text-zinc-600 dark:text-zinc-300 hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          <input
                            type="text"
                            value={m.bankAccount}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                bankAccount: e.target.value,
                              })
                            }
                            placeholder="Bank & No Rekening..."
                            className={`${CELL_TEXT_INPUT} h-6 tabular-nums font-medium`}
                          />
                          <input
                            type="text"
                            value={m.bankHolder}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                bankHolder: e.target.value,
                              })
                            }
                            placeholder="Atas nama rekening..."
                            className="h-6 w-full rounded border border-transparent bg-transparent px-1.5 text-[10.5px] text-zinc-500 dark:text-zinc-400 hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          <input
                            type="email"
                            value={m.email}
                            onChange={(e) =>
                              handlePatchMember(m.id, { email: e.target.value })
                            }
                            placeholder="email@studio.com"
                            className={`${CELL_TEXT_INPUT} h-6`}
                          />
                          <input
                            type="text"
                            value={m.phone}
                            onChange={(e) =>
                              handlePatchMember(m.id, { phone: e.target.value })
                            }
                            placeholder="08xx-xxxx-xxxx"
                            className="h-6 w-full rounded border border-transparent bg-transparent px-1.5 text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400 hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.address}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                address: e.target.value,
                              })
                            }
                            placeholder="Alamat domisili..."
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          <input
                            type="date"
                            value={m.joinDate}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                joinDate: e.target.value,
                              })
                            }
                            className="h-6 w-full rounded border border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-1.5 text-[10.5px] tabular-nums text-zinc-800 dark:text-zinc-200 focus:border-[#845E7D] focus:outline-none"
                          />
                          <span className="inline-block rounded-full bg-zinc-100 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                            Karir: {careerYears === '-' ? '-' : `${careerYears} thn`}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          <input
                            type="date"
                            value={m.birthDate}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                birthDate: e.target.value,
                              })
                            }
                            className="h-6 w-full rounded border border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-1.5 text-[10.5px] tabular-nums text-zinc-800 dark:text-zinc-200 focus:border-[#845E7D] focus:outline-none"
                          />
                          <span className="inline-block rounded-full bg-zinc-100 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                            Usia: {ageYears === '-' ? '-' : `${ageYears} thn`}
                          </span>
                        </td>
                        <td className="py-2 px-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setSigTarget({ kind: 'member', memberId: m.id })
                            }
                            className="inline-flex h-6 w-12 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/15 bg-white px-0.5 hover:border-[#845E7D] transition-colors"
                          >
                            {m.signatureUrl ? (
                              <img
                                src={m.signatureUrl}
                                alt={`TTD ${m.name}`}
                                crossOrigin="anonymous"
                                className="max-h-5 max-w-full object-contain"
                              />
                            ) : (
                              <span className="text-[9px] font-semibold text-zinc-400">
                                + TTD
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-2 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteMember(m.id)}
                            aria-label={`Hapus ${m.name}`}
                            className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 transition-colors"
                          >
                            &times;
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* VIEW 3: FULL SHEET — All 25 Google Sheet Columns Side-by-Side (SHU lives in Tabel 3) */}
        {tableView === 'FULL' && (
          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-max min-w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#1C1720] text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <th className="py-2 px-2 sticky left-0 z-20 w-9 min-w-[36px] max-w-[36px] bg-zinc-50 dark:bg-[#1C1720] text-center">
                    #
                  </th>
                  <th className="py-2 px-2 sticky left-9 z-20 w-[180px] min-w-[180px] max-w-[180px] bg-zinc-50 dark:bg-[#1C1720] border-r border-zinc-200/80 dark:border-white/10 shadow-[4px_0_8px_-4px_rgba(0,0,0,0.12)]">
                    Nama Lengkap
                  </th>
                  <th className="py-2 px-1.5 min-w-[56px] text-center">L/P</th>
                  <th className="py-2 px-2 min-w-[118px]">Status</th>
                  <th className="py-2 px-2 min-w-[120px]">Peran</th>
                  <th className="py-2 px-2 min-w-[175px]">Alamat</th>
                  <th className="py-2 px-2 min-w-[175px]">Email</th>
                  <th className="py-2 px-2 min-w-[125px]">No Telp</th>
                  <th className="py-2 px-2 min-w-[160px]">No Rekening</th>
                  <th className="py-2 px-2 min-w-[155px]">Atas Nama</th>
                  <th className="py-2 px-2 min-w-[124px]">Tgl Masuk</th>
                  <th className="py-2 px-2 min-w-[74px] text-center">Usia Karir</th>
                  <th className="py-2 px-2 min-w-[124px]">Tgl Lahir</th>
                  <th className="py-2 px-2 min-w-[58px] text-center">Usia</th>
                  {NUM_COLS.map((col) => (
                    <th
                      key={col.key}
                      className="py-2 px-1.5 min-w-[88px] text-right"
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="py-2 px-2.5 min-w-[115px] text-right">Total</th>
                  <th className="py-2 px-1.5 min-w-[60px] text-center">TTD</th>
                  <th className="py-2 px-1.5 min-w-[36px] text-center">&times;</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                {visibleMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={27}
                      className="py-7 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada data personel pada filter ini.
                    </td>
                  </tr>
                ) : (
                  visibleMembers.map((m, idx) => {
                    const rowTotal = computeMemberTotalIdr(m);
                    const careerYears = computeCareerYears(m.joinDate);
                    const ageYears = computeAgeYears(m.birthDate);
                    return (
                      <tr
                        key={m.id}
                        className="group hover:bg-zinc-50/80 dark:hover:bg-white/[0.025] transition-colors"
                      >
                        <td className="py-1.5 px-2 sticky left-0 z-10 w-9 min-w-[36px] max-w-[36px] bg-white dark:bg-[#1C1720] text-center text-[10.5px] tabular-nums text-zinc-400">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2 sticky left-9 z-10 w-[180px] min-w-[180px] max-w-[180px] bg-white dark:bg-[#1C1720] border-r border-zinc-200/80 dark:border-white/10 shadow-[4px_0_8px_-4px_rgba(0,0,0,0.12)]">
                          <input
                            type="text"
                            value={m.name}
                            onChange={(e) =>
                              handlePatchMember(m.id, { name: e.target.value })
                            }
                            placeholder="Nama lengkap..."
                            className="h-7 w-full rounded border border-transparent bg-transparent px-1 text-[11.5px] font-semibold text-zinc-900 dark:text-white hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#141217] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-1.5 text-center">
                          <select
                            aria-label={`Gender ${m.name}`}
                            value={m.gender}
                            onChange={(e) =>
                              handlePatchMember(m.id, { gender: e.target.value })
                            }
                            className="h-7 rounded border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 px-1 text-[11px]"
                          >
                            <option value="">-</option>
                            <option value="L">L</option>
                            <option value="P">P</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-2">
                          <select
                            aria-label={`Status ${m.name}`}
                            value={m.status}
                            onChange={(e) =>
                              handlePatchMember(m.id, { status: e.target.value })
                            }
                            className="h-7 w-full rounded bg-[#845E7D]/12 px-1.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] focus:outline-none"
                          >
                            {STATUS_OPTIONS.map((st) => (
                              <option
                                key={st}
                                value={st}
                                className="bg-white dark:bg-[#161419] text-zinc-900 dark:text-white"
                              >
                                {st}
                              </option>
                            ))}
                            {!STATUS_OPTIONS.includes(
                              m.status as (typeof STATUS_OPTIONS)[number]
                            ) && <option value={m.status}>{m.status}</option>}
                          </select>
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.role}
                            onChange={(e) =>
                              handlePatchMember(m.id, { role: e.target.value })
                            }
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.address}
                            onChange={(e) =>
                              handlePatchMember(m.id, { address: e.target.value })
                            }
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="email"
                            value={m.email}
                            onChange={(e) =>
                              handlePatchMember(m.id, { email: e.target.value })
                            }
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.phone}
                            onChange={(e) =>
                              handlePatchMember(m.id, { phone: e.target.value })
                            }
                            className={`${CELL_TEXT_INPUT} tabular-nums`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.bankAccount}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                bankAccount: e.target.value,
                              })
                            }
                            className={`${CELL_TEXT_INPUT} tabular-nums`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={m.bankHolder}
                            onChange={(e) =>
                              handlePatchMember(m.id, {
                                bankHolder: e.target.value,
                              })
                            }
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="date"
                            value={m.joinDate}
                            onChange={(e) =>
                              handlePatchMember(m.id, { joinDate: e.target.value })
                            }
                            className="h-7 w-full rounded border border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-1 text-[10.5px] tabular-nums"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-center tabular-nums text-zinc-600 dark:text-zinc-300">
                          {careerYears === '-' ? '-' : `${careerYears} thn`}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="date"
                            value={m.birthDate}
                            onChange={(e) =>
                              handlePatchMember(m.id, { birthDate: e.target.value })
                            }
                            className="h-7 w-full rounded border border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-1 text-[10.5px] tabular-nums"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-center tabular-nums text-zinc-600 dark:text-zinc-300">
                          {ageYears === '-' ? '-' : `${ageYears} thn`}
                        </td>
                        {NUM_COLS.map((col) => {
                          const rawVal = Number(m[col.key] ?? 0);
                          const isZero = rawVal === 0;
                          return (
                            <td
                              key={col.key}
                              className="py-1.5 px-1 text-right tabular-nums"
                            >
                              <input
                                type="text"
                                inputMode="numeric"
                                value={rawVal > 0 ? formatIdrInput(rawVal) : ''}
                                placeholder="0"
                                onChange={(e) =>
                                  handlePatchMember(m.id, {
                                    [col.key]: parseIdrInput(e.target.value),
                                  } as Partial<PayrollMemberRow>)
                                }
                                className={`h-7 w-[82px] rounded-md border border-transparent bg-transparent px-1 text-right text-[11px] tabular-nums hover:border-zinc-200/80 dark:hover:border-white/15 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none ${
                                  isZero
                                    ? 'text-zinc-300 dark:text-zinc-600 placeholder:text-zinc-300 dark:placeholder:text-zinc-600'
                                    : 'font-medium text-zinc-900 dark:text-zinc-100'
                                }`}
                              />
                            </td>
                          );
                        })}
                        <td className="py-1.5 px-2.5 text-right font-bold tabular-nums whitespace-nowrap text-zinc-900 dark:text-white">
                          {formatIDR(rowTotal)}
                        </td>
                        <td className="py-1.5 px-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setSigTarget({ kind: 'member', memberId: m.id })
                            }
                            className="inline-flex h-6 w-12 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/15 bg-white px-0.5 hover:border-[#845E7D]"
                          >
                            {m.signatureUrl ? (
                              <img
                                src={m.signatureUrl}
                                alt={`TTD ${m.name}`}
                                crossOrigin="anonymous"
                                className="max-h-5 max-w-full object-contain"
                              />
                            ) : (
                              <span className="text-[9px] font-semibold text-zinc-400">
                                + TTD
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-1.5 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteMember(m.id)}
                            aria-label={`Hapus ${m.name}`}
                            className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                          >
                            &times;
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {visibleMembers.length > 0 && (
                <tfoot>
                  <tr className="border-t border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-[#1C1720] text-[11px] font-bold tabular-nums text-zinc-800 dark:text-zinc-100">
                    <td
                      colSpan={2}
                      className="py-2 px-3 sticky left-0 z-10 bg-zinc-50 dark:bg-[#1C1720] border-r border-zinc-200/80 dark:border-white/10"
                    >
                      TOTAL ({visibleMembers.length})
                    </td>
                    <td colSpan={12} />
                    {NUM_COLS.map((col) => {
                      const val =
                        memberColumnTotals[
                          col.key as keyof typeof memberColumnTotals
                        ] ?? 0;
                      return (
                        <td
                          key={col.key}
                          className={`py-2 px-1 text-right ${
                            val === 0 ? 'text-zinc-300 dark:text-zinc-600 font-normal' : ''
                          }`}
                        >
                          {val > 0 ? formatIdrInput(val) : '0'}
                        </td>
                      );
                    })}
                    <td className="py-2 px-2.5 text-right text-[#7E5A79] dark:text-[#DFC5DA] whitespace-nowrap">
                      {formatIDR(memberColumnTotals.grandTotalIdr)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      {/* TABEL 2 (Full Width for Transfer Columns) & TABEL 3 */}
      <div className="space-y-4">
        {/* TABEL 2 — Support System & Langganan */}
        <section className="glass-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-4 py-3">
            <div>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
                Tabel 2 — Support System &amp; Langganan
              </h3>
              <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                {db.fixedExpenses.length} pos · Total {formatIDR(fixedExpenseGrandTotal)}
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddFixedExpense}
              className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1 text-[11px] font-semibold transition-colors"
            >
              + Tambah Item
            </button>
          </div>

          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-full min-w-[920px] text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-[#1C1720] text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <th className="py-2 px-2.5 w-32">Kategori</th>
                  <th className="py-2 px-2 min-w-[160px]">Keterangan</th>
                  <th className="py-2 px-2 w-28">Tanggal</th>
                  <th className="py-2 px-2 min-w-[155px]">Bank &amp; No Rekening</th>
                  <th className="py-2 px-2 min-w-[135px]">Atas Nama</th>
                  <th className="py-2 px-1.5 w-14 text-right">Q</th>
                  <th className="py-2 px-2 w-28 text-right">Satuan (Rp)</th>
                  <th className="py-2 px-2.5 w-28 text-right">Total (Rp)</th>
                  <th className="py-2 px-1.5 w-8 text-center">&times;</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                {db.fixedExpenses.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="py-6 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada pos Support System / Langganan.
                    </td>
                  </tr>
                ) : (
                  db.fixedExpenses.map((fe) => {
                    const rowTotal = computeFixedExpenseRowTotalIdr(fe);
                    return (
                      <tr
                        key={fe.id}
                        className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.025]"
                      >
                        <td className="py-1.5 px-2.5">
                          <select
                            aria-label={`Kategori ${fe.label}`}
                            value={fe.category}
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                category: e.target.value,
                              })
                            }
                            className="h-7 w-full rounded-md border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 px-1.5 text-[11px] font-medium text-zinc-800 dark:text-zinc-200 focus:border-[#845E7D] focus:outline-none"
                          >
                            {FIXED_CATEGORY_OPTIONS.map((cat) => (
                              <option
                                key={cat}
                                value={cat}
                                className="bg-white dark:bg-[#161419]"
                              >
                                {cat}
                              </option>
                            ))}
                            {!FIXED_CATEGORY_OPTIONS.includes(
                              fe.category as (typeof FIXED_CATEGORY_OPTIONS)[number]
                            ) && <option value={fe.category}>{fe.category}</option>}
                          </select>
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={fe.label}
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                label: e.target.value,
                              })
                            }
                            placeholder="Nama layanan / biaya..."
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            aria-label={`Tanggal ${fe.label}`}
                            value={fe.dueDate ?? ''}
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                dueDate: e.target.value,
                              })
                            }
                            placeholder="Tgl 1 / 15"
                            className={`${CELL_TEXT_INPUT} tabular-nums`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            aria-label={`Bank & Rekening ${fe.label}`}
                            value={fe.bankAccount ?? ''}
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                bankAccount: e.target.value,
                              })
                            }
                            placeholder="BCA 12345678 / Auto-Debit"
                            className={`${CELL_TEXT_INPUT} tabular-nums`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            aria-label={`Atas Nama ${fe.label}`}
                            value={fe.bankHolder ?? ''}
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                bankHolder: e.target.value,
                              })
                            }
                            placeholder="Atas nama rekening..."
                            className={CELL_TEXT_INPUT}
                          />
                        </td>
                        <td className="py-1.5 px-1.5 text-right">
                          <BufferedNumberInput
                            min={0}
                            maxDecimals={2}
                            formatThousands={false}
                            value={fe.qty}
                            onCommit={(nextQty) =>
                              handlePatchFixedExpense(fe.id, {
                                qty: Math.max(0, nextQty),
                              })
                            }
                            className="h-7 w-12 rounded-md border border-transparent bg-transparent px-1 text-right text-[11.5px] tabular-nums hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={
                              fe.unitPriceIdr > 0
                                ? formatIdrInput(fe.unitPriceIdr)
                                : ''
                            }
                            placeholder="0"
                            onChange={(e) =>
                              handlePatchFixedExpense(fe.id, {
                                unitPriceIdr: parseIdrInput(e.target.value),
                              })
                            }
                            className="h-7 w-24 rounded-md border border-transparent bg-transparent px-1 text-right text-[11.5px] font-medium tabular-nums hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                          />
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-zinc-900 dark:text-white">
                          {formatIDR(rowTotal)}
                        </td>
                        <td className="py-1.5 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteFixedExpense(fe.id)}
                            aria-label={`Hapus ${fe.label}`}
                            className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                          >
                            &times;
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {db.fixedExpenses.length > 0 && (
                <tfoot>
                  <tr className="border-t border-zinc-200/80 dark:border-white/10 bg-zinc-50/95 dark:bg-[#1C1720] text-[11px] font-bold tabular-nums">
                    <td colSpan={7} className="py-2 px-3">
                      Total Support System &amp; Langganan
                    </td>
                    <td className="py-2 px-2.5 text-right text-[#7E5A79] dark:text-[#DFC5DA] whitespace-nowrap">
                      {formatIDR(fixedExpenseGrandTotal)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        {/* TABEL 3 — Kalkulator SHU */}
        <section className="glass-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-white">
                Tabel 3 — Kalkulator SHU
              </h3>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                  shuDist.isExact100
                    ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                    : db.shuShares.length === 0
                      ? 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-500'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {shuDist.totalPercentage}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-900/70 px-2.5 py-0.5">
                <span className="text-[10px] font-semibold text-zinc-400">
                  Pool Rp
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Pool SHU"
                  value={db.shuPoolIdr > 0 ? formatIdrInput(db.shuPoolIdr) : ''}
                  placeholder="0"
                  onChange={(e) =>
                    mutateDb((prev) => ({
                      ...prev,
                      shuPoolIdr: parseIdrInput(e.target.value),
                    }))
                  }
                  className="h-6 w-24 bg-transparent text-right text-[11.5px] font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleAddShuShare}
                className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3 py-1 text-[11px] font-semibold transition-colors"
              >
                + Penerima
              </button>
            </div>
          </div>

          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-full min-w-[520px] text-left border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/90 dark:bg-[#1C1720] text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                  <th className="py-2 px-2.5">Nama Penerima</th>
                  <th className="py-2 px-1.5 w-16 text-right">%</th>
                  <th className="py-2 px-2.5 w-28 text-right">Results</th>
                  <th className="py-2 px-2">Rekening - Atas Nama</th>
                  <th className="py-2 px-1.5 w-8 text-center">&times;</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/50 dark:divide-white/[0.05]">
                {shuDist.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-6 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Belum ada skema pembagian SHU untuk studio ini.
                    </td>
                  </tr>
                ) : (
                  shuDist.rows.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-zinc-50/80 dark:hover:bg-white/[0.025]"
                    >
                      <td className="py-1.5 px-2.5">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            handlePatchShuShare(row.id, { name: e.target.value })
                          }
                          placeholder="Nama penerima SHU..."
                          className={`${CELL_TEXT_INPUT} font-medium`}
                        />
                      </td>
                      <td className="py-1.5 px-1.5 text-right">
                        <BufferedNumberInput
                          min={0}
                          max={100}
                          maxDecimals={2}
                          formatThousands={false}
                          value={row.percentage}
                          onCommit={(nextPct) =>
                            handlePatchShuShare(row.id, {
                              percentage: Math.max(0, Math.min(100, nextPct)),
                            })
                          }
                          className="h-7 w-14 rounded-md border border-transparent bg-transparent px-1 text-right text-[11.5px] font-semibold tabular-nums hover:border-zinc-200/80 focus:border-[#845E7D] focus:bg-white dark:focus:bg-[#1C1720] focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-zinc-900 dark:text-white">
                        {formatIDR(row.amountIdr)}
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          value={row.bankAccount}
                          onChange={(e) =>
                            handlePatchShuShare(row.id, {
                              bankAccount: e.target.value,
                            })
                          }
                          placeholder="Bank No.Rek - Atas Nama"
                          className={`${CELL_TEXT_INPUT} text-[11px] text-zinc-600 dark:text-zinc-300`}
                        />
                      </td>
                      <td className="py-1.5 px-1 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteShuShare(row.id)}
                          aria-label={`Hapus ${row.name}`}
                          className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                        >
                          &times;
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {shuDist.rows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-zinc-200/80 dark:border-white/10 bg-zinc-50/95 dark:bg-[#1C1720] text-[11px] font-bold tabular-nums">
                    <td className="py-2 px-3">Total Distribusi SHU</td>
                    <td className="py-2 px-1.5 text-right">
                      {shuDist.totalPercentage}%
                    </td>
                    <td className="py-2 px-2.5 text-right text-[#7E5A79] dark:text-[#DFC5DA] whitespace-nowrap">
                      {formatIDR(shuDist.totalAmountIdr)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      </div>

      {/* Signature Pad Modal (Upload Transparent PNG or Draw Live) */}
      {sigTarget && sigModalMeta && (
        <SignaturePadModal
          open={Boolean(sigTarget)}
          personName={sigModalMeta.personName}
          roleLabel={sigModalMeta.roleLabel}
          currentSignatureUrl={sigModalMeta.currentUrl}
          onClose={() => setSigTarget(null)}
          onSave={(nextUrl) => {
            if (sigTarget.kind === 'koordinator') {
              mutateDb((prev) => ({
                ...prev,
                koordinatorSignatureUrl: nextUrl,
              }));
            } else if (sigTarget.kind === 'finance') {
              mutateDb((prev) => ({
                ...prev,
                financePicSignatureUrl: nextUrl,
              }));
            } else {
              handlePatchMember(sigTarget.memberId, { signatureUrl: nextUrl });
            }
            setSigTarget(null);
          }}
        />
      )}
    </div>
  );
}
