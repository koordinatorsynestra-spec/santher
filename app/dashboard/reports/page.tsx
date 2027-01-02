'use client';

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import {
  BrandMark,
  SANTER_BRAND_MARK_PNG_DATA_URI,
} from '@/components/brand-mark';
import {
  formatEcosystemUnitSummary,
  formatIDR,
  formatUSD,
  getEquityItemProofList,
  getSafeStudioMonthlyRecord,
  getStudioCpmIdr,
  getStudioLogoUrl,
  getStudioMonthlyIdr,
  getStudioMonthlyUsd,
  getStudioTotalEquityIdr,
  getStudioVerifiedEquity,
  getTotalActiveTeamMembers,
  getViewerTier,
  isEquityItemCountedValid,
  STUDIO_CLUSTER_MEMBERS,
  STUDIO_ID_TO_SLUG,
  STUDIO_LIST,
  STUDIO_ROSTERS,
  useWorkspaceStore,
  type StudioId,
  type StudioSlug,
} from '@/lib/workspace-store';
import { fetchJsonCached } from '@/lib/client-fetch-cache';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/live-sync';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import {
  buildExecutiveUnitsFromStore,
  buildGeneralReportExportPackage,
  computeMarketBreakdownAcrossUnits,
  type ReportModuleId,
} from '@/lib/executive-report-engine';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import {
  computeLiveHrTotalTeamMembers,
  type HrLiveMemberCountInput,
  type HrLiveTalentCountInput,
} from '@/lib/hr-roster-utils';
import {
  getActiveStudioIds,
  getHrMemberArchiveState,
} from '@/lib/studio-archive-guard';
import type {
  StudioDeckHrMemberInput,
  StudioDeckHrTalentInput,
} from '@/lib/studio-report-deck-data';
import {
  categoryTag,
  sortEquityItemsByOrder,
  sortUnitsForMonthlyDeck,
  type MonthlyReportStudioSlideItem,
} from '@/lib/monthly-report-helpers';
import { StudioProofDrawer } from '@/components/reports/studio-proof-drawer';
import {
  WeeklyPersonalNotesDialog,
  type WeeklyCanvaExportRequest,
} from '@/components/reports/weekly-personal-notes-dialog';
import {
  calculateStudioFFSummary,
  normalizePlatformDisplay,
  roundIdr,
  summarizeStudioMonthly,
} from '@/lib/finance-engine';
import {
  aggregatePrevMonthW4FromWeeklyRows,
  aggregateRollingRevenueFromSupabaseRows,
  buildDetailedStudioCpmLayout,
  buildStudioRollingMrgSeries,
  buildStudioWeeklySeries,
  buildWeeklyRevenueStreamsForStudio,
  computeNotesTypography,
  computeOverviewScaleSummary,
  computeRevenueBlockLayout,
  computeStudioBottomRightMetrics,
  computeStudioVerticalProportions,
  computeWeeklyMarketBreakdown,
  formatDeckPdfFilename,
  getRollingFiveMonthKeys,
  getWeekUsdFromValues,
  MONTHLY_DECK_FONT_MODE_LIST,
  MONTHLY_DECK_TEMPLATE_LIST,
  monthLabelToRollingPeriodKey,
  normalizeMrgStudioSlug,
  REPORT_DECK_CADENCE_STORAGE_KEY,
  REPORT_DECK_FONT_STORAGE_KEY,
  REPORT_DECK_TEMPLATE_STORAGE_KEY,
  REPORT_DECK_WEEK_OPTIONS,
  resolveDefaultWibWeekForPeriod,
  resolveMonthlyDeckFontMode,
  resolveMonthlyDeckFontSpec,
  resolveMonthlyDeckTemplate,
  resolveReportDeckCadence,
  resolveWeeklyStudioNotes,
  type DetailedCpmCategoryBlock,
  type LiveRevenueByPeriodAndStudio,
  type MonthlyDeckFontMode,
  type MonthlyDeckFontSpec,
  type MonthlyDeckPalette,
  type MonthlyDeckTemplateId,
  type ReportDeckCadence,
  type ReportDeckWeekNumber,
  type SupabaseRollingSnapshotRow,
  type SupabaseRollingWeeklyRow,
  type WeeklyAccountBreakdownItem,
} from '@/lib/monthly-deck-templates';

const REPORT_DECK_MODULES: ReadonlyArray<{
  id: ReportModuleId;
  number: string;
  label: string;
  description: string;
}> = [
  {
    id: 'cover_global',
    number: '01',
    label: 'Cover & Overview (Posisi Keuangan & Skala Usaha)',
    description:
      'Architectural Cover + Overview Eksekutif (Total Omzet, Kas + Ekuitas, Total CPM, Total Usaha Aktif & Total Team Member).',
  },
  {
    id: 'omset_rekap',
    number: '02',
    label: 'Performa Omzet (USD Only)',
    description:
      'Tabel unit aktif mingguan/bulanan USD rapi + Distribusi Market (VGen, Website, Fiverr, LTK, Etsy, Ko-fi, Lain-lain).',
  },
  {
    id: 'kas_ekuitas',
    number: '03',
    label: 'Posisi Kas + Ekuitas (Full-Width Rekap)',
    description:
      '3-Card KPI Strip + Stacked Ratio Bar + Full-Width Tabel Unit Aktif dengan logo & bar porsi %.',
  },
  {
    id: 'studio_ff_notes',
    number: '04',
    label: 'Studio Report (1 Halaman = 1 Unit)',
    description:
      'Divider unit aktif + halaman per studio: Kas/Equity + Tight MRG | Rincian CPM 6 Kategori | Wide Multi-Column Notes Update | Bukti SS.',
  },
] as const;

const ALL_MODULE_IDS: ReportModuleId[] = REPORT_DECK_MODULES.map((m) => m.id);

const CLUSTER_PRESETS: ReadonlyArray<{
  key: 'santer';
  baseName: string;
  slugs: readonly StudioSlug[];
}> = [
  {
    key: 'santer',
    baseName: 'Semua Unit Santher',
    slugs: STUDIO_CLUSTER_MEMBERS.santer,
  },
];

type DeckStudioSlideItem = MonthlyReportStudioSlideItem & {
  weeklyAccounts?: readonly WeeklyAccountBreakdownItem[];
  weeklyNotes?: readonly string[];
  prevMonthW4Usd?: number;
};

type DeckSlideItem =
  | { id: string; label: string; kind: 'cover' }
  | { id: string; label: string; kind: 'overview' }
  | { id: string; label: string; kind: 'omset' }
  | { id: string; label: string; kind: 'kas_ekuitas' }
  | { id: string; label: string; kind: 'divider' }
  | {
      id: string;
      label: string;
      kind: 'studio';
      unit: DeckStudioSlideItem;
      studioIndex: number;
    }
  | {
      id: string;
      label: string;
      kind: 'proof_appendix';
      unit: DeckStudioSlideItem;
    }
  | { id: string; label: string; kind: 'closing' };

function resolveAbsoluteAssetUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  const trimmed = path.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:')
  ) {
    return trimmed;
  }
  if (typeof window !== 'undefined') {
    const prefix = trimmed.startsWith('/') ? '' : '/';
    return `${window.location.origin}${prefix}${trimmed}`;
  }
  return trimmed;
}

function getInitials(name: string): string {
  return name
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();
}

function PreviewCornerBrackets({ color }: { color: string }) {
  return (
    <>
      <span
        style={{ borderColor: color }}
        className="pointer-events-none absolute top-0 left-0 h-6 w-6 border-t-2 border-l-2"
      />
      <span
        style={{ borderColor: color }}
        className="pointer-events-none absolute top-0 right-0 h-6 w-6 border-t-2 border-r-2"
      />
      <span
        style={{ borderColor: color }}
        className="pointer-events-none absolute bottom-0 left-0 h-6 w-6 border-b-2 border-l-2"
      />
      <span
        style={{ borderColor: color }}
        className="pointer-events-none absolute bottom-0 right-0 h-6 w-6 border-b-2 border-r-2"
      />
    </>
  );
}

function PreviewCpmCategoryColumn({
  blocks,
  palette: P,
  fontSpec: F,
  compact,
  rowPadYPx,
  rowFontPx,
}: {
  blocks: readonly DetailedCpmCategoryBlock[];
  palette: MonthlyDeckPalette;
  fontSpec: MonthlyDeckFontSpec;
  compact: boolean;
  rowPadYPx?: number;
  rowFontPx?: number;
}) {
  const effectivePadY = rowPadYPx ?? (compact ? 2 : 3);
  const effectiveFontPx = rowFontPx ?? (compact ? 9.5 : 10);
  const headerPadY = Math.max(2.5, effectivePadY + 0.5);
  const headerFontPx = Math.min(10.8, effectiveFontPx + 0.3);

  return (
    <div className="divide-y" style={{ borderColor: P.borderSoft }}>
      {blocks.map((cat) => (
        <div key={cat.key}>
          <div
            style={{
              backgroundColor: P.subtleSurface,
              borderBottom: `1px solid ${P.border}`,
              color: P.accentDeep,
              paddingTop: `${headerPadY}px`,
              paddingBottom: `${headerPadY}px`,
              fontSize: `${headerFontPx}px`,
            }}
            className="px-2.5 flex items-center justify-between gap-1.5 font-bold"
          >
            <div className="flex items-center gap-1 flex-1 min-w-0 pr-1.5">
              <span className="truncate">{cat.title}</span>
              <span
                style={{ color: P.inkMicro, fontFamily: F.cssNumericFont }}
                className="text-[8.5px] font-semibold shrink-0 whitespace-nowrap tabular-nums"
              >
                ({cat.sharePct.toFixed(1)}%)
              </span>
            </div>
            <span
              style={{
                color: cat.isZeroCollapsed ? P.inkMicro : P.ink,
                fontFamily: F.cssNumericFont,
              }}
              className="tabular-nums shrink-0 whitespace-nowrap font-bold text-right"
            >
              {formatIDR(cat.subtotalIdr)}
            </span>
          </div>

          {cat.rows.map((it) => {
            if (it.isMutedZeroSummary) {
              return (
                <div
                  key={it.id}
                  style={{
                    color: P.inkMicro,
                    borderBottom: `1px solid ${P.borderSoft}`,
                    paddingTop: `${effectivePadY}px`,
                    paddingBottom: `${effectivePadY}px`,
                    fontSize: `${Math.max(9, effectiveFontPx - 0.3)}px`,
                  }}
                  className="px-2.5 flex items-center justify-between gap-1.5"
                >
                  <span className="truncate">· {it.label}</span>
                  <span
                    style={{ fontFamily: F.cssNumericFont }}
                    className="tabular-nums shrink-0"
                  >
                    Rp 0
                  </span>
                </div>
              );
            }

            return (
              <div
                key={it.id}
                style={{
                  borderBottom: `1px solid ${P.borderSoft}`,
                  backgroundColor: it.isTailRollup ? P.porcelain : undefined,
                  color: P.inkSecondary,
                  paddingTop: `${effectivePadY}px`,
                  paddingBottom: `${effectivePadY}px`,
                  fontSize: `${effectiveFontPx}px`,
                }}
                className="px-2.5 flex items-center justify-between gap-1.5"
              >
                <span
                  style={{
                    color: it.isTailRollup
                      ? P.accentDeep
                      : it.isAggregatedAllowance
                        ? P.ink
                        : P.inkSecondary,
                  }}
                  className={`truncate ${
                    it.isTailRollup || it.isAggregatedAllowance
                      ? 'font-semibold'
                      : ''
                  }`}
                >
                  <strong
                    style={{ color: it.isPaid ? P.surplusInk : P.inkMicro }}
                    className="mr-1"
                  >
                    {it.isPaid ? '✓' : '·'}
                  </strong>
                  {it.label}
                </span>
                <span
                  style={{ color: P.ink, fontFamily: F.cssNumericFont }}
                  className={`tabular-nums shrink-0 ${
                    it.isTailRollup || it.isAggregatedAllowance
                      ? 'font-semibold'
                      : ''
                  }`}
                >
                  {formatIDR(it.amountIdr)}
                </span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default function GeneralReportDownloadPage() {
  const {
    store,
    hydrated,
    activePeriodKey,
    viewerProfiles,
    allowedStudioIds,
    isStudioLocked,
  } = useWorkspaceStore();

  const activeMonth = store.activeMonth;
  const resolvedActivePeriodKey = useMemo(
    () => monthLabelToRollingPeriodKey(activePeriodKey || activeMonth),
    [activePeriodKey, activeMonth]
  );
  const rollingPeriodKeys = useMemo(
    () => getRollingFiveMonthKeys(resolvedActivePeriodKey),
    [resolvedActivePeriodKey]
  );
  const rollingPeriodKeysSignature = rollingPeriodKeys.join(',');
  const [supabaseRollingRevenue, setSupabaseRollingRevenue] = useState<
    Record<string, Record<string, number>>
  >({});
  const [supabasePrevMonthW4, setSupabasePrevMonthW4] = useState<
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
      const aggregated = aggregateRollingRevenueFromSupabaseRows({
        weeklyReports,
        monthlySnapshots,
      });
      setSupabaseRollingRevenue(aggregated);
      setSupabasePrevMonthW4(aggregatePrevMonthW4FromWeeklyRows(weeklyReports));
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
      for (const [stId, rec] of Object.entries(studiosMap)) {
        const slug = normalizeMrgStudioSlug(stId);
        if (!slug || !rec) continue;
        const usd = getStudioMonthlyUsd(rec);
        const existingDb = merged[pk]?.[slug];
        // Active period always reflects latest live in-memory edits; other loaded months fill in or upgrade missing DB values
        if (
          pk === resolvedActivePeriodKey ||
          (usd > 0 && (existingDb === undefined || existingDb === 0))
        ) {
          if (!merged[pk]) merged[pk] = {};
          merged[pk][slug] = usd;
        }
      }
    }

    return merged;
  }, [
    supabaseRollingRevenue,
    store.records,
    rollingPeriodKeys,
    resolvedActivePeriodKey,
  ]);

  const fxRate = store.fxRate || 17000;

  const availableUnits = useMemo(
    () =>
      buildExecutiveUnitsFromStore({
        studioIds: allowedStudioIds,
        records: store.records,
        activeMonth,
        fxRate,
        renstraByStudio: store.renstraByStudio,
        studioProfiles: store.studioProfiles,
      }).map((unit) => {
        const prof = resolveStudioDisplayProfile(
          store.studioProfiles,
          unit.studioId
        );
        const liveCoord = resolveLiveStudioCoordinator({
          studioId: unit.studioId,
          adminCoordinator: prof?.coordinator,
          studioProfiles: store.studioProfiles,
          fallbackCoordinator: unit.coordinator,
        });
        const liveName = (prof?.name ?? '').trim() || unit.name;
        const liveUnitType =
          prof?.unitType === 'project' || prof?.unitType === 'studio'
            ? prof.unitType
            : unit.unitType;
        const liveMarkets =
          Array.isArray(prof?.activeMarkets) && prof.activeMarkets.length > 0
            ? prof.activeMarkets
            : unit.markets;
        return {
          ...unit,
          name: liveName,
          shortName:
            liveName !== unit.name ? liveName : unit.shortName,
          unitType: liveUnitType,
          coordinator: liveCoord,
          niche: (prof?.niche ?? '').trim() || unit.niche,
          markets: liveMarkets,
        };
      }),
    [
      allowedStudioIds,
      store.records,
      activeMonth,
      fxRate,
      store.renstraByStudio,
      store.studioProfiles,
    ]
  );

  const [reportCadence, setReportCadence] =
    useState<ReportDeckCadence>('monthly');
  const [selectedWeek, setSelectedWeek] = useState<ReportDeckWeekNumber>(() =>
    resolveDefaultWibWeekForPeriod(resolvedActivePeriodKey)
  );
  const [deckTemplateId, setDeckTemplateId] =
    useState<MonthlyDeckTemplateId>('helios');
  const [deckFontMode, setDeckFontMode] =
    useState<MonthlyDeckFontMode>('auto');
  const [selectedModules, setSelectedModules] =
    useState<ReportModuleId[]>(ALL_MODULE_IDS);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>(() =>
    availableUnits.map((u) => u.id)
  );
  const [includeProofAppendix, setIncludeProofAppendix] = useState(false);
  const [busyFormat, setBusyFormat] = useState<
    'pdf' | 'png' | 'csv' | 'doc' | null
  >(null);
  const [quickStudioId, setQuickStudioId] = useState<StudioId>(
    () => allowedStudioIds[0] ?? store.activeStudio
  );
  const [busyQuickPdf, setBusyQuickPdf] = useState<'weekly' | 'monthly' | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const [weeklyCanvaRequest, setWeeklyCanvaRequest] =
    useState<WeeklyCanvaExportRequest | null>(null);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [proofDrawerOpen, setProofDrawerOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedCadence = window.localStorage.getItem(
        REPORT_DECK_CADENCE_STORAGE_KEY
      );
      if (savedCadence) {
        setReportCadence(resolveReportDeckCadence(savedCadence));
      }
      const savedTpl = window.localStorage.getItem(
        REPORT_DECK_TEMPLATE_STORAGE_KEY
      );
      if (savedTpl) {
        setDeckTemplateId(resolveMonthlyDeckTemplate(savedTpl).id);
      }
      const savedFont = window.localStorage.getItem(
        REPORT_DECK_FONT_STORAGE_KEY
      );
      if (savedFont) {
        setDeckFontMode(resolveMonthlyDeckFontMode(savedFont));
      }
    } catch {
      // Ignore localStorage restrictions
    }
  }, []);

  const handleSelectReportCadence = (nextCadence: ReportDeckCadence) => {
    const resolved = resolveReportDeckCadence(nextCadence);
    setReportCadence(resolved);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(REPORT_DECK_CADENCE_STORAGE_KEY, resolved);
      } catch {
        // Ignore storage write errors
      }
    }
  };

  const isWeeklyDeck = reportCadence === 'weekly';
  const weekLabel = `Week ${selectedWeek}`;
  const periodDisplayLabel = isWeeklyDeck
    ? `${activeMonth} · ${weekLabel}`
    : activeMonth;
  const periodUpperLabel = isWeeklyDeck
    ? `${activeMonth.toUpperCase()} · WEEK ${selectedWeek}`
    : activeMonth.toUpperCase();
  const cadenceUpperLabel = isWeeklyDeck ? 'WEEKLY REPORT' : 'MONTHLY REPORT';
  const omzetHeroLabel = isWeeklyDeck
    ? `Total Omzet Mingguan (${weekLabel})`
    : 'Total Omzet Bulanan';
  const omzetHeroSubtitle = isWeeklyDeck
    ? `Akumulasi realisasi omzet seluruh unit Santher (${weekLabel} · ${activeMonth})`
    : `Akumulasi realisasi omzet seluruh unit Santher (${activeMonth})`;

  const handleSelectDeckTemplate = (nextId: MonthlyDeckTemplateId) => {
    const resolved = resolveMonthlyDeckTemplate(nextId).id;
    setDeckTemplateId(resolved);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(REPORT_DECK_TEMPLATE_STORAGE_KEY, resolved);
      } catch {
        // Ignore storage write errors
      }
    }
  };

  const handleSelectDeckFontMode = (nextMode: MonthlyDeckFontMode) => {
    const resolved = resolveMonthlyDeckFontMode(nextMode);
    setDeckFontMode(resolved);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(REPORT_DECK_FONT_STORAGE_KEY, resolved);
      } catch {
        // Ignore storage write errors
      }
    }
  };

  const activeTemplate = useMemo(
    () => resolveMonthlyDeckTemplate(deckTemplateId),
    [deckTemplateId]
  );
  const activeFontSpec = useMemo(
    () => resolveMonthlyDeckFontSpec(activeTemplate.id, deckFontMode),
    [activeTemplate.id, deckFontMode]
  );

  const P = activeTemplate.palette;
  const ST = activeTemplate.style;
  const isBoardroom = activeTemplate.id === 'boardroom';
  const isMinimal = activeTemplate.id === 'minimal';
  const isEditorial = activeTemplate.id === 'editorial';
  const isNordic = activeTemplate.id === 'nordic';
  const isLedger = activeTemplate.id === 'ledger';

  useEffect(() => {
    if (
      allowedStudioIds.length > 0 &&
      !allowedStudioIds.includes(quickStudioId)
    ) {
      setQuickStudioId(allowedStudioIds[0]);
    }
  }, [allowedStudioIds, quickStudioId]);

  useEffect(() => {
    const allowedSet = new Set(availableUnits.map((u) => u.id));
    setSelectedUnitIds((prev) => {
      const kept = prev.filter((id) => allowedSet.has(id));
      if (kept.length > 0 && allowedStudioIds.length > 1) return kept;
      return availableUnits.map((u) => u.id);
    });
  }, [availableUnits, allowedStudioIds.length]);

  const activeUnits = useMemo(() => {
    const picked = availableUnits.filter((u) => selectedUnitIds.includes(u.id));
    return picked.length > 0 ? picked : availableUnits;
  }, [availableUnits, selectedUnitIds]);

  const prevRollingPeriodKey = rollingPeriodKeys[3] ?? '';

  const studioSlidesWithLogos: DeckStudioSlideItem[] = useMemo(
    () =>
      sortUnitsForMonthlyDeck(
        activeUnits.map((u) => {
          const mrg = buildStudioRollingMrgSeries({
            studioSlug: u.slug,
            studioId: u.studioId,
            activePeriodKey: resolvedActivePeriodKey,
            activeMonth,
            activeMonthUsd: u.activeMonthUsd,
            liveRevenueByPeriodAndStudio,
          });
          const studioRec = getSafeStudioMonthlyRecord(
            store,
            activeMonth,
            u.studioId
          );
          const weeklyAccounts: WeeklyAccountBreakdownItem[] = (
            studioRec.accounts ?? []
          ).map((acc) => {
            const rawAdminNotes = acc.last7Days?.adminNotes;
            const normalizedAdminNotes = Array.isArray(rawAdminNotes)
              ? rawAdminNotes
                  .map((line) => String(line ?? '').trim())
                  .filter(Boolean)
                  .join('\n')
              : String(rawAdminNotes ?? '').trim();
            return {
              id: acc.id,
              name: acc.name,
              platform: normalizePlatformDisplay(acc.platform || 'Lain-lain'),
              w1: Number(acc.w1) || 0,
              w2: Number(acc.w2) || 0,
              w3: Number(acc.w3) || 0,
              w4: Number(acc.w4) || 0,
              adminNotes: normalizedAdminNotes || null,
            };
          });
          const weeklyNotes: string[] = Array.from(
            new Set(
              weeklyAccounts
                .flatMap((acc) => (acc.adminNotes ?? '').split(/\r?\n/))
                .map((line) => line.trim())
                .filter(Boolean)
            )
          );
          const canonicalSlug = normalizeMrgStudioSlug(u.slug || u.studioId);
          const prevMonthW4Usd =
            (canonicalSlug && prevRollingPeriodKey
              ? supabasePrevMonthW4[prevRollingPeriodKey]?.[canonicalSlug]
              : undefined) ?? 0;

          return {
            ...u,
            julUsd: mrg.julUsd,
            aguUsd: mrg.aguUsd,
            sepUsd: mrg.sepUsd,
            oktUsd: mrg.oktUsd,
            logoUrl: getStudioLogoUrl(u.studioId, store.studioProfiles),
            equityItems: store.equityItemsByStudio[u.studioId] ?? [],
            weeklyAccounts,
            weeklyNotes,
            prevMonthW4Usd,
          };
        })
      ),
    [
      activeUnits,
      resolvedActivePeriodKey,
      activeMonth,
      liveRevenueByPeriodAndStudio,
      prevRollingPeriodKey,
      supabasePrevMonthW4,
      store,
    ]
  );

  const unitSummaryLabel = useMemo(
    () => formatEcosystemUnitSummary(activeUnits.map((u) => u.studioId), ' · '),
    [activeUnits]
  );

  const allAvailableSummaryLabel = useMemo(
    () =>
      formatEcosystemUnitSummary(availableUnits.map((u) => u.studioId), ' · '),
    [availableUnits]
  );

  const [liveHrMembers, setLiveHrMembers] = useState<
    HrLiveMemberCountInput[] | null
  >(null);
  const [liveHrTalents, setLiveHrTalents] = useState<
    HrLiveTalentCountInput[] | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    type MembersResp = { ok?: boolean; members?: HrLiveMemberCountInput[] };
    type TalentsResp = { ok?: boolean; talents?: HrLiveTalentCountInput[] };

    Promise.all([
      fetchJsonCached<MembersResp>('/api/hr/members').catch(() => null),
      fetchJsonCached<TalentsResp>('/api/hr/talents').catch(() => null),
    ]).then(([membersRes, talentsRes]) => {
      if (cancelled) return;
      if (membersRes?.ok && Array.isArray(membersRes.members)) {
        setLiveHrMembers(membersRes.members);
      }
      if (talentsRes?.ok && Array.isArray(talentsRes.talents)) {
        setLiveHrTalents(talentsRes.talents);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const activeEcosystemStudioIds = useMemo(
    () => getActiveStudioIds(store.studioProfiles, STUDIO_LIST),
    [store.studioProfiles]
  );

  const accountStudioMap = useMemo(() => {
    const map = new Map<string, string>();
    const activeMonthRecs = store.records[activeMonth];
    if (!activeMonthRecs) return map;
    for (const stId of STUDIO_LIST) {
      const slug = STUDIO_ID_TO_SLUG[stId];
      const rec = activeMonthRecs[stId];
      for (const acc of rec?.accounts ?? []) {
        map.set(acc.id, slug);
      }
    }
    return map;
  }, [store.records, activeMonth]);

  const totalTeamMembers = useMemo(() => {
    if (liveHrMembers !== null || liveHrTalents !== null) {
      const effectiveMembers: HrLiveMemberCountInput[] =
        liveHrMembers ??
        viewerProfiles.map((p) => ({
          id: p.id,
          email: p.email,
          full_name: p.name,
          tier: getViewerTier(p),
          isCustomTier: p.isCustomTier,
          roleLabel: p.role,
          division: p.division ?? p.role,
          studioSlugs: p.allowedStudios,
          financeSlugs: p.financeStudios,
          assignedAccounts: p.assignedAccounts,
          status: p.status ?? 'Active',
        }));
      const liveTotal = computeLiveHrTotalTeamMembers({
        members: effectiveMembers,
        talents: liveHrTalents ?? [],
        studioProfiles: store.studioProfiles,
        accountStudioMap,
      });
      if (liveTotal > 0) return liveTotal;
    }

    const activeDbCount = viewerProfiles.filter(
      (p) =>
        (p.status ?? 'Active') === 'Active' &&
        !getHrMemberArchiveState(
          {
            tier: getViewerTier(p),
            isCustomTier: p.isCustomTier,
            roleLabel: p.role,
            division: p.division ?? p.role,
            allowedStudios: p.allowedStudios,
            financeStudios: p.financeStudios,
            assignedAccounts: p.assignedAccounts,
            isActive: (p.status ?? 'Active') === 'Active',
          },
          store.studioProfiles,
          accountStudioMap
        ).isArchived
    ).length;
    return activeDbCount >= 30
      ? activeDbCount
      : getTotalActiveTeamMembers(store.hrMembers, store.studioProfiles);
  }, [
    liveHrMembers,
    liveHrTalents,
    viewerProfiles,
    store.hrMembers,
    store.studioProfiles,
    accountStudioMap,
  ]);

  const isAllAvailableSelected =
    availableUnits.length > 0 && activeUnits.length === availableUnits.length;
  const isAllEcosystemSelected =
    availableUnits.length > 0 &&
    availableUnits.length === activeEcosystemStudioIds.length &&
    isAllAvailableSelected;

  const visibleClusterPresets = useMemo(() => {
    return CLUSTER_PRESETS.map((preset) => {
      const presetSlugSet = new Set(preset.slugs);
      const matchingUnits = availableUnits.filter((u) =>
        presetSlugSet.has(u.slug)
      );
      return {
        ...preset,
        activeSlugs: matchingUnits.map((u) => u.slug),
        matchingUnitIds: matchingUnits.map((u) => u.id),
        label: `${preset.baseName} (${formatEcosystemUnitSummary(
          matchingUnits.map((u) => u.studioId),
          ' · '
        )})`,
      };
    }).filter((preset) => preset.activeSlugs.length > 0);
  }, [availableUnits]);

  const isClusterPresetActive = (slugs: readonly StudioSlug[]): boolean => {
    if (slugs.length === 0) return false;
    const slugSet = new Set(slugs);
    const matching = availableUnits.filter((u) => slugSet.has(u.slug));
    return (
      matching.length === slugs.length &&
      activeUnits.length === matching.length &&
      activeUnits.every((u) => slugSet.has(u.slug))
    );
  };

  const exportPackage = useMemo(
    () =>
      buildGeneralReportExportPackage({
        selectedModules,
        units: activeUnits,
        activeMonth,
        fxRate,
        viewerName: store.currentViewer.name,
        viewerRole: store.currentViewer.role,
        hrMembers: store.hrMembers,
        isAllStudiosSelected: isAllEcosystemSelected,
        studioProfiles: store.studioProfiles,
        totalTeamMembers,
      }),
    [
      selectedModules,
      activeUnits,
      activeMonth,
      fxRate,
      store.currentViewer.name,
      store.currentViewer.role,
      store.hrMembers,
      isAllEcosystemSelected,
      store.studioProfiles,
      totalTeamMembers,
    ]
  );

  const getUnitHeadlineUsd = (u: DeckStudioSlideItem): number =>
    isWeeklyDeck
      ? getWeekUsdFromValues(
          { w1: u.w1Usd, w2: u.w2Usd, w3: u.w3Usd, w4: u.w4Usd },
          selectedWeek
        )
      : u.activeMonthUsd;

  const omsetSorted = useMemo(
    () =>
      [...studioSlidesWithLogos].sort(
        (a, b) =>
          (isWeeklyDeck
            ? getWeekUsdFromValues(
                { w1: b.w1Usd, w2: b.w2Usd, w3: b.w3Usd, w4: b.w4Usd },
                selectedWeek
              )
            : b.activeMonthUsd) -
          (isWeeklyDeck
            ? getWeekUsdFromValues(
                { w1: a.w1Usd, w2: a.w2Usd, w3: a.w3Usd, w4: a.w4Usd },
                selectedWeek
              )
            : a.activeMonthUsd)
      ),
    [studioSlidesWithLogos, isWeeklyDeck, selectedWeek]
  );
  const equitySorted = useMemo(
    () =>
      [...studioSlidesWithLogos].sort((a, b) => b.totalEquity - a.totalEquity),
    [studioSlidesWithLogos]
  );
  const marketBreakdown = useMemo(
    () =>
      isWeeklyDeck
        ? computeWeeklyMarketBreakdown({
            units: studioSlidesWithLogos,
            selectedWeek,
            normalizePlatform: normalizePlatformDisplay,
          })
        : computeMarketBreakdownAcrossUnits(activeUnits),
    [isWeeklyDeck, studioSlidesWithLogos, selectedWeek, activeUnits]
  );

  const omsetTotals = useMemo(() => {
    const monthly = summarizeStudioMonthly(
      omsetSorted.map((u) => ({
        w1: u.w1Usd,
        w2: u.w2Usd,
        w3: u.w3Usd,
        w4: u.w4Usd,
      })),
      fxRate
    );
    const activeUsd = isWeeklyDeck
      ? getWeekUsdFromValues(
          {
            w1: monthly.w1Usd,
            w2: monthly.w2Usd,
            w3: monthly.w3Usd,
            w4: monthly.w4Usd,
          },
          selectedWeek
        )
      : monthly.totalUsd;
    const activeIdr = isWeeklyDeck
      ? roundIdr(activeUsd * fxRate)
      : monthly.totalIdr;
    return {
      usd: activeUsd,
      idr: activeIdr,
      w1: monthly.w1Usd,
      w2: monthly.w2Usd,
      w3: monthly.w3Usd,
      w4: monthly.w4Usd,
    };
  }, [omsetSorted, fxRate, isWeeklyDeck, selectedWeek]);

  const maxUnitUsd = Math.max(
    1,
    omsetSorted[0] ? getUnitHeadlineUsd(omsetSorted[0]) : 1
  );

  const financialTotals = useMemo(() => {
    const kasTabunganTotal = roundIdr(
      equitySorted.reduce((s, u) => s + u.kasTabungan, 0)
    );
    const kasEquityTotal = roundIdr(
      equitySorted.reduce((s, u) => s + u.totalEquity, 0)
    );
    const danaLainTotal = roundIdr(
      Math.max(0, kasEquityTotal - kasTabunganTotal)
    );
    const kasLikuidPct =
      kasEquityTotal > 0
        ? Math.round((kasTabunganTotal / kasEquityTotal) * 100)
        : 0;
    const totalCpmIdr = calculateStudioFFSummary(
      equitySorted.map((u) => ({ nominal: u.cpmIdr })),
      []
    ).totalCpmIdr;
    return {
      kasTabunganTotal,
      kasEquityTotal,
      danaLainTotal,
      kasLikuidPct,
      totalCpmIdr,
    };
  }, [equitySorted]);

  const overviewScale = useMemo(
    () =>
      computeOverviewScaleSummary({
        units: studioSlidesWithLogos,
        totalKasEkuitasIdr: financialTotals.kasEquityTotal,
        totalCpmIdr: financialTotals.totalCpmIdr,
        totalTeamMembers,
      }),
    [
      studioSlidesWithLogos,
      financialTotals.kasEquityTotal,
      financialTotals.totalCpmIdr,
      totalTeamMembers,
    ]
  );

  const appendixEligibleCount = useMemo(
    () =>
      studioSlidesWithLogos.filter((u) => (u.equityItems?.length ?? 0) > 0)
        .length,
    [studioSlidesWithLogos]
  );

  const showCoverAndOverview = selectedModules.includes('cover_global');
  const showOmsetTable = selectedModules.includes('omset_rekap');
  const showKasEquityTable = selectedModules.includes('kas_ekuitas');
  const showStudioPages = selectedModules.includes('studio_ff_notes');

  const deckSlides: DeckSlideItem[] = useMemo(() => {
    const list: DeckSlideItem[] = [];
    if (showCoverAndOverview) {
      list.push({ id: 'cover', label: 'Cover', kind: 'cover' });
      list.push({ id: 'overview', label: 'Overview', kind: 'overview' });
    }
    if (showOmsetTable) {
      list.push({ id: 'omset', label: 'Omzet Studio', kind: 'omset' });
    }
    if (showKasEquityTable) {
      list.push({
        id: 'kas-ekuitas',
        label: 'Kas + Ekuitas',
        kind: 'kas_ekuitas',
      });
    }
    if (showStudioPages && studioSlidesWithLogos.length > 0) {
      list.push({ id: 'divider', label: 'Studio Report', kind: 'divider' });
      studioSlidesWithLogos.forEach((u, sIdx) => {
        list.push({
          id: `studio-${u.id}`,
          label: u.name,
          kind: 'studio',
          unit: u,
          studioIndex: sIdx,
        });
        if (includeProofAppendix && (u.equityItems?.length ?? 0) > 0) {
          list.push({
            id: `proof-${u.id}`,
            label: `Bukti SS · ${u.name}`,
            kind: 'proof_appendix',
            unit: u,
          });
        }
      });
    }
    if (list.length > 0) {
      list.push({ id: 'closing', label: 'Terima Kasih', kind: 'closing' });
    }
    return list;
  }, [
    showCoverAndOverview,
    showOmsetTable,
    showKasEquityTable,
    showStudioPages,
    studioSlidesWithLogos,
    includeProofAppendix,
  ]);

  useEffect(() => {
    if (activeSlideIndex >= deckSlides.length && deckSlides.length > 0) {
      setActiveSlideIndex(0);
    }
  }, [activeSlideIndex, deckSlides.length]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        setActiveSlideIndex((prev) =>
          Math.min(Math.max(0, deckSlides.length - 1), prev + 1)
        );
      } else if (e.key === 'ArrowLeft') {
        setActiveSlideIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deckSlides.length]);

  const toggleModule = (modId: ReportModuleId) => {
    setSelectedModules((prev) =>
      prev.includes(modId)
        ? prev.filter((id) => id !== modId)
        : [...prev, modId]
    );
  };

  const toggleUnit = (unitId: string) => {
    if (isStudioLocked && availableUnits.length <= 1) return;
    setSelectedUnitIds((prev) => {
      if (prev.includes(unitId)) {
        if (prev.length === 1) return prev;
        return prev.filter((id) => id !== unitId);
      }
      return [...prev, unitId];
    });
  };

  const filePrefix = `Santher_Full_Report_${activeMonth.replace(/\s+/g, '_')}`;

  async function handleQuickStudioPdfDownload(kind: 'weekly' | 'monthly') {
    if (busyQuickPdf || busyFormat) return;
    setExportError(null);
    setBusyQuickPdf(kind);
    try {
      const targetStudio = allowedStudioIds.includes(quickStudioId)
        ? quickStudioId
        : (allowedStudioIds[0] ?? store.activeStudio);
      const rec = getSafeStudioMonthlyRecord(store, activeMonth, targetStudio);
      const roster = STUDIO_ROSTERS[targetStudio];
      const liveStudioProf = resolveStudioDisplayProfile(
        store.studioProfiles,
        targetStudio
      );
      const liveQuickCoordinator = resolveLiveStudioCoordinator({
        studioId: targetStudio,
        adminCoordinator: liveStudioProf?.coordinator,
        studioProfiles: store.studioProfiles,
        fallbackCoordinator: rec.coordinator,
      });
      const liveQuickNiche =
        (liveStudioProf?.niche ?? '').trim() ||
        roster?.niche ||
        'Creative Digital Studio';
      const renstra = store.renstraByStudio?.[targetStudio];
      const slug = STUDIO_ID_TO_SLUG[targetStudio];

      const picByKey = new Map<string, string>();
      const liveMetaById = new Map<string, { name: string; platform: string }>();
      for (const vp of viewerProfiles) {
        if (vp.status === 'Inactive' || !vp.name?.trim()) continue;
        for (const ref of vp.assignedAccounts ?? []) {
          const k = ref.trim().toLowerCase();
          if (k && !picByKey.has(k)) picByKey.set(k, vp.name.trim());
        }
      }
      if (slug) {
        try {
          const apiJson = await fetchJsonCached<{
            ok?: boolean;
            accounts?: Array<{ id: string; name: string; platform: string }>;
            studioUsers?: Array<{
              full_name: string;
              assigned_account_ids?: string[] | null;
              is_active?: boolean;
            }>;
          }>(`/api/accounts?studioId=${encodeURIComponent(slug)}`);
          for (const a of apiJson?.accounts ?? []) {
            if (a.id)
              liveMetaById.set(a.id, { name: a.name, platform: a.platform });
          }
          for (const u of apiJson?.studioUsers ?? []) {
            if (u.is_active === false || !u.full_name?.trim()) continue;
            for (const ref of u.assigned_account_ids ?? []) {
              const k = ref.trim().toLowerCase();
              if (k) picByKey.set(k, u.full_name.trim());
            }
          }
        } catch {
          // Offline / fallback to hydrated store cleanly
        }
      }

      const studioOrders = store.orderEntries[targetStudio] ?? [];
      const hasLiveOrders = studioOrders.length > 0;
      const ordByAcc = new Map<
        string,
        { wip: number; revision: number; waitlist: number; done: number }
      >();
      if (hasLiveOrders) {
        for (const entry of studioOrders) {
          const stLow = (entry.status ?? '').toLowerCase();
          if (
            stLow === 'cancelled' ||
            stLow === 'canceled' ||
            stLow === 'refunded'
          ) {
            continue;
          }
          const b = ordByAcc.get(entry.accountId) ?? {
            wip: 0,
            revision: 0,
            waitlist: 0,
            done: 0,
          };
          if (entry.isDone || stLow === 'done') b.done += 1;
          else if (stLow === 'revision') b.revision += 1;
          else if (stLow === 'waitlist') b.waitlist += 1;
          else b.wip += 1;
          ordByAcc.set(entry.accountId, b);
        }
      }

      const pdfAccounts = rec.accounts.map((acc) => {
        const dbMeta = liveMetaById.get(acc.id);
        const liveName = dbMeta?.name || acc.name;
        const livePlat = normalizePlatformDisplay(
          dbMeta?.platform || acc.platform
        );
        const pic =
          picByKey.get(acc.id.trim().toLowerCase()) ??
          picByKey.get(liveName.trim().toLowerCase()) ??
          picByKey.get(acc.name.trim().toLowerCase()) ??
          (acc.adminName?.trim() || 'Belum di-assign');
        const liveOrd = ordByAcc.get(acc.id);
        return {
          id: acc.id,
          name: liveName,
          adminName: pic,
          platform: livePlat,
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

      const allKpis = rec.accounts.flatMap((a) => a.kpiChecklist ?? []);
      const studioNotes = [
        ...(renstra?.strategicNotes ?? []),
        ...(rec.notes?.map((n) => n.text) ?? []),
      ].filter(Boolean);
      const safeStudioPart = targetStudio.replace(/\s+/g, '_');
      const safePeriodPart = activeMonth.replace(/\s+/g, '_');

      let blob: Blob;
      let downloadName: string;

      let quickHrMembers: StudioDeckHrMemberInput[] = [];
      let quickHrTalents: StudioDeckHrTalentInput[] = [];
      try {
        const [hrRes, talentRes] = await Promise.allSettled([
          fetchJsonCached<{
            ok?: boolean;
            members?: StudioDeckHrMemberInput[];
          }>('/api/hr/members', { ttlMs: 60_000 }),
          slug
            ? fetchJsonCached<{
                ok?: boolean;
                talents?: StudioDeckHrTalentInput[];
              }>(
                `/api/hr/talents?studioId=${encodeURIComponent(slug)}&activeOnly=1`,
                { ttlMs: 60_000 }
              )
            : Promise.resolve(null),
        ]);
        if (hrRes.status === 'fulfilled' && Array.isArray(hrRes.value?.members)) {
          quickHrMembers = hrRes.value.members;
        }
        if (
          talentRes.status === 'fulfilled' &&
          Array.isArray(talentRes.value?.talents)
        ) {
          quickHrTalents = talentRes.value.talents;
        }
      } catch {
        // Non-fatal fallback
      }

      if (kind === 'weekly') {
        // Weekly uses the studio's own report template; team notes are typed
        // in a pop-up first, which then builds and downloads the PDF.
        setWeeklyCanvaRequest({
          payload: {
          studioId: targetStudio,
          studioSlug: slug,
          studioName: (liveStudioProf?.name ?? '').trim() || targetStudio,
          niche: liveQuickNiche,
          coordinator: liveQuickCoordinator,
          adminCoordinator: liveStudioProf?.coordinator,
          studioProfiles: store.studioProfiles,
          activePeriodKey: resolvedActivePeriodKey,
          activeMonth,
          activeWeek: `w${selectedWeek}`,
          fxRate,
          studioLogoUrl: resolveAbsoluteAssetUrl(
            getStudioLogoUrl(targetStudio, store.studioProfiles)
          ),
          brandLogoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
          templateId: activeTemplate.id,
          fontMode: deckFontMode,
          scopeMode: 'studio',
          accounts: pdfAccounts,
          orderEntries: studioOrders,
          kpiItems: allKpis,
          monthlyGoal: renstra?.monthlyGoal,
          studioNotes,
          hrMembers: quickHrMembers,
          hrTalents: quickHrTalents,
          liveRevenueByPeriodAndStudio,
          },
          fileName: `Santher_Weekly_Report_${safeStudioPart}_${safePeriodPart}_W${selectedWeek}.pdf`,
        });
        return;
      } else {
        const { generateStudioMonthlyReportPdfBlob } = await import(
          '@/components/reports/studio-monthly-report-pdf'
        );
        const eqItems = store.equityItemsByStudio[targetStudio] ?? [];
        const verifiedEq =
          eqItems.length > 0 ? getStudioVerifiedEquity(eqItems) : null;
        const kasEquityIdr = verifiedEq
          ? verifiedEq.verifiedNetIDR
          : getStudioTotalEquityIdr(rec.equity);
        const kasTabunganIdr = verifiedEq
          ? verifiedEq.byCategoryVerifiedIDR.bank +
            verifiedEq.byCategoryVerifiedIDR.safety_fund
          : (rec.equity?.kas_bank ?? 0) + (rec.equity?.dana_pengaman ?? 0);
        const cpmIdr = getStudioCpmIdr(rec);
        const revIdr = getStudioMonthlyIdr(rec, fxRate);
        const ff = calculateStudioFFSummary(
          rec.expenseGroups.flatMap((g) => g.items),
          [{ nominal: revIdr }]
        );
        const studioOutsource = store.outsourceEntries?.[targetStudio] ?? [];
        const quickRollingSeries = buildStudioRollingMrgSeries({
          studioSlug: STUDIO_ID_TO_SLUG[targetStudio],
          studioId: targetStudio,
          activePeriodKey: resolvedActivePeriodKey,
          activeMonth,
          activeMonthUsd: getStudioMonthlyUsd(rec),
          liveRevenueByPeriodAndStudio,
        });
        const monthlyTrend = quickRollingSeries.points.map((pt) => ({
          label: pt.label,
          usd: pt.val,
          isActive: pt.active,
        }));

        blob = await generateStudioMonthlyReportPdfBlob({
          studioId: targetStudio,
          studioSlug: slug,
          studioName: (liveStudioProf?.name ?? '').trim() || targetStudio,
          niche: liveQuickNiche,
          coordinator: liveQuickCoordinator,
          adminCoordinator: liveStudioProf?.coordinator,
          studioProfiles: store.studioProfiles,
          activePeriodKey: resolvedActivePeriodKey,
          activeMonth,
          fxRate,
          studioLogoUrl: resolveAbsoluteAssetUrl(
            getStudioLogoUrl(targetStudio, store.studioProfiles)
          ),
          brandLogoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
          templateId: activeTemplate.id,
          fontMode: deckFontMode,
          accounts: pdfAccounts,
          orderEntries: studioOrders,
          monthlyTrend,
          kasEquityIdr,
          kasTabunganIdr,
          cpmIdr,
          netProfitIdr: ff.netProfitIdr,
          outsourceEntries: studioOutsource,
          hrMembers: quickHrMembers,
          hrTalents: quickHrTalents,
          adminMarketing: roster?.adminMarketing ?? [],
          talentProduksi: roster?.talentProduksi ?? [],
          kpiItems: allKpis,
          monthlyGoal: renstra?.monthlyGoal,
          actionPlan: renstra?.actionPlan,
          studioNotes,
          liveRevenueByPeriodAndStudio,
        });
        downloadName = `Santher_Monthly_Report_${safeStudioPart}_${safePeriodPart}.pdf`;
      }

      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = downloadName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error(`Failed to export ${kind} studio PDF:`, err);
      setExportError(
        err instanceof Error
          ? `Gagal mengekspor ${kind === 'weekly' ? 'Weekly' : 'Monthly'} Report PDF: ${err.message}`
          : 'Gagal mengekspor PDF laporan studio.'
      );
    } finally {
      setBusyQuickPdf(null);
    }
  }

  async function handleDownload(fmt: 'pdf' | 'png' | 'csv' | 'doc') {
    if (busyFormat || selectedModules.length === 0) return;
    setExportError(null);
    setBusyFormat(fmt);
    try {
      if (fmt === 'pdf') {
        const { generateMonthlyReportPdfBlob } = await import(
          '@/components/reports/monthly-report-pdf'
        );
        const resolvedUnits = studioSlidesWithLogos.map((u) => ({
          ...u,
          logoUrl: resolveAbsoluteAssetUrl(u.logoUrl),
          equityItems: (u.equityItems ?? []).map((item) => {
            const shots = getEquityItemProofList(item).map((sh) => ({
              ...sh,
              url: resolveAbsoluteAssetUrl(sh.url) ?? sh.url,
            }));
            return {
              ...item,
              proofUrls: shots,
              proofImageUrl: shots[0]?.url ?? null,
            };
          }),
        }));

        const blob = await generateMonthlyReportPdfBlob({
          activeMonth,
          activePeriodKey: resolvedActivePeriodKey,
          liveRevenueByPeriodAndStudio,
          reportCadence,
          selectedWeek,
          templateId: activeTemplate.id,
          fontMode: deckFontMode,
          brandLogoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
          fxRate,
          units: resolvedUnits,
          markets: marketBreakdown,
          totalUsahaLabel: unitSummaryLabel,
          totalTeamMembers,
          includeCoverAndOverview: showCoverAndOverview,
          includeOmsetTable: showOmsetTable,
          includeKasEquityTable: showKasEquityTable,
          includeStudioSlides: showStudioPages,
          includeProofAppendix,
        });

        const blobUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = blobUrl;
        anchor.download = formatDeckPdfFilename({
          cadence: reportCadence,
          activeMonth,
          selectedWeek,
          templateId: activeTemplate.id,
          fontMode: deckFontMode,
          includeProofAppendix,
        });
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(blobUrl);
      } else if (fmt === 'png') {
        const { exportExecutiveDeckToPng } = await import('@/lib/export-utils');
        await exportExecutiveDeckToPng(exportPackage.slides, filePrefix);
      } else if (fmt === 'csv') {
        const { exportExecutiveDataToCsv } = await import('@/lib/export-utils');
        exportExecutiveDataToCsv(exportPackage.csvRows, filePrefix);
      } else {
        const { exportExecutiveReportToDoc } = await import('@/lib/export-utils');
        exportExecutiveReportToDoc({
          docTitle: exportPackage.docTitle,
          docSubtitle: exportPackage.docSubtitle,
          docSections: exportPackage.docSections,
          fileNamePrefix: filePrefix,
        });
      }
    } catch (err) {
      console.error(`Failed to export ${fmt.toUpperCase()}:`, err);
      setExportError(
        err instanceof Error
          ? `Gagal mengekspor laporan (${fmt.toUpperCase()}): ${err.message}`
          : `Gagal mengekspor laporan (${fmt.toUpperCase()}).`
      );
    } finally {
      setBusyFormat(null);
    }
  }

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-8">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat Laporan Santher...
        </span>
      </div>
    );
  }

  const currentSlide = deckSlides[activeSlideIndex] ?? deckSlides[0] ?? null;
  const activeDrawerStudio: StudioId =
    currentSlide?.kind === 'studio' || currentSlide?.kind === 'proof_appendix'
      ? currentSlide.unit.studioId
      : (allowedStudioIds[0] ?? store.activeStudio);

  const cardRadiusStyle = `${ST.cardRadiusPt}px`;
  const innerRadiusStyle = `${ST.innerRadiusPt}px`;
  const pillRadiusStyle = `${ST.pillRadiusPt}px`;
  const borderWidthStyle = `${ST.borderWidthPt}px`;

  const renderPreviewOverviewKpiGrid = (isFourCols = false) => {
    const idxPrefix = (n: string) => (ST.sectionNumberPrefix ? `[${n}] ` : '');

    return (
      <div
        className={
          isFourCols
            ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 flex-1'
            : 'grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1'
        }
      >
        {/* Top-Left: TOTAL KAS + EKUITAS */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderColor: P.border,
            borderWidth: borderWidthStyle,
            borderTopWidth: isLedger ? borderWidthStyle : '3px',
            borderTopColor: isLedger ? P.border : P.accent,
            borderRadius: cardRadiusStyle,
          }}
          className="p-5 flex flex-col justify-between min-h-[132px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              style={{
                color: P.inkSecondary,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="text-[10px] font-bold uppercase tracking-wider"
            >
              {idxPrefix('02')}Total Kas + Ekuitas
            </span>
            <span
              style={{
                backgroundColor: P.surplusBg,
                color: P.surplusInk,
                borderRadius: pillRadiusStyle,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="px-2.5 py-0.5 text-[10px] font-bold tabular-nums"
            >
              {financialTotals.kasLikuidPct}% Likuid
            </span>
          </div>
          <div>
            <div
              style={{
                color: P.ink,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className={`${isFourCols ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl'} font-bold tabular-nums`}
            >
              {formatIDR(financialTotals.kasEquityTotal)}
            </div>
            <p style={{ color: P.inkSecondary }} className="text-[11px] mt-1">
              Kas tabungan likuid &amp; dana tertahan (
              {overviewScale.totalUnits} unit)
            </p>
          </div>
        </div>

        {/* Top-Right: TOTAL PENGELUARAN (CPM) */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderColor: P.border,
            borderWidth: borderWidthStyle,
            borderTopWidth: isLedger ? borderWidthStyle : '3px',
            borderTopColor: isLedger ? P.border : P.barMuted,
            borderRadius: cardRadiusStyle,
          }}
          className="p-5 flex flex-col justify-between min-h-[132px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span
              style={{
                color: P.inkSecondary,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="text-[10px] font-bold uppercase tracking-wider"
            >
              {idxPrefix('03')}Total Pengeluaran (CPM)
            </span>
            <span
              style={{
                backgroundColor: P.accentSurface,
                borderColor: P.accentSurfaceBorder,
                color: P.accentDeep,
                borderRadius: pillRadiusStyle,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="border px-2.5 py-0.5 text-[10px] font-bold tabular-nums"
            >
              {overviewScale.globalRunwayLabel}
            </span>
          </div>
          <div>
            <div
              style={{
                color: P.ink,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className={`${isFourCols ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl'} font-bold tabular-nums`}
            >
              {formatIDR(financialTotals.totalCpmIdr)}
            </div>
            <p style={{ color: P.inkSecondary }} className="text-[11px] mt-1">
              Cost Per Month seluruh unit aktif
            </p>
          </div>
        </div>

        {/* Bottom-Left: TOTAL USAHA AKTIF */}
        <div
          style={{
            backgroundColor: P.porcelain,
            borderColor: P.border,
            borderWidth: borderWidthStyle,
            borderTopWidth: isLedger ? borderWidthStyle : '3px',
            borderTopColor: isLedger ? P.border : P.accent,
            borderRadius: cardRadiusStyle,
          }}
          className="p-5 flex flex-col justify-between min-h-[132px]"
        >
          <span
            style={{
              color: P.inkSecondary,
              fontFamily: activeFontSpec.cssNumericFont,
            }}
            className="text-[10px] font-bold uppercase tracking-wider"
          >
            {idxPrefix('04')}Total Usaha Aktif
          </span>
          <div>
            <div
              style={{
                color: P.ink,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="text-2xl sm:text-3xl font-bold tabular-nums tracking-tight"
            >
              {overviewScale.totalUnits} Unit
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                style={{
                  backgroundColor: P.accentSurface,
                  borderColor: P.accentSurfaceBorder,
                  color: P.accentDeep,
                  borderRadius: pillRadiusStyle,
                  fontFamily: activeFontSpec.cssNumericFont,
                }}
                className="border px-2.5 py-0.5 text-[10.5px] font-bold"
              >
                {overviewScale.studioCount} Studio
              </span>
              {overviewScale.projectCount > 0 && (
                <span
                  style={{
                    backgroundColor: P.sandBg,
                    color: P.sandInk,
                    borderRadius: pillRadiusStyle,
                    fontFamily: activeFontSpec.cssNumericFont,
                  }}
                  className="px-2.5 py-0.5 text-[10.5px] font-bold"
                >
                  {overviewScale.projectCount} Project
                </span>
              )}
            </div>
            <div
              style={{
                backgroundColor: P.borderSoft,
                borderRadius: pillRadiusStyle,
              }}
              className="mt-2.5 h-1.5 w-full overflow-hidden flex"
            >
              <div
                style={{
                  width: `${overviewScale.studioSharePct}%`,
                  backgroundColor: P.accent,
                }}
                className="h-full"
              />
              <div
                style={{
                  width: `${overviewScale.projectSharePct}%`,
                  backgroundColor: P.sandInk,
                }}
                className="h-full"
              />
            </div>
          </div>
        </div>

        {/* Bottom-Right: TOTAL TEAM MEMBER */}
        <div
          style={{
            backgroundColor: P.porcelain,
            borderColor: P.border,
            borderWidth: borderWidthStyle,
            borderTopWidth: isLedger ? borderWidthStyle : '3px',
            borderTopColor: isLedger ? P.border : P.surplusInk,
            borderRadius: cardRadiusStyle,
          }}
          className="p-5 flex flex-col justify-between min-h-[132px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              style={{
                color: P.inkSecondary,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="text-[10px] font-bold uppercase tracking-wider"
            >
              {idxPrefix('05')}Total Team Member
            </span>
            <span
              style={{
                backgroundColor: P.surplusBg,
                color: P.surplusInk,
                borderRadius: pillRadiusStyle,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="px-2.5 py-0.5 text-[10px] font-bold"
            >
              Live HR Sync
            </span>
          </div>
          <div>
            <div
              style={{
                color: P.ink,
                fontFamily: activeFontSpec.cssNumericFont,
              }}
              className="text-2xl sm:text-3xl font-bold tabular-nums tracking-tight"
            >
              {overviewScale.totalTeamMembers} Orang
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                style={{
                  backgroundColor: '#FFFFFF',
                  borderColor: P.border,
                  color: P.inkSecondary,
                  borderRadius: pillRadiusStyle,
                  fontFamily: activeFontSpec.cssNumericFont,
                }}
                className="border px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
              >
                ~{overviewScale.avgMembersPerUnit.toFixed(1)} org / unit
              </span>
              <span
                style={{
                  backgroundColor: '#FFFFFF',
                  borderColor: P.border,
                  color: P.inkSecondary,
                  borderRadius: pillRadiusStyle,
                }}
                className="border px-2.5 py-0.5 text-[10.5px]"
              >
                {overviewScale.totalUnits} unit aktif
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen pb-20 text-zinc-900 dark:text-zinc-100">
      <WeeklyPersonalNotesDialog
        request={weeklyCanvaRequest}
        onClose={() => setWeeklyCanvaRequest(null)}
      />
      <div className="max-w-[1600px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5 md:space-y-7">
        {/* ================= HEADER ================= */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
                {isWeeklyDeck ? 'Weekly Report' : 'Monthly Report'}
              </h1>
              <span className="glass-pill text-xs font-medium">
                {periodDisplayLabel} · {unitSummaryLabel} · {deckSlides.length}{' '}
                Slide 16:9 · {activeTemplate.name}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Deck 16:9 (297mm × 167mm) — Mode Monthly &amp; Weekly (W1–W4),
              Smart Grouping CPM, Wide Multi-Column Notes Update &amp; 6
              Template Eksekutif.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setProofDrawerOpen(true)}
              className="rounded-full bg-[#7A5675] hover:bg-[#664662] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              Kelola Bukti SS Studio &rarr;
            </button>

            <GlobalCommandSearchTrigger
              studioScopeLabel={unitSummaryLabel}
              allowStudioSwitch={false}
              showMonthSelector
              showFxEditor
              exportConfig={{
                fileNamePrefix: filePrefix,
                csvRows: exportPackage.csvRows,
                docTitle: exportPackage.docTitle,
                docSubtitle: exportPackage.docSubtitle,
                docSections: exportPackage.docSections,
                executiveSlides: exportPackage.slides,
                onExportPdf: () => handleDownload('pdf'),
              }}
            />
          </div>
        </header>

        {exportError && (
          <div
            role="alert"
            className="glass-card border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
          >
            <span>{exportError}</span>
            <button
              type="button"
              onClick={() => setExportError(null)}
              aria-label="Tutup pesan error ekspor"
              className="px-1 opacity-75 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {/* ================= TOP CONTROL PANEL ================= */}
        <section className="glass-card p-4 sm:p-6 space-y-5 sm:space-y-6">
          {/* REPORT CADENCE (MONTHLY | WEEKLY) + WEEK SELECTOR (W1–W4) BAR */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#7E5A79]/25 bg-[#7E5A79]/[0.06] dark:bg-[#161419] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Mode Laporan
              </span>
              <div
                role="group"
                aria-label="Pilih Mode Laporan Monthly atau Weekly"
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/[0.1] bg-white/90 dark:bg-[#1E1A24] p-1"
              >
                {(
                  [
                    { id: 'monthly', label: 'Monthly Report' },
                    { id: 'weekly', label: 'Weekly Report' },
                  ] as const
                ).map((opt) => {
                  const active = reportCadence === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectReportCadence(opt.id)}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-all ${
                        active
                          ? 'bg-[#7E5A79] text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {isWeeklyDeck && (
                <div
                  role="group"
                  aria-label="Pilih Minggu Laporan (W1–W4)"
                  className="inline-flex items-center gap-1 rounded-full border border-[#7E5A79]/30 bg-white/90 dark:bg-[#1E1A24] p-1"
                >
                  <span className="pl-2 pr-1 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                    Minggu:
                  </span>
                  {REPORT_DECK_WEEK_OPTIONS.map((wk) => {
                    const active = selectedWeek === wk;
                    return (
                      <button
                        key={`deck-wk-${wk}`}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedWeek(wk)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums transition-all ${
                          active
                            ? 'bg-[#7E5A79] text-white shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                        }`}
                      >
                        W{wk}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <span className="text-[11px] font-medium text-[#7E5A79] dark:text-[#DFC5DA]">
              Periode Aktif: <strong>{periodDisplayLabel}</strong>
            </span>
          </div>
          {/* 6-CARD TEMPLATE LAYOUT + FONT OVERRIDE PICKER BAR */}
          <div className="rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/60 dark:bg-[#161419] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Template Layout PDF &amp; Tipografi
                </span>
                <span className="rounded-full bg-[#7E5A79]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                  {activeTemplate.name} · {activeTemplate.styleTag}
                </span>
              </div>

              {/* Compact Segmented Pill: Font: Auto | Sans | Serif | Mono */}
              <div className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/[0.1] bg-zinc-100/90 dark:bg-[#1E1A24] p-1 self-start sm:self-auto">
                <span className="pl-2 pr-1 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
                  Font:
                </span>
                {MONTHLY_DECK_FONT_MODE_LIST.map((fm) => {
                  const active = deckFontMode === fm.id;
                  return (
                    <button
                      key={fm.id}
                      type="button"
                      title={fm.label}
                      aria-pressed={active}
                      onClick={() => handleSelectDeckFontMode(fm.id)}
                      className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-all ${
                        active
                          ? 'bg-[#7E5A79] text-white shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {fm.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 6-Card Mini-Grid Template Selector */}
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
              {MONTHLY_DECK_TEMPLATE_LIST.map((tplOpt) => {
                const isSelected = tplOpt.id === activeTemplate.id;
                return (
                  <button
                    key={tplOpt.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectDeckTemplate(tplOpt.id)}
                    className={`flex flex-col justify-between gap-2 rounded-xl border p-2.5 text-left transition-all ${
                      isSelected
                        ? 'border-[#7E5A79] ring-2 ring-[#7E5A79]/30 bg-[#7E5A79]/[0.09] dark:bg-[#7E5A79]/[0.2]'
                        : 'border-zinc-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#1C1920] hover:border-[#7E5A79]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center -space-x-1">
                        {tplOpt.swatches.map((hex, sIdx) => (
                          <span
                            key={`${tplOpt.id}-sw-${sIdx}`}
                            style={{ backgroundColor: hex }}
                            className="h-4 w-4 rounded-full border border-zinc-300 dark:border-white/25 shadow-xs"
                          />
                        ))}
                      </div>
                      <span className="rounded-md bg-zinc-200/75 dark:bg-white/10 px-1.5 py-0.5 text-[9px] font-bold text-zinc-700 dark:text-zinc-200 truncate">
                        {tplOpt.styleTag}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[11.5px] font-bold text-zinc-900 dark:text-white truncate">
                        {tplOpt.name}
                      </div>
                      <div className="text-[9.5px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        {tplOpt.shortBadge}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* LEFT 7 COLS: CARD 1 (SLIDE SECTIONS) + CARD 2 (STUDIO & PROJECT SELECTOR) */}
            <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
              {/* Card 1 — 1. Pilih Bagian Slide */}
              <div className="rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/60 dark:bg-[#161419] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    1. Pilih Bagian Slide ({selectedModules.length}/
                    {REPORT_DECK_MODULES.length})
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedModules(ALL_MODULE_IDS)}
                      className="glass-pill px-3 py-1 text-[11px]"
                    >
                      Semua Slide
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedModules([])}
                      className="glass-pill px-3 py-1 text-[11px]"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {REPORT_DECK_MODULES.map((mod) => {
                    const checked = selectedModules.includes(mod.id);
                    return (
                      <label
                        key={mod.id}
                        className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#7A5675]/45 bg-[#7A5675]/[0.09] dark:bg-[#7A5675]/[0.16]'
                            : 'border-zinc-200/70 dark:border-white/[0.06] bg-white/50 dark:bg-[#161419]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleModule(mod.id)}
                          className="mt-0.5 h-4 w-4 rounded accent-[#7A5675]"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-[#7A5675] dark:text-[#C8A2C0]">
                              {mod.number}
                            </span>
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                              {mod.label}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                            {mod.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Card 2 — 2. Pilih Studio & Project (flex-1 aligns bottom flush with Right Column) */}
              <div className="flex-1 rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/60 dark:bg-[#161419] p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    2. Pilih Studio &amp; Project ({unitSummaryLabel})
                  </h2>
                  {availableUnits.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedUnitIds(availableUnits.map((u) => u.id))
                        }
                        className={
                          isAllAvailableSelected
                            ? 'glass-pill-active px-2.5 py-1 text-[11px]'
                            : 'glass-pill px-2.5 py-1 text-[11px]'
                        }
                      >
                        Semua ({allAvailableSummaryLabel})
                      </button>
                      {isAllEcosystemSelected &&
                        visibleClusterPresets.map((preset) => {
                          const active = isClusterPresetActive(preset.activeSlugs);
                          return (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() =>
                                setSelectedUnitIds(preset.matchingUnitIds)
                              }
                              className={
                                active
                                  ? 'glass-pill-active px-2.5 py-1 text-[11px]'
                                  : 'glass-pill px-2.5 py-1 text-[11px]'
                              }
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>

                <div className="flex-1 flex flex-wrap content-start gap-1.5 rounded-xl border border-zinc-200/70 dark:border-white/[0.06] bg-white/50 dark:bg-[#161419] p-3">
                  {availableUnits.map((unit) => {
                    const active = selectedUnitIds.includes(unit.id);
                    const isProj = unit.unitType === 'project';
                    return (
                      <button
                        key={unit.id}
                        type="button"
                        disabled={isStudioLocked && availableUnits.length <= 1}
                        onClick={() => toggleUnit(unit.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors border ${
                          active
                            ? 'bg-[#7A5675] dark:bg-[#8E6889] text-white border-transparent'
                            : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border-zinc-200/80 dark:bg-[#1C1920] dark:text-zinc-300 dark:border-white/[0.08]'
                        }`}
                      >
                        <span>{unit.name}</span>
                        {isProj && (
                          <span
                            className={`rounded-full px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-[#D4B499]/25 text-[#8A6544]'
                            }`}
                          >
                            Project
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* RIGHT 5 COLS: CARD 3 — DOWNLOAD MONTHLY / WEEKLY REPORT (FLUSH TOP-TO-BOTTOM) */}
            <div className="lg:col-span-5 flex flex-col min-w-0">
              <div className="flex-1 rounded-2xl border border-[#7A5675]/30 bg-[#7A5675]/[0.07] dark:bg-[#161419] p-4 flex flex-col justify-between gap-3.5">
                {/* Top: Header + Synced Cadence Switcher + Bukti SS Toggle */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      3. Download{' '}
                      {isWeeklyDeck ? 'Weekly Report' : 'Monthly Report'}
                    </span>
                    <span className="text-[11px] font-medium text-[#7A5675] dark:text-[#C8A2C0]">
                      297mm × 167mm · {activeTemplate.name} (Font:{' '}
                      {deckFontMode.toUpperCase()})
                    </span>
                  </div>

                  {/* Synced Compact Cadence Switcher (Monthly | Weekly + W1–W4) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#1E1A23] px-2.5 py-2">
                    <div
                      role="group"
                      aria-label="Sinkronisasi Mode Monthly atau Weekly"
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/[0.1] bg-zinc-100/90 dark:bg-[#161419] p-0.5"
                    >
                      {(
                        [
                          { id: 'monthly', label: 'Monthly Report' },
                          { id: 'weekly', label: 'Weekly Report' },
                        ] as const
                      ).map((opt) => {
                        const active = reportCadence === opt.id;
                        return (
                          <button
                            key={`card3-cadence-${opt.id}`}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleSelectReportCadence(opt.id)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all ${
                              active
                                ? 'bg-[#7E5A79] text-white shadow-xs'
                                : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    {isWeeklyDeck ? (
                      <div className="inline-flex items-center gap-1">
                        {REPORT_DECK_WEEK_OPTIONS.map((wk) => {
                          const active = selectedWeek === wk;
                          return (
                            <button
                              key={`card3-wk-${wk}`}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setSelectedWeek(wk)}
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums transition-all ${
                                active
                                  ? 'bg-[#7E5A79] text-white shadow-xs'
                                  : 'bg-zinc-100 dark:bg-[#161419] text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                              }`}
                            >
                              W{wk}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                        {periodDisplayLabel}
                      </span>
                    )}
                  </div>

                  {/* + Lampiran Bukti SS Full-Size Toggle */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#1E1A23] px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                        + Lampiran Bukti SS Full-Size
                      </div>
                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-snug">
                        {includeProofAppendix
                          ? `Aktif (+${appendixEligibleCount} halaman lampiran perbesar)`
                          : `Nonaktif (${deckSlides.length} halaman standar — semua Bukti SS sudah tampil di Kolom Kanan)`}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={includeProofAppendix}
                      disabled={!showStudioPages}
                      onClick={() => setIncludeProofAppendix((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                        includeProofAppendix
                          ? 'bg-[#7A5675]'
                          : 'bg-zinc-300 dark:bg-[#2E2836]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          includeProofAppendix ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Middle: Primary Download PDF + PNG + CSV + Word (.doc) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busyFormat !== null || selectedModules.length === 0}
                    onClick={() => handleDownload('pdf')}
                    className="rounded-xl bg-[#7A5675] hover:bg-[#664662] text-white px-3.5 py-2.5 text-xs font-semibold transition-colors disabled:opacity-45 text-left"
                  >
                    {busyFormat === 'pdf'
                      ? 'Menyiapkan Gambar & Vector PDF...'
                      : isWeeklyDeck
                        ? 'Download Weekly Report (PDF)'
                        : 'Download Monthly Report (PDF)'}
                    <span className="block text-[10px] font-normal opacity-85 truncate">
                      {periodDisplayLabel} · {deckSlides.length} hal ·{' '}
                      {activeTemplate.name}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyFormat !== null || selectedModules.length === 0}
                    onClick={() => handleDownload('png')}
                    className="rounded-xl border border-zinc-200/80 dark:border-white/[0.1] bg-white/85 dark:bg-[#1C1920] hover:bg-[#7A5675] hover:text-white text-zinc-900 dark:text-zinc-100 px-3.5 py-2.5 text-xs font-semibold transition-colors disabled:opacity-45 text-left"
                  >
                    {busyFormat === 'png'
                      ? 'Menyiapkan PNG...'
                      : 'Download PNG Slides'}
                    <span className="block text-[10px] font-normal opacity-75">
                      Resolusi tinggi 16:9
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyFormat !== null || selectedModules.length === 0}
                    onClick={() => handleDownload('csv')}
                    className="rounded-xl border border-zinc-200/80 dark:border-white/[0.1] bg-white/85 dark:bg-[#1C1920] hover:bg-[#7A5675] hover:text-white text-zinc-900 dark:text-zinc-100 px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-45"
                  >
                    {busyFormat === 'csv' ? 'Exporting...' : 'Download CSV'}
                  </button>

                  <button
                    type="button"
                    disabled={busyFormat !== null || selectedModules.length === 0}
                    onClick={() => handleDownload('doc')}
                    className="rounded-xl border border-zinc-200/80 dark:border-white/[0.1] bg-white/85 dark:bg-[#1C1920] hover:bg-[#7A5675] hover:text-white text-zinc-900 dark:text-zinc-100 px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-45"
                  >
                    {busyFormat === 'doc' ? 'Exporting...' : 'Download Word (.doc)'}
                  </button>
                </div>

                {/* Bottom: Quick Vector PDF Downloads (Per-Studio Weekly & Monthly) */}
                <div className="border-t border-[#7A5675]/20 pt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                      Laporan Spesifik Studio (Per Market &amp; Admin PIC)
                    </span>
                    <select
                      value={quickStudioId}
                      disabled={isStudioLocked && allowedStudioIds.length <= 1}
                      onChange={(e) =>
                        setQuickStudioId(e.target.value as StudioId)
                      }
                      aria-label="Pilih Studio untuk PDF Weekly / Monthly"
                      className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1A23] px-2.5 py-1 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
                    >
                      {allowedStudioIds.map((stId) => (
                        <option key={stId} value={stId}>
                          {stId}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyQuickPdf !== null || busyFormat !== null}
                      onClick={() =>
                        void handleQuickStudioPdfDownload('weekly')
                      }
                      className="rounded-xl border border-[#7A5675]/35 bg-white/90 dark:bg-[#1C1920] hover:bg-[#7A5675] hover:text-white text-zinc-900 dark:text-zinc-100 px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-45 text-left"
                    >
                      {busyQuickPdf === 'weekly'
                        ? 'Menyiapkan Weekly PDF...'
                        : 'Weekly Report PDF (Template Studio)'}
                      <span className="block text-[10px] font-normal opacity-75 truncate">
                        {quickStudioId} · {activeMonth} (W{selectedWeek})
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busyQuickPdf !== null || busyFormat !== null}
                      onClick={() =>
                        void handleQuickStudioPdfDownload('monthly')
                      }
                      className="rounded-xl border border-[#7A5675]/35 bg-white/90 dark:bg-[#1C1920] hover:bg-[#7A5675] hover:text-white text-zinc-900 dark:text-zinc-100 px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-45 text-left"
                    >
                      {busyQuickPdf === 'monthly'
                        ? 'Menyiapkan Monthly PDF...'
                        : 'Monthly Report PDF (Per Market & PIC)'}
                      <span className="block text-[10px] font-normal opacity-75 truncate">
                        {quickStudioId} · {activeMonth}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 16:9 LIVE SLIDE DECK VIEWER ================= */}
        {currentSlide && (
          <section className="space-y-4">
            <div className="glass-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7A5675] dark:text-[#C8A2C0]">
                    16:9 Live Preview · {activeTemplate.name} (
                    {deckFontMode.toUpperCase()})
                  </span>
                  <span className="glass-pill text-[11px] font-semibold tabular-nums">
                    Halaman {activeSlideIndex + 1} / {deckSlides.length} ·{' '}
                    {currentSlide.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProofDrawerOpen(true)}
                    className="rounded-full border border-[#7A5675]/35 bg-[#F5EFF8] dark:bg-[#7A5675]/20 px-3 py-1 text-[11px] font-semibold text-[#7A5675] dark:text-[#DFC5DA]"
                  >
                    + Kelola Bukti SS ({activeDrawerStudio})
                  </button>
                  <Link
                    href="/dashboard/ops/renstra"
                    className="glass-pill text-[11px]"
                  >
                    Edit Notes Update &rarr;
                  </Link>
                  <button
                    type="button"
                    disabled={activeSlideIndex <= 0}
                    onClick={() =>
                      setActiveSlideIndex((prev) => Math.max(0, prev - 1))
                    }
                    className="glass-pill px-3 py-1 text-xs font-semibold disabled:opacity-40"
                  >
                    &larr; Prev
                  </button>
                  <button
                    type="button"
                    disabled={activeSlideIndex >= deckSlides.length - 1}
                    onClick={() =>
                      setActiveSlideIndex((prev) =>
                        Math.min(deckSlides.length - 1, prev + 1)
                      )
                    }
                    className="glass-pill px-3 py-1 text-xs font-semibold disabled:opacity-40"
                  >
                    Next &rarr;
                  </button>
                </div>
              </div>

              {/* Thumbnail Strip */}
              <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1">
                {deckSlides.map((slide, idx) => {
                  const active = idx === activeSlideIndex;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => setActiveSlideIndex(idx)}
                      style={{
                        borderColor: active ? P.accent : P.border,
                        backgroundColor: active ? P.accentSurface : '#FFFFFF',
                        color: P.ink,
                        borderRadius: innerRadiusStyle,
                      }}
                      className={`group relative shrink-0 w-32 p-2 text-left transition-all border ${
                        active ? 'ring-2 ring-[#7E5A79]/40' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span
                          style={{
                            color: P.accentDeep,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="text-[9px] font-bold tabular-nums"
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          style={{ backgroundColor: P.accent }}
                          className="h-1.5 w-4 rounded-full opacity-60"
                        />
                      </div>
                      <div className="text-[10.5px] font-semibold leading-tight truncate">
                        {slide.label}
                      </div>
                      <div
                        style={{ color: P.inkSecondary }}
                        className="text-[9px] mt-0.5 truncate"
                      >
                        {slide.kind === 'studio'
                          ? `${formatUSD(getUnitHeadlineUsd(slide.unit))} · ${(slide.unit.equityItems ?? []).length} Pos`
                          : isWeeklyDeck
                            ? `W${selectedWeek} · ${activeMonth.split(' ')[0]}`
                            : activeMonth.split(' ')[0]}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active 16:9 Slide Canvas */}
            <div
              style={{
                borderColor: P.border,
                borderWidth: borderWidthStyle,
                backgroundColor: P.canvasBg,
                color: P.ink,
                fontFamily: activeFontSpec.cssBodyFont,
                borderRadius: isLedger ? '0px' : '16px',
              }}
              className="print-report-root shadow-xl overflow-hidden"
            >
              <div className="w-full lg:aspect-[16/9] min-h-[480px] flex flex-col">
                {/* =========================================================== */}
                {/* PAGE 1: EDITORIAL COVER                                     */}
                {/* =========================================================== */}
                {currentSlide.kind === 'cover' && (
                  <div
                    style={{
                      backgroundColor:
                        isMinimal || isLedger ? '#FFFFFF' : '#FAF9FB',
                    }}
                    className="relative flex-1 flex flex-col justify-between overflow-hidden px-10 sm:px-14 pt-9 pb-7"
                  >
                    {/* Silky-smooth feathered top-right plum/accent radial aura */}
                    <div
                      aria-hidden="true"
                      style={{
                        background: `radial-gradient(circle at 50% 50%, ${P.accent}38 0%, ${P.accent}1A 42%, transparent 72%)`,
                      }}
                      className="pointer-events-none absolute -top-20 -right-16 h-[340px] w-[340px] rounded-full blur-2xl"
                    />

                    {/* Top-Left Brand Lockup */}
                    <div className="relative z-10 flex items-center gap-3">
                      <BrandMark className="h-9 w-9 shrink-0" />
                      <span
                        style={{
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-xs font-semibold uppercase tracking-[0.22em] text-[#141218]"
                      >
                        SANTHER
                      </span>
                    </div>

                    {/* Middle-Left Hero Block */}
                    <div className="relative z-10 my-auto py-8 max-w-2xl">
                      <div
                        style={{
                          color: P.accent,
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-[11px] font-semibold uppercase tracking-[0.24em] mb-4"
                      >
                        EXECUTIVE REPORT
                      </div>
                      <h2
                        style={{
                          fontFamily: activeFontSpec.cssHeadingFont,
                        }}
                        className="text-5xl sm:text-7xl font-bold leading-[0.94] tracking-[-0.035em] text-[#141218]"
                      >
                        {isWeeklyDeck ? 'Weekly' : 'Monthly'}
                        <br />
                        Report
                      </h2>
                      <p className="mt-4 text-lg sm:text-xl font-normal text-slate-500">
                        {periodDisplayLabel}
                      </p>
                    </div>

                    {/* Bottom Hairline Divider + 2-Side Footer */}
                    <div className="relative z-10 border-t border-slate-200/90 pt-3.5 flex items-center justify-between gap-4 text-xs">
                      <span className="text-slate-500">
                        Santher
                      </span>
                      <span
                        style={{
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="font-semibold text-[#141218] tabular-nums"
                      >
                        {unitSummaryLabel} · {totalTeamMembers} Personil
                      </span>
                    </div>
                  </div>
                )}

                {/* =========================================================== */}
                {/* PAGE 2: OVERVIEW — 6 DISTINCT TEMPLATE MODES                */}
                {/* =========================================================== */}
                {currentSlide.kind === 'overview' && (
                  <>
                    {activeTemplate.layout.overviewMode === 'top_banner' ? (
                      /* MINIMAL: Top Swiss Hero Banner + 4-Col KPI Row */
                      <div className="flex-1 bg-white p-6 sm:p-7 flex flex-col justify-between gap-5 overflow-hidden">
                        <div
                          style={{
                            backgroundColor: P.subtleSurface,
                            borderColor: P.border,
                            borderLeftColor: P.accent,
                            borderRadius: cardRadiusStyle,
                          }}
                          className="border border-l-4 px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1.5">
                            <div
                              style={{
                                color: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase tracking-[0.18em]"
                            >
                              {cadenceUpperLabel} · {periodUpperLabel}
                            </div>
                            <h2
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssHeadingFont,
                              }}
                              className="text-2xl sm:text-3xl font-bold tracking-tight"
                            >
                              Posisi Keuangan &amp; Skala Usaha
                            </h2>
                            <p
                              style={{ color: P.inkSecondary }}
                              className="text-xs"
                            >
                              {omzetHeroSubtitle}
                            </p>
                          </div>

                          <div className="sm:text-right">
                            <div
                              style={{
                                color: P.inkMicro,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10.5px] font-semibold uppercase tracking-wider"
                            >
                              {omzetHeroLabel}
                            </div>
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-4xl sm:text-5xl font-bold tabular-nums tracking-tight mt-0.5"
                            >
                              {formatUSD(omsetTotals.usd)}
                            </div>
                            <div
                              style={{
                                color: P.accentDeep,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-xs font-semibold tabular-nums mt-1"
                            >
                              &asymp; {formatIDR(omsetTotals.idr)}
                            </div>
                          </div>
                        </div>

                        {renderPreviewOverviewKpiGrid(true)}
                      </div>
                    ) : activeTemplate.layout.overviewMode ===
                      'boardroom_band' ? (
                      /* BOARDROOM: High-Contrast Dark Header Band + 2x2 Light KPI Grid */
                      <div
                        style={{ backgroundColor: P.canvasBg }}
                        className="flex-1 flex flex-col justify-between overflow-hidden"
                      >
                        <div
                          style={{
                            backgroundColor: P.headerBandBg,
                            borderBottomColor: P.accent,
                          }}
                          className="border-b-[3px] px-7 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1.5">
                            <div
                              style={{
                                color: P.headerBandAccent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase tracking-[0.2em]"
                            >
                              OVERVIEW SANTHER · {periodUpperLabel}
                            </div>
                            <h2
                              style={{
                                fontFamily: activeFontSpec.cssHeadingFont,
                              }}
                              className="text-2xl sm:text-3xl font-bold text-white tracking-tight"
                            >
                              Posisi Keuangan &amp; Skala Usaha
                            </h2>
                            <p
                              style={{ color: P.headerBandMuted }}
                              className="text-xs"
                            >
                              {omzetHeroSubtitle}
                            </p>
                          </div>

                          <div className="sm:text-right">
                            <div
                              style={{
                                color: P.headerBandMuted,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10.5px] font-semibold uppercase tracking-wider"
                            >
                              {omzetHeroLabel}
                            </div>
                            <div
                              style={{
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-4xl sm:text-5xl font-bold tabular-nums tracking-tight text-white mt-0.5"
                            >
                              {formatUSD(omsetTotals.usd)}
                            </div>
                            <div
                              style={{
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-xs font-semibold text-[#FDE68A] tabular-nums mt-1"
                            >
                              &asymp; {formatIDR(omsetTotals.idr)}
                            </div>
                          </div>
                        </div>

                        <div className="p-6 sm:p-7 flex-1 flex flex-col justify-center">
                          {renderPreviewOverviewKpiGrid(false)}
                        </div>
                      </div>
                    ) : activeTemplate.layout.overviewMode ===
                      'editorial_masthead' ? (
                      /* EDITORIAL: Investor Magazine Masthead + Double Rules */
                      <div
                        style={{ backgroundColor: P.canvasBg }}
                        className="flex-1 p-6 sm:p-8 flex flex-col justify-between gap-5 overflow-hidden"
                      >
                        <div
                          style={{
                            borderTopColor: P.accent,
                            borderBottomColor: P.border,
                          }}
                          className="border-t-2 border-b py-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div
                              style={{
                                color: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase tracking-[0.2em]"
                            >
                              SANTHER EXECUTIVE DISPATCH · {periodUpperLabel}
                            </div>
                            <h2
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssHeadingFont,
                              }}
                              className="text-2xl sm:text-3xl font-bold mt-0.5"
                            >
                              Posisi Keuangan &amp; Skala Usaha
                            </h2>
                          </div>
                          <span
                            style={{
                              color: P.accentDeep,
                              fontFamily: activeFontSpec.cssHeadingFont,
                            }}
                            className="italic text-sm"
                          >
                            Kurs Acuan {formatIDR(fxRate)}/USD
                          </span>
                        </div>

                        <div className="flex-1 flex flex-col lg:flex-row gap-5">
                          <div
                            style={{
                              backgroundColor: P.porcelain,
                              borderColor: P.border,
                              borderTopColor: P.accent,
                              borderRadius: cardRadiusStyle,
                            }}
                            className="lg:w-[34%] border border-t-2 p-6 flex flex-col justify-between"
                          >
                            <span
                              style={{
                                color: P.inkSecondary,
                                fontFamily: activeFontSpec.cssHeadingFont,
                              }}
                              className="italic text-xs"
                            >
                              {isWeeklyDeck
                                ? `Ikhtisar Pendapatan Mingguan (${weekLabel})`
                                : 'Ikhtisar Pendapatan Bulanan'}
                            </span>
                            <div>
                              <div
                                style={{
                                  color: P.accent,
                                  fontFamily: activeFontSpec.cssNumericFont,
                                }}
                                className="text-[10px] font-bold uppercase tracking-widest mb-1"
                              >
                                {omzetHeroLabel}
                              </div>
                              <div
                                style={{
                                  color: P.ink,
                                  fontFamily: activeFontSpec.cssHeadingFont,
                                }}
                                className="text-4xl sm:text-5xl font-bold tabular-nums"
                              >
                                {formatUSD(omsetTotals.usd)}
                              </div>
                              <div
                                style={{
                                  color: P.accentDeep,
                                  fontFamily: activeFontSpec.cssNumericFont,
                                }}
                                className="text-xs font-semibold mt-1.5 tabular-nums"
                              >
                                &asymp; {formatIDR(omsetTotals.idr)}
                              </div>
                              <p
                                style={{ color: P.inkSecondary }}
                                className="text-xs mt-3 leading-relaxed"
                              >
                                {omzetHeroSubtitle}.
                              </p>
                            </div>
                            <div
                              style={{
                                borderColor: P.border,
                                color: P.inkMicro,
                              }}
                              className="border-t pt-3 text-[11px]"
                            >
                              {unitSummaryLabel} · {totalTeamMembers} Personil
                            </div>
                          </div>

                          <div className="flex-1 flex flex-col">
                            {renderPreviewOverviewKpiGrid(false)}
                          </div>
                        </div>
                      </div>
                    ) : activeTemplate.layout.overviewMode ===
                      'nordic_bento' ? (
                      /* NORDIC: Cool Mist Bento Canvas + Ocean Hero Card + Soft Pill 2x2 */
                      <div
                        style={{ backgroundColor: P.canvasBg }}
                        className="flex-1 p-5 sm:p-6 flex flex-col lg:flex-row gap-4 overflow-hidden"
                      >
                        <div
                          style={{
                            backgroundColor: P.accentDeep,
                            borderRadius: cardRadiusStyle,
                          }}
                          className="lg:w-[35%] p-6 sm:p-7 flex flex-col justify-between text-white"
                        >
                          <span className="self-start rounded-full bg-white/15 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-sky-100">
                            {cadenceUpperLabel} · {periodUpperLabel}
                          </span>
                          <div className="my-4">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-200 mb-1.5">
                              {omzetHeroLabel}
                            </div>
                            <div
                              style={{
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-4xl sm:text-5xl font-bold tabular-nums tracking-tight"
                            >
                              {formatUSD(omsetTotals.usd)}
                            </div>
                            <div
                              style={{
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-xs font-semibold text-teal-200 mt-1.5 tabular-nums"
                            >
                              &asymp; {formatIDR(omsetTotals.idr)}
                            </div>
                            <p className="text-xs text-sky-100/90 mt-3 leading-relaxed">
                              {omzetHeroSubtitle}
                            </p>
                          </div>
                          <div className="text-[11px] text-sky-200">
                            Kurs Acuan {formatIDR(fxRate)}/USD
                          </div>
                        </div>

                        <div className="flex-1 flex flex-col justify-between gap-4">
                          <div
                            style={{
                              backgroundColor: '#FFFFFF',
                              borderColor: P.border,
                              borderRadius: cardRadiusStyle,
                            }}
                            className="border px-5 py-3.5 flex items-center justify-between gap-3"
                          >
                            <div>
                              <span
                                style={{ color: P.accent }}
                                className="text-[10px] font-bold uppercase tracking-widest block"
                              >
                                Overview Santher
                              </span>
                              <h2
                                style={{
                                  color: P.ink,
                                  fontFamily: activeFontSpec.cssHeadingFont,
                                }}
                                className="text-xl font-bold"
                              >
                                Posisi Keuangan &amp; Skala Usaha
                              </h2>
                            </div>
                            <span
                              style={{
                                backgroundColor: P.accentSurface,
                                borderColor: P.accentSurfaceBorder,
                                color: P.accentDeep,
                              }}
                              className="rounded-full border px-3.5 py-1 text-xs font-bold"
                            >
                              {periodDisplayLabel}
                            </span>
                          </div>

                          {renderPreviewOverviewKpiGrid(false)}
                        </div>
                      </div>
                    ) : activeTemplate.layout.overviewMode ===
                      'ledger_dossier' ? (
                      /* LEDGER: Crisp Square Audit Dossier ([00]–[05]) */
                      <div className="flex-1 bg-white p-5 sm:p-6 flex flex-col justify-between gap-4 overflow-hidden">
                        <div
                          style={{
                            backgroundColor: P.porcelain,
                            borderColor: P.border,
                            borderWidth: borderWidthStyle,
                          }}
                          className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5">
                            <span
                              style={{
                                backgroundColor: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="px-2 py-0.5 text-[10px] font-bold text-white"
                            >
                              {isWeeklyDeck
                                ? `[00] WEEKLY W${selectedWeek}`
                                : '[00] AUDIT DOSSIER'}
                            </span>
                            <h2
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssHeadingFont,
                              }}
                              className="text-lg font-bold"
                            >
                              Posisi Keuangan &amp; Skala Usaha
                            </h2>
                          </div>
                          <span
                            style={{
                              color: P.accent,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="text-[11px] font-bold"
                          >
                            PERIODE: {periodUpperLabel} {'//'} FX{' '}
                            {formatIDR(fxRate)}
                          </span>
                        </div>

                        <div
                          style={{
                            borderColor: P.border,
                            borderWidth: borderWidthStyle,
                          }}
                          className="bg-white px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div
                              style={{
                                color: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10.5px] font-bold uppercase"
                            >
                              {isWeeklyDeck
                                ? `[01] TOTAL OMZET MINGGUAN (WEEK ${selectedWeek})`
                                : '[01] TOTAL OMZET KONSOLIDASI BULANAN'}
                            </div>
                            <p
                              style={{ color: P.inkSecondary }}
                              className="text-xs"
                            >
                              {omzetHeroSubtitle} ({overviewScale.splitBadgeLabel})
                            </p>
                          </div>
                          <div className="sm:text-right">
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-4xl font-bold tabular-nums"
                            >
                              {formatUSD(omsetTotals.usd)}
                            </div>
                            <div
                              style={{
                                color: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-xs font-bold tabular-nums mt-0.5"
                            >
                              &asymp; {formatIDR(omsetTotals.idr)}
                            </div>
                          </div>
                        </div>

                        {renderPreviewOverviewKpiGrid(true)}
                      </div>
                    ) : (
                      /* HELIOS (DEFAULT): Left Hero Column + Right 2x2 Bento Grid */
                      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
                        <div
                          style={{
                            backgroundColor: P.subtleSurface,
                            borderColor: P.border,
                          }}
                          className="lg:w-[36%] border-b lg:border-b-0 lg:border-r p-7 sm:p-8 flex flex-col justify-between gap-6"
                        >
                          <div>
                            <div
                              style={{
                                color: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase tracking-[0.18em]"
                            >
                              {cadenceUpperLabel} · {periodUpperLabel}
                            </div>
                            <div
                              style={{ backgroundColor: P.accent }}
                              className="mt-2 h-0.5 w-9 rounded-full"
                            />
                          </div>

                          <div>
                            <div
                              style={{
                                color: P.inkMicro,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[11px] font-semibold uppercase tracking-wider mb-1.5"
                            >
                              {omzetHeroLabel}
                            </div>
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-4xl sm:text-5xl font-bold tabular-nums tracking-tight"
                            >
                              {formatUSD(omsetTotals.usd)}
                            </div>
                            <div
                              style={{
                                color: P.accentDeep,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-xs font-semibold mt-1.5 tabular-nums"
                            >
                              &asymp; {formatIDR(omsetTotals.idr)}
                            </div>
                            <p
                              style={{ color: P.inkSecondary }}
                              className="text-xs mt-3 leading-relaxed"
                            >
                              {omzetHeroSubtitle}
                            </p>
                          </div>

                          <div
                            style={{
                              borderColor: P.border,
                              color: P.inkMicro,
                            }}
                            className="border-t pt-4 text-[11px]"
                          >
                            Kurs Acuan {formatIDR(fxRate)}/USD · Konsolidasi
                            Eksekutif
                          </div>
                        </div>

                        <div className="lg:w-[64%] bg-white p-6 sm:p-8 flex flex-col justify-between gap-5">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <span
                                style={{
                                  color: P.accent,
                                  fontFamily: activeFontSpec.cssNumericFont,
                                }}
                                className="text-[10px] font-bold uppercase tracking-[0.18em] block"
                              >
                                Overview Santher
                              </span>
                              <h2
                                style={{
                                  color: P.ink,
                                  fontFamily: activeFontSpec.cssHeadingFont,
                                }}
                                className="text-xl sm:text-2xl font-bold"
                              >
                                Posisi Keuangan &amp; Skala Usaha
                              </h2>
                            </div>
                            <span
                              style={{
                                backgroundColor: P.accentSurface,
                                borderColor: P.accentSurfaceBorder,
                                color: P.accentDeep,
                                borderRadius: pillRadiusStyle,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="border px-3.5 py-1 text-xs font-bold"
                            >
                              {periodDisplayLabel}
                            </span>
                          </div>

                          {renderPreviewOverviewKpiGrid(false)}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* =========================================================== */}
                {/* PAGE 3: PERFORMA OMZET (USD ONLY)                           */}
                {/* =========================================================== */}
                {currentSlide.kind === 'omset' && (
                  <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
                    <div
                      style={{
                        backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
                      }}
                      className="lg:w-[64%] p-5 sm:p-6 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span
                            style={{
                              color: P.accent,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="text-[10px] font-bold uppercase tracking-[0.18em] block"
                          >
                            {isLedger
                              ? '[01] PERFORMA OMZET (USD)'
                              : 'Performa Omzet (USD Only)'}
                          </span>
                          <h2
                            style={{
                              color: P.ink,
                              fontFamily: activeFontSpec.cssHeadingFont,
                            }}
                            className="text-xl font-bold"
                          >
                            Omzet Studio &amp; Project
                          </h2>
                        </div>
                        <span
                          style={{
                            backgroundColor: P.accentSurface,
                            borderColor: P.accentSurfaceBorder,
                            color: P.accentDeep,
                            borderRadius: pillRadiusStyle,
                            borderWidth: borderWidthStyle,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="px-3.5 py-1 text-xs font-bold"
                        >
                          {periodDisplayLabel}
                        </span>
                      </div>

                      <div
                        style={{
                          borderColor: P.border,
                          borderWidth: borderWidthStyle,
                          borderRadius: cardRadiusStyle,
                        }}
                        className="bg-white overflow-x-auto"
                      >
                        <table className="w-full min-w-[540px] text-left border-collapse text-[11px]">
                          <thead>
                            <tr
                              style={{
                                backgroundColor: isBoardroom
                                  ? P.headerBandBg
                                  : P.accentSurface,
                                borderColor: P.border,
                                color: isBoardroom ? '#FFFFFF' : P.accentDeep,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="border-b text-[9.5px] font-bold uppercase tracking-wider"
                            >
                              <th className="py-2 px-2.5 w-8">No</th>
                              <th className="py-2 px-2.5">Studio / Project</th>
                              <th className="py-2 px-2.5">Koordinator</th>
                              {([1, 2, 3, 4] as const).map((wk) => {
                                const isActiveWk =
                                  isWeeklyDeck && selectedWeek === wk;
                                return (
                                  <th
                                    key={`th-w${wk}`}
                                    style={
                                      isActiveWk
                                        ? {
                                            backgroundColor: isBoardroom
                                              ? P.accent
                                              : P.accentDeep,
                                            color: '#FFFFFF',
                                          }
                                        : undefined
                                    }
                                    className="py-2 px-2 text-right"
                                  >
                                    W{wk}
                                  </th>
                                );
                              })}
                              <th className="py-2 px-3 text-right">
                                {isWeeklyDeck
                                  ? `Week ${selectedWeek} ($)`
                                  : 'Total ($)'}
                              </th>
                            </tr>
                          </thead>
                          <tbody
                            className="divide-y"
                            style={{ borderColor: P.borderSoft }}
                          >
                            {omsetSorted.map((u, idx) => {
                              const rowHeadlineUsd = getUnitHeadlineUsd(u);
                              const barPct = Math.max(
                                4,
                                Math.round((rowHeadlineUsd / maxUnitUsd) * 100)
                              );
                              const weekCells: Array<{
                                wk: 1 | 2 | 3 | 4;
                                val: number;
                              }> = [
                                { wk: 1, val: u.w1Usd },
                                { wk: 2, val: u.w2Usd },
                                { wk: 3, val: u.w3Usd },
                                { wk: 4, val: u.w4Usd },
                              ];
                              return (
                                <tr
                                  key={u.id}
                                  style={{
                                    backgroundColor:
                                      idx % 2 === 1 ? P.porcelain : '#FFFFFF',
                                  }}
                                >
                                  <td
                                    style={{
                                      color: P.inkSecondary,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="py-1.5 px-2.5 tabular-nums"
                                  >
                                    {idx + 1}
                                  </td>
                                  <td
                                    style={{ color: P.ink }}
                                    className="py-1.5 px-2.5 font-bold truncate max-w-[140px]"
                                  >
                                    {u.name}
                                  </td>
                                  <td
                                    style={{ color: P.inkSecondary }}
                                    className="py-1.5 px-2.5 truncate max-w-[130px]"
                                  >
                                    {u.coordinator}
                                  </td>
                                  {weekCells.map(({ wk, val }) => {
                                    const isActiveWk =
                                      isWeeklyDeck && selectedWeek === wk;
                                    return (
                                      <td
                                        key={`td-${u.id}-w${wk}`}
                                        style={{
                                          color: isActiveWk
                                            ? P.accentDeep
                                            : P.inkSecondary,
                                          backgroundColor: isActiveWk
                                            ? P.accentSurface
                                            : undefined,
                                          fontWeight: isActiveWk
                                            ? 700
                                            : undefined,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="py-1.5 px-2 text-right tabular-nums"
                                      >
                                        {formatUSD(val)}
                                      </td>
                                    );
                                  })}
                                  <td className="py-1.5 px-3 text-right">
                                    <div
                                      style={{
                                        color: P.accentDeep,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="font-bold tabular-nums"
                                    >
                                      {formatUSD(rowHeadlineUsd)}
                                    </div>
                                    <div
                                      style={{ backgroundColor: P.borderSoft }}
                                      className="mt-0.5 ml-auto h-[2.5px] w-full max-w-[70px] rounded-full overflow-hidden flex justify-end"
                                    >
                                      <div
                                        className="h-full rounded-full"
                                        style={{
                                          width: `${barPct}%`,
                                          backgroundColor: P.accent,
                                        }}
                                      />
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr
                              style={{
                                backgroundColor: P.accentSurface,
                                borderTopColor: P.accent,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="border-t-2 font-bold text-[11px]"
                            >
                              <td className="py-2 px-2.5" />
                              <td
                                colSpan={2}
                                style={{ color: P.accentDeep }}
                                className="py-2 px-2.5"
                              >
                                {isWeeklyDeck
                                  ? `TOTAL OMZET W${selectedWeek} (${omsetSorted.length} UNIT)`
                                  : `TOTAL OMZET (${omsetSorted.length} UNIT)`}
                              </td>
                              {(
                                [
                                  { wk: 1, val: omsetTotals.w1 },
                                  { wk: 2, val: omsetTotals.w2 },
                                  { wk: 3, val: omsetTotals.w3 },
                                  { wk: 4, val: omsetTotals.w4 },
                                ] as const
                              ).map(({ wk, val }) => {
                                const isActiveWk =
                                  isWeeklyDeck && selectedWeek === wk;
                                return (
                                  <td
                                    key={`tf-w${wk}`}
                                    style={
                                      isActiveWk
                                        ? {
                                            color: P.accentDeep,
                                            textDecoration: 'underline',
                                          }
                                        : undefined
                                    }
                                    className="py-2 px-2 text-right tabular-nums"
                                  >
                                    {formatUSD(val)}
                                  </td>
                                );
                              })}
                              <td
                                style={{ color: P.accentDeep }}
                                className="py-2 px-3 text-right tabular-nums"
                              >
                                {formatUSD(omsetTotals.usd)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>

                    <div
                      style={{
                        backgroundColor: P.subtleSurface,
                        borderColor: P.border,
                      }}
                      className="lg:w-[36%] border-t lg:border-t-0 lg:border-l p-6 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <span
                          style={{
                            color: P.accent,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="text-[10px] font-bold uppercase tracking-[0.18em] block"
                        >
                          {isLedger
                            ? '[02] DISTRIBUSI MARKET'
                            : 'Distribusi Market'}
                        </span>
                        <h3
                          style={{
                            color: P.ink,
                            fontFamily: activeFontSpec.cssHeadingFont,
                          }}
                          className="text-xl font-bold mt-1"
                        >
                          Omzet per Market (USD)
                        </h3>
                        <p
                          style={{ color: P.inkSecondary }}
                          className="text-xs mt-1"
                        >
                          {isWeeklyDeck
                            ? `Kontribusi pendapatan tiap platform marketplace (${weekLabel})`
                            : 'Kontribusi pendapatan tiap platform marketplace aktif'}
                        </p>
                      </div>

                      <div
                        style={{
                          borderColor: P.border,
                          borderWidth: borderWidthStyle,
                          borderRadius: cardRadiusStyle,
                        }}
                        className="flex-1 bg-white p-4 flex flex-col justify-around gap-2.5"
                      >
                        {marketBreakdown.slice(0, 7).map((m) => (
                          <div key={m.market} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  style={{ color: P.ink }}
                                  className="text-xs font-bold"
                                >
                                  {m.market}
                                </span>
                                {m.accountCount > 0 && (
                                  <span
                                    style={{ color: P.inkMicro }}
                                    className="text-[10px]"
                                  >
                                    ({m.accountCount} akun)
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span
                                  style={{
                                    color: P.ink,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="text-xs font-bold tabular-nums"
                                >
                                  {formatUSD(m.usd)}
                                </span>
                                <span
                                  style={{
                                    backgroundColor: P.accentSurface,
                                    color: P.accentDeep,
                                    borderRadius: pillRadiusStyle,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="px-2 py-0.5 text-[10px] font-semibold tabular-nums"
                                >
                                  {m.pct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                            <div
                              style={{
                                backgroundColor: P.borderSoft,
                                borderRadius: pillRadiusStyle,
                              }}
                              className="h-2 w-full overflow-hidden"
                            >
                              <div
                                className="h-full"
                                style={{
                                  width: `${Math.min(100, Math.max(m.usd > 0 ? 3 : 0, m.pct))}%`,
                                  backgroundColor:
                                    m.usd > 0 ? P.accent : P.barMuted,
                                  borderRadius: pillRadiusStyle,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div
                        style={{ borderColor: P.border }}
                        className="border-t pt-3 flex items-center justify-between text-xs"
                      >
                        <span
                          style={{ color: P.inkSecondary }}
                          className="font-semibold"
                        >
                          Total Seluruh Market
                        </span>
                        <span
                          style={{
                            color: P.accentDeep,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="font-bold tabular-nums"
                        >
                          {formatUSD(omsetTotals.usd)} (100%)
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* =========================================================== */}
                {/* PAGE 4: KAS + EKUITAS — FULL-WIDTH REKAP                    */}
                {/* =========================================================== */}
                {currentSlide.kind === 'kas_ekuitas' && (
                  <div
                    style={{
                      backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
                    }}
                    className="flex-1 p-5 sm:p-6 flex flex-col justify-between gap-4 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span
                          style={{
                            color: P.accent,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="text-[10px] font-bold uppercase tracking-[0.18em] block"
                        >
                          {isLedger
                            ? '[03] NERACA LIKUIDITAS & EKUITAS'
                            : 'Keuangan Usaha · Full-Width Rekap'}
                        </span>
                        <h2
                          style={{
                            color: P.ink,
                            fontFamily: activeFontSpec.cssHeadingFont,
                          }}
                          className="text-xl font-bold"
                        >
                          Posisi Kas + Ekuitas Usaha
                        </h2>
                      </div>
                      <span
                        style={{
                          backgroundColor: P.accentSurface,
                          borderColor: P.accentSurfaceBorder,
                          color: P.accentDeep,
                          borderRadius: pillRadiusStyle,
                          borderWidth: borderWidthStyle,
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="px-3.5 py-1 text-xs font-bold"
                      >
                        {periodDisplayLabel}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div
                          style={{
                            backgroundColor: P.accentSurface,
                            borderColor: P.accentSurfaceBorder,
                            borderWidth: borderWidthStyle,
                            borderRadius: cardRadiusStyle,
                          }}
                          className="px-4 py-2.5 flex items-center justify-between"
                        >
                          <div>
                            <div
                              style={{
                                color: P.accentDeep,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase"
                            >
                              Total Kas + Ekuitas
                            </div>
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-base font-bold tabular-nums"
                            >
                              {formatIDR(financialTotals.kasEquityTotal)}
                            </div>
                          </div>
                          <span
                            style={{
                              color: P.accentDeep,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="text-xs font-semibold"
                          >
                            {equitySorted.length} Unit
                          </span>
                        </div>

                        <div
                          style={{
                            borderColor: P.border,
                            borderWidth: borderWidthStyle,
                            borderRadius: cardRadiusStyle,
                          }}
                          className="bg-white px-4 py-2.5 flex items-center justify-between"
                        >
                          <div>
                            <div
                              style={{
                                color: P.inkSecondary,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase"
                            >
                              Kas Tabungan Likuid
                            </div>
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-base font-bold tabular-nums"
                            >
                              {formatIDR(financialTotals.kasTabunganTotal)}
                            </div>
                          </div>
                          <span
                            style={{
                              backgroundColor: P.surplusBg,
                              color: P.surplusInk,
                              borderRadius: pillRadiusStyle,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="px-2.5 py-0.5 text-[11px] font-bold"
                          >
                            {financialTotals.kasLikuidPct}% Likuid
                          </span>
                        </div>

                        <div
                          style={{
                            borderColor: P.border,
                            borderWidth: borderWidthStyle,
                            borderRadius: cardRadiusStyle,
                          }}
                          className="bg-white px-4 py-2.5 flex items-center justify-between"
                        >
                          <div>
                            <div
                              style={{
                                color: P.inkSecondary,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-[10px] font-bold uppercase"
                            >
                              Dana Tertahan &amp; Aset Lain
                            </div>
                            <div
                              style={{
                                color: P.ink,
                                fontFamily: activeFontSpec.cssNumericFont,
                              }}
                              className="text-base font-bold tabular-nums"
                            >
                              {formatIDR(financialTotals.danaLainTotal)}
                            </div>
                          </div>
                          <span
                            style={{
                              backgroundColor: P.accentSurface,
                              color: P.accentDeep,
                              borderRadius: pillRadiusStyle,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="px-2.5 py-0.5 text-[11px] font-bold"
                          >
                            {100 - financialTotals.kasLikuidPct}% Tertahan
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          backgroundColor: P.borderSoft,
                          borderRadius: pillRadiusStyle,
                        }}
                        className="h-1.5 w-full overflow-hidden flex"
                      >
                        <div
                          style={{
                            width: `${financialTotals.kasLikuidPct}%`,
                            backgroundColor: P.surplusInk,
                          }}
                          className="h-full"
                        />
                        <div
                          style={{
                            width: `${100 - financialTotals.kasLikuidPct}%`,
                            backgroundColor: P.accent,
                          }}
                          className="h-full"
                        />
                      </div>
                    </div>

                    <div
                      style={{
                        borderColor: P.border,
                        borderWidth: borderWidthStyle,
                        borderRadius: cardRadiusStyle,
                      }}
                      className="bg-white overflow-x-auto"
                    >
                      <table className="w-full min-w-[720px] text-left border-collapse text-[11px]">
                        <thead>
                          <tr
                            style={{
                              backgroundColor: isBoardroom
                                ? P.headerBandBg
                                : P.accentSurface,
                              borderColor: P.border,
                              color: isBoardroom ? '#FFFFFF' : P.accentDeep,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="border-b text-[9.5px] font-bold uppercase tracking-wider"
                          >
                            <th className="py-2 px-3 w-9">No</th>
                            <th className="py-2 px-3">Studio / Unit</th>
                            <th className="py-2 px-3">Koordinator</th>
                            <th className="py-2 px-3 text-right">
                              Kas Tabungan (Likuid)
                            </th>
                            <th className="py-2 px-3 text-right">
                              Dana Tertahan &amp; Aset
                            </th>
                            <th className="py-2 px-3 text-right">
                              Total Kas + Ekuitas
                            </th>
                            <th className="py-2 px-3 text-right w-28">
                              Porsi %
                            </th>
                          </tr>
                        </thead>
                        <tbody
                          className="divide-y"
                          style={{ borderColor: P.borderSoft }}
                        >
                          {equitySorted.map((u, idx) => {
                            const heldIdr = roundIdr(
                              Math.max(0, u.totalEquity - u.kasTabungan)
                            );
                            const sharePct =
                              financialTotals.kasEquityTotal > 0
                                ? (u.totalEquity /
                                    financialTotals.kasEquityTotal) *
                                  100
                                : 0;
                            return (
                              <tr
                                key={u.id}
                                style={{
                                  backgroundColor:
                                    idx % 2 === 1 ? P.porcelain : '#FFFFFF',
                                }}
                              >
                                <td
                                  style={{
                                    color: P.inkSecondary,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="py-1.5 px-3 tabular-nums"
                                >
                                  {idx + 1}
                                </td>
                                <td className="py-1.5 px-3">
                                  <div className="flex items-center gap-2">
                                    <div
                                      style={{ borderColor: P.border }}
                                      className="h-5 w-5 rounded border bg-white p-0.5 flex items-center justify-center shrink-0 overflow-hidden"
                                    >
                                      {u.logoUrl ? (
                                        /* eslint-disable-next-line @next/next/no-img-element */
                                        <img
                                          src={u.logoUrl}
                                          alt={u.name}
                                          crossOrigin="anonymous"
                                          className="h-full w-full object-contain"
                                        />
                                      ) : (
                                        <span
                                          style={{ color: P.accentDeep }}
                                          className="text-[8px] font-bold"
                                        >
                                          {getInitials(u.name)}
                                        </span>
                                      )}
                                    </div>
                                    <span
                                      style={{ color: P.ink }}
                                      className="font-bold"
                                    >
                                      {u.name}
                                    </span>
                                  </div>
                                </td>
                                <td
                                  style={{ color: P.inkSecondary }}
                                  className="py-1.5 px-3"
                                >
                                  {u.coordinator}
                                </td>
                                <td
                                  style={{
                                    color: P.inkSecondary,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="py-1.5 px-3 text-right tabular-nums"
                                >
                                  {formatIDR(u.kasTabungan)}
                                </td>
                                <td
                                  style={{
                                    color: P.inkSecondary,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="py-1.5 px-3 text-right tabular-nums"
                                >
                                  {formatIDR(heldIdr)}
                                </td>
                                <td
                                  style={{
                                    color: P.accentDeep,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="py-1.5 px-3 text-right font-bold tabular-nums"
                                >
                                  {formatIDR(u.totalEquity)}
                                </td>
                                <td className="py-1.5 px-3 text-right">
                                  <div
                                    style={{
                                      color: P.inkSecondary,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-[10.5px] font-semibold tabular-nums"
                                  >
                                    {sharePct.toFixed(1)}%
                                  </div>
                                  <div
                                    style={{ backgroundColor: P.borderSoft }}
                                    className="mt-0.5 ml-auto h-1 w-16 rounded-full overflow-hidden"
                                  >
                                    <div
                                      className="h-full"
                                      style={{
                                        width: `${Math.min(100, Math.max(4, sharePct * 2.5))}%`,
                                        backgroundColor: P.accent,
                                      }}
                                    />
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr
                            style={{
                              backgroundColor: P.accentSurface,
                              borderTopColor: P.accent,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="border-t-2 font-bold text-xs"
                          >
                            <td className="py-2 px-3" />
                            <td
                              colSpan={2}
                              style={{ color: P.accentDeep }}
                              className="py-2 px-3"
                            >
                              TOTAL KAS + EKUITAS ({equitySorted.length} UNIT)
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {formatIDR(financialTotals.kasTabunganTotal)}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {formatIDR(financialTotals.danaLainTotal)}
                            </td>
                            <td
                              style={{ color: P.accentDeep }}
                              className="py-2 px-3 text-right tabular-nums"
                            >
                              {formatIDR(financialTotals.kasEquityTotal)}
                            </td>
                            <td
                              style={{ color: P.accentDeep }}
                              className="py-2 px-3 text-right"
                            >
                              100%
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}

                {/* =========================================================== */}
                {/* PAGE 5: SECTION DIVIDER 02                                  */}
                {/* =========================================================== */}
                {currentSlide.kind === 'divider' && (
                  <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
                    <div
                      style={{
                        backgroundColor: isBoardroom
                          ? P.headerBandBg
                          : P.subtleSurface,
                        borderColor: P.border,
                      }}
                      className="lg:w-[40%] border-b lg:border-b-0 lg:border-r p-8 sm:p-10 flex flex-col justify-between gap-6"
                    >
                      <div
                        style={{
                          color: isBoardroom ? '#2A2438' : P.barSoft,
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-8xl sm:text-[108px] font-bold leading-none select-none"
                      >
                        02
                      </div>

                      <div>
                        <div
                          style={{ backgroundColor: P.accent }}
                          className="h-1 w-11 rounded-full mb-3"
                        />
                        <div
                          style={{
                            color: isBoardroom ? '#F59E0B' : P.accent,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="text-[10px] font-bold uppercase tracking-[0.22em]"
                        >
                          SANTHER
                        </div>
                        <h2
                          style={{
                            color: isBoardroom ? '#FFFFFF' : P.ink,
                            fontFamily: activeFontSpec.cssHeadingFont,
                          }}
                          className="text-4xl font-bold mt-1 mb-3"
                        >
                          Studio Report
                        </h2>
                        <span
                          style={{
                            backgroundColor: isBoardroom
                              ? '#262235'
                              : P.accentSurface,
                            borderColor: isBoardroom
                              ? '#D97706'
                              : P.accentSurfaceBorder,
                            color: isBoardroom ? '#FDE68A' : P.accentDeep,
                            borderRadius: pillRadiusStyle,
                            borderWidth: borderWidthStyle,
                            fontFamily: activeFontSpec.cssNumericFont,
                          }}
                          className="inline-block px-4 py-1 text-xs font-bold"
                        >
                          {periodDisplayLabel}
                        </span>
                      </div>

                      <div
                        style={{
                          color: isBoardroom ? '#D1CEE0' : P.inkSecondary,
                        }}
                        className="text-xs"
                      >
                        {unitSummaryLabel} · Rincian Pengeluaran (CPM), Notes
                        Update &amp; Bukti SS
                      </div>
                    </div>

                    <div
                      style={{
                        backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
                      }}
                      className="lg:w-[60%] p-6 sm:p-7 flex flex-col justify-center"
                    >
                      <div
                        style={{
                          color: P.accent,
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-[10px] font-bold uppercase tracking-[0.18em] mb-3"
                      >
                        Daftar Unit ({studioSlidesWithLogos.length})
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {studioSlidesWithLogos.map((u) => (
                          <div
                            key={u.id}
                            style={{
                              backgroundColor: P.porcelain,
                              borderColor: P.border,
                              borderWidth: borderWidthStyle,
                              borderRadius: cardRadiusStyle,
                            }}
                            className="p-3 flex flex-col justify-between min-h-[84px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div
                                style={{
                                  borderColor: P.border,
                                  borderRadius: innerRadiusStyle,
                                }}
                                className="h-8 w-8 border bg-white p-1 flex items-center justify-center overflow-hidden shrink-0"
                              >
                                {u.logoUrl ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={u.logoUrl}
                                    alt={u.name}
                                    crossOrigin="anonymous"
                                    className="h-full w-full object-contain"
                                  />
                                ) : (
                                  <span
                                    style={{ color: P.accentDeep }}
                                    className="text-[10px] font-bold"
                                  >
                                    {getInitials(u.name)}
                                  </span>
                                )}
                              </div>
                              <span
                                style={{
                                  backgroundColor:
                                    u.unitType === 'project'
                                      ? P.sandBg
                                      : P.accentSurface,
                                  color:
                                    u.unitType === 'project'
                                      ? P.sandInk
                                      : P.accentDeep,
                                  borderRadius: pillRadiusStyle,
                                  fontFamily: activeFontSpec.cssNumericFont,
                                }}
                                className="px-2 py-0.5 text-[9px] font-semibold"
                              >
                                {u.unitType === 'project' ? 'Project' : 'Studio'}
                              </span>
                            </div>

                            <div className="mt-2">
                              <div
                                style={{
                                  color: P.ink,
                                  fontFamily: activeFontSpec.cssHeadingFont,
                                }}
                                className="text-xs font-bold truncate"
                              >
                                {u.name}
                              </div>
                              <div
                                style={{ color: P.inkSecondary }}
                                className="text-[10px] truncate"
                              >
                                {u.coordinator}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* =========================================================== */}
                {/* PAGES 6–17: PER-STUDIO SLIDES (2-ZONE + WIDE MULTI-COL NOTES)*/}
                {/* =========================================================== */}
                {currentSlide.kind === 'studio' &&
                  (() => {
                    const u = currentSlide.unit;
                    const sIdx = currentSlide.studioIndex;
                    const studioHeadlineUsd = getUnitHeadlineUsd(u);
                    const mrgSeries = buildStudioRollingMrgSeries({
                      studioSlug: u.slug,
                      studioId: u.studioId,
                      activePeriodKey: resolvedActivePeriodKey,
                      activeMonth,
                      activeMonthUsd: u.activeMonthUsd,
                      liveRevenueByPeriodAndStudio,
                    });
                    const weeklySeries = isWeeklyDeck
                      ? buildStudioWeeklySeries({
                          w1Usd: u.w1Usd,
                          w2Usd: u.w2Usd,
                          w3Usd: u.w3Usd,
                          w4Usd: u.w4Usd,
                          selectedWeek,
                          prevMonthW4Usd: u.prevMonthW4Usd ?? 0,
                        })
                      : null;
                    const growthDeltaBadge = weeklySeries
                      ? weeklySeries.wowDelta
                      : mrgSeries.momDelta;
                    const teamMembersCompact = Array.from(
                      new Set(
                        [...u.adminMarketing, ...u.talentProduksi].filter(
                          (n) =>
                            n.trim().toLowerCase() !==
                            u.coordinator.trim().toLowerCase()
                        )
                      )
                    );
                    const eqItems = sortEquityItemsByOrder(u.equityItems ?? []);
                    const totalShotsCount = eqItems.reduce(
                      (acc, it) => acc + getEquityItemProofList(it).length,
                      0
                    );

                    const cpmLayout = buildDetailedStudioCpmLayout({
                      groups: u.ffExpenseGroups ?? [],
                      fallbackCpmIdr: u.cpmIdr || u.ffPengeluaranIDR,
                      fxRate,
                    });
                    const effectiveStudioNotes = isWeeklyDeck
                      ? resolveWeeklyStudioNotes({
                          weeklyNotes: u.weeklyNotes,
                          fallbackMonthlyNotes: u.notes,
                        })
                      : u.notes;
                    const notesLayout =
                      computeNotesTypography(effectiveStudioNotes);
                    const cpmLeftRows = cpmLayout.leftColumn.reduce(
                      (sum, c) => sum + c.rows.length,
                      0
                    );
                    const cpmRightRows = cpmLayout.rightColumn.reduce(
                      (sum, c) => sum + c.rows.length,
                      0
                    );
                    const effectiveRevenueItems =
                      isWeeklyDeck &&
                      u.weeklyAccounts &&
                      u.weeklyAccounts.length > 0
                        ? buildWeeklyRevenueStreamsForStudio({
                            weeklyAccounts: u.weeklyAccounts,
                            selectedWeek,
                            fxRate,
                          })
                        : (u.ffRevenueStreams ?? []);
                    const revenueLayout = computeRevenueBlockLayout({
                      revenueItems: effectiveRevenueItems,
                      notesTier: notesLayout.tier,
                      cpmMaxRows: Math.max(cpmLeftRows, cpmRightRows),
                      fxRate,
                    });
                    const proportions = computeStudioVerticalProportions({
                      notes: effectiveStudioNotes,
                      cpmLeftRows,
                      cpmRightRows,
                      revenueRowCount: revenueLayout.visualRowCount,
                      templateId: activeTemplate.id,
                    });
                    const brMetrics = computeStudioBottomRightMetrics({
                      activeMonthUsd: studioHeadlineUsd,
                      realizedIdr: isWeeklyDeck
                        ? roundIdr(studioHeadlineUsd * fxRate)
                        : u.ffPendapatanIDR,
                      totalCpmIdr: cpmLayout.totalCpmIdr,
                      totalEquityIdr: u.totalEquity,
                      fxRate,
                    });

                    const hasTopStudioHeader =
                      activeTemplate.layout.studioMode !== 'classic_bento';
                    const hasNordicKpiStrip =
                      activeTemplate.layout.studioMode === 'nordic_kpi_strip';

                    const growthPoints = weeklySeries
                      ? weeklySeries.points
                      : mrgSeries.points;
                    const maxGrowth = Math.max(
                      100,
                      ...growthPoints.map((p) => p.val)
                    );

                    const notesGridColsClass =
                      notesLayout.columns === 1
                        ? 'grid-cols-1'
                        : notesLayout.columns === 2
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1 md:grid-cols-3';

                    return (
                      <div
                        style={{
                          backgroundColor:
                            isMinimal || isLedger
                              ? '#FFFFFF'
                              : isEditorial || isNordic
                                ? P.canvasBg
                                : P.subtleSurface,
                        }}
                        className="flex-1 flex flex-col overflow-hidden"
                      >
                        {/* OPTIONAL FULL-WIDTH TOP STUDIO IDENTITY STRIP */}
                        {hasTopStudioHeader && (
                          <div
                            style={{
                              backgroundColor: isBoardroom
                                ? P.headerBandBg
                                : isEditorial
                                  ? P.canvasBg
                                  : isLedger
                                    ? P.porcelain
                                    : P.headerBandBg,
                              borderBottomColor:
                                isBoardroom || isEditorial
                                  ? P.accent
                                  : P.border,
                              borderBottomWidth:
                                isBoardroom || isEditorial
                                  ? '2px'
                                  : borderWidthStyle,
                            }}
                            className="px-4 py-2 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isLedger && (
                                <span
                                  style={{
                                    backgroundColor: P.ink,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="px-2 py-0.5 text-[10px] font-bold text-white shrink-0"
                                >
                                  [U{String(sIdx + 1).padStart(2, '0')}]
                                </span>
                              )}
                              <div
                                style={{
                                  borderColor: P.border,
                                  borderWidth: borderWidthStyle,
                                  borderRadius: innerRadiusStyle,
                                }}
                                className="h-9 w-9 bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden"
                              >
                                {u.logoUrl ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={u.logoUrl}
                                    alt={u.name}
                                    crossOrigin="anonymous"
                                    className="h-full w-full object-contain"
                                  />
                                ) : (
                                  <span
                                    style={{ color: P.accentDeep }}
                                    className="text-xs font-bold"
                                  >
                                    {getInitials(u.name)}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h2
                                    style={{
                                      color: isBoardroom ? '#FFFFFF' : P.ink,
                                      fontFamily: activeFontSpec.cssHeadingFont,
                                    }}
                                    className="text-base font-bold truncate"
                                  >
                                    {u.name}
                                  </h2>
                                  <span
                                    style={{
                                      backgroundColor: isBoardroom
                                        ? '#262235'
                                        : P.accentSurface,
                                      color: isBoardroom
                                        ? '#FDE68A'
                                        : P.accentDeep,
                                      borderRadius: pillRadiusStyle,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="px-2.5 py-0.5 text-[10px] font-semibold"
                                  >
                                    {u.unitType === 'project'
                                      ? 'Project'
                                      : 'Studio'}{' '}
                                    · {u.niche}
                                  </span>
                                </div>
                                <div
                                  style={{
                                    color: isBoardroom
                                      ? '#D1CEE0'
                                      : P.inkSecondary,
                                  }}
                                  className="text-[10.5px] truncate"
                                >
                                  <strong>Koor:</strong> {u.coordinator}
                                  {teamMembersCompact.length > 0
                                    ? ` · Tim: ${teamMembersCompact.join(', ')}`
                                    : ''}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {u.markets.slice(0, 3).map((m) => (
                                <span
                                  key={m}
                                  style={{
                                    backgroundColor: isBoardroom
                                      ? '#221E2E'
                                      : '#FFFFFF',
                                    borderColor: isBoardroom
                                      ? '#352E47'
                                      : P.border,
                                    color: isBoardroom
                                      ? '#D1CEE0'
                                      : P.inkSecondary,
                                    borderRadius: pillRadiusStyle,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="border px-2.5 py-0.5 text-[10px]"
                                >
                                  {m}
                                </span>
                              ))}
                              <span
                                style={{
                                  backgroundColor: P.headerPillBg,
                                  borderColor: P.headerPillBorder,
                                  color: P.headerPillInk,
                                  borderRadius: pillRadiusStyle,
                                  borderWidth: borderWidthStyle,
                                  fontFamily: activeFontSpec.cssNumericFont,
                                }}
                                className="px-3 py-0.5 text-[11px] font-bold"
                              >
                                {periodDisplayLabel}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* ================================================= */}
                        {/* 2-ZONE STUDIO WORKSPACE (8/12 MAIN + 4/12 RIGHT)  */}
                        {/* ================================================= */}
                        <div className="flex-1 p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
                          {/* LEFT + CENTER MAIN ZONE (~67% = 8/12 COLS) */}
                          <div className="lg:col-span-8 flex flex-col gap-3 min-w-0">
                            {/* NORDIC ONLY: TOP 4-METRIC SOFT BENTO KPI STRIP */}
                            {hasNordicKpiStrip && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                {[
                                  {
                                    label: 'Kas Likuid',
                                    val: formatIDR(u.kasTabungan),
                                    bg: '#FFFFFF',
                                    ink: P.ink,
                                  },
                                  {
                                    label: 'Total Equity',
                                    val: formatIDR(u.totalEquity),
                                    bg: P.accentSurface,
                                    ink: P.accentDeep,
                                  },
                                  {
                                    label: isWeeklyDeck
                                      ? 'WRG / Weekly (USD)'
                                      : 'MRG (USD)',
                                    val: formatUSD(studioHeadlineUsd),
                                    bg: '#FFFFFF',
                                    ink: P.accent,
                                  },
                                  {
                                    label: 'Total CPM',
                                    val: formatIDR(cpmLayout.totalCpmIdr),
                                    bg: '#FFFFFF',
                                    ink: P.ink,
                                  },
                                ].map((kpi) => (
                                  <div
                                    key={kpi.label}
                                    style={{
                                      backgroundColor: kpi.bg,
                                      borderColor: P.border,
                                      borderRadius: innerRadiusStyle,
                                    }}
                                    className="border px-3 py-1.5"
                                  >
                                    <div
                                      style={{
                                        color: P.inkMicro,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="text-[9px] font-bold uppercase"
                                    >
                                      {kpi.label}
                                    </div>
                                    <div
                                      style={{
                                        color: kpi.ink,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="text-xs font-bold tabular-nums"
                                    >
                                      {kpi.val}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* TOP ROW: LEFT SUB-COLUMN (~36%) + CENTER SUB-COLUMN (~64%) */}
                            <div className="flex-1 flex flex-col lg:flex-row gap-3 min-h-0">
                              {/* LEFT SUB-COLUMN (~36%): PROMINENT KAS + EQUITY + COMPACT MRG */}
                              <div
                                style={{ gap: `${proportions.stackGap}px` }}
                                className="lg:w-[36%] flex flex-col justify-start min-w-0"
                              >
                                {!hasTopStudioHeader && (
                                  <div
                                    style={{
                                      borderColor: P.border,
                                      borderWidth: borderWidthStyle,
                                      borderRadius: cardRadiusStyle,
                                    }}
                                    className="bg-white p-3 space-y-1.5"
                                  >
                                    <div className="flex items-center gap-2.5">
                                      <div
                                        style={{
                                          borderColor: P.border,
                                          borderRadius: innerRadiusStyle,
                                        }}
                                        className="h-8 w-8 border bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden"
                                      >
                                        {u.logoUrl ? (
                                          /* eslint-disable-next-line @next/next/no-img-element */
                                          <img
                                            src={u.logoUrl}
                                            alt={u.name}
                                            crossOrigin="anonymous"
                                            className="h-full w-full object-contain"
                                          />
                                        ) : (
                                          <span
                                            style={{ color: P.accentDeep }}
                                            className="text-xs font-bold"
                                          >
                                            {getInitials(u.name)}
                                          </span>
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <h2
                                          style={{
                                            color: P.ink,
                                            fontFamily:
                                              activeFontSpec.cssHeadingFont,
                                          }}
                                          className="text-sm font-bold truncate"
                                        >
                                          {u.name}
                                        </h2>
                                        <p
                                          style={{ color: P.inkMicro }}
                                          className="text-[10px]"
                                        >
                                          {periodDisplayLabel}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap gap-1">
                                      <span
                                        style={{
                                          backgroundColor: P.accentSurface,
                                          color: P.accentDeep,
                                          borderRadius: pillRadiusStyle,
                                        }}
                                        className="px-2 py-0.5 text-[9.5px] font-semibold"
                                      >
                                        {u.unitType === 'project'
                                          ? 'Project'
                                          : 'Studio'}
                                      </span>
                                      <span
                                        style={{
                                          backgroundColor: P.subtleSurface,
                                          borderColor: P.border,
                                          color: P.inkSecondary,
                                          borderRadius: pillRadiusStyle,
                                        }}
                                        className="border px-2 py-0.5 text-[9.5px]"
                                      >
                                        {u.niche}
                                      </span>
                                      {u.markets.slice(0, 3).map((m) => (
                                        <span
                                          key={m}
                                          style={{
                                            backgroundColor: P.porcelain,
                                            borderColor: P.borderSoft,
                                            color: P.inkSecondary,
                                            borderRadius: pillRadiusStyle,
                                          }}
                                          className="border px-2 py-0.5 text-[9px]"
                                        >
                                          {m}
                                        </span>
                                      ))}
                                    </div>

                                    <div
                                      style={{ borderColor: P.borderSoft }}
                                      className="border-t pt-1.5 text-[10px] space-y-0.5"
                                    >
                                      <div className="truncate">
                                        <strong style={{ color: P.accentDeep }}>
                                          Koor:
                                        </strong>{' '}
                                        {u.coordinator}
                                      </div>
                                      {teamMembersCompact.length > 0 && (
                                        <div
                                          style={{ color: P.inkSecondary }}
                                          className="text-[9.5px] line-clamp-2"
                                        >
                                          <strong>Tim:</strong>{' '}
                                          {teamMembersCompact.join(', ')}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* Prominent Total Kas Tabungan + Total Equity Anchor Cards */}
                                <div
                                  style={{
                                    backgroundColor: P.accentSurface,
                                    borderColor: P.accentSurfaceBorder,
                                    borderWidth: borderWidthStyle,
                                    borderRadius: innerRadiusStyle,
                                    paddingTop: `${proportions.cardPadY}px`,
                                    paddingBottom: `${proportions.cardPadY}px`,
                                  }}
                                  className="px-3.5"
                                >
                                  <div
                                    style={{
                                      color: P.accentDeep,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-[10px] font-bold uppercase tracking-wider"
                                  >
                                    {isLedger ? '[01A] ' : ''}Total Kas Tabungan
                                    (Likuid)
                                  </div>
                                  <div
                                    style={{
                                      color: P.ink,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-xl font-bold tabular-nums leading-tight mt-1"
                                  >
                                    {formatIDR(u.kasTabungan)}
                                  </div>
                                </div>

                                <div
                                  style={{
                                    backgroundColor: P.equityHighlightBg,
                                    color: P.equityHighlightInk,
                                    borderColor: P.border,
                                    borderWidth: isLedger
                                      ? borderWidthStyle
                                      : '0px',
                                    borderRadius: innerRadiusStyle,
                                    paddingTop: `${proportions.cardPadY}px`,
                                    paddingBottom: `${proportions.cardPadY}px`,
                                  }}
                                  className="px-3.5"
                                >
                                  <div
                                    style={{
                                      color: P.equityHighlightSub,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-[10px] font-bold uppercase tracking-wider"
                                  >
                                    {isLedger ? '[01B] ' : ''}Total Equity (Kas
                                    + Ditahan)
                                  </div>
                                  <div
                                    style={{
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-xl font-bold tabular-nums leading-tight text-white mt-1"
                                  >
                                    {formatIDR(u.totalEquity)}
                                  </div>
                                </div>

                                {/* COMPACT SECONDARY MRG / WRG (USD) CARD */}
                                <div
                                  style={{
                                    borderColor: P.border,
                                    borderWidth: borderWidthStyle,
                                    borderTopWidth:
                                      ST.topAccentWidthPt > 0
                                        ? `${ST.topAccentWidthPt}px`
                                        : borderWidthStyle,
                                    borderTopColor:
                                      ST.topAccentWidthPt > 0
                                        ? P.accent
                                        : P.border,
                                    borderRadius: cardRadiusStyle,
                                  }}
                                  className="bg-white px-3 py-2.5 flex flex-col justify-start"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div>
                                      <div
                                        style={{
                                          color: P.accentDeep,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="text-[9.5px] font-bold uppercase tracking-wider"
                                      >
                                        {isLedger ? '[01C] ' : ''}
                                        {isWeeklyDeck
                                          ? 'WRG / WEEKLY (USD)'
                                          : 'MRG (USD)'}
                                      </div>
                                      <div
                                        style={{
                                          color: P.ink,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="text-xs font-bold tabular-nums"
                                      >
                                        {formatUSD(studioHeadlineUsd)}
                                      </div>
                                    </div>
                                    {growthDeltaBadge && (
                                      <span
                                        style={{
                                          backgroundColor:
                                            growthDeltaBadge.positive
                                              ? P.surplusBg
                                              : P.deficitBg,
                                          borderColor: growthDeltaBadge.positive
                                            ? P.surplusBorder
                                            : P.deficitBorder,
                                          color: growthDeltaBadge.positive
                                            ? P.surplusInk
                                            : P.deficitInk,
                                          borderRadius: pillRadiusStyle,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="px-2 py-0.5 text-[9.5px] font-bold tabular-nums border"
                                      >
                                        {growthDeltaBadge.label}
                                      </span>
                                    )}
                                  </div>

                                  <div
                                    style={{
                                      marginTop: `${proportions.mrgHeaderGapPx}px`,
                                    }}
                                    className="flex flex-col"
                                  >
                                    <div
                                      style={{
                                        borderColor: P.border,
                                        height: `${proportions.mrgBarMaxPx}px`,
                                      }}
                                      className="pt-3 px-1 flex items-end justify-around gap-1.5 border-b"
                                    >
                                      {growthPoints.map((pt, ptIdx) => {
                                        const hPct =
                                          pt.val > 0
                                            ? Math.max(
                                                10,
                                                (pt.val / maxGrowth) * 100
                                              )
                                            : 5;
                                        return (
                                          <div
                                            key={`${pt.label}-${ptIdx}`}
                                            className="flex-1 flex flex-col items-center justify-end h-full"
                                          >
                                            <span
                                              style={{
                                                color: pt.active
                                                  ? P.accentDeep
                                                  : P.inkSecondary,
                                                fontFamily:
                                                  activeFontSpec.cssNumericFont,
                                              }}
                                              className="text-[8.5px] font-bold tabular-nums mb-0.5"
                                            >
                                              {formatUSD(pt.val)}
                                            </span>
                                            <div
                                              className={
                                                growthPoints.length >= 5
                                                  ? 'w-5'
                                                  : 'w-6'
                                              }
                                              style={{
                                                height: `${hPct}%`,
                                                backgroundColor: pt.active
                                                  ? P.accent
                                                  : P.barMuted,
                                                borderTopLeftRadius:
                                                  isLedger ? '0px' : '4px',
                                                borderTopRightRadius:
                                                  isLedger ? '0px' : '4px',
                                              }}
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                    <div className="flex justify-around pt-1 text-[9px]">
                                      {growthPoints.map((pt, ptIdx) => (
                                        <span
                                          key={`lbl-${pt.label}-${ptIdx}`}
                                          style={{
                                            color: pt.active
                                              ? P.accentDeep
                                              : P.inkMicro,
                                            fontFamily: pt.active
                                              ? activeFontSpec.cssNumericFont
                                              : undefined,
                                          }}
                                          className={
                                            pt.active ? 'font-bold' : ''
                                          }
                                        >
                                          {pt.label}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* CENTER SUB-COLUMN (~64%): SEPARATED PENDAPATAN CARD + 2-COL CPM CARD */}
                              <div
                                style={{
                                  gap: `${proportions.revenueToCpmGapPx}px`,
                                }}
                                className="lg:w-[64%] flex flex-col min-w-0"
                              >
                                {/* DISTINCT TOP CARD: ESTIMASI PENDAPATAN */}
                                <div
                                  style={{
                                    borderColor: P.border,
                                    borderWidth: borderWidthStyle,
                                    borderTopWidth:
                                      ST.topAccentWidthPt > 0
                                        ? `${ST.topAccentWidthPt}px`
                                        : borderWidthStyle,
                                    borderTopColor:
                                      ST.topAccentWidthPt > 0
                                        ? P.accent
                                        : P.border,
                                    borderRadius: cardRadiusStyle,
                                  }}
                                  className="bg-white overflow-hidden shrink-0"
                                >
                                  <div
                                    style={{
                                      backgroundColor: P.surplusBg,
                                      borderColor: P.surplusBorder,
                                    }}
                                    className="border-b px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap"
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        style={{
                                          color: P.surplusInk,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="text-[10px] font-bold uppercase tracking-wider"
                                      >
                                        {isWeeklyDeck
                                          ? `Estimasi Pendapatan (Week ${selectedWeek})`
                                          : 'Estimasi Pendapatan'}
                                      </span>
                                      <span
                                        style={{
                                          backgroundColor: '#FFFFFF',
                                          borderColor: P.surplusBorder,
                                          color: P.surplusInk,
                                          borderRadius: pillRadiusStyle,
                                          fontFamily:
                                            activeFontSpec.cssNumericFont,
                                        }}
                                        className="border px-1.5 py-0.5 text-[9px] font-bold tabular-nums"
                                      >
                                        {revenueLayout.accountCount} akun
                                      </span>
                                    </div>
                                    <span
                                      style={{
                                        backgroundColor: '#FFFFFF',
                                        borderColor: P.surplusBorder,
                                        color: P.accentDeep,
                                        borderRadius: pillRadiusStyle,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="border px-2 py-0.5 text-[9px] font-semibold tabular-nums shrink-0 whitespace-nowrap"
                                    >
                                      Kurs {formatIDR(fxRate)}/USD
                                    </span>
                                  </div>

                                  <div className="bg-white px-3.5 py-1.5">
                                    {revenueLayout.isEmpty ? (
                                      <div
                                        style={{ color: P.inkMicro }}
                                        className="text-[10px] py-1"
                                      >
                                        {revenueLayout.emptyLabel}
                                      </div>
                                    ) : revenueLayout.columns === 1 ? (
                                      <div
                                        className="divide-y"
                                        style={{ borderColor: P.borderSoft }}
                                      >
                                        {revenueLayout.items.map((it) => (
                                          <div
                                            key={it.id}
                                            style={{
                                              fontSize: `${Math.max(
                                                9.5,
                                                proportions.cpmPreviewFontPx -
                                                  0.2
                                              )}px`,
                                            }}
                                            className="flex items-center justify-between gap-2 py-1"
                                          >
                                            <div className="flex items-center gap-1 min-w-0">
                                              <span
                                                style={{ color: P.ink }}
                                                className="font-semibold truncate"
                                              >
                                                {it.name}
                                              </span>
                                              {it.platform ? (
                                                <span
                                                  style={{
                                                    color: P.inkSecondary,
                                                  }}
                                                  className="shrink-0"
                                                >
                                                  &middot; {it.platform}
                                                </span>
                                              ) : null}
                                              <span
                                                style={{
                                                  color: P.inkMicro,
                                                  fontFamily:
                                                    activeFontSpec.cssNumericFont,
                                                }}
                                                className="shrink-0 tabular-nums"
                                              >
                                                &middot; {formatUSD(it.usd)}
                                              </span>
                                            </div>
                                            <span
                                              style={{
                                                color: P.ink,
                                                fontFamily:
                                                  activeFontSpec.cssNumericFont,
                                              }}
                                              className="font-bold tabular-nums shrink-0"
                                            >
                                              {formatIDR(it.idr)}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div
                                        style={{ borderColor: P.borderSoft }}
                                        className="grid grid-cols-1 sm:grid-cols-2 sm:divide-x"
                                      >
                                        <div
                                          className="sm:pr-3 divide-y"
                                          style={{ borderColor: P.borderSoft }}
                                        >
                                          {revenueLayout.leftItems.map((it) => (
                                            <div
                                              key={it.id}
                                              className="flex items-center justify-between gap-1.5 py-1 text-[9.5px]"
                                            >
                                              <span
                                                style={{ color: P.ink }}
                                                className="font-medium truncate min-w-0"
                                              >
                                                {it.name}
                                                {it.platform
                                                  ? ` \u00B7 ${it.platform}`
                                                  : ''}
                                              </span>
                                              <span className="flex items-center gap-1 shrink-0 tabular-nums">
                                                <span
                                                  style={{
                                                    color: P.inkMicro,
                                                    fontFamily:
                                                      activeFontSpec.cssNumericFont,
                                                  }}
                                                  className="text-[8.5px]"
                                                >
                                                  {formatUSD(it.usd)}
                                                </span>
                                                <span
                                                  style={{
                                                    color: P.ink,
                                                    fontFamily:
                                                      activeFontSpec.cssNumericFont,
                                                  }}
                                                  className="font-bold"
                                                >
                                                  {formatIDR(it.idr)}
                                                </span>
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                        <div
                                          className="sm:pl-3 divide-y"
                                          style={{ borderColor: P.borderSoft }}
                                        >
                                          {revenueLayout.rightItems.map(
                                            (it) => (
                                              <div
                                                key={it.id}
                                                className="flex items-center justify-between gap-1.5 py-1 text-[9.5px]"
                                              >
                                                <span
                                                  style={{ color: P.ink }}
                                                  className="font-medium truncate min-w-0"
                                                >
                                                  {it.name}
                                                  {it.platform
                                                    ? ` \u00B7 ${it.platform}`
                                                    : ''}
                                                </span>
                                                <span className="flex items-center gap-1 shrink-0 tabular-nums">
                                                  <span
                                                    style={{
                                                      color: P.inkMicro,
                                                      fontFamily:
                                                        activeFontSpec.cssNumericFont,
                                                    }}
                                                    className="text-[8.5px]"
                                                  >
                                                    {formatUSD(it.usd)}
                                                  </span>
                                                  <span
                                                    style={{
                                                      color: P.ink,
                                                      fontFamily:
                                                        activeFontSpec.cssNumericFont,
                                                    }}
                                                    className="font-bold"
                                                  >
                                                    {formatIDR(it.idr)}
                                                  </span>
                                                </span>
                                              </div>
                                            )
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  <div
                                    style={{
                                      backgroundColor: P.surplusBg,
                                      borderTopColor: P.surplusBorder,
                                    }}
                                    className="border-t px-3.5 py-2 flex items-center justify-between gap-2 text-[11px] font-bold"
                                  >
                                    <span style={{ color: P.surplusInk }}>
                                      {isWeeklyDeck
                                        ? `Total Pendapatan Week ${selectedWeek}`
                                        : 'Total Estimasi Pendapatan'}
                                    </span>
                                    <span
                                      style={{
                                        color: P.surplusInk,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="tabular-nums shrink-0 whitespace-nowrap"
                                    >
                                      {formatIDR(revenueLayout.totalIdr)}{' '}
                                      <span
                                        style={{ color: P.inkSecondary }}
                                        className="text-[10px] font-semibold"
                                      >
                                        (&asymp;{' '}
                                        {formatUSD(revenueLayout.totalUsd)})
                                      </span>
                                    </span>
                                  </div>
                                </div>

                                {/* DISTINCT BOTTOM CARD: RINCIAN PENGELUARAN (CPM) */}
                                <div
                                  style={{
                                    borderColor: P.border,
                                    borderWidth: borderWidthStyle,
                                    borderTopWidth:
                                      ST.topAccentWidthPt > 0
                                        ? `${ST.topAccentWidthPt}px`
                                        : borderWidthStyle,
                                    borderTopColor:
                                      ST.topAccentWidthPt > 0
                                        ? P.accent
                                        : P.border,
                                    borderRadius: cardRadiusStyle,
                                  }}
                                  className="flex-1 bg-white overflow-hidden flex flex-col justify-between min-w-0"
                                >
                                  <div
                                    style={{
                                      backgroundColor: isBoardroom
                                        ? P.headerBandBg
                                        : P.porcelain,
                                      borderColor: P.border,
                                    }}
                                    className="border-b px-3.5 py-2 flex items-center justify-between gap-2"
                                  >
                                    <span
                                      style={{
                                        color: isBoardroom
                                          ? '#FFFFFF'
                                          : P.accentDeep,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="text-[10px] font-bold uppercase tracking-wider"
                                    >
                                      {isLedger
                                        ? '[02] RINCIAN PENGELUARAN (CPM)'
                                        : 'Rincian Pengeluaran (CPM)'}
                                    </span>
                                    <span
                                      style={{
                                        color: isBoardroom
                                          ? '#D1D5DB'
                                          : P.inkMicro,
                                      }}
                                      className="text-[9px] font-medium"
                                    >
                                      6 Kategori &middot; 2 Kolom
                                    </span>
                                  </div>

                                  <div
                                    style={{ borderColor: P.border }}
                                    className="flex-1 grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x"
                                  >
                                    <PreviewCpmCategoryColumn
                                      blocks={cpmLayout.leftColumn}
                                      palette={P}
                                      fontSpec={activeFontSpec}
                                      compact={
                                        cpmLayout.density !== 'comfortable'
                                      }
                                      rowPadYPx={proportions.cpmRowPaddingY}
                                      rowFontPx={proportions.cpmPreviewFontPx}
                                    />
                                    <PreviewCpmCategoryColumn
                                      blocks={cpmLayout.rightColumn}
                                      palette={P}
                                      fontSpec={activeFontSpec}
                                      compact={
                                        cpmLayout.density !== 'comfortable'
                                      }
                                      rowPadYPx={proportions.cpmRowPaddingY}
                                      rowFontPx={proportions.cpmPreviewFontPx}
                                    />
                                  </div>

                                  <div
                                    style={{
                                      backgroundColor: P.accentSurface,
                                      borderTopColor: P.accent,
                                    }}
                                    className="border-t px-3.5 py-2 flex items-center justify-between text-[11px] font-bold"
                                  >
                                    <span style={{ color: P.accentDeep }}>
                                      Total Pengeluaran (CPM)
                                    </span>
                                    <span
                                      style={{
                                        color: P.ink,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="tabular-nums"
                                    >
                                      {formatIDR(cpmLayout.totalCpmIdr)}{' '}
                                      <span
                                        style={{ color: P.inkSecondary }}
                                        className="text-[10px] font-semibold"
                                      >
                                        (&asymp;{' '}
                                        {formatUSD(cpmLayout.totalCpmUsd)})
                                      </span>
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* =============================================== */}
                            {/* BOTTOM ROW: 100%-MAIN-ZONE-SPAN NOTES UPDATE    */}
                            {/* ZERO OVERLAP · ZERO TRUNCATION · 1/2/3 COLS!    */}
                            {/* =============================================== */}
                            <div
                              style={{
                                borderColor: P.border,
                                borderWidth: borderWidthStyle,
                                borderTopWidth:
                                  ST.topAccentWidthPt > 0
                                    ? `${ST.topAccentWidthPt}px`
                                    : borderWidthStyle,
                                borderTopColor:
                                  ST.topAccentWidthPt > 0 ? P.accent : P.border,
                                borderLeftWidth:
                                  isLedger || isEditorial
                                    ? borderWidthStyle
                                    : '3.5px',
                                borderLeftColor: isLedger ? P.border : P.accent,
                                borderRadius: cardRadiusStyle,
                              }}
                              className="w-full bg-white px-4 py-3"
                            >
                              <h3
                                style={{
                                  color: P.accentDeep,
                                  fontFamily: ST.italicNotesHeader
                                    ? activeFontSpec.cssHeadingFont
                                    : activeFontSpec.cssNumericFont,
                                }}
                                className={`mb-1.5 ${
                                  ST.italicNotesHeader
                                    ? 'italic text-xs font-semibold'
                                    : 'text-[10px] font-bold uppercase tracking-wider'
                                }`}
                              >
                                {isLedger
                                  ? `[03] NOTES UPDATE // ${periodUpperLabel}`
                                  : ST.italicNotesHeader
                                    ? `Notes Update — ${periodDisplayLabel}`
                                    : `Notes Update · ${periodDisplayLabel}`}
                              </h3>

                              <div
                                className={`grid ${notesGridColsClass} gap-3 items-start`}
                              >
                                {notesLayout.columnLists.map(
                                  (colBullets, cIdx) => (
                                    <ul
                                      key={`ncol-${cIdx}`}
                                      className="flex flex-col gap-1.5 min-w-0"
                                    >
                                      {colBullets.map((note, bIdx) => (
                                        <li
                                          key={`nb-${cIdx}-${bIdx}`}
                                          style={{ color: P.ink }}
                                          className={`flex items-start gap-1.5 ${notesLayout.previewTextClass}`}
                                        >
                                          <span
                                            style={{ color: P.accent }}
                                            className="font-bold shrink-0"
                                          >
                                            •
                                          </span>
                                          <span className="break-words min-w-0">
                                            {note}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )
                                )}
                              </div>
                            </div>
                          </div>

                          {/* RIGHT ZONE (~33% = 4/12 COLS, FULL HEIGHT): BUKTI SS + SUMMARY */}
                          <div className="lg:col-span-4 flex flex-col justify-between gap-3 min-w-0">
                            <div
                              style={{
                                backgroundColor: P.porcelain,
                                borderColor: P.border,
                                borderWidth: borderWidthStyle,
                                borderTopWidth:
                                  ST.topAccentWidthPt > 0
                                    ? `${ST.topAccentWidthPt}px`
                                    : borderWidthStyle,
                                borderTopColor:
                                  ST.topAccentWidthPt > 0 ? P.accent : P.border,
                                borderRadius: cardRadiusStyle,
                              }}
                              className="flex-1 p-3 flex flex-col gap-2.5 overflow-hidden"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  style={{
                                    color: P.accentDeep,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="text-[10px] font-bold uppercase tracking-wider"
                                >
                                  {isLedger
                                    ? '[04] BUKTI SALDO & VERIFIKASI'
                                    : 'Bukti Saldo & Verifikasi'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setProofDrawerOpen(true)}
                                  style={{
                                    backgroundColor: P.accentSurface,
                                    color: P.accentDeep,
                                    borderRadius: pillRadiusStyle,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="px-2.5 py-0.5 text-[10px] font-bold transition-opacity hover:opacity-80"
                                >
                                  {eqItems.length} Pos · {totalShotsCount} Bukti
                                  SS
                                </button>
                              </div>

                              {eqItems.length === 0 ? (
                                <div
                                  style={{
                                    borderColor: P.border,
                                    color: P.inkSecondary,
                                    borderRadius: innerRadiusStyle,
                                  }}
                                  className="flex-1 border border-dashed bg-white flex items-center justify-center p-6 text-xs"
                                >
                                  Belum ada Pos Saldo tercatat untuk {u.name}.
                                </div>
                              ) : (
                                <div className="grid grid-cols-2 gap-2 auto-rows-min overflow-y-auto max-h-[380px] pr-0.5">
                                  {eqItems.map((item) => {
                                    const shots = getEquityItemProofList(item);
                                    const verified =
                                      isEquityItemCountedValid(item);
                                    const isMulti = shots.length >= 2;

                                    return (
                                      <div
                                        key={item.id}
                                        style={{
                                          borderColor: P.border,
                                          borderRadius: innerRadiusStyle,
                                        }}
                                        className={`border bg-white p-2 flex flex-col justify-between gap-1.5 ${
                                          isMulti ? 'col-span-2' : 'col-span-1'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1">
                                          <span
                                            style={{ color: P.ink }}
                                            className="text-[10px] font-bold truncate"
                                          >
                                            {item.institutionName}
                                          </span>
                                          <span
                                            style={{
                                              color: P.accentDeep,
                                              fontFamily:
                                                activeFontSpec.cssNumericFont,
                                            }}
                                            className="text-[10px] font-bold tabular-nums shrink-0"
                                          >
                                            {formatIDR(item.amountIDR)}
                                          </span>
                                        </div>

                                        {shots.length > 0 ? (
                                          <div
                                            className={`grid gap-1.5 ${
                                              shots.length >= 2
                                                ? 'grid-cols-2'
                                                : 'grid-cols-1'
                                            }`}
                                          >
                                            {shots.slice(0, 3).map((sh, i) => (
                                              <div
                                                key={i}
                                                style={{
                                                  borderColor: P.borderSoft,
                                                  backgroundColor: P.porcelain,
                                                  borderRadius:
                                                    isLedger ? '0px' : '4px',
                                                }}
                                                className="h-24 border p-1 flex items-center justify-center overflow-hidden"
                                              >
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img
                                                  src={sh.url}
                                                  alt={
                                                    sh.caption ||
                                                    item.institutionName
                                                  }
                                                  crossOrigin="anonymous"
                                                  className="h-full w-full object-contain"
                                                />
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <div className="flex items-center justify-between pt-0.5">
                                            <span
                                              style={{
                                                backgroundColor:
                                                  P.accentSurface,
                                                color: P.accentDeep,
                                                fontFamily:
                                                  activeFontSpec.cssNumericFont,
                                              }}
                                              className="rounded px-1.5 py-0.5 text-[8.5px] font-bold"
                                            >
                                              {categoryTag(item.category)}
                                            </span>
                                            <span
                                              style={{
                                                backgroundColor: verified
                                                  ? P.surplusBg
                                                  : P.subtleSurface,
                                                color: verified
                                                  ? P.surplusInk
                                                  : P.inkMicro,
                                                fontFamily:
                                                  activeFontSpec.cssNumericFont,
                                              }}
                                              className="rounded px-1.5 py-0.5 text-[8.5px] font-semibold"
                                            >
                                              {verified
                                                ? 'TERCATAT ✓'
                                                : 'NON-SS'}
                                            </span>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {/* Bottom-Right Summary Box (Realisasi Omzet, Total CPM, Selisih + Runway) */}
                            <div
                              style={{
                                borderColor: P.border,
                                borderWidth: borderWidthStyle,
                                borderRadius: cardRadiusStyle,
                              }}
                              className="bg-white p-3 space-y-1.5 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span style={{ color: P.inkSecondary }}>
                                  {isWeeklyDeck
                                    ? `Realisasi Omzet W${selectedWeek}`
                                    : 'Realisasi Omzet'}
                                </span>
                                <span
                                  style={{
                                    color: P.ink,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="font-bold tabular-nums text-right"
                                >
                                  {formatUSD(brMetrics.realisasiOmzetUsd)} ·
                                  &asymp;{' '}
                                  {formatIDR(brMetrics.realisasiOmzetIdr)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span style={{ color: P.inkSecondary }}>
                                  Total Pengeluaran (CPM)
                                </span>
                                <span
                                  style={{
                                    color: P.inkSecondary,
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="font-semibold tabular-nums"
                                >
                                  {formatIDR(brMetrics.totalCpmIdr)}
                                </span>
                              </div>
                              <div
                                style={{
                                  backgroundColor: brMetrics.isSurplus
                                    ? P.surplusBg
                                    : P.deficitBg,
                                  borderColor: brMetrics.isSurplus
                                    ? P.surplusBorder
                                    : P.deficitBorder,
                                  color: brMetrics.isSurplus
                                    ? P.surplusInk
                                    : P.deficitInk,
                                  borderRadius: innerRadiusStyle,
                                }}
                                className="border px-2.5 py-1.5 flex items-center justify-between gap-2 font-bold"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span>Selisih</span>
                                  <span
                                    style={{
                                      color: P.accentDeep,
                                      borderRadius: pillRadiusStyle,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="bg-white px-2 py-0.5 text-[9.5px] font-semibold tabular-nums"
                                  >
                                    {brMetrics.runwayLabel}
                                  </span>
                                </div>
                                <span
                                  style={{
                                    fontFamily: activeFontSpec.cssNumericFont,
                                  }}
                                  className="tabular-nums"
                                >
                                  {brMetrics.isSurplus ? '+' : '-'}
                                  {formatIDR(Math.abs(brMetrics.selisihIdr))}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                {/* =========================================================== */}
                {/* OPTIONAL APPENDIX SLIDE                                     */}
                {/* =========================================================== */}
                {currentSlide.kind === 'proof_appendix' &&
                  (() => {
                    const u = currentSlide.unit;
                    const eqItems = sortEquityItemsByOrder(u.equityItems ?? []);
                    const totalShotsCount = eqItems.reduce(
                      (acc, it) => acc + getEquityItemProofList(it).length,
                      0
                    );

                    return (
                      <div className="flex-1 flex flex-col overflow-hidden bg-white">
                        <div
                          style={{
                            backgroundColor: isBoardroom
                              ? P.headerBandBg
                              : P.subtleSurface,
                            borderColor: P.border,
                          }}
                          className="border-b px-6 py-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3">
                            <div
                              style={{
                                borderColor: P.border,
                                borderRadius: innerRadiusStyle,
                              }}
                              className="h-9 w-9 border bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden"
                            >
                              {u.logoUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={u.logoUrl}
                                  alt={u.name}
                                  crossOrigin="anonymous"
                                  className="h-full w-full object-contain"
                                />
                              ) : (
                                <span
                                  style={{ color: P.accentDeep }}
                                  className="text-[10px] font-bold"
                                >
                                  {getInitials(u.name)}
                                </span>
                              )}
                            </div>
                            <div>
                              <h2
                                style={{
                                  color: isBoardroom ? '#FFFFFF' : P.ink,
                                  fontFamily: activeFontSpec.cssHeadingFont,
                                }}
                                className="text-sm sm:text-base font-bold"
                              >
                                Lampiran Bukti SS Full-Size — {u.name}
                              </h2>
                              <p
                                style={{
                                  color: isBoardroom
                                    ? '#D1CEE0'
                                    : P.inkSecondary,
                                }}
                                className="text-[10.5px]"
                              >
                                {periodDisplayLabel} · Seluruh Pos Saldo Terverifikasi
                              </p>
                            </div>
                          </div>

                          <span
                            style={{
                              backgroundColor: P.accentSurface,
                              borderColor: P.accentSurfaceBorder,
                              color: P.accentDeep,
                              borderRadius: pillRadiusStyle,
                              fontFamily: activeFontSpec.cssNumericFont,
                            }}
                            className="border px-3 py-1 text-[11px] font-semibold tabular-nums"
                          >
                            {eqItems.length} Pos · {totalShotsCount} Bukti SS
                          </span>
                        </div>

                        <div className="flex-1 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                          {eqItems.slice(0, 6).map((item) => {
                            const shots = getEquityItemProofList(item);
                            return (
                              <div
                                key={`prev-appx-${item.id}`}
                                style={{
                                  borderColor: P.border,
                                  borderWidth: borderWidthStyle,
                                  borderRadius: cardRadiusStyle,
                                }}
                                className="bg-white p-3 flex flex-col justify-between gap-2"
                              >
                                <div className="flex items-center justify-between">
                                  <span
                                    style={{ color: P.ink }}
                                    className="text-xs font-bold truncate"
                                  >
                                    {item.institutionName}
                                  </span>
                                  <span
                                    style={{
                                      color: P.accentDeep,
                                      fontFamily: activeFontSpec.cssNumericFont,
                                    }}
                                    className="text-xs font-bold tabular-nums"
                                  >
                                    {formatIDR(item.amountIDR)}
                                  </span>
                                </div>
                                {shots.length > 0 ? (
                                  <div className="flex-1 min-h-[140px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {shots.slice(0, 2).map((sh, i) => (
                                      <div
                                        key={i}
                                        style={{
                                          backgroundColor: P.porcelain,
                                          borderColor: P.borderSoft,
                                          borderRadius: innerRadiusStyle,
                                        }}
                                        className="border p-1.5 flex items-center justify-center overflow-hidden"
                                      >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                          src={sh.url}
                                          alt={item.institutionName}
                                          crossOrigin="anonymous"
                                          className="h-full w-full object-contain"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div
                                    style={{
                                      backgroundColor: P.subtleSurface,
                                      borderColor: P.border,
                                      borderRadius: innerRadiusStyle,
                                    }}
                                    className="flex-1 min-h-[140px] border flex flex-col items-center justify-center p-4 text-center"
                                  >
                                    <div
                                      style={{
                                        color: P.ink,
                                        fontFamily:
                                          activeFontSpec.cssNumericFont,
                                      }}
                                      className="text-base font-bold tabular-nums"
                                    >
                                      {formatIDR(item.amountIDR)}
                                    </div>
                                    <div
                                      style={{ color: P.inkSecondary }}
                                      className="text-xs mt-1"
                                    >
                                      {item.accountHolder ||
                                        'Pos Saldo Tercatat (Non-SS)'}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                {/* =========================================================== */}
                {/* PAGE 18: EDITORIAL CLOSING SLIDE (MATCHES SLIDE 1 COVER)    */}
                {/* =========================================================== */}
                {currentSlide.kind === 'closing' && (
                  <div
                    style={{
                      backgroundColor:
                        isMinimal || isLedger ? '#FFFFFF' : '#FAF9FB',
                    }}
                    className="relative flex-1 flex flex-col justify-between overflow-hidden px-10 sm:px-14 pt-9 pb-7"
                  >
                    {/* Silky-smooth feathered top-right plum/accent radial aura */}
                    <div
                      aria-hidden="true"
                      style={{
                        background: `radial-gradient(circle at 50% 50%, ${P.accent}38 0%, ${P.accent}1A 42%, transparent 72%)`,
                      }}
                      className="pointer-events-none absolute -top-20 -right-16 h-[340px] w-[340px] rounded-full blur-2xl"
                    />

                    {/* Top-Left Brand Lockup */}
                    <div className="relative z-10 flex items-center gap-3">
                      <BrandMark className="h-9 w-9 shrink-0" />
                      <span
                        style={{
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-xs font-semibold uppercase tracking-[0.22em] text-[#141218]"
                      >
                        SANTHER
                      </span>
                    </div>

                    {/* Middle-Left Hero Block */}
                    <div className="relative z-10 my-auto py-8 max-w-2xl">
                      <div
                        style={{
                          color: P.accent,
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="text-[11px] font-semibold uppercase tracking-[0.24em] mb-4"
                      >
                        EXECUTIVE REPORT
                      </div>
                      <h2
                        style={{
                          fontFamily: activeFontSpec.cssHeadingFont,
                        }}
                        className="text-5xl sm:text-7xl font-bold leading-[0.94] tracking-[-0.035em] text-[#141218]"
                      >
                        Terima
                        <br />
                        Kasih
                      </h2>
                      <p className="mt-4 text-lg sm:text-xl font-normal text-slate-500">
                        {periodDisplayLabel}
                      </p>
                    </div>

                    {/* Bottom Hairline Divider + 2-Side Footer */}
                    <div className="relative z-10 border-t border-slate-200/90 pt-3.5 flex items-center justify-between gap-4 text-xs">
                      <span className="text-slate-500">
                        Santher
                      </span>
                      <span
                        style={{
                          fontFamily: activeFontSpec.cssNumericFont,
                        }}
                        className="font-semibold text-[#141218] tabular-nums"
                      >
                        {unitSummaryLabel} · {totalTeamMembers} Personil
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Compact Pre-Export Proof Management Drawer inside Report Lab */}
      <StudioProofDrawer
        open={proofDrawerOpen}
        initialStudioId={activeDrawerStudio}
        allowedStudios={allowedStudioIds}
        onClose={() => setProofDrawerOpen(false)}
      />
    </div>
  );
}
