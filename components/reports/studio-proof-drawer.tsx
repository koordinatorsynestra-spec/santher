'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  flushPendingSupabaseSync,
  formatIDR,
  formatUSD,
  getEquityItemProofList,
  getStudioVerifiedEquity,
  isEquityItemCountedValid,
  safeIDR,
  safeUSD,
  STUDIO_ID_TO_SLUG,
  useWorkspaceStore,
  type EquityItemCategory,
  type EquityProofShot,
  type StudioEquityItem,
  type StudioId,
} from '@/lib/workspace-store';
import { formatIdrInput, parseIdrInput } from '@/lib/format-currency';
import {
  isConvertibleImageFile,
  UPLOAD_STATUS_CONVERTING,
  uploadCompressedWebpToStorage,
} from '@/lib/storage-upload';
import { toCanonicalProofStorageStudioId } from '@/lib/equity-proof-utils';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';

export type DbRecordTypeChoice = 'bank' | 'held_fund' | 'asset' | 'receivable';

export const RECORD_TYPE_OPTIONS: ReadonlyArray<{
  value: DbRecordTypeChoice;
  category: EquityItemCategory;
  label: string;
  short: string;
}> = [
  { value: 'bank', category: 'bank', label: 'Bank Likuid (Kas Tabungan)', short: 'BANK' },
  { value: 'held_fund', category: 'market_hold', label: 'Dana Tertahan / In Transit', short: 'HOLD' },
  { value: 'asset', category: 'safety_fund', label: 'Pengamanan Aset / Safety Fund', short: 'ASET' },
  { value: 'receivable', category: 'receivable', label: 'Piutang Client / Agensi', short: 'PIUTANG' },
] as const;

export const BASE_PLATFORM_PRESETS: ReadonlyArray<{
  label: string;
  category: EquityItemCategory;
}> = [
  { label: 'Bank BCA', category: 'bank' },
  { label: 'Bank Jago', category: 'bank' },
  { label: 'Krom Bank', category: 'bank' },
  { label: 'Money in Transit', category: 'market_hold' },
  { label: 'PayPal', category: 'market_hold' },
  { label: 'Stripe', category: 'market_hold' },
  { label: 'Fiverr', category: 'market_hold' },
  { label: 'Etsy', category: 'market_hold' },
  { label: 'LTK', category: 'market_hold' },
  { label: 'Pengamanan Aset', category: 'safety_fund' },
  { label: 'Piutang', category: 'receivable' },
] as const;

export function categoryToRecordType(cat: EquityItemCategory): DbRecordTypeChoice {
  if (cat === 'bank') return 'bank';
  if (cat === 'market_hold') return 'held_fund';
  if (cat === 'receivable') return 'receivable';
  return 'asset';
}

export function recordTypeToCategory(rt: DbRecordTypeChoice): EquityItemCategory {
  if (rt === 'bank') return 'bank';
  if (rt === 'held_fund') return 'market_hold';
  if (rt === 'receivable') return 'receivable';
  return 'safety_fund';
}

interface StudioProofDrawerProps {
  open: boolean;
  initialStudioId: StudioId;
  allowedStudios: readonly StudioId[];
  onClose: () => void;
}

export function StudioProofDrawer({
  open,
  initialStudioId,
  allowedStudios,
  onClose,
}: StudioProofDrawerProps) {
  const {
    store,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    updateStudioEquityItems,
  } = useWorkspaceStore();

  const [studioId, setStudioId] = useState<StudioId>(initialStudioId);
  const [activePasteRowId, setActivePasteRowId] = useState<string | null>(null);
  const [uploadingRowId, setUploadingRowId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);
  const { isBusy: isUploadingBusy, runLocked: runUploadLocked } = useSubmitLock();
  const { isBusy: isMutatingPos, runLocked: runPosMutationLocked } = useSubmitLock();
  const [lightboxShot, setLightboxShot] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setStudioId(initialStudioId);
    }
  }, [open, initialStudioId]);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.tone === 'error' ? 5000 : 2800;
    const t = window.setTimeout(() => setToast(null), ms);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleClose = useCallback(() => {
    void flushPendingSupabaseSync();
    onClose();
  }, [onClose]);

  const fxRate = store.fxRate || 17000;
  const activeMonth = store.activeMonth;
  const record = store.records[activeMonth]?.[studioId];

  const items = useMemo(() => {
    const raw = store.equityItemsByStudio[studioId] ?? [];
    return [...raw].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }, [store.equityItemsByStudio, studioId]);

  const summary = useMemo(() => getStudioVerifiedEquity(items), [items]);
  const totalRealShots = useMemo(
    () => items.reduce((acc, it) => acc + getEquityItemProofList(it).length, 0),
    [items]
  );

  // Build quick presets including dynamic VGen / Market accounts from this studio!
  const dynamicPresets = useMemo(() => {
    const studioAccPresets = (record?.accounts ?? []).map((acc) => ({
      label: `${acc.platform} ${acc.name}`,
      category: 'market_hold' as EquityItemCategory,
    }));
    const seen = new Set<string>();
    const combined: Array<{ label: string; category: EquityItemCategory }> = [];
    for (const p of [...BASE_PLATFORM_PRESETS, ...studioAccPresets]) {
      const key = p.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(p);
      }
    }
    return combined;
  }, [record?.accounts]);

  const nowWib = () =>
    `${new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })} WIB`;

  const uploadFilesForItem = useCallback(
    async (itemId: string, files: File[], replaceIndex?: number) => {
      if (isPeriodLockedForCurrentUser) return;
      const imageFiles = files.filter((f) => isConvertibleImageFile(f));
      if (imageFiles.length === 0) return;

      await runUploadLocked(async () => {
        setUploadingRowId(itemId);
        try {
          const slug = toCanonicalProofStorageStudioId(
            STUDIO_ID_TO_SLUG[studioId] || studioId
          );
          const periodKey = activePeriodKey || '2026-10';
          const uploadedShots: EquityProofShot[] = [];

          for (const file of imageFiles) {
            const res = await uploadCompressedWebpToStorage({
              file,
              bucket: 'proofs',
              studioId: slug,
              periodKey,
              profile: 'proof',
              signedUrlExpiresIn: 7200,
            });
            uploadedShots.push({
              url: res.url,
              path: res.path,
            });
          }

          updateStudioEquityItems(studioId, (prev) =>
            prev.map((it) => {
              if (it.id !== itemId) return it;
              const currentShots = getEquityItemProofList(it);
              let nextShots: EquityProofShot[];
              if (typeof replaceIndex === 'number' && uploadedShots[0]) {
                nextShots = currentShots.map((s, idx) =>
                  idx === replaceIndex
                    ? { ...uploadedShots[0], caption: s.caption }
                    : s
                );
              } else {
                nextShots = [...currentShots, ...uploadedShots];
              }
              return {
                ...it,
                proofUrls: nextShots,
                proofImageUrl: nextShots[0]?.url ?? null,
                isVerified: true,
                updatedAt: nowWib(),
              };
            })
          );
          const flushRes = await flushPendingSupabaseSync();
          if (!flushRes.ok) {
            setToast({
              tone: 'error',
              message:
                flushRes.error ||
                'Bukti SS terunggah, tetapi gagal disimpan ke database.',
            });
          } else {
            setToast({
              tone: 'success',
              message: `${uploadedShots.length} screenshot WebP tersimpan untuk studio ${studioId}.`,
            });
          }
        } catch (err) {
          console.error('Upload Bukti SS gagal:', err);
          setToast({
            tone: 'error',
            message:
              err instanceof Error ? err.message : 'Gagal mengunggah screenshot.',
          });
        } finally {
          setUploadingRowId(null);
        }
      });
    },
    [
      studioId,
      activePeriodKey,
      isPeriodLockedForCurrentUser,
      updateStudioEquityItems,
      runUploadLocked,
    ]
  );

  // Global Ctrl+V listener while drawer is open and a row is targeted (or auto-targets last row)
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const targetId = activePasteRowId ?? items[items.length - 1]?.id;
      if (!targetId) return;
      const clipFiles: File[] = [];
      for (const item of Array.from(e.clipboardData?.items ?? [])) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && isConvertibleImageFile(f)) {
            clipFiles.push(f);
          }
        }
      }
      if (clipFiles.length > 0) {
        e.preventDefault();
        void uploadFilesForItem(targetId, clipFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, activePasteRowId, items, uploadFilesForItem]);

  if (!open) return null;

  const handleAddPos = (preset?: {
    label: string;
    category: EquityItemCategory;
  }) => {
    if (isPeriodLockedForCurrentUser) return;
    void runPosMutationLocked(
      () => {
        const id = `eq-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`;
        const nextSort = items.length;
        const isTransit = preset?.label === 'Money in Transit';
        const newItem: StudioEquityItem = {
          id,
          category: preset?.category ?? 'bank',
          institutionName: preset?.label ?? 'Bank BCA',
          accountHolder: '',
          notes: '',
          amountIDR: 0,
          amountUSD: 0,
          proofImageUrl: null,
          proofUrls: [],
          isVerified: isTransit,
          sortOrder: nextSort,
          updatedAt: nowWib(),
        };
        updateStudioEquityItems(studioId, (prev) => [...prev, newItem]);
        setActivePasteRowId(id);
        void flushPendingSupabaseSync();
      },
      { minLockMs: 250 }
    );
  };

  const handlePatchItem = (id: string, patch: Partial<StudioEquityItem>) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev.map((it) =>
        it.id === id ? { ...it, ...patch, updatedAt: nowWib() } : it
      )
    );
    if (patch.isVerified !== undefined || patch.category !== undefined) {
      void flushPendingSupabaseSync();
    }
  };

  const handleMoveItem = (index: number, direction: -1 | 1) => {
    if (isPeriodLockedForCurrentUser) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    const reindexed = copy.map((it, i) => ({ ...it, sortOrder: i }));
    updateStudioEquityItems(studioId, () => reindexed);
    void flushPendingSupabaseSync();
  };

  const handleDeleteShot = (itemId: string, shotIndex: number) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const nextShots = getEquityItemProofList(it).filter(
          (_, idx) => idx !== shotIndex
        );
        return {
          ...it,
          proofUrls: nextShots,
          proofImageUrl: nextShots[0]?.url ?? null,
          updatedAt: nowWib(),
        };
      })
    );
    void flushPendingSupabaseSync();
  };

  const handleUpdateShotCaption = (
    itemId: string,
    shotIndex: number,
    caption: string
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const nextShots = getEquityItemProofList(it).map((s, idx) =>
          idx === shotIndex ? { ...s, caption } : s
        );
        return {
          ...it,
          proofUrls: nextShots,
          updatedAt: nowWib(),
        };
      })
    );
  };

  const handleDeletePos = (itemId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev
        .filter((it) => it.id !== itemId)
        .map((it, idx) => ({ ...it, sortOrder: idx }))
    );
    void flushPendingSupabaseSync();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 dark:bg-black/65 backdrop-blur-md"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Kelola Bukti SS Studio"
        onClick={(e) => e.stopPropagation()}
        className="sw-modal-surface flex h-full w-full max-w-2xl flex-col text-zinc-900 dark:text-[#F3EEF2] border-l"
      >
        {/* Drawer Header */}
        <div className="shrink-0 border-b border-zinc-200/80 dark:border-white/10 px-5 py-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#7A5675] dark:text-[#C8A2C0]">
                Live Sync · public.equity_records
              </span>
              <h2 className="text-base font-bold text-zinc-900 dark:text-white">
                Kelola Pos Saldo &amp; Bukti SS Studio
              </h2>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 dark:bg-white/10 text-zinc-700 dark:text-zinc-200"
            >
              &times;
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <select
              value={studioId}
              onChange={(e) => setStudioId(e.target.value as StudioId)}
              className="rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-[#1C1920] px-3 py-1.5 text-xs font-semibold"
            >
              {allowedStudios.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="rounded-full bg-[#F5EFF8] dark:bg-[#7A5675]/20 px-3 py-1 font-semibold text-[#7A5675] dark:text-[#DFC5DA]">
                {items.length} Pos · {totalRealShots} Bukti SS
              </span>
              <span className="rounded-full bg-[#ECF8F3] dark:bg-[#1F7A5A]/20 px-3 py-1 font-bold text-[#1F7A5A] dark:text-[#7CA982]">
                {formatIDR(summary.verifiedNetIDR)}
              </span>
            </div>
          </div>

          {/* Unlimited Add Pos + Quick Presets */}
          {!isPeriodLockedForCurrentUser && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isMutatingPos || isPeriodLockedForCurrentUser}
                  onClick={() => handleAddPos()}
                  className="rounded-full bg-[#7A5675] hover:bg-[#664662] disabled:opacity-50 px-4 py-1.5 text-xs font-semibold text-white transition-colors"
                >
                  + Tambah Pos &amp; Bukti SS
                </button>
                <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                  Klik pos lalu tekan <kbd className="rounded border px-1 py-0.5 text-[9.5px]">Ctrl+V</kbd> dari Snipping Tool
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {dynamicPresets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={isMutatingPos || isPeriodLockedForCurrentUser}
                    onClick={() => handleAddPos(p)}
                    className="shrink-0 rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 hover:bg-[#F5EFF8] dark:bg-white/[0.04] disabled:opacity-50 px-2.5 py-1 text-[10.5px] font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {toast && (
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={`mx-5 mt-3 rounded-xl border px-3.5 py-2 text-xs font-medium ${
              toast.tone === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-[#1F7A5A]/30 bg-[#ECF8F3] text-[#1F7A5A]'
            }`}
          >
            {toast.message}
          </div>
        )}

        {/* Scrollable Pos List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3.5">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/15 p-10 text-center text-xs text-zinc-500">
              Belum ada Pos Saldo untuk {studioId}. Klik <strong>+ Tambah Pos &amp; Bukti SS</strong> di atas.
            </div>
          ) : (
            items.map((item, idx) => {
              const shots = getEquityItemProofList(item);
              const isValid = isEquityItemCountedValid(item);
              const isPasteTarget = activePasteRowId === item.id;
              const isDragTarget = dragOverRowId === item.id;
              const recType = categoryToRecordType(item.category);
              const inputId = `drawer-ss-${item.id}`;

              return (
                <div
                  key={item.id}
                  onClick={() => setActivePasteRowId(item.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverRowId(item.id);
                  }}
                  onDragLeave={() =>
                    setDragOverRowId((prev) => (prev === item.id ? null : prev))
                  }
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverRowId(null);
                    const dropped = Array.from(e.dataTransfer.files ?? []);
                    if (dropped.length > 0) {
                      void uploadFilesForItem(item.id, dropped);
                    }
                  }}
                  className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                    isDragTarget
                      ? 'border-[#7A5675] bg-[#F5EFF8]/70 dark:bg-[#7A5675]/15'
                      : isPasteTarget
                        ? 'border-[#7A5675]/60 bg-white dark:bg-[#1B1821] ring-1 ring-[#7A5675]/25'
                        : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50/60 dark:bg-white/[0.03]'
                  }`}
                >
                  {/* Row Top Controls: Order + Type + Label + Delete */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419]">
                        <button
                          type="button"
                          disabled={idx === 0 || isPeriodLockedForCurrentUser}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveItem(idx, -1);
                          }}
                          title="Naikkan urutan"
                          className="px-1.5 py-0.5 text-[11px] disabled:opacity-30 hover:text-[#7A5675]"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={
                            idx === items.length - 1 ||
                            isPeriodLockedForCurrentUser
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveItem(idx, 1);
                          }}
                          title="Turunkan urutan"
                          className="px-1.5 py-0.5 text-[11px] disabled:opacity-30 hover:text-[#7A5675]"
                        >
                          ↓
                        </button>
                      </div>

                      <select
                        value={recType}
                        disabled={isPeriodLockedForCurrentUser}
                        onChange={(e) =>
                          handlePatchItem(item.id, {
                            category: recordTypeToCategory(
                              e.target.value as DbRecordTypeChoice
                            ),
                          })
                        }
                        className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 py-1 text-[10.5px] font-semibold"
                      >
                        {RECORD_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.short} · {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isValid}
                          disabled={
                            shots.length > 0 || isPeriodLockedForCurrentUser
                          }
                          onChange={(e) =>
                            handlePatchItem(item.id, {
                              isVerified: e.target.checked,
                              ...(e.target.checked
                                ? {}
                                : { proofImageUrl: null }),
                            })
                          }
                          className="h-3.5 w-3.5 accent-[#1F7A5A]"
                        />
                        <span>
                          {shots.length > 0
                            ? `${shots.length} SS Valid`
                            : 'Valid (Tanpa SS)'}
                        </span>
                      </label>
                      {!isPeriodLockedForCurrentUser && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeletePos(item.id);
                          }}
                          className="rounded-lg px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inputs: Platform/Bank + IDR + USD + Notes */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-5">
                      <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                        Nama Pos / Akun (platform_or_bank)
                      </label>
                      <input
                        type="text"
                        list={`presets-${studioId}`}
                        disabled={isPeriodLockedForCurrentUser}
                        value={item.institutionName}
                        onChange={(e) =>
                          handlePatchItem(item.id, {
                            institutionName: e.target.value,
                          })
                        }
                        onBlur={() => void flushPendingSupabaseSync()}
                        placeholder="cth: VGen Ravier / Bank BCA"
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-xs font-semibold"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                        Nominal IDR
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        disabled={isPeriodLockedForCurrentUser}
                        value={formatIdrInput(item.amountIDR)}
                        onChange={(e) => {
                          const idr = parseIdrInput(e.target.value);
                          handlePatchItem(item.id, {
                            amountIDR: idr,
                            amountUSD: safeUSD(idr / fxRate),
                          });
                        }}
                        onBlur={() => void flushPendingSupabaseSync()}
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-right text-xs font-bold tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                        USD (Opsional)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        disabled={isPeriodLockedForCurrentUser}
                        value={
                          item.amountUSD !== undefined
                            ? item.amountUSD
                            : safeUSD(item.amountIDR / fxRate)
                        }
                        onChange={(e) => {
                          const usd = Math.max(0, safeUSD(e.target.value));
                          handlePatchItem(item.id, {
                            amountUSD: usd,
                            amountIDR: safeIDR(usd * fxRate),
                          });
                        }}
                        onBlur={() => void flushPendingSupabaseSync()}
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1.5 text-right text-xs tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        value={item.accountHolder ?? ''}
                        onChange={(e) =>
                          handlePatchItem(item.id, {
                            accountHolder: e.target.value,
                          })
                        }
                        onBlur={() => void flushPendingSupabaseSync()}
                        placeholder="Pemegang rek / keterangan akun..."
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1 text-[11px]"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <input
                        type="text"
                        disabled={isPeriodLockedForCurrentUser}
                        value={item.notes ?? ''}
                        onChange={(e) =>
                          handlePatchItem(item.id, { notes: e.target.value })
                        }
                        onBlur={() => void flushPendingSupabaseSync()}
                        placeholder="Catatan tambahan (opsional)..."
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1 text-[11px]"
                      />
                    </div>
                  </div>

                  {/* Multi-Screenshot Gallery + Upload / Drop / Paste Zone */}
                  <div className="space-y-2 pt-1">
                    {shots.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {shots.map((shot, sIdx) => {
                          const replaceId = `replace-${item.id}-${sIdx}`;
                          return (
                            <div
                              key={`${item.id}-shot-${sIdx}`}
                              className="rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#141217] p-1.5 space-y-1.5"
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightboxShot({
                                    title: `${item.institutionName} (${shot.caption || `SS #${sIdx + 1}`})`,
                                    url: shot.url,
                                  });
                                }}
                                className="block w-full h-24 rounded-lg bg-[#FCFBFE] border border-zinc-100 overflow-hidden"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={shot.url}
                                  alt={shot.caption || item.institutionName}
                                  crossOrigin="anonymous"
                                  className="h-full w-full object-contain"
                                />
                              </button>
                              <input
                                type="text"
                                disabled={isPeriodLockedForCurrentUser}
                                value={shot.caption ?? ''}
                                onChange={(e) =>
                                  handleUpdateShotCaption(
                                    item.id,
                                    sIdx,
                                    e.target.value
                                  )
                                }
                                onBlur={() => void flushPendingSupabaseSync()}
                                placeholder={`Label SS #${sIdx + 1} (cth: PayPal)`}
                                className="w-full rounded-md border border-zinc-200/70 dark:border-white/10 bg-zinc-50 dark:bg-[#1C1920] px-1.5 py-0.5 text-[10px]"
                              />
                              {!isPeriodLockedForCurrentUser && (
                                <div className="flex items-center justify-between text-[10px]">
                                  <label
                                    htmlFor={replaceId}
                                    className="cursor-pointer font-medium text-[#7A5675] hover:underline"
                                  >
                                    Ganti
                                  </label>
                                  <input
                                    id={replaceId}
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (f) {
                                        void uploadFilesForItem(
                                          item.id,
                                          [f],
                                          sIdx
                                        );
                                      }
                                    }}
                                    className="hidden"
                                  />
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteShot(item.id, sIdx);
                                    }}
                                    className="text-rose-600 hover:underline"
                                  >
                                    Hapus
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {!isPeriodLockedForCurrentUser && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#7A5675]/35 bg-[#F7F4F9]/70 dark:bg-white/[0.02] px-3 py-2">
                        <span className="text-[10.5px] text-zinc-600 dark:text-zinc-300">
                          {uploadingRowId === item.id
                            ? UPLOAD_STATUS_CONVERTING
                            : isPasteTarget
                              ? 'Siap menerima Paste (Ctrl+V) atau tarik beberapa gambar ke sini'
                              : 'Klik kartu untuk Paste (Ctrl+V) atau unggah banyak SS sekaligus'}
                        </span>
                        <label
                          htmlFor={inputId}
                          className={`cursor-pointer shrink-0 rounded-full bg-[#7A5675] hover:bg-[#664662] px-3 py-1 text-[10.5px] font-semibold text-white ${isUploadingBusy ? 'opacity-60 pointer-events-none' : ''}`}
                        >
                          {uploadingRowId === item.id
                            ? UPLOAD_STATUS_CONVERTING
                            : '+ Upload Multi-SS'}
                        </label>
                        <input
                          id={inputId}
                          type="file"
                          accept="image/*"
                          multiple
                          disabled={isUploadingBusy || uploadingRowId === item.id}
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = '';
                            if (files.length > 0) {
                              void uploadFilesForItem(item.id, files);
                            }
                          }}
                          className="hidden"
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          <datalist id={`presets-${studioId}`}>
            {dynamicPresets.map((p) => (
              <option key={p.label} value={p.label} />
            ))}
          </datalist>
        </div>
      </div>

      {lightboxShot && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 dark:bg-black/80 backdrop-blur-md p-4"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxShot(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="sw-modal-surface max-w-3xl w-full rounded-2xl border p-4 space-y-3 text-zinc-900 dark:text-[#F3EEF2]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                {lightboxShot.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
              >
                Tutup
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxShot.url}
              alt={lightboxShot.title}
              crossOrigin="anonymous"
              className="max-h-[75vh] w-full object-contain rounded-xl bg-[#FCFBFE] border border-zinc-200"
            />
          </div>
        </div>
      )}
    </div>
  );
}
