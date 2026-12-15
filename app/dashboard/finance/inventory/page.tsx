'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatIDR,
  formatUSD,
  safeIDR,
  safeUSD,
  STUDIO_CLUSTERS,
  STUDIO_COORDINATORS,
  STUDIO_SLUG_TO_ID,
  useWorkspaceStore,
  type StudioId,
  type StudioSlug,
} from '@/lib/workspace-store';
import { getInventoryAllowedStudioSlugs } from '@/lib/auth/session-guard';
import {
  buildEmptyInventoryMap,
  getInventoryStorageStudioSlug,
  INVENTORY_CATEGORIES,
  INVENTORY_CONDITIONS,
  INVENTORY_LOCATIONS,
  INVENTORY_OFFICIAL_LINKS,
  INVENTORY_STORAGE_KEY,
  parseNumericQty,
  type InventoryCategory,
  type InventoryCondition,
  type InventoryLocation,
  type StudioInventoryItem,
} from '@/lib/inventory-data';
import { type DocSectionSpec } from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { filterActiveStudios } from '@/lib/studio-archive-guard';

type Currency = 'IDR' | 'USD';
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

const CATEGORY_BADGE_STYLE: Record<InventoryCategory, string> = {
  Elektronik: 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30',
  Perabotan: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  'Alat Makan': 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E] border-[#7CA982]/30',
  'Alat Masak': 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  'Alat Kebersihan': 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
  Perkakas: 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30',
  Printilan: 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0] border-[#845E7D]/30',
  'Lain-lain': 'bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30',
};

export default function InventarisStudioPage() {
  const {
    store,
    hydrated,
    viewerTier,
    setActiveStudio,
  } = useWorkspaceStore();

  const currentViewer = store.currentViewer;

  const reportContainerRef = useRef<HTMLDivElement>(null);

  // FIX 8: Strictly filter selectable studios to active (non-archived) studios in the viewer's Rumah Usaha household_access scope
  const inventoryAllowedStudioIds = useMemo<StudioId[]>(() => {
    const slugs = getInventoryAllowedStudioSlugs(
      viewerTier,
      currentViewer?.allowedStudios,
      currentViewer?.householdAccess
    );
    const scoped = slugs
      .map((slug) => STUDIO_SLUG_TO_ID[slug as StudioSlug])
      .filter((id): id is StudioId => Boolean(id));
    return filterActiveStudios(scoped, store.studioProfiles);
  }, [
    viewerTier,
    currentViewer?.allowedStudios,
    currentViewer?.householdAccess,
    store.studioProfiles,
  ]);

  const [selectedInventoryStudio, setSelectedInventoryStudio] =
    useState<StudioId | null>(null);

  const studioId: StudioId = useMemo(() => {
    if (
      selectedInventoryStudio &&
      inventoryAllowedStudioIds.includes(selectedInventoryStudio)
    ) {
      return selectedInventoryStudio;
    }
    if (inventoryAllowedStudioIds.includes(store.activeStudio)) {
      return store.activeStudio;
    }
    return inventoryAllowedStudioIds[0] ?? store.activeStudio;
  }, [selectedInventoryStudio, inventoryAllowedStudioIds, store.activeStudio]);

  const handleSelectInventoryStudio = useCallback(
    (next: StudioId) => {
      if (!inventoryAllowedStudioIds.includes(next)) return;
      setSelectedInventoryStudio(next);
      setActiveStudio(next);
    },
    [inventoryAllowedStudioIds, setActiveStudio]
  );

  const fxRate = store.fxRate || 17000;
  const clusterName = STUDIO_CLUSTERS[studioId];
  const coord = STUDIO_COORDINATORS[studioId];

  const [currency, setCurrency] = useState<Currency>('IDR');
  const [inventoryByStudio, setInventoryByStudio] = useState<
    Record<StudioSlug, StudioInventoryItem[]>
  >(() => buildEmptyInventoryMap());
  const [invCategoryFilter, setInvCategoryFilter] = useState<'ALL' | InventoryCategory>('ALL');
  const [invLocationFilter, setInvLocationFilter] = useState<'ALL' | InventoryLocation>('ALL');
  const [invDocFilter, setInvDocFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');
  const [invSearch, setInvSearch] = useState('');
  const [showAddInventory, setShowAddInventory] = useState(false);

  const [newInvName, setNewInvName] = useState('');
  const [newInvCategory, setNewInvCategory] = useState<InventoryCategory>('Perabotan');
  const [newInvQty, setNewInvQty] = useState('1');
  const [newInvUnitPrice, setNewInvUnitPrice] = useState('0');
  const [newInvCondition, setNewInvCondition] = useState<InventoryCondition>('Masih Bagus');
  const [newInvLocation, setNewInvLocation] = useState<InventoryLocation>('Jogja');
  const [newInvDocumented, setNewInvDocumented] = useState(true);
  const [newInvNotes, setNewInvNotes] = useState('');

  const activeStudioSlug = getInventoryStorageStudioSlug(studioId);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const saveSeqRef = useRef<number>(0);
  const { isBusy: isMutatingInventory, runLocked: runInventoryMutationLocked } =
    useSubmitLock();
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    studioSlug: StudioSlug;
    items: StudioInventoryItem[];
  } | null>(null);

  const executeInventoryPut = useCallback(
    async (
      studioSlug: StudioSlug,
      items: StudioInventoryItem[],
      options?: { keepalive?: boolean }
    ) => {
      const seq = ++saveSeqRef.current;
      pendingSaveRef.current = { studioSlug, items };
      if (!options?.keepalive) {
        setSaveStatus('saving');
        setSaveError(null);
      }

      try {
        const res = await fetch('/api/finance/inventory', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          keepalive: options?.keepalive,
          body: JSON.stringify({ studioId: studioSlug, items }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          updatedAt?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal menyimpan Inventaris Studio (HTTP ${res.status}).`
          );
        }
        if (saveSeqRef.current === seq) {
          invalidateClientFetchCache('/api/finance/inventory');
          pendingSaveRef.current = null;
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
              : 'Gagal menyimpan Inventaris Studio ke database.'
          );
        }
      }
    },
    []
  );

  const flushPendingInventorySave = useCallback(
    (keepalive = false) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingSaveRef.current) {
        const { studioSlug, items } = pendingSaveRef.current;
        void executeInventoryPut(studioSlug, items, { keepalive });
      }
    },
    [executeInventoryPut]
  );

  const scheduleInventorySave = useCallback(
    (
      studioSlug: StudioSlug,
      items: StudioInventoryItem[],
      immediate: boolean
    ) => {
      pendingSaveRef.current = { studioSlug, items };
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (immediate) {
        void executeInventoryPut(studioSlug, items);
      } else {
        setSaveStatus('saving');
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          if (pendingSaveRef.current) {
            const payload = pendingSaveRef.current;
            void executeInventoryPut(payload.studioSlug, payload.items);
          }
        }, 450);
      }
    },
    [executeInventoryPut]
  );

  // Hydrate studio inventory from server API on mount & studio switch
  useEffect(() => {
    if (!hydrated || !activeStudioSlug) return;

    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    setSaveStatus('loading');
    setSaveError(null);

    void fetch(
      `/api/finance/inventory?studioId=${encodeURIComponent(activeStudioSlug)}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          persisted?: boolean;
          items?: StudioInventoryItem[];
          updatedAt?: string | null;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal memuat Inventaris Studio (HTTP ${res.status}).`
          );
        }
        if (json.persisted && Array.isArray(json.items)) {
          setInventoryByStudio((prev) => ({
            ...prev,
            [activeStudioSlug]: json.items as StudioInventoryItem[],
          }));
        }
        if (json.updatedAt) {
          setLastSavedWib(formatWibHHmm(json.updatedAt));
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
            : 'Gagal memuat data Inventaris Studio dari server.'
        );
      });

    return () => {
      controller.abort();
      if (debounceTimerRef.current && pendingSaveRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        const payload = pendingSaveRef.current;
        void executeInventoryPut(payload.studioSlug, payload.items, {
          keepalive: true,
        });
      }
    };
  }, [hydrated, activeStudioSlug, reloadNonce, executeInventoryPut]);

  // Flush any pending debounced edits when leaving the page
  useEffect(() => {
    const onPageHide = () => flushPendingInventorySave(true);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flushPendingInventorySave(true);
    };
  }, [flushPendingInventorySave]);

  const handleRetryInventory = useCallback(() => {
    if (pendingSaveRef.current) {
      const payload = pendingSaveRef.current;
      void executeInventoryPut(payload.studioSlug, payload.items);
      return;
    }
    setReloadNonce((n) => n + 1);
  }, [executeInventoryPut]);

  const persistInventory = useCallback(
    (
      updater: (
        prev: Record<StudioSlug, StudioInventoryItem[]>
      ) => Record<StudioSlug, StudioInventoryItem[]>,
      immediate = true
    ) => {
      setInventoryByStudio((prev) => {
        const next = updater(prev);
        scheduleInventorySave(
          activeStudioSlug,
          next[activeStudioSlug] ?? [],
          immediate
        );
        return next;
      });
    },
    [activeStudioSlug, scheduleInventorySave]
  );

  const fmt = useCallback(
    (idr: number) =>
      currency === 'IDR' ? formatIDR(idr) : formatUSD(safeUSD(idr / fxRate)),
    [currency, fxRate]
  );

  const studioInventory = useMemo(
    () => inventoryByStudio[activeStudioSlug] ?? [],
    [inventoryByStudio, activeStudioSlug]
  );

  const inventoryStats = useMemo(() => {
    let totalValuationIDR = 0;
    let totalUnits = 0;
    let documentedCount = 0;
    const locMap = new Map<string, number>();

    for (const item of studioInventory) {
      totalValuationIDR += Math.max(0, safeIDR(item.totalValue));
      totalUnits += parseNumericQty(item.qty);
      if (item.documented) documentedCount += 1;
      const loc = item.location || '-';
      locMap.set(loc, (locMap.get(loc) ?? 0) + 1);
    }

    let topLocation = '-';
    let topLocationCount = 0;
    locMap.forEach((count, loc) => {
      if (count > topLocationCount) {
        topLocation = loc;
        topLocationCount = count;
      }
    });

    const rowCount = studioInventory.length;
    const docPct = rowCount > 0 ? (documentedCount / rowCount) * 100 : 0;

    return {
      totalValuationIDR,
      rowCount,
      totalUnits: Math.round(totalUnits * 10) / 10,
      documentedCount,
      docPct,
      topLocation,
      topLocationCount,
    };
  }, [studioInventory]);

  const filteredInventory = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return studioInventory.filter((item) => {
      if (invCategoryFilter !== 'ALL' && item.category !== invCategoryFilter) {
        return false;
      }
      if (invLocationFilter !== 'ALL' && item.location !== invLocationFilter) {
        return false;
      }
      if (invDocFilter === 'YES' && !item.documented) return false;
      if (invDocFilter === 'NO' && item.documented) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.location.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [studioInventory, invCategoryFilter, invLocationFilter, invDocFilter, invSearch]);

  const handlePatchInventory = useCallback(
    (
      itemId: string,
      patch: Partial<StudioInventoryItem>,
      immediate = true
    ) => {
      persistInventory(
        (prev) => ({
          ...prev,
          [activeStudioSlug]: (prev[activeStudioSlug] ?? []).map((item) => {
            if (item.id !== itemId) return item;
            const next = { ...item, ...patch };
            const numericQty = parseNumericQty(next.qty);
            next.totalValue = Math.round(
              numericQty * Math.max(0, safeIDR(next.unitPrice))
            );
            return next;
          }),
        }),
        immediate
      );
    },
    [activeStudioSlug, persistInventory]
  );

  const handleDeleteInventory = useCallback(
    (itemId: string) => {
      void runInventoryMutationLocked(async () => {
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        const nextItems = (
          pendingSaveRef.current?.studioSlug === activeStudioSlug
            ? pendingSaveRef.current.items
            : (inventoryByStudio[activeStudioSlug] ?? [])
        ).filter((item) => item.id !== itemId);
        setInventoryByStudio((prev) => ({
          ...prev,
          [activeStudioSlug]: nextItems,
        }));
        await executeInventoryPut(activeStudioSlug, nextItems);
      });
    },
    [
      activeStudioSlug,
      executeInventoryPut,
      inventoryByStudio,
      runInventoryMutationLocked,
    ]
  );

  const handleAddInventorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newInvName.trim();
    if (!cleanName) return;
    const rawQtyText = newInvQty.trim();
    const parsedNum = Number(rawQtyText);
    const finalQty: number | string =
      rawQtyText && !Number.isNaN(parsedNum) && /^\d+(\.\d+)?$/.test(rawQtyText)
        ? parsedNum
        : rawQtyText || 1;
    const unitPrice = Math.max(0, safeIDR(Number(newInvUnitPrice) || 0));
    const totalValue = Math.round(parseNumericQty(finalQty) * unitPrice);

    const newItem: StudioInventoryItem = {
      id: `inv-${activeStudioSlug}-${Date.now().toString(36)}`,
      studioId: activeStudioSlug,
      name: cleanName,
      category: newInvCategory,
      qty: finalQty,
      unitPrice,
      totalValue,
      condition: newInvCondition,
      location: newInvLocation,
      documented: newInvDocumented,
      notes: newInvNotes.trim(),
    };

    void runInventoryMutationLocked(async () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const baseItems =
        pendingSaveRef.current?.studioSlug === activeStudioSlug
          ? pendingSaveRef.current.items
          : (inventoryByStudio[activeStudioSlug] ?? []);
      const nextItems = [newItem, ...baseItems];
      setInventoryByStudio((prev) => ({
        ...prev,
        [activeStudioSlug]: nextItems,
      }));
      setNewInvName('');
      setNewInvQty('1');
      setNewInvUnitPrice('0');
      setNewInvNotes('');
      setShowAddInventory(false);
      await executeInventoryPut(activeStudioSlug, nextItems);
    });
  };

  const exportCsvRows = useMemo(
    () =>
      studioInventory.map((it) => ({
        Studio: studioId,
        Nama_Barang: it.name,
        Kategori: it.category,
        Jumlah: String(it.qty),
        Satuan_IDR: it.unitPrice,
        Total_IDR: it.totalValue,
        Kondisi: it.condition,
        Lokasi: it.location,
        Dokumentasi: it.documented ? 'SUDAH' : 'BELUM',
        Keterangan: it.notes || '-',
      })),
    [studioInventory, studioId]
  );

  const exportDocSections: DocSectionSpec[] = useMemo(
    () => [
      {
        heading: `01. Ringkasan Inventaris Aset — ${studioId}`,
        metrics: [
          { label: 'Total Valuasi Inventaris Studio', value: fmt(inventoryStats.totalValuationIDR) },
          { label: 'Total Jenis Barang', value: `${inventoryStats.rowCount} Jenis` },
          { label: 'Total Unit Barang', value: `${inventoryStats.totalUnits} Unit` },
          {
            label: 'Status Dokumentasi',
            value: `${inventoryStats.documentedCount}/${inventoryStats.rowCount} (${inventoryStats.docPct.toFixed(0)}%)`,
          },
        ],
      },
      {
        heading: `02. Daftar Inventaris Studio — ${studioId}`,
        tableHeaders: ['Nama Barang', 'Kategori', 'Jumlah', 'Satuan', 'Total', 'Kondisi', 'Lokasi', 'Dok'],
        tableRows: studioInventory.map((it) => [
          it.name,
          it.category,
          String(it.qty),
          fmt(it.unitPrice),
          fmt(it.totalValue),
          it.condition,
          it.location,
          it.documented ? '[✓]' : '[ ]',
        ]),
      },
    ],
    [studioId, fmt, inventoryStats, studioInventory]
  );

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] p-8 flex items-center justify-center">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat Inventaris Studio...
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
        {/* ================= CLEAN HEADER ================= */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              Inventaris Studio
            </h1>
            <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {coord} · {studioId}
            </span>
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
            activeStudioId={studioId}
            allowedStudioIdsOverride={inventoryAllowedStudioIds}
            onSelectStudio={handleSelectInventoryStudio}
            allowStudioSwitch={inventoryAllowedStudioIds.length > 1}
            showMonthSelector={false}
            periodLabel="Aset Rumah Usaha"
            showCurrencyToggle
            currency={currency}
            onCurrencyChange={(c) => setCurrency(c as Currency)}
            exportConfig={{
              fileNamePrefix: `Santer_Inventaris_${studioId.replace(/\s+/g, '_')}`,
              csvRows: exportCsvRows,
              docTitle: `Inventaris Studio — ${studioId}`,
              docSubtitle: `${clusterName} | Koordinator: ${coord} | Kurs Rp ${fxRate.toLocaleString('id-ID')}/USD`,
              docSections: exportDocSections,
            }}
          />
        </header>

        {saveError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-rose-700 dark:text-rose-200">
              <strong className="font-semibold">
                Sinkronisasi Inventaris Studio Gagal:
              </strong>{' '}
              {saveError}
            </div>
            <button
              type="button"
              disabled={isMutatingInventory}
              onClick={handleRetryInventory}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0 disabled:opacity-50"
            >
              Coba Simpan Ulang
            </button>
          </div>
        )}

        {/* ================= INVENTORY KPI CARDS ================= */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="glass-card min-w-0 p-4 sm:p-5 space-y-2">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Total Valuasi Inventaris Studio
            </div>
            <div className="sw-metric text-xl sm:text-2xl md:text-[26px] leading-none pt-0.5 truncate">
              {fmt(inventoryStats.totalValuationIDR)}
            </div>
            <div className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
              ≈{' '}
              {currency === 'IDR'
                ? formatUSD(safeUSD(inventoryStats.totalValuationIDR / fxRate))
                : formatIDR(inventoryStats.totalValuationIDR)}
            </div>
          </div>

          <div className="glass-card min-w-0 p-4 sm:p-5 space-y-2">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Total Jenis &amp; Unit Barang
            </div>
            <div className="sw-metric text-xl sm:text-2xl md:text-[26px] leading-none pt-0.5 truncate">
              {inventoryStats.rowCount} Jenis
            </div>
            <div className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
              {inventoryStats.totalUnits} Total Unit ({studioId})
            </div>
          </div>

          <div className="glass-card min-w-0 p-4 sm:p-5 space-y-2">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Status Dokumentasi
            </div>
            <div className="flex items-baseline gap-2.5 pt-0.5">
              <span className="sw-metric text-xl sm:text-2xl md:text-[26px] leading-none">
                {inventoryStats.documentedCount} / {inventoryStats.rowCount}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                  inventoryStats.docPct >= 80
                    ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                    : 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499]'
                }`}
              >
                {inventoryStats.docPct.toFixed(0)}%
              </span>
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              Terdokumentasi di Google Drive
            </div>
          </div>

          <div className="glass-card p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Lokasi Terbanyak &amp; Link Bukti
              </span>
              <span className="glass-pill text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                {inventoryStats.topLocation} ({inventoryStats.topLocationCount})
              </span>
            </div>
            <div className="flex flex-col gap-1.5 pt-0.5">
              <a
                href={INVENTORY_OFFICIAL_LINKS.driveDocsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-between rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
              >
                <span>Folder Drive Dokumentasi</span>
                <span>&#8599;</span>
              </a>
              <a
                href={INVENTORY_OFFICIAL_LINKS.masterSheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-between rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 transition-colors"
              >
                <span>Master Sheet Inventaris (Santer Workspace)</span>
                <span>&#8599;</span>
              </a>
            </div>
          </div>
        </section>

        {/* ================= FILTERS & + TAMBAH BARANG ================= */}
        <section className="glass-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
            <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 sm:gap-1.5 whitespace-nowrap pb-1 max-w-full">
              <button
                type="button"
                onClick={() => setInvCategoryFilter('ALL')}
                className={invCategoryFilter === 'ALL' ? 'glass-pill-active' : 'glass-pill'}
              >
                Semua
              </button>
              {INVENTORY_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setInvCategoryFilter(cat)}
                  className={invCategoryFilter === cat ? 'glass-pill-active' : 'glass-pill'}
                >
                  {cat}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAddInventory((prev) => !prev)}
              className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              + Tambah Barang Inventaris
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter lokasi inventaris"
                value={invLocationFilter}
                onChange={(e) =>
                  setInvLocationFilter(e.target.value as 'ALL' | InventoryLocation)
                }
                className="h-9 rounded-full border border-white/80 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-3.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 focus:outline-none"
              >
                <option value="ALL">Semua Lokasi</option>
                {INVENTORY_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center gap-1 rounded-full bg-white/55 dark:bg-zinc-900/60 border border-white/80 dark:border-white/10 p-1">
                {(
                  [
                    { id: 'ALL', label: 'Semua Dok' },
                    { id: 'YES', label: 'Sudah Dok' },
                    { id: 'NO', label: 'Belum Dok' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInvDocFilter(opt.id)}
                    className={
                      invDocFilter === opt.id
                        ? 'glass-pill-active'
                        : 'rounded-full px-3 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300'
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
              placeholder="Cari nama barang, lokasi, keterangan..."
              className="h-9 w-full sm:w-64 rounded-full border border-white/80 dark:border-white/10 bg-white/75 dark:bg-zinc-900/70 px-4 text-xs placeholder:text-zinc-400 focus:outline-none"
            />
          </div>

          {showAddInventory && (
            <form
              onSubmit={handleAddInventorySubmit}
              className="grid grid-cols-1 gap-3 border-t border-zinc-200/60 dark:border-white/[0.06] pt-4 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Nama Barang
                </label>
                <input
                  type="text"
                  required
                  value={newInvName}
                  onChange={(e) => setNewInvName(e.target.value)}
                  placeholder="Contoh: Kursi Kerja / AC"
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-1.5 text-xs focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Kategori
                </label>
                <select
                  value={newInvCategory}
                  onChange={(e) => setNewInvCategory(e.target.value as InventoryCategory)}
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                >
                  {INVENTORY_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-1">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Jumlah
                </label>
                <input
                  type="text"
                  value={newInvQty}
                  onChange={(e) => setNewInvQty(e.target.value)}
                  placeholder="1 / 17 M"
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Satuan (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={newInvUnitPrice}
                  onChange={(e) => setNewInvUnitPrice(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs text-right tabular-nums focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Kondisi &amp; Lokasi
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={newInvCondition}
                    onChange={(e) => setNewInvCondition(e.target.value as InventoryCondition)}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-1.5 text-[11px] focus:outline-none"
                  >
                    {INVENTORY_CONDITIONS.map((cond) => (
                      <option key={cond} value={cond}>
                        {cond}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newInvLocation}
                    onChange={(e) => setNewInvLocation(e.target.value as InventoryLocation)}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2 py-1.5 text-[11px] focus:outline-none"
                  >
                    {INVENTORY_LOCATIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sm:col-span-2 flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={newInvDocumented}
                    onChange={(e) => setNewInvDocumented(e.target.checked)}
                    className="rounded border-zinc-300"
                  />
                  Dok
                </label>
                <input
                  type="text"
                  value={newInvNotes}
                  onChange={(e) => setNewInvNotes(e.target.value)}
                  placeholder="Ket..."
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isMutatingInventory}
                  className="glass-pill-active shrink-0 disabled:opacity-50"
                >
                  {isMutatingInventory ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* ================= INVENTORY TABLE ================= */}
        <section className="glass-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Inventaris Aset &amp; Rumah Usaha — {studioId}
            </h2>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
              Menampilkan {filteredInventory.length} dari {studioInventory.length} barang
            </span>
          </div>

          {filteredInventory.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-400">
              Belum ada data inventaris yang cocok untuk {studioId}. Klik &ldquo;+ Tambah Barang Inventaris&rdquo; untuk menambahkan.
            </div>
          ) : (
            <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
              <table className="w-full min-w-[780px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="py-3 px-3 text-center w-14">Dok</th>
                    <th className="py-3 px-4">Nama Barang</th>
                    <th className="py-3 px-3">Kategori</th>
                    <th className="py-3 px-3 text-center">Jumlah</th>
                    <th className="py-3 px-3 text-right">Satuan ({currency})</th>
                    <th className="py-3 px-4 text-right font-semibold text-zinc-900 dark:text-zinc-100">
                      Total ({currency})
                    </th>
                    <th className="py-3 px-3">Kondisi</th>
                    <th className="py-3 px-3">Lokasi</th>
                    <th className="py-3 px-3">Keterangan</th>
                    <th className="py-3 px-2 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {filteredInventory.map((item) => (
                    <tr
                      key={item.id}
                      className="group hover:bg-white/70 dark:hover:bg-[#1C1920] transition-colors"
                    >
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            handlePatchInventory(item.id, {
                              documented: !item.documented,
                            })
                          }
                          aria-label={
                            item.documented
                              ? 'Tandai belum dokumentasi'
                              : 'Tandai sudah dokumentasi'
                          }
                          className={`h-6 w-6 rounded-full border text-xs font-bold transition-colors ${
                            item.documented
                              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 border-transparent'
                              : 'bg-white/70 dark:bg-[#161419] border-zinc-300 dark:border-white/20 text-transparent hover:text-zinc-400'
                          }`}
                        >
                          ✓
                        </button>
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.name}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                            CATEGORY_BADGE_STYLE[item.category]
                          }`}
                        >
                          {item.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-sans tracking-tight font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
                        {item.qty}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          aria-label={`Harga satuan ${item.name}`}
                          value={item.unitPrice}
                          onChange={(e) =>
                            handlePatchInventory(
                              item.id,
                              {
                                unitPrice: Math.max(0, safeIDR(e.target.value)),
                              },
                              false
                            )
                          }
                          onBlur={() => flushPendingInventorySave()}
                          className="w-28 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-right font-sans tracking-tight text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 px-4 text-right font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {fmt(item.totalValue)}
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label={`Kondisi ${item.name}`}
                          value={item.condition}
                          onChange={(e) =>
                            handlePatchInventory(item.id, {
                              condition: e.target.value as InventoryCondition,
                            })
                          }
                          className="rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 focus:outline-none"
                        >
                          {INVENTORY_CONDITIONS.map((cond) => (
                            <option key={cond} value={cond}>
                              {cond}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label={`Lokasi ${item.name}`}
                          value={item.location}
                          onChange={(e) =>
                            handlePatchInventory(item.id, {
                              location: e.target.value as InventoryLocation,
                            })
                          }
                          className="rounded-lg border border-zinc-200/70 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 focus:outline-none"
                        >
                          {INVENTORY_LOCATIONS.map((loc) => (
                            <option key={loc} value={loc}>
                              {loc}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={item.notes}
                          placeholder="—"
                          aria-label={`Keterangan ${item.name}`}
                          onChange={(e) =>
                            handlePatchInventory(
                              item.id,
                              { notes: e.target.value },
                              false
                            )
                          }
                          onBlur={() => flushPendingInventorySave()}
                          className="w-40 bg-transparent px-1.5 py-1 text-xs text-zinc-600 dark:text-zinc-300 focus:bg-white/80 dark:focus:bg-[#1C1920] rounded focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          disabled={isMutatingInventory}
                          onClick={() => handleDeleteInventory(item.id)}
                          aria-label={`Hapus ${item.name}`}
                          className="text-sm text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-red-500 disabled:opacity-40"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
