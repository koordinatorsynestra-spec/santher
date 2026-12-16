'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useWorkspaceStore,
  EquityItemCategory,
  EquityProofShot,
  StudioEquityItem,
  flushPendingSupabaseSync,
  getEquityItemProofList,
  getSafeStudioMonthlyRecord,
  getStudioLogoUrl,
  getStudioVerifiedEquity,
  isEquityItemCountedValid,
  formatIDR,
  formatUSD,
  safeUSD,
  STUDIO_ID_TO_SLUG,
} from '@/lib/workspace-store';
import {
  idrToUsd,
  resolveFxRate,
  roundIdr,
  usdToIdr,
} from '@/lib/finance-engine';
import { ReportExportBar, type DocSectionSpec } from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { sanitizeExportFileSegment } from '@/lib/visual-export-data';
import {
  isConvertibleImageFile,
  signProofPathsViaApi,
  UPLOAD_STATUS_CONVERTING,
  uploadCompressedWebpToStorage,
} from '@/lib/storage-upload';
import {
  isStorageProofObjectPath,
  toCanonicalProofStorageStudioId,
} from '@/lib/equity-proof-utils';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { buildOverviewExportSlides } from '@/lib/executive-report-engine';
import {
  formatIdrInput,
  parseDecimalCurrencyInput,
  parseIdrInput,
} from '@/lib/format-currency';
import { BufferedNumberInput } from '@/components/ui/buffered-input';
import {
  isLtkAccount,
  LTK_UNPAID_EQUITY_LABEL,
  summarizeUnpaidLtkOrders,
} from '@/lib/ltk-invoice-utils';
import {
  BASE_PLATFORM_PRESETS,
  RECORD_TYPE_OPTIONS,
  categoryToRecordType,
  recordTypeToCategory,
  type DbRecordTypeChoice,
} from '@/components/reports/studio-proof-drawer';

const CATEGORY_META: Record<
  EquityItemCategory,
  { label: string; shortCode: string; isLiability?: boolean }
> = {
  bank: { label: 'Kas Bank Likuid', shortCode: 'BANK' },
  market_hold: { label: 'Dana Tertahan / In Transit', shortCode: 'HOLD' },
  safety_fund: { label: 'Pengamanan Aset', shortCode: 'ASET' },
  receivable: { label: 'Piutang Client', shortCode: 'PIUTANG' },
  payable: { label: 'Kewajiban / Hutang', shortCode: 'HUTANG', isLiability: true },
};

const GLASS_CARD = 'sw-card p-5';

export default function PosisiKasEkuitasPage() {
  const {
    store,
    hydrated,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    ensureModuleLoaded,
    setActiveStudio,
    updateStudioEquityItems,
  } = useWorkspaceStore();

  useEffect(() => {
    void ensureModuleLoaded('daily');
  }, [activePeriodKey, ensureModuleLoaded]);

  const reportContainerRef = useRef<HTMLDivElement>(null);
  const studioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  const fxRate = resolveFxRate(store.fxRate);
  const record = getSafeStudioMonthlyRecord(store, activeMonth, studioId);

  const activeStudioRef = useRef(studioId);
  const activePeriodKeyRef = useRef(activePeriodKey || '2026-10');
  useEffect(() => {
    activeStudioRef.current = studioId;
    activePeriodKeyRef.current = activePeriodKey || '2026-10';
  }, [studioId, activePeriodKey]);

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  const equityItems = useMemo(() => {
    const raw = store.equityItemsByStudio[studioId] ?? [];
    return [...raw].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }, [store.equityItemsByStudio, studioId]);

  const summary = useMemo(
    () => getStudioVerifiedEquity(equityItems),
    [equityItems]
  );

  const totalRealScreenshots = useMemo(
    () =>
      equityItems.reduce(
        (acc, it) => acc + getEquityItemProofList(it).length,
        0
      ),
    [equityItems]
  );

  const completionRatioPct = useMemo(() => {
    if (summary.totalCount === 0) return 0;
    return Math.round((summary.verifiedCount / summary.totalCount) * 100);
  }, [summary.verifiedCount, summary.totalCount]);

  // Hero card split derived cleanly from lib/workspace-store + lib/finance-engine summary
  const kasLikuidIDR = roundIdr(summary.byCategoryVerifiedIDR.bank);
  const danaTertahanDanAsetIDR = roundIdr(
    summary.byCategoryVerifiedIDR.market_hold +
      summary.byCategoryVerifiedIDR.safety_fund +
      summary.byCategoryVerifiedIDR.receivable -
      summary.byCategoryVerifiedIDR.payable
  );

  // Dynamic quick presets: active studio's market accounts FIRST (accent tinted), followed by general banks/assets
  const quickPresets = useMemo(() => {
    const accountPresets = (record?.accounts ?? []).map((acc) => ({
      label: `${acc.platform} ${acc.name}`,
      category: 'market_hold' as EquityItemCategory,
      isStudioAccount: true,
    }));
    const basePresets = BASE_PLATFORM_PRESETS.map((p) => ({
      ...p,
      isStudioAccount: false,
    }));
    const seen = new Set<string>();
    const list: Array<{
      label: string;
      category: EquityItemCategory;
      isStudioAccount: boolean;
    }> = [];
    for (const p of [...accountPresets, ...basePresets]) {
      const k = p.label.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        list.push(p);
      }
    }
    return list;
  }, [record?.accounts]);

  const [activePasteRowId, setActivePasteRowId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);
  const [uploadingRowId, setUploadingRowId] = useState<string | null>(null);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const [optimisticShotsByRow, setOptimisticShotsByRow] = useState<
    Record<string, EquityProofShot[]>
  >({});
  const [signedUrlOverrides, setSignedUrlOverrides] = useState<
    Record<string, string>
  >({});
  const resignAttemptedRef = useRef<Set<string>>(new Set());
  const { isBusy: isUploadingAny, runLocked: runUploadLocked } = useSubmitLock();
  const { isBusy: isMutatingPos, runLocked: runPosMutationLocked } = useSubmitLock();
  const [toastState, setToastState] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [lightbox, setLightbox] = useState<{
    title: string;
    subtitle?: string;
    url: string;
  } | null>(null);
  const [showUnpaidLtkItems, setShowUnpaidLtkItems] = useState<boolean>(false);

  const hasStudioLtkAccount = useMemo(
    () => (record?.accounts ?? []).some((acc) => isLtkAccount(acc)),
    [record?.accounts]
  );

  const studioOrderEntries = useMemo(
    () => store.orderEntries[studioId] ?? [],
    [store.orderEntries, studioId]
  );

  const studioLtkOrderCount = useMemo(() => {
    const ltkIds = new Set(
      (record?.accounts ?? [])
        .filter((acc) => isLtkAccount(acc))
        .map((acc) => acc.id)
    );
    if (ltkIds.size === 0) return 0;
    return studioOrderEntries.filter((ord) => ltkIds.has(ord.accountId)).length;
  }, [record?.accounts, studioOrderEntries]);

  const unpaidLtk = useMemo(
    () =>
      summarizeUnpaidLtkOrders(
        { accounts: record?.accounts ?? [], orders: studioOrderEntries },
        fxRate
      ),
    [record?.accounts, studioOrderEntries, fxRate]
  );

  useEffect(() => {
    setActivePasteRowId(null);
    setDragOverRowId(null);
    setUploadingRowId(null);
    setOptimisticShotsByRow({});
    resignAttemptedRef.current.clear();
  }, [studioId, activePeriodKey]);

  useEffect(() => {
    if (!toastState) return;
    const delayMs = toastState.type === 'error' ? 8000 : 3500;
    const t = window.setTimeout(() => setToastState(null), delayMs);
    return () => window.clearTimeout(t);
  }, [toastState]);

  // Auto-sign any proof shots that still carry a raw Storage object path (e.g. after boot timeout or reload)
  useEffect(() => {
    const rawPathsToSign: string[] = [];
    for (const item of equityItems) {
      for (const shot of getEquityItemProofList(item)) {
        const candidatePath =
          shot.path || (isStorageProofObjectPath(shot.url) ? shot.url : '');
        const needsSigning =
          isStorageProofObjectPath(shot.url) &&
          candidatePath &&
          !signedUrlOverrides[candidatePath];
        if (needsSigning) {
          rawPathsToSign.push(candidatePath);
        }
      }
    }
    if (rawPathsToSign.length === 0) return;

    let cancelled = false;
    void signProofPathsViaApi(rawPathsToSign, 7200).then((signedMap) => {
      if (cancelled || Object.keys(signedMap).length === 0) return;
      setSignedUrlOverrides((prev) => ({ ...prev, ...signedMap }));
    });
    return () => {
      cancelled = true;
    };
  }, [equityItems, signedUrlOverrides]);

  const resolveShotDisplayUrl = useCallback(
    (shot: EquityProofShot): string => {
      if (shot.path && signedUrlOverrides[shot.path]) {
        return signedUrlOverrides[shot.path];
      }
      if (isStorageProofObjectPath(shot.url) && signedUrlOverrides[shot.url]) {
        return signedUrlOverrides[shot.url];
      }
      return shot.url;
    },
    [signedUrlOverrides]
  );

  const handleImageLoadError = useCallback((shot: EquityProofShot) => {
    const storagePath =
      shot.path || (isStorageProofObjectPath(shot.url) ? shot.url : '');
    if (!storagePath || resignAttemptedRef.current.has(storagePath)) return;
    resignAttemptedRef.current.add(storagePath);
    void signProofPathsViaApi([storagePath], 7200).then((signedMap) => {
      if (signedMap[storagePath]) {
        setSignedUrlOverrides((prev) => ({
          ...prev,
          [storagePath]: signedMap[storagePath],
        }));
      }
    });
  }, []);

  const nowTimestamp = () => {
    const formatted = new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${formatted} WIB`;
  };

  const uploadFilesToPos = useCallback(
    async (itemId: string, files: File[], replaceIndex?: number) => {
      if (isPeriodLockedForCurrentUser) return;
      const imageFiles = files.filter((f) => isConvertibleImageFile(f));
      if (imageFiles.length === 0) {
        setToastState({
          type: 'error',
          message:
            'Format file tidak didukung. Gunakan gambar PNG, JPG, JPEG, WebP, atau paste langsung dari Snipping Tool (Ctrl+V).',
        });
        return;
      }

      const uploadStudioId = studioId;
      const uploadPeriodKey = activePeriodKey || '2026-10';
      await runUploadLocked(async () => {
        setUploadingRowId(itemId);
        setUploadStatusText(UPLOAD_STATUS_CONVERTING);

        // Immediate optimistic local preview thumbnails while compressing & uploading
        const localBlobUrls: string[] = [];
        const optimisticEntries: EquityProofShot[] = imageFiles.map((f) => {
          const blobUrl = URL.createObjectURL(f);
          localBlobUrls.push(blobUrl);
          return {
            url: blobUrl,
            caption: f.name ? f.name.replace(/\.[^.]+$/, '') : undefined,
            isUploading: true,
          };
        });
        setOptimisticShotsByRow((prev) => ({
          ...prev,
          [itemId]: optimisticEntries,
        }));

        try {
          const canonicalStudioFolder = toCanonicalProofStorageStudioId(
            STUDIO_ID_TO_SLUG[uploadStudioId] || store.activeStudioId || uploadStudioId
          );
          const uploadedShots: EquityProofShot[] = [];

          for (const file of imageFiles) {
            const uploaded = await uploadCompressedWebpToStorage({
              file,
              bucket: 'proofs',
              studioId: canonicalStudioFolder,
              periodKey: uploadPeriodKey,
              profile: 'proof',
              signedUrlExpiresIn: 7200,
              onStatusChange: (st) => setUploadStatusText(st),
            });
            uploadedShots.push({
              url: uploaded.url,
              path: uploaded.path,
            });
            if (uploaded.signedUrl && uploaded.path) {
              setSignedUrlOverrides((prev) => ({
                ...prev,
                [uploaded.path]: uploaded.signedUrl!,
              }));
            }
          }

          // Discard stale upload completion if studio or period switched mid-flight
          if (
            activeStudioRef.current !== uploadStudioId ||
            activePeriodKeyRef.current !== uploadPeriodKey
          ) {
            return;
          }

          updateStudioEquityItems(uploadStudioId, (prev) =>
            prev.map((it) => {
              if (it.id !== itemId) return it;
              const existing = getEquityItemProofList(it);
              const nextShots =
                typeof replaceIndex === 'number' && uploadedShots[0]
                  ? existing.map((s, idx) =>
                      idx === replaceIndex
                        ? { ...uploadedShots[0], caption: s.caption }
                        : s
                    )
                  : [...existing, ...uploadedShots];
              return {
                ...it,
                proofUrls: nextShots,
                proofImageUrl: nextShots[0]?.url ?? null,
                isVerified: true,
                updatedAt: nowTimestamp(),
              };
            })
          );

          const flushResult = await flushPendingSupabaseSync();
          if (!flushResult.ok) {
            setToastState({
              type: 'error',
              message: `Gambar berhasil diunggah ke Storage, tetapi gagal menyimpan ke database equity_records: ${flushResult.error ?? 'Unknown error'}`,
            });
          } else {
            setToastState({
              type: 'success',
              message: `${uploadedShots.length} bukti screenshot (WebP 1600px) berhasil diunggah & tersinkron ke Supabase.`,
            });
          }
        } catch (err) {
          if (
            activeStudioRef.current === uploadStudioId &&
            activePeriodKeyRef.current === uploadPeriodKey
          ) {
            console.error('Upload bukti saldo gagal:', err);
            setToastState({
              type: 'error',
              message:
                err instanceof Error
                  ? `Gagal mengunggah bukti saldo: ${err.message}`
                  : 'Gagal mengunggah bukti saldo ke Supabase Storage.',
            });
          }
        } finally {
          setOptimisticShotsByRow((prev) => {
            if (!prev[itemId]) return prev;
            const next = { ...prev };
            delete next[itemId];
            return next;
          });
          for (const blobUrl of localBlobUrls) {
            URL.revokeObjectURL(blobUrl);
          }
          if (
            activeStudioRef.current === uploadStudioId &&
            activePeriodKeyRef.current === uploadPeriodKey
          ) {
            setUploadingRowId(null);
            setUploadStatusText('');
          }
        }
      });
    },
    [
      studioId,
      store.activeStudioId,
      activePeriodKey,
      isPeriodLockedForCurrentUser,
      updateStudioEquityItems,
      runUploadLocked,
    ]
  );

  // Ctrl+V paste straight from Snipping Tool onto focused/selected Pos!
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isPeriodLockedForCurrentUser) return;
      const targetId =
        activePasteRowId ?? equityItems[equityItems.length - 1]?.id;
      if (!targetId) return;
      const pastedImages: File[] = [];
      for (const item of Array.from(e.clipboardData?.items ?? [])) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && isConvertibleImageFile(f)) {
            pastedImages.push(f);
          }
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        void uploadFilesToPos(targetId, pastedImages);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activePasteRowId, equityItems, isPeriodLockedForCurrentUser, uploadFilesToPos]);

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
        const cat = preset?.category ?? 'bank';
        const inst = preset?.label ?? 'Bank BCA';
        const isTransit = inst === 'Money in Transit';

        const newItem: StudioEquityItem = {
          id,
          category: cat,
          institutionName: inst,
          accountHolder:
            cat === 'bank' ? `a.n. ${record.coordinator} (${studioId})` : '',
          notes: '',
          amountIDR: 0,
          amountUSD: 0,
          proofImageUrl: null,
          proofUrls: [],
          isVerified: isTransit,
          sortOrder: equityItems.length,
          updatedAt: nowTimestamp(),
        };

        updateStudioEquityItems(studioId, (prev) => [...prev, newItem]);
        setActivePasteRowId(id);
        void flushPendingSupabaseSync();
      },
      { minLockMs: 250 }
    );
  };

  const handlePatchRow = (
    itemId: string,
    patch: Partial<StudioEquityItem>
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev.map((it) =>
        it.id === itemId
          ? { ...it, ...patch, updatedAt: nowTimestamp() }
          : it
      )
    );
    if (patch.isVerified !== undefined || patch.category !== undefined) {
      void flushPendingSupabaseSync();
    }
  };

  const handleMoveItem = (index: number, direction: -1 | 1) => {
    if (isPeriodLockedForCurrentUser) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= equityItems.length) return;
    const copy = [...equityItems];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    const reindexed = copy.map((it, idx) => ({ ...it, sortOrder: idx }));
    updateStudioEquityItems(studioId, () => reindexed);
    void flushPendingSupabaseSync();
  };

  const handleUpdateAmountIDR = (itemId: string, rawIdr: string | number) => {
    if (isPeriodLockedForCurrentUser) return;
    const cleanIDR = parseIdrInput(rawIdr);
    handlePatchRow(itemId, {
      amountIDR: cleanIDR,
      amountUSD: idrToUsd(cleanIDR, fxRate),
    });
  };

  const handleUpdateAmountUSD = (itemId: string, rawUsd: unknown) => {
    if (isPeriodLockedForCurrentUser) return;
    const cleanUSD =
      typeof rawUsd === 'string' || typeof rawUsd === 'number'
        ? parseDecimalCurrencyInput(rawUsd, { maxDecimals: 2 })
        : Math.max(0, safeUSD(rawUsd));
    handlePatchRow(itemId, {
      amountUSD: cleanUSD,
      amountIDR: usdToIdr(cleanUSD, fxRate),
    });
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
          updatedAt: nowTimestamp(),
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
          updatedAt: nowTimestamp(),
        };
      })
    );
  };

  const handleDeleteItem = (itemId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    updateStudioEquityItems(studioId, (prev) =>
      prev
        .filter((it) => it.id !== itemId)
        .map((it, idx) => ({ ...it, sortOrder: idx }))
    );
    void flushPendingSupabaseSync();
  };

  const handleSyncUnpaidLtkToHold = useCallback(async () => {
    if (isPeriodLockedForCurrentUser) return;
    await runPosMutationLocked(async () => {
      const targetLabelLow = LTK_UNPAID_EQUITY_LABEL.toLowerCase();
      const notesSummary =
        unpaidLtk.items.length > 0
          ? unpaidLtk.items
              .slice(0, 8)
              .map(
                (it) =>
                  `${it.clientName} (${it.product}): ${formatIDR(it.amountIdr)}`
              )
              .join(' · ') +
            (unpaidLtk.items.length > 8
              ? ` · +${unpaidLtk.items.length - 8} lainnya`
              : '')
          : 'Semua order LTK periode ini sudah dibayar.';
      const holderSummary = `${unpaidLtk.count} order LTK belum bayar`;

      updateStudioEquityItems(studioId, (prev) => {
        const existingIdx = prev.findIndex(
          (it) => it.institutionName.trim().toLowerCase() === targetLabelLow
        );
        if (existingIdx >= 0) {
          return prev.map((it, idx) =>
            idx === existingIdx
              ? {
                  ...it,
                  category: 'market_hold',
                  institutionName: LTK_UNPAID_EQUITY_LABEL,
                  accountHolder: holderSummary,
                  notes: notesSummary,
                  amountIDR: unpaidLtk.totalIdr,
                  amountUSD: unpaidLtk.totalUsd,
                  isVerified: true,
                  updatedAt: nowTimestamp(),
                }
              : it
          );
        }
        const nextItem: StudioEquityItem = {
          id:
            typeof crypto !== 'undefined' &&
            typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `ltk-hold-${Date.now().toString(36)}`,
          category: 'market_hold',
          institutionName: LTK_UNPAID_EQUITY_LABEL,
          accountHolder: holderSummary,
          notes: notesSummary,
          amountIDR: unpaidLtk.totalIdr,
          amountUSD: unpaidLtk.totalUsd,
          proofImageUrl: null,
          proofUrls: [],
          isVerified: true,
          sortOrder: prev.length,
          updatedAt: nowTimestamp(),
        };
        return [...prev, nextItem];
      });

      const flushRes = await flushPendingSupabaseSync();
      setToastState(
        flushRes.ok
          ? {
              type: 'success',
              message: `Dana Tertahan LTK (${unpaidLtk.count} order · ${formatIDR(unpaidLtk.totalIdr)}) berhasil disinkronkan ke HOLD.`,
            }
          : {
              type: 'error',
              message:
                flushRes.error ||
                'Gagal menyimpan sinkronisasi Dana Tertahan LTK.',
            }
      );
    });
  }, [
    isPeriodLockedForCurrentUser,
    runPosMutationLocked,
    unpaidLtk,
    updateStudioEquityItems,
    studioId,
  ]);

  const exportCsvRows = useMemo(() => {
    return equityItems.map((it, idx) => {
      const shots = getEquityItemProofList(it);
      const isValid = isEquityItemCountedValid(it);
      return {
        Order: idx + 1,
        Studio: studioId,
        Period: activeMonth,
        Record_Type: categoryToRecordType(it.category),
        Category: CATEGORY_META[it.category].label,
        Platform_Or_Bank: it.institutionName,
        Account_Holder: it.accountHolder ?? '-',
        Notes: it.notes ?? '-',
        Nominal_USD: it.amountUSD ?? idrToUsd(it.amountIDR, fxRate),
        Nominal_IDR: it.amountIDR,
        Screenshot_Count: shots.length,
        Validation_Status: isValid ? 'VALID' : 'BELUM VALID',
        Updated_At: it.updatedAt,
      };
    });
  }, [equityItems, studioId, activeMonth, fxRate]);

  const exportDocSections: DocSectionSpec[] = useMemo(() => {
    return [
      {
        heading: `Ringkasan Validasi Kas & Ekuitas (${studioId} · ${activeMonth})`,
        metrics: [
          {
            label: 'Total Kas + Equity VALID',
            value: `${formatIDR(summary.verifiedNetIDR)} (${formatUSD(
              idrToUsd(summary.verifiedNetIDR, fxRate)
            )})`,
          },
          {
            label: 'Total Pos & Bukti SS Asli',
            value: `${equityItems.length} Pos · ${totalRealScreenshots} Bukti SS`,
          },
          {
            label: 'Rasio Verifikasi Pos',
            value: `${summary.verifiedCount} / ${summary.totalCount} (${completionRatioPct}%)`,
          },
        ],
        tableHeaders: [
          'Tipe',
          'Bank / Akun Market',
          'Keterangan',
          'USD',
          'IDR',
          'Bukti SS',
        ],
        tableRows: equityItems.map((it) => {
          const shots = getEquityItemProofList(it);
          const isValid = isEquityItemCountedValid(it);
          return [
            CATEGORY_META[it.category].shortCode,
            it.institutionName,
            it.accountHolder || it.notes || '-',
            formatUSD(it.amountUSD ?? idrToUsd(it.amountIDR, fxRate)),
            formatIDR(it.amountIDR),
            shots.length > 0
              ? `${shots.length} SS Terlampir`
              : isValid
                ? 'Valid (Tanpa SS)'
                : 'Belum Upload',
          ];
        }),
      },
    ];
  }, [
    studioId,
    activeMonth,
    summary,
    completionRatioPct,
    equityItems,
    totalRealScreenshots,
    fxRate,
  ]);

  const equityExportFileName = useMemo(
    () =>
      `Santher_Equity_${sanitizeExportFileSegment(studioId)}_${sanitizeExportFileSegment(activeMonth)}`,
    [studioId, activeMonth]
  );

  const buildEquityExportPayload = useCallback(
    () => ({
      studioId,
      coordinator: record.coordinator,
      activeMonth,
      fxRate,
      studioLogoUrl: getStudioLogoUrl(studioId, store.studioProfiles),
      items: equityItems.map((it) => ({
        id: it.id,
        category: it.category,
        institutionName: it.institutionName,
        accountHolder: it.accountHolder,
        amountIDR: it.amountIDR,
        isValid: isEquityItemCountedValid(it),
        screenshotCount: getEquityItemProofList(it).length,
      })),
      fallbackSummary: {
        kasBankIdr: record.equity.kas_bank,
        asetTertahanIdr: record.equity.aset_tertahan,
        danaPengamanIdr: record.equity.dana_pengaman,
        piutangIdr: record.equity.piutang,
        hutangIdr: record.equity.hutang,
      },
    }),
    [
      studioId,
      record.coordinator,
      record.equity,
      activeMonth,
      fxRate,
      store.studioProfiles,
      equityItems,
    ]
  );

  const handleExportEquityVisualPng = useCallback(async () => {
    const { exportEquityVisualPng } = await import(
      '@/components/reports/equity-visual-export'
    );
    await exportEquityVisualPng(buildEquityExportPayload(), equityExportFileName);
  }, [buildEquityExportPayload, equityExportFileName]);

  const handleExportEquityVisualPdf = useCallback(async () => {
    const { exportEquityVisualPdf } = await import(
      '@/components/reports/equity-visual-export'
    );
    await exportEquityVisualPdf(buildEquityExportPayload(), equityExportFileName);
  }, [buildEquityExportPayload, equityExportFileName]);

  if (!hydrated) {
    return (
      <div className="p-8 flex items-center justify-center">
        <span className="font-sans tracking-tight text-xs text-zinc-500">
          Loading Posisi Kas &amp; Ekuitas...
        </span>
      </div>
    );
  }

  return (
    <div className="pb-8 text-zinc-900 dark:text-zinc-100">
      <div
        ref={reportContainerRef}
        className="max-w-[1520px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* Header */}
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
              Posisi Kas &amp; Ekuitas
            </h1>
            <span className="rounded-full bg-white/70 dark:bg-white/5 border border-zinc-200/80 dark:border-white/10 px-2.5 py-0.5 text-[11px] xl:text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {studioId} · {activeMonth}
            </span>
            <span className="rounded-full bg-[#F5EFF8] dark:bg-[#7A5675]/20 border border-[#DFCFE6] dark:border-[#C8A2C0]/25 px-2.5 py-0.5 text-[11px] xl:text-xs font-semibold text-[#7A5675] dark:text-[#DFC5DA] tabular-nums">
              {equityItems.length} Pos · {totalRealScreenshots} SS
            </span>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
            <ReportExportBar
              fileNamePrefix={equityExportFileName}
              csvRows={exportCsvRows}
              docTitle={`Posisi Kas & Ekuitas — ${studioId}`}
              docSubtitle={`${activeMonth} | Koor: ${record.coordinator} | ${formatIDR(fxRate)}/USD`}
              docSections={exportDocSections}
              onCustomPngExport={handleExportEquityVisualPng}
              onCustomPdfExport={handleExportEquityVisualPdf}
            />

            <GlobalCommandSearchTrigger
              activeStudioId={studioId}
              onSelectStudio={setActiveStudio}
              showMonthSelector
              showFxEditor
              exportConfig={{
                fileNamePrefix: equityExportFileName,
                csvRows: exportCsvRows,
                docTitle: `Posisi Kas & Ekuitas — ${studioId}`,
                docSubtitle: `${activeMonth} | Koor: ${record.coordinator} | ${formatIDR(fxRate)}/USD`,
                docSections: exportDocSections,
                executiveSlides: buildOverviewExportSlides({
                  periodLabel: `${studioId} · ${activeMonth}`,
                  fxRate,
                  rows: [
                    {
                      no: 1,
                      studioId,
                      coordinator: record.coordinator,
                      kasTabunganIdr: kasLikuidIDR,
                      danaTertahanIdr: danaTertahanDanAsetIDR,
                      totalEquityIdr: summary.verifiedNetIDR,
                    },
                  ],
                  totalProjects: equityItems.length,
                  inProgress: summary.unverifiedCount,
                  delivered: summary.verifiedCount,
                }),
                onCustomPngExport: handleExportEquityVisualPng,
                onCustomPdfExport: handleExportEquityVisualPdf,
              }}
            />
          </div>
        </header>

        {toastState && (
          <div
            role={toastState.type === 'error' ? 'alert' : 'status'}
            className={`rounded-2xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
              toastState.type === 'error'
                ? 'border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200'
                : 'border-[#1F7A5A]/30 bg-[#ECF8F3] dark:bg-[#1F7A5A]/15 text-[#1F7A5A] dark:text-[#7CA982]'
            }`}
          >
            <span>{toastState.message}</span>
            <button
              type="button"
              onClick={() => setToastState(null)}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              &times;
            </button>
          </div>
        )}

        {/* HERO: Kas Likuid | Dana Tertahan & Aset | Total Kas + Equity */}
        <section className="grid grid-cols-1 gap-2.5 sm:gap-3 xl:gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Total Kas Tabungan (Likuid)
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatIDR(kasLikuidIDR)}
            </p>
            <p className="mt-1.5 font-sans tracking-tight text-xs tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
              &asymp; {formatUSD(idrToUsd(kasLikuidIDR, fxRate))} · Rekening Bank Operasional
            </p>
          </div>

          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Dana Tertahan &amp; Aset Lain
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatIDR(danaTertahanDanAsetIDR)}
            </p>
            <p className="mt-1.5 font-sans tracking-tight text-xs tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
              &asymp; {formatUSD(idrToUsd(danaTertahanDanAsetIDR, fxRate))} · Market Hold, In Transit &amp; Pengaman
            </p>
          </div>

          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5 sm:col-span-2 lg:col-span-1">
            <p className="text-xs font-medium text-[#7A5675] dark:text-[#C8A2C0]">
              Total Equity (Kas + Dana Ditahan)
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatIDR(summary.verifiedNetIDR)}
            </p>
            <p className="mt-1.5 font-sans tracking-tight text-xs tabular-nums text-[#1F7A5A] dark:text-[#5E9E7E] truncate">
              {summary.verifiedCount}/{summary.totalCount} pos valid ({completionRatioPct}%) · {totalRealScreenshots} SS asli
            </p>
          </div>
        </section>

        {/* PIUTANG / DANA TERTAHAN LTK (BELUM BAYAR) BRIDGE BANNER */}
        {hasStudioLtkAccount &&
          (unpaidLtk.count > 0 || studioLtkOrderCount > 0) && (
            <section className="glass-card border border-amber-500/30 bg-amber-500/[0.04] p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      Piutang / Dana Tertahan LTK (Belum Bayar)
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-zinc-900 dark:text-white">
                      {unpaidLtk.count} order · {formatIDR(unpaidLtk.totalIdr)}
                    </span>
                    <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      (&asymp; {formatUSD(unpaidLtk.totalUsd)})
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                    Total order LTK berstatus <strong>Belum Bayar</strong> pada Daily Sheet {studioId} ({activeMonth}). Sinkronkan otomatis ke pos{' '}
                    <strong>{LTK_UNPAID_EQUITY_LABEL}</strong> (HOLD).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {unpaidLtk.items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowUnpaidLtkItems((p) => !p)}
                      className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-amber-500/40 transition-colors"
                    >
                      {showUnpaidLtkItems
                        ? 'Sembunyikan Rincian'
                        : `Lihat ${unpaidLtk.items.length} Order`}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isPeriodLockedForCurrentUser || isMutatingPos}
                    onClick={() => void handleSyncUnpaidLtkToHold()}
                    className="rounded-full bg-[#7A5675] hover:bg-[#674662] disabled:opacity-45 disabled:pointer-events-none px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors"
                  >
                    ↻ Sync ke Dana Tertahan (HOLD)
                  </button>
                </div>
              </div>

              {showUnpaidLtkItems && unpaidLtk.items.length > 0 && (
                <div className="rounded-xl border border-zinc-200/70 dark:border-white/10 bg-white/75 dark:bg-[#161419]/80 divide-y divide-zinc-200/60 dark:divide-white/[0.06] overflow-hidden">
                  {unpaidLtk.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {item.clientName}
                        </span>
                        <span className="mx-1.5 text-zinc-400">·</span>
                        <span className="text-zinc-600 dark:text-zinc-300">
                          {item.product}
                        </span>
                        <span className="ml-2 rounded-full bg-zinc-100 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                          {item.status}
                        </span>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatIDR(item.amountIdr)}
                        </span>
                        <span className="ml-1.5 text-[10px] text-zinc-400">
                          ({formatUSD(item.amountUsd)})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

        {/* UNLIMITED POS SALDO & MULTI-SCREENSHOT ACTION BAR */}
        <section className="glass-card p-3 sm:p-4 2xl:p-5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Pos Saldo &amp; Bukti Screenshot Dinamis ({studioId})
              </h2>
              <p className="text-[11px] xl:text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Tanpa batas slot! Tiap pos mendukung <strong>1, 2, atau lebih screenshot asli</strong>. Pilih baris lalu tekan <kbd className="rounded border px-1.5 py-0.5 text-[10px]">Ctrl+V</kbd> dari Snipping Tool atau drag-and-drop gambar.
              </p>
            </div>

            {!isPeriodLockedForCurrentUser && (
              <button
                type="button"
                disabled={isMutatingPos}
                onClick={() => handleAddPos()}
                className="shrink-0 rounded-full bg-[#7A5675] hover:bg-[#674662] disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors whitespace-nowrap"
              >
                + Tambah Pos &amp; Bukti SS
              </button>
            )}
          </div>

          {!isPeriodLockedForCurrentUser && (
            <div className="flex overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 pb-1 pt-0.5 whitespace-nowrap">
              <span className="shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 mr-1">
                Preset Cepat:
              </span>
              {quickPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={isMutatingPos}
                  onClick={() => handleAddPos(preset)}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                    preset.isStudioAccount
                      ? 'border-[#7A5675]/35 bg-[#F5EFF8] hover:bg-[#EADDF0] text-[#674662] dark:border-[#C8A2C0]/30 dark:bg-[#7A5675]/20 dark:hover:bg-[#7A5675]/35 dark:text-[#E5CEE1]'
                      : 'border-zinc-200/80 dark:border-white/10 bg-white/80 hover:bg-[#F5EFF8] dark:bg-white/[0.05] dark:hover:bg-[#7A5675]/25 text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* DYNAMIC POS CARDS / TABLE LIST */}
        <section className="space-y-3">
          {equityItems.length === 0 ? (
            <div className="glass-card border-dashed py-14 text-center text-xs text-zinc-500">
              Belum ada Pos Saldo tercatat pada {studioId}. Klik <strong>+ Tambah Pos &amp; Bukti SS</strong> atau pilih preset cepat di atas.
            </div>
          ) : (
            equityItems.map((item, idx) => {
              const shots = getEquityItemProofList(item);
              const optimisticShots = optimisticShotsByRow[item.id] ?? [];
              const displayShots: EquityProofShot[] = [
                ...shots,
                ...optimisticShots,
              ];
              const isValid = isEquityItemCountedValid(item);
              const isPasteTarget = activePasteRowId === item.id;
              const isDragTarget = dragOverRowId === item.id;
              const recType = categoryToRecordType(item.category);
              const uploadInputId = `multi-ss-upload-${item.id}`;
              const computedUsd =
                item.amountUSD !== undefined
                  ? item.amountUSD
                  : idrToUsd(item.amountIDR, fxRate);

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!isPeriodLockedForCurrentUser) setActivePasteRowId(item.id);
                  }}
                  onDragOver={(e) => {
                    if (isPeriodLockedForCurrentUser) return;
                    e.preventDefault();
                    setDragOverRowId(item.id);
                  }}
                  onDragLeave={() =>
                    setDragOverRowId((prev) =>
                      prev === item.id ? null : prev
                    )
                  }
                  onDrop={(e) => {
                    if (isPeriodLockedForCurrentUser) return;
                    e.preventDefault();
                    setDragOverRowId(null);
                    const files = Array.from(e.dataTransfer.files ?? []);
                    if (files.length > 0) {
                      void uploadFilesToPos(item.id, files);
                    }
                  }}
                  className={`glass-card p-4 sm:p-5 transition-all ${
                    isDragTarget
                      ? 'border-[#7A5675] ring-2 ring-[#7A5675]/30 bg-[#F5EFF8]/60 dark:bg-[#7A5675]/15'
                      : isPasteTarget
                        ? 'border-[#7A5675]/55 ring-1 ring-[#7A5675]/20'
                        : ''
                  }`}
                >
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                    {/* Left 6 Cols: Reorder, Record Type, Platform/Bank, Nominal IDR/USD, Notes */}
                    <div className="xl:col-span-6 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#F5EFF8] dark:bg-white/10 text-[11px] font-bold text-[#7A5675] dark:text-[#DFC5DA] tabular-nums">
                            {idx + 1}
                          </span>

                          <div className="inline-flex rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419]">
                            <button
                              type="button"
                              disabled={idx === 0 || isPeriodLockedForCurrentUser}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveItem(idx, -1);
                              }}
                              title="Geser ke atas"
                              className="px-2 py-0.5 text-xs disabled:opacity-30 hover:text-[#7A5675]"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={
                                idx === equityItems.length - 1 ||
                                isPeriodLockedForCurrentUser
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveItem(idx, 1);
                              }}
                              title="Geser ke bawah"
                              className="px-2 py-0.5 text-xs disabled:opacity-30 hover:text-[#7A5675]"
                            >
                              ↓
                            </button>
                          </div>

                          <select
                            value={recType}
                            disabled={isPeriodLockedForCurrentUser}
                            onChange={(e) =>
                              handlePatchRow(item.id, {
                                category: recordTypeToCategory(
                                  e.target.value as DbRecordTypeChoice
                                ),
                              })
                            }
                            aria-label="Tipe Pos Saldo"
                            className="rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/90 dark:bg-[#161419] px-2.5 py-1 text-[11px] font-semibold text-zinc-800 dark:text-zinc-100"
                          >
                            {RECORD_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.short} — {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.04] px-2.5 py-1 text-[10.5px] font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isValid}
                              disabled={
                                shots.length > 0 || isPeriodLockedForCurrentUser
                              }
                              onChange={(e) =>
                                handlePatchRow(item.id, {
                                  isVerified: e.target.checked,
                                  ...(e.target.checked
                                    ? {}
                                    : { proofImageUrl: null }),
                                })
                              }
                              className="h-3.5 w-3.5 accent-[#1F7A5A]"
                            />
                            <span
                              className={
                                isValid
                                  ? 'text-[#1F7A5A] dark:text-[#6CC49B]'
                                  : 'text-[#B4435C] dark:text-rose-300'
                              }
                            >
                              {shots.length > 0
                                ? `VALID (${shots.length} SS)`
                                : isValid
                                  ? 'VALID (Tanpa SS / Transit)'
                                  : 'BELUM VALID'}
                            </span>
                          </label>

                          {!isPeriodLockedForCurrentUser && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteItem(item.id);
                              }}
                              title="Hapus Pos Saldo"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-5">
                          <label className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                            Bank / Akun Market (platform_or_bank)
                          </label>
                          <input
                            type="text"
                            list="equity-platform-presets"
                            disabled={isPeriodLockedForCurrentUser}
                            value={item.institutionName}
                            onChange={(e) =>
                              handlePatchRow(item.id, {
                                institutionName: e.target.value,
                              })
                            }
                            onBlur={() => void flushPendingSupabaseSync()}
                            placeholder="cth: Bank BCA / VGen Ravier"
                            className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/90 dark:bg-[#161419] px-3 py-1.5 text-xs font-semibold text-zinc-900 dark:text-white focus:border-[#7A5675] focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-4">
                          <label className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                            Nominal IDR (BIGINT)
                          </label>
                          <div className="flex items-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/90 dark:bg-[#161419] px-2.5 py-1.5">
                            <span className="text-[11px] text-zinc-400 mr-1">
                              Rp
                            </span>
                            <input
                              type="text"
                              inputMode="numeric"
                              disabled={isPeriodLockedForCurrentUser}
                              value={formatIdrInput(item.amountIDR)}
                              onChange={(e) =>
                                handleUpdateAmountIDR(
                                  item.id,
                                  parseIdrInput(e.target.value)
                                )
                              }
                              onBlur={() => void flushPendingSupabaseSync()}
                              className="w-full bg-transparent text-right text-xs font-bold tabular-nums text-zinc-900 dark:text-white focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                            USD (Opsional)
                          </label>
                          <div className="flex items-center rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/90 dark:bg-[#161419] px-2.5 py-1.5">
                            <span className="text-[11px] text-zinc-400 mr-1">
                              $
                            </span>
                            <BufferedNumberInput
                              min={0}
                              maxDecimals={2}
                              formatThousands
                              disabled={isPeriodLockedForCurrentUser}
                              value={computedUsd}
                              onCommit={(nextUsd) =>
                                handleUpdateAmountUSD(item.id, nextUsd)
                              }
                              onBlurAfterCommit={() =>
                                void flushPendingSupabaseSync()
                              }
                              className="w-full bg-transparent text-right text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-200 focus:outline-none"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          disabled={isPeriodLockedForCurrentUser}
                          value={item.accountHolder ?? ''}
                          onChange={(e) =>
                            handlePatchRow(item.id, {
                              accountHolder: e.target.value,
                            })
                          }
                          onBlur={() => void flushPendingSupabaseSync()}
                          placeholder="No. Rekening / Pemegang Akun..."
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-3 py-1.5 text-xs text-zinc-800 dark:text-zinc-200 focus:outline-none"
                        />
                        <input
                          type="text"
                          disabled={isPeriodLockedForCurrentUser}
                          value={item.notes ?? ''}
                          onChange={(e) =>
                            handlePatchRow(item.id, {
                              notes: e.target.value,
                            })
                          }
                          onBlur={() => void flushPendingSupabaseSync()}
                          placeholder="Catatan pos (cth: VGen Payment + PayPal)..."
                          className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/75 dark:bg-[#161419] px-3 py-1.5 text-xs text-zinc-800 dark:text-zinc-200 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Right 6 Cols: Multi-Screenshot Gallery + Drag/Drop/Paste Uploader */}
                    <div className="xl:col-span-6 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                          Bukti Screenshot Asli ({displayShots.length} File)
                        </span>
                        {!isPeriodLockedForCurrentUser && (
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-zinc-400">
                              {isPasteTarget
                                ? '✓ Fokus Paste (Ctrl+V) aktif'
                                : 'Klik pos untuk Ctrl+V'}
                            </span>
                            <label
                              htmlFor={uploadInputId}
                              className={`cursor-pointer rounded-full bg-[#7A5675] hover:bg-[#664662] px-3 py-1 text-[10.5px] font-semibold text-white transition-colors ${isUploadingAny ? 'opacity-60 pointer-events-none' : ''}`}
                            >
                              {uploadingRowId === item.id
                                ? uploadStatusText || UPLOAD_STATUS_CONVERTING
                                : '+ Upload Bukti SS'}
                            </label>
                            <input
                              id={uploadInputId}
                              type="file"
                              accept="image/*"
                              multiple
                              disabled={isUploadingAny || uploadingRowId === item.id}
                              onChange={(e) => {
                                const files = Array.from(e.target.files ?? []);
                                e.target.value = '';
                                if (files.length > 0) {
                                  void uploadFilesToPos(item.id, files);
                                }
                              }}
                              className="hidden"
                            />
                          </div>
                        )}
                      </div>

                      {displayShots.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {displayShots.map((shot, sIdx) => {
                            const isOptimistic = Boolean(shot.isUploading);
                            const displayUrl = resolveShotDisplayUrl(shot);
                            const isAwaitingSignedUrl =
                              !isOptimistic && isStorageProofObjectPath(displayUrl);
                            const replaceInputId = `replace-ss-${item.id}-${sIdx}`;
                            return (
                              <div
                                key={`${item.id}-ss-${sIdx}-${shot.path ?? shot.url.slice(-16)}`}
                                className="rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] p-2 flex flex-col gap-1.5"
                              >
                                <button
                                  type="button"
                                  disabled={isOptimistic || isAwaitingSignedUrl}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setLightbox({
                                      title: `${item.institutionName} · ${formatIDR(item.amountIDR)}`,
                                      subtitle:
                                        shot.caption || `Screenshot #${sIdx + 1}`,
                                      url: displayUrl,
                                    });
                                  }}
                                  className="group/ss relative h-28 w-full rounded-lg border border-zinc-100 dark:border-white/5 bg-[#FCFBFE] dark:bg-zinc-900 overflow-hidden flex items-center justify-center"
                                >
                                  {isAwaitingSignedUrl ? (
                                    <span className="px-2 text-center text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                                      Memuat pratinjau...
                                    </span>
                                  ) : (
                                    <>
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={displayUrl}
                                        alt={shot.caption || item.institutionName}
                                        onError={() => handleImageLoadError(shot)}
                                        className={`h-full w-full object-contain ${isOptimistic ? 'opacity-70' : ''}`}
                                      />
                                    </>
                                  )}
                                  {isOptimistic ? (
                                    <span className="absolute inset-x-1.5 bottom-1.5 rounded-full bg-zinc-950/75 px-2 py-0.5 text-[9.5px] font-semibold text-white">
                                      Mengunggah...
                                    </span>
                                  ) : !isAwaitingSignedUrl ? (
                                    <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-[10px] font-semibold text-white opacity-0 group-hover/ss:opacity-100 transition-opacity">
                                      Perbesar
                                    </span>
                                  ) : null}
                                </button>

                                <input
                                  type="text"
                                  disabled={isPeriodLockedForCurrentUser || isOptimistic}
                                  value={shot.caption ?? ''}
                                  onChange={(e) =>
                                    handleUpdateShotCaption(
                                      item.id,
                                      sIdx,
                                      e.target.value
                                    )
                                  }
                                  onBlur={() => void flushPendingSupabaseSync()}
                                  placeholder={`Caption SS #${sIdx + 1} (cth: VGen / PayPal)`}
                                  className="w-full rounded-md border border-zinc-200/70 dark:border-white/10 bg-zinc-50 dark:bg-[#1C1920] px-2 py-0.5 text-[10.5px]"
                                />

                                {!isPeriodLockedForCurrentUser && !isOptimistic && (
                                  <div className="flex items-center justify-between text-[10.5px] pt-0.5">
                                    <label
                                      htmlFor={replaceInputId}
                                      className="cursor-pointer font-medium text-[#7A5675] dark:text-[#C8A2C0] hover:underline"
                                    >
                                      Ganti SS
                                    </label>
                                    <input
                                      id={replaceInputId}
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        e.target.value = '';
                                        if (f) {
                                          void uploadFilesToPos(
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
                                      className="text-rose-600 dark:text-rose-300 hover:underline"
                                    >
                                      Hapus
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-zinc-300 dark:border-white/15 bg-[#FCFBFE] dark:bg-white/[0.02] p-4 text-center">
                          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                            Belum ada screenshot asli diunggah pada pos{' '}
                            <strong>{item.institutionName}</strong>.
                          </p>
                          <p className="text-[11px] text-zinc-400 mt-0.5">
                            Tarik &amp; lepas gambar ke sini, klik <strong>+ Upload Bukti SS</strong> (bisa pilih banyak file sekaligus), atau tekan <strong>Ctrl+V</strong> dari Snipping Tool.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          <datalist id="equity-platform-presets">
            {quickPresets.map((p) => (
              <option key={p.label} value={p.label} />
            ))}
          </datalist>
        </section>

        {/* Consolidated Footer Summary */}
        <section
          className={`${GLASS_CARD} flex flex-wrap items-center justify-between gap-4`}
        >
          <div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Total Kas + Equity Valid ({studioId})
            </p>
            <p className="mt-1 font-sans tracking-tight text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {formatIDR(summary.verifiedNetIDR)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 font-sans tracking-tight text-xs">
            <div className="text-right">
              <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                Belum Terverifikasi
              </span>
              <span className="font-semibold tabular-nums text-[#967052] dark:text-[#D4B499]">
                {formatIDR(summary.unverifiedAmountIDR)} (
                {summary.unverifiedCount} pos)
              </span>
            </div>
            <div className="text-right">
              <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                USD Equivalent
              </span>
              <span className="font-semibold tabular-nums text-zinc-900 dark:text-white">
                {formatUSD(idrToUsd(summary.verifiedNetIDR, fxRate))}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Screenshot Lightbox Modal */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 dark:bg-black/75 backdrop-blur-md p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="sw-modal-surface w-full max-w-3xl overflow-hidden rounded-2xl border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  {lightbox.title}
                </h3>
                {lightbox.subtitle && (
                  <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {lightbox.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="glass-pill"
              >
                &times;
              </button>
            </div>
            <div className="p-5 bg-[#FCFBFE] dark:bg-zinc-950">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightbox.url}
                alt={lightbox.title}
                className="w-full max-h-[75vh] rounded-xl object-contain bg-white border border-zinc-200/70"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
