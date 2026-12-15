'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React, { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DEFAULT_FX_RATE,
  MONTH_LIST,
  STUDIO_SHORT_NAMES,
  STUDIO_SLUG_TO_ID,
  type MonthKey,
  type StudioId,
  type StudioScopeSlug,
  type WeekKey,
  flushPendingSupabaseSync,
  useWorkspaceStore,
  useWorkspaceSyncStatus,
} from '@/lib/workspace-store';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import {
  filterActiveStudios,
  isStudioArchived,
} from '@/lib/studio-archive-guard';
import {
  buildFallbackSlidesFromDocSections,
  type DocSectionSpec,
  type ExecutiveSlideSpec,
} from '@/lib/executive-report-engine';
import {
  exportExecutiveDataToCsv,
  exportExecutiveDeckToPdf,
  exportExecutiveDeckToPng,
  exportExecutiveReportToDoc,
} from '@/lib/export-utils';
import { StudioAvatar } from '@/components/studio-avatar';
import {
  formatPeriodKeyToIndonesianLabel,
  formatShortPeriodPillLabel,
  getNextPeriodKey,
  isValidPeriodKey,
  resolveDefaultOpenPeriodKey,
  sortPeriodsDescending,
  splitPeriodsForSwitcher,
  type PeriodLike,
} from '@/lib/period-utils';
import { isRouteVisibleByModuleConfig } from '@/lib/module-visibility';
import {
  formatSavedWibLabel,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';

export interface IslandPeriodModeOption {
  value: string;
  label: string;
}

export interface IslandExportConfig {
  fileNamePrefix: string;
  csvRows?: ReadonlyArray<Record<string, string | number>>;
  docTitle: string;
  docSubtitle?: string;
  docSections?: readonly DocSectionSpec[];
  executiveSlides?: readonly ExecutiveSlideSpec[];
  onExportPng?: () => Promise<void> | void;
  onExportPdf?: () => Promise<void> | void;
  onCustomPngExport?: () => Promise<void> | void;
  onCustomPdfExport?: () => Promise<void> | void;
  onExportCsv?: () => void;
  onExportDoc?: () => void;
}

export interface DynamicIslandToolbarProps {
  /** Override studio badge label on Santer Workspace-wide global pages (e.g. 'Global Santer Workspace'). */
  studioScopeLabel?: string;
  /** Hide studio selector when page is strictly global (e.g. Household / Admin). */
  allowStudioSwitch?: boolean;
  /** Override active studio ID if page keeps local state. */
  activeStudioId?: StudioId;
  /** Optional override list of selectable StudioIds (e.g. Rumah Usaha-scoped Inventory). */
  allowedStudioIdsOverride?: readonly StudioId[];
  onSelectStudio?: (studioId: StudioId) => void;
  /** Period selector visibility & handlers. */
  showMonthSelector?: boolean;
  activeMonth?: MonthKey;
  onSelectMonth?: (month: MonthKey) => void;
  /** Optional week pills (W1-W4) for Weekly / Daily pages. */
  showWeekSelector?: boolean;
  activeWeek?: WeekKey;
  onSelectWeek?: (week: WeekKey) => void;
  /** Optional period mode selector (e.g. Mingguan | Bulanan | Tahunan or All | Active Studio). */
  periodMode?: string;
  periodModeOptions?: ReadonlyArray<IslandPeriodModeOption>;
  onPeriodModeChange?: (mode: string) => void;
  /** Compact period badge text override when month selector is hidden. */
  periodLabel?: string;
  /** Currency switch (USD | IDR) & FX Rate editor. */
  showCurrencyToggle?: boolean;
  currency?: 'USD' | 'IDR';
  onCurrencyChange?: (cur: 'USD' | 'IDR') => void;
  showFxEditor?: boolean;
  /** Export & Action Hub. */
  exportConfig?: IslandExportConfig;
  onRefresh?: () => void;
  onReset?: () => void;
  resetLabel?: string;
  quickLinks?: ReadonlyArray<{ label: string; href: string }>;
  /** Optional compact page-specific action button placed nicely inside Section 3. */
  customActions?: React.ReactNode;
  /** Viewport placement mode: 'desktop' (md:+ topbar) or 'mobile' (< md capsule + bottom sheet). */
  variant?: 'desktop' | 'mobile';
}

const DEFAULT_QUICK_LINKS: ReadonlyArray<{ label: string; href: string }> = [
  { label: 'Overview', href: '/dashboard/overview' },
  { label: 'Monthly', href: '/dashboard/finance/monthly' },
  { label: 'Weekly', href: '/dashboard/finance/weekly' },
  { label: 'FF Ledger', href: '/dashboard/finance' },
  { label: 'Daily Sheet', href: '/dashboard/ops/daily' },
  { label: 'Reports', href: '/dashboard/reports' },
];

const DynamicIslandSyncLabel = memo(function DynamicIslandSyncLabel({
  busyFormat,
  syncFlash,
  compact = false,
}: {
  busyFormat: 'png' | 'pdf' | 'csv' | 'doc' | null;
  syncFlash: boolean;
  compact?: boolean;
}) {
  const { syncStatus, lastSavedWib } = useWorkspaceSyncStatus();
  if (compact) {
    return (
      <span
        className={
          syncStatus === 'error'
            ? 'text-rose-400 font-bold'
            : syncStatus === 'syncing'
              ? 'text-amber-300'
              : undefined
        }
      >
        {busyFormat
          ? `${busyFormat.toUpperCase()}...`
          : syncStatus === 'syncing'
            ? 'Sync...'
            : syncStatus === 'error'
              ? 'Error!'
              : syncFlash
                ? 'Synced ✓'
                : '⚡ Hub'}
      </span>
    );
  }

  return (
    <span
      className={
        syncStatus === 'error'
          ? 'text-rose-400 font-bold'
          : syncStatus === 'syncing'
            ? 'text-amber-300'
            : undefined
      }
    >
      {busyFormat
        ? `Export ${busyFormat.toUpperCase()}...`
        : syncStatus === 'syncing'
          ? 'Menyimpan...'
          : syncStatus === 'error'
            ? 'Gagal simpan'
            : syncFlash
              ? 'Synced ✓'
              : syncStatus === 'saved' && lastSavedWib
                ? (
                    <>
                      <span className="xl:hidden">⚡ Hub</span>
                      <span className="hidden xl:inline 2xl:hidden">Saved ✓</span>
                      <span className="hidden 2xl:inline">{formatSavedWibLabel(lastSavedWib)}</span>
                    </>
                  )
                : (
                    <>
                      <span className="2xl:hidden">⚡ Hub</span>
                      <span className="hidden 2xl:inline">⚡ Control Hub</span>
                    </>
                  )}
    </span>
  );
});

const DynamicIslandSyncErrorBanner = memo(function DynamicIslandSyncErrorBanner() {
  const { syncStatus, syncError, clearSyncError } = useWorkspaceSyncStatus();
  const [retrying, setRetrying] = useState(false);

  if (syncStatus !== 'error' || !syncError) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 right-4 z-[90] max-w-md rounded-2xl border border-rose-500/40 bg-[#1B1216]/95 px-4 py-3 text-xs text-rose-100 shadow-[0_18px_45px_rgba(127,29,29,0.45)] backdrop-blur-md"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500/20 text-[11px] font-bold text-rose-300">
          !
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="font-semibold text-rose-200">
            Gagal menyimpan perubahan ke database
          </div>
          <p className="break-words text-[11px] leading-relaxed text-rose-100/90">
            {syncError}
          </p>
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={retrying}
              onClick={async () => {
                setRetrying(true);
                try {
                  await flushPendingSupabaseSync();
                } finally {
                  setRetrying(false);
                }
              }}
              className="rounded-full bg-rose-500 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-400 disabled:opacity-50"
            >
              {retrying ? 'Menyimpan...' : 'Coba Lagi'}
            </button>
            <button
              type="button"
              onClick={() => clearSyncError()}
              className="rounded-full border border-rose-300/25 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-white/10"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

export const OPEN_COMMAND_PALETTE_EVENT = 'santer:open-command-palette';

export function openGlobalCommandPalette(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
}

// Single-open-instance coordinator guaranteeing desktop & mobile DynamicIslandToolbar
// instances can NEVER mount two open popovers/sheets simultaneously.
let activeOpenIslandId: string | null = null;
const openIslandListeners = new Set<(openId: string | null) => void>();

export function setGlobalOpenIslandInstance(nextId: string | null): void {
  if (activeOpenIslandId === nextId) return;
  activeOpenIslandId = nextId;
  openIslandListeners.forEach((listener) => {
    listener(activeOpenIslandId);
  });
}

export function getGlobalOpenIslandInstance(): string | null {
  return activeOpenIslandId;
}

export function subscribeGlobalOpenIsland(
  listener: (openId: string | null) => void
): () => void {
  openIslandListeners.add(listener);
  return () => {
    openIslandListeners.delete(listener);
  };
}

export function formatCompactMobileIslandPeriod(
  effectiveMonth: string,
  options?: {
    periodLabel?: string;
    showWeekSelector?: boolean;
    effectiveWeek?: string;
  }
): string {
  if (options?.periodLabel) return options.periodLabel;
  const yearMatch = effectiveMonth.match(/\b(\d{4})$/);
  const shortYear = yearMatch ? yearMatch[1].slice(-2) : '';
  const shortM = `${formatShortPeriodPillLabel(effectiveMonth)}${
    shortYear ? ` ${shortYear}` : ''
  }`.trim();
  if (options?.showWeekSelector && options.effectiveWeek) {
    return `${shortM}·${options.effectiveWeek.toUpperCase()}`;
  }
  return shortM;
}

// Module-level bridge syncing page-specific Control Hub options (exportConfig,
// currency, week/mode toggles, reset, customActions) into the SINGLE top-center
// DynamicIslandToolbar mounted in app/dashboard/layout.tsx.
let activePageIslandConfig: DynamicIslandToolbarProps | null = null;
const islandConfigListeners = new Set<() => void>();

function notifyIslandConfigListeners(): void {
  islandConfigListeners.forEach((listener) => {
    listener();
  });
}

function getIslandConfigSignature(
  cfg: DynamicIslandToolbarProps | null
): string {
  if (!cfg) return 'null';
  const modeOptsKey = Array.isArray(cfg.periodModeOptions)
    ? cfg.periodModeOptions.map((o) => `${o.value}:${o.label}`).join(',')
    : '';
  const overrideStudiosKey = Array.isArray(cfg.allowedStudioIdsOverride)
    ? cfg.allowedStudioIdsOverride.join(',')
    : '';
  return [
    cfg.studioScopeLabel ?? '',
    String(cfg.allowStudioSwitch ?? true),
    cfg.activeStudioId ?? '',
    overrideStudiosKey,
    String(cfg.showMonthSelector ?? true),
    cfg.activeMonth ?? '',
    String(cfg.showWeekSelector ?? false),
    cfg.activeWeek ?? '',
    cfg.periodMode ?? '',
    modeOptsKey,
    cfg.periodLabel ?? '',
    String(cfg.showCurrencyToggle ?? false),
    cfg.currency ?? 'USD',
    String(cfg.showFxEditor ?? false),
    cfg.resetLabel ?? '',
    String(Boolean(cfg.onReset)),
    String(Boolean(cfg.onRefresh)),
    String(Boolean(cfg.exportConfig)),
    cfg.exportConfig?.fileNamePrefix ?? '',
    cfg.exportConfig?.docTitle ?? '',
    String(Boolean(cfg.customActions)),
  ].join('|');
}

function useDynamicIslandPageBridge(
  config: DynamicIslandToolbarProps | null
): void {
  const configRef = useRef<DynamicIslandToolbarProps | null>(config);
  const lastSigRef = useRef<string | null>(null);
  configRef.current = config;

  const nextSig = getIslandConfigSignature(config);

  // Keep ref-backed callbacks always fresh without forcing layout re-renders;
  // notify the top-center DynamicIslandToolbar ONLY when display/config primitives change.
  useEffect(() => {
    if (!configRef.current) return;
    activePageIslandConfig = configRef.current;
    if (lastSigRef.current !== nextSig) {
      lastSigRef.current = nextSig;
      notifyIslandConfigListeners();
    }
  });

  useEffect(() => {
    return () => {
      if (activePageIslandConfig === configRef.current) {
        activePageIslandConfig = null;
        lastSigRef.current = null;
        notifyIslandConfigListeners();
      }
    };
  }, []);
}

/**
 * Headless sync helper for pages with their own contextual search input (e.g. HR, Super Admin).
 * Registers page-level Control Hub options into the top-center header without rendering a second search bar.
 */
export function DynamicIslandConfigSync(
  props: DynamicIslandToolbarProps
): null {
  useDynamicIslandPageBridge(props);
  return null;
}

export interface GlobalCommandSearchTriggerProps
  extends DynamicIslandToolbarProps {
  /** Optional override placeholder inside the search trigger pill. */
  searchPlaceholder?: string;
  /** Optional extra Tailwind classes on the trigger button. */
  searchClassName?: string;
}

/**
 * Reusable compact ⌘K Command Palette trigger placed in the right-aligned page header slot
 * (where DynamicIslandToolbar used to sit). Also forwards any page-specific Control Hub props
 * cleanly to the single top-center DynamicIslandToolbar in app/dashboard/layout.tsx.
 */
export function GlobalCommandSearchTrigger({
  searchPlaceholder = 'Search studios, orders, actions...',
  searchClassName = '',
  ...islandProps
}: GlobalCommandSearchTriggerProps) {
  const hasIslandConfig = Object.keys(islandProps).length > 0;
  useDynamicIslandPageBridge(hasIslandConfig ? islandProps : null);

  return (
    <button
      type="button"
      onClick={openGlobalCommandPalette}
      aria-label="Buka Quick Search (Command Palette)"
      className={`sw-bar inline-flex items-center justify-between gap-2 w-auto sm:w-48 lg:w-56 xl:w-64 2xl:w-72 rounded-full px-2.5 sm:px-3.5 py-1.5 text-xs text-[#6E6472] dark:text-[#8E8690] whitespace-nowrap transition-colors hover:bg-[#845E7D]/[0.05] dark:hover:bg-white/[0.04] shrink-0 ${searchClassName}`}
    >
      <span className="flex items-center gap-1.5 sm:gap-2 min-w-0 truncate">
        <svg
          className="h-3.5 w-3.5 shrink-0 text-[#928A96] dark:text-[#8E8690]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <span className="sm:hidden">Cari</span>
        <span className="hidden sm:inline truncate">{searchPlaceholder}</span>
      </span>
      <kbd className="hidden sm:inline-flex shrink-0 rounded-full border border-[#845E7D]/15 bg-[#845E7D]/[0.06] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#6E6472] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#8E8690]">
        ⌘K
      </kbd>
    </button>
  );
}

export function DynamicIslandToolbar(directProps: DynamicIslandToolbarProps) {
  const [pageConfig, setPageConfig] =
    useState<DynamicIslandToolbarProps | null>(() => activePageIslandConfig);

  useEffect(() => {
    const sync = () => setPageConfig(activePageIslandConfig);
    islandConfigListeners.add(sync);
    sync();
    return () => {
      islandConfigListeners.delete(sync);
    };
  }, []);

  const mergedProps: DynamicIslandToolbarProps = {
    ...(pageConfig ?? {}),
    ...directProps,
  };

  const {
    studioScopeLabel,
    allowStudioSwitch = true,
    activeStudioId: propStudioId,
    allowedStudioIdsOverride,
    onSelectStudio,
    showMonthSelector = true,
    activeMonth: propActiveMonth,
    onSelectMonth,
    periodMode,
    periodModeOptions,
    onPeriodModeChange,
    periodLabel,
    showCurrencyToggle = false,
    currency = 'USD',
    onCurrencyChange,
    showFxEditor = false,
    exportConfig,
    onRefresh,
    onReset,
    resetLabel = 'Reset Baseline',
    quickLinks = DEFAULT_QUICK_LINKS,
    customActions,
    variant = 'desktop',
  } = mergedProps;
  const pathname = usePathname();
  const instanceId = useId();
  const isMobileVariant = variant === 'mobile';
  const {
    store,
    isTier1Super,
    allowedStudioIds,
    allowedStudioScopes,
    isStudioLocked,
    canAccessRoute,
    moduleVisibility,
    setActiveStudio,
    updateStore,
    monthlyPeriods,
    activePeriodKey,
    renstraEarlyOpenPeriodKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    maintenanceMode,
    switchActivePeriod,
    lockOrUnlockPeriod,
    createOrOpenPeriod,
    updateMaintenanceMode,
    hydrateFromSupabase,
  } = useWorkspaceStore();

  const [openInstanceId, setOpenInstanceId] = useState<string | null>(() =>
    getGlobalOpenIslandInstance()
  );
  const isOpen = openInstanceId === instanceId;
  const setIsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const currentlyOpen = getGlobalOpenIslandInstance() === instanceId;
    const shouldOpen = typeof next === 'function' ? next(currentlyOpen) : next;
    setGlobalOpenIslandInstance(shouldOpen ? instanceId : null);
  };

  useEffect(() => {
    return subscribeGlobalOpenIsland((nextId) => {
      setOpenInstanceId(nextId);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (getGlobalOpenIslandInstance() === instanceId) {
        setGlobalOpenIslandInstance(null);
      }
    };
  }, [instanceId]);

  useEffect(() => {
    setGlobalOpenIslandInstance(null);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(min-width: 768px)');
    const onBreakpointCross = () => {
      setGlobalOpenIslandInstance(null);
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onBreakpointCross);
      return () => mql.removeEventListener('change', onBreakpointCross);
    }
    return undefined;
  }, []);

  const [busyFormat, setBusyFormat] = useState<
    'png' | 'pdf' | 'csv' | 'doc' | null
  >(null);
  const [syncFlash, setSyncFlash] = useState(false);
  const [showAddPeriodBar, setShowAddPeriodBar] = useState(false);
  const [newPeriodKey, setNewPeriodKey] = useState('');
  const [newPeriodFxRate, setNewPeriodFxRate] = useState<number>(DEFAULT_FX_RATE);
  const [creatingPeriod, setCreatingPeriod] = useState(false);
  const [addPeriodError, setAddPeriodError] = useState<string | null>(null);
  const [togglingPeriodLock, setTogglingPeriodLock] = useState(false);
  const [togglingMaintenance, setTogglingMaintenance] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const effectiveStudio = propStudioId ?? store.activeStudio;
  const effectiveMonth = propActiveMonth ?? store.activeMonth;
  const fxRate = store.fxRate || DEFAULT_FX_RATE;

  // Hide any "All Studios" / "All (11)" periodMode option for non-Tier-1 users
  const visiblePeriodModeOptions = useMemo(() => {
    if (!periodModeOptions || periodModeOptions.length === 0) return [];
    if (isTier1Super) return periodModeOptions;
    return periodModeOptions.filter((opt) => {
      const val = opt.value.toLowerCase();
      const lbl = opt.label.toLowerCase();
      return (
        val !== 'all' &&
        !lbl.includes('all studio') &&
        !lbl.includes('all (11)') &&
        !lbl.includes('semua studio')
      );
    });
  }, [periodModeOptions, isTier1Super]);

  // Filter quick links strictly by 4-tier RBAC + Global Module Visibility
  const visibleQuickLinks = useMemo(
    () =>
      quickLinks.filter(
        (ql) =>
          canAccessRoute(ql.href) &&
          isRouteVisibleByModuleConfig(ql.href, moduleVisibility)
      ),
    [quickLinks, canAccessRoute, moduleVisibility]
  );

  const isRenstraRoute = Boolean(
    pathname && pathname.startsWith('/dashboard/ops/renstra')
  );

  // When navigating outside /dashboard/ops/renstra while viewing an early-only Renstra period,
  // auto-clamp silently back to the latest formal OPEN period without bumping storeMutationSeq.
  useEffect(() => {
    if (
      !isRenstraRoute &&
      renstraEarlyOpenPeriodKey &&
      activePeriodKey === renstraEarlyOpenPeriodKey &&
      !monthlyPeriods.some((p) => p.period_key === activePeriodKey)
    ) {
      const fallbackKey = resolveDefaultOpenPeriodKey(monthlyPeriods);
      if (fallbackKey && fallbackKey !== activePeriodKey) {
        void switchActivePeriod(fallbackKey, { isSystemHydration: true });
      }
    }
  }, [
    isRenstraRoute,
    renstraEarlyOpenPeriodKey,
    activePeriodKey,
    monthlyPeriods,
    switchActivePeriod,
  ]);

  // Descending period list split into newest 4 quick pills + compact archive dropdown
  const { quickPeriods, archivedPeriods, suggestedNextPeriodKey } = useMemo(() => {
    const rawList: PeriodLike[] =
      monthlyPeriods.length > 0
        ? monthlyPeriods
        : MONTH_LIST.map((mKey): PeriodLike => ({
            period_key:
              mKey === 'November 2026'
                ? '2026-11'
                : mKey === 'Oktober 2026'
                  ? '2026-10'
                  : mKey === 'September 2026'
                    ? '2026-09'
                    : mKey === 'Agustus 2026'
                      ? '2026-08'
                      : '2026-07',
            label: mKey,
            status: mKey === 'November 2026' ? 'OPEN' : 'LOCKED',
          }));
    const baseSorted = sortPeriodsDescending(rawList);
    const hasEarlyKey = Boolean(
      isRenstraRoute &&
        renstraEarlyOpenPeriodKey &&
        !baseSorted.some((p) => p.period_key === renstraEarlyOpenPeriodKey)
    );
    const withEarly: PeriodLike[] = hasEarlyKey
      ? [
          {
            period_key: renstraEarlyOpenPeriodKey!,
            label: formatPeriodKeyToIndonesianLabel(renstraEarlyOpenPeriodKey!),
            status: 'OPEN',
          },
          ...baseSorted,
        ]
      : baseSorted;
    const { quickPeriods: quick, archivedPeriods: archived } =
      splitPeriodsForSwitcher(withEarly, 4);
    const newestKey = baseSorted[0]?.period_key ?? '2026-11';
    return {
      quickPeriods: quick,
      archivedPeriods: archived,
      suggestedNextPeriodKey: getNextPeriodKey(newestKey),
    };
  }, [monthlyPeriods, isRenstraRoute, renstraEarlyOpenPeriodKey]);

  // Build visible studio pills strictly from active (non-archived) RBAC allowedStudioScopes for ALL roles including Tier 1
  const visibleStudioOptions = useMemo(() => {
    const getStudioPillMeta = (stId: StudioId) => {
      const liveProf = resolveStudioDisplayProfile(store.studioProfiles, stId);
      const customName = (liveProf?.name ?? '').trim();
      const defaultShort = STUDIO_SHORT_NAMES[stId] ?? stId;
      const label =
        customName && customName.toLowerCase() !== stId.toLowerCase()
          ? customName
          : defaultShort;
      const isUnit =
        liveProf?.unitType === 'project' || stId === 'Graviora';
      return { label, isUnit };
    };

    if (Array.isArray(allowedStudioIdsOverride) && allowedStudioIdsOverride.length > 0) {
      return filterActiveStudios(
        allowedStudioIdsOverride,
        store.studioProfiles
      ).map((stId: StudioId) => {
        const meta = getStudioPillMeta(stId);
        return {
          key: stId,
          studioId: stId,
          label: meta.label,
          isUnit: meta.isUnit,
        };
      });
    }
    if (isStudioLocked) {
      const meta = getStudioPillMeta(effectiveStudio);
      return [
        {
          key: effectiveStudio,
          studioId: effectiveStudio,
          label: meta.label,
          isUnit: meta.isUnit,
        },
      ];
    }
    const items: Array<{
      key: string;
      studioId: StudioId;
      scopeSlug: StudioScopeSlug;
      label: string;
      isUnit: boolean;
    }> = [];
    for (const scope of allowedStudioScopes) {
      const stId = STUDIO_SLUG_TO_ID[scope];
      if (!allowedStudioIds.includes(stId)) continue;
      if (isStudioArchived(scope, store.studioProfiles)) {
        continue;
      }
      const meta = getStudioPillMeta(stId);
      items.push({
        key: scope,
        studioId: stId,
        scopeSlug: scope,
        label: meta.label,
        isUnit: meta.isUnit,
      });
    }
    return items;
  }, [
    allowedStudioIdsOverride,
    isStudioLocked,
    effectiveStudio,
    allowedStudioScopes,
    allowedStudioIds,
    store.studioProfiles,
  ]);

  const isGlobalBadge = Boolean(studioScopeLabel);
  const compactStudioText = (() => {
    if (isGlobalBadge) return studioScopeLabel!;
    const liveProf = resolveStudioDisplayProfile(
      store.studioProfiles,
      effectiveStudio
    );
    const customName = (liveProf?.name ?? '').trim();
    if (customName && customName.toLowerCase() !== effectiveStudio.toLowerCase()) {
      return customName;
    }
    return STUDIO_SHORT_NAMES[effectiveStudio] ?? effectiveStudio;
  })();

  const compactPeriodText = useMemo(() => {
    if (periodLabel) return periodLabel;
    const yearMatch = effectiveMonth.match(/\b(\d{4})$/);
    const shortM = `${formatShortPeriodPillLabel(effectiveMonth)}${
      yearMatch ? ` ${yearMatch[1]}` : ''
    }`.trim();
    const modeObj = visiblePeriodModeOptions.find((m) => m.value === periodMode);
    if (modeObj) {
      return `${shortM} · ${modeObj.label}`;
    }
    return shortM;
  }, [
    periodLabel,
    effectiveMonth,
    visiblePeriodModeOptions,
    periodMode,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    function handleOutside(ev: MouseEvent) {
      const target = ev.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!sheetRef.current || !sheetRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    }
    function handleEsc(ev: KeyboardEvent) {
      if (ev.key === 'Escape') setIsOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  const handleStudioChange = (nextStudio: StudioId) => {
    if (
      isStudioLocked &&
      !(Array.isArray(allowedStudioIdsOverride) && allowedStudioIdsOverride.length > 1)
    ) {
      return;
    }
    if (onSelectStudio) {
      onSelectStudio(nextStudio);
    } else {
      setActiveStudio(nextStudio);
    }
  };

  const handleMonthChange = (nextMonth: MonthKey) => {
    void switchActivePeriod(nextMonth).then(() => {
      if (onSelectMonth) {
        onSelectMonth(nextMonth);
      }
    });
  };

  const handleQuickCreatePeriod = async () => {
    const cleanKey = (newPeriodKey || suggestedNextPeriodKey).trim();
    if (!isValidPeriodKey(cleanKey)) {
      setAddPeriodError('Format harus YYYY-MM (contoh: 2026-12)');
      return;
    }
    setCreatingPeriod(true);
    setAddPeriodError(null);
    try {
      const created = await createOrOpenPeriod({
        periodKey: cleanKey,
        fxRate: newPeriodFxRate || DEFAULT_FX_RATE,
        switchToNew: true,
      });
      if (onSelectMonth) {
        onSelectMonth(created.label as MonthKey);
      }
      setShowAddPeriodBar(false);
      setNewPeriodKey('');
    } catch (err) {
      setAddPeriodError(
        err instanceof Error ? err.message : 'Gagal membuka bulan baru.'
      );
    } finally {
      setCreatingPeriod(false);
    }
  };

  const handleSync = () => {
    invalidateClientFetchCache();
    if (onRefresh) {
      onRefresh();
    } else {
      void hydrateFromSupabase(true);
    }
    setSyncFlash(true);
    setTimeout(() => setSyncFlash(false), 1800);
  };

  async function runExport(fmt: 'png' | 'pdf' | 'csv' | 'doc') {
    if (!exportConfig || busyFormat) return;
    setActionError(null);
    setBusyFormat(fmt);
    try {
      if (fmt === 'csv') {
        if (exportConfig.onExportCsv) {
          exportConfig.onExportCsv();
        } else {
          exportExecutiveDataToCsv(
            exportConfig.csvRows ?? [],
            exportConfig.fileNamePrefix
          );
        }
        return;
      }

      if (fmt === 'doc') {
        if (exportConfig.onExportDoc) {
          exportConfig.onExportDoc();
        } else {
          exportExecutiveReportToDoc({
            docTitle: exportConfig.docTitle,
            docSubtitle: exportConfig.docSubtitle,
            docSections: exportConfig.docSections ?? [],
            fileNamePrefix: exportConfig.fileNamePrefix,
          });
        }
        return;
      }

      if (fmt === 'png') {
        const customPng =
          exportConfig.onCustomPngExport ?? exportConfig.onExportPng;
        if (customPng) {
          await customPng();
        } else {
          const slides =
            exportConfig.executiveSlides &&
            exportConfig.executiveSlides.length > 0
              ? exportConfig.executiveSlides
              : buildFallbackSlidesFromDocSections({
                  docTitle: exportConfig.docTitle,
                  docSubtitle: exportConfig.docSubtitle,
                  docSections: exportConfig.docSections ?? [],
                });
          await exportExecutiveDeckToPng(slides, exportConfig.fileNamePrefix);
        }
        return;
      }

      if (fmt === 'pdf') {
        const customPdf =
          exportConfig.onCustomPdfExport ?? exportConfig.onExportPdf;
        if (customPdf) {
          await customPdf();
        } else {
          const slides =
            exportConfig.executiveSlides &&
            exportConfig.executiveSlides.length > 0
              ? exportConfig.executiveSlides
              : buildFallbackSlidesFromDocSections({
                  docTitle: exportConfig.docTitle,
                  docSubtitle: exportConfig.docSubtitle,
                  docSections: exportConfig.docSections ?? [],
                });
          await exportExecutiveDeckToPdf(slides, exportConfig.fileNamePrefix);
        }
      }
    } catch (err) {
      console.error(`DynamicIsland export ${fmt.toUpperCase()} error:`, err);
      setActionError(
        err instanceof Error
          ? err.message
          : `Gagal mengekspor laporan (${fmt.toUpperCase()}).`
      );
    } finally {
      setBusyFormat(null);
    }
  }

  async function handleQuickToggleActivePeriodLock() {
    if (!isTier1Super || !activePeriodKey || togglingPeriodLock) return;
    setActionError(null);
    setTogglingPeriodLock(true);
    try {
      const targetStatus = activePeriodStatus === 'LOCKED' ? 'OPEN' : 'LOCKED';
      await lockOrUnlockPeriod(activePeriodKey, targetStatus);
      setSyncFlash(true);
      window.setTimeout(() => setSyncFlash(false), 1800);
    } catch (err) {
      console.error('DynamicIsland period lock toggle error:', err);
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengubah status kunci periode.'
      );
    } finally {
      setTogglingPeriodLock(false);
    }
  }

  async function handleQuickToggleMaintenance() {
    if (!isTier1Super || togglingMaintenance) return;
    const nextEnabled = !maintenanceMode.enabled;
    if (
      nextEnabled &&
      typeof window !== 'undefined' &&
      !window.confirm(
        'Aktifkan Maintenance Mode? Seluruh Koordinator, Admin, dan Finance akan melihat layar pemeliharaan sementara.'
      )
    ) {
      return;
    }
    setActionError(null);
    setTogglingMaintenance(true);
    try {
      await updateMaintenanceMode({ enabled: nextEnabled });
      setSyncFlash(true);
      window.setTimeout(() => setSyncFlash(false), 1800);
    } catch (err) {
      console.error('DynamicIsland maintenance toggle error:', err);
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengubah status Maintenance Mode.'
      );
    } finally {
      setTogglingMaintenance(false);
    }
  }

  const mobilePeriodText = useMemo(
    () =>
      formatCompactMobileIslandPeriod(effectiveMonth, {
        periodLabel,
      }),
    [effectiveMonth, periodLabel]
  );

  const mobileCurrencyBadge = showCurrencyToggle
    ? currency === 'IDR'
      ? 'Rp'
      : '$'
    : '$ / Rp';

  const controlHubContent = (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal={isMobileVariant ? 'true' : undefined}
      aria-label="Santer Control Hub"
      className={
        isMobileVariant
          ? 'sw-popover fixed inset-x-2.5 bottom-[74px] z-[70] max-h-[72vh] overflow-y-auto rounded-2xl border p-3.5 text-zinc-900 dark:text-[#F3EEF2] shadow-2xl space-y-3.5 md:hidden'
          : 'sw-popover hidden md:block absolute left-1/2 -translate-x-1/2 top-full mt-2 z-50 w-[440px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-[22px] border p-3.5 xl:p-4 text-zinc-900 dark:text-[#F3EEF2] shadow-2xl space-y-3.5'
      }
    >
          {/* Header strip */}
          <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] pb-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#7E5A79] dark:bg-[#8E6889]" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">
                Santer Control Hub
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Tutup Control Hub"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 dark:bg-white/[0.06] dark:text-zinc-300 dark:hover:bg-white/15 dark:hover:text-white transition-colors"
            >
              &times;
            </button>
          </div>

          {actionError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-700 dark:text-rose-200"
            >
              <span className="min-w-0 break-words">{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Tutup pesan error"
                className="shrink-0 opacity-75 hover:opacity-100"
              >
                &times;
              </button>
            </div>
          )}

          {/* SECTION 1: Scope & Periode */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                1. Scope &amp; Periode
              </span>
              {isGlobalBadge ? (
                <span className="rounded-full bg-zinc-100 border border-zinc-200/80 px-2 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:bg-white/[0.07] dark:border-white/10 dark:text-[#C99EC2]">
                  {studioScopeLabel}
                </span>
              ) : null}
            </div>

            {allowStudioSwitch && (
              <div className="flex flex-wrap gap-1.5">
                {visibleStudioOptions.map((opt) => {
                  const selected = opt.studioId === effectiveStudio;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={isStudioLocked}
                      onClick={() => handleStudioChange(opt.studioId)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'bg-[#7E5A79] text-white border border-transparent shadow-sm dark:bg-[#8E6889] dark:text-white'
                          : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10 disabled:opacity-75'
                      }`}
                    >
                      <StudioAvatar
                        studioId={opt.studioId}
                        sizeClass="w-6 h-6"
                        roundedClass="rounded-lg"
                        textClass="text-[8px] font-bold"
                        fallbackClass={
                          selected
                            ? 'bg-white/20 text-white'
                            : 'bg-[#845E7D]/15 text-[#6D4764] dark:bg-white/10 dark:text-[#C99EC2]'
                        }
                      />
                      <span>{opt.label}</span>
                      {opt.isUnit && (
                        <span className="text-[9px] opacity-80">Project</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {showMonthSelector && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1 rounded-2xl bg-zinc-50 dark:bg-white/[0.04] p-1 border border-zinc-200/80 dark:border-white/[0.06]">
                  {quickPeriods.map((periodMeta) => {
                    const mKey = periodMeta.label as MonthKey;
                    const active =
                      mKey.toLowerCase() === effectiveMonth.toLowerCase();
                    const isLocked = periodMeta.status === 'LOCKED';
                    const shortName = formatShortPeriodPillLabel(periodMeta.label);
                    const isEarlyRenstraPill = Boolean(
                      isRenstraRoute &&
                        renstraEarlyOpenPeriodKey &&
                        periodMeta.period_key === renstraEarlyOpenPeriodKey &&
                        !monthlyPeriods.some(
                          (p) => p.period_key === periodMeta.period_key
                        )
                    );
                    return (
                      <button
                        key={periodMeta.period_key}
                        type="button"
                        onClick={() => handleMonthChange(mKey)}
                        className={`flex-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#7E5A79] text-white shadow-sm dark:bg-[#8E6889] dark:text-white'
                            : isEarlyRenstraPill
                              ? 'bg-[#845E7D]/12 hover:bg-[#845E7D]/20 text-[#7E5A79] border border-[#845E7D]/35 dark:bg-[#8E6889]/20 dark:text-[#DFC5DA] dark:border-[#8E6889]/40'
                              : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                        }`}
                      >
                        {isEarlyRenstraPill ? `${shortName} · Renstra` : shortName}
                        {isLocked ? ' 🔒' : ''}
                      </button>
                    );
                  })}

                  {archivedPeriods.length > 0 && (
                    <select
                      aria-label="Periode arsip"
                      value={
                        archivedPeriods.some(
                          (p) =>
                            p.label.toLowerCase() ===
                            effectiveMonth.toLowerCase()
                        )
                          ? effectiveMonth
                          : ''
                      }
                      onChange={(e) => {
                        if (e.target.value) {
                          handleMonthChange(e.target.value as MonthKey);
                        }
                      }}
                      className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border border-zinc-200/80 dark:bg-white/[0.06] dark:text-zinc-200 dark:border-white/10 px-2 py-1 text-[10.5px] font-semibold focus:outline-none cursor-pointer"
                    >
                      <option value="" className="bg-white dark:bg-[#161419]">
                        Arsip ({archivedPeriods.length})
                      </option>
                      {archivedPeriods.map((p) => (
                        <option
                          key={p.period_key}
                          value={p.label}
                          className="bg-white dark:bg-[#161419]"
                        >
                          {formatShortPeriodPillLabel(p.label)}{' '}
                          {p.period_key.slice(0, 4)}
                          {p.status === 'LOCKED' ? ' 🔒' : ''}
                        </option>
                      ))}
                    </select>
                  )}

                  {isTier1Super && (
                    <>
                      <button
                        type="button"
                        disabled={togglingPeriodLock || !activePeriodKey}
                        onClick={() => void handleQuickToggleActivePeriodLock()}
                        title={
                          activePeriodStatus === 'LOCKED'
                            ? `Buka kunci periode ${activePeriodKey} ke OPEN`
                            : `Kunci periode ${activePeriodKey} (Tutup Buku)`
                        }
                        className={`rounded-full border px-2.5 py-1 text-[10.5px] font-semibold transition-colors whitespace-nowrap disabled:opacity-45 ${
                          activePeriodStatus === 'LOCKED'
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 hover:bg-amber-500 hover:text-white dark:text-amber-200'
                            : 'border-zinc-200/80 bg-zinc-100 text-zinc-700 hover:bg-[#7E5A79] hover:text-white dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200'
                        }`}
                      >
                        {togglingPeriodLock
                          ? '...'
                          : activePeriodStatus === 'LOCKED'
                            ? '🔓 Buka'
                            : '🔒 Kunci'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddPeriodBar((prev) => !prev);
                          setNewPeriodKey(suggestedNextPeriodKey);
                          setNewPeriodFxRate(fxRate || DEFAULT_FX_RATE);
                          setAddPeriodError(null);
                        }}
                        title="Buka periode bulan baru (Tier 1)"
                        className="rounded-full border border-[#845E7D]/35 bg-[#845E7D]/12 hover:bg-[#845E7D] text-[#7E5A79] hover:text-white dark:text-[#DFC5DA] dark:hover:text-white px-2.5 py-1 text-[10.5px] font-semibold transition-colors whitespace-nowrap"
                      >
                        + Bulan
                      </button>
                    </>
                  )}
                </div>

                {isTier1Super && showAddPeriodBar && (
                  <div className="rounded-2xl border border-[#845E7D]/30 bg-[#845E7D]/[0.06] dark:bg-white/[0.04] p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                      <span>
                        Buka Bulan Baru (
                        {isValidPeriodKey(newPeriodKey || suggestedNextPeriodKey)
                          ? formatPeriodKeyToIndonesianLabel(
                              newPeriodKey || suggestedNextPeriodKey
                            )
                          : 'YYYY-MM'}
                        )
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAddPeriodBar(false)}
                        className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                      >
                        &times;
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="month"
                        value={newPeriodKey || suggestedNextPeriodKey}
                        onChange={(e) => setNewPeriodKey(e.target.value)}
                        className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#141217] px-2.5 py-1 text-xs font-medium text-zinc-900 dark:text-white focus:outline-none"
                      />
                      <input
                        type="number"
                        min={1}
                        step={100}
                        value={newPeriodFxRate}
                        onChange={(e) =>
                          setNewPeriodFxRate(
                            Math.max(1, Math.round(Number(e.target.value) || DEFAULT_FX_RATE))
                          )
                        }
                        aria-label="Kurs FX periode baru"
                        className="w-20 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#141217] px-2 py-1 text-right text-xs font-semibold tabular-nums text-zinc-900 dark:text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={creatingPeriod}
                        onClick={() => void handleQuickCreatePeriod()}
                        className="rounded-xl bg-[#7E5A79] hover:bg-[#6D4C68] text-white px-3 py-1 text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap"
                      >
                        {creatingPeriod ? '...' : 'Buka'}
                      </button>
                    </div>
                    {addPeriodError && (
                      <p className="text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                        {addPeriodError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {visiblePeriodModeOptions.length > 0 && (
              <div className="flex flex-wrap gap-1 rounded-2xl bg-zinc-50 dark:bg-white/[0.04] p-1 border border-zinc-200/80 dark:border-white/[0.06]">
                {visiblePeriodModeOptions.map((opt) => {
                  const active = opt.value === periodMode;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onPeriodModeChange?.(opt.value)}
                      className={`flex-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#7E5A79] text-white shadow-sm dark:bg-[#8E6889] dark:text-white'
                          : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* SECTION 2: Valuta & Kurs */}
          <div className="space-y-2 border-t border-zinc-200/80 dark:border-white/[0.08] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                2. Valuta &amp; Kurs
              </span>
              <span className="text-[11px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#C99EC2]">
                1 USD = Rp {fxRate.toLocaleString('id-ID')}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {showCurrencyToggle && onCurrencyChange && (
                <div className="inline-flex flex-1 items-center gap-1 rounded-full bg-zinc-50 dark:bg-white/[0.05] p-1 border border-zinc-200/80 dark:border-white/[0.06]">
                  {(['USD', 'IDR'] as const).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => onCurrencyChange(cur)}
                      className={`flex-1 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                        currency === cur
                          ? 'bg-[#7E5A79] text-white shadow-sm dark:bg-[#8E6889] dark:text-white'
                          : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                      }`}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
              )}

              {showFxEditor && (
                <div className="flex items-center gap-1.5 rounded-full bg-zinc-100 border border-zinc-200/80 dark:bg-white/[0.05] dark:border-white/10 px-3 py-1">
                  <span className="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
                    FX Rp
                  </span>
                  <input
                    type="number"
                    min={1}
                    step={50}
                    disabled={isPeriodLockedForCurrentUser}
                    value={fxRate}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) {
                        updateStore((prev) => ({ ...prev, fxRate: Math.round(v) }));
                      }
                    }}
                    onBlur={() => void flushPendingSupabaseSync()}
                    className="w-16 bg-transparent text-right text-xs font-semibold tabular-nums text-zinc-900 dark:text-white focus:outline-none disabled:opacity-50"
                  />
                  {fxRate !== DEFAULT_FX_RATE && (
                    <button
                      type="button"
                      disabled={isPeriodLockedForCurrentUser}
                      onClick={() => {
                        updateStore((prev) => ({
                          ...prev,
                          fxRate: DEFAULT_FX_RATE,
                        }));
                        void flushPendingSupabaseSync();
                      }}
                      className="text-[10px] font-semibold text-[#7E5A79] dark:text-[#C99EC2] hover:underline disabled:opacity-50"
                    >
                      17k
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* SECTION 3: Export & Quick Actions */}
          <div className="space-y-2.5 border-t border-zinc-200/80 dark:border-white/[0.08] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                3. Export &amp; Quick Actions
              </span>
              <div className="flex items-center gap-1.5">
                {isTier1Super && (
                  <button
                    type="button"
                    disabled={togglingMaintenance}
                    onClick={() => void handleQuickToggleMaintenance()}
                    title={
                      maintenanceMode.enabled
                        ? 'Matikan Maintenance Mode & buka kembali akses Tier 2–4'
                        : 'Aktifkan Maintenance Mode (bekukan akses Tier 2–4 sementara)'
                    }
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 whitespace-nowrap ${
                      maintenanceMode.enabled
                        ? 'border-amber-500/50 bg-amber-500 text-white hover:bg-amber-600'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-300'
                    }`}
                  >
                    {togglingMaintenance
                      ? '...'
                      : maintenanceMode.enabled
                        ? '▶ Matikan Pause'
                        : '⏸ Pause Web'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSync}
                  className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10 px-2.5 py-0.5 text-[10.5px] font-medium transition-colors"
                >
                  {syncFlash ? 'Synced ✓' : '↻ Sync'}
                </button>
                {onReset && (
                  <button
                    type="button"
                    onClick={onReset}
                    className="rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/20 px-2.5 py-0.5 text-[10.5px] font-medium transition-colors"
                  >
                    {resetLabel}
                  </button>
                )}
              </div>
            </div>

            {exportConfig && (
              <div className="grid grid-cols-4 gap-1.5">
                {(['png', 'pdf', 'csv', 'doc'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    disabled={busyFormat !== null}
                    onClick={() => runExport(fmt)}
                    className={`rounded-xl border px-2 py-2 text-[11px] font-semibold uppercase transition-colors disabled:opacity-45 ${
                      fmt === 'pdf'
                        ? 'border-transparent bg-[#7E5A79] text-white hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:text-white dark:hover:bg-[#9D7698]'
                        : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                    }`}
                  >
                    {busyFormat === fmt ? '...' : fmt}
                  </button>
                ))}
              </div>
            )}

            {customActions && (
              <div className="flex flex-wrap items-center gap-1.5">
                {customActions}
              </div>
            )}

            {visibleQuickLinks.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {visibleQuickLinks.map((ql) => (
                  <Link
                    key={ql.href}
                    href={ql.href}
                    onClick={() => setIsOpen(false)}
                    className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10 px-2.5 py-1 text-[10.5px] font-medium transition-colors"
                  >
                    {ql.label} &rarr;
                  </Link>
                ))}
              </div>
            )}
          </div>
    </div>
  );

  const mobileSheetOverlay =
    isMobileVariant && isOpen ? (
      <div className="sw-portal">
        <div
          aria-hidden="true"
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-[65] bg-slate-950/45 dark:bg-black/65 backdrop-blur-md md:hidden"
        />
        {controlHubContent}
      </div>
    ) : null;

  return (
    <div
      ref={containerRef}
      className="relative z-40 inline-flex max-w-full justify-center"
    >
      <div className={isMobileVariant ? 'md:hidden' : 'hidden md:block'}>
        <DynamicIslandSyncErrorBanner />
      </div>

      {isMobileVariant ? (
        /* Tactile Sleek Mobile Dynamic Island Capsule (< md) */
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-label="Buka Control Hub Dynamic Island Mobile"
          className={`inline-flex max-w-full flex-nowrap items-center gap-1.5 rounded-full bg-[#141217] text-white border px-3 py-1.5 text-[11px] shadow-md whitespace-nowrap transition-all active:scale-[0.98] ${
            isOpen
              ? 'border-[#C99EC2]/65 ring-2 ring-[#845E7D]/35'
              : 'border-white/10'
          }`}
        >
          <span className="inline-flex min-w-0 shrink items-center gap-1 font-semibold text-white">
            {!isGlobalBadge ? (
              <StudioAvatar
                studioId={effectiveStudio}
                sizeClass="w-4 h-4"
                roundedClass="rounded-md"
                textClass="text-[8px] font-bold"
                fallbackClass="bg-[#C99EC2]/30 text-white"
              />
            ) : (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C99EC2]" />
            )}
            <span className="max-w-[88px] truncate">{compactStudioText}</span>
            {!isGlobalBadge && isStudioLocked && (
              <span className="text-[9px] text-zinc-400">🔒</span>
            )}
          </span>

          <span className="text-white/35">·</span>

          <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-zinc-200 tabular-nums">
            <span className="max-w-[78px] truncate">{mobilePeriodText}</span>
            {activePeriodStatus === 'LOCKED' && (
              <span className="text-[9px] text-amber-300">🔒</span>
            )}
          </span>

          <span className="text-white/35">·</span>

          <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.2 text-[10px] font-bold text-[#E7D4E3] tabular-nums">
            {mobileCurrencyBadge}
          </span>

          {isTier1Super && maintenanceMode.enabled && (
            <span className="shrink-0 rounded-full bg-amber-500/30 px-1.5 py-0.2 text-[9px] font-bold text-amber-200 animate-pulse">
              ⚠
            </span>
          )}

          <span className="text-white/35">·</span>

          <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[#E7D4E3]">
            <DynamicIslandSyncLabel
              busyFormat={busyFormat}
              syncFlash={syncFlash}
              compact
            />
            <span
              className={`inline-block text-[10px] transition-transform duration-200 ${
                isOpen ? 'rotate-180' : ''
              }`}
            >
              ▾
            </span>
          </span>
        </button>
      ) : (
        /* Desktop Top-Center Dynamic Island Pill (md:+) — Compact on md–xl, Full on xl:+ */
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-label="Buka Control Hub Dynamic Island"
          className={`inline-flex max-w-full flex-nowrap items-center gap-1.5 xl:gap-2.5 rounded-full bg-[#141217] text-[#F3EEF2] border px-2.5 py-1 xl:px-3.5 xl:py-1.5 text-[11px] xl:text-xs shadow-[0_10px_28px_rgba(20,18,23,0.24)] whitespace-nowrap transition-all duration-200 hover:border-[#C99EC2]/45 ${
            isOpen
              ? 'border-[#C99EC2]/60 ring-2 ring-[#845E7D]/30'
              : 'border-white/10'
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5 xl:gap-2">
            {/* Active Studio Pill */}
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.08] pl-1 pr-2 xl:pr-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white">
              {!isGlobalBadge ? (
                <StudioAvatar
                  studioId={effectiveStudio}
                  sizeClass="w-5 h-5 xl:w-6 xl:h-6"
                  roundedClass="rounded-lg"
                  textClass="text-[9px] font-bold"
                  fallbackClass="bg-[#C99EC2]/30 text-white"
                />
              ) : (
                <span className="ml-1 h-2 w-2 rounded-full bg-[#C99EC2]" />
              )}
              <span className="truncate max-w-[84px] lg:max-w-[104px] xl:max-w-[130px]">
                {compactStudioText}
              </span>
              {!isGlobalBadge && isStudioLocked && (
                <span className="text-[9px] text-zinc-400">🔒</span>
              )}
            </span>

            {/* Active Period Pill */}
            <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium whitespace-nowrap text-zinc-300 tabular-nums truncate">
              <span className="truncate max-w-[96px] lg:max-w-[120px] xl:max-w-none">
                {compactPeriodText}
              </span>
              {activePeriodStatus === 'LOCKED' && (
                <span
                  title="Periode terkunci (Tutup Buku)"
                  className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200"
                >
                  🔒
                </span>
              )}
            </span>
          </span>

          {/* Currency / FX Badge — Shown on xl:+ so 1024px–1279px topbar stays clutter-free */}
          <span className="hidden xl:inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#845E7D]/25 border border-[#C99EC2]/25 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#E7D4E3]">
            {showCurrencyToggle ? currency : `Rp ${(fxRate / 1000).toFixed(0)}k`}
          </span>

          {isTier1Super && maintenanceMode.enabled && (
            <span
              title="Maintenance Mode Aktif — Akses Tier 2–4 dibekukan"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/25 border border-amber-400/45 px-2 py-0.5 text-[9.5px] font-bold tracking-wide text-amber-200 animate-pulse"
            >
              ⚠ PAUSED
            </span>
          )}

          <span className="h-3.5 w-px bg-white/15 hidden xl:inline-block" />

          {/* Control Hub Trigger + Isolated Live Sync Status */}
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-[#E7D4E3]">
            <DynamicIslandSyncLabel
              busyFormat={busyFormat}
              syncFlash={syncFlash}
            />
            <span
              className={`inline-block text-[10px] transition-transform duration-200 ${
                isOpen ? 'rotate-180' : ''
              }`}
            >
              ▾
            </span>
          </span>
        </button>
      )}

      {/* Mobile Bottom Sheet rendered in document.body portal (z-[65]/z-[70] strictly above DashboardMobileNav) */}
      {isMobileVariant &&
        mobileSheetOverlay &&
        (typeof document !== 'undefined'
          ? createPortal(mobileSheetOverlay, document.body)
          : mobileSheetOverlay)}

      {/* Desktop Top-Center Popover (md:+) */}
      {!isMobileVariant && isOpen && controlHubContent}
    </div>
  );
}
