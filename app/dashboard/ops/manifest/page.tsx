'use client';

import { canFillStudioRenstraManifest } from '@/lib/monthly-gate';
import { formatPeriodKeyToIndonesianLabel } from '@/lib/period-utils';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getManifestSubmissionKey,
  isRenstraEarlyOnlyPeriod,
  STUDIO_ROSTERS,
  STUDIO_SLUG_TO_ID,
  useWorkspaceStore,
  type ManifestSubmissionRecord,
  type StudioId,
  type StudioSlug,
} from '@/lib/workspace-store';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { normalizeAppSettingsStudioId } from '@/lib/persistence-audit-utils';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';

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

function isValidManifestRecord(
  sub: ManifestSubmissionRecord | null | undefined
): sub is ManifestSubmissionRecord {
  return Boolean(
    sub && typeof sub.content === 'string' && sub.content.trim().length > 0
  );
}

function buildWhatsAppManifestText(
  periodKey: string,
  entries: ManifestSubmissionRecord[]
): string {
  const header = `*MANIFESTASI SANTHER — ${periodKey.toUpperCase()}*`;
  if (entries.length === 0) {
    return `${header}\n\n(Belum ada manifestasi yang disubmit untuk periode ini.)`;
  }
  const body = entries
    .map((entry) => `*${entry.studioId.toUpperCase()}*\n${entry.content.trim()}`)
    .join('\n\n');
  return `${header}\n\n${body}\n`;
}

export default function ManifestPage() {
  const {
    store,
    hydrated,
    viewerTier,
    isTier1Super,
    isTier4Admin,
    allowedStudioIds,
    activePeriodKey,
    isPeriodLockedForCurrentUser,
    monthlyPeriods,
    renstraEarlyOpenPeriodKey,
    switchActivePeriod,
    setActiveStudio,
    submitStudioManifest,
    revokeStudioManifest,
    setSimulateDate1ManifestLock,
  } = useWorkspaceStore();

  const isTier2Kru = viewerTier === 2;
  const canViewMultiStudio = isTier1Super || isTier2Kru;
  // Next month's Manifestasi can be filled early (same window as early Renstra, from day 23).
  const isViewingEarlyManifestPeriod = isRenstraEarlyOnlyPeriod(
    activePeriodKey,
    monthlyPeriods,
    renstraEarlyOpenPeriodKey
  );
  const canEditManifest =
    !isTier4Admin && (!isPeriodLockedForCurrentUser || isViewingEarlyManifestPeriod);

  // Enforce strict studio scope: Tier 1 & Tier 2 see ONLY active (non-archived) allowed studios; Tier 3 & 4 see ONLY active studio
  const scopedStudios: readonly StudioId[] = useMemo(() => {
    if (isTier1Super || isTier2Kru) return allowedStudioIds;
    return [store.activeStudio];
  }, [isTier1Super, isTier2Kru, allowedStudioIds, store.activeStudio]);

  const studioId: StudioId = scopedStudios.includes(store.activeStudio)
    ? store.activeStudio
    : (scopedStudios[0] ?? store.activeStudio);
  // Graviora: only Fendi Ardha / Bahar Sukoco (or Tier 1) may fill the Manifestasi.
  const canFillThisStudio = canFillStudioRenstraManifest(
    { full_name: store.currentViewer.name, tier: viewerTier },
    studioId
  );
  const activeMonth = store.activeMonth;

  // Server-hydrated manifests map keyed by getManifestSubmissionKey(studioId, activeMonth)
  const [remoteSubmissions, setRemoteSubmissions] = useState<
    Record<string, ManifestSubmissionRecord>
  >({});
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const saveSeqRef = useRef<number>(0);
  const { isBusy: isMutatingManifest, runLocked: runManifestMutationLocked } =
    useSubmitLock();
  const pendingActionRef = useRef<
    | { kind: 'put'; targetStudio: StudioId; content: string }
    | { kind: 'delete'; targetStudio: StudioId }
    | null
  >(null);

  // Hydrate persisted manifests from /api/ops/manifest on mount and period change
  useEffect(() => {
    if (!hydrated || !activePeriodKey) return;
    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    setSaveStatus('loading');
    setSaveError(null);

    void fetch(
      `/api/ops/manifest?periodKey=${encodeURIComponent(activePeriodKey)}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          entries?: Array<{
            id: string;
            periodKey: string;
            studioSlug: string;
            content: string;
            submittedBy: string;
            submittedAt: string;
          }>;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal memuat data Manifest (HTTP ${res.status}).`
          );
        }

        const nextMap: Record<string, ManifestSubmissionRecord> = {};
        let latestIso: string | null = null;
        for (const row of json.entries ?? []) {
          const mappedStudio = STUDIO_SLUG_TO_ID[row.studioSlug as StudioSlug];
          if (!mappedStudio || !row.content?.trim()) continue;
          const key = getManifestSubmissionKey(mappedStudio, activeMonth);
          nextMap[key] = {
            studioId: mappedStudio,
            periodKey: activeMonth,
            submittedAt: row.submittedAt,
            submittedBy: row.submittedBy || 'Koordinator',
            content: row.content.trim(),
          };
          if (!latestIso || row.submittedAt > latestIso) {
            latestIso = row.submittedAt;
          }
        }
        setRemoteSubmissions(nextMap);
        if (latestIso) {
          setLastSavedWib(formatWibHHmm(latestIso));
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
            : 'Gagal memuat data Manifest dari server.'
        );
      });

    return () => {
      controller.abort();
    };
  }, [hydrated, activePeriodKey, activeMonth, reloadNonce]);

  const effectiveSubmissions = useMemo(
    () => ({
      ...store.manifestSubmissions,
      ...remoteSubmissions,
    }),
    [store.manifestSubmissions, remoteSubmissions]
  );

  const submissionKey = getManifestSubmissionKey(studioId, activeMonth);
  const rawExisting = effectiveSubmissions[submissionKey] ?? null;
  const existingSubmission = isValidManifestRecord(rawExisting)
    ? rawExisting
    : null;

  const [manifestText, setManifestText] = useState<string>('');
  const [isEditingSubmitted, setIsEditingSubmitted] = useState<boolean>(false);
  const [justSubmitted, setJustSubmitted] = useState<boolean>(false);
  const [copiedWa, setCopiedWa] = useState<boolean>(false);

  // Sync textarea when switching studio or month
  useEffect(() => {
    if (existingSubmission) {
      setManifestText(existingSubmission.content);
      setIsEditingSubmitted(false);
    } else {
      setManifestText('');
      setIsEditingSubmitted(true);
    }
    setJustSubmitted(false);
  }, [studioId, activeMonth, existingSubmission]);

  // Compliance status list strictly scoped to allowed studios (Tier 1: all 12, Tier 2: overseen studios only)
  const complianceList = useMemo(() => {
    if (!canViewMultiStudio) return [];
    return scopedStudios.map((st) => {
      const key = getManifestSubmissionKey(st, activeMonth);
      const sub = effectiveSubmissions[key] ?? null;
      return {
        studioId: st,
        coordinator: STUDIO_ROSTERS[st]?.koordinator[0] ?? 'Koordinator',
        submission: isValidManifestRecord(sub) ? sub : null,
      };
    });
  }, [canViewMultiStudio, scopedStudios, effectiveSubmissions, activeMonth]);

  const compiledSubmissions = useMemo(() => {
    if (!canViewMultiStudio) return [];
    const list: ManifestSubmissionRecord[] = [];
    for (const item of complianceList) {
      if (item.submission) {
        list.push(item.submission);
      }
    }
    return list;
  }, [canViewMultiStudio, complianceList]);

  const submittedCount = compiledSubmissions.length;
  const totalScopedCount = complianceList.length;

  const canSubmit =
    canEditManifest && canFillThisStudio && manifestText.trim().length > 0;

  const persistManifestPut = useCallback(
    async (targetStudio: StudioId, content: string) => {
      const seq = ++saveSeqRef.current;
      pendingActionRef.current = { kind: 'put', targetStudio, content };
      setSaveStatus('saving');
      setSaveError(null);

      try {
        const res = await fetch('/api/ops/manifest', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({
            periodKey: activePeriodKey,
            studioId: normalizeAppSettingsStudioId(targetStudio),
            content,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          entry?: {
            content: string;
            submittedBy: string;
            submittedAt: string;
          };
        };
        if (!res.ok || !json.ok || !json.entry) {
          throw new Error(
            json.error || `Gagal menyimpan Manifest (HTTP ${res.status}).`
          );
        }

        if (saveSeqRef.current === seq) {
          invalidateClientFetchCache('/api/ops/manifest');
          pendingActionRef.current = null;
          const record: ManifestSubmissionRecord = {
            studioId: targetStudio,
            periodKey: activeMonth,
            submittedAt: json.entry.submittedAt,
            submittedBy:
              json.entry.submittedBy || store.currentViewer.name || 'Koordinator',
            content: json.entry.content,
          };
          const key = getManifestSubmissionKey(targetStudio, activeMonth);
          setRemoteSubmissions((prev) => ({ ...prev, [key]: record }));
          submitStudioManifest({
            studioId: targetStudio,
            periodKey: activeMonth,
            submittedBy: record.submittedBy,
            content: record.content,
          });
          setLastSavedWib(formatWibHHmm(json.entry.submittedAt));
          setSaveStatus('saved');
          setSaveError(null);
          setIsEditingSubmitted(false);
          setJustSubmitted(true);
        }
      } catch (err: unknown) {
        if (saveSeqRef.current === seq) {
          setSaveStatus('error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Gagal menyimpan Manifest ke database.'
          );
        }
      }
    },
    [activePeriodKey, activeMonth, store.currentViewer.name, submitStudioManifest]
  );

  const persistManifestDelete = useCallback(
    async (targetStudio: StudioId) => {
      const seq = ++saveSeqRef.current;
      pendingActionRef.current = { kind: 'delete', targetStudio };
      setSaveStatus('saving');
      setSaveError(null);

      try {
        const canonicalSlug = normalizeAppSettingsStudioId(targetStudio);
        const res = await fetch(
          `/api/ops/manifest?periodKey=${encodeURIComponent(activePeriodKey)}&studioId=${encodeURIComponent(canonicalSlug)}`,
          { method: 'DELETE', cache: 'no-store' }
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal mereset Manifest (HTTP ${res.status}).`
          );
        }

        if (saveSeqRef.current === seq) {
          invalidateClientFetchCache('/api/ops/manifest');
          pendingActionRef.current = null;
          const key = getManifestSubmissionKey(targetStudio, activeMonth);
          setRemoteSubmissions((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          revokeStudioManifest(targetStudio, activeMonth);
          setLastSavedWib(formatWibHHmm());
          setSaveStatus('saved');
          setSaveError(null);
        }
      } catch (err: unknown) {
        if (saveSeqRef.current === seq) {
          setSaveStatus('error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Gagal mereset status Manifest di database.'
          );
        }
      }
    },
    [activePeriodKey, activeMonth, revokeStudioManifest]
  );

  const handleRetryManifest = useCallback(() => {
    void runManifestMutationLocked(async () => {
      const action = pendingActionRef.current;
      if (action?.kind === 'put') {
        await persistManifestPut(action.targetStudio, action.content);
        return;
      }
      if (action?.kind === 'delete') {
        await persistManifestDelete(action.targetStudio);
        return;
      }
      setReloadNonce((n) => n + 1);
    });
  }, [persistManifestPut, persistManifestDelete, runManifestMutationLocked]);

  const handleSubmitManifest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const cleanContent = manifestText.trim();
    void runManifestMutationLocked(() =>
      persistManifestPut(studioId, cleanContent)
    );
  };

  const handleCopyWhatsApp = async () => {
    if (!canViewMultiStudio || compiledSubmissions.length === 0) return;
    const text = buildWhatsAppManifestText(activeMonth, compiledSubmissions);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2500);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDownloadTxt = () => {
    if (!canViewMultiStudio || compiledSubmissions.length === 0) return;
    const text = buildWhatsAppManifestText(activeMonth, compiledSubmissions);
    const slugPeriod = activeMonth
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const filePrefix = isTier1Super
      ? 'Manifestasi-Santher'
      : `Manifestasi-Unit`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filePrefix}-${slugPeriod}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-8">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          Memuat Manifest...
        </span>
      </div>
    );
  }

  const showForm = canEditManifest && (!existingSubmission || isEditingSubmitted);

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div
        className={`mx-auto px-0 py-4 md:px-6 md:py-6 space-y-6 ${
          canViewMultiStudio ? 'max-w-[1440px]' : 'max-w-3xl'
        }`}
      >
        {/* Clean Header */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
                Manifest
              </h1>
              <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {studioId} · {activeMonth}
              </span>
              {renstraEarlyOpenPeriodKey && (
                <button
                  type="button"
                  onClick={() => void switchActivePeriod(renstraEarlyOpenPeriodKey)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isViewingEarlyManifestPeriod
                      ? 'border-transparent bg-[#7E5A79] text-white shadow-sm dark:bg-[#8E6889]'
                      : 'border-[#845E7D]/35 bg-[#845E7D]/12 text-[#7E5A79] hover:bg-[#845E7D] hover:text-white dark:bg-[#8E6889]/20 dark:text-[#DFC5DA] dark:hover:bg-[#8E6889] dark:hover:text-white'
                  }`}
                >
                  Manifestasi {formatPeriodKeyToIndonesianLabel(renstraEarlyOpenPeriodKey)} (Dibuka Lebih Awal)
                </button>
              )}
              {existingSubmission ? (
                <span className="rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/35 px-3 py-1 text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                  Terkirim ✓
                </span>
              ) : (
                <span className="rounded-full bg-[#D4B499]/20 border border-[#D4B499]/40 px-3 py-1 text-[11px] font-semibold text-[#8A6544] dark:text-[#D4B499]">
                  Wajib Tanggal 1 · Belum Submit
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
              {saveStatus === 'saved' && lastSavedWib && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                  Tersimpan ✓ {lastSavedWib} WIB
                </span>
              )}
              {saveStatus === 'error' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                  Gagal Sinkronisasi
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Tuliskan doa baik, rasa syukur, dan manifestasi bulanan untuk{' '}
              <span className="font-medium text-zinc-700 dark:text-zinc-200">
                {studioId}
              </span>
              .
            </p>
          </div>

          <GlobalCommandSearchTrigger
            activeStudioId={studioId}
            allowStudioSwitch={canViewMultiStudio}
            onSelectStudio={(s) => setActiveStudio(s as StudioId)}
            showMonthSelector
            periodLabel={`${activeMonth} · Manifest`}
          />
        </header>

        {saveError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-rose-700 dark:text-rose-200">
              <strong className="font-semibold">
                Sinkronisasi Manifest Gagal:
              </strong>{' '}
              {saveError}
            </div>
            <button
              type="button"
              disabled={isMutatingManifest}
              onClick={handleRetryManifest}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0 disabled:opacity-50"
            >
              Coba Simpan Ulang
            </button>
          </div>
        )}

        {/* Tier 1 (All 12) & Tier 2 (Own Scope Only): Submission Status Checklist + WA Export */}
        {canViewMultiStudio && (
          <section className="glass-card p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {isTier1Super
                      ? `Status Manifestasi Santher (${activeMonth})`
                      : `Status Manifestasi Naungan (${activeMonth})`}
                  </h2>
                  <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                    {submittedCount}/{totalScopedCount} Submitted
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {isTier1Super
                    ? 'Pantau kelengkapan manifestasi bulanan seluruh unit & ekspor langsung ke grup WA kantor.'
                    : `Menampilkan studio dalam lingkup Anda (${scopedStudios.join(', ')}).`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyWhatsApp()}
                  disabled={compiledSubmissions.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#4E7A56] hover:bg-[#3F6646] text-white px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {copiedWa ? '✓ Tersalin ke Clipboard' : 'Copy Format WA'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTxt}
                  disabled={compiledSubmissions.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Download Full Manifestasi (.txt)
                </button>
                {isTier1Super && (
                  <button
                    type="button"
                    onClick={() =>
                      setSimulateDate1ManifestLock(
                        !store.simulateDate1ManifestLock
                      )
                    }
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-all ${
                      store.simulateDate1ManifestLock
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-transparent'
                        : 'bg-white/80 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-200 border-zinc-200/80 dark:border-white/10 hover:border-[#845E7D]/50'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        store.simulateDate1ManifestLock
                          ? 'bg-emerald-400'
                          : 'bg-zinc-400'
                      }`}
                    />
                    Simulasi Lock Tgl 1:{' '}
                    {store.simulateDate1ManifestLock ? 'ON' : 'OFF'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {complianceList.map((item) => {
                const isSelected = item.studioId === studioId;
                const isDone = Boolean(item.submission);
                return (
                  <div
                    key={item.studioId}
                    onClick={() => setActiveStudio(item.studioId)}
                    className={`cursor-pointer rounded-xl border p-3 transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'border-[#845E7D] bg-[#845E7D]/[0.08] dark:bg-[#845E7D]/[0.15]'
                        : 'border-zinc-200/75 dark:border-white/[0.07] bg-white/60 dark:bg-white/[0.025] hover:border-[#845E7D]/40'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <StudioAvatar
                        studioId={item.studioId}
                        sizeClass="w-8 h-8"
                        roundedClass="rounded-lg"
                        textClass="text-[10px] font-bold"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                          {item.studioId}
                        </p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                          {item.coordinator}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isDone
                            ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                            : 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499]'
                        }`}
                      >
                        {isDone ? '✓ Done' : 'Pending'}
                      </span>
                      {isTier1Super && isDone && (
                        <button
                          type="button"
                          disabled={isMutatingManifest}
                          title="Reset status submit"
                          onClick={(e) => {
                            e.stopPropagation();
                            void runManifestMutationLocked(() =>
                              persistManifestDelete(item.studioId)
                            );
                          }}
                          className="rounded-full px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-45"
                        >
                          ↺
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Warm Just-Submitted Banner */}
        {justSubmitted && (
          <div className="rounded-2xl border border-[#7CA982]/40 bg-[#5E9E7E]/15 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#3C6643] dark:text-[#8CC295]">
                Aamiin! Manifestasi {studioId} ({activeMonth}) berhasil disimpan.
              </p>
              <p className="text-xs text-[#4E7A56] dark:text-[#A9D1B0]">
                Seluruh akses dashboard terbuka penuh untuk periode ini.
              </p>
            </div>
            <Link
              href="/dashboard/ops/daily"
              className="rounded-full bg-[#4E7A56] hover:bg-[#3F6646] text-white px-4 py-1.5 text-xs font-semibold transition-colors"
            >
              Lanjut ke Daily Sheet &rarr;
            </Link>
          </div>
        )}

        {/* ================= SINGLE CLEAN STUDIO MANIFESTATION BOX ================= */}
        <section className="glass-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3.5">
            <div className="flex items-center gap-3">
              <StudioAvatar
                studioId={studioId}
                sizeClass="w-10 h-10"
                roundedClass="rounded-xl"
                textClass="text-xs font-bold"
              />
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
                  Manifestasi {studioId}
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Periode {activeMonth}
                  {isTier4Admin ? ' · Mode Baca (Read-Only)' : ''}
                </p>
              </div>
            </div>

            {existingSubmission && canEditManifest && !isEditingSubmitted && (
              <button
                type="button"
                onClick={() => setIsEditingSubmitted(true)}
                className="glass-pill text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:border-[#845E7D]/50 transition-colors"
              >
                Ubah
              </button>
            )}
          </div>

          {showForm ? (
            <form onSubmit={handleSubmitManifest} className="space-y-4">
              <textarea
                rows={10}
                required
                value={manifestText}
                onChange={(e) => setManifestText(e.target.value)}
                placeholder="Alhamdulillah terimakasih Ya Allah atas segala kelancaran, kesehatan, dan rezeki yang telah Engkau berikan untuk tim kami di bulan kemarin.&#10;&#10;Di bulan ini semoga seluruh proyek berjalan lancar, dipertemukan dengan klien-klien baik, tim selalu kompak, sehat, dan dilimpahkan rezeki yang berkah bagi studio serta keluarga besar Santher. Aamiin..."
                className="w-full min-h-[230px] rounded-2xl border border-zinc-200/85 dark:border-white/10 bg-white dark:bg-[#161419] p-4 text-sm leading-relaxed text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400/90 focus:outline-none focus:ring-2 focus:ring-[#845E7D]/30 focus:border-[#845E7D] resize-y"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Tulis dengan bebas dan natural sesuai doa &amp; harapan studio
                  bulan ini.
                </span>
                <div className="flex items-center gap-2">
                  {existingSubmission && (
                    <button
                      type="button"
                      onClick={() => {
                        setManifestText(existingSubmission.content);
                        setIsEditingSubmitted(false);
                      }}
                      className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={!canSubmit || isMutatingManifest}
                    className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-5 py-2 text-xs font-semibold shadow-sm transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {isMutatingManifest
                      ? 'Menyimpan...'
                      : 'Simpan & Submit Manifest'}
                  </button>
                </div>
              </div>
            </form>
          ) : existingSubmission ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#845E7D]/20 bg-white/75 dark:bg-[#161419]/80 p-5">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-800 dark:text-zinc-100">
                  {existingSubmission.content}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar
                    name={existingSubmission.submittedBy}
                    size="sm"
                  />
                  <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                    {existingSubmission.submittedBy}
                  </span>
                </div>
                <span className="tabular-nums shrink-0">
                  {new Date(existingSubmission.submittedAt).toLocaleDateString(
                    'id-ID',
                    { day: '2-digit', month: 'long', year: 'numeric' }
                  )}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/15 py-10 px-6 text-center space-y-1.5">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                Manifestasi {studioId} ({activeMonth}) Belum Dituliskan
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                Koordinator atau Secondline {studioId} belum mengirimkan
                manifestasi untuk periode ini.
              </p>
            </div>
          )}
        </section>

        {/* ================= COMPILED MANIFESTASI (STRICTLY TIER 1 & TIER 2 ONLY) ================= */}
        {canViewMultiStudio && (
          <section className="space-y-4 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
                  {isTier1Super
                    ? `Rekap Manifestasi Terkumpul · ${activeMonth}`
                    : `Rekap Manifestasi Studio Naungan · ${activeMonth}`}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {submittedCount} dari {totalScopedCount} studio telah
                  mengirimkan manifestasi.
                </p>
              </div>
              <span className="glass-pill text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                {submittedCount} Terkumpul
              </span>
            </div>

            {compiledSubmissions.length === 0 ? (
              <div className="glass-card p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                  Belum ada manifestasi yang disubmit untuk {activeMonth}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Manifestasi dari studio yang sudah submit akan otomatis
                  terkumpul di sini dan siap disalin ke WA kantor.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
                {compiledSubmissions.map((entry) => (
                  <article
                    key={`${entry.studioId}-${entry.periodKey}`}
                    className="glass-card p-5 flex flex-col justify-between gap-4 border border-zinc-200/80 dark:border-white/[0.08]"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <StudioAvatar
                            studioId={entry.studioId}
                            sizeClass="w-8 h-8"
                            roundedClass="rounded-lg"
                            textClass="text-[10px] font-bold"
                          />
                          <h3 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                            {entry.studioId}
                          </h3>
                        </div>
                        <span className="text-[10.5px] tabular-nums text-zinc-400 shrink-0">
                          {new Date(entry.submittedAt).toLocaleDateString(
                            'id-ID',
                            { day: '2-digit', month: 'short', year: 'numeric' }
                          )}
                        </span>
                      </div>

                      <p className="whitespace-pre-wrap text-xs sm:text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-200">
                        {entry.content}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 pt-3 border-t border-zinc-200/60 dark:border-white/[0.06]">
                      <UserAvatar name={entry.submittedBy} size="sm" />
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 truncate">
                        {entry.submittedBy}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
