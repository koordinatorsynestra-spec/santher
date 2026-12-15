'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatEcosystemUnitSummary,
  formatIDR,
  formatUSD,
  getAccountMonthlyUsd,
  getSafeStudioMonthlyRecord,
  getStudioMonthlyUsd,
  getStudioVerifiedEquity,
  getStudioWeeklyUsd,
  safeIDR,
  safeUSD,
  STUDIO_LIST,
  useWorkspaceStore,
  WEEK_LIST,
  type MarketPlatform,
  type MonthKey,
  type StudioAccount,
  type StudioId,
  type WeekKey,
} from '@/lib/workspace-store';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import {
  fetchJsonCached,
  getCachedJson,
} from '@/lib/client-fetch-cache';
import { buildLeaderboardExportSlides } from '@/lib/executive-report-engine';
import { normalizePlatformDisplay, usdToIdr } from '@/lib/finance-engine';
import {
  buildHrAvatarLookupMap,
  resolveHrAvatarUrlForName,
  type HrAvatarLookupEntry,
} from '@/lib/hr-roster-utils';
import {
  getRollingFiveMonthKeys,
  monthLabelToRollingPeriodKey,
  periodKeyToFullLabel,
  periodKeyToShortLabel,
} from '@/lib/monthly-deck-templates';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import {
  getCurrentWibDateParts,
  getNextPeriodKey,
  getPreviousPeriodKeyFromKey,
} from '@/lib/period-utils';
import {
  filterActiveStudios,
  getActiveStudioIds,
} from '@/lib/studio-archive-guard';

interface LeaderboardHrMembersPayload {
  ok?: boolean;
  members?: HrAvatarLookupEntry[];
}

type PeriodMode = 'weekly' | 'monthly' | 'yearly';

const CORE_PLATFORMS: readonly MarketPlatform[] = [
  'VGen',
  'Website',
  'Fiverr',
  'LTK',
  'Etsy',
  'Ko-fi',
  'Lain-lain',
];

const STUDIO_MILESTONES: Record<
  StudioId,
  {
    athWeekly: { usd: number; label: string };
    atlWeekly: { usd: number; label: string };
    athMonthly: { usd: number; label: string };
    atlMonthly: { usd: number; label: string };
  }
> = {
  Synestra: {
    athWeekly: { usd: 0, label: '-' },
    atlWeekly: { usd: 0, label: '-' },
    athMonthly: { usd: 0, label: '-' },
    atlMonthly: { usd: 0, label: '-' },
  },
  Imajiro: {
    athWeekly: { usd: 0, label: '-' },
    atlWeekly: { usd: 0, label: '-' },
    athMonthly: { usd: 0, label: '-' },
    atlMonthly: { usd: 0, label: '-' },
  },
  Clove: {
    athWeekly: { usd: 0, label: '-' },
    atlWeekly: { usd: 0, label: '-' },
    athMonthly: { usd: 0, label: '-' },
    atlMonthly: { usd: 0, label: '-' },
  },
  Graviora: {
    athWeekly: { usd: 0, label: '-' },
    atlWeekly: { usd: 0, label: '-' },
    athMonthly: { usd: 0, label: '-' },
    atlMonthly: { usd: 0, label: '-' },
  },
};

interface ComputedStudioStanding {
  studioId: StudioId;
  studioName: string;
  coordinator: string;
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  monthlyUsd: number;
  periodRevenueUsd: number;
  periodRevenueIdr: number;
  cashEquityIdr: number;
  platforms: MarketPlatform[];
  accounts: StudioAccount[];
  ath: { usd: number; label: string };
  atl: { usd: number; label: string };
}

const GLASS_CARD =
  'sw-card p-5';

function cleanAccountName(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '-';
  const slashParen = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (slashParen?.[1]?.trim()) {
    return slashParen[1].trim();
  }
  const beforeSlash = trimmed.split('/')[0]?.trim();
  return beforeSlash || trimmed;
}

export default function LeaderboardPage() {
  const {
    store,
    hydrated,
    hasLoadedLiveCore,
    monthlyPeriods,
    activePeriodKey,
    updateStore,
    switchActivePeriod,
    isTier1Super,
    allowedStudioIds,
  } = useWorkspaceStore();

  // All roles (including Tier 1) aggregate ONLY active non-archived studios.
  const activeEcosystemStudios = useMemo<StudioId[]>(
    () => getActiveStudioIds(store.studioProfiles, STUDIO_LIST),
    [store.studioProfiles]
  );

  const visibleStudios = useMemo<StudioId[]>(() => {
    if (isTier1Super) return activeEcosystemStudios;
    return allowedStudioIds.length > 0
      ? allowedStudioIds
      : filterActiveStudios(
          [store.activeStudio].filter(Boolean) as StudioId[],
          store.studioProfiles
        );
  }, [
    isTier1Super,
    activeEcosystemStudios,
    allowedStudioIds,
    store.activeStudio,
    store.studioProfiles,
  ]);

  const activeMonth = store.activeMonth;
  const activeWeek = store.activeWeek;
  const fxRate = store.fxRate;

  const resolvedActivePeriodKey = useMemo(
    () => monthLabelToRollingPeriodKey(activePeriodKey || activeMonth),
    [activePeriodKey, activeMonth]
  );

  const availablePeriodKeys = useMemo(() => {
    const set = new Set<string>();
    for (const p of monthlyPeriods ?? []) {
      const pk = (p.period_key ?? '').trim();
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(pk)) set.add(pk);
    }
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(resolvedActivePeriodKey)) {
      set.add(resolvedActivePeriodKey);
    }
    if (set.size === 0) {
      set.add('2026-10');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [monthlyPeriods, resolvedActivePeriodKey]);

  const availableYears = useMemo(() => {
    const currentWibYear = getCurrentWibDateParts().year;
    let maxYear = Math.max(2027, currentWibYear + 1);
    for (const pk of availablePeriodKeys) {
      const yr = Number(pk.slice(0, 4));
      if (Number.isInteger(yr) && yr > maxYear) {
        maxYear = yr;
      }
    }
    const years: string[] = [];
    for (let yr = maxYear; yr >= 2025; yr -= 1) {
      years.push(String(yr));
    }
    return years;
  }, [availablePeriodKeys]);

  const [mode, setMode] = useState<PeriodMode>('monthly');
  const [selectedYear, setSelectedYear] = useState<string>(
    () => resolvedActivePeriodKey.slice(0, 4) || String(getCurrentWibDateParts().year)
  );
  const [drillDownStudioId, setDrillDownStudioId] = useState<StudioId | null>(
    null
  );
  const [selectedMarket, setSelectedMarket] = useState<string | null>(null);
  const [liveHrMembers, setLiveHrMembers] = useState<HrAvatarLookupEntry[]>(
    () =>
      getCachedJson<LeaderboardHrMembersPayload>('/api/hr/members')?.members ??
      []
  );

  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    fetchJsonCached<LeaderboardHrMembersPayload>('/api/hr/members', {
      ttlMs: 60_000,
    })
      .then((res) => {
        if (active && Array.isArray(res?.members)) {
          setLiveHrMembers(res.members);
        }
      })
      .catch(() => {
        // Non-fatal fallback to store avatar resolution
      });
    return () => {
      active = false;
    };
  }, [hydrated]);

  const hrAvatarMap = useMemo(
    () => buildHrAvatarLookupMap(liveHrMembers),
    [liveHrMembers]
  );

  const yearlyMonthKeys = useMemo(() => {
    return (Object.keys(store.records ?? {}) as MonthKey[]).filter(
      (mLabel) =>
        monthLabelToRollingPeriodKey(mLabel).slice(0, 4) === selectedYear
    );
  }, [store.records, selectedYear]);

  function handlePrevPeriod() {
    if (mode === 'weekly') {
      const idx = WEEK_LIST.findIndex((w) => w.key === activeWeek);
      const nextIdx = (idx - 1 + WEEK_LIST.length) % WEEK_LIST.length;
      updateStore((prev) => ({
        ...prev,
        activeWeek: WEEK_LIST[nextIdx].key,
      }));
    } else if (mode === 'monthly') {
      const idx = availablePeriodKeys.indexOf(resolvedActivePeriodKey);
      const targetKey =
        idx > 0
          ? availablePeriodKeys[idx - 1]
          : getPreviousPeriodKeyFromKey(resolvedActivePeriodKey);
      void switchActivePeriod(targetKey);
    } else {
      setSelectedYear((prev) => {
        const idx = availableYears.indexOf(prev);
        if (idx === -1) return availableYears[0] ?? '2026';
        return availableYears[(idx + 1) % availableYears.length] ?? prev;
      });
    }
  }

  function handleNextPeriod() {
    if (mode === 'weekly') {
      const idx = WEEK_LIST.findIndex((w) => w.key === activeWeek);
      const nextIdx = (idx + 1) % WEEK_LIST.length;
      updateStore((prev) => ({
        ...prev,
        activeWeek: WEEK_LIST[nextIdx].key,
      }));
    } else if (mode === 'monthly') {
      const idx = availablePeriodKeys.indexOf(resolvedActivePeriodKey);
      const targetKey =
        idx >= 0 && idx < availablePeriodKeys.length - 1
          ? availablePeriodKeys[idx + 1]
          : getNextPeriodKey(resolvedActivePeriodKey);
      void switchActivePeriod(targetKey);
    } else {
      setSelectedYear((prev) => {
        const idx = availableYears.indexOf(prev);
        if (idx === -1) return availableYears[0] ?? '2026';
        return (
          availableYears[(idx - 1 + availableYears.length) % availableYears.length] ??
          prev
        );
      });
    }
  }

  const standings: ComputedStudioStanding[] = useMemo(() => {
    const fallbackYearFactor = selectedYear === '2025' ? 10 : 12;

    const list: ComputedStudioStanding[] = visibleStudios.map((studioId) => {
      const rec = getSafeStudioMonthlyRecord(store, activeMonth, studioId);
      const w1Usd = getStudioWeeklyUsd(rec, 'w1');
      const w2Usd = getStudioWeeklyUsd(rec, 'w2');
      const w3Usd = getStudioWeeklyUsd(rec, 'w3');
      const w4Usd = getStudioWeeklyUsd(rec, 'w4');
      const monthlyUsd = getStudioMonthlyUsd(rec);
      const verifiedEquity = getStudioVerifiedEquity(
        store.equityItemsByStudio[studioId] ?? []
      );
      const cashEquityIdr = verifiedEquity.verifiedNetIDR;

      let periodRevenueUsd = monthlyUsd;
      if (mode === 'weekly') {
        periodRevenueUsd = getStudioWeeklyUsd(rec, activeWeek);
      } else if (mode === 'yearly') {
        if (yearlyMonthKeys.length > 0) {
          const yearSum = yearlyMonthKeys.reduce(
            (sum, m) =>
              safeUSD(
                sum +
                  getStudioMonthlyUsd(
                    getSafeStudioMonthlyRecord(store, m, studioId)
                  )
              ),
            0
          );
          const annualizationFactor =
            yearlyMonthKeys.length >= 12 ? 1 : 12 / yearlyMonthKeys.length;
          periodRevenueUsd = safeUSD(yearSum * annualizationFactor);
        } else {
          periodRevenueUsd = safeUSD(monthlyUsd * fallbackYearFactor);
        }
      }

      const periodRevenueIdr = usdToIdr(periodRevenueUsd, fxRate);
      const uniquePlatforms = Array.from(
        new Set(rec.accounts.map((a) => normalizePlatformDisplay(a.platform)))
      );

      const ms = STUDIO_MILESTONES[studioId];
      const baseAth = mode === 'weekly' ? ms.athWeekly : ms.athMonthly;
      const baseAtl = mode === 'weekly' ? ms.atlWeekly : ms.atlMonthly;

      const effectiveAthUsd = Math.max(baseAth.usd, periodRevenueUsd);
      const effectiveAtlUsd =
        periodRevenueUsd > 0
          ? Math.min(baseAtl.usd, periodRevenueUsd)
          : baseAtl.usd;

      const liveProfile = resolveStudioDisplayProfile(
        store.studioProfiles,
        studioId
      );
      const studioName = (liveProfile?.name ?? '').trim() || studioId;
      const coordinator = resolveLiveStudioCoordinator({
        studioId,
        adminCoordinator: liveProfile?.coordinator,
        studioProfiles: store.studioProfiles,
        fallbackCoordinator: rec.coordinator,
      });

      return {
        studioId,
        studioName,
        coordinator,
        w1Usd,
        w2Usd,
        w3Usd,
        w4Usd,
        monthlyUsd,
        periodRevenueUsd,
        periodRevenueIdr,
        cashEquityIdr,
        platforms: uniquePlatforms,
        accounts: rec.accounts,
        ath: {
          usd: effectiveAthUsd,
          label:
            effectiveAthUsd > baseAth.usd ? activeMonth : baseAth.label,
        },
        atl: {
          usd: effectiveAtlUsd,
          label: baseAtl.label,
        },
      };
    });

    return list.sort((a, b) => b.periodRevenueUsd - a.periodRevenueUsd);
  }, [
    store.records,
    store.equityItemsByStudio,
    store.studioProfiles,
    activeMonth,
    activeWeek,
    fxRate,
    mode,
    selectedYear,
    yearlyMonthKeys,
    visibleStudios,
  ]);

  const topAccountInfo = useMemo(() => {
    let best: {
      accountName: string;
      studioId: StudioId;
      platform: MarketPlatform;
      handle: string;
      usd: number;
    } | null = null;

    const yearFactor = selectedYear === '2025' ? 10 : 12;

    for (const st of standings) {
      for (const acc of st.accounts) {
        const val =
          mode === 'weekly'
            ? safeUSD(acc[activeWeek])
            : mode === 'monthly'
              ? getAccountMonthlyUsd(acc)
              : safeUSD(getAccountMonthlyUsd(acc) * yearFactor);

        if (!best || val > best.usd) {
          best = {
            accountName: cleanAccountName(acc.name),
            studioId: st.studioId,
            platform: normalizePlatformDisplay(acc.platform),
            handle: acc.handle,
            usd: val,
          };
        }
      }
    }

    return best;
  }, [standings, mode, activeWeek, selectedYear]);

  const totalGlobalRevenueUsd = useMemo(
    () =>
      safeUSD(
        standings.reduce((sum, s) => safeUSD(sum + s.periodRevenueUsd), 0)
      ),
    [standings]
  );
  const totalGlobalRevenueIdr = safeIDR(totalGlobalRevenueUsd * fxRate);

  const platformBreakdowns = useMemo(() => {
    const yearFactor = selectedYear === '2025' ? 10 : 12;
    const map: Record<string, { usd: number; accountCount: number }> = {
      VGen: { usd: 0, accountCount: 0 },
      Website: { usd: 0, accountCount: 0 },
      Fiverr: { usd: 0, accountCount: 0 },
      LTK: { usd: 0, accountCount: 0 },
      Etsy: { usd: 0, accountCount: 0 },
      'Ko-fi': { usd: 0, accountCount: 0 },
      'Lain-lain': { usd: 0, accountCount: 0 },
    };

    for (const st of standings) {
      for (const acc of st.accounts) {
        const plat = normalizePlatformDisplay(acc.platform || 'VGen');
        if (!map[plat]) {
          map[plat] = { usd: 0, accountCount: 0 };
        }
        const val =
          mode === 'weekly'
            ? safeUSD(acc[activeWeek])
            : mode === 'monthly'
              ? getAccountMonthlyUsd(acc)
              : safeUSD(getAccountMonthlyUsd(acc) * yearFactor);
        map[plat].usd = safeUSD(map[plat].usd + val);
        map[plat].accountCount += 1;
      }
    }

    const allPlatforms = Array.from(
      new Set([...CORE_PLATFORMS, ...Object.keys(map)])
    );

    return allPlatforms.map((platform) => {
      const entry = map[platform] ?? { usd: 0, accountCount: 0 };
      const usd = entry.usd;
      const sharePct =
        totalGlobalRevenueUsd > 0
          ? safeUSD((usd / totalGlobalRevenueUsd) * 100)
          : 0;
      return {
        platform,
        usd,
        idr: safeIDR(usd * fxRate),
        accountCount: entry.accountCount,
        sharePct,
      };
    });
  }, [standings, mode, activeWeek, selectedYear, totalGlobalRevenueUsd, fxRate]);

  const chartData = useMemo(
    () =>
      standings.map((s) => ({
        name: s.studioName,
        fullName: s.studioName,
        omsetUsd: s.periodRevenueUsd,
      })),
    [standings]
  );

  const drillDownStanding = useMemo(
    () => standings.find((s) => s.studioId === drillDownStudioId) ?? null,
    [standings, drillDownStudioId]
  );

  const selectedMarketRanking = useMemo(() => {
    if (!selectedMarket) return null;
    const yearFactor = selectedYear === '2025' ? 10 : 12;
    const rows: Array<{
      id: string;
      accountName: string;
      studioId: StudioId;
      studioName: string;
      usd: number;
    }> = [];

    for (const st of standings) {
      for (const acc of st.accounts) {
        const plat = normalizePlatformDisplay(acc.platform || 'VGen');
        if (plat !== selectedMarket) continue;
        const val =
          mode === 'weekly'
            ? safeUSD(acc[activeWeek])
            : mode === 'monthly'
              ? getAccountMonthlyUsd(acc)
              : safeUSD(getAccountMonthlyUsd(acc) * yearFactor);
        rows.push({
          id: `${st.studioId}-${acc.id}`,
          accountName: cleanAccountName(acc.name),
          studioId: st.studioId,
          studioName: st.studioName,
          usd: val,
        });
      }
    }

    rows.sort((a, b) => b.usd - a.usd);
    const totalMarketUsd = safeUSD(rows.reduce((s, r) => safeUSD(s + r.usd), 0));

    return {
      market: selectedMarket,
      totalUsd: totalMarketUsd,
      rows: rows.map((r, idx) => ({
        ...r,
        rank: idx + 1,
        sharePct: totalMarketUsd > 0 ? safeUSD((r.usd / totalMarketUsd) * 100) : 0,
      })),
    };
  }, [selectedMarket, standings, mode, activeWeek, selectedYear]);

  const topStudio = standings[0];
  const activeWeekLabel =
    WEEK_LIST.find((w) => w.key === activeWeek)?.label ?? 'Week 1';
  const periodLabel =
    mode === 'weekly'
      ? `${activeWeekLabel} · ${activeMonth}`
      : mode === 'monthly'
        ? activeMonth
        : `FY ${selectedYear}`;

  const exportCsvRows = useMemo(
    () => [
      ...standings.map((r, idx) => ({
        Rank: idx + 1,
        Studio: r.studioName,
        Koordinator: r.coordinator,
        Period: periodLabel,
        W1_USD: r.w1Usd,
        W2_USD: r.w2Usd,
        W3_USD: r.w3Usd,
        W4_USD: r.w4Usd,
        Total_USD: r.periodRevenueUsd,
        Total_IDR: r.periodRevenueIdr,
      })),
      {
        Rank: 0,
        Studio: `TOTAL (${standings.length} Studio)`,
        Koordinator: 'Consolidated',
        Period: periodLabel,
        W1_USD: safeUSD(standings.reduce((s, r) => s + r.w1Usd, 0)),
        W2_USD: safeUSD(standings.reduce((s, r) => s + r.w2Usd, 0)),
        W3_USD: safeUSD(standings.reduce((s, r) => s + r.w3Usd, 0)),
        W4_USD: safeUSD(standings.reduce((s, r) => s + r.w4Usd, 0)),
        Total_USD: totalGlobalRevenueUsd,
        Total_IDR: totalGlobalRevenueIdr,
      },
    ],
    [standings, periodLabel, totalGlobalRevenueUsd, totalGlobalRevenueIdr]
  );

  const exportDocSections = useMemo(
    () => [
      {
        heading: `Omset Studio & Project — ${periodLabel}`,
        metrics: [
          {
            label: 'Global Revenue',
            value: `${formatUSD(totalGlobalRevenueUsd)} (${formatIDR(totalGlobalRevenueIdr)})`,
          },
          {
            label: 'Top Studio',
            value: `${topStudio?.studioName ?? '-'} (${formatUSD(topStudio?.periodRevenueUsd ?? 0)})`,
          },
          {
            label: 'Top Market Account',
            value: `${topAccountInfo?.accountName ?? '-'} (${formatUSD(topAccountInfo?.usd ?? 0)})`,
          },
        ],
        tableHeaders: [
          'Rank',
          'Studio',
          'Koordinator',
          'W1 ($)',
          'W2 ($)',
          'W3 ($)',
          'W4 ($)',
          'Total (USD)',
          'Total (IDR)',
        ],
        tableRows: standings.map((r, idx) => [
          `#${idx + 1}`,
          r.studioName,
          r.coordinator,
          formatUSD(r.w1Usd),
          formatUSD(r.w2Usd),
          formatUSD(r.w3Usd),
          formatUSD(r.w4Usd),
          formatUSD(r.periodRevenueUsd),
          formatIDR(r.periodRevenueIdr),
        ]),
      },
    ],
    [
      periodLabel,
      totalGlobalRevenueUsd,
      totalGlobalRevenueIdr,
      topStudio,
      topAccountInfo,
      standings,
    ]
  );

  const rollingExportTotals = useMemo(() => {
    const keys = getRollingFiveMonthKeys(resolvedActivePeriodKey);
    return keys.map((pk) => {
      const mLabel = periodKeyToFullLabel(pk) as MonthKey;
      const usd = visibleStudios.reduce(
        (sum, stId) =>
          safeUSD(
            sum +
              getStudioMonthlyUsd(
                getSafeStudioMonthlyRecord(store, mLabel, stId)
              )
          ),
        0
      );
      return {
        label: periodKeyToShortLabel(pk),
        usd,
      };
    });
  }, [resolvedActivePeriodKey, visibleStudios, store]);

  const executiveSlides = useMemo(
    () =>
      buildLeaderboardExportSlides({
        periodLabel,
        fxRate,
        standings,
        monthlyTotals: rollingExportTotals,
        topAccountName: `${topAccountInfo?.accountName ?? '-'} (${topAccountInfo?.platform ?? ''})`,
        topAccountUsd: topAccountInfo?.usd ?? 0,
      }),
    [periodLabel, fxRate, standings, rollingExportTotals, topAccountInfo]
  );

  if (!hydrated || !hasLoadedLiveCore) {
    return (
      <div
        aria-busy="true"
        aria-label="Memuat data langsung Leaderboard"
        className="min-h-screen pb-14 text-zinc-900 dark:text-zinc-100 animate-pulse"
      >
        <div className="max-w-[1480px] mx-auto px-0 py-4 md:px-6 md:py-7 space-y-5 md:space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-8 w-36 rounded-lg bg-zinc-200/80 dark:bg-white/[0.08]" />
              <div className="h-6 w-28 rounded-full bg-zinc-200/75 dark:bg-white/[0.07]" />
            </div>
            <div className="h-9 w-72 rounded-full bg-zinc-200/75 dark:bg-white/[0.07]" />
          </header>

          {/* 3 KPI Hero Skeleton Cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className={`sw-hero-card min-w-0 p-4 sm:p-5 space-y-3 ${
                  i === 2 ? 'sm:col-span-2 lg:col-span-1' : ''
                }`}
              >
                <div className="h-3.5 w-32 rounded bg-zinc-200/80 dark:bg-white/[0.08]" />
                <div className="h-8 w-40 rounded-lg bg-zinc-300/80 dark:bg-white/[0.12]" />
                <div className="h-5 w-44 rounded-full bg-[#845E7D]/15" />
              </div>
            ))}
          </section>

          {/* Chart Skeleton */}
          <section className={`${GLASS_CARD} min-w-0 p-4 sm:p-6 space-y-4`}>
            <div className="flex items-center justify-between">
              <div className="h-4 w-48 rounded bg-zinc-200/80 dark:bg-white/[0.09]" />
              <div className="h-3.5 w-10 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
            </div>
            <div className="h-56 sm:h-64 w-full flex items-end gap-3 px-2 pb-2 pt-6 rounded-xl bg-zinc-100/70 dark:bg-white/[0.03]">
              {[82, 68, 94, 54, 72, 61, 48, 86, 65, 58, 76, 44].map(
                (pct, bIdx) => (
                  <div
                    key={bIdx}
                    style={{ height: `${pct}%` }}
                    className="flex-1 rounded-t-lg bg-[#845E7D]/20 dark:bg-[#845E7D]/25"
                  />
                )
              )}
            </div>
          </section>

          {/* Marketplace Breakdown Skeleton — 4-Top / 3-Bottom Balanced Grid */}
          <section className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="sw-card min-w-0 p-3.5 space-y-2"
                >
                  <div className="h-3.5 w-16 rounded bg-zinc-200/80 dark:bg-white/[0.08]" />
                  <div className="h-6 w-24 rounded bg-zinc-300/80 dark:bg-white/[0.12]" />
                  <div className="h-3 w-28 rounded bg-zinc-200/70 dark:bg-white/[0.06]" />
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="sw-card min-w-0 p-3.5 space-y-2"
                >
                  <div className="h-3.5 w-16 rounded bg-zinc-200/80 dark:bg-white/[0.08]" />
                  <div className="h-6 w-24 rounded bg-zinc-300/80 dark:bg-white/[0.12]" />
                  <div className="h-3 w-28 rounded bg-zinc-200/70 dark:bg-white/[0.06]" />
                </div>
              ))}
            </div>
          </section>

          {/* Standings Table Skeleton */}
          <section className={`${GLASS_CARD} p-0 overflow-hidden`}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
              <div className="h-4 w-36 rounded bg-zinc-200/80 dark:bg-white/[0.09]" />
              <div className="h-7 w-32 rounded-full bg-zinc-200/75 dark:bg-white/[0.08]" />
            </div>
            <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
              {Array.from({ length: 10 }, (_, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-3.5 w-7 rounded bg-zinc-200/75 dark:bg-white/[0.08]" />
                    <div className="h-10 w-10 rounded-xl bg-zinc-200/80 dark:bg-white/[0.09] shrink-0" />
                    <div className="space-y-1.5">
                      <div className="h-4 w-32 rounded bg-zinc-300/75 dark:bg-white/[0.1]" />
                      <div className="h-3 w-40 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="hidden md:block h-3.5 w-24 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
                    <div className="space-y-1 text-right">
                      <div className="h-4 w-24 rounded bg-zinc-300/75 dark:bg-white/[0.1]" />
                      <div className="h-3 w-28 rounded bg-zinc-200/70 dark:bg-white/[0.06]" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-14 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1480px] mx-auto px-0 py-4 md:px-6 md:py-7 space-y-5 md:space-y-6">
        {/* Crisp Header */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
              Leaderboard
            </h1>
            <span className="rounded-full bg-white/60 dark:bg-white/5 border border-white/80 dark:border-white/10 px-3 py-1 font-sans tracking-tight text-xs text-zinc-600 dark:text-zinc-300">
              {periodLabel}
            </span>
            {visibleStudios.length < activeEcosystemStudios.length && (
              <span
                title="Your role is scoped to the studios you are assigned to"
                className="inline-flex items-center gap-1 rounded-full border border-[#D4B499]/30 bg-[#D4B499]/10 px-2.5 py-1 text-[11px] font-medium text-[#967052] dark:text-[#D4B499]"
              >
                <svg
                  className="h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect width="18" height="11" x="3" y="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                {visibleStudios.length === 1
                  ? `${visibleStudios[0]} only`
                  : formatEcosystemUnitSummary(visibleStudios)}
              </span>
            )}
          </div>

          <GlobalCommandSearchTrigger
            studioScopeLabel={formatEcosystemUnitSummary(visibleStudios)}
            allowStudioSwitch={false}
            showMonthSelector={mode !== 'yearly'}
            showWeekSelector={mode === 'weekly'}
            periodMode={mode}
            periodModeOptions={[
              { value: 'weekly', label: 'Mingguan' },
              { value: 'monthly', label: 'Bulanan' },
              { value: 'yearly', label: 'Tahunan' },
            ]}
            onPeriodModeChange={(m) => setMode(m as PeriodMode)}
            periodLabel={periodLabel}
            showFxEditor
            customActions={
              <div className="flex flex-wrap items-center gap-1.5 w-full">
                <button
                  type="button"
                  onClick={handlePrevPeriod}
                  className="rounded-full bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1 text-[10.5px] font-medium text-zinc-200"
                >
                  &larr; Prev Period
                </button>
                <button
                  type="button"
                  onClick={handleNextPeriod}
                  className="rounded-full bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1 text-[10.5px] font-medium text-zinc-200"
                >
                  Next Period &rarr;
                </button>
                {mode === 'yearly' && (
                  <div className="inline-flex items-center gap-1 ml-auto rounded-full bg-white/[0.05] p-0.5">
                    {availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setSelectedYear(yr)}
                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                          selectedYear === yr
                            ? 'bg-[#845E7D] text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            }
            exportConfig={{
              fileNamePrefix: `Santer_Leaderboard_${periodLabel.replace(/\s+/g, '_')}`,
              csvRows: exportCsvRows,
              docTitle: `Santer Workspace Leaderboard & Revenue Report — ${periodLabel}`,
              docSubtitle: `Standardized Rate: Rp ${fxRate.toLocaleString('id-ID')}/USD · ${standings.length} Studio`,
              docSections: exportDocSections,
              executiveSlides,
            }}
          />
        </header>

        {/* Top 3 KPI Cards (Strictly 3 Data Points Each) */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sw-hero-card min-w-0 p-4 sm:p-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Top Performing Studio
            </p>
            <p className="mt-2 sw-metric text-xl sm:text-2xl md:text-[26px] leading-none truncate">
              {formatUSD(topStudio?.periodRevenueUsd ?? 0)}
            </p>
            <p className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full bg-[#845E7D]/15 border border-[#845E7D]/25 pl-1.5 pr-3 py-1 text-xs font-semibold text-[#845E7D] dark:text-[#C8A2C0] truncate">
              {topStudio?.studioId && (
                <StudioAvatar
                  studioId={topStudio.studioId}
                  sizeClass="w-6 h-6"
                  roundedClass="rounded-lg"
                  textClass="text-[9px] font-bold"
                />
              )}
              <span className="truncate">#1 {topStudio?.studioName ?? topStudio?.studioId}</span>
            </p>
          </div>

          <div className="sw-hero-card min-w-0 p-4 sm:p-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Top Market Account
            </p>
            <p className="mt-2 sw-metric text-xl sm:text-2xl md:text-[26px] leading-none truncate">
              {formatUSD(topAccountInfo?.usd ?? 0)}
            </p>
            <p className="mt-2 truncate text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {topAccountInfo?.accountName ?? '-'} ·{' '}
              {topAccountInfo?.platform ?? ''}
            </p>
          </div>

          <div className="sw-hero-card min-w-0 p-4 sm:p-5 sm:col-span-2 lg:col-span-1">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Global Revenue
            </p>
            <p className="mt-2 sw-metric text-xl sm:text-2xl md:text-[26px] leading-none truncate">
              {formatUSD(totalGlobalRevenueUsd)}
            </p>
            <p className="mt-2 font-sans text-xs tracking-tight tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
              {formatIDR(totalGlobalRevenueIdr)} · {periodLabel}
            </p>
          </div>
        </section>

        {/* Studio Revenue Chart */}
        <section className={`${GLASS_CARD} min-w-0 p-4 sm:p-6`}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
              Studio Revenue ({periodLabel})
            </h2>
            <span className="shrink-0 font-sans tracking-tight text-xs text-zinc-500 dark:text-zinc-400">
              USD
            </span>
          </div>

          <div className="h-56 sm:h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
              {/* Helios mauve bar gradient */}
              <defs>
                <linearGradient id="heliosBar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--sw-chart-primary)" />
                  <stop offset="100%" stopColor="var(--sw-accent)" />
                </linearGradient>
              </defs>

                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--chart-ink)', fontSize: 12 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--chart-ink)', fontSize: 11 }}
                  tickFormatter={(val: number) => `$${val}`}
                />
                <Tooltip
                  cursor={{ fill: 'var(--sw-accent-soft)' }}
                  contentStyle={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-strong)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    fontFamily: 'inherit',
                    color: 'var(--ink-primary)',
                    boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
                  }}
                  formatter={(value: unknown) => [
                    `${formatUSD(value)} (${formatIDR(safeUSD(value) * fxRate)})`,
                    'Omset',
                  ]}
                />
                <Bar
                  dataKey="omsetUsd"
                  name="Omset (USD)"
                  fill="url(#heliosBar)"
                  radius={[8, 8, 0, 0]}
                  maxBarSize={56}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Clickable Marketplace Breakdown — Compact 4-Top / 3-Bottom Full-Width Grid (zero empty tail) */}
        <section className="space-y-4">
          {(() => {
            const topRowMarkets = platformBreakdowns.slice(0, 4);
            const bottomRowMarkets = platformBreakdowns.slice(4);
            const renderMarketCard = (item: (typeof platformBreakdowns)[number]) => {
              const isSelected = selectedMarket === item.platform;
              return (
                <button
                  key={item.platform}
                  type="button"
                  onClick={() =>
                    setSelectedMarket((prev) =>
                      prev === item.platform ? null : item.platform
                    )
                  }
                  aria-expanded={isSelected}
                  className={`sw-card min-w-0 p-3.5 text-left transition-all duration-200 cursor-pointer hover:-translate-y-0.5 hover:border-[#845E7D]/50 focus:outline-none ${
                    isSelected
                      ? 'border-[#845E7D] dark:border-[#C99EC2] ring-2 ring-[#845E7D]/25 bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.14]'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 truncate">
                      {item.platform}
                    </p>
                    <span
                      className={`text-[10px] font-semibold transition-colors ${
                        isSelected
                          ? 'text-[#7E5A79] dark:text-[#C99EC2]'
                          : 'text-zinc-400'
                      }`}
                    >
                      {isSelected ? '▾' : '↗'}
                    </span>
                  </div>
                  <p className="mt-1.5 sw-metric text-lg sm:text-[22px] xl:text-[24px] leading-none truncate">
                    {formatUSD(item.usd)}
                  </p>
                  <p className="mt-1.5 font-sans tracking-tight text-[11px] tabular-nums text-zinc-600 dark:text-zinc-400 truncate">
                    {item.accountCount} akun · {item.sharePct}% share
                  </p>
                </button>
              );
            };
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {topRowMarkets.map(renderMarketCard)}
                </div>
                {bottomRowMarkets.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {bottomRowMarkets.map(renderMarketCard)}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Expandable Market Account Ranking Panel */}
          {selectedMarketRanking && (
            <div className={`${GLASS_CARD} p-0 overflow-hidden border-[#845E7D]/35 dark:border-[#C99EC2]/30`}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-zinc-200/60 dark:border-white/[0.06] bg-[#845E7D]/[0.06] dark:bg-[#845E7D]/[0.12]">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                    Ranking Akun · {selectedMarketRanking.market}
                  </h3>
                  <span className="rounded-full bg-[#7E5A79] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white dark:bg-[#8E6889]">
                    {formatUSD(selectedMarketRanking.totalUsd)}
                  </span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {selectedMarketRanking.rows.length} akun · {periodLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMarket(null)}
                  className="glass-pill text-xs px-3 py-1"
                >
                  &times; Tutup
                </button>
              </div>

              {selectedMarketRanking.rows.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Belum ada akun terdaftar pada market {selectedMarketRanking.market}.
                </div>
              ) : (
                <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
                  <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        <th className="px-5 py-3 w-16">Rank</th>
                        <th className="px-4 py-3">Account Name</th>
                        <th className="px-4 py-3">Studio</th>
                        <th className="px-4 py-3 text-right">Earning ($)</th>
                        <th className="px-5 py-3 text-right w-28">Share %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                      {selectedMarketRanking.rows.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => setDrillDownStudioId(row.studioId)}
                          className="cursor-pointer transition-colors hover:bg-white/60 dark:hover:bg-white/[0.04]"
                        >
                          <td className="px-5 py-3 font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                            #{String(row.rank).padStart(2, '0')}
                          </td>
                          <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-zinc-100">
                            {row.accountName}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                              <StudioAvatar
                                studioId={row.studioId}
                                sizeClass="w-6 h-6"
                                roundedClass="rounded-lg"
                                textClass="text-[9px] font-bold"
                              />
                              <span className="font-medium">{row.studioName}</span>
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-bold tabular-nums text-zinc-900 dark:text-white">
                            {formatUSD(row.usd)}
                          </td>
                          <td className="px-5 py-3 text-right tabular-nums">
                            <span className="inline-flex items-center rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#7E5A79] dark:bg-[#845E7D]/25 dark:text-[#E7D4E3]">
                              {row.sharePct.toFixed(1)}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Studio Standings Table */}
        <section className={`${GLASS_CARD} p-0 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
              Studio Standings
            </h2>
            <div className="flex items-center gap-2">
              <span className="md:hidden text-[10px] font-medium text-zinc-400">
                Geser tabel &rarr;
              </span>
              <button
                type="button"
                onClick={() => setDrillDownStudioId(standings[0]?.studioId ?? null)}
                disabled={standings.length === 0}
                className="glass-pill disabled:opacity-50"
              >
                Inspect Accounts &rarr;
              </button>
            </div>
          </div>

          <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="px-5 py-3">Rank</th>
                  <th className="px-4 py-3">Studio</th>
                  <th className="px-3 py-3">Markets</th>
                  <th className="px-3 py-3 text-right">ATH / ATL</th>
                  <th className="px-5 py-3 text-right">Total Omset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                {standings.map((row, idx) => (
                  <tr
                    key={row.studioId}
                    onClick={() => setDrillDownStudioId(row.studioId)}
                    className="cursor-pointer transition-colors hover:bg-white/60 dark:hover:bg-white/[0.04]"
                  >
                    <td className="px-5 py-3.5 font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                      #{String(idx + 1).padStart(2, '0')}
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <StudioAvatar
                          studioId={row.studioId}
                          sizeClass="w-10 h-10"
                          roundedClass="rounded-xl"
                          textClass="text-xs font-bold"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {row.studioName}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                            <UserAvatar
                              name={row.coordinator}
                              avatarUrl={resolveHrAvatarUrlForName(
                                row.coordinator,
                                hrAvatarMap
                              )}
                              size="sm"
                              className="!w-5 !h-5 !text-[9px]"
                            />
                            <span className="truncate">
                              {row.coordinator} · {row.accounts.length} akun
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3.5 font-sans tracking-tight text-xs text-zinc-600 dark:text-zinc-300">
                      {row.platforms.join(', ')}
                    </td>

                    <td className="px-3 py-3.5 text-right font-sans tracking-tight text-[11px] tabular-nums">
                      <div className="text-[#845E7D] dark:text-[#C8A2C0] font-medium">
                        ATH {formatUSD(row.ath.usd)}
                      </div>
                      <div className="text-zinc-400">
                        ATL {formatUSD(row.atl.usd)}
                      </div>
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <div className="font-sans tracking-tight text-sm font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatUSD(row.periodRevenueUsd)}
                      </div>
                      <div className="font-sans tracking-tight text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatIDR(row.periodRevenueIdr)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200/80 dark:border-white/15 bg-zinc-900/[0.03] dark:bg-white/[0.04] font-sans tracking-tight text-xs font-semibold">
                  <td
                    colSpan={4}
                    className="px-5 py-3.5 text-zinc-700 dark:text-zinc-200"
                  >
                    Total Global ({visibleStudios.length} Studios)
                  </td>
                  <td className="px-5 py-3.5 text-right tabular-nums text-zinc-900 dark:text-zinc-100">
                    {formatUSD(totalGlobalRevenueUsd)} · {formatIDR(totalGlobalRevenueIdr)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>

      {/* Studio Account Drill-Down Modal */}
      {drillDownStanding && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
          onClick={() => setDrillDownStudioId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="sw-modal-surface w-full max-w-4xl overflow-hidden rounded-2xl border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
                  {drillDownStanding.studioName}
                </h2>
                <p className="mt-0.5 font-sans tracking-tight text-xs text-zinc-500 dark:text-zinc-400">
                  {activeMonth} · Koor {drillDownStanding.coordinator} · Verified{' '}
                  {formatIDR(drillDownStanding.cashEquityIdr)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setDrillDownStudioId(null)}
                className="glass-pill"
              >
                &times;
              </button>
            </div>

            <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
              <table className="w-full min-w-[680px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="px-5 py-3">Account</th>
                    <th className="px-3 py-3">Platform</th>
                    <th className="px-2.5 py-3 text-right">W1</th>
                    <th className="px-2.5 py-3 text-right">W2</th>
                    <th className="px-2.5 py-3 text-right">W3</th>
                    <th className="px-2.5 py-3 text-right">W4</th>
                    <th className="px-3 py-3 text-right">
                      Week ({activeWeek.toUpperCase()})
                    </th>
                    <th className="px-5 py-3 text-right">Month Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {drillDownStanding.accounts.map((acc) => {
                    const accMonthly = getAccountMonthlyUsd(acc);
                    const accActiveWeek = safeUSD(acc[activeWeek]);
                    return (
                      <tr
                        key={acc.id}
                        className="hover:bg-zinc-100/70 dark:hover:bg-[#1C1920]"
                      >
                        <td className="px-5 py-2.5">
                          <p className="text-[13px] font-semibold text-zinc-900 dark:text-white">
                            {cleanAccountName(acc.name)}
                          </p>
                          <p className="font-sans tracking-tight text-[11px] text-zinc-500 dark:text-zinc-400">
                            {acc.handle}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-sans tracking-tight text-xs text-zinc-600 dark:text-zinc-300">
                          {acc.platform}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-sans tracking-tight text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                          {formatUSD(acc.w1)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-sans tracking-tight text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                          {formatUSD(acc.w2)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-sans tracking-tight text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                          {formatUSD(acc.w3)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-sans tracking-tight text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
                          {formatUSD(acc.w4)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-sans tracking-tight text-xs font-semibold tabular-nums text-zinc-900 dark:text-white">
                          {formatUSD(accActiveWeek)}
                        </td>
                        <td className="px-5 py-2.5 text-right font-sans tracking-tight text-xs font-bold tabular-nums text-zinc-900 dark:text-white">
                          {formatUSD(accMonthly)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/60 dark:border-white/[0.06] px-6 py-3.5">
              <div className="flex items-center gap-2">
                <Link
                  href="/dashboard/finance/weekly"
                  onClick={() =>
                    updateStore((prev) => ({
                      ...prev,
                      activeStudio: drillDownStanding.studioId,
                    }))
                  }
                  className="glass-pill-active"
                >
                  Edit Weekly &rarr;
                </Link>
                <Link
                  href="/dashboard/finance/monthly"
                  onClick={() =>
                    updateStore((prev) => ({
                      ...prev,
                      activeStudio: drillDownStanding.studioId,
                    }))
                  }
                  className="glass-pill"
                >
                  Edit Monthly &rarr;
                </Link>
              </div>

              <button
                type="button"
                onClick={() => setDrillDownStudioId(null)}
                className="glass-pill"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
