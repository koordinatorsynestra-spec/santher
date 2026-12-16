'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  useWorkspaceStore,
  StudioId,
  getSafeStudioMonthlyRecord,
  getStudioMonthlyUsd,
  getStudioTotalEquityIdr,
  getStudioCpmIdr,
  getStudioCpmRatio,
  getStudioProjectTotals,
  formatEcosystemUnitSummary,
  formatIDR,
  formatUSD,
  safeIDR,
} from '@/lib/workspace-store';
import { type DocSectionSpec } from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { buildOverviewExportSlides } from '@/lib/executive-report-engine';
import {
  fetchJsonCached,
  getCachedJson,
} from '@/lib/client-fetch-cache';
import {
  idrToUsd,
  roundIdr,
  roundUsd,
  usdToIdr,
} from '@/lib/finance-engine';
import {
  lookupOverviewPayrollSummary,
  resolveLiveStudioCoordinator,
  resolveOverviewStudioCpmIdr,
  resolveStudioDisplayProfile,
  type OverviewHrMemberLike,
  type OverviewPayrollSummaryEntry,
} from '@/lib/overview-sync-utils';
import {
  buildHrAvatarLookupMap,
  resolveHrAvatarUrlForName,
  type HrAvatarLookupEntry,
} from '@/lib/hr-roster-utils';

const GLASS_CARD =
  'sw-card p-3 sm:p-3.5 xl:p-4 2xl:p-5';

type OverviewHrMemberWithAvatar = OverviewHrMemberLike & HrAvatarLookupEntry;

interface HrMembersApiPayload {
  ok?: boolean;
  members?: OverviewHrMemberWithAvatar[];
}

interface PayrollAllSummaryPayload {
  ok?: boolean;
  summaries?: Record<string, OverviewPayrollSummaryEntry>;
}

export default function ExecutiveOverviewPage() {
  const {
    store,
    hydrated,
    hasLoadedLiveCore,
    allowedStudioIds,
    isStudioLocked,
    setActiveStudio,
  } = useWorkspaceStore();

  const reportContainerRef = useRef<HTMLDivElement>(null);
  const [scopeView, setScopeView] = useState<'CONSOLIDATED' | 'ACTIVE_STUDIO'>(
    'CONSOLIDATED'
  );
  const [liveHrMembers, setLiveHrMembers] = useState<
    OverviewHrMemberWithAvatar[]
  >(
    () =>
      getCachedJson<HrMembersApiPayload>('/api/hr/members')?.members ?? []
  );
  const hrAvatarMap = useMemo(
    () => buildHrAvatarLookupMap(liveHrMembers),
    [liveHrMembers]
  );
  const [payrollSummaries, setPayrollSummaries] = useState<
    Record<string, OverviewPayrollSummaryEntry>
  >(
    () =>
      getCachedJson<PayrollAllSummaryPayload>('/api/payroll-database?studioId=ALL')
        ?.summaries ?? {}
  );
  const [isFetchingOverviewSync, setIsFetchingOverviewSync] = useState<boolean>(
    () => {
      const hasHr = Boolean(
        getCachedJson<HrMembersApiPayload>('/api/hr/members')?.members
      );
      const hasPayroll = Boolean(
        getCachedJson<PayrollAllSummaryPayload>(
          '/api/payroll-database?studioId=ALL'
        )?.summaries
      );
      return !(hasHr && hasPayroll);
    }
  );
  const initialAuxSettledRef = useRef(false);

  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    const hrPromise = fetchJsonCached<HrMembersApiPayload>('/api/hr/members', {
      ttlMs: 60_000,
    })
      .then((res) => {
        if (active && Array.isArray(res?.members)) {
          setLiveHrMembers(res.members);
        }
      })
      .catch(() => {
        // Non-fatal fallback to studioProfiles & payroll summaries
      });

    const payrollPromise = fetchJsonCached<PayrollAllSummaryPayload>(
      '/api/payroll-database?studioId=ALL',
      { ttlMs: 60_000 }
    )
      .then((res) => {
        if (active && res?.summaries && typeof res.summaries === 'object') {
          setPayrollSummaries(res.summaries);
        }
      })
      .catch(() => {
        // Non-fatal fallback to live store FF items
      });

    void Promise.allSettled([hrPromise, payrollPromise]).finally(() => {
      if (active) {
        initialAuxSettledRef.current = true;
        setIsFetchingOverviewSync(false);
      }
    });

    return () => {
      active = false;
    };
  }, [hydrated]);

  const activeStudioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  const fxRate = store.fxRate;

  const effectiveStudios: StudioId[] = useMemo(() => {
    if (isStudioLocked || scopeView === 'ACTIVE_STUDIO') {
      return [activeStudioId];
    }
    return allowedStudioIds;
  }, [isStudioLocked, scopeView, activeStudioId, allowedStudioIds]);

  const scopeBadgeLabel = useMemo(() => {
    if (scopeView === 'ACTIVE_STUDIO' || isStudioLocked) {
      return activeStudioId;
    }
    return formatEcosystemUnitSummary(allowedStudioIds);
  }, [scopeView, isStudioLocked, activeStudioId, allowedStudioIds]);

  const studioCashRows = useMemo(() => {
    return effectiveStudios.map((sId, idx) => {
      const rec = getSafeStudioMonthlyRecord(store, activeMonth, sId);
      const liveProfile = resolveStudioDisplayProfile(store.studioProfiles, sId);
      const studioName = (liveProfile?.name ?? '').trim() || sId;
      const payrollSummary = lookupOverviewPayrollSummary(payrollSummaries, sId);
      const kasTabunganIdr = safeIDR(rec.equity.kas_bank);
      const danaTertahanIdr = safeIDR(rec.equity.aset_tertahan);
      const kasIdr = getStudioTotalEquityIdr(rec.equity);
      const kasUsd = idrToUsd(kasIdr, fxRate);
      const cpmIdr = resolveOverviewStudioCpmIdr({
        recordCpmIdr: getStudioCpmIdr(rec),
        payrollFallbackCpmIdr: payrollSummary?.cpmIdr ?? 0,
      });
      const cpmUsd = idrToUsd(cpmIdr, fxRate);
      const runwayMonths = getStudioCpmRatio(kasIdr, cpmIdr);
      const coordinator = resolveLiveStudioCoordinator({
        studioId: sId,
        adminCoordinator: liveProfile?.coordinator,
        hrUsers: liveHrMembers,
        payrollCoordinatorName: payrollSummary?.koordinatorName,
        studioProfiles: store.studioProfiles,
        fallbackCoordinator: rec.coordinator,
      });
      return {
        no: idx + 1,
        studioId: sId,
        studioName,
        coordinator,
        kasTabunganIdr,
        danaTertahanIdr,
        kasIdr,
        kasUsd,
        cpmIdr,
        cpmUsd,
        runwayMonths,
      };
    });
  }, [
    effectiveStudios,
    store,
    activeMonth,
    fxRate,
    liveHrMembers,
    payrollSummaries,
  ]);

  const summaryMetrics = useMemo(() => {
    let totalKasEquityIdr = 0;
    let totalCpmIdr = 0;
    let totalRevenueUsd = 0;
    let inProgress = 0;
    let delivered = 0;
    let totalProjects = 0;

    for (const row of studioCashRows) {
      totalKasEquityIdr = roundIdr(totalKasEquityIdr + row.kasIdr);
      totalCpmIdr = roundIdr(totalCpmIdr + row.cpmIdr);
    }

    for (const sId of effectiveStudios) {
      const rec = getSafeStudioMonthlyRecord(store, activeMonth, sId);
      totalRevenueUsd = roundUsd(totalRevenueUsd + getStudioMonthlyUsd(rec));
      const proj = getStudioProjectTotals(rec);
      inProgress = roundIdr(inProgress + proj.inProgress);
      delivered = roundIdr(delivered + proj.delivered);
      totalProjects = roundIdr(totalProjects + proj.total);
    }

    const grossRevenueIdr = usdToIdr(totalRevenueUsd, fxRate);
    const totalKasEquityUsd = idrToUsd(totalKasEquityIdr, fxRate);
    const totalCpmUsd = idrToUsd(totalCpmIdr, fxRate);
    const avgRunwayMonths = getStudioCpmRatio(totalKasEquityIdr, totalCpmIdr);
    const netProfitIdr = roundIdr(grossRevenueIdr - totalCpmIdr);

    return {
      totalKasEquityIdr,
      totalKasEquityUsd,
      totalCpmIdr,
      totalCpmUsd,
      avgRunwayMonths,
      totalRevenueUsd,
      grossRevenueIdr,
      netProfitIdr,
      totalUsaha: effectiveStudios.length,
      inProgress,
      delivered,
      totalProjects,
    };
  }, [effectiveStudios, studioCashRows, store, activeMonth, fxRate]);

  const exportCsvRows = useMemo(() => {
    return studioCashRows.map((row) => ({
      No: row.no,
      Studio: row.studioName,
      Koordinator: row.coordinator,
      Period: activeMonth,
      Kas_Ekuitas_IDR: row.kasIdr,
      Kas_Ekuitas_USD: row.kasUsd,
      CPM_FF_IDR: row.cpmIdr,
      CPM_FF_USD: row.cpmUsd,
      Runway_CPM_Bulan: row.runwayMonths,
      Kurs_IDR_USD: fxRate,
    }));
  }, [studioCashRows, activeMonth, fxRate]);

  const exportDocSections: DocSectionSpec[] = useMemo(() => {
    return [
      {
        heading: `Posisi Kas, Ekuitas & CPM Usaha — ${scopeBadgeLabel} (${activeMonth})`,
        metrics: [
          {
            label: 'Kas + Ekuitas',
            value: `${formatIDR(summaryMetrics.totalKasEquityIdr)} (${formatUSD(
              summaryMetrics.totalKasEquityUsd
            )})`,
          },
          {
            label: 'Total CPM (Beban FF Bulanan)',
            value: `${formatIDR(summaryMetrics.totalCpmIdr)} · Runway Avg ${summaryMetrics.avgRunwayMonths.toFixed(1)}x`,
          },
          {
            label: 'Total Usaha',
            value: `${summaryMetrics.totalUsaha} Studios`,
          },
          {
            label: 'Global Revenue',
            value: `${formatUSD(summaryMetrics.totalRevenueUsd)} (${formatIDR(
              summaryMetrics.totalRevenueUsd * fxRate
            )})`,
          },
        ],
        tableHeaders: [
          'NO',
          'STUDIO',
          'KOORDINATOR',
          'KAS + EKUITAS (Rp)',
          'CPM FF (Rp)',
          'RUNWAY',
        ],
        tableRows: [
          ...studioCashRows.map((r) => [
            String(r.no),
            r.studioName,
            r.coordinator,
            formatIDR(r.kasIdr),
            formatIDR(r.cpmIdr),
            `${r.runwayMonths.toFixed(1)} bln`,
          ]),
          [
            '',
            'TOTAL',
            `${studioCashRows.length} Studio`,
            formatIDR(summaryMetrics.totalKasEquityIdr),
            formatIDR(summaryMetrics.totalCpmIdr),
            `${summaryMetrics.avgRunwayMonths.toFixed(1)} bln`,
          ],
        ],
      },
    ];
  }, [scopeBadgeLabel, activeMonth, summaryMetrics, studioCashRows, fxRate]);

  if (
    !hydrated ||
    !hasLoadedLiveCore ||
    (isFetchingOverviewSync && !initialAuxSettledRef.current)
  ) {
    return (
      <div
        aria-busy="true"
        aria-label="Memuat data langsung Overview"
        className="pb-6 text-zinc-900 dark:text-zinc-200 animate-pulse"
      >
        <div className="max-w-[1440px] 2xl:max-w-[1520px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5">
          {/* Header Skeleton */}
          <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-7 w-28 rounded-lg bg-zinc-200/80 dark:bg-white/[0.08]" />
              <div className="h-6 w-36 rounded-full bg-[#845E7D]/15 dark:bg-[#845E7D]/20" />
            </div>
            <div className="h-9 w-72 rounded-full bg-zinc-200/75 dark:bg-white/[0.07]" />
          </header>

          {/* 3 KPI Hero Skeleton Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3 xl:gap-4">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className={`sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5 space-y-2.5 ${
                  i === 2 ? 'sm:col-span-2 lg:col-span-1' : ''
                }`}
              >
                <div className="h-3.5 w-28 rounded bg-zinc-200/80 dark:bg-white/[0.08]" />
                <div className="h-7 w-44 rounded-lg bg-zinc-300/80 dark:bg-white/[0.12]" />
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="h-3 w-24 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
                  <div className="h-3 w-20 rounded bg-[#845E7D]/20" />
                </div>
              </div>
            ))}
          </section>

          {/* Main Overview Table Skeleton */}
          <section className={`${GLASS_CARD} !p-0 overflow-hidden`}>
            <div className="flex items-center justify-between px-4 xl:px-5 py-3.5 border-b border-zinc-200/70 dark:border-white/[0.06]">
              <div className="space-y-1.5">
                <div className="h-4 w-56 rounded bg-zinc-200/80 dark:bg-white/[0.09]" />
                <div className="h-3 w-72 rounded bg-zinc-200/60 dark:bg-white/[0.06]" />
              </div>
              <div className="h-7 w-32 rounded-full bg-zinc-200/75 dark:bg-white/[0.08]" />
            </div>
            <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
              {Array.from({ length: 10 }, (_, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 px-4 xl:px-5 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-3 w-6 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
                    <div className="h-8 w-8 rounded-xl bg-zinc-200/80 dark:bg-white/[0.09] shrink-0" />
                    <div className="h-3.5 w-28 rounded bg-zinc-300/75 dark:bg-white/[0.1]" />
                    <div className="hidden sm:flex items-center gap-2 ml-4">
                      <div className="h-6 w-6 rounded-full bg-zinc-200/75 dark:bg-white/[0.08]" />
                      <div className="h-3 w-28 rounded bg-zinc-200/70 dark:bg-white/[0.07]" />
                    </div>
                  </div>
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="space-y-1 text-right">
                      <div className="h-3.5 w-24 rounded bg-zinc-300/75 dark:bg-white/[0.1]" />
                      <div className="h-2.5 w-14 ml-auto rounded bg-zinc-200/65 dark:bg-white/[0.06]" />
                    </div>
                    <div className="space-y-1 text-right hidden md:block">
                      <div className="h-3.5 w-20 rounded bg-[#845E7D]/20" />
                      <div className="h-2.5 w-12 ml-auto rounded bg-zinc-200/65 dark:bg-white/[0.06]" />
                    </div>
                    <div className="h-5 w-14 rounded-full bg-zinc-200/80 dark:bg-white/[0.08]" />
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
    <div className="pb-6 text-zinc-900 dark:text-zinc-200">
      <div
        ref={reportContainerRef}
        className="max-w-[1440px] 2xl:max-w-[1520px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* Header + Dynamic Island Control Hub */}
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="sw-greeting text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight">
              Overview
            </h1>
            <span className="rounded-full bg-[#845E7D]/15 border border-[#845E7D]/30 px-2.5 py-0.5 text-[11px] xl:text-xs font-medium text-[#845E7D] dark:text-[#C8A2C0] truncate">
              {scopeBadgeLabel}
            </span>
          </div>

          <GlobalCommandSearchTrigger
            studioScopeLabel={
              !isStudioLocked && scopeView === 'CONSOLIDATED'
                ? scopeBadgeLabel
                : undefined
            }
            periodMode={isStudioLocked ? 'ACTIVE_STUDIO' : scopeView}
            periodModeOptions={
              isStudioLocked
                ? undefined
                : [
                    {
                      value: 'CONSOLIDATED',
                      label: `All (${allowedStudioIds.length})`,
                    },
                    { value: 'ACTIVE_STUDIO', label: activeStudioId },
                  ]
            }
            onPeriodModeChange={(m) =>
              setScopeView(m === 'ACTIVE_STUDIO' ? 'ACTIVE_STUDIO' : 'CONSOLIDATED')
            }
            exportConfig={{
              fileNamePrefix: `Santher_Overview_${activeMonth.replace(/\s+/g, '_')}`,
              csvRows: exportCsvRows,
              docTitle: `Posisi Kas + Ekuitas Usaha — ${scopeBadgeLabel}`,
              docSubtitle: `${activeMonth} · Kurs Rp ${fxRate.toLocaleString('id-ID')}/USD`,
              docSections: exportDocSections,
              executiveSlides: buildOverviewExportSlides({
                periodLabel: `${scopeBadgeLabel} · ${activeMonth}`,
                fxRate,
                rows: studioCashRows.map((r) => ({
                  no: r.no,
                  studioId: r.studioId,
                  coordinator: r.coordinator,
                  kasTabunganIdr: r.kasTabunganIdr,
                  danaTertahanIdr: r.danaTertahanIdr,
                  totalEquityIdr: r.kasIdr,
                })),
                totalProjects: summaryMetrics.totalProjects,
                inProgress: summaryMetrics.inProgress,
                delivered: summaryMetrics.delivered,
              }),
            }}
          />
        </header>

        {/* Essential Top-Level KPI Summary Strip (3 Clean Cards) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3 xl:gap-4">
          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Kas + Ekuitas
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatIDR(summaryMetrics.totalKasEquityIdr)}
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-sans tracking-tight tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                &asymp; {formatUSD(summaryMetrics.totalKasEquityUsd)}
              </span>
              <Link
                href="/dashboard/finance/equity"
                className="shrink-0 font-medium text-[#845E7D] dark:text-[#C8A2C0] hover:underline whitespace-nowrap"
              >
                Kas + Ekuitas &rarr;
              </Link>
            </div>
          </div>

          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Total CPM (Beban FF Bulanan)
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatIDR(summaryMetrics.totalCpmIdr)}
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-sans tracking-tight tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                Runway {summaryMetrics.avgRunwayMonths.toFixed(1)} bln ·{' '}
                {formatEcosystemUnitSummary(effectiveStudios)}
              </span>
              <Link
                href="/dashboard/finance"
                className="shrink-0 font-medium text-[#845E7D] dark:text-[#C8A2C0] hover:underline whitespace-nowrap"
              >
                Detail FF &rarr;
              </Link>
            </div>
          </div>

          <div className="sw-hero-card min-w-0 p-3 sm:p-3.5 xl:p-4 2xl:p-5 sm:col-span-2 lg:col-span-1">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Global Revenue
            </p>
            <p className="mt-1.5 sw-metric text-lg sm:text-xl xl:text-2xl 2xl:text-[26px] leading-tight tabular-nums truncate">
              {formatUSD(summaryMetrics.totalRevenueUsd)}
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-sans tracking-tight tabular-nums font-medium text-[#4E7A56] dark:text-[#5E9E7E] truncate">
                {formatIDR(summaryMetrics.totalRevenueUsd * fxRate)}
              </span>
              <Link
                href="/dashboard/ops/daily"
                className="shrink-0 text-zinc-500 dark:text-zinc-400 hover:underline whitespace-nowrap"
              >
                Daily Sheet &rarr;
              </Link>
            </div>
          </div>
        </section>

        {/* Centerpiece: Posisi Kas + Ekuitas Usaha + CPM Table */}
        <section className={`${GLASS_CARD} !p-0 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-4 xl:px-5 py-2.5 sm:py-3.5 border-b border-zinc-200/70 dark:border-white/[0.06]">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Posisi Kas + Ekuitas Usaha &amp; CPM Bulanan
              </h2>
              <p className="text-[11px] xl:text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                {activeMonth} · CPM otomatis tersinkron dari Estimasi Pengeluaran
                Financial Forecasting · Kurs Rp {fxRate.toLocaleString('id-ID')} /
                USD
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="md:hidden text-[10px] font-medium text-zinc-400">
                Geser tabel &rarr;
              </span>
              <Link href="/dashboard/finance/equity" className="glass-pill">
                Detail Kas + Ekuitas &rarr;
              </Link>
            </div>
          </div>

          <div className="w-full overflow-x-auto sw-table-scroll">
            <table className="w-full min-w-[640px] text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/70 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[10.5px] xl:text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <th className="py-2.5 px-3 xl:py-3 xl:px-5 w-12">NO</th>
                  <th className="py-2.5 px-2.5 xl:py-3 xl:px-3.5">STUDIO</th>
                  <th className="py-2.5 px-2.5 xl:py-3 xl:px-3.5">KOORDINATOR</th>
                  <th className="py-2.5 px-2.5 xl:py-3 xl:px-3.5 text-right">
                    KAS + EKUITAS (Rp &amp; $)
                  </th>
                  <th className="py-2.5 px-2.5 xl:py-3 xl:px-3.5 text-right">
                    CPM (Beban FF)
                  </th>
                  <th className="py-2.5 px-3 xl:py-3 xl:px-5 text-right">
                    Runway
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                {studioCashRows.map((row) => {
                  const isActive = row.studioId === activeStudioId;
                  const runwayTone =
                    row.runwayMonths >= 2.5
                      ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/25'
                      : row.runwayMonths >= 1.2
                        ? 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] border-[#D4B499]/25'
                        : 'bg-[#B56565]/15 text-[#B56565] dark:text-[#D48A8A] border-[#D48A8A]/25';

                  return (
                    <tr
                      key={row.studioId}
                      onClick={() =>
                        !isStudioLocked && setActiveStudio(row.studioId)
                      }
                      className={`transition-colors ${
                        !isStudioLocked ? 'cursor-pointer' : ''
                      } ${
                        isActive
                          ? 'bg-[#845E7D]/[0.08] dark:bg-[#845E7D]/[0.12]'
                          : 'hover:bg-zinc-100/70 dark:hover:bg-[#1C1920]'
                      }`}
                    >
                      <td className="py-2 px-3 xl:py-2.5 xl:px-5 font-sans text-xs font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                        {String(row.no).padStart(2, '0')}
                      </td>
                      <td className="py-2 px-2.5 xl:py-2.5 xl:px-3.5">
                        <span className="inline-flex items-center gap-2.5 text-xs xl:text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          <StudioAvatar
                            studioId={row.studioId}
                            sizeClass="w-7 h-7 xl:w-8 xl:h-8 2xl:w-9 2xl:h-9"
                            roundedClass="rounded-lg xl:rounded-xl"
                            textClass="text-[10px] font-bold"
                          />
                          <span>{row.studioName}</span>
                        </span>
                      </td>
                      <td className="py-2 px-2.5 xl:py-2.5 xl:px-3.5 text-xs text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <UserAvatar
                            name={row.coordinator}
                            avatarUrl={resolveHrAvatarUrlForName(
                              row.coordinator,
                              hrAvatarMap
                            )}
                            size="sm"
                          />
                          <span className="font-medium text-zinc-700 dark:text-zinc-300">
                            {row.coordinator}
                          </span>
                        </span>
                      </td>
                      <td className="py-2 px-2.5 xl:py-2.5 xl:px-3.5 text-right font-sans tracking-tight tabular-nums whitespace-nowrap">
                        <div className="text-xs xl:text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatIDR(row.kasIdr)}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatUSD(row.kasUsd)}
                        </div>
                      </td>
                      <td className="py-2 px-2.5 xl:py-2.5 xl:px-3.5 text-right font-sans tracking-tight tabular-nums whitespace-nowrap">
                        <div className="text-xs xl:text-[13px] font-semibold text-[#845E7D] dark:text-[#C8A2C0]">
                          {formatIDR(row.cpmIdr)}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {formatUSD(row.cpmUsd)}
                        </div>
                      </td>
                      <td className="py-2 px-3 xl:py-2.5 xl:px-5 text-right font-sans tracking-tight tabular-nums whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] xl:text-xs font-semibold ${runwayTone}`}
                        >
                          {row.runwayMonths.toFixed(1)} bln
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200/80 dark:border-white/[0.1] bg-zinc-900/[0.03] dark:bg-white/[0.04] font-sans tracking-tight">
                  <td
                    colSpan={3}
                    className="py-3 px-3 xl:py-3.5 xl:px-5 text-xs font-bold uppercase tracking-wider text-zinc-800 dark:text-zinc-100"
                  >
                    TOTAL ({formatEcosystemUnitSummary(effectiveStudios)})
                  </td>
                  <td className="py-3 px-2.5 xl:py-3.5 xl:px-3.5 text-right tabular-nums whitespace-nowrap">
                    <div className="text-sm xl:text-base font-bold text-zinc-900 dark:text-zinc-100">
                      {formatIDR(summaryMetrics.totalKasEquityIdr)}
                    </div>
                    <div className="text-[11px] xl:text-xs font-medium text-[#845E7D] dark:text-[#C8A2C0]">
                      {formatUSD(summaryMetrics.totalKasEquityUsd)}
                    </div>
                  </td>
                  <td className="py-3 px-2.5 xl:py-3.5 xl:px-3.5 text-right tabular-nums whitespace-nowrap">
                    <div className="text-sm xl:text-base font-bold text-[#845E7D] dark:text-[#C8A2C0]">
                      {formatIDR(summaryMetrics.totalCpmIdr)}
                    </div>
                    <div className="text-[11px] xl:text-xs text-zinc-500 dark:text-zinc-400">
                      {formatUSD(summaryMetrics.totalCpmUsd)}
                    </div>
                  </td>
                  <td className="py-3 px-3 xl:py-3.5 xl:px-5 text-right tabular-nums whitespace-nowrap">
                    <span className="inline-flex items-center rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[11px] xl:text-xs font-bold text-[#845E7D] dark:text-[#C8A2C0]">
                      Avg {summaryMetrics.avgRunwayMonths.toFixed(1)} bln
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
