'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  useWorkspaceStore,
  DEFAULT_MARKET_PLATFORMS,
  STUDIO_ID_TO_SLUG,
  STUDIO_ROSTERS,
  WEEK_LIST,
  MonthKey,
  KpiCategory,
  MarketPlatform,
  StudioAccount,
  computeOutsourceBudgetMetrics,
  computeOutsourceSummary,
  fetchStudioExtrasFromServer,
  flushPendingSupabaseSync,
  getAccountMonthlyIdr,
  getAccountMonthlyUsd,
  getSafeStudioMonthlyRecord,
  getStudioLogoUrl,
  getStudioMonthlyIdr,
  getStudioWeeklyUsd,
  getStudioMonthlyUsd,
  getStudioTotalEquityIdr,
  getStudioVerifiedEquity,
  applyMonthlyOverrideToWeeks,
  isResetToBaselineAllowed,
  sanitizeCustomPlatformsList,
  saveStudioExtrasToServer,
  formatIDR,
  formatUSD,
  safeNonNegNum,
  type StudioExtrasPayload,
} from '@/lib/workspace-store';
import {
  ReportExportBar,
  type DocSectionSpec,
} from '@/components/report-export-bar';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import { createClient } from '@/lib/supabase/client';
import {
  isSupabaseConfigured,
  monthLabelToPeriodKey,
} from '@/lib/supabase/live-sync';
import {
  aggregateRollingRevenueFromSupabaseRows,
  buildStudioRollingMrgSeries,
  getRollingFiveMonthKeys,
  monthLabelToRollingPeriodKey,
  normalizeMrgStudioSlug,
  periodKeyToFullLabel,
  periodKeyToShortLabel,
  REPORT_DECK_FONT_STORAGE_KEY,
  REPORT_DECK_TEMPLATE_STORAGE_KEY,
  type LiveRevenueByPeriodAndStudio,
  type SupabaseRollingSnapshotRow,
  type SupabaseRollingWeeklyRow,
} from '@/lib/monthly-deck-templates';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import type {
  StudioDeckHrMemberInput,
  StudioDeckHrTalentInput,
} from '@/lib/studio-report-deck-data';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { buildMonthlyExportSlides } from '@/lib/executive-report-engine';
import { sanitizeExportFileSegment } from '@/lib/visual-export-data';
import { downloadExportBlob } from '@/lib/visual-export-runner';
import {
  calculateStudioFFSummary,
  calculateTargetProgressPct,
  getPlatformFeeSpec,
  normalizePlatformDisplay,
  resolveFxRate,
  roundUsd,
  usdToIdr,
  isGravioraLtkEarningScope,
} from '@/lib/finance-engine';
import {
  groupAdminTargetsByPerson,
  resolveTargetForAccountView,
} from '@/lib/admin-target-sync';
import {
  computeMonthlyAccountActivityFromDaily,
  type MonthlyAccountActivityResult,
} from '@/lib/weekly-daily-sync';

const PILLARS: KpiCategory[] = ['Produksi', 'Marketing', 'Finance', 'SDM'];

const HELIOS_CARD =
  'sw-card p-3.5 sm:p-4 2xl:p-5 flex flex-col justify-between min-h-[224px] xl:min-h-[248px] 2xl:min-h-[268px]';

function getPlatformMonogram(platform: string): string {
  const norm = normalizePlatformDisplay(platform).toUpperCase();
  if (norm.startsWith('VG')) return 'VG';
  if (norm.startsWith('WE')) return 'WB';
  if (norm.startsWith('FI')) return 'FV';
  if (norm.startsWith('ET')) return 'ET';
  if (norm.startsWith('KO')) return 'KF';
  if (norm.startsWith('LT')) return 'LT';
  if (norm.startsWith('LA')) return 'LL';
  return norm.slice(0, 2) || 'MK';
}

export default function MonthlyReportPage() {
  const {
    store,
    hydrated,
    isAuthHydrated,
    liveHydrated,
    activePeriodKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    viewerTier,
    viewerProfiles,
    switchActivePeriod,
    setActiveStudio,
    ensureModuleLoaded,
    updateStudioRecord,
    updateStudioAccountMeta,
    addCustomMarketPlatform,
    createStudioAccountLive,
    updateStudioAccountLive,
    deleteStudioAccountLive,
    applyStudioExtrasToStore,
    resetToBaseline,
  } = useWorkspaceStore();

  const reportContainerRef = useRef<HTMLDivElement>(null);

  const [currency, setCurrency] = useState<'USD' | 'IDR'>('USD');
  const [centerTab, setCenterTab] = useState<
    'all-accounts' | 'weekly-matrix' | 'cpm-structure'
  >('all-accounts');
  const [focusedAccountId, setFocusedAccountId] = useState<string>('');
  const [selectedAccountIdForKpi, setSelectedAccountIdForKpi] =
    useState<string>('ALL');
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAccPlatform, setNewAccPlatform] = useState<MarketPlatform>('VGen');
  const [customMarketInput, setCustomMarketInput] = useState('');
  const [isCustomMarketMode, setIsCustomMarketMode] = useState(false);
  const [customEditAccId, setCustomEditAccId] = useState<string | null>(null);
  const [accountActionBusy, setAccountActionBusy] = useState(false);
  const [accountActionError, setAccountActionError] = useState<string | null>(
    null
  );
  const [extrasSaveState, setExtrasSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [extrasError, setExtrasError] = useState<string | null>(null);
  const historicalOverridesRef = useRef<Record<string, Record<string, number>>>(
    {}
  );
  const pendingExtrasRetryRef = useRef<{
    patch?: StudioExtrasPayload;
    customPlatforms?: string[];
  } | null>(null);
  const extrasDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [newKpiText, setNewKpiText] = useState<Record<KpiCategory, string>>({
    Produksi: '',
    Marketing: '',
    Finance: '',
    SDM: '',
  });

  const studioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  // Graviora (>= 2026-12): LTK reported as Earning (all LTK orders).
  const ltkAsEarning = isGravioraLtkEarningScope(studioId, activeMonth);
  const fxRate = resolveFxRate(store.fxRate);
  const record = getSafeStudioMonthlyRecord(store, activeMonth, studioId);

  // FIX 2: Live sync PIC Admin names & account metadata directly from public.users + public.accounts
  const [liveStudioUsers, setLiveStudioUsers] = useState<
    Array<{
      id: string;
      full_name: string;
      assigned_account_ids?: string[] | null;
      is_active?: boolean;
    }>
  >([]);
  const [liveStudioAccountsMeta, setLiveStudioAccountsMeta] = useState<
    Array<{ id: string; name: string; platform: string }>
  >([]);
  const [liveHrMembers, setLiveHrMembers] = useState<StudioDeckHrMemberInput[]>(
    () =>
      getCachedJson<{
        ok?: boolean;
        members?: StudioDeckHrMemberInput[];
      }>('/api/hr/members')?.members ?? []
  );
  const [liveHrTalents, setLiveHrTalents] = useState<StudioDeckHrTalentInput[]>(
    []
  );

  useEffect(() => {
    let cancelled = false;
    const slug = STUDIO_ID_TO_SLUG[studioId];
    if (!slug) return;
    const url = `/api/accounts?studioId=${encodeURIComponent(slug)}`;
    type MonthlyAccResponse = {
      ok?: boolean;
      accounts?: Array<{ id: string; name: string; platform: string }>;
      studioUsers?: Array<{
        id: string;
        full_name: string;
        assigned_account_ids?: string[] | null;
        is_active?: boolean;
      }>;
    };

    const applyJson = (json: MonthlyAccResponse | null) => {
      if (cancelled || !json?.ok) return;
      if (Array.isArray(json.studioUsers)) {
        setLiveStudioUsers(json.studioUsers);
      }
      if (Array.isArray(json.accounts)) {
        setLiveStudioAccountsMeta(json.accounts);
      }
    };

    const cached = getCachedJson<MonthlyAccResponse>(url);
    if (cached) {
      applyJson(cached);
    } else {
      void fetchJsonCached<MonthlyAccResponse>(url).then(applyJson);
    }

    // Non-blocking live HR members & studio talents fetch for Studio Monthly Vector PDF
    void fetchJsonCached<{
      ok?: boolean;
      members?: StudioDeckHrMemberInput[];
    }>('/api/hr/members', { ttlMs: 60_000 })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.members)) {
          setLiveHrMembers(res.members);
        }
      })
      .catch(() => {
        // Non-fatal fallback
      });

    void fetchJsonCached<{
      ok?: boolean;
      talents?: StudioDeckHrTalentInput[];
    }>(`/api/hr/talents?studioId=${encodeURIComponent(slug)}&activeOnly=1`, {
      ttlMs: 60_000,
    })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.talents)) {
          setLiveHrTalents(res.talents);
        }
      })
      .catch(() => {
        // Non-fatal fallback
      });

    return () => {
      cancelled = true;
    };
  }, [studioId]);

  const livePicLookup = useMemo(() => {
    const byKey = new Map<string, string>();
    // 1. Live /api/accounts studioUsers (highest priority, bypasses client RLS)
    for (const u of liveStudioUsers) {
      if (u.is_active === false || !u.full_name?.trim()) continue;
      for (const accRef of u.assigned_account_ids ?? []) {
        const clean = accRef.trim().toLowerCase();
        if (clean && !byKey.has(clean)) {
          byKey.set(clean, u.full_name.trim());
        }
      }
    }
    // 2. Live hydrated store viewerProfiles fallback
    for (const vp of viewerProfiles) {
      if (vp.status === 'Inactive' || !vp.name?.trim()) continue;
      for (const accRef of vp.assignedAccounts ?? []) {
        const clean = accRef.trim().toLowerCase();
        if (clean && !byKey.has(clean)) {
          byKey.set(clean, vp.name.trim());
        }
      }
    }
    return byKey;
  }, [liveStudioUsers, viewerProfiles]);

  const liveAccountMetaById = useMemo(() => {
    const map = new Map<string, { name: string; platform: string }>();
    for (const a of liveStudioAccountsMeta) {
      if (a.id) map.set(a.id, { name: a.name, platform: a.platform });
    }
    return map;
  }, [liveStudioAccountsMeta]);

  const studioInboxEntries = useMemo(
    () => store.inboxEntries?.[studioId] ?? [],
    [store.inboxEntries, studioId]
  );
  const studioOrderEntries = useMemo(
    () => store.orderEntries?.[studioId] ?? [],
    [store.orderEntries, studioId]
  );

  // Deduplicated accounts with live-resolved PIC Admin name & live account name/platform
  const baseResolvedAccounts = useMemo(() => {
    const seen = new Set<string>();
    const out: StudioAccount[] = [];
    for (const acc of record.accounts) {
      if (seen.has(acc.id)) continue;
      seen.add(acc.id);
      const dbMeta = liveAccountMetaById.get(acc.id);
      const liveName = dbMeta?.name || acc.name;
      const livePlatform = normalizePlatformDisplay(
        dbMeta?.platform || acc.platform
      );
      const resolvedPic =
        livePicLookup.get(acc.id.trim().toLowerCase()) ??
        livePicLookup.get(liveName.trim().toLowerCase()) ??
        livePicLookup.get(acc.name.trim().toLowerCase()) ??
        (liveStudioUsers.length > 0 ? 'Belum di-assign' : acc.adminName || 'Belum di-assign');
      out.push({
        ...acc,
        name: liveName,
        platform: livePlatform,
        adminName: resolvedPic,
      });
    }
    return out;
  }, [record.accounts, liveAccountMetaById, livePicLookup, liveStudioUsers.length]);

  const monthlyActivityByAccountId = useMemo(() => {
    const map = new Map<string, MonthlyAccountActivityResult>();
    for (const acc of baseResolvedAccounts) {
      map.set(
        acc.id,
        computeMonthlyAccountActivityFromDaily(
          { id: acc.id, name: acc.name, platform: acc.platform },
          studioInboxEntries,
          studioOrderEntries,
          fxRate,
          { ltkAsEarning }
        )
      );
    }
    return map;
  }, [baseResolvedAccounts, studioInboxEntries, studioOrderEntries, fxRate, ltkAsEarning]);

  const useLiveSyncedWeeks =
    activePeriodStatus !== 'LOCKED' ||
    studioInboxEntries.length > 0 ||
    studioOrderEntries.length > 0;

  const resolvedAccounts = useMemo(() => {
    if (!useLiveSyncedWeeks) return baseResolvedAccounts;
    return baseResolvedAccounts.map((acc) => {
      const mAct = monthlyActivityByAccountId.get(acc.id);
      if (!mAct) return acc;
      return {
        ...acc,
        w1: mAct.byWeek.W1.realEarnUsd,
        w2: mAct.byWeek.W2.realEarnUsd,
        w3: mAct.byWeek.W3.realEarnUsd,
        w4: mAct.byWeek.W4.realEarnUsd,
      };
    });
  }, [baseResolvedAccounts, useLiveSyncedWeeks, monthlyActivityByAccountId]);

  const syncedRecord = useMemo(
    () => ({ ...record, accounts: resolvedAccounts }),
    [record, resolvedAccounts]
  );

  useEffect(() => {
    void ensureModuleLoaded('daily');
  }, [activePeriodKey, isAuthHydrated, liveHydrated, ensureModuleLoaded]);

  useEffect(() => {
    setShowAddAccount(false);
    setCustomEditAccId(null);
    setAccountActionError(null);
    setExtrasError(null);
    setExtrasSaveState('idle');
    historicalOverridesRef.current = {};
    pendingExtrasRetryRef.current = null;
    if (extrasDebounceRef.current) {
      clearTimeout(extrasDebounceRef.current);
      extrasDebounceRef.current = null;
    }
  }, [studioId, activeMonth, activePeriodKey]);

  useEffect(() => {
    let cancelled = false;
    void fetchStudioExtrasFromServer(activePeriodKey, studioId).then((res) => {
      if (cancelled || res.stale) return;
      if (!res.ok) {
        setExtrasError(
          res.error || 'Gagal memuat override historis / platform custom.'
        );
        setExtrasSaveState('error');
        return;
      }
      if (res.persisted) {
        historicalOverridesRef.current =
          res.extras?.monthlyHistoricalOverrides ?? {};
        applyStudioExtrasToStore(
          studioId,
          activePeriodKey,
          res.extras,
          res.customPlatforms
        );
      } else {
        applyStudioExtrasToStore(studioId, activePeriodKey, {
          dailyParams: { studioTargetUsd: 0 },
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studioId, activePeriodKey, applyStudioExtrasToStore]);

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  // Auto-focus top earning account whenever studio or month changes
  useEffect(() => {
    const accounts = record.accounts;
    if (accounts.length === 0) return;
    const stillExists = accounts.some((a) => a.id === focusedAccountId);
    if (!stillExists) {
      const top = [...accounts].sort(
        (a, b) => getAccountMonthlyUsd(b) - getAccountMonthlyUsd(a)
      )[0];
      if (top) setFocusedAccountId(top.id);
    }
  }, [studioId, activeMonth, record.accounts, focusedAccountId]);

  const availableMarkets = useMemo(() => {
    const custom = (store.customMarketsByStudio[studioId] ?? []).map((m) =>
      normalizePlatformDisplay(m)
    );
    const fromAccounts = record.accounts.map((a) =>
      normalizePlatformDisplay(a.platform)
    );
    return Array.from(
      new Set([...DEFAULT_MARKET_PLATFORMS, ...custom, ...fromAccounts])
    );
  }, [store.customMarketsByStudio, studioId, record.accounts]);

  const formatDisplay = (usd: number) =>
    currency === 'IDR' ? formatIDR(usdToIdr(usd, fxRate)) : formatUSD(usd);

  const resolvedActivePeriodKey = useMemo(
    () => monthLabelToRollingPeriodKey(activePeriodKey || activeMonth),
    [activePeriodKey, activeMonth]
  );
  const rollingPeriodKeys = useMemo(
    () => getRollingFiveMonthKeys(resolvedActivePeriodKey),
    [resolvedActivePeriodKey]
  );
  const precedingThreeMonths = useMemo(
    () =>
      rollingPeriodKeys.slice(1, 4).map((pk) => {
        const monthKey = periodKeyToFullLabel(pk) as MonthKey;
        const shortLabel = periodKeyToShortLabel(pk);
        return {
          periodKey: pk,
          monthKey,
          shortLabel,
          fullMonthName: monthKey.split(' ')[0] || shortLabel,
        };
      }),
    [rollingPeriodKeys]
  );
  const rollingPeriodKeysSignature = rollingPeriodKeys.join(',');
  const [supabaseRollingRevenue, setSupabaseRollingRevenue] = useState<
    Record<string, Record<string, number>>
  >({});

  useEffect(() => {
    let cancelled = false;
    if (!isSupabaseConfigured()) return;
    const keys = rollingPeriodKeysSignature
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    if (keys.length === 0) return;

    const supabase = createClient();
    Promise.allSettled([
      supabase
        .from('monthly_snapshots')
        .select('period_key, studio_id, snapshot_data')
        .in('period_key', keys)
        .not('studio_id', 'is', null),
      supabase
        .from('weekly_reports')
        .select(
          'period_key, studio_id, week_1_usd, week_2_usd, week_3_usd, week_4_usd'
        )
        .in('period_key', keys)
        .range(0, 4999),
    ]).then(([snapSettled, weeklySettled]) => {
      if (cancelled) return;
      const monthlySnapshots =
        snapSettled.status === 'fulfilled' && Array.isArray(snapSettled.value.data)
          ? (snapSettled.value.data as SupabaseRollingSnapshotRow[])
          : [];
      const weeklyReports =
        weeklySettled.status === 'fulfilled' &&
        Array.isArray(weeklySettled.value.data)
          ? (weeklySettled.value.data as SupabaseRollingWeeklyRow[])
          : [];
      setSupabaseRollingRevenue(
        aggregateRollingRevenueFromSupabaseRows({
          weeklyReports,
          monthlySnapshots,
        })
      );
    });

    return () => {
      cancelled = true;
    };
  }, [rollingPeriodKeysSignature]);

  const liveRevenueByPeriodAndStudio: LiveRevenueByPeriodAndStudio = useMemo(() => {
    const merged: Record<string, Record<string, number>> = {};
    for (const [pk, studios] of Object.entries(supabaseRollingRevenue)) {
      merged[pk] = { ...studios };
    }
    for (const [monthLabel, studiosMap] of Object.entries(store.records ?? {})) {
      const pk = monthLabelToRollingPeriodKey(monthLabel);
      if (!rollingPeriodKeys.includes(pk) || !studiosMap) continue;
      const rec = studiosMap[studioId];
      const slug = normalizeMrgStudioSlug(studioId);
      if (!rec || !slug) continue;
      const usd = getStudioMonthlyUsd(rec);
      const existingDb = merged[pk]?.[slug];
      if (
        pk === resolvedActivePeriodKey ||
        (usd > 0 && (existingDb === undefined || existingDb === 0))
      ) {
        if (!merged[pk]) merged[pk] = {};
        merged[pk][slug] = usd;
      }
    }
    return merged;
  }, [
    supabaseRollingRevenue,
    store.records,
    rollingPeriodKeys,
    resolvedActivePeriodKey,
    studioId,
  ]);

  const activeMonthTotalUSD = useMemo(
    () => getStudioMonthlyUsd(syncedRecord),
    [syncedRecord]
  );

  const rollingMrgSeries = useMemo(
    () =>
      buildStudioRollingMrgSeries({
        studioSlug: STUDIO_ID_TO_SLUG[studioId],
        studioId,
        activePeriodKey: resolvedActivePeriodKey,
        activeMonth,
        activeMonthUsd: activeMonthTotalUSD,
        liveRevenueByPeriodAndStudio,
      }),
    [
      studioId,
      resolvedActivePeriodKey,
      activeMonth,
      activeMonthTotalUSD,
      liveRevenueByPeriodAndStudio,
    ]
  );

  const monthSummaries = useMemo(() => {
    return rollingMrgSeries.points.map((pt, idx) => {
      const totalUSD = pt.val;
      const totalIDR = usdToIdr(totalUSD, fxRate);
      const prevUSD = idx > 0 ? rollingMrgSeries.points[idx - 1].val : totalUSD;
      const deltaPct = prevUSD > 0 ? ((totalUSD - prevUSD) / prevUSD) * 100 : 0;
      return {
        periodKey: pt.periodKey ?? '',
        monthKey: pt.monthKey as MonthKey,
        shortLabel: pt.monthKey,
        tinyLabel: pt.label,
        totalUSD,
        totalIDR,
        deltaPct,
        isActive: pt.active,
      };
    });
  }, [rollingMrgSeries.points, fxRate]);

  const fourMonthTotalUSD = useMemo(
    () => monthSummaries.reduce((s, m) => s + m.totalUSD, 0),
    [monthSummaries]
  );

  const activeMonthTotalIDR = useMemo(
    () => getStudioMonthlyIdr(syncedRecord, fxRate),
    [syncedRecord, fxRate]
  );

  // Tugas 2: CPM from Financial Forecasting + Net Surplus / Deficit via lib/finance-engine.ts
  const ffSummary = useMemo(
    () =>
      calculateStudioFFSummary(
        record.expenseGroups.flatMap((grp) => grp.items),
        [{ nominal: activeMonthTotalIDR }]
      ),
    [record.expenseGroups, activeMonthTotalIDR]
  );
  const studioCpmIdr = ffSummary.totalCpmIdr;
  const netSurplusIdr = ffSummary.netProfitIdr;

  const equityItemsForStudio = useMemo(
    () => store.equityItemsByStudio[studioId] ?? [],
    [store.equityItemsByStudio, studioId]
  );

  const studioOutsourceEntries = useMemo(
    () => store.outsourceEntries[studioId] ?? [],
    [store.outsourceEntries, studioId]
  );
  const studioOutsourceSummary = useMemo(
    () => computeOutsourceSummary(studioOutsourceEntries, fxRate),
    [studioOutsourceEntries, fxRate]
  );
  const outsourceByAccountBreakdown = useMemo(() => {
    const cleanName = (raw: string) => {
      const t = (raw || '').trim();
      if (!t) return 'Akun';
      const paren = t.match(/\/[^()]*\(([^()]+)\)\s*$/);
      if (paren?.[1]?.trim()) return paren[1].trim();
      return t.split('/')[0]?.trim() || t;
    };
    const buckets = new Map<
      string,
      {
        accountName: string;
        briefCount: number;
        totalDealIDR: number;
        paidCount: number;
        paidIDR: number;
        unpaidCount: number;
        unpaidIDR: number;
        dalamCount: number;
        luarCount: number;
        overBudgetCount: number;
      }
    >();
    for (const entry of studioOutsourceEntries) {
      const m = computeOutsourceBudgetMetrics(entry, fxRate);
      const label = cleanName(entry.accountName || studioId);
      const existing = buckets.get(label) ?? {
        accountName: label,
        briefCount: 0,
        totalDealIDR: 0,
        paidCount: 0,
        paidIDR: 0,
        unpaidCount: 0,
        unpaidIDR: 0,
        dalamCount: 0,
        luarCount: 0,
        overBudgetCount: 0,
      };
      existing.briefCount += 1;
      existing.totalDealIDR += m.totalDealIDR;
      if (entry.isPaid) {
        existing.paidCount += 1;
        existing.paidIDR += m.totalDealIDR;
      } else {
        existing.unpaidCount += 1;
        existing.unpaidIDR += m.totalDealIDR;
      }
      if (m.slots.some((s) => s.executorType === 'Freelance Dalam')) {
        existing.dalamCount += 1;
      }
      if (m.slots.some((s) => s.executorType === 'Freelance Luar')) {
        existing.luarCount += 1;
      }
      if (m.isOverBudget) {
        existing.overBudgetCount += 1;
      }
      buckets.set(label, existing);
    }
    return Array.from(buckets.values()).sort(
      (a, b) => b.totalDealIDR - a.totalDealIDR
    );
  }, [studioOutsourceEntries, fxRate, studioId]);
  const exportTotalEquityIdr = useMemo(() => {
    if (equityItemsForStudio.length > 0) {
      return getStudioVerifiedEquity(equityItemsForStudio).verifiedNetIDR;
    }
    return getStudioTotalEquityIdr(record.equity);
  }, [equityItemsForStudio, record.equity]);

  const prevMonthInfo = useMemo(() => {
    const mom = rollingMrgSeries.momDelta;
    if (!mom) {
      const prevPt =
        rollingMrgSeries.points.length >= 2
          ? rollingMrgSeries.points[rollingMrgSeries.points.length - 2]
          : null;
      return {
        prevLabel: prevPt?.label ?? 'Baseline',
        prevTotalUSD: prevPt?.val ?? 0,
        momPct: 0,
      };
    }
    const exactPct =
      mom.prevUsd > 0 ? ((mom.currentUsd - mom.prevUsd) / mom.prevUsd) * 100 : 0;
    return {
      prevLabel: mom.prevLabel,
      prevTotalUSD: mom.prevUsd,
      momPct: exactPct,
    };
  }, [rollingMrgSeries]);

  const weeklySeries = useMemo(() => {
    return WEEK_LIST.map((w) => ({
      key: w.key,
      short: w.shortLabel,
      label: w.label,
      usd: getStudioWeeklyUsd(syncedRecord, w.key),
    }));
  }, [syncedRecord]);

  const weeklyTotalsUSD = useMemo(
    () => ({
      w1: weeklySeries[0]?.usd ?? 0,
      w2: weeklySeries[1]?.usd ?? 0,
      w3: weeklySeries[2]?.usd ?? 0,
      w4: weeklySeries[3]?.usd ?? 0,
    }),
    [weeklySeries]
  );

  const highestWeekInfo = useMemo(() => {
    let bestWeek = weeklySeries[0] ?? { short: 'W1', usd: 0 };
    for (const w of weeklySeries) {
      if (w.usd > bestWeek.usd) bestWeek = w;
    }
    return { week: bestWeek.short, amountUSD: bestWeek.usd };
  }, [weeklySeries]);

  const topAccountInfo = useMemo(() => {
    let bestAcc: StudioAccount | null = resolvedAccounts[0] ?? null;
    let bestVal = -1;
    for (const acc of resolvedAccounts) {
      const val = getAccountMonthlyUsd(acc);
      if (val > bestVal) {
        bestVal = val;
        bestAcc = acc;
      }
    }
    return { account: bestAcc, amountUSD: Math.max(0, bestVal) };
  }, [resolvedAccounts]);

  const focusedAccount = useMemo(
    () =>
      resolvedAccounts.find((a) => a.id === focusedAccountId) ??
      topAccountInfo.account ??
      resolvedAccounts[0] ??
      null,
    [resolvedAccounts, focusedAccountId, topAccountInfo.account]
  );

  const focusedMonthlyActivity = useMemo(
    () =>
      focusedAccount
        ? (monthlyActivityByAccountId.get(focusedAccount.id) ??
          computeMonthlyAccountActivityFromDaily(
            {
              id: focusedAccount.id,
              name: focusedAccount.name,
              platform: focusedAccount.platform,
            },
            studioInboxEntries,
            studioOrderEntries,
            fxRate,
            { ltkAsEarning }
          ))
        : null,
    [
      focusedAccount,
      monthlyActivityByAccountId,
      ltkAsEarning,
      studioInboxEntries,
      studioOrderEntries,
      fxRate,
    ]
  );

  const focusedAccountUsd = focusedAccount
    ? getAccountMonthlyUsd(focusedAccount)
    : 0;
  const focusedAccountIdr = focusedAccount
    ? getAccountMonthlyIdr(focusedAccount, fxRate)
    : 0;
  const focusedAccountSharePct =
    activeMonthTotalUSD > 0 ? (focusedAccountUsd / activeMonthTotalUSD) * 100 : 0;

  const groupedAdminTargets = useMemo(
    () =>
      groupAdminTargetsByPerson({
        studioId,
        studioSlug: STUDIO_ID_TO_SLUG[studioId],
        accounts: resolvedAccounts,
        studioUsers: liveStudioUsers,
        savedTargets: store.adminPerformance?.[studioId] ?? [],
      }),
    [studioId, resolvedAccounts, liveStudioUsers, store.adminPerformance]
  );

  const studioMonthlyTargetInfo = useMemo(
    () =>
      resolveTargetForAccountView({
        accountId: 'ALL',
        accounts: resolvedAccounts,
        groupedTargets: groupedAdminTargets,
        studioTargetUsd: store.studioTargetUSDByStudio?.[studioId],
        fallbackStudioTargetUsd: store.monthlyTargetUSDByStudio?.[studioId],
      }),
    [
      resolvedAccounts,
      groupedAdminTargets,
      store.studioTargetUSDByStudio,
      store.monthlyTargetUSDByStudio,
      studioId,
    ]
  );

  const focusedAccountTargetInfo = useMemo(
    () =>
      focusedAccount
        ? resolveTargetForAccountView({
            accountId: focusedAccount.id,
            accounts: resolvedAccounts,
            groupedTargets: groupedAdminTargets,
            studioTargetUsd: store.studioTargetUSDByStudio?.[studioId],
            fallbackStudioTargetUsd: store.monthlyTargetUSDByStudio?.[studioId],
          })
        : null,
    [
      focusedAccount,
      resolvedAccounts,
      groupedAdminTargets,
      store.studioTargetUSDByStudio,
      store.monthlyTargetUSDByStudio,
      studioId,
    ]
  );

  const targetAccountForKpi = useMemo(() => {
    if (selectedAccountIdForKpi !== 'ALL') {
      return (
        record.accounts.find((a) => a.id === selectedAccountIdForKpi) ??
        record.accounts[0]
      );
    }
    return focusedAccount ?? record.accounts[0];
  }, [record.accounts, selectedAccountIdForKpi, focusedAccount]);

  const kpiCompletionStats = useMemo(() => {
    const items = targetAccountForKpi?.kpiChecklist ?? [];
    const total = items.length;
    const completed = items.filter((i) => i.completed).length;
    const pct = total > 0 ? (completed / total) * 100 : 0;
    return { completed, total, pct };
  }, [targetAccountForKpi]);

  const exportCsvRows = useMemo(() => {
    const rows: Array<Record<string, string | number>> = [];
    for (const acc of resolvedAccounts) {
      const totalUsd = getAccountMonthlyUsd(acc);
      const totalIdr = getAccountMonthlyIdr(acc, fxRate);
      const rowObj: Record<string, string | number> = {
        Studio: studioId,
        Period: activeMonth,
        Account: acc.name,
        Platform: acc.platform,
      };
      for (const pm of precedingThreeMonths) {
        const prevAcc = getSafeStudioMonthlyRecord(
          store,
          pm.monthKey,
          studioId
        ).accounts.find((a) => a.id === acc.id);
        rowObj[`${pm.fullMonthName}_USD`] = prevAcc
          ? getAccountMonthlyUsd(prevAcc)
          : 0;
      }
      rowObj.W1_USD = acc.w1;
      rowObj.W2_USD = acc.w2;
      rowObj.W3_USD = acc.w3;
      rowObj.W4_USD = acc.w4;
      rowObj.Active_Month_Total_USD = totalUsd;
      rowObj.Active_Month_Total_IDR = totalIdr;
      rowObj.Studio_CPM_IDR = studioCpmIdr;
      rowObj.Studio_Net_Surplus_IDR = netSurplusIdr;
      rows.push(rowObj);
    }
    return rows;
  }, [
    resolvedAccounts,
    precedingThreeMonths,
    store,
    studioId,
    activeMonth,
    fxRate,
    studioCpmIdr,
    netSurplusIdr,
  ]);

  const exportDocSections: DocSectionSpec[] = useMemo(() => {
    return [
      {
        heading: `Progress Omset & CPM Studio (${studioId} · ${activeMonth})`,
        metrics: [
          {
            label: 'Total Omset Bulanan (USD)',
            value: formatUSD(activeMonthTotalUSD),
          },
          {
            label: 'Total Omset Bulanan (IDR)',
            value: formatIDR(activeMonthTotalIDR),
          },
          {
            label: 'CPM (Beban FF Bulanan)',
            value: formatIDR(studioCpmIdr),
          },
          {
            label: 'Net Surplus / Defisit (Omset − CPM)',
            value: formatIDR(netSurplusIdr),
          },
        ],
        tableHeaders: [
          'Akun / Lead',
          'Platform',
          'W1',
          'W2',
          'W3',
          'W4',
          'Total USD',
          'Total IDR',
        ],
        tableRows: resolvedAccounts.map((acc) => {
          const mUsd = getAccountMonthlyUsd(acc);
          return [
            acc.name,
            acc.platform,
            formatUSD(acc.w1),
            formatUSD(acc.w2),
            formatUSD(acc.w3),
            formatUSD(acc.w4),
            formatUSD(mUsd),
            formatIDR(getAccountMonthlyIdr(acc, fxRate)),
          ];
        }),
      },
      {
        heading: `Renstra / KPI 4-Pillar Audit (${targetAccountForKpi?.name ?? studioId})`,
        tableHeaders: ['Pilar', 'Target / Indikator KPI', 'Metrik', 'Status'],
        tableRows: (targetAccountForKpi?.kpiChecklist ?? []).map((k) => [
          k.category,
          k.title,
          k.targetMetric,
          k.completed ? '[✓] Selesai' : '[X] Belum',
        ]),
      },
    ];
  }, [
    studioId,
    activeMonth,
    activeMonthTotalUSD,
    activeMonthTotalIDR,
    studioCpmIdr,
    netSurplusIdr,
    fxRate,
    resolvedAccounts,
    targetAccountForKpi,
  ]);

  const refreshMonthlyAccountsMeta = useCallback(async () => {
    const slug = STUDIO_ID_TO_SLUG[studioId];
    if (!slug) return;
    invalidateClientFetchCache('/api/accounts');
    try {
      const res = await fetch(`/api/accounts?studioId=${encodeURIComponent(slug)}`, {
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        accounts?: Array<{ id: string; name: string; platform: string }>;
        studioUsers?: Array<{
          id: string;
          full_name: string;
          assigned_account_ids?: string[] | null;
          is_active?: boolean;
        }>;
      } | null;
      if (json?.ok) {
        if (Array.isArray(json.accounts)) setLiveStudioAccountsMeta(json.accounts);
        if (Array.isArray(json.studioUsers)) setLiveStudioUsers(json.studioUsers);
      }
    } catch {
      // Non-fatal
    }
  }, [studioId]);

  const commitMonthlyExtrasToServer = useCallback(
    async (payload: {
      patch?: StudioExtrasPayload;
      customPlatforms?: string[];
    }) => {
      pendingExtrasRetryRef.current = {
        patch: payload.patch ?? pendingExtrasRetryRef.current?.patch,
        customPlatforms:
          payload.customPlatforms ?? pendingExtrasRetryRef.current?.customPlatforms,
      };
      setExtrasSaveState('saving');
      setExtrasError(null);
      const res = await saveStudioExtrasToServer({
        periodKey: activePeriodKey,
        studioId,
        patch: payload.patch,
        customPlatforms: payload.customPlatforms,
      });
      if (res.stale) return res;
      if (!res.ok) {
        setExtrasSaveState('error');
        setExtrasError(
          res.error ||
            'Gagal menyimpan override historis / custom platform ke server.'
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

  const scheduleMonthlyExtrasSave = useCallback(
    (
      payload: { patch?: StudioExtrasPayload; customPlatforms?: string[] },
      immediate = false
    ) => {
      pendingExtrasRetryRef.current = {
        patch: payload.patch ?? pendingExtrasRetryRef.current?.patch,
        customPlatforms:
          payload.customPlatforms ?? pendingExtrasRetryRef.current?.customPlatforms,
      };
      setExtrasSaveState('saving');
      setExtrasError(null);
      if (extrasDebounceRef.current) {
        clearTimeout(extrasDebounceRef.current);
        extrasDebounceRef.current = null;
      }
      if (immediate) {
        const next = pendingExtrasRetryRef.current ?? payload;
        void commitMonthlyExtrasToServer(next);
        return;
      }
      extrasDebounceRef.current = setTimeout(() => {
        extrasDebounceRef.current = null;
        const next = pendingExtrasRetryRef.current ?? payload;
        void commitMonthlyExtrasToServer(next);
      }, 400);
    },
    [commitMonthlyExtrasToServer]
  );

  const handleRetryMonthlyExtras = useCallback(() => {
    const payload = pendingExtrasRetryRef.current ?? {
      patch: { monthlyHistoricalOverrides: historicalOverridesRef.current },
    };
    void commitMonthlyExtrasToServer(payload);
  }, [commitMonthlyExtrasToServer]);

  const handleUpdateHistoricalAccountMonth = (
    monthKey: MonthKey,
    accountId: string,
    targetMonthlyUsd: number
  ) => {
    if (isPeriodLockedForCurrentUser) return;
    const cleanVal = safeNonNegNum(targetMonthlyUsd);
    updateStudioRecord(studioId, monthKey, (rec) => ({
      ...rec,
      accounts: rec.accounts.map((acc) => {
        if (acc.id !== accountId) return acc;
        const weeks = applyMonthlyOverrideToWeeks(acc, cleanVal);
        return { ...acc, ...weeks, nominalIdrOverride: undefined };
      }),
    }));
    const histPeriodKey = monthLabelToPeriodKey(monthKey);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(histPeriodKey)) {
      const nextHist = {
        ...historicalOverridesRef.current,
        [histPeriodKey]: {
          ...(historicalOverridesRef.current[histPeriodKey] ?? {}),
          [accountId]: roundUsd(cleanVal),
        },
      };
      historicalOverridesRef.current = nextHist;
      scheduleMonthlyExtrasSave(
        { patch: { monthlyHistoricalOverrides: nextHist } },
        false
      );
    }
  };

  const commitInlineAccountMeta = useCallback(
    async (
      accountId: string,
      patch: { name?: string; platform?: MarketPlatform }
    ) => {
      if (isPeriodLockedForCurrentUser) return;
      setAccountActionError(null);
      try {
        await updateStudioAccountLive(studioId, accountId, patch);
        await refreshMonthlyAccountsMeta();
      } catch (err) {
        setAccountActionError(
          err instanceof Error
            ? err.message
            : 'Gagal memperbarui akun marketplace ke server.'
        );
      }
    },
    [
      isPeriodLockedForCurrentUser,
      studioId,
      updateStudioAccountLive,
      refreshMonthlyAccountsMeta,
    ]
  );

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser || accountActionBusy) return;
    if (!newAccName.trim()) return;
    const rawCustom = isCustomMarketMode ? customMarketInput.trim() : '';
    const finalPlatform = isCustomMarketMode ? rawCustom || 'VGen' : newAccPlatform;

    setAccountActionError(null);
    setAccountActionBusy(true);
    try {
      await createStudioAccountLive(studioId, {
        name: newAccName.trim(),
        platform: finalPlatform,
        status: 'Active',
        picAdminName: newAdminName.trim() || record.coordinator,
      });

      if (rawCustom) {
        addCustomMarketPlatform(studioId, rawCustom);
        const nextCustomPlatforms = sanitizeCustomPlatformsList([
          ...(store.customMarketsByStudio?.[studioId] ?? []),
          rawCustom,
        ]);
        await commitMonthlyExtrasToServer({
          customPlatforms: nextCustomPlatforms,
        });
      }

      await refreshMonthlyAccountsMeta();
      setNewAccName('');
      setNewAdminName('');
      setCustomMarketInput('');
      setIsCustomMarketMode(false);
      setShowAddAccount(false);
    } catch (err) {
      setAccountActionError(
        err instanceof Error
          ? err.message
          : 'Gagal menambahkan akun baru ke database.'
      );
    } finally {
      setAccountActionBusy(false);
    }
  };

  const handleRemoveAccount = async (accountId: string) => {
    if (isPeriodLockedForCurrentUser || accountActionBusy) return;
    if (record.accounts.length <= 1) return;
    setAccountActionError(null);
    setAccountActionBusy(true);
    try {
      await deleteStudioAccountLive(studioId, accountId);
      await refreshMonthlyAccountsMeta();
    } catch (err) {
      setAccountActionError(
        err instanceof Error
          ? err.message
          : 'Gagal menghapus akun marketplace dari database.'
      );
    } finally {
      setAccountActionBusy(false);
    }
  };

  const handleToggleKpi = (itemId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    if (!targetAccountForKpi) return;
    updateStudioRecord(studioId, activeMonth, (rec) => ({
      ...rec,
      accounts: rec.accounts.map((acc) => {
        if (acc.id !== targetAccountForKpi.id) return acc;
        return {
          ...acc,
          kpiChecklist: acc.kpiChecklist.map((k) =>
            k.id === itemId ? { ...k, completed: !k.completed } : k
          ),
        };
      }),
    }));
  };

  const handleUpdateKpiTitle = (itemId: string, title: string) => {
    if (isPeriodLockedForCurrentUser) return;
    if (!targetAccountForKpi) return;
    updateStudioRecord(studioId, activeMonth, (rec) => ({
      ...rec,
      accounts: rec.accounts.map((acc) => {
        if (acc.id !== targetAccountForKpi.id) return acc;
        return {
          ...acc,
          kpiChecklist: acc.kpiChecklist.map((k) =>
            k.id === itemId ? { ...k, title } : k
          ),
        };
      }),
    }));
  };

  const handleAddKpi = (pillar: KpiCategory) => {
    if (isPeriodLockedForCurrentUser) return;
    const text = newKpiText[pillar]?.trim();
    if (!text || !targetAccountForKpi) return;
    const newItem = {
      id: `kpi-${Date.now().toString(36)}`,
      category: pillar,
      title: text,
      targetMetric: activeMonth,
      completed: false,
    };
    updateStudioRecord(studioId, activeMonth, (rec) => ({
      ...rec,
      accounts: rec.accounts.map((acc) =>
        acc.id === targetAccountForKpi.id
          ? { ...acc, kpiChecklist: [...acc.kpiChecklist, newItem] }
          : acc
      ),
    }));
    setNewKpiText((prev) => ({ ...prev, [pillar]: '' }));
  };

  const handleRemoveKpi = (itemId: string) => {
    if (isPeriodLockedForCurrentUser) return;
    if (!targetAccountForKpi) return;
    updateStudioRecord(studioId, activeMonth, (rec) => ({
      ...rec,
      accounts: rec.accounts.map((acc) =>
        acc.id === targetAccountForKpi.id
          ? {
              ...acc,
              kpiChecklist: acc.kpiChecklist.filter((k) => k.id !== itemId),
            }
          : acc
      ),
    }));
  };

  const monthlyPdfFileName = useMemo(
    () =>
      `Santher_Monthly_${sanitizeExportFileSegment(studioId)}_${sanitizeExportFileSegment(activeMonth)}`,
    [studioId, activeMonth]
  );

  const buildMonthlyExportPayload = useCallback(() => {
    const roster = STUDIO_ROSTERS[studioId];
    const renstra = store.renstraByStudio?.[studioId];
    const studioOrders = store.orderEntries[studioId] ?? [];
    const hasLiveOrders = studioOrders.length > 0;
    const countsByAcc = new Map<
      string,
      { wip: number; revision: number; waitlist: number; done: number }
    >();
    if (hasLiveOrders) {
      for (const entry of studioOrders) {
        const statusLower = (entry.status ?? '').toLowerCase();
        if (
          statusLower === 'cancelled' ||
          statusLower === 'canceled' ||
          statusLower === 'refunded'
        ) {
          continue;
        }
        const cur = countsByAcc.get(entry.accountId) ?? {
          wip: 0,
          revision: 0,
          waitlist: 0,
          done: 0,
        };
        if (entry.isDone || statusLower === 'done') cur.done += 1;
        else if (statusLower === 'revision') cur.revision += 1;
        else if (statusLower === 'waitlist') cur.waitlist += 1;
        else cur.wip += 1;
        countsByAcc.set(entry.accountId, cur);
      }
    }

    const pdfAccounts = resolvedAccounts.map((acc) => {
      const liveOrd = countsByAcc.get(acc.id);
      return {
        id: acc.id,
        name: acc.name,
        adminName: acc.adminName,
        platform: normalizePlatformDisplay(acc.platform),
        status: acc.status,
        w1: acc.w1,
        w2: acc.w2,
        w3: acc.w3,
        w4: acc.w4,
        nominalIdrOverride: acc.nominalIdrOverride,
        inProgress: hasLiveOrders
          ? (liveOrd?.wip ?? 0)
          : acc.ordersDetail.inProgress,
        inRevision: hasLiveOrders
          ? (liveOrd?.revision ?? 0)
          : acc.ordersDetail.inRevision,
        waitlist: hasLiveOrders
          ? (liveOrd?.waitlist ?? 0)
          : acc.ordersDetail.queueCount,
        delivered: hasLiveOrders
          ? (liveOrd?.done ?? 0)
          : acc.ordersDetail.delivered,
        potentialQueueUsd: acc.ordersDetail.potentialEarnUsd,
        newChatCount: acc.last7Days.newChatCount,
        newOrderCount: acc.last7Days.newOrderCount,
        newPaymentCount: acc.last7Days.newPaymentCount,
        completedCount: acc.last7Days.completedCount,
        completedEarnUsd: acc.last7Days.completedEarnUsd,
        adminNotes: acc.last7Days.adminNotes,
        ordersDetail: acc.ordersDetail,
        last7Days: acc.last7Days,
        kpiChecklist: acc.kpiChecklist,
        kpiPillars: acc.kpiPillars,
      };
    });

    const allKpis = resolvedAccounts.flatMap((a) => a.kpiChecklist ?? []);
    const studioNotes = [
      ...(renstra?.strategicNotes ?? []),
      ...(record.notes?.map((n) => n.text) ?? []),
    ].filter(Boolean);

    const outsourceTotals = outsourceByAccountBreakdown.reduce(
      (acc, row) => ({
        briefCount: acc.briefCount + row.briefCount,
        totalDealIdr: acc.totalDealIdr + row.totalDealIDR,
        paidCount: acc.paidCount + row.paidCount,
        paidIdr: acc.paidIdr + row.paidIDR,
        unpaidCount: acc.unpaidCount + row.unpaidCount,
        unpaidIdr: acc.unpaidIdr + row.unpaidIDR,
        dalamCount: acc.dalamCount + row.dalamCount,
        luarCount: acc.luarCount + row.luarCount,
      }),
      {
        briefCount: 0,
        totalDealIdr: 0,
        paidCount: 0,
        paidIdr: 0,
        unpaidCount: 0,
        unpaidIdr: 0,
        dalamCount: 0,
        luarCount: 0,
      }
    );

    const verifiedEqSummary =
      equityItemsForStudio.length > 0
        ? getStudioVerifiedEquity(equityItemsForStudio)
        : null;
    const kasTabunganIdr = verifiedEqSummary
      ? verifiedEqSummary.byCategoryVerifiedIDR.bank +
        verifiedEqSummary.byCategoryVerifiedIDR.safety_fund
      : (record.equity?.kas_bank ?? 0) + (record.equity?.dana_pengaman ?? 0);

    const liveProf = resolveStudioDisplayProfile(store.studioProfiles, studioId);
    const resolvedCoord = resolveLiveStudioCoordinator({
      studioId,
      adminCoordinator: liveProf?.coordinator,
      studioProfiles: store.studioProfiles,
      hrUsers: liveHrMembers,
      fallbackCoordinator: record.coordinator,
    });
    const studioSlug =
      STUDIO_ID_TO_SLUG[studioId] ?? normalizeMrgStudioSlug(studioId) ?? '';

    let savedTemplateId: string | undefined;
    let savedFontMode: string | undefined;
    if (typeof window !== 'undefined') {
      try {
        savedTemplateId =
          window.localStorage.getItem(REPORT_DECK_TEMPLATE_STORAGE_KEY) ??
          undefined;
        savedFontMode =
          window.localStorage.getItem(REPORT_DECK_FONT_STORAGE_KEY) ??
          undefined;
      } catch {
        // Ignore storage restrictions
      }
    }

    return {
      studioId,
      studioSlug,
      studioName: (liveProf?.name ?? '').trim() || studioId,
      niche:
        (liveProf?.niche ?? '').trim() ||
        roster?.niche ||
        'Creative Digital Studio',
      coordinator: resolvedCoord,
      adminCoordinator: liveProf?.coordinator,
      studioProfiles: store.studioProfiles,
      activePeriodKey: resolvedActivePeriodKey,
      activeMonth,
      fxRate,
      studioLogoUrl: getStudioLogoUrl(studioId, store.studioProfiles),
      brandLogoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
      templateId: savedTemplateId,
      fontMode: savedFontMode,
      accounts: pdfAccounts,
      orderEntries: studioOrders,
      inboxEntries: studioInboxEntries,
      monthlyTrend: monthSummaries.map((m) => ({
        label: m.tinyLabel,
        usd: m.totalUSD,
        isActive: m.monthKey === activeMonth,
      })),
      kasEquityIdr: exportTotalEquityIdr,
      kasTabunganIdr,
      cpmIdr: studioCpmIdr,
      netProfitIdr: netSurplusIdr,
      adminMarketing: roster?.adminMarketing ?? [],
      talentProduksi: roster?.talentProduksi ?? [],
      hrMembers: liveHrMembers,
      hrTalents: liveHrTalents,
      kpiItems: allKpis,
      monthlyGoal: renstra?.monthlyGoal,
      actionPlan: renstra?.actionPlan,
      studioNotes,
      outsourceEntries: studioOutsourceEntries,
      outsourceSummary: outsourceTotals,
      liveRevenueByPeriodAndStudio,
    };
  }, [
    studioId,
    store.renstraByStudio,
    store.orderEntries,
    studioInboxEntries,
    store.studioProfiles,
    resolvedAccounts,
    record.notes,
    record.coordinator,
    record.equity,
    equityItemsForStudio,
    studioOutsourceEntries,
    outsourceByAccountBreakdown,
    resolvedActivePeriodKey,
    activeMonth,
    fxRate,
    monthSummaries,
    exportTotalEquityIdr,
    studioCpmIdr,
    netSurplusIdr,
    liveHrMembers,
    liveHrTalents,
    liveRevenueByPeriodAndStudio,
  ]);

  const handleDownloadMonthlyVisualPng = useCallback(async () => {
    const { exportMonthlyVisualPng } = await import(
      '@/components/reports/monthly-visual-poster'
    );
    await exportMonthlyVisualPng(buildMonthlyExportPayload(), monthlyPdfFileName);
  }, [buildMonthlyExportPayload, monthlyPdfFileName]);

  const handleDownloadMonthlyVectorPdf = useCallback(async () => {
    const { generateStudioMonthlyReportPdfBlob } = await import(
      '@/components/reports/studio-monthly-report-pdf'
    );
    const blob = await generateStudioMonthlyReportPdfBlob(
      buildMonthlyExportPayload()
    );
    downloadExportBlob(blob, `${monthlyPdfFileName}.pdf`);
  }, [buildMonthlyExportPayload, monthlyPdfFileName]);

  if (!hydrated) {
    return (
      <div className="p-8 flex items-center justify-center">
        <span className="font-sans tracking-tight text-xs text-zinc-500">
          Loading Monthly Report...
        </span>
      </div>
    );
  }

  // Visual ratios for Card 1 & Card 2 & Card 3
  const maxBarUsd = Math.max(1, ...monthSummaries.map((m) => m.totalUSD));
  const trajGrowthPct =
    monthSummaries.length >= 2 && monthSummaries[0].totalUSD > 0
      ? ((monthSummaries[monthSummaries.length - 1].totalUSD -
          monthSummaries[0].totalUSD) /
          monthSummaries[0].totalUSD) *
        100
      : 0;

  const wMax = Math.max(1, ...weeklySeries.map((w) => w.usd));
  const wMin = Math.min(...weeklySeries.map((w) => w.usd), 0);
  const wRange = Math.max(1, wMax - wMin);
  const linePts = weeklySeries.map((w, idx) => {
    const x = 22 + idx * 72;
    const y = 84 - ((w.usd - wMin) / wRange) * 62;
    return { x, y, ...w };
  });
  const polylinePoints = linePts.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPath =
    linePts.length > 0
      ? `M ${linePts[0].x},94 L ${linePts.map((p) => `${p.x},${p.y}`).join(' L ')} L ${
          linePts[linePts.length - 1].x
        },94 Z`
      : '';

  const cpmShareOfRevPct =
    activeMonthTotalIDR > 0
      ? Math.min(100, Math.round((studioCpmIdr / activeMonthTotalIDR) * 100))
      : 100;

  return (
    <div className="pb-10 text-zinc-900 dark:text-zinc-100">
      <div
        ref={reportContainerRef}
        className="max-w-[1520px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* Crisp Header + Apple Dynamic Island Toolbar */}
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="sw-greeting text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
                Monthly Report
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/70 dark:bg-white/[0.06] border border-zinc-200/70 dark:border-white/10 pl-1 pr-2.5 py-0.5 text-[11px] xl:text-xs font-medium text-zinc-700 dark:text-zinc-200">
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
            <p className="hidden sm:block text-[11px] xl:text-xs text-zinc-500 dark:text-zinc-400 truncate">
              Cross-check omset bulanan terhadap Weekly Report &amp; beban CPM
              Financial Forecasting ({record.coordinator}).
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
            <ReportExportBar
              fileNamePrefix={monthlyPdfFileName}
              csvRows={exportCsvRows}
              docTitle={`Monthly Report — ${studioId}`}
              docSubtitle={`${activeMonth} | Koor: ${record.coordinator}`}
              docSections={exportDocSections}
              onCustomPngExport={handleDownloadMonthlyVisualPng}
              onCustomPdfExport={handleDownloadMonthlyVectorPdf}
            />

            <GlobalCommandSearchTrigger
              activeStudioId={studioId}
              onSelectStudio={setActiveStudio}
              activeMonth={activeMonth}
              showCurrencyToggle
              currency={currency}
              onCurrencyChange={setCurrency}
              showFxEditor
              onReset={
                process.env.NODE_ENV === 'production' ||
                !isResetToBaselineAllowed() ||
                isPeriodLockedForCurrentUser
                  ? undefined
                  : () => {
                      if (
                        window.confirm(
                          'Reset seluruh data ke baseline awal Santher?'
                        )
                      ) {
                        resetToBaseline();
                      }
                    }
              }
              exportConfig={{
                fileNamePrefix: monthlyPdfFileName,
                csvRows: exportCsvRows,
                docTitle: `Monthly Report — ${studioId}`,
                docSubtitle: `${activeMonth} | Koor: ${record.coordinator}`,
                docSections: exportDocSections,
                executiveSlides: buildMonthlyExportSlides({
                  studioId,
                  activeMonth,
                  fxRate,
                  record: syncedRecord,
                  monthlyTrend: monthSummaries.map((m) => ({
                    label: m.shortLabel,
                    usd: m.totalUSD,
                  })),
                  totalUsd: activeMonthTotalUSD,
                  totalEquityIdr: exportTotalEquityIdr,
                }),
                onCustomPngExport: handleDownloadMonthlyVisualPng,
                onCustomPdfExport: handleDownloadMonthlyVectorPdf,
              }}
            />
          </div>
        </header>

        {/* =================================================================
            ROW 1: 4 TALL FINNOVA VISUAL CARDS (Muted Helios Palette)
            ================================================================= */}
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-3.5 xl:gap-4 2xl:gap-5">
          {/* KARTU 1: Overdue-Style -> Total Omset + CPM vs Net Surplus Comparison */}
          <div className={HELIOS_CARD}>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Total Omset ({activeMonth})
                </span>
                <span className="flex h-7 w-7 xl:h-8 xl:w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/70 dark:bg-white/[0.05] text-[#845E7D] dark:text-[#C99EC2] text-xs font-bold">
                  $
                </span>
              </div>

              <div className="font-sans text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] font-bold tracking-tight tabular-nums text-zinc-900 dark:text-white truncate">
                {formatDisplay(activeMonthTotalUSD)}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className={`font-semibold tabular-nums ${
                    prevMonthInfo.momPct >= 0
                      ? 'text-[#4E7A56] dark:text-[#7CA982]'
                      : 'text-[#B56565] dark:text-[#D48A8A]'
                  }`}
                >
                  {prevMonthInfo.momPct >= 0 ? '↗' : '↘'}{' '}
                  {Math.abs(prevMonthInfo.momPct).toFixed(1)}% from{' '}
                  {prevMonthInfo.prevLabel}
                </span>
                <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                  {currency === 'USD'
                    ? formatIDR(activeMonthTotalIDR)
                    : formatUSD(activeMonthTotalUSD)}
                </span>
              </div>
            </div>

            {/* Bottom visual comparison block: CPM vs Net Surplus */}
            <div className="mt-4 rounded-2xl border border-zinc-200/75 dark:border-white/[0.07] bg-zinc-50/90 dark:bg-[#141217] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-500 dark:text-zinc-400">
                  CPM (FF Beban)
                </span>
                <span className="font-semibold tabular-nums text-[#845E7D] dark:text-[#C99EC2]">
                  {formatIDR(studioCpmIdr)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-white/[0.08]">
                <div
                  className={`h-full rounded-full transition-all ${
                    netSurplusIdr >= 0 ? '' : 'bg-[#D48A8A]'
                  }`}
                  style={{
                    width: `${cpmShareOfRevPct}%`,
                    backgroundImage:
                      netSurplusIdr >= 0
                        ? 'linear-gradient(90deg, var(--sw-accent), #7CA982)'
                        : undefined,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Net {netSurplusIdr >= 0 ? 'Surplus' : 'Defisit'}
                </span>
                <span
                  className={`font-bold tabular-nums ${
                    netSurplusIdr >= 0
                      ? 'text-[#4E7A56] dark:text-[#7CA982]'
                      : 'text-[#B56565] dark:text-[#D48A8A]'
                  }`}
                >
                  {netSurplusIdr >= 0 ? '+' : '−'}
                  {formatIDR(Math.abs(netSurplusIdr))}
                </span>
              </div>
              <div
                data-testid="monthly-studio-target-summary"
                className="flex items-center justify-between border-t border-zinc-200/70 dark:border-white/[0.07] pt-2 text-[11px]"
              >
                <span className="text-zinc-500 dark:text-zinc-400">
                  Target Studio ({studioMonthlyTargetInfo.uniquePicCount} PIC)
                </span>
                <span className="font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">
                  {formatUSD(studioMonthlyTargetInfo.targetUsd)} (
                  {calculateTargetProgressPct(
                    activeMonthTotalUSD,
                    studioMonthlyTargetInfo.targetUsd
                  )}
                  %)
                </span>
              </div>
            </div>
          </div>

          {/* KARTU 2: Due Within Next Month Style -> 4M Trajectory Slim Pillar Chart */}
          <div className={HELIOS_CARD}>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Monthly Revenue Growth
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/70 dark:bg-white/[0.05] text-zinc-500 dark:text-zinc-300 text-xs">
                  ◫
                </span>
              </div>

              <div className="font-sans text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] font-bold tracking-tight tabular-nums text-zinc-900 dark:text-white truncate">
                {formatDisplay(fourMonthTotalUSD)}
              </div>

              <p className="text-xs font-semibold tabular-nums text-[#845E7D] dark:text-[#C99EC2]">
                {trajGrowthPct >= 0 ? '↑' : '↓'}{' '}
                {Math.abs(trajGrowthPct).toFixed(1)}% {monthSummaries.length}M
                trajectory ({monthSummaries[0]?.tinyLabel ?? '—'}–
                {monthSummaries[monthSummaries.length - 1]?.tinyLabel ?? '—'})
              </p>
            </div>

            {/* Slim vertical pill bars inside matte tracks */}
            <div className="mt-4 grid grid-cols-5 gap-2.5 pt-2 items-end">
              {monthSummaries.map((m) => {
                const hPct =
                  m.totalUSD > 0
                    ? Math.max(14, Math.round((m.totalUSD / maxBarUsd) * 100))
                    : 8;
                const isActive = m.isActive;
                return (
                  <button
                    key={m.periodKey || m.monthKey}
                    type="button"
                    onClick={() => void switchActivePeriod(m.monthKey)}
                    title={`${m.shortLabel}: ${formatDisplay(m.totalUSD)}`}
                    className="group flex flex-col items-center gap-1.5"
                  >
                    <div className="h-[92px] w-7 sm:w-8 rounded-2xl bg-zinc-200/65 dark:bg-white/[0.06] overflow-hidden flex items-end p-0.5">
                      <div
                        className={`w-full rounded-[14px] transition-all duration-300 ${
                          isActive ? '' : 'group-hover:opacity-100 opacity-85'
                        }`}
                        style={{
                          height: `${hPct}%`,
                          backgroundImage: isActive
                            ? 'linear-gradient(0deg, var(--sw-accent), var(--sw-chart-primary))'
                            : 'linear-gradient(0deg, var(--sw-accent-soft-strong), var(--sw-chart-secondary))',
                          boxShadow: isActive
                            ? '0 0 16px var(--sw-accent-ring)'
                            : undefined,
                        }}
                      />
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        isActive
                          ? 'text-[#845E7D] dark:text-[#C99EC2] font-bold'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {m.tinyLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* KARTU 3: Average Time To Get Paid Style -> Peak Weekly + Rising Hollow Node Line Chart */}
          <div className={HELIOS_CARD}>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Peak Weekly ({highestWeekInfo.week})
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/70 dark:bg-white/[0.05] text-[#4E7A56] dark:text-[#7CA982] text-xs font-bold">
                  ◔
                </span>
              </div>

              <div className="font-sans text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] font-bold tracking-tight tabular-nums text-zinc-900 dark:text-white truncate">
                {formatDisplay(highestWeekInfo.amountUSD)}
              </div>

              <p className="text-xs font-medium tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                Avg {formatDisplay(roundUsd(activeMonthTotalUSD / 4))} / minggu
              </p>
            </div>

            {/* Hollow Ring Node Line Chart (W1 -> W4) */}
            <div className="mt-3 pt-1 min-w-0">
              <svg
                viewBox="0 0 260 112"
                className="w-full h-[108px] overflow-visible"
              >
                <defs>
                  <linearGradient
                    id="finnovaLineFill"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="var(--sw-chart-primary)" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="var(--sw-chart-primary)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {areaPath && <path d={areaPath} fill="url(#finnovaLineFill)" />}
                <polyline
                  fill="none"
                  stroke="var(--sw-chart-primary)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polylinePoints}
                />
                {linePts.map((pt) => (
                  <g key={pt.key}>
                    <line
                      x1={pt.x}
                      y1={pt.y + 6}
                      x2={pt.x}
                      y2={94}
                      stroke="currentColor"
                      className="text-zinc-300/60 dark:text-white/10"
                      strokeDasharray="2 3"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={5}
                      className="fill-white dark:fill-[#1C1920] stroke-[#845E7D] dark:stroke-[#C99EC2]"
                      strokeWidth="2.5"
                    />
                    <text
                      x={pt.x}
                      y={108}
                      textAnchor="middle"
                      className="fill-zinc-500 dark:fill-zinc-400 text-[10px] font-medium"
                    >
                      {pt.short}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </div>

          {/* KARTU 4: Active Month Selector & KPI Completion (Zero Duplicate Revenue / CPM) */}
          <div className={HELIOS_CARD}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  KPI Completion &amp; Period
                </span>
                <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] border border-zinc-200/70 dark:border-white/10 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#845E7D] dark:text-[#C99EC2]">
                  {kpiCompletionStats.completed}/{kpiCompletionStats.total} Done
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <span className="font-sans text-3xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-white">
                  {kpiCompletionStats.pct.toFixed(0)}%
                </span>
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate max-w-[140px]">
                  {targetAccountForKpi?.name ?? studioId}
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-white/[0.08]">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round(kpiCompletionStats.pct))}%`,
                    backgroundImage: 'linear-gradient(90deg, var(--sw-accent), #7CA982)',
                  }}
                />
              </div>
            </div>

            {/* Clean 4-Month Interactive Period Selector (No Duplicate Revenue Figures) */}
            <div className="mt-4 space-y-2">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Active Month Selector
              </span>
              <div className="grid grid-cols-5 gap-2">
                {monthSummaries.map((item) => {
                  const isSelected = item.monthKey === activeMonth;
                  return (
                    <button
                      key={item.monthKey}
                      type="button"
                      onClick={() => void switchActivePeriod(item.monthKey)}
                      className={`rounded-2xl py-3 px-2 flex flex-col items-center justify-center gap-1 transition-all border ${
                        isSelected
                          ? 'bg-[#7E5A79] dark:bg-[#8E6889] text-white border-transparent shadow-sm'
                          : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.10] dark:text-zinc-200 dark:border-white/10'
                      }`}
                    >
                      <span className="text-xs font-bold">{item.tinyLabel}</span>
                      <span
                        className={`text-[9.5px] font-medium tabular-nums ${
                          isSelected
                            ? 'text-white/85'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {item.deltaPct >= 0 ? '↑' : '↓'}
                        {Math.abs(item.deltaPct).toFixed(0)}%
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* =================================================================
            ROW 2: MASTER-DETAIL CONTAINER WITH "CENTER NOTCHED TAB"
            (Finnova Dark Container Anatomy in Muted Helios Matte Charcoal)
            ================================================================= */}
        <section className="rounded-[28px] border border-zinc-200/70 dark:border-white/[0.08] bg-[#161419] dark:bg-[#141217] text-[#F3EEF2] shadow-[0_24px_60px_rgba(20,18,23,0.28)] overflow-hidden">
          {/* Top Bar + Center Notched Tab Cradle */}
          <div className="relative flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 px-4 sm:px-6 pt-0 pb-4 border-b border-white/[0.08]">
            <div className="pt-4 flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
              <span className="text-sm font-semibold text-white truncate">
                {centerTab === 'all-accounts'
                  ? 'Market Accounts & Revenue Split'
                  : centerTab === 'weekly-matrix'
                    ? `Progress Omset Weekly Matrix (${studioId})`
                    : `CPM Breakdown & Renstra KPI Audit (${studioId})`}
              </span>
              <span className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-[#C99EC2] tabular-nums">
                {record.accounts.length} Akun
              </span>
            </div>

            {/* Center Notched Tab Switcher */}
            <div className="w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar sm:overflow-visible sm:absolute sm:left-1/2 sm:top-0 sm:-translate-x-1/2 rounded-2xl sm:rounded-t-none sm:rounded-b-2xl bg-[#F6F4F7] dark:bg-[#0D0B10] px-2.5 sm:px-3 py-1.5 sm:pb-2 sm:pt-1.5 border sm:border-t-0 border-zinc-200/80 dark:border-white/[0.08] shadow-sm flex sm:inline-flex items-center gap-1 whitespace-nowrap">
              {(
                [
                  {
                    id: 'all-accounts',
                    label: `All Accounts (${record.accounts.length})`,
                  },
                  { id: 'weekly-matrix', label: 'Weekly Matrix' },
                  { id: 'cpm-structure', label: 'CPM & Cost Structure' },
                ] as const
              ).map((t) => {
                const active = centerTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCenterTab(t.id)}
                    className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all whitespace-nowrap ${
                      active
                        ? 'bg-[#845E7D] text-white shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="pt-2 sm:pt-4 flex items-center gap-2">
              <button
                type="button"
                disabled={isPeriodLockedForCurrentUser}
                onClick={() => setShowAddAccount((prev) => !prev)}
                className="rounded-full border border-white/15 bg-white/[0.08] hover:bg-[#845E7D] hover:border-transparent px-3.5 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 disabled:pointer-events-none"
              >
                + Tambah Akun
              </button>
            </div>
          </div>

          {/* Inline Add Account Form when toggled */}
          {accountActionError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 border-b border-rose-500/40 bg-rose-500/15 px-6 py-2.5 text-xs text-rose-200"
            >
              <span className="font-medium">{accountActionError}</span>
              <button
                type="button"
                onClick={() => setAccountActionError(null)}
                className="font-bold opacity-80 hover:opacity-100"
                aria-label="Tutup pesan error akun"
              >
                &times;
              </button>
            </div>
          )}

          {extrasError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-500/40 bg-rose-500/15 px-6 py-2.5 text-xs text-rose-200"
            >
              <span className="font-medium">{extrasError}</span>
              <button
                type="button"
                onClick={handleRetryMonthlyExtras}
                className="rounded-full border border-rose-400/50 bg-rose-500/20 px-3 py-1 text-[11px] font-semibold hover:bg-rose-500/35"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {showAddAccount && !isPeriodLockedForCurrentUser && (
            <form
              onSubmit={(e) => void handleCreateAccount(e)}
              className="border-b border-white/[0.08] bg-white/[0.04] px-6 py-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-4">
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Nama Akun Toko
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: VGen Baru / Shop"
                  value={newAccName}
                  onChange={(e) => setNewAccName(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#1C1920] px-3 py-1.5 text-xs text-white focus:outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Nama Admin / Pengelola
                </label>
                <input
                  type="text"
                  placeholder={`Contoh: ${record.coordinator}`}
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#1C1920] px-3 py-1.5 text-xs text-white focus:outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Platform Market
                </label>
                {isCustomMarketMode ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      required
                      placeholder="Nama Market..."
                      value={customMarketInput}
                      onChange={(e) => setCustomMarketInput(e.target.value)}
                      className="w-full rounded-xl border border-[#845E7D] bg-[#1C1920] px-2.5 py-1.5 text-xs text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setIsCustomMarketMode(false)}
                      className="rounded-full bg-white/10 px-2 py-1 text-xs"
                    >
                      &times;
                    </button>
                  </div>
                ) : (
                  <select
                    value={newAccPlatform}
                    onChange={(e) => {
                      if (e.target.value === '__CUSTOM__') {
                        setIsCustomMarketMode(true);
                      } else {
                        setNewAccPlatform(e.target.value as MarketPlatform);
                      }
                    }}
                    className="w-full rounded-xl border border-white/15 bg-[#1C1920] px-3 py-1.5 text-xs text-white focus:outline-none"
                  >
                    {availableMarkets.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                    <option value="__CUSTOM__">+ Custom Market...</option>
                  </select>
                )}
              </div>
              <div className="sm:col-span-2 flex items-center gap-1.5">
                <button
                  type="submit"
                  disabled={accountActionBusy}
                  className="flex-1 rounded-full bg-[#845E7D] py-1.5 text-xs font-semibold text-white hover:bg-[#9B7093] disabled:opacity-50"
                >
                  {accountActionBusy ? 'Menyimpan...' : 'Simpan'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddAccount(false)}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-xs text-zinc-300"
                >
                  Batal
                </button>
              </div>
            </form>
          )}

          {/* TAB 1: MASTER-DETAIL (40% Accounts List / 60% Layered Detail Panel) */}
          {centerTab === 'all-accounts' && (
            <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* LEFT COLUMN (~40%): Market Accounts List */}
              <div className="lg:col-span-5 space-y-2.5 min-w-0">
                {resolvedAccounts.map((acc) => {
                  const accUsd = getAccountMonthlyUsd(acc);
                  const accIdr = getAccountMonthlyIdr(acc, fxRate);
                  const isFocused = focusedAccount?.id === acc.id;
                  const isTop = topAccountInfo.account?.id === acc.id;

                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => setFocusedAccountId(acc.id)}
                      style={
                        isFocused
                          ? { boxShadow: '0 12px 30px -6px var(--sw-accent-ring)' }
                          : undefined
                      }
                      className={`w-full rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-all border ${
                        isFocused
                          ? 'bg-[#845E7D] text-white border-[#C99EC2]/45'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.06] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                            isFocused
                              ? 'bg-white text-[#845E7D]'
                              : 'bg-white/[0.08] text-[#C99EC2]'
                          }`}
                        >
                          {getPlatformMonogram(acc.platform)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold">
                            {acc.name}
                          </div>
                          <div
                            className={`truncate text-[11px] ${
                              isFocused ? 'text-white/80' : 'text-zinc-400'
                            }`}
                          >
                            {acc.adminName} · {acc.platform}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                            isFocused
                              ? 'bg-white/20 text-white'
                              : isTop
                                ? 'bg-[#7CA982]/20 text-[#7CA982]'
                                : 'bg-white/[0.07] text-zinc-300'
                          }`}
                        >
                          {isTop ? 'Top' : 'Active'}
                        </span>
                        <span className="font-sans text-xs font-bold tabular-nums">
                          {currency === 'IDR'
                            ? formatIDR(accIdr)
                            : formatUSD(accUsd)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* RIGHT COLUMN (~60%): Layered Detail Panel — Top-Aligned, Zero Vertical Void */}
              {focusedAccount && (() => {
                const feeSpec = getPlatformFeeSpec(focusedAccount.platform);
                const grossRefUsd =
                  feeSpec.netMultiplier > 0
                    ? roundUsd(focusedAccountUsd / feeSpec.netMultiplier)
                    : focusedAccountUsd;
                const peakAccountWkUsd = Math.max(
                  1,
                  ...WEEK_LIST.map((wk) => safeNonNegNum(focusedAccount[wk.key]))
                );

                return (
                <div
                  style={{
                    backgroundImage:
                      'linear-gradient(135deg, var(--sw-dark-elevated) 0%, var(--sw-dark-surface) 100%)',
                  }}
                  className="lg:col-span-7 min-w-0 rounded-[24px] border border-[#C99EC2]/25 p-4 sm:p-6 flex flex-col justify-start gap-4 sm:gap-5 shadow-inner"
                >
                  {/* Top Account Details Strip */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <span className="text-[11px] uppercase tracking-wider text-zinc-400">
                        Account Detail · {focusedAccount.platform}
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-xl font-bold text-white tracking-tight">
                          {focusedAccount.name}
                        </h3>
                        <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-white">
                          {focusedAccountSharePct.toFixed(1)}% Share
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <span className="block text-[10.5px] text-zinc-400">
                          PIC Admin / Koordinator
                        </span>
                        <span className="text-xs font-semibold text-white">
                          {(resolvedAccounts.find((a) => a.id === focusedAccount.id)?.adminName ?? focusedAccount.adminName)} · {record.coordinator}
                        </span>
                      </div>
                      <UserAvatar
                        name={(resolvedAccounts.find((a) => a.id === focusedAccount.id)?.adminName ?? focusedAccount.adminName) || record.coordinator}
                        size="md"
                        className="ring-2 ring-white/25"
                      />
                    </div>
                  </div>

                  {/* Middle: 4 Translucent Bento Boxes (W1, W2, W3, W4 — Read-Only Auto-Sync) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold uppercase tracking-wider text-zinc-400">
                        Realisasi Mingguan (W1–W4)
                      </span>
                      <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        Auto-Sync Daily Sheet
                      </span>
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {WEEK_LIST.map((wk) => {
                        const wkValUsd = focusedAccount[wk.key] ?? 0;
                        return (
                          <div
                            key={wk.key}
                            className="rounded-2xl border border-white/15 bg-white/[0.08] p-3.5 flex flex-col justify-between gap-2.5 transition-colors hover:bg-white/[0.12]"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-medium text-zinc-300">
                                {wk.shortLabel}
                              </span>
                              <svg
                                className="h-3.5 w-3.5 text-[#DFC5DB]"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M7 17 17 7" />
                                <path d="M7 7h10v10" />
                              </svg>
                            </div>

                            <div className="space-y-1">
                              <div className="font-sans text-lg font-bold tabular-nums text-white">
                                {formatUSD(wkValUsd)}
                              </div>
                              <p className="text-[10.5px] tabular-nums text-zinc-300/80">
                                {formatIDR(usdToIdr(wkValUsd, fxRate))}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Lower Insight Grid: W1–W4 Progress Bar Chart + Platform Fee Rule / Net IDR Breakdown */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {/* W1–W4 Weekly Progress Bar Chart */}
                    <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                          W1–W4 Progress Chart
                        </span>
                        <span className="text-[10.5px] font-medium tabular-nums text-[#DFC5DB]">
                          {formatUSD(focusedAccountUsd)} total
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {WEEK_LIST.map((wk) => {
                          const wkValUsd = safeNonNegNum(focusedAccount[wk.key]);
                          const barPct =
                            wkValUsd > 0
                              ? Math.max(8, Math.round((wkValUsd / peakAccountWkUsd) * 100))
                              : 0;
                          const shareOfAcc =
                            focusedAccountUsd > 0
                              ? (wkValUsd / focusedAccountUsd) * 100
                              : 0;
                          return (
                            <div key={`bar-${wk.key}`} className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-medium text-zinc-300">
                                  {wk.shortLabel}
                                </span>
                                <span className="tabular-nums text-white font-semibold">
                                  {formatUSD(wkValUsd)}{' '}
                                  <span className="text-[10px] font-normal text-zinc-400">
                                    ({shareOfAcc.toFixed(0)}%)
                                  </span>
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${barPct}%`,
                                    backgroundImage:
                                      'linear-gradient(90deg, var(--sw-accent), var(--sw-chart-primary))',
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Platform Fee Rule & Net IDR Breakdown */}
                    <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-4 flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                          Platform Fee &amp; Net IDR
                        </span>
                        <span className="rounded-full bg-[#845E7D]/35 border border-[#C99EC2]/30 px-2.5 py-0.5 text-[10px] font-semibold text-[#EFE3EC]">
                          {feeSpec.badge}
                        </span>
                      </div>

                      <div className="space-y-1.5 text-[11.5px]">
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-400">Pengakuan Omzet</span>
                          <span className="font-semibold text-white">
                            {feeSpec.recognitionMode === 'on_done'
                              ? 'On-Done (Completed)'
                              : 'Upfront (Direct)'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-400">Est. Gross Client</span>
                          <span className="font-medium tabular-nums text-zinc-200">
                            {formatUSD(grossRefUsd)} ({100 - feeSpec.feePercent}% Net)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-400">Kurs Periode Aktif</span>
                          <span className="font-medium tabular-nums text-zinc-200">
                            {formatIDR(fxRate)} / USD
                          </span>
                        </div>
                        <div className="flex items-center justify-between border-t border-white/10 pt-1.5">
                          <span className="text-zinc-300 font-medium">Net Realisasi IDR</span>
                          <span className="font-bold tabular-nums text-[#7CA982]">
                            {formatIDR(focusedAccountIdr)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Full-Month Activity Breakdown (W1 + W2 + W3 + W4 Aggregate) */}
                  {focusedMonthlyActivity && (
                    <div className="rounded-2xl border border-white/12 bg-white/[0.05] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                          Aktivitas Bulanan Lengkap (W1–W4)
                        </span>
                        <span className="text-[10.5px] font-semibold tabular-nums text-[#DFC5DB]">
                          Queue: {focusedMonthlyActivity.queueCount} &middot;{' '}
                          {formatUSD(focusedMonthlyActivity.potentialQueueUsd)} (
                          {formatIDR(focusedMonthlyActivity.potentialQueueIdr)})
                        </span>
                      </div>

                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
                        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">New Chat</span>
                            <span className="font-bold tabular-nums text-white">
                              {focusedMonthlyActivity.newChat.count}
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-300 truncate">
                            {focusedMonthlyActivity.newChat.items.length > 0
                              ? focusedMonthlyActivity.newChat.items
                                  .slice(0, 2)
                                  .map((it) => `${it.count}× ${it.label}`)
                                  .join(', ')
                              : 'Belum ada chat'}
                          </div>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">New Order</span>
                            <span className="font-bold tabular-nums text-white">
                              {focusedMonthlyActivity.newOrder.count}
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-300 truncate">
                            {focusedMonthlyActivity.newOrder.items.length > 0
                              ? focusedMonthlyActivity.newOrder.items
                                  .slice(0, 2)
                                  .map((it) => `${it.count}× ${it.label}`)
                                  .join(', ')
                              : 'Belum ada order'}
                          </div>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">New Payment</span>
                            <span className="font-bold tabular-nums text-emerald-300">
                              {focusedMonthlyActivity.newPayment.count} &middot;{' '}
                              {formatUSD(focusedMonthlyActivity.newPayment.totalUsd)}
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-300 truncate">
                            {focusedMonthlyActivity.newPayment.items.length > 0
                              ? focusedMonthlyActivity.newPayment.items
                                  .slice(0, 2)
                                  .map((it) => `${it.count}× ${it.label}`)
                                  .join(', ')
                              : 'Belum ada payment'}
                          </div>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">Completed</span>
                            <span className="font-bold tabular-nums text-[#7CA982]">
                              {focusedMonthlyActivity.completed.count} order
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-300 tabular-nums truncate">
                            Earn {formatUSD(focusedMonthlyActivity.completed.earnUsd)}
                            {focusedMonthlyActivity.completed.tipUsd > 0
                              ? ` · Tip ${formatUSD(focusedMonthlyActivity.completed.tipUsd)}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Account-Scoped Footer: Selected Account Total & CPM Coverage Contribution */}
                  <div className="mt-auto border-t border-white/12 pt-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-6">
                      <div>
                        <span className="block text-[10.5px] text-zinc-400">
                          Total Akun ({activeMonth})
                        </span>
                        <span className="text-sm font-bold tabular-nums text-white">
                          {currency === 'IDR'
                            ? formatIDR(focusedAccountIdr)
                            : formatUSD(focusedAccountUsd)}
                        </span>
                      </div>
                      {focusedAccountTargetInfo && (
                        <div data-testid="monthly-account-target-summary">
                          <span className="block text-[10.5px] text-zinc-400">
                            {focusedAccountTargetInfo.accountCount > 1 &&
                            focusedAccountTargetInfo.picName
                              ? `Target PIC · ${focusedAccountTargetInfo.picName} (${focusedAccountTargetInfo.accountCount} akun)`
                              : 'Target Bulanan (Auto-Sync)'}
                          </span>
                          <span className="text-sm font-bold tabular-nums text-[#E7D4E3]">
                            {formatUSD(focusedAccountTargetInfo.targetUsd)}{' '}
                            <span className="text-[11px] font-medium text-zinc-300">
                              (
                              {calculateTargetProgressPct(
                                focusedAccountUsd,
                                focusedAccountTargetInfo.targetUsd
                              )}
                              %)
                            </span>
                            {viewerTier <= 3 && (
                              <Link
                                href="/dashboard/ops/daily"
                                className="ml-2 text-[10.5px] font-semibold text-[#DFC5DA] hover:underline"
                              >
                                Atur &rarr;
                              </Link>
                            )}
                          </span>
                        </div>
                      )}
                      <div>
                        <span className="block text-[10.5px] text-zinc-400">
                          CPM Coverage oleh Akun Ini
                        </span>
                        <span className="text-sm font-bold tabular-nums text-[#E7D4E3]">
                          {studioCpmIdr > 0
                            ? `${((focusedAccountIdr / studioCpmIdr) * 100).toFixed(1)}% dari CPM`
                            : '0%'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10.5px] text-zinc-400">
                          Selisih vs CPM Studio
                        </span>
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            focusedAccountIdr - studioCpmIdr >= 0
                              ? 'text-[#7CA982]'
                              : 'text-[#D48A8A]'
                          }`}
                        >
                          {focusedAccountIdr - studioCpmIdr >= 0 ? '+' : '−'}
                          {formatIDR(Math.abs(focusedAccountIdr - studioCpmIdr))}
                        </span>
                      </div>
                    </div>

                    <Link
                      href="/dashboard/ops/daily"
                      className="inline-flex items-center gap-2 rounded-full bg-white text-[#141217] hover:bg-[#F3EEF2] px-5 py-2.5 text-xs font-bold shadow-md transition-colors"
                    >
                      <span>Inspect Daily Sheet</span>
                      <span>↗</span>
                    </Link>
                  </div>
                </div>
                );
              })()}
            </div>
          )}

          {/* TAB 2: READ-ONLY OPEN-MONTH WEEKLY MATRIX + EDITABLE HISTORICAL OVERRIDES */}
          {centerTab === 'weekly-matrix' && (
            <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-300 font-semibold">
                    W1–W4 Bulan Aktif Auto-Sync Daily Sheet
                  </span>
                  <Link
                    href="/dashboard/ops/daily"
                    className="font-semibold text-[#DFC5DA] hover:underline"
                  >
                    Edit di Daily Sheet &rarr;
                  </Link>
                  {extrasSaveState === 'saving' && (
                    <span className="rounded-full bg-[#845E7D]/25 px-2.5 py-0.5 text-[#DFC5DA] font-semibold">
                      Menyimpan override historis...
                    </span>
                  )}
                  {extrasSaveState === 'saved' && (
                    <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-emerald-300 font-semibold">
                      Override historis tersimpan
                    </span>
                  )}
                </div>
                <div className="md:hidden text-right text-[10px] font-medium text-zinc-400">
                  Geser tabel ke kanan &rarr;
                </div>
              </div>
              <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2 rounded-2xl border border-white/[0.08] bg-white/[0.02]">
                <table className="w-full min-w-[820px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-white/[0.04] text-[11px] font-medium text-zinc-400">
                      <th className="py-3 px-4 min-w-[220px]">
                        Akun, PIC &amp; Market
                      </th>
                      {precedingThreeMonths.map((pm) => (
                        <th key={pm.periodKey} className="py-3 px-3 text-right">
                          {pm.fullMonthName}
                        </th>
                      ))}
                      <th className="py-3 px-3 text-right">W1</th>
                      <th className="py-3 px-3 text-right">W2</th>
                      <th className="py-3 px-3 text-right">W3</th>
                      <th className="py-3 px-3 text-right">W4</th>
                      <th className="py-3 px-4 text-right">
                        Total ({currency})
                      </th>
                      <th className="py-3 px-3 text-right">Share</th>
                      <th className="py-3 px-2 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {resolvedAccounts.map((acc) => {
                      const accActiveTotalUSD = getAccountMonthlyUsd(acc);
                      const sharePct =
                        activeMonthTotalUSD > 0
                          ? (accActiveTotalUSD / activeMonthTotalUSD) * 100
                          : 0;
                      const histMap: Array<{ key: MonthKey; val: number }> =
                        precedingThreeMonths.map((pm) => {
                          const prevAcc = getSafeStudioMonthlyRecord(
                            store,
                            pm.monthKey,
                            studioId
                          ).accounts.find((a) => a.id === acc.id);
                          return {
                            key: pm.monthKey,
                            val: prevAcc ? getAccountMonthlyUsd(prevAcc) : 0,
                          };
                        });

                      return (
                        <tr
                          key={acc.id}
                          className="hover:bg-white/[0.04] transition-colors"
                        >
                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              disabled={isPeriodLockedForCurrentUser}
                              value={acc.name}
                              onChange={(e) => {
                                if (isPeriodLockedForCurrentUser) return;
                                updateStudioAccountMeta(studioId, acc.id, {
                                  accountName: e.target.value,
                                });
                              }}
                              onBlur={(e) => {
                                void commitInlineAccountMeta(acc.id, {
                                  name: e.target.value.trim() || acc.name,
                                });
                                void flushPendingSupabaseSync();
                              }}
                              className="w-full bg-transparent font-semibold text-white text-xs focus:bg-white/10 rounded px-1.5 py-0.5 focus:outline-none disabled:opacity-60"
                            />
                            <div className="flex items-center justify-between gap-2 px-1.5 mt-0.5">
                              <input
                                type="text"
                                disabled={isPeriodLockedForCurrentUser}
                                value={acc.adminName}
                                onChange={(e) => {
                                  if (isPeriodLockedForCurrentUser) return;
                                  updateStudioAccountMeta(studioId, acc.id, {
                                    adminName: e.target.value,
                                  });
                                }}
                                onBlur={() => void flushPendingSupabaseSync()}
                                className="w-full bg-transparent text-[11px] text-zinc-400 focus:text-white focus:outline-none disabled:opacity-60"
                              />
                              {customEditAccId === acc.id &&
                              !isPeriodLockedForCurrentUser ? (
                                <input
                                  type="text"
                                  value={acc.platform}
                                  onChange={(e) => {
                                    if (isPeriodLockedForCurrentUser) return;
                                    updateStudioAccountMeta(studioId, acc.id, {
                                      marketPlatform: e.target.value,
                                    });
                                  }}
                                  onBlur={(e) => {
                                    setCustomEditAccId(null);
                                    const nextPlat =
                                      e.target.value.trim() || acc.platform;
                                    if (nextPlat) {
                                      addCustomMarketPlatform(studioId, nextPlat);
                                      const nextCustom = sanitizeCustomPlatformsList([
                                        ...(store.customMarketsByStudio?.[studioId] ??
                                          []),
                                        nextPlat,
                                      ]);
                                      scheduleMonthlyExtrasSave(
                                        { customPlatforms: nextCustom },
                                        true
                                      );
                                      void commitInlineAccountMeta(acc.id, {
                                        platform: nextPlat,
                                      });
                                    }
                                    void flushPendingSupabaseSync();
                                  }}
                                  autoFocus
                                  className="w-20 rounded bg-[#1C1920] border border-[#845E7D] px-1.5 py-0.5 text-[10px] text-white"
                                />
                              ) : (
                                <select
                                  disabled={isPeriodLockedForCurrentUser}
                                  value={
                                    availableMarkets.includes(acc.platform)
                                      ? acc.platform
                                      : '__CUSTOM__'
                                  }
                                  onChange={(e) => {
                                    if (isPeriodLockedForCurrentUser) return;
                                    if (e.target.value === '__CUSTOM__') {
                                      setCustomEditAccId(acc.id);
                                    } else {
                                      const nextPlat = e.target.value;
                                      updateStudioAccountMeta(studioId, acc.id, {
                                        marketPlatform: nextPlat,
                                      });
                                      void commitInlineAccountMeta(acc.id, {
                                        platform: nextPlat,
                                      });
                                    }
                                  }}
                                  className="rounded border border-white/10 bg-[#1C1920] px-1.5 py-0.5 text-[10px] text-zinc-200 focus:outline-none disabled:opacity-60"
                                >
                                  {availableMarkets.map((m) => (
                                    <option key={m} value={m}>
                                      {m}
                                    </option>
                                  ))}
                                  <option value="__CUSTOM__">+ Custom...</option>
                                </select>
                              )}
                            </div>
                          </td>
                          {histMap.map((hm) => (
                            <td
                              key={hm.key}
                              className="py-2 px-2 text-right tabular-nums"
                            >
                              <input
                                type="number"
                                step="any"
                                disabled={isPeriodLockedForCurrentUser}
                                value={hm.val}
                                onChange={(e) =>
                                  handleUpdateHistoricalAccountMonth(
                                    hm.key,
                                    acc.id,
                                    safeNonNegNum(e.target.value)
                                  )
                                }
                                onBlur={() => {
                                  scheduleMonthlyExtrasSave(
                                    {
                                      patch: {
                                        monthlyHistoricalOverrides:
                                          historicalOverridesRef.current,
                                      },
                                    },
                                    true
                                  );
                                  void flushPendingSupabaseSync();
                                }}
                                className="w-16 rounded bg-transparent text-right text-xs tabular-nums text-zinc-300 focus:bg-white/10 px-1 py-1 focus:outline-none disabled:opacity-60"
                              />
                            </td>
                          ))}
                          {WEEK_LIST.map((wItem) => {
                            const wkVal = acc[wItem.key] ?? 0;
                            return (
                              <td
                                key={wItem.key}
                                className="py-2 px-3 text-right tabular-nums text-xs font-medium text-white"
                              >
                                {wkVal > 0 ? formatUSD(wkVal) : '—'}
                              </td>
                            );
                          })}
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-white">
                            {currency === 'IDR'
                              ? formatIDR(getAccountMonthlyIdr(acc, fxRate))
                              : formatUSD(accActiveTotalUSD)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-zinc-400">
                            {sharePct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2 text-center">
                            {record.accounts.length > 1 && (
                              <button
                                type="button"
                                disabled={isPeriodLockedForCurrentUser || accountActionBusy}
                                onClick={() => void handleRemoveAccount(acc.id)}
                                className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:text-rose-400 disabled:opacity-30 disabled:pointer-events-none"
                              >
                                &times;
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-white/15 bg-white/[0.04] text-xs font-semibold">
                      <td className="py-3.5 px-4 text-white">Total</td>
                      {precedingThreeMonths.map((pm) => (
                        <td
                          key={`total-${pm.periodKey}`}
                          className="py-3.5 px-3 text-right tabular-nums text-zinc-300"
                        >
                          {formatDisplay(
                            getStudioMonthlyUsd(
                              getSafeStudioMonthlyRecord(
                                store,
                                pm.monthKey,
                                studioId
                              )
                            )
                          )}
                        </td>
                      ))}
                      <td className="py-3.5 px-3 text-right tabular-nums text-zinc-300">
                        {formatDisplay(weeklyTotalsUSD.w1)}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-zinc-300">
                        {formatDisplay(weeklyTotalsUSD.w2)}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-zinc-300">
                        {formatDisplay(weeklyTotalsUSD.w3)}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-zinc-300">
                        {formatDisplay(weeklyTotalsUSD.w4)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold tabular-nums text-white">
                        {currency === 'IDR'
                          ? formatIDR(activeMonthTotalIDR)
                          : formatUSD(activeMonthTotalUSD)}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-zinc-300">
                        100%
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: CPM & COST STRUCTURE + 4-PILLAR RENSTRA KPI */}
          {centerTab === 'cpm-structure' && (
            <div className="p-4 sm:p-6 space-y-6">
              {/* CPM Breakdown by FF Category */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {record.expenseGroups.map((grp) => {
                  const sub = calculateStudioFFSummary(
                    grp.items,
                    []
                  ).totalCpmIdr;
                  const paid = grp.items.filter((i) => i.is_paid).length;
                  return (
                    <div
                      key={grp.id}
                      className="rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white truncate">
                          {grp.title}
                        </span>
                        <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] text-zinc-300">
                          {paid}/{grp.items.length} Paid
                        </span>
                      </div>
                      <div className="text-lg font-bold tabular-nums text-[#C99EC2]">
                        {formatIDR(sub)}
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        {studioCpmIdr > 0
                          ? `${((sub / studioCpmIdr) * 100).toFixed(1)}% dari total CPM studio`
                          : '0%'}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Renstra / KPI 4-Pillar Audit */}
              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    Renstra / KPI 4-Pillar ({studioId})
                  </h3>
                  <div className="flex items-center gap-2">
                    <select
                      value={targetAccountForKpi?.id ?? ''}
                      onChange={(e) =>
                        setSelectedAccountIdForKpi(e.target.value)
                      }
                      aria-label="Akun KPI"
                      className="h-8 rounded-full border border-white/15 bg-[#1C1920] px-3 text-xs text-white focus:outline-none"
                    >
                      {record.accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({acc.platform})
                        </option>
                      ))}
                    </select>
                    <span className="rounded-full bg-[#845E7D]/25 px-3 py-1 text-xs font-semibold tabular-nums text-[#E7D4E3]">
                      {kpiCompletionStats.completed}/{kpiCompletionStats.total}{' '}
                      ({kpiCompletionStats.pct.toFixed(0)}%)
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {PILLARS.map((pillar) => {
                    const items = (
                      targetAccountForKpi?.kpiChecklist ?? []
                    ).filter((i) => i.category === pillar);
                    const doneCount = items.filter((i) => i.completed).length;
                    return (
                      <div
                        key={pillar}
                        className="rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 flex flex-col justify-between space-y-3"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                            <span className="text-xs font-semibold text-white">
                              {pillar}
                            </span>
                            <span className="text-[11px] font-semibold tabular-nums text-[#C99EC2]">
                              {doneCount}/{items.length}
                            </span>
                          </div>
                          <div className="space-y-2">
                            {items.map((item) => (
                              <div
                                key={item.id}
                                className="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-2 group"
                              >
                                <button
                                  type="button"
                                  disabled={isPeriodLockedForCurrentUser}
                                  onClick={() => handleToggleKpi(item.id)}
                                  className={`mt-0.5 w-4 h-4 shrink-0 rounded text-[10px] font-bold flex items-center justify-center disabled:opacity-60 ${
                                    item.completed
                                      ? 'bg-[#845E7D] text-white'
                                      : 'border border-white/25 text-transparent'
                                  }`}
                                >
                                  ✓
                                </button>
                                <input
                                  type="text"
                                  disabled={isPeriodLockedForCurrentUser}
                                  value={item.title}
                                  onChange={(e) =>
                                    handleUpdateKpiTitle(item.id, e.target.value)
                                  }
                                  onBlur={() => void flushPendingSupabaseSync()}
                                  className="w-full bg-transparent text-xs text-zinc-200 focus:outline-none disabled:opacity-60"
                                />
                                <button
                                  type="button"
                                  disabled={isPeriodLockedForCurrentUser}
                                  onClick={() => handleRemoveKpi(item.id)}
                                  className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-400 text-xs disabled:hidden"
                                >
                                  &times;
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-2 border-t border-white/[0.06]">
                          <input
                            type="text"
                            disabled={isPeriodLockedForCurrentUser}
                            placeholder={`+ Target ${pillar}...`}
                            value={newKpiText[pillar]}
                            onChange={(e) =>
                              setNewKpiText((prev) => ({
                                ...prev,
                                [pillar]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddKpi(pillar);
                              }
                            }}
                            className="w-full rounded-xl border border-white/10 bg-[#1C1920] px-2.5 py-1 text-xs text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-50"
                          />
                          <button
                            type="button"
                            disabled={isPeriodLockedForCurrentUser}
                            onClick={() => handleAddKpi(pillar)}
                            className="rounded-xl bg-[#845E7D] px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40 disabled:pointer-events-none"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* =================================================================
            REKAP LEMPAR KERJAAN (GABUNGAN STUDIO — ALL MARKET ACCOUNTS)
            ================================================================= */}
        <section className="sw-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.08] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Rekap Lempar Kerjaan (Gabungan Studio)
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Konsolidasi seluruh akun marketplace {studioId} pada periode {activeMonth}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-[#845E7D]/15 border border-[#845E7D]/30 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#C99EC2] tabular-nums">
                {studioOutsourceSummary.totalCount} Brief ·{' '}
                {formatIDR(studioOutsourceSummary.totalDealIDR)}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                  studioOutsourceSummary.overBudgetCount > 0
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-300'
                    : 'bg-[#5E9E7E]/15 border-[#5E9E7E]/30 text-[#4E7A56] dark:text-[#7CA982]'
                }`}
              >
                {studioOutsourceSummary.overBudgetCount > 0
                  ? `${studioOutsourceSummary.overBudgetCount} Over Budget (>30%)`
                  : 'Guardrail 30% Aman'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-2xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
              <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400 block">
                Total Deal Outsource
              </span>
              <span className="text-base font-bold tabular-nums text-zinc-900 dark:text-white">
                {formatIDR(studioOutsourceSummary.totalDealIDR)}
              </span>
              <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                {studioOutsourceSummary.totalCount} proyek tersebar di{' '}
                {outsourceByAccountBreakdown.length} akun
              </span>
            </div>

            <div className="rounded-2xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
              <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400 block">
                Sudah Transfer (Paid)
              </span>
              <span className="text-base font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                {formatIDR(studioOutsourceSummary.transferSplit.transferredIDR)}
              </span>
              <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                {studioOutsourceSummary.transferSplit.transferredCount} brief lunas
              </span>
            </div>

            <div className="rounded-2xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
              <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400 block">
                Belum Transfer (Unpaid)
              </span>
              <span className="text-base font-bold tabular-nums text-[#8A6544] dark:text-[#D4B499]">
                {formatIDR(studioOutsourceSummary.transferSplit.belumTransferIDR)}
              </span>
              <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                {studioOutsourceSummary.transferSplit.belumTransferCount} brief antre
              </span>
            </div>

            <div className="rounded-2xl border border-zinc-200/70 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] p-3.5">
              <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400 block">
                Split Dalam vs Luar
              </span>
              <span className="text-base font-bold tabular-nums text-zinc-900 dark:text-white">
                {studioOutsourceSummary.dalamVsLuar.dalamPct}% /{' '}
                {studioOutsourceSummary.dalamVsLuar.luarPct}%
              </span>
              <span className="block text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                Dalam ({studioOutsourceSummary.dalamVsLuar.dalamCount}) · Luar (
                {studioOutsourceSummary.dalamVsLuar.luarCount})
              </span>
            </div>
          </div>

          {outsourceByAccountBreakdown.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300/70 dark:border-white/10 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Belum ada brief Lempar Kerjaan di studio {studioId} untuk periode{' '}
              {activeMonth}.
            </div>
          ) : (
            <div className="w-full overflow-x-auto sw-table-scroll">
              <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-200/60 dark:border-white/[0.08] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 px-3">Akun Marketplace</th>
                    <th className="py-2.5 px-3 text-center">Brief</th>
                    <th className="py-2.5 px-3 text-right">Total Deal Fee</th>
                    <th className="py-2.5 px-3 text-right">Paid</th>
                    <th className="py-2.5 px-3 text-right">Unpaid</th>
                    <th className="py-2.5 px-3 text-center">Dalam / Luar</th>
                    <th className="py-2.5 px-3 text-right">Guardrail 30%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {outsourceByAccountBreakdown.map((acc) => (
                    <tr
                      key={acc.accountName}
                      className="hover:bg-white/60 dark:hover:bg-white/[0.03] transition-colors"
                    >
                      <td className="py-2.5 px-3 font-semibold text-zinc-900 dark:text-white">
                        {acc.accountName}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums">
                        {acc.briefCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                        {formatIDR(acc.totalDealIDR)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                        {formatIDR(acc.paidIDR)} ({acc.paidCount})
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#8A6544] dark:text-[#D4B499]">
                        {formatIDR(acc.unpaidIDR)} ({acc.unpaidCount})
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums">
                        {acc.dalamCount} Dalam · {acc.luarCount} Luar
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            acc.overBudgetCount > 0
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                          }`}
                        >
                          {acc.overBudgetCount > 0
                            ? `${acc.overBudgetCount} Over`
                            : 'Aman'}
                        </span>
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
