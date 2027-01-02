'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ReportExportBar,
  type DocSectionSpec,
} from '@/components/report-export-bar';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import { buildWeeklyExportSlides } from '@/lib/executive-report-engine';
import { sanitizeExportFileSegment } from '@/lib/visual-export-data';
import {
  WeeklyPersonalNotesDialog,
  type WeeklyCanvaExportRequest,
} from '@/components/reports/weekly-personal-notes-dialog';
import {
  calculateTargetProgressPct,
  normalizePlatformDisplay,
  roundIdr,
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
  matchesSyncAccount,
  type MonthlyAccountActivityResult,
  type WeeklyAccountActivityResult,
  type WeeklySyncWeekScope,
} from '@/lib/weekly-daily-sync';
import type {
  StudioDeckHrMemberInput,
  StudioDeckHrTalentInput,
} from '@/lib/studio-report-deck-data';
import {
  getRollingFiveMonthKeys,
  monthLabelToRollingPeriodKey,
  normalizeMrgStudioSlug,
  periodKeyToFullLabel,
  periodKeyToShortLabel,
  REPORT_DECK_FONT_STORAGE_KEY,
  REPORT_DECK_TEMPLATE_STORAGE_KEY,
  type LiveRevenueByPeriodAndStudio,
} from '@/lib/monthly-deck-templates';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import {
  addWeeklyKpiCard,
  addWeeklyKpiPillar,
  deleteWeeklyKpiCard,
  deleteWeeklyKpiPillar,
  flattenWeeklyKpiPillarsToChecklist,
  moveWeeklyKpiCardAcrossPillars,
  normalizeWeeklyKpiPillars,
  renameWeeklyKpiPillar,
  reorderWeeklyKpiCard,
  reorderWeeklyKpiPillars,
  toggleWeeklyKpiCard,
  updateWeeklyKpiCard,
  type WeeklyKpiPillar,
} from '@/lib/persistence-meta';
import {
  DEFAULT_MARKET_PLATFORMS,
  fetchStudioExtrasFromServer,
  filterAccountsForViewer,
  flushPendingSupabaseSync,
  formatIDR,
  formatUSD,
  getAccountMonthlyUsd,
  getSafeStudioMonthlyRecord,
  getStudioLogoUrl,
  getStudioMonthlyUsd,
  getStudioWeeklyUsd,
  getWeeklyAdminNotesForWeek,
  safeNonNegNum,
  sanitizeCustomPlatformsList,
  saveStudioExtrasToServer,
  setWeeklyAdminNotesForWeek,
  STUDIO_ID_TO_SLUG,
  STUDIO_ROSTERS,
  useWorkspaceStore,
  WEEK_LIST,
  type MarketPlatform,
  type MonthKey,
  type OrderEntryStatus,
  type StudioAccount,
  type StudioId,
  type WeekKey,
} from '@/lib/workspace-store';

const DONUT_COLORS = ['var(--sw-chart-primary)', '#D49A5A', '#94A3B8', '#5E9E7E'];

const GLASS_CARD =
  'sw-card p-5';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/**
 * Strips handler / admin names from account labels:
 * - "Contoh / AdminA" -> "Contoh"
 * - "Akun / Handler (DisplayName)" -> "DisplayName"
 */
function cleanAccountName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Akun';
  const parenAfterSlash = trimmed.match(/\/[^()]*\(([^()]+)\)\s*$/);
  if (parenAfterSlash && parenAfterSlash[1]?.trim()) {
    return parenAfterSlash[1].trim();
  }
  const beforeSlash = trimmed.split('/')[0]?.trim();
  return beforeSlash || trimmed;
}

interface WeeklyAccountRowProps {
  acc: StudioAccount;
  syncedWeeks: { w1: number; w2: number; w3: number; w4: number };
  fxRate: number;
  activeWeek: WeekKey;
  isFocused: boolean;
  canDelete: boolean;
  isAdminLocked?: boolean;
  availableMarkets: string[];
  adminDatalistId: string;
  onSelectAccount: (accountId: string) => void;
  onMetaChange: (
    accountId: string,
    patch: {
      accountName?: string;
      adminName?: string;
      marketPlatform?: MarketPlatform;
    }
  ) => void;
  onCommitAccountMeta: (
    accountId: string,
    patch: {
      name?: string;
      platform?: MarketPlatform;
    }
  ) => void;
  onDeleteAccount: (accountId: string) => void;
}

const WeeklyAccountRow = memo(function WeeklyAccountRow({
  acc,
  syncedWeeks,
  fxRate,
  activeWeek,
  isFocused,
  canDelete,
  availableMarkets,
  onSelectAccount,
  onMetaChange,
  onCommitAccountMeta,
  onDeleteAccount,
}: WeeklyAccountRowProps) {
  const rowMonthlyUsd = roundUsd(
    syncedWeeks.w1 + syncedWeeks.w2 + syncedWeeks.w3 + syncedWeeks.w4
  );
  const rowMonthlyIdr = usdToIdr(rowMonthlyUsd, fxRate);
  const displayAccName = cleanAccountName(acc.name);
  const [editingCustomMarket, setEditingCustomMarket] = useState(false);

  return (
    <tr
      onClick={() => onSelectAccount(acc.id)}
      className={`group cursor-pointer transition-colors ${
        isFocused
          ? 'bg-zinc-900/[0.04] dark:bg-white/[0.06]'
          : 'hover:bg-white/70 dark:hover:bg-[#1C1920]'
      }`}
    >
      <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="text"
          value={displayAccName}
          onChange={(e) =>
            onMetaChange(acc.id, { accountName: e.target.value })
          }
          onBlur={(e) => {
            onCommitAccountMeta(acc.id, {
              name: e.target.value.trim() || acc.name,
            });
            void flushPendingSupabaseSync();
          }}
          aria-label="Nama Akun Toko"
          className="w-full rounded-lg bg-transparent text-[13px] font-semibold text-zinc-900 dark:text-white focus:bg-white/80 dark:focus:bg-[#1C1920] focus:outline-none px-1.5 py-0.5"
        />
      </td>

      <td
        className="px-3 py-2.5 font-sans tracking-tight text-[11px]"
        onClick={(e) => e.stopPropagation()}
      >
        {editingCustomMarket ? (
          <input
            type="text"
            value={acc.platform}
            onChange={(e) =>
              onMetaChange(acc.id, { marketPlatform: e.target.value })
            }
            onBlur={(e) => {
              setEditingCustomMarket(false);
              onCommitAccountMeta(acc.id, {
                platform: e.target.value.trim() || acc.platform,
              });
              void flushPendingSupabaseSync();
            }}
            placeholder="Custom Market"
            autoFocus
            className="w-24 rounded-lg border border-[#845E7D]/60 bg-white/80 dark:bg-zinc-900 px-2 py-1 font-sans tracking-tight text-[11px] focus:outline-none"
          />
        ) : (
          <select
            value={
              availableMarkets.includes(normalizePlatformDisplay(acc.platform))
                ? normalizePlatformDisplay(acc.platform)
                : '__CUSTOM__'
            }
            onChange={(e) => {
              if (e.target.value === '__CUSTOM__') {
                setEditingCustomMarket(true);
              } else {
                const nextPlat = e.target.value;
                onMetaChange(acc.id, { marketPlatform: nextPlat });
                onCommitAccountMeta(acc.id, { platform: nextPlat });
                void flushPendingSupabaseSync();
              }
            }}
            aria-label="Platform Market"
            className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white/60 dark:bg-white/5 px-2 py-1 font-sans tracking-tight text-[11px] font-medium text-zinc-700 dark:text-zinc-200 focus:outline-none"
          >
            {availableMarkets.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            <option value="__CUSTOM__">+ Custom...</option>
          </select>
        )}
      </td>

      {WEEK_LIST.map((w) => {
        const cellVal = syncedWeeks[w.key];
        const isActiveCol = activeWeek === w.key;
        return (
          <td
            key={w.key}
            className={`px-3 py-2.5 text-right font-sans tracking-tight text-[13px] tabular-nums transition-colors ${
              isActiveCol
                ? 'bg-[#845E7D]/12 dark:bg-[#845E7D]/20 font-bold text-[#6B4666] dark:text-[#E7D4E3]'
                : 'font-medium text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <span>{cellVal > 0 ? formatUSD(cellVal) : '—'}</span>
          </td>
        );
      })}

      <td className="px-4 py-2.5 text-right font-sans tracking-tight text-[13px] font-bold tabular-nums text-zinc-900 dark:text-white">
        {formatUSD(rowMonthlyUsd)}
      </td>

      <td className="px-4 py-2.5 text-right font-sans tracking-tight text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
        {formatIDR(rowMonthlyIdr)}
      </td>

      <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
        {canDelete && (
          <button
            type="button"
            onClick={() => onDeleteAccount(acc.id)}
            title={`Hapus akun ${acc.name}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full font-sans tracking-tight text-xs text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600"
          >
            &times;
          </button>
        )}
      </td>
    </tr>
  );
});

export default function WeeklyReportPage() {
  const router = useRouter();
  const {
    store,
    isAuthHydrated,
    liveHydrated,
    activePeriodKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    viewerTier,
    ensureModuleLoaded,
    isTier4Admin,
    setActiveStudio,
    setActiveWeek,
    updateStore,
    updateStudioRecord,
    updateStudioAccountMeta,
    syncStudioAccountsFromApi,
    addCustomMarketPlatform,
    createStudioAccountLive,
    updateStudioAccountLive,
    deleteStudioAccountLive,
    applyStudioExtrasToStore,
  } = useWorkspaceStore();
  const reportContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void ensureModuleLoaded('daily');
    void ensureModuleLoaded('renstra');
  }, [activePeriodKey, isAuthHydrated, liveHydrated, ensureModuleLoaded]);

  const studioId = store.activeStudio;
  const activeMonth = store.activeMonth;
  // Graviora (>= 2026-12): LTK reported as Earning (all LTK orders).
  const ltkAsEarning = isGravioraLtkEarningScope(studioId, activeMonth);
  const activeWeek = store.activeWeek;
  const fxRate = store.fxRate;
  const record = getSafeStudioMonthlyRecord(store, activeMonth, studioId);

  const [liveStudioUsers, setLiveStudioUsers] = useState<
    Array<{
      id: string;
      full_name: string;
      email?: string;
      role_label?: string;
      assigned_account_ids?: string[] | null;
      is_active?: boolean;
    }>
  >([]);
  const [accountActionBusy, setAccountActionBusy] = useState(false);
  const [weeklyCanvaRequest, setWeeklyCanvaRequest] =
    useState<WeeklyCanvaExportRequest | null>(null);
  const [accountActionError, setAccountActionError] = useState<string | null>(
    null
  );
  const [adminActionBusy, setAdminActionBusy] = useState(false);
  const [adminActionError, setAdminActionError] = useState<string | null>(null);
  const [adminActionSuccess, setAdminActionSuccess] = useState<string | null>(
    null
  );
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
    type WeeklyAccResponse = {
      ok?: boolean;
      accounts?: Array<{ id: string; name: string; platform: string }>;
      studioUsers?: Array<{
        id: string;
        full_name: string;
        email?: string;
        role_label?: string;
        assigned_account_ids?: string[] | null;
        is_active?: boolean;
      }>;
    };

    const applyJson = (json: WeeklyAccResponse | null) => {
      if (cancelled || !json?.ok) return;
      if (Array.isArray(json.studioUsers)) setLiveStudioUsers(json.studioUsers);
      if (Array.isArray(json.accounts)) {
        setLiveStudioAccountsMeta(json.accounts);
        if (json.accounts.length > 0) {
          syncStudioAccountsFromApi(studioId, json.accounts, json.studioUsers);
        }
      }
    };

    const cached = getCachedJson<WeeklyAccResponse>(url);
    if (cached) {
      applyJson(cached);
    } else {
      void fetchJsonCached<WeeklyAccResponse>(url).then(applyJson);
    }

    // Non-blocking live HR members & studio talents fetch for Weekly Vector PDF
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
  }, [studioId, syncStudioAccountsFromApi]);

  useEffect(() => {
    setAccountActionError(null);
    setAdminActionError(null);
    setAdminActionSuccess(null);
    let cancelled = false;
    void fetchStudioExtrasFromServer(activePeriodKey, studioId).then((res) => {
      if (cancelled || res.stale || !res.ok) return;
      if (res.persisted) {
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

  const refreshWeeklyAccountsAndUsers = useCallback(async () => {
    const slug = STUDIO_ID_TO_SLUG[studioId];
    if (!slug) return;
    invalidateClientFetchCache('/api/accounts');
    invalidateClientFetchCache('/api/hr/members');
    invalidateClientFetchCache('/api/auth/me');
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
          email?: string;
          role_label?: string;
          assigned_account_ids?: string[] | null;
          is_active?: boolean;
        }>;
      } | null;
      if (json?.ok) {
        if (Array.isArray(json.studioUsers)) setLiveStudioUsers(json.studioUsers);
        if (Array.isArray(json.accounts)) {
          setLiveStudioAccountsMeta(json.accounts);
          if (json.accounts.length > 0) {
            syncStudioAccountsFromApi(studioId, json.accounts, json.studioUsers);
          }
        }
      }
    } catch {
      // Non-fatal refresh error
    }
  }, [studioId, syncStudioAccountsFromApi]);

  const livePicLookup = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const u of liveStudioUsers) {
      if (u.is_active === false || !u.full_name?.trim()) continue;
      for (const accRef of u.assigned_account_ids ?? []) {
        const clean = accRef.trim().toLowerCase();
        if (clean && !byKey.has(clean)) byKey.set(clean, u.full_name.trim());
      }
    }
    return byKey;
  }, [liveStudioUsers]);

  const liveAccountMetaById = useMemo(() => {
    const map = new Map<string, { id: string; name: string; platform: string }>();
    for (const a of liveStudioAccountsMeta) {
      if (a.id) {
        map.set(a.id.trim().toLowerCase(), {
          id: a.id,
          name: a.name,
          platform: a.platform,
        });
      }
    }
    return map;
  }, [liveStudioAccountsMeta]);

  const liveAccountMetaByCleanName = useMemo(() => {
    const grouped = new Map<
      string,
      Array<{ id: string; name: string; platform: string }>
    >();
    for (const a of liveStudioAccountsMeta) {
      const clean = cleanAccountName(a.name).trim().toLowerCase();
      if (!clean) continue;
      const list = grouped.get(clean) ?? [];
      list.push({ id: a.id, name: a.name, platform: a.platform });
      grouped.set(clean, list);
    }
    const unambiguous = new Map<
      string,
      { id: string; name: string; platform: string }
    >();
    for (const [clean, list] of Array.from(grouped.entries())) {
      if (list.length === 1) {
        unambiguous.set(clean, list[0]!);
      }
    }
    return unambiguous;
  }, [liveStudioAccountsMeta]);

  const resolvedRecordAccounts = useMemo(() => {
    return record.accounts.map((acc) => {
      const accIdLow = acc.id.trim().toLowerCase();
      const accCleanLow = cleanAccountName(acc.name).trim().toLowerCase();
      const dbMeta =
        liveAccountMetaById.get(accIdLow) ??
        liveAccountMetaByCleanName.get(accCleanLow);
      const liveName = dbMeta?.name || acc.name;
      const livePlat = normalizePlatformDisplay(dbMeta?.platform || acc.platform);
      const resolvedPic =
        livePicLookup.get(accIdLow) ??
        livePicLookup.get(liveName.trim().toLowerCase()) ??
        livePicLookup.get(acc.name.trim().toLowerCase()) ??
        (acc.adminName?.trim() || 'Belum di-assign');
      return {
        ...acc,
        name: liveName,
        platform: livePlat,
        adminName: resolvedPic,
      };
    });
  }, [
    record.accounts,
    liveAccountMetaById,
    liveAccountMetaByCleanName,
    livePicLookup,
  ]);

  // Strict Tier 4 Admin account & market isolation
  const visibleAccounts = useMemo(
    () =>
      filterAccountsForViewer(
        store.currentViewer,
        studioId,
        resolvedRecordAccounts,
        store.studioAdmins
      ),
    [store.currentViewer, studioId, resolvedRecordAccounts, store.studioAdmins]
  );

  const scopedRecord = useMemo(
    () =>
      isTier4Admin
        ? { ...record, accounts: visibleAccounts }
        : { ...record, accounts: resolvedRecordAccounts },
    [isTier4Admin, record, visibleAccounts, resolvedRecordAccounts]
  );

  const [selectedTab, setSelectedTab] = useState<string>('ALL');
  const [growthChartMode, setGrowthChartMode] = useState<'weekly' | 'monthly'>(
    'weekly'
  );
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    'ALL' | OrderEntryStatus
  >('ALL');
  const [showRawOrdersList, setShowRawOrdersList] = useState<boolean>(false);
  const [showAllMatrixEditor, setShowAllMatrixEditor] =
    useState<boolean>(false);
  const [showAddAccountBar, setShowAddAccountBar] = useState<boolean>(false);
  const [showAdminDrawer, setShowAdminDrawer] = useState<boolean>(false);
  const [regAdminName, setRegAdminName] = useState<string>('');
  const [regAdminEmail, setRegAdminEmail] = useState<string>('');
  const [regAdminAccounts, setRegAdminAccounts] = useState<string>('');
  const [newAccName, setNewAccName] = useState<string>('');
  const [newAdminName, setNewAdminName] = useState<string>('');
  const [newMarketPlatform, setNewMarketPlatform] =
    useState<MarketPlatform>('VGen');
  const [customMarketInput, setCustomMarketInput] = useState<string>('');
  const [isCustomMarketMode, setIsCustomMarketMode] = useState<boolean>(false);
  const [newAdminNote, setNewAdminNote] = useState<string>('');
  const [newKpiInputs, setNewKpiInputs] = useState<
    Record<string, { title: string; metric: string }>
  >({});
  const [showAddPillarForm, setShowAddPillarForm] = useState<boolean>(false);
  const [newPillarTitle, setNewPillarTitle] = useState<string>('');
  const [editingPillarId, setEditingPillarId] = useState<string | null>(null);
  const [editingPillarTitle, setEditingPillarTitle] = useState<string>('');
  const [pendingDeletePillarId, setPendingDeletePillarId] = useState<
    string | null
  >(null);
  const [deletePillarMoveTargetId, setDeletePillarMoveTargetId] =
    useState<string>('');
  const [editingCardKey, setEditingCardKey] = useState<{
    pillarId: string;
    cardId: string;
  } | null>(null);
  const [editingCardTitle, setEditingCardTitle] = useState<string>('');
  const [editingCardMetric, setEditingCardMetric] = useState<string>('');
  const [draggingPillarId, setDraggingPillarId] = useState<string | null>(null);
  const [dragOverPillarId, setDragOverPillarId] = useState<string | null>(null);
  const [draggingCard, setDraggingCard] = useState<{
    pillarId: string;
    cardId: string;
  } | null>(null);
  const [dragOverCardTargetPillarId, setDragOverCardTargetPillarId] = useState<
    string | null
  >(null);

  // Strict RBAC: Tier 4 Admin NEVER sees "ALL" — locked to their assigned account(s).
  // Tier 1–3 default to "ALL" (Technical Studio Summary) unless a specific account is selected.
  const effectiveSelectedTab = useMemo(() => {
    if (isTier4Admin) {
      const exists = visibleAccounts.some((acc) => acc.id === selectedTab);
      return exists ? selectedTab : (visibleAccounts[0]?.id ?? '__empty__');
    }
    if (selectedTab === 'ALL') return 'ALL';
    const exists = visibleAccounts.some((acc) => acc.id === selectedTab);
    return exists ? selectedTab : 'ALL';
  }, [isTier4Admin, visibleAccounts, selectedTab]);

  const isAllView = !isTier4Admin && effectiveSelectedTab === 'ALL';

  useEffect(() => {
    if (effectiveSelectedTab !== selectedTab) {
      setSelectedTab(effectiveSelectedTab);
    }
  }, [effectiveSelectedTab, selectedTab]);

  const emptyFallbackAccount: StudioAccount = useMemo(
    () => ({
      id: '__empty__',
      name: store.currentViewer.name || 'Akun Admin',
      adminName: store.currentViewer.name || 'Admin',
      platform: 'VGen',
      handle: '-',
      w1: 0,
      w2: 0,
      w3: 0,
      w4: 0,
      ordersDetail: {
        inProgress: 0,
        inRevision: 0,
        delivered: 0,
        activeOrderItems: [],
        realEarnUsdOverride: null,
        queueCount: 0,
        potentialEarnUsd: 0,
      },
      last7Days: {
        newChatCount: 0,
        newChatNotes: '',
        newOrderCount: 0,
        newOrderItems: [],
        newPaymentCount: 0,
        newPaymentItems: [],
        completedCount: 0,
        completedEarnUsd: 0,
        completedTipUsd: 0,
        adminNotes: [],
      },
      kpiChecklist: [],
    }),
    [store.currentViewer.name]
  );

  const focalAccount: StudioAccount = useMemo(() => {
    if (effectiveSelectedTab !== 'ALL') {
      const found = visibleAccounts.find((a) => a.id === effectiveSelectedTab);
      if (found) return found;
    }
    return visibleAccounts[0] ?? emptyFallbackAccount;
  }, [visibleAccounts, effectiveSelectedTab, emptyFallbackAccount]);

  const cleanFocalName = cleanAccountName(focalAccount.name);

  const kpiPillars: WeeklyKpiPillar[] = useMemo(
    () =>
      normalizeWeeklyKpiPillars(
        focalAccount.kpiPillars,
        focalAccount.kpiChecklist
      ),
    [focalAccount.kpiPillars, focalAccount.kpiChecklist]
  );

  const canEditKpiBoard =
    !isPeriodLockedForCurrentUser &&
    focalAccount.id !== '__empty__' &&
    (!isTier4Admin || visibleAccounts.some((a) => a.id === focalAccount.id));

  useEffect(() => {
    setEditingPillarId(null);
    setPendingDeletePillarId(null);
    setDeletePillarMoveTargetId('');
    setEditingCardKey(null);
    setShowAddPillarForm(false);
    setNewPillarTitle('');
    setDraggingPillarId(null);
    setDragOverPillarId(null);
    setDraggingCard(null);
    setDragOverCardTargetPillarId(null);
  }, [focalAccount.id, activeMonth]);

  const activeWeekScope = (
    activeWeek?.toUpperCase() || 'W4'
  ) as WeeklySyncWeekScope;

  const knownAccountIdsLower = useMemo(
    () =>
      new Set(
        resolvedRecordAccounts
          .map((acc) => acc.id.trim().toLowerCase())
          .filter(Boolean)
      ),
    [resolvedRecordAccounts]
  );

  const studioOrderEntries = useMemo(() => {
    const raw = store.orderEntries[studioId] ?? [];
    if (!isTier4Admin) return raw;
    return raw.filter((entry) =>
      visibleAccounts.some((acc) =>
        matchesSyncAccount(entry, acc, knownAccountIdsLower)
      )
    );
  }, [store.orderEntries, studioId, isTier4Admin, visibleAccounts, knownAccountIdsLower]);

  const studioInboxEntries = useMemo(() => {
    const raw = store.inboxEntries?.[studioId] ?? [];
    if (!isTier4Admin) return raw;
    return raw.filter((entry) =>
      visibleAccounts.some((acc) =>
        matchesSyncAccount(entry, acc, knownAccountIdsLower)
      )
    );
  }, [store.inboxEntries, studioId, isTier4Admin, visibleAccounts, knownAccountIdsLower]);

  const syncedActivityByAccountId = useMemo(() => {
    const map = new Map<string, MonthlyAccountActivityResult>();
    for (const acc of visibleAccounts) {
      map.set(
        acc.id,
        computeMonthlyAccountActivityFromDaily(
          { id: acc.id, name: acc.name, platform: acc.platform },
          studioInboxEntries,
          studioOrderEntries,
          fxRate,
          { knownAccountIdsLower, ltkAsEarning }
        )
      );
    }
    return map;
  }, [
    visibleAccounts,
    studioInboxEntries,
    studioOrderEntries,
    fxRate,
    knownAccountIdsLower,
    ltkAsEarning,
  ]);

  const hasAnyDailyRowsInStudio =
    studioInboxEntries.length > 0 || studioOrderEntries.length > 0;
  const useLiveSyncedRevenue =
    activePeriodStatus !== 'LOCKED' || hasAnyDailyRowsInStudio;

  const displayWeekRevenueByAccountId = useMemo(() => {
    const map = new Map<
      string,
      { w1: number; w2: number; w3: number; w4: number; monthlyUsd: number }
    >();
    for (const acc of visibleAccounts) {
      const synced = syncedActivityByAccountId.get(acc.id);
      if (useLiveSyncedRevenue && synced) {
        const w1 = synced.byWeek.W1.realEarnUsd;
        const w2 = synced.byWeek.W2.realEarnUsd;
        const w3 = synced.byWeek.W3.realEarnUsd;
        const w4 = synced.byWeek.W4.realEarnUsd;
        map.set(acc.id, {
          w1,
          w2,
          w3,
          w4,
          monthlyUsd: roundUsd(w1 + w2 + w3 + w4),
        });
      } else {
        const w1 = roundUsd(safeNonNegNum(acc.w1));
        const w2 = roundUsd(safeNonNegNum(acc.w2));
        const w3 = roundUsd(safeNonNegNum(acc.w3));
        const w4 = roundUsd(safeNonNegNum(acc.w4));
        map.set(acc.id, {
          w1,
          w2,
          w3,
          w4,
          monthlyUsd: getAccountMonthlyUsd(acc),
        });
      }
    }
    return map;
  }, [visibleAccounts, syncedActivityByAccountId, useLiveSyncedRevenue]);

  const syncedScopedRecord = useMemo(
    () => ({
      ...scopedRecord,
      accounts: scopedRecord.accounts.map((acc) => {
        const rev = displayWeekRevenueByAccountId.get(acc.id);
        return rev
          ? { ...acc, w1: rev.w1, w2: rev.w2, w3: rev.w3, w4: rev.w4 }
          : acc;
      }),
    }),
    [scopedRecord, displayWeekRevenueByAccountId]
  );

  const studioW1 = getStudioWeeklyUsd(syncedScopedRecord, 'w1');
  const studioW2 = getStudioWeeklyUsd(syncedScopedRecord, 'w2');
  const studioW3 = getStudioWeeklyUsd(syncedScopedRecord, 'w3');
  const studioW4 = getStudioWeeklyUsd(syncedScopedRecord, 'w4');
  const studioActiveWeekUsd = getStudioWeeklyUsd(syncedScopedRecord, activeWeek);
  const studioMonthlyUsd = getStudioMonthlyUsd(syncedScopedRecord);
  const studioMonthlyIdr = roundIdr(
    syncedScopedRecord.accounts.reduce(
      (sum, acc) => sum + usdToIdr(getAccountMonthlyUsd(acc), fxRate),
      0
    )
  );

  const focalWeekActivity: WeeklyAccountActivityResult = useMemo(() => {
    const found = syncedActivityByAccountId.get(focalAccount.id)?.byWeek[
      activeWeekScope
    ];
    if (found) return found;
    return computeMonthlyAccountActivityFromDaily(
      {
        id: focalAccount.id,
        name: focalAccount.name,
        platform: focalAccount.platform,
      },
      [],
      [],
      fxRate
    ).byWeek[activeWeekScope];
  }, [syncedActivityByAccountId, focalAccount, activeWeekScope, fxRate]);

  const focalWeeks = displayWeekRevenueByAccountId.get(focalAccount.id) ?? {
    w1: 0,
    w2: 0,
    w3: 0,
    w4: 0,
    monthlyUsd: 0,
  };
  const focalMonthlyUsd = focalWeeks.monthlyUsd;
  const focalActiveWeekUsd = focalWeeks[activeWeek];
  const focalRealEarnUsd = useLiveSyncedRevenue
    ? focalWeekActivity.realEarnUsd
    : focalActiveWeekUsd;
  const focalRealEarnIdr = usdToIdr(focalRealEarnUsd, fxRate);
  const focalPotentialUsd = focalWeekActivity.potentialQueueUsd;
  const focalPotentialIdr = focalWeekActivity.potentialQueueIdr;
  const focalProjectedTotalUsd = roundUsd(focalRealEarnUsd + focalPotentialUsd);
  const focalProjectedTotalIdr = focalRealEarnIdr + focalPotentialIdr;

  const groupedAdminTargets = useMemo(
    () =>
      groupAdminTargetsByPerson({
        studioId,
        studioSlug: STUDIO_ID_TO_SLUG[studioId],
        accounts: resolvedRecordAccounts,
        studioUsers: liveStudioUsers,
        savedTargets: store.adminPerformance?.[studioId] ?? [],
      }),
    [studioId, resolvedRecordAccounts, liveStudioUsers, store.adminPerformance]
  );

  const resolvedWeeklyTarget = useMemo(
    () =>
      resolveTargetForAccountView({
        accountId: isAllView ? 'ALL' : focalAccount.id,
        accounts: resolvedRecordAccounts,
        groupedTargets: groupedAdminTargets,
        studioTargetUsd: store.studioTargetUSDByStudio?.[studioId],
        fallbackStudioTargetUsd: store.monthlyTargetUSDByStudio?.[studioId],
      }),
    [
      isAllView,
      focalAccount.id,
      resolvedRecordAccounts,
      groupedAdminTargets,
      store.studioTargetUSDByStudio,
      store.monthlyTargetUSDByStudio,
      studioId,
    ]
  );

  const weeklyTargetProgressPct = calculateTargetProgressPct(
    isAllView ? studioMonthlyUsd : focalMonthlyUsd,
    resolvedWeeklyTarget.targetUsd
  );

  const weekTotalsForSwitcher = useMemo<Record<WeekKey, number>>(
    () =>
      isAllView
        ? { w1: studioW1, w2: studioW2, w3: studioW3, w4: studioW4 }
        : {
            w1: focalWeeks.w1,
            w2: focalWeeks.w2,
            w3: focalWeeks.w3,
            w4: focalWeeks.w4,
          },
    [isAllView, studioW1, studioW2, studioW3, studioW4, focalWeeks]
  );

  const currentWeekAdminNotes = useMemo(
    () => getWeeklyAdminNotesForWeek(focalAccount.last7Days, activeWeek),
    [focalAccount.last7Days, activeWeek]
  );

  const inProgressCount = focalWeekActivity.ordersDetail.inProgress;
  const inRevisionCount = focalWeekActivity.ordersDetail.inRevision;
  const waitlistCount = focalWeekActivity.ordersDetail.waitlist;
  const deliveredCount = focalWeekActivity.ordersDetail.delivered;
  const totalOrdersCount =
    inProgressCount + inRevisionCount + waitlistCount + deliveredCount;

  const totalActiveSlots = focalWeekActivity.activeOrderSlots.totalCount;

  const donutData = useMemo(
    () => [
      { name: 'In Progress', value: inProgressCount },
      { name: 'In Revision', value: inRevisionCount },
      { name: 'Waitlist', value: waitlistCount },
      { name: 'Delivered', value: deliveredCount },
    ],
    [inProgressCount, inRevisionCount, waitlistCount, deliveredCount]
  );

  const trendCards = useMemo(() => {
    const resolvedPk = monthLabelToRollingPeriodKey(
      activePeriodKey || activeMonth
    );
    const rollingKeys = getRollingFiveMonthKeys(resolvedPk);
    return rollingKeys.map((pk) => {
      const mKey = periodKeyToFullLabel(pk) as MonthKey;
      const rawRec = getSafeStudioMonthlyRecord(
        { records: store.records, fxRate },
        mKey,
        studioId
      );
      const rec = isTier4Admin
        ? {
            ...rawRec,
            accounts: filterAccountsForViewer(
              store.currentViewer,
              studioId,
              rawRec.accounts,
              store.studioAdmins
            ),
          }
        : rawRec;
      const isCurrMonth = mKey === activeMonth;
      const w1 = isCurrMonth ? studioW1 : getStudioWeeklyUsd(rec, 'w1');
      const w2 = isCurrMonth ? studioW2 : getStudioWeeklyUsd(rec, 'w2');
      const w3 = isCurrMonth ? studioW3 : getStudioWeeklyUsd(rec, 'w3');
      const w4 = isCurrMonth ? studioW4 : getStudioWeeklyUsd(rec, 'w4');
      const totalUsd = isCurrMonth ? studioMonthlyUsd : getStudioMonthlyUsd(rec);
      return {
        key: mKey,
        label: periodKeyToShortLabel(pk),
        totalUsd,
        totalIdr: safeNonNegNum(totalUsd * fxRate),
        weeks: [w1, w2, w3, w4],
      };
    });
  }, [
    activePeriodKey,
    activeMonth,
    store.records,
    studioId,
    fxRate,
    isTier4Admin,
    store.currentViewer,
    store.studioAdmins,
    studioW1,
    studioW2,
    studioW3,
    studioW4,
    studioMonthlyUsd,
  ]);

  const accountByIdMap = useMemo(() => {
    const map = new Map<string, StudioAccount>();
    for (const acc of visibleAccounts) {
      map.set(acc.id, acc);
    }
    return map;
  }, [visibleAccounts]);

  const summaryKpis = useMemo(() => {
    let wip = 0;
    let rev = 0;
    let waitlist = 0;
    let done = 0;
    for (const acc of visibleAccounts) {
      const wkAct = syncedActivityByAccountId.get(acc.id)?.byWeek[
        activeWeekScope
      ];
      if (wkAct) {
        wip += wkAct.ordersDetail.inProgress;
        rev += wkAct.ordersDetail.inRevision;
        waitlist += wkAct.ordersDetail.waitlist;
        done += wkAct.ordersDetail.delivered;
      }
    }
    return {
      totalActiveOrders: wip + rev + waitlist,
      wipCount: wip,
      revCount: rev,
      waitlistCount: waitlist,
      doneCount: done,
      weeklyTotalUsd: studioActiveWeekUsd,
    };
  }, [
    visibleAccounts,
    syncedActivityByAccountId,
    activeWeekScope,
    studioActiveWeekUsd,
  ]);

  const growthChartData = useMemo(() => {
    if (growthChartMode === 'weekly') {
      return [
        { label: 'W1', usd: studioW1, isActive: activeWeek === 'w1' },
        { label: 'W2', usd: studioW2, isActive: activeWeek === 'w2' },
        { label: 'W3', usd: studioW3, isActive: activeWeek === 'w3' },
        { label: 'W4', usd: studioW4, isActive: activeWeek === 'w4' },
      ];
    }
    return trendCards.map((tc) => ({
      label: tc.label,
      usd: tc.totalUsd,
      isActive: tc.key === activeMonth,
    }));
  }, [
    growthChartMode,
    studioW1,
    studioW2,
    studioW3,
    studioW4,
    activeWeek,
    trendCards,
    activeMonth,
  ]);

  const accountLoadRanking = useMemo(() => {
    const rows = visibleAccounts.map((acc) => {
      const rev = displayWeekRevenueByAccountId.get(acc.id);
      const monthlyUsd = rev ? rev.monthlyUsd : getAccountMonthlyUsd(acc);
      const wkAct = syncedActivityByAccountId.get(acc.id)?.byWeek[
        activeWeekScope
      ];
      const activeOrders = wkAct
        ? wkAct.ordersDetail.inProgress +
          wkAct.ordersDetail.inRevision +
          wkAct.ordersDetail.waitlist
        : 0;

      return {
        id: acc.id,
        accountName: cleanAccountName(acc.name),
        platform: acc.platform,
        monthlyUsd,
        activeWeekUsd: rev ? rev[activeWeek] : safeNonNegNum(acc[activeWeek]),
        activeOrders,
        sharePct:
          studioMonthlyUsd > 0 ? (monthlyUsd / studioMonthlyUsd) * 100 : 0,
      };
    });

    rows.sort((a, b) => b.monthlyUsd - a.monthlyUsd);
    const maxUsd = rows.reduce((m, r) => Math.max(m, r.monthlyUsd), 0);
    return rows.map((r, idx) => ({
      ...r,
      rank: idx + 1,
      barPct: maxUsd > 0 ? Math.max((r.monthlyUsd / maxUsd) * 100, 4) : 0,
    }));
  }, [
    visibleAccounts,
    displayWeekRevenueByAccountId,
    syncedActivityByAccountId,
    activeWeekScope,
    activeWeek,
    studioMonthlyUsd,
  ]);

  const compactOrderRows = useMemo(() => {
    const statusPriority: Record<OrderEntryStatus, number> = {
      WIP: 0,
      Revision: 1,
      Waitlist: 2,
      Done: 3,
    };

    if (studioOrderEntries.length > 0) {
      return [...studioOrderEntries]
        .map((entry) => {
          const matchedAcc =
            accountByIdMap.get(entry.accountId) ??
            visibleAccounts.find((acc) =>
              matchesSyncAccount(entry, acc, knownAccountIdsLower)
            );
          const resolvedAccount = matchedAcc
            ? cleanAccountName(matchedAcc.name)
            : cleanAccountName(entry.accountId);
          const resolvedStatus: OrderEntryStatus =
            entry.isDone || entry.status === 'Done' ? 'Done' : entry.status;
          return {
            id: entry.id,
            accountId: matchedAcc?.id ?? null,
            accountName: resolvedAccount,
            platform: matchedAcc?.platform ?? entry.paymentMethod,
            clientName: entry.clientName || 'Client',
            product: entry.product || 'Order',
            status: resolvedStatus,
            deadlineDate: entry.deadlineDate || '-',
            valueUsd: safeNonNegNum(entry.realValueUSD),
          };
        })
        .sort((a, b) => {
          const prioDiff = statusPriority[a.status] - statusPriority[b.status];
          if (prioDiff !== 0) return prioDiff;
          return a.deadlineDate.localeCompare(b.deadlineDate);
        });
    }

    // Fallback: synthesize compact active rows from each account's activeOrderItems
    const fallbackRows: Array<{
      id: string;
      accountId: string | null;
      accountName: string;
      platform: string;
      clientName: string;
      product: string;
      status: OrderEntryStatus;
      deadlineDate: string;
      valueUsd: number;
    }> = [];
    for (const acc of visibleAccounts) {
      const cleanName = cleanAccountName(acc.name);
      for (const slot of acc.ordersDetail.activeOrderItems) {
        if (safeNonNegNum(slot.count) <= 0) continue;
        fallbackRows.push({
          id: `${acc.id}-${slot.id}`,
          accountId: acc.id,
          accountName: cleanName,
          platform: acc.platform,
          clientName: `${slot.count}x Slot`,
          product: slot.label,
          status: 'WIP',
          deadlineDate: '-',
          valueUsd: 0,
        });
      }
    }
    return fallbackRows;
  }, [studioOrderEntries, accountByIdMap, visibleAccounts, knownAccountIdsLower]);

  const filteredCompactOrders = useMemo(() => {
    if (orderStatusFilter === 'ALL') return compactOrderRows;
    return compactOrderRows.filter((row) => row.status === orderStatusFilter);
  }, [compactOrderRows, orderStatusFilter]);

  // Scoped Per-Account Order Status Diagram (Tier 1-3: all studio accounts; Tier 4: assigned accounts only)
  const perAccountOrderStatusRows = useMemo(() => {
    return visibleAccounts.map((acc) => {
      const wkAct = syncedActivityByAccountId.get(acc.id)?.byWeek[
        activeWeekScope
      ];
      const wip = wkAct?.ordersDetail.inProgress ?? 0;
      const revision = wkAct?.ordersDetail.inRevision ?? 0;
      const waitlist = wkAct?.ordersDetail.waitlist ?? 0;
      const done = wkAct?.ordersDetail.delivered ?? 0;
      const active = wip + revision + waitlist;
      const total = active + done;
      const rev = displayWeekRevenueByAccountId.get(acc.id);
      return {
        id: acc.id,
        accountName: cleanAccountName(acc.name),
        platform: acc.platform,
        wip,
        revision,
        waitlist,
        done,
        active,
        total,
        totalUsd: rev ? rev.monthlyUsd : getAccountMonthlyUsd(acc),
      };
    });
  }, [
    visibleAccounts,
    syncedActivityByAccountId,
    activeWeekScope,
    displayWeekRevenueByAccountId,
  ]);

  const perAccountOrderTotals = useMemo(() => {
    return perAccountOrderStatusRows.reduce(
      (sum, row) => ({
        active: sum.active + row.active,
        wip: sum.wip + row.wip,
        revision: sum.revision + row.revision,
        waitlist: sum.waitlist + row.waitlist,
        done: sum.done + row.done,
        total: sum.total + row.total,
        totalUsd: sum.totalUsd + row.totalUsd,
      }),
      {
        active: 0,
        wip: 0,
        revision: 0,
        waitlist: 0,
        done: 0,
        total: 0,
        totalUsd: 0,
      }
    );
  }, [perAccountOrderStatusRows]);

  const exportCsvRows = useMemo(() => {
    const rows: Array<Record<string, string | number>> = visibleAccounts.map(
      (acc) => {
        const rev = displayWeekRevenueByAccountId.get(acc.id);
        const wkAct = syncedActivityByAccountId.get(acc.id)?.byWeek[
          activeWeekScope
        ];
        const w1 = rev?.w1 ?? acc.w1;
        const w2 = rev?.w2 ?? acc.w2;
        const w3 = rev?.w3 ?? acc.w3;
        const w4 = rev?.w4 ?? acc.w4;
        const mUsd = rev?.monthlyUsd ?? getAccountMonthlyUsd(acc);
        return {
          Studio: studioId,
          Month: activeMonth,
          Active_Week: activeWeek.toUpperCase(),
          Account: cleanAccountName(acc.name),
          Platform: acc.platform,
          Week_1_USD: w1,
          Week_2_USD: w2,
          Week_3_USD: w3,
          Week_4_USD: w4,
          Monthly_Total_USD: mUsd,
          Monthly_Total_IDR: safeNonNegNum(mUsd * fxRate),
          In_Progress: wkAct?.ordersDetail.inProgress ?? 0,
          In_Revision: wkAct?.ordersDetail.inRevision ?? 0,
          Delivered: wkAct?.ordersDetail.delivered ?? 0,
          Queue_Potential_USD: wkAct?.potentialQueueUsd ?? 0,
          Last7Days_Completed_Earn_USD: wkAct?.completed.earnUsd ?? 0,
        };
      }
    );

    rows.push({
      Studio: studioId,
      Month: activeMonth,
      Active_Week: activeWeek.toUpperCase(),
      Account: isTier4Admin ? `TOTAL (${store.currentViewer.name})` : 'TOTAL STUDIO',
      Platform: 'ALL',
      Week_1_USD: studioW1,
      Week_2_USD: studioW2,
      Week_3_USD: studioW3,
      Week_4_USD: studioW4,
      Monthly_Total_USD: studioMonthlyUsd,
      Monthly_Total_IDR: studioMonthlyIdr,
      In_Progress: inProgressCount,
      In_Revision: inRevisionCount,
      Delivered: deliveredCount,
      Queue_Potential_USD: focalPotentialUsd,
      Last7Days_Completed_Earn_USD: focalWeekActivity.completed.earnUsd,
    });

    return rows;
  }, [
    visibleAccounts,
    displayWeekRevenueByAccountId,
    syncedActivityByAccountId,
    activeWeekScope,
    isTier4Admin,
    store.currentViewer.name,
    studioId,
    activeMonth,
    activeWeek,
    fxRate,
    studioW1,
    studioW2,
    studioW3,
    studioW4,
    studioMonthlyUsd,
    studioMonthlyIdr,
    inProgressCount,
    inRevisionCount,
    deliveredCount,
    focalPotentialUsd,
    focalWeekActivity.completed.earnUsd,
  ]);

  const exportDocSections: DocSectionSpec[] = useMemo(
    () => [
      {
        heading: `Progress Omset Matrix — ${studioId} (${activeMonth})`,
        tableHeaders: [
          'Akun',
          'Platform',
          'W1',
          'W2',
          'W3',
          'W4',
          'Total USD',
          'Total IDR',
        ],
        tableRows: [
          ...visibleAccounts.map((acc) => {
            const rev = displayWeekRevenueByAccountId.get(acc.id);
            const w1 = rev?.w1 ?? acc.w1;
            const w2 = rev?.w2 ?? acc.w2;
            const w3 = rev?.w3 ?? acc.w3;
            const w4 = rev?.w4 ?? acc.w4;
            const mUsd = rev?.monthlyUsd ?? getAccountMonthlyUsd(acc);
            return [
              cleanAccountName(acc.name),
              acc.platform,
              formatUSD(w1),
              formatUSD(w2),
              formatUSD(w3),
              formatUSD(w4),
              formatUSD(mUsd),
              formatIDR(mUsd * fxRate),
            ];
          }),
          [
            isTier4Admin ? `TOTAL (${store.currentViewer.name})` : 'TOTAL STUDIO',
            'ALL',
            formatUSD(studioW1),
            formatUSD(studioW2),
            formatUSD(studioW3),
            formatUSD(studioW4),
            formatUSD(studioMonthlyUsd),
            formatIDR(studioMonthlyIdr),
          ],
        ],
      },
      {
        heading: `Market Activity — Orders Detail (${cleanFocalName} · ${activeWeek.toUpperCase()})`,
        metrics: [
          {
            label: 'Order Status',
            value: `${inProgressCount} WIP / ${inRevisionCount} Rev / ${waitlistCount} Waitlist / ${deliveredCount} Done`,
          },
          {
            label: 'Active Slots',
            value: `${totalActiveSlots} Slots`,
          },
          {
            label: `Real Earn (${activeWeek.toUpperCase()})`,
            value: `${formatUSD(focalRealEarnUsd)} (${formatIDR(focalRealEarnIdr)})`,
          },
          {
            label: 'Potensi Queue',
            value: `${focalWeekActivity.queueCount} Queue · ${formatUSD(focalPotentialUsd)}`,
          },
        ],
      },
      {
        heading: `Last 7 Days Activity (${cleanFocalName} · ${activeWeek.toUpperCase()})`,
        notes: currentWeekAdminNotes,
      },
      {
        heading: `Renstra / KPI Checklist (${cleanFocalName})`,
        tableHeaders: ['Pilar', 'KPI Item', 'Target', 'Status'],
        tableRows: flattenWeeklyKpiPillarsToChecklist(kpiPillars).map((k) => [
          k.category,
          k.title,
          k.targetMetric,
          k.completed ? '[✓] Tercapai' : '[X] Belum',
        ]),
      },
    ],
    [
      studioId,
      activeMonth,
      activeWeek,
      visibleAccounts,
      displayWeekRevenueByAccountId,
      isTier4Admin,
      store.currentViewer.name,
      fxRate,
      studioW1,
      studioW2,
      studioW3,
      studioW4,
      studioMonthlyUsd,
      studioMonthlyIdr,
      kpiPillars,
      cleanFocalName,
      inProgressCount,
      inRevisionCount,
      waitlistCount,
      deliveredCount,
      totalActiveSlots,
      focalRealEarnUsd,
      focalRealEarnIdr,
      focalWeekActivity.queueCount,
      focalPotentialUsd,
      currentWeekAdminNotes,
    ]
  );

  const mutateFocalAccount = useCallback(
    (updater: (acc: StudioAccount) => StudioAccount): void => {
      const targetId = focalAccount.id;
      if (targetId === '__empty__') return;
      updateStudioRecord(studioId, activeMonth, (rec) => ({
        ...rec,
        accounts: rec.accounts.map((acc) =>
          acc.id === targetId ? updater(acc) : acc
        ),
      }));
    },
    [focalAccount.id, studioId, activeMonth, updateStudioRecord]
  );

  const availableMarkets = useMemo(() => {
    const custom = (store.customMarketsByStudio[studioId] ?? []).map((m) =>
      normalizePlatformDisplay(m)
    );
    const fromAccounts = visibleAccounts.map((a) =>
      normalizePlatformDisplay(a.platform)
    );
    return Array.from(
      new Set([...DEFAULT_MARKET_PLATFORMS, ...custom, ...fromAccounts])
    );
  }, [store.customMarketsByStudio, studioId, visibleAccounts]);

  const weeklyPdfFileName = useMemo(() => {
    const scopePart = isAllView ? 'Semua_Akun' : cleanFocalName;
    return `Santher_Weekly_${sanitizeExportFileSegment(studioId)}_${sanitizeExportFileSegment(scopePart)}_${sanitizeExportFileSegment(activeMonth)}`;
  }, [studioId, isAllView, cleanFocalName, activeMonth]);

  const buildWeeklyExportPayload = useCallback(() => {
    const roster = STUDIO_ROSTERS[studioId];
    const resolvedPeriodKey = monthLabelToRollingPeriodKey(
      activePeriodKey || activeMonth
    );
    const renstra =
      store.renstraByPeriod?.[resolvedPeriodKey]?.[studioId] ??
      store.renstraByStudio?.[studioId];

    const scopedSourceAccounts = isAllView
      ? visibleAccounts
      : visibleAccounts.filter((acc) => acc.id === focalAccount.id);

    const mappedAccounts = scopedSourceAccounts.map((acc) => {
      const rev = displayWeekRevenueByAccountId.get(acc.id);
      const wkAct = syncedActivityByAccountId.get(acc.id)?.byWeek[
        activeWeekScope
      ];
      return {
        id: acc.id,
        name: acc.name,
        adminName: acc.adminName,
        platform: normalizePlatformDisplay(acc.platform),
        status: acc.status,
        w1: rev?.w1 ?? acc.w1,
        w2: rev?.w2 ?? acc.w2,
        w3: rev?.w3 ?? acc.w3,
        w4: rev?.w4 ?? acc.w4,
        nominalIdrOverride: acc.nominalIdrOverride,
        inProgress: wkAct?.ordersDetail.inProgress ?? 0,
        inRevision: wkAct?.ordersDetail.inRevision ?? 0,
        waitlist: wkAct?.ordersDetail.waitlist ?? 0,
        delivered: wkAct?.ordersDetail.delivered ?? 0,
        potentialQueueUsd: wkAct?.potentialQueueUsd ?? 0,
        newChatCount: wkAct?.newChat.count ?? 0,
        newOrderCount: wkAct?.newOrder.count ?? 0,
        newPaymentCount: wkAct?.newPayment.count ?? 0,
        completedCount: wkAct?.completed.count ?? 0,
        completedEarnUsd: wkAct?.completed.earnUsd ?? 0,
        adminNotes: getWeeklyAdminNotesForWeek(acc.last7Days, activeWeek),
        ordersDetail: acc.ordersDetail,
        last7Days: acc.last7Days,
        kpiChecklist: acc.kpiChecklist,
        kpiPillars: acc.kpiPillars,
      };
    });

    const allKpis = scopedSourceAccounts.flatMap((a) =>
      flattenWeeklyKpiPillarsToChecklist(
        normalizeWeeklyKpiPillars(a.kpiPillars, a.kpiChecklist)
      )
    );
    const studioNotes = [
      ...(renstra?.strategicNotes ?? []),
      ...(record.notes?.map((n) => n.text) ?? []),
    ].filter(Boolean);

    const liveProf = resolveStudioDisplayProfile(store.studioProfiles, studioId);
    const resolvedCoord = resolveLiveStudioCoordinator({
      studioId,
      adminCoordinator: liveProf?.coordinator,
      studioProfiles: store.studioProfiles,
      hrUsers: liveHrMembers,
      fallbackCoordinator: record.coordinator,
    });
    const studioSlug = STUDIO_ID_TO_SLUG[studioId] ?? normalizeMrgStudioSlug(studioId) ?? '';

    const liveRevenueByPeriodAndStudio: LiveRevenueByPeriodAndStudio = {};
    const revMap: Record<string, Record<string, number>> = {};
    for (const [mLabel, studiosMap] of Object.entries(store.records ?? {})) {
      const pk = monthLabelToRollingPeriodKey(mLabel);
      const stRec = studiosMap?.[studioId];
      if (!stRec || !studioSlug) continue;
      const scopedStRec = isTier4Admin
        ? {
            ...stRec,
            accounts: filterAccountsForViewer(
              store.currentViewer,
              studioId,
              stRec.accounts,
              store.studioAdmins
            ),
          }
        : stRec;
      if (!revMap[pk]) revMap[pk] = {};
      revMap[pk][studioSlug] = getStudioMonthlyUsd(scopedStRec);
    }
    if (studioSlug) {
      if (!revMap[resolvedPeriodKey]) revMap[resolvedPeriodKey] = {};
      revMap[resolvedPeriodKey][studioSlug] = studioMonthlyUsd;
    }
    Object.assign(liveRevenueByPeriodAndStudio, revMap);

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
      niche: (liveProf?.niche ?? '').trim() || roster?.niche || 'Creative Digital Studio',
      coordinator: resolvedCoord,
      adminCoordinator: liveProf?.coordinator,
      studioProfiles: store.studioProfiles,
      activePeriodKey: resolvedPeriodKey,
      activeMonth,
      activeWeek,
      fxRate,
      studioLogoUrl: getStudioLogoUrl(studioId, store.studioProfiles),
      brandLogoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
      templateId: savedTemplateId,
      fontMode: savedFontMode,
      scopeMode: (isAllView ? 'studio' : 'account') as 'studio' | 'account',
      focusedAccountId: isAllView ? undefined : focalAccount.id,
      focusedAccountName: isAllView ? undefined : cleanFocalName,
      focusedAccountPlatform: isAllView
        ? undefined
        : normalizePlatformDisplay(focalAccount.platform),
      accounts: mappedAccounts,
      kpiItems: allKpis,
      monthlyGoal: renstra?.monthlyGoal,
      studioNotes,
      renstraBoardColumns: renstra?.boardColumns,
      renstraActionPlan: renstra?.actionPlan,
      orderEntries: studioOrderEntries,
      inboxEntries: studioInboxEntries,
      hrMembers: liveHrMembers,
      hrTalents: liveHrTalents,
      liveRevenueByPeriodAndStudio,
      scopeLabel: isTier4Admin
        ? `PIC: ${store.currentViewer.name}`
        : !isAllView && focalAccount.adminName
          ? `PIC: ${focalAccount.adminName}`
          : undefined,
    };
  }, [
    studioId,
    store.records,
    store.renstraByPeriod,
    store.renstraByStudio,
    store.studioProfiles,
    store.studioAdmins,
    store.currentViewer,
    studioOrderEntries,
    studioInboxEntries,
    displayWeekRevenueByAccountId,
    syncedActivityByAccountId,
    visibleAccounts,
    isAllView,
    focalAccount,
    cleanFocalName,
    record.notes,
    record.coordinator,
    activePeriodKey,
    activeMonth,
    activeWeek,
    activeWeekScope,
    fxRate,
    isTier4Admin,
    studioMonthlyUsd,
    liveHrMembers,
    liveHrTalents,
  ]);

  const handleDownloadWeeklyVisualPng = useCallback(async () => {
    const { exportWeeklyVisualPng } = await import(
      '@/components/reports/weekly-visual-poster'
    );
    await exportWeeklyVisualPng(buildWeeklyExportPayload(), weeklyPdfFileName);
  }, [buildWeeklyExportPayload, weeklyPdfFileName]);

  // Weekly PDF uses the studio's own report template; team notes are typed
  // in a pop-up first, which then builds and downloads the PDF.
  const handleDownloadWeeklyVectorPdf = useCallback(() => {
    setWeeklyCanvaRequest({
      payload: buildWeeklyExportPayload(),
      fileName: `${weeklyPdfFileName}.pdf`,
    });
  }, [buildWeeklyExportPayload, weeklyPdfFileName]);

  const handleSelectAccount = useCallback((accountId: string) => {
    setSelectedTab(accountId);
  }, []);

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  const handleAccountMetaChange = useCallback(
    (
      accountId: string,
      patch: {
        accountName?: string;
        adminName?: string;
        marketPlatform?: MarketPlatform;
      }
    ) => {
      updateStudioAccountMeta(studioId, accountId, patch);
    },
    [studioId, updateStudioAccountMeta]
  );

  const handleCommitAccountMeta = useCallback(
    async (
      accountId: string,
      patch: {
        name?: string;
        platform?: MarketPlatform;
      }
    ) => {
      if (isPeriodLockedForCurrentUser || isTier4Admin) return;
      setAccountActionError(null);
      try {
        await updateStudioAccountLive(studioId, accountId, patch);
        if (
          patch.platform &&
          !DEFAULT_MARKET_PLATFORMS.includes(patch.platform)
        ) {
          addCustomMarketPlatform(studioId, patch.platform);
          const nextCustom = sanitizeCustomPlatformsList([
            ...(store.customMarketsByStudio?.[studioId] ?? []),
            patch.platform,
          ]);
          const extrasRes = await saveStudioExtrasToServer({
            periodKey: activePeriodKey,
            studioId,
            customPlatforms: nextCustom,
          });
          if (!extrasRes.ok && !extrasRes.stale) {
            setAccountActionError(
              extrasRes.error || 'Gagal menyimpan custom market ke server.'
            );
          }
        }
        await refreshWeeklyAccountsAndUsers();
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
      isTier4Admin,
      studioId,
      activePeriodKey,
      store.customMarketsByStudio,
      updateStudioAccountLive,
      addCustomMarketPlatform,
      refreshWeeklyAccountsAndUsers,
    ]
  );

  const handleDeleteStudioAccount = useCallback(
    async (accountId: string) => {
      if (record.accounts.length <= 1 || accountActionBusy) return;
      setAccountActionError(null);
      setAccountActionBusy(true);
      try {
        await deleteStudioAccountLive(studioId, accountId);
        await refreshWeeklyAccountsAndUsers();
      } catch (err) {
        setAccountActionError(
          err instanceof Error
            ? err.message
            : 'Gagal menghapus akun marketplace dari database.'
        );
      } finally {
        setAccountActionBusy(false);
      }
    },
    [
      record.accounts.length,
      accountActionBusy,
      deleteStudioAccountLive,
      studioId,
      refreshWeeklyAccountsAndUsers,
    ]
  );

  async function handleAddAccountSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (accountActionBusy) return;
    const cleanAccName = newAccName.trim();
    if (!cleanAccName) return;
    const rawCustom = isCustomMarketMode ? customMarketInput.trim() : '';
    const finalPlatform = isCustomMarketMode ? rawCustom || 'VGen' : newMarketPlatform;

    setAccountActionError(null);
    setAccountActionBusy(true);
    try {
      await createStudioAccountLive(studioId, {
        name: cleanAccName,
        platform: finalPlatform,
        status: 'Active',
        picAdminName: newAdminName.trim() || record.coordinator,
      });

      if (rawCustom) {
        addCustomMarketPlatform(studioId, rawCustom);
        const nextCustom = sanitizeCustomPlatformsList([
          ...(store.customMarketsByStudio?.[studioId] ?? []),
          rawCustom,
        ]);
        const extrasRes = await saveStudioExtrasToServer({
          periodKey: activePeriodKey,
          studioId,
          customPlatforms: nextCustom,
        });
        if (!extrasRes.ok && !extrasRes.stale) {
          setAccountActionError(
            extrasRes.error || 'Akun tersimpan, tetapi custom market gagal disimpan.'
          );
        }
      }

      await refreshWeeklyAccountsAndUsers();
      setNewAccName('');
      setNewAdminName('');
      setCustomMarketInput('');
      setIsCustomMarketMode(false);
      setShowAddAccountBar(false);
    } catch (err) {
      setAccountActionError(
        err instanceof Error
          ? err.message
          : 'Gagal menambahkan akun marketplace baru ke database.'
      );
    } finally {
      setAccountActionBusy(false);
    }
  }

  const canManageStudioAdmins = !isTier4Admin && store.currentViewer.role !== 'Admin';
  const assignedWeeklyAdminsList = useMemo(
    () =>
      liveStudioUsers.filter((u) => {
        if (u.is_active === false) return false;
        const hasAssigned = record.accounts.some((acc) =>
          (u.assigned_account_ids ?? []).includes(acc.id)
        );
        const roleLow = (u.role_label ?? '').toLowerCase();
        return hasAssigned || roleLow.includes('admin');
      }),
    [liveStudioUsers, record.accounts]
  );
  const adminDatalistId = `weekly-admin-suggestions-${studioId.replace(/\s+/g, '-')}`;
  const adminSuggestions = useMemo(() => {
    const set = new Set<string>();
    if (record.coordinator) set.add(record.coordinator);
    assignedWeeklyAdminsList.forEach((a) => set.add(a.full_name));
    record.accounts.forEach((acc) => {
      if (acc.adminName) set.add(acc.adminName);
    });
    return Array.from(set);
  }, [record.coordinator, record.accounts, assignedWeeklyAdminsList]);

  async function handleRegisterStudioAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (adminActionBusy) return;
    const cleanName = regAdminName.trim();
    const cleanEmail = regAdminEmail.trim().toLowerCase();
    if (!cleanName) return;

    const tokens = regAdminAccounts
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const matchedAccounts =
      tokens.length > 0
        ? record.accounts.filter((acc) => {
            const cleanAcc = cleanAccountName(acc.name).toLowerCase();
            return tokens.some((tok) => {
              const t = tok.toLowerCase();
              return (
                acc.id.toLowerCase() === t ||
                acc.name.toLowerCase() === t ||
                cleanAcc === t ||
                cleanAcc.includes(t)
              );
            });
          })
        : [];

    setAdminActionError(null);
    setAdminActionSuccess(null);
    setAdminActionBusy(true);
    try {
      const existingUser = liveStudioUsers.find(
        (u) =>
          (cleanEmail && u.email?.toLowerCase() === cleanEmail) ||
          u.full_name.trim().toLowerCase() === cleanName.toLowerCase()
      );

      if (existingUser) {
        if (matchedAccounts.length === 0) {
          throw new Error(
            'Masukkan nama akun atau ID akun studio yang cocok untuk menugaskan admin ini.'
          );
        }
        for (const acc of matchedAccounts) {
          await updateStudioAccountLive(studioId, acc.id, {
            picUserId: existingUser.id,
            picAdminName: existingUser.full_name,
          });
        }
        await refreshWeeklyAccountsAndUsers();
        setAdminActionSuccess(
          `Penugasan akun untuk ${existingUser.full_name} berhasil disimpan.`
        );
      } else {
        if (!cleanEmail || !cleanEmail.includes('@')) {
          throw new Error(
            'Email login yang valid wajib diisi untuk mendaftarkan Admin Studio baru.'
          );
        }
        const slug = STUDIO_ID_TO_SLUG[studioId];
        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            full_name: cleanName,
            role_label: 'Admin Marketing',
            division: 'Admin',
            tier: 4,
            studio_ids: slug ? [slug] : [],
            assigned_account_ids: matchedAccounts.map((a) => a.id),
            is_active: true,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !json?.ok) {
          throw new Error(
            json?.error ||
              `Gagal menyimpan Admin Studio baru ke database (HTTP ${res.status}).`
          );
        }
        await refreshWeeklyAccountsAndUsers();
        setAdminActionSuccess(
          `Admin ${cleanName} berhasil didaftarkan ke database.`
        );
      }

      setNewAdminName(cleanName);
      setRegAdminName('');
      setRegAdminEmail('');
      setRegAdminAccounts('');
    } catch (err) {
      setAdminActionError(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan Admin Studio ke database.'
      );
    } finally {
      setAdminActionBusy(false);
    }
  }

  async function handleUnassignWeeklyAdmin(userId: string, fullName: string) {
    if (adminActionBusy) return;
    const ownedAccounts = record.accounts.filter((acc) => {
      const userObj = liveStudioUsers.find((u) => u.id === userId);
      return (
        acc.picUserId === userId ||
        Boolean(userObj?.assigned_account_ids?.includes(acc.id))
      );
    });
    if (ownedAccounts.length === 0) {
      setAdminActionError(
        `${fullName} tidak memiliki akun aktif di studio ${studioId} yang perlu dilepas.`
      );
      return;
    }
    setAdminActionError(null);
    setAdminActionSuccess(null);
    setAdminActionBusy(true);
    try {
      for (const acc of ownedAccounts) {
        await updateStudioAccountLive(studioId, acc.id, {
          picUserId: null,
          picAdminName: 'Belum ditugaskan',
        });
      }
      await refreshWeeklyAccountsAndUsers();
      setAdminActionSuccess(`Penugasan ${fullName} berhasil dilepas.`);
    } catch (err) {
      setAdminActionError(
        err instanceof Error ? err.message : 'Gagal melepas Admin Studio.'
      );
    } finally {
      setAdminActionBusy(false);
    }
  }

  function handleUpdateAdminNote(idx: number, text: string) {
    if (isPeriodLockedForCurrentUser) return;
    mutateFocalAccount((acc) => {
      const currentNotes = getWeeklyAdminNotesForWeek(
        acc.last7Days,
        activeWeek
      );
      const nextNotes = currentNotes.map((n, i) => (i === idx ? text : n));
      return {
        ...acc,
        last7Days: setWeeklyAdminNotesForWeek(
          acc.last7Days,
          activeWeek,
          nextNotes
        ),
      };
    });
  }

  function handleAddAdminNote(e: React.FormEvent) {
    e.preventDefault();
    if (isPeriodLockedForCurrentUser) return;
    const trimmed = newAdminNote.trim();
    if (!trimmed) return;
    mutateFocalAccount((acc) => {
      const currentNotes = getWeeklyAdminNotesForWeek(
        acc.last7Days,
        activeWeek
      );
      return {
        ...acc,
        last7Days: setWeeklyAdminNotesForWeek(acc.last7Days, activeWeek, [
          ...currentNotes,
          trimmed,
        ]),
      };
    });
    setNewAdminNote('');
    void flushPendingSupabaseSync();
  }

  function handleRemoveAdminNote(idx: number) {
    if (isPeriodLockedForCurrentUser) return;
    mutateFocalAccount((acc) => {
      const currentNotes = getWeeklyAdminNotesForWeek(
        acc.last7Days,
        activeWeek
      );
      return {
        ...acc,
        last7Days: setWeeklyAdminNotesForWeek(
          acc.last7Days,
          activeWeek,
          currentNotes.filter((_, i) => i !== idx)
        ),
      };
    });
    void flushPendingSupabaseSync();
  }

  const commitKpiPillars = useCallback(
    (recipe: (current: WeeklyKpiPillar[]) => WeeklyKpiPillar[]) => {
      if (!canEditKpiBoard) return;
      mutateFocalAccount((acc) => {
        const base = normalizeWeeklyKpiPillars(
          acc.kpiPillars,
          acc.kpiChecklist
        );
        const next = recipe(base);
        return {
          ...acc,
          kpiPillars: next,
          kpiChecklist: flattenWeeklyKpiPillarsToChecklist(next),
        };
      });
      void flushPendingSupabaseSync();
    },
    [canEditKpiBoard, mutateFocalAccount]
  );

  function handleAddPillarSubmit(e: React.FormEvent) {
    e.preventDefault();
    const title = newPillarTitle.trim();
    if (!title || !canEditKpiBoard) return;
    commitKpiPillars((curr) => addWeeklyKpiPillar(curr, title, makeId('pillar')));
    setNewPillarTitle('');
    setShowAddPillarForm(false);
  }

  function handleStartRenamePillar(pillar: WeeklyKpiPillar) {
    if (!canEditKpiBoard) return;
    setEditingPillarId(pillar.id);
    setEditingPillarTitle(pillar.title);
  }

  function handleCommitRenamePillar(pillarId: string) {
    const title = editingPillarTitle.trim();
    if (title && canEditKpiBoard) {
      commitKpiPillars((curr) => renameWeeklyKpiPillar(curr, pillarId, title));
    }
    setEditingPillarId(null);
    setEditingPillarTitle('');
  }

  function handleReorderPillar(fromIdx: number, toIdx: number) {
    if (!canEditKpiBoard || fromIdx === toIdx) return;
    commitKpiPillars((curr) => reorderWeeklyKpiPillars(curr, fromIdx, toIdx));
  }

  function handleRequestDeletePillar(pillar: WeeklyKpiPillar) {
    if (!canEditKpiBoard) return;
    if (pillar.cards.length === 0) {
      commitKpiPillars((curr) => deleteWeeklyKpiPillar(curr, pillar.id));
      if (pendingDeletePillarId === pillar.id) setPendingDeletePillarId(null);
      return;
    }
    const otherPillar = kpiPillars.find((p) => p.id !== pillar.id);
    setPendingDeletePillarId(pillar.id);
    setDeletePillarMoveTargetId(otherPillar?.id ?? '');
  }

  function handleConfirmDeletePillar() {
    if (!pendingDeletePillarId || !canEditKpiBoard) return;
    const pillarId = pendingDeletePillarId;
    const moveTarget = deletePillarMoveTargetId || undefined;
    commitKpiPillars((curr) =>
      deleteWeeklyKpiPillar(
        curr,
        pillarId,
        moveTarget ? { moveCardsToPillarId: moveTarget } : undefined
      )
    );
    setPendingDeletePillarId(null);
    setDeletePillarMoveTargetId('');
  }

  function handleToggleKpiItem(pillarId: string, cardId: string) {
    commitKpiPillars((curr) => toggleWeeklyKpiCard(curr, pillarId, cardId));
  }

  function handleAddKpiItem(pillarId: string, e: React.FormEvent) {
    e.preventDefault();
    if (!canEditKpiBoard) return;
    const draft = newKpiInputs[pillarId] ?? { title: '', metric: '' };
    const title = draft.title.trim();
    if (!title) return;
    commitKpiPillars((curr) =>
      addWeeklyKpiCard(curr, pillarId, {
        id: makeId('kpi'),
        title,
        targetMetric: draft.metric.trim() || 'Target Q4',
        completed: false,
      })
    );
    setNewKpiInputs((prev) => ({
      ...prev,
      [pillarId]: { title: '', metric: '' },
    }));
  }

  function handleStartEditKpiCard(
    pillarId: string,
    card: WeeklyKpiPillar['cards'][number]
  ) {
    if (!canEditKpiBoard) return;
    setEditingCardKey({ pillarId, cardId: card.id });
    setEditingCardTitle(card.title);
    setEditingCardMetric(card.targetMetric);
  }

  function handleSaveEditKpiCard(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCardKey || !canEditKpiBoard) return;
    const cleanTitle = editingCardTitle.trim();
    if (!cleanTitle) return;
    const { pillarId, cardId } = editingCardKey;
    commitKpiPillars((curr) =>
      updateWeeklyKpiCard(curr, pillarId, cardId, {
        title: cleanTitle,
        targetMetric: editingCardMetric.trim(),
      })
    );
    setEditingCardKey(null);
    setEditingCardTitle('');
    setEditingCardMetric('');
  }

  function handleReorderKpiCard(
    pillarId: string,
    fromIdx: number,
    toIdx: number
  ) {
    if (!canEditKpiBoard || fromIdx === toIdx) return;
    commitKpiPillars((curr) =>
      reorderWeeklyKpiCard(curr, pillarId, fromIdx, toIdx)
    );
  }

  function handleMoveKpiCardToPillar(
    sourcePillarId: string,
    cardId: string,
    targetPillarId: string
  ) {
    if (!canEditKpiBoard || sourcePillarId === targetPillarId) return;
    commitKpiPillars((curr) =>
      moveWeeklyKpiCardAcrossPillars(
        curr,
        sourcePillarId,
        cardId,
        targetPillarId
      )
    );
  }

  function handleRemoveKpiItem(pillarId: string, cardId: string) {
    commitKpiPillars((curr) => deleteWeeklyKpiCard(curr, pillarId, cardId));
    if (
      editingCardKey?.pillarId === pillarId &&
      editingCardKey?.cardId === cardId
    ) {
      setEditingCardKey(null);
    }
  }

  const perAccountStatusDiagramCard = (
    <section className="sw-card p-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
            Diagram Status Order per Akun · {studioId}
          </h2>
          <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
            {perAccountOrderTotals.active} Aktif · {perAccountOrderTotals.done} Done
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Compact Muted Helios Legend */}
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-zinc-600 dark:text-zinc-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#845E7D]" />
              WIP
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D49A5A]" />
              Revisi
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400 dark:bg-zinc-500" />
              Waitlist
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#5E9E7E]" />
              Done
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowRawOrdersList((p) => !p)}
            className={
              showRawOrdersList
                ? 'glass-pill-active text-[11px]'
                : 'glass-pill text-[11px] text-zinc-600 dark:text-zinc-300'
            }
          >
            {showRawOrdersList
              ? 'Sembunyikan Daftar Mentah'
              : `Lihat Daftar Mentah (${compactOrderRows.length} Order)`}
          </button>
        </div>
      </div>

      {perAccountOrderStatusRows.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
          Belum ada akun terdaftar pada studio {studioId}.
        </div>
      ) : (
        <div className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
          {/* Header Column Labels (Desktop) */}
          <div className="hidden md:grid md:grid-cols-12 items-center gap-3 px-5 py-2.5 bg-zinc-100/70 dark:bg-[#1C1920] text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <div className="md:col-span-4">Akun &amp; Platform</div>
            <div className="md:col-span-3">Proporsi Status</div>
            <div className="md:col-span-1 text-center">Aktif</div>
            <div className="md:col-span-1 text-center">WIP</div>
            <div className="md:col-span-1 text-center">Revisi</div>
            <div className="md:col-span-1 text-center">Done</div>
            <div className="md:col-span-1 text-right">Total ($)</div>
          </div>

          {perAccountOrderStatusRows.map((row) => {
            const denom = Math.max(1, row.total);
            const wipPct = (row.wip / denom) * 100;
            const revPct = (row.revision / denom) * 100;
            const waitPct = (row.waitlist / denom) * 100;
            const donePct = (row.done / denom) * 100;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() =>
                  router.push(
                    `/dashboard/ops/daily?account=${encodeURIComponent(row.id)}`
                  )
                }
                className="w-full text-left grid grid-cols-1 md:grid-cols-12 items-center gap-3 px-5 py-3.5 hover:bg-white/75 dark:hover:bg-[#1C1920] transition-colors group"
              >
                {/* Account & Platform */}
                <div className="md:col-span-4 flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-white truncate group-hover:text-[#845E7D] dark:group-hover:text-[#C8A2C0] transition-colors">
                    {row.accountName}
                  </span>
                  <span className="rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300 shrink-0">
                    {row.platform}
                  </span>
                  {row.waitlist > 0 && (
                    <span className="rounded-full bg-slate-200/80 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300 shrink-0">
                      +{row.waitlist} Waitlist
                    </span>
                  )}
                </div>

                {/* Horizontal Stacked Status Bar */}
                <div className="md:col-span-3 flex items-center gap-2">
                  <div className="h-2.5 flex-1 rounded-full bg-zinc-200/75 dark:bg-white/[0.07] overflow-hidden flex">
                    {row.total > 0 && (
                      <>
                        {row.wip > 0 && (
                          <div
                            style={{ width: `${wipPct}%` }}
                            title={`WIP: ${row.wip}`}
                            className="h-full bg-[#845E7D]"
                          />
                        )}
                        {row.revision > 0 && (
                          <div
                            style={{ width: `${revPct}%` }}
                            title={`Revisi: ${row.revision}`}
                            className="h-full bg-[#D49A5A]"
                          />
                        )}
                        {row.waitlist > 0 && (
                          <div
                            style={{ width: `${waitPct}%` }}
                            title={`Waitlist: ${row.waitlist}`}
                            className="h-full bg-slate-400 dark:bg-zinc-500"
                          />
                        )}
                        {row.done > 0 && (
                          <div
                            style={{ width: `${donePct}%` }}
                            title={`Done: ${row.done}`}
                            className="h-full bg-[#5E9E7E]"
                          />
                        )}
                      </>
                    )}
                  </div>
                  <span className="text-[10px] font-medium tabular-nums text-zinc-400 w-9 text-right">
                    {row.total} ord
                  </span>
                </div>

                {/* 4 Numeric Status Columns */}
                <div className="md:col-span-4 grid grid-cols-4 gap-2 md:contents">
                  <div className="md:col-span-1 flex flex-col items-center">
                    <span className="md:hidden text-[9.5px] text-zinc-400">Aktif</span>
                    <span className="inline-flex min-w-[34px] justify-center rounded-full bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-xs font-bold tabular-nums text-zinc-900 dark:text-white">
                      {row.active}
                    </span>
                  </div>
                  <div className="md:col-span-1 flex flex-col items-center">
                    <span className="md:hidden text-[9.5px] text-zinc-400">WIP</span>
                    <span className="inline-flex min-w-[34px] justify-center rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-xs font-bold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                      {row.wip}
                    </span>
                  </div>
                  <div className="md:col-span-1 flex flex-col items-center">
                    <span className="md:hidden text-[9.5px] text-zinc-400">Revisi</span>
                    <span className="inline-flex min-w-[34px] justify-center rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {row.revision}
                    </span>
                  </div>
                  <div className="md:col-span-1 flex flex-col items-center">
                    <span className="md:hidden text-[9.5px] text-zinc-400">Done</span>
                    <span className="inline-flex min-w-[34px] justify-center rounded-full bg-[#5E9E7E]/15 px-2 py-0.5 text-xs font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                      {row.done}
                    </span>
                  </div>
                </div>

                {/* Account Total USD */}
                <div className="md:col-span-1 text-right text-xs font-bold tabular-nums text-zinc-900 dark:text-white">
                  {formatUSD(row.totalUsd)}
                </div>
              </button>
            );
          })}

          {/* Summary Total Footer Row */}
          <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-3 px-5 py-3.5 bg-zinc-900/[0.03] dark:bg-white/[0.04] text-xs font-bold">
            <div className="md:col-span-4 text-zinc-800 dark:text-zinc-100">
              Total ({perAccountOrderStatusRows.length} Akun)
            </div>
            <div className="md:col-span-3 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              {perAccountOrderTotals.waitlist > 0
                ? `Termasuk ${perAccountOrderTotals.waitlist} Waitlist`
                : 'Klik baris akun untuk buka Daily Sheet'}
            </div>
            <div className="md:col-span-4 grid grid-cols-4 gap-2 md:contents tabular-nums">
              <div className="md:col-span-1 text-center text-zinc-900 dark:text-white">
                {perAccountOrderTotals.active}
              </div>
              <div className="md:col-span-1 text-center text-[#7E5A79] dark:text-[#C8A2C0]">
                {perAccountOrderTotals.wip}
              </div>
              <div className="md:col-span-1 text-center text-amber-700 dark:text-amber-300">
                {perAccountOrderTotals.revision}
              </div>
              <div className="md:col-span-1 text-center text-[#4E7A56] dark:text-[#7CA982]">
                {perAccountOrderTotals.done}
              </div>
            </div>
            <div className="md:col-span-1 text-right tabular-nums text-zinc-900 dark:text-white">
              {formatUSD(perAccountOrderTotals.totalUsd)}
            </div>
          </div>
        </div>
      )}

      {/* Collapsed-by-Default Raw Orders Drawer */}
      {showRawOrdersList && (
        <div className="border-t border-zinc-200/70 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 bg-zinc-50/70 dark:bg-white/[0.02]">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              Daftar Mentah ({filteredCompactOrders.length} Order)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'WIP', 'Revision', 'Waitlist', 'Done'] as const).map(
                (st) => {
                  const active = orderStatusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOrderStatusFilter(st)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-[#845E7D] text-white'
                          : 'bg-zinc-100/80 dark:bg-white/5 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/80 dark:hover:bg-white/10'
                      }`}
                    >
                      {st === 'ALL' ? 'Semua' : st}
                    </button>
                  );
                }
              )}
            </div>
          </div>

          <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="px-5 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Client &amp; Product</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Deadline</th>
                  <th className="px-5 py-2.5 text-right">Value ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06] text-xs">
                {filteredCompactOrders.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400"
                    >
                      Tidak ada order untuk filter ini.
                    </td>
                  </tr>
                ) : (
                  filteredCompactOrders.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => {
                        if (row.accountId) {
                          router.push(
                            `/dashboard/ops/daily?account=${encodeURIComponent(row.accountId)}`
                          );
                        }
                      }}
                      className={
                        row.accountId
                          ? 'cursor-pointer hover:bg-white/70 dark:hover:bg-[#1C1920]'
                          : ''
                      }
                    >
                      <td className="px-5 py-2.5 font-semibold text-zinc-900 dark:text-white">
                        {row.accountName} · {row.platform}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">
                        {row.clientName} · {row.product}
                      </td>
                      <td className="px-4 py-2.5 font-medium">{row.status}</td>
                      <td className="px-4 py-2.5 tabular-nums text-zinc-500 dark:text-zinc-400">
                        {row.deadlineDate}
                      </td>
                      <td className="px-5 py-2.5 text-right font-bold tabular-nums">
                        {row.valueUsd > 0 ? formatUSD(row.valueUsd) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );

  return (
    <div className="pb-8 text-zinc-900 dark:text-zinc-100">
      <WeeklyPersonalNotesDialog
        request={weeklyCanvaRequest}
        onClose={() => setWeeklyCanvaRequest(null)}
      />
      <div
        ref={reportContainerRef}
        className="max-w-[1480px] 2xl:max-w-[1540px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5"
      >
        {/* Crisp Header */}
        <header className="space-y-2.5 sm:space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
                Weekly Report
              </h1>
              <span className="rounded-full bg-white/60 dark:bg-white/5 border border-white/80 dark:border-white/10 px-2.5 py-0.5 font-sans tracking-tight text-[11px] xl:text-xs text-zinc-600 dark:text-zinc-300">
                {studioId} · {activeMonth}
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
              <ReportExportBar
                fileNamePrefix={weeklyPdfFileName}
                csvRows={exportCsvRows}
                docTitle={`Weekly Report (${studioId} · ${activeWeek.toUpperCase()})`}
                docSubtitle={
                  isAllView
                    ? `${activeMonth} · All Accounts (${visibleAccounts.length})`
                    : `${activeMonth} · ${cleanFocalName}`
                }
                docSections={exportDocSections}
                onCustomPngExport={handleDownloadWeeklyVisualPng}
                onCustomPdfExport={handleDownloadWeeklyVectorPdf}
              />

              <GlobalCommandSearchTrigger
                activeStudioId={studioId}
                onSelectStudio={setActiveStudio}
                activeMonth={activeMonth}
                showFxEditor
                exportConfig={{
                  fileNamePrefix: weeklyPdfFileName,
                  csvRows: exportCsvRows,
                  docTitle: `Weekly Report (${studioId} · ${activeWeek.toUpperCase()})`,
                  docSubtitle: isAllView
                    ? `${activeMonth} · All Accounts (${visibleAccounts.length})`
                    : `${activeMonth} · ${cleanFocalName}`,
                  docSections: exportDocSections,
                  executiveSlides: buildWeeklyExportSlides({
                    studioId,
                    activeMonth,
                    activeWeekLabel: activeWeek.toUpperCase(),
                    fxRate,
                    accounts: syncedScopedRecord.accounts,
                    monthlyTrend: trendCards.map((t) => ({
                      label: t.label,
                      usd: t.totalUsd,
                    })),
                    studioTotalUsd: studioMonthlyUsd,
                  }),
                  onCustomPngExport: handleDownloadWeeklyVisualPng,
                  onCustomPdfExport: handleDownloadWeeklyVectorPdf,
                }}
              />
            </div>
          </div>

          {/* Large Segmented Week 1–4 Switcher Bar (Identical Visual Style to FF Page) */}
          <nav
            aria-label="Pilih Week Aktif"
            data-testid="weekly-big-week-switcher"
            className="w-full rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white/95 dark:bg-[#1C1720]/95 px-3 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/[0.05] p-1 w-full lg:w-auto">
              {WEEK_LIST.map((wk, idx) => {
                const isSelectedWeek = activeWeek === wk.key;
                const wkUsd = weekTotalsForSwitcher[wk.key];
                return (
                  <button
                    key={wk.key}
                    type="button"
                    aria-pressed={isSelectedWeek}
                    onClick={() => setActiveWeek(wk.key)}
                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-[13px] font-semibold transition-all whitespace-nowrap ${
                      isSelectedWeek
                        ? 'bg-[#6B4666] text-white shadow-sm'
                        : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-white/10'
                    }`}
                  >
                    <span>
                      Week {idx + 1} ({wk.shortLabel})
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                        isSelectedWeek
                          ? 'bg-white/20 text-white'
                          : 'bg-white/80 dark:bg-white/10 text-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      {formatUSD(wkUsd)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-[11px] ml-auto">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Auto-Sync Daily Sheet
              </span>
              <Link
                href="/dashboard/ops/daily"
                className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] hover:border-[#845E7D] px-3 py-1 font-semibold text-[#6B4666] dark:text-[#DFC5DA] transition-colors whitespace-nowrap"
              >
                Edit di Daily Sheet &rarr;
              </Link>
            </div>
          </nav>

          {/* Account Focus Pill Strip — Tier 4 Admin sees ONLY their own accounts, NEVER "All" */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-1 min-w-0 overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 whitespace-nowrap pb-1">
              {!isTier4Admin && (
                <button
                  type="button"
                  onClick={() => setSelectedTab('ALL')}
                  className={
                    effectiveSelectedTab === 'ALL'
                      ? 'glass-pill-active'
                      : 'glass-pill'
                  }
                >
                  All ({visibleAccounts.length}) · {activeWeek.toUpperCase()}{' '}
                  {formatUSD(studioActiveWeekUsd)}
                </button>
              )}

              {visibleAccounts.length === 0 ? (
                <span className="glass-pill text-zinc-500 dark:text-zinc-400">
                  Belum ada akun marketplace yang ditugaskan untuk{' '}
                  {store.currentViewer.name}
                </span>
              ) : (
                visibleAccounts.map((acc) => {
                  const isSelected = effectiveSelectedTab === acc.id;
                  const accWeekUsd =
                    displayWeekRevenueByAccountId.get(acc.id)?.[activeWeek] ?? 0;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => setSelectedTab(acc.id)}
                      className={isSelected ? 'glass-pill-active' : 'glass-pill'}
                    >
                      {cleanAccountName(acc.name)} · {activeWeek.toUpperCase()}{' '}
                      {formatUSD(accWeekUsd)}
                    </button>
                  );
                })
              )}
            </div>

            {isAllView && (
              <div className="flex items-center gap-1.5 shrink-0 pb-1">
                <button
                  type="button"
                  onClick={() => setShowAllMatrixEditor((prev) => !prev)}
                  className={
                    showAllMatrixEditor ? 'glass-pill-active' : 'glass-pill'
                  }
                >
                  {showAllMatrixEditor ? 'Tutup Matrix' : 'Lihat Matrix'}
                </button>
              </div>
            )}
          </div>
        </header>

        {/* ============================================================
            ALL TAB: Zero-Deadspace Technical Studio Summary (Tier 1–3 only)
           ============================================================ */}
        {isAllView && (
          <div className="space-y-4 xl:space-y-5">
            {/* 1. Top Row: 6 Balanced Technical KPI Cards */}
            <section className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3">
              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0">
                <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate">
                  Total Active Orders
                </span>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-zinc-900 dark:text-white truncate">
                    {summaryKpis.totalActiveOrders}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                    WIP + Rev + Waitlist
                  </p>
                </div>
              </div>

              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate">
                    In Progress (WIP)
                  </span>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#845E7D] dark:bg-[#C8A2C0]" />
                </div>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0] truncate">
                    {summaryKpis.wipCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                    Sedang dikerjakan
                  </p>
                </div>
              </div>

              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate">
                    In Revision
                  </span>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                </div>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400 truncate">
                    {summaryKpis.revCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                    Perlu penyesuaian
                  </p>
                </div>
              </div>

              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate">
                    Waitlist / Queue
                  </span>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-400" />
                </div>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-zinc-800 dark:text-zinc-200 truncate">
                    {summaryKpis.waitlistCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                    Antrean slot aktif
                  </p>
                </div>
              </div>

              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate">
                    Completed (Done)
                  </span>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                </div>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
                    {summaryKpis.doneCount}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                    Selesai &amp; terkirim
                  </p>
                </div>
              </div>

              <div className="sw-card p-3 sm:p-3.5 xl:p-4 flex flex-col justify-between gap-1.5 min-w-0 border-[#845E7D]/30 dark:border-[#845E7D]/40 bg-[#845E7D]/[0.05] dark:bg-[#845E7D]/[0.10]">
                <span className="text-[10.5px] xl:text-[11px] font-medium uppercase tracking-wider text-[#845E7D] dark:text-[#C8A2C0] truncate">
                  Weekly Total ({activeWeek.toUpperCase()})
                </span>
                <div>
                  <p className="font-sans tracking-tight text-lg sm:text-xl xl:text-2xl font-bold tabular-nums text-zinc-900 dark:text-white truncate">
                    {formatUSD(summaryKpis.weeklyTotalUsd)}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5 truncate">
                    Bulan: {formatUSD(studioMonthlyUsd)} · Target {formatUSD(resolvedWeeklyTarget.targetUsd)} ({weeklyTargetProgressPct}%)
                  </p>
                </div>
              </div>
            </section>

            {/* 2. Middle Grid: 2 Balanced Columns (Studio Growth Chart + Per-Account Revenue & Load) */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Studio Growth Chart */}
              <div className="sw-card p-5 lg:col-span-7 lg:h-[340px] flex flex-col justify-between gap-3 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                      Studio Growth Chart
                    </h2>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {growthChartMode === 'weekly'
                        ? `Trajektori mingguan W1–W4 · ${activeMonth}`
                        : `Trajektori bulanan ${trendCards[0]?.label ?? ''}–${trendCards[trendCards.length - 1]?.label ?? ''} · ${studioId}`}
                    </p>
                  </div>

                  <div className="inline-flex items-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100/80 dark:bg-white/5 p-0.5">
                    <button
                      type="button"
                      onClick={() => setGrowthChartMode('weekly')}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                        growthChartMode === 'weekly'
                          ? 'bg-[#845E7D] text-white shadow-sm'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      Weekly (W1–W4)
                    </button>
                    <button
                      type="button"
                      onClick={() => setGrowthChartMode('monthly')}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                        growthChartMode === 'monthly'
                          ? 'bg-[#845E7D] text-white shadow-sm'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      Monthly ({trendCards[0]?.label ?? ''}–{trendCards[trendCards.length - 1]?.label ?? ''})
                    </button>
                  </div>
                </div>

                <div className="w-full min-w-0 h-[188px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={growthChartData}
                      barCategoryGap="20%"
                      margin={{ top: 24, right: 10, left: -10, bottom: 2 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="rgba(161,161,170,0.16)"
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: 'var(--chart-ink)' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(val: number) => `$${val}`}
                        tick={{ fontSize: 11, fill: 'var(--chart-ink)' }}
                        axisLine={false}
                        tickLine={false}
                        width={54}
                      />
                      <Tooltip
                        cursor={false}
                        formatter={(value: unknown) => {
                          const num = Number(value ?? 0);
                          return [
                            `${formatUSD(num)} (${formatIDR(usdToIdr(num, fxRate))})`,
                            'Revenue',
                          ];
                        }}
                        contentStyle={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-strong)',
                          borderRadius: '12px',
                          fontSize: '12px',
                          color: 'var(--ink-primary)',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
                        }}
                      />
                      <Bar dataKey="usd" radius={[10, 10, 3, 3]} maxBarSize={64}>
                        <LabelList
                          dataKey="usd"
                          position="top"
                          formatter={(val: unknown) =>
                            formatUSD(Number(val ?? 0))
                          }
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            fill: 'var(--ink-primary)',
                          }}
                        />
                        {growthChartData.map((entry) => (
                          <Cell
                            key={entry.label}
                            fill={entry.isActive ? 'var(--sw-chart-primary)' : 'var(--sw-chart-secondary)'}
                            fillOpacity={entry.isActive ? 1 : 0.78}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="grid grid-cols-3 gap-2.5 pt-2.5 border-t border-zinc-200/60 dark:border-white/[0.06]">
                  <div className="rounded-xl bg-zinc-50/80 dark:bg-white/[0.03] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Total Bulan ({activeMonth.split(' ')[0]})
                    </p>
                    <p className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white mt-0.5">
                      {formatUSD(studioMonthlyUsd)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-50/80 dark:bg-white/[0.03] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Estimasi IDR
                    </p>
                    <p className="text-sm font-bold tabular-nums text-zinc-900 dark:text-white mt-0.5 truncate">
                      {formatIDR(studioMonthlyIdr)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-50/80 dark:bg-white/[0.03] px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Avg / Minggu
                    </p>
                    <p className="text-sm font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0] mt-0.5">
                      {formatUSD(studioMonthlyUsd / 4)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Right: Per-Account Revenue & Load Summary */}
              <div className="sw-card p-5 lg:col-span-5 lg:h-[340px] flex flex-col justify-between gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                      Per-Account Revenue &amp; Load
                    </h2>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Klik akun untuk detail W1–W4 &amp; checklist
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {accountLoadRanking.length > 4 && (
                      <span
                        className="rounded-full bg-[#845E7D]/12 dark:bg-[#845E7D]/20 px-2 py-0.5 text-[10px] font-medium text-[#7E5A79] dark:text-[#DFC5DA]"
                        title="Gulir daftar akun untuk melihat semua"
                      >
                        Scroll ↓
                      </span>
                    )}
                    <span className="rounded-full bg-zinc-100 dark:bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                      {accountLoadRanking.length} Akun
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5 flex-1 min-h-0 overflow-y-auto max-h-[215px] pr-1 sw-table-scroll">
                  {accountLoadRanking.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-200 dark:border-white/10 p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                      Belum ada akun terdaftar pada studio ini.
                    </div>
                  ) : (
                    accountLoadRanking.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedTab(item.id)}
                        className="w-full text-left rounded-xl border border-zinc-200/70 dark:border-white/[0.07] bg-white/60 dark:bg-white/[0.025] hover:border-[#845E7D]/50 hover:bg-white/90 dark:hover:bg-white/[0.05] p-3 transition-all group"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#845E7D]/15 text-[10px] font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                              #{item.rank}
                            </span>
                            <span className="text-xs font-semibold text-zinc-900 dark:text-white truncate group-hover:text-[#845E7D] dark:group-hover:text-[#C8A2C0] transition-colors">
                              {item.accountName}
                            </span>
                            <span className="shrink-0 rounded-full bg-zinc-100 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                              {item.platform}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="rounded-full bg-zinc-100 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                              {item.activeOrders} aktif
                            </span>
                            <span className="text-xs font-bold tabular-nums text-zinc-900 dark:text-white">
                              {formatUSD(item.monthlyUsd)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-zinc-200/80 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${item.barPct}%`,
                                backgroundImage:
                                  'linear-gradient(90deg, var(--sw-accent), var(--sw-chart-primary))',
                              }}
                            />
                          </div>
                          <span className="text-[10px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400 w-9 text-right">
                            {item.sharePct.toFixed(0)}%
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-between pt-2.5 shrink-0 border-t border-zinc-200/60 dark:border-white/[0.06] text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>
                    Total Beban Aktif:{' '}
                    <strong className="text-zinc-900 dark:text-white tabular-nums">
                      {summaryKpis.totalActiveOrders} order
                    </strong>
                  </span>
                  <span className="tabular-nums font-semibold text-zinc-800 dark:text-zinc-200">
                    {formatUSD(studioMonthlyUsd)}
                  </span>
                </div>
              </div>
            </section>

            {/* 3. Bottom Card: Compact Scannable Per-Account Order Status Diagram */}
            {perAccountStatusDiagramCard}
          </div>
        )}

        {/* Full-Width Matrix Omzet Table (Visible on Specific Account Tab, or via toggle on All Tab) */}
        {(!isAllView || showAllMatrixEditor) && (
        <section className={`${GLASS_CARD} p-0 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Matrix Omset ({activeMonth})
                </h2>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Auto-Sync Daily Sheet
                </span>
                <Link
                  href="/dashboard/ops/daily"
                  className="text-[11px] font-semibold text-[#6B4666] dark:text-[#DFC5DA] hover:underline"
                >
                  Edit di Daily Sheet &rarr;
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canManageStudioAdmins && (
                  <button
                    type="button"
                    onClick={() => setShowAdminDrawer((prev) => !prev)}
                    className={showAdminDrawer ? 'glass-pill-active' : 'glass-pill'}
                  >
                    + Admin Studio ({assignedWeeklyAdminsList.length})
                  </button>
                )}

                {!isTier4Admin && (
                  <button
                    type="button"
                    onClick={() => setShowAddAccountBar((prev) => !prev)}
                    className="glass-pill-active"
                  >
                    + Tambah Akun &amp; Market
                  </button>
                )}
              </div>
            </div>

            {accountActionError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 border-b border-red-400/40 bg-red-500/12 px-5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                <span className="font-medium">{accountActionError}</span>
                <button
                  type="button"
                  onClick={() => setAccountActionError(null)}
                  className="font-bold opacity-75 hover:opacity-100"
                  aria-label="Tutup pesan error akun"
                >
                  &times;
                </button>
              </div>
            )}

            <datalist id={adminDatalistId}>
              {adminSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>

            {showAdminDrawer && canManageStudioAdmins && (
              <div className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/50 dark:bg-white/[0.03] p-4 space-y-3">
                {adminActionError && (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-3 rounded-xl border border-red-400/40 bg-red-500/12 px-3.5 py-2 text-xs text-red-700 dark:text-red-300"
                  >
                    <span className="font-medium">{adminActionError}</span>
                    <button
                      type="button"
                      onClick={() => setAdminActionError(null)}
                      className="font-bold opacity-75 hover:opacity-100"
                    >
                      &times;
                    </button>
                  </div>
                )}
                {adminActionSuccess && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    <span>{adminActionSuccess}</span>
                    <button
                      type="button"
                      onClick={() => setAdminActionSuccess(null)}
                      className="font-bold opacity-75 hover:opacity-100"
                    >
                      &times;
                    </button>
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleRegisterStudioAdmin(e)}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Nama Admin Studio
                    </label>
                    <input
                      type="text"
                      required
                      disabled={adminActionBusy}
                      placeholder="Nama admin..."
                      value={regAdminName}
                      onChange={(e) => setRegAdminName(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Email Login Admin
                    </label>
                    <input
                      type="email"
                      disabled={adminActionBusy}
                      placeholder="admin@santer.local"
                      value={regAdminEmail}
                      onChange={(e) => setRegAdminEmail(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                      Akun Dikelola
                    </label>
                    <input
                      type="text"
                      disabled={adminActionBusy}
                      placeholder="VGen, Fiverr..."
                      value={regAdminAccounts}
                      onChange={(e) => setRegAdminAccounts(e.target.value)}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={adminActionBusy}
                      className="glass-pill-active w-full disabled:opacity-50"
                    >
                      {adminActionBusy ? 'Menyimpan...' : 'Simpan Admin'}
                    </button>
                  </div>
                </form>

                {assignedWeeklyAdminsList.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {assignedWeeklyAdminsList.map((adm) => (
                      <span
                        key={adm.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-zinc-800/70 px-3 py-1 text-[11px]"
                      >
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {adm.full_name}
                        </span>
                        {adm.email && (
                          <span className="text-zinc-500 dark:text-zinc-400">
                            {adm.email}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={adminActionBusy}
                          onClick={() =>
                            void handleUnassignWeeklyAdmin(adm.id, adm.full_name)
                          }
                          aria-label={`Lepas penugasan ${adm.full_name}`}
                          className="text-zinc-400 hover:text-red-500 font-bold disabled:opacity-40"
                        >
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showAddAccountBar && (
              <form
                onSubmit={(e) => void handleAddAccountSubmit(e)}
                className="grid grid-cols-1 gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-50/80 dark:bg-[#1C1920] p-4 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Nama Akun Toko
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: VGen Baru"
                    value={newAccName}
                    onChange={(e) => setNewAccName(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Admin / Pengelola
                  </label>
                  <input
                    type="text"
                    list={adminDatalistId}
                    placeholder={record.coordinator}
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 text-xs focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                    Platform Market
                  </label>
                  {isCustomMarketMode ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        required
                        placeholder="Custom Market..."
                        value={customMarketInput}
                        onChange={(e) => setCustomMarketInput(e.target.value)}
                        className="w-full rounded-xl border border-[#845E7D]/60 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 font-sans tracking-tight text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setIsCustomMarketMode(false)}
                        className="glass-pill"
                      >
                        &times;
                      </button>
                    </div>
                  ) : (
                    <select
                      value={newMarketPlatform}
                      onChange={(e) => {
                        if (e.target.value === '__CUSTOM__') {
                          setIsCustomMarketMode(true);
                        } else {
                          setNewMarketPlatform(e.target.value);
                        }
                      }}
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-2.5 py-1.5 font-sans tracking-tight text-xs focus:outline-none"
                    >
                      {availableMarkets.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      <option value="__CUSTOM__">+ Custom Market...</option>
                    </select>
                  )}
                </div>

                <div className="flex items-center gap-1.5 sm:col-span-2">
                  <button
                    type="submit"
                    disabled={accountActionBusy}
                    className="glass-pill-active flex-1 disabled:opacity-50"
                  >
                    {accountActionBusy ? 'Menyimpan...' : 'Simpan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddAccountBar(false)}
                    className="glass-pill"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}

            <div className="w-full overflow-x-auto sw-table-scroll -mx-1 px-1 pb-2">
              <table className="w-full min-w-[740px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-100/70 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="px-4 py-3">Akun</th>
                    <th className="px-3 py-3">Market</th>
                    {WEEK_LIST.map((w) => (
                      <th
                        key={w.key}
                        className={`px-3 py-3 text-right ${
                          activeWeek === w.key
                            ? 'bg-[#845E7D]/12 dark:bg-[#845E7D]/20 text-[#6B4666] dark:text-[#E7D4E3] font-bold'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {w.shortLabel}
                      </th>
                    ))}
                    <th className="px-4 py-3 text-right">Total (USD)</th>
                    <th className="px-4 py-3 text-right">Estimasi (IDR)</th>
                    <th className="px-2 py-3 text-center w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                  {visibleAccounts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400"
                      >
                        Belum ada akun marketplace yang ditugaskan untuk{' '}
                        {store.currentViewer.name}.
                      </td>
                    </tr>
                  ) : (
                    (isAllView
                      ? visibleAccounts
                      : [focalAccount].filter((a) => a.id !== '__empty__')
                    ).map((acc) => {
                      const syncedWeeks = displayWeekRevenueByAccountId.get(
                        acc.id
                      ) ?? {
                        w1: acc.w1,
                        w2: acc.w2,
                        w3: acc.w3,
                        w4: acc.w4,
                        monthlyUsd: getAccountMonthlyUsd(acc),
                      };
                      return (
                        <WeeklyAccountRow
                          key={acc.id}
                          acc={acc}
                          syncedWeeks={syncedWeeks}
                          fxRate={fxRate}
                          activeWeek={activeWeek}
                          isFocused={
                            focalAccount.id === acc.id &&
                            effectiveSelectedTab !== 'ALL'
                          }
                          canDelete={!isTier4Admin && record.accounts.length > 1}
                          isAdminLocked={isTier4Admin}
                          availableMarkets={availableMarkets}
                          adminDatalistId={adminDatalistId}
                          onSelectAccount={handleSelectAccount}
                          onMetaChange={handleAccountMetaChange}
                          onCommitAccountMeta={(accId, patch) =>
                            void handleCommitAccountMeta(accId, patch)
                          }
                          onDeleteAccount={(accId) =>
                            void handleDeleteStudioAccount(accId)
                          }
                        />
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t border-zinc-200/80 dark:border-white/15 bg-zinc-900/[0.03] dark:bg-white/[0.04] font-sans tracking-tight text-xs font-semibold">
                    <td
                      colSpan={2}
                      className="px-4 py-3.5 text-zinc-700 dark:text-zinc-200"
                    >
                      {!isAllView
                        ? `Total ${cleanFocalName}`
                        : `Total ${studioId}`}
                    </td>
                    {WEEK_LIST.map((wk) => {
                      const totVal = isAllView
                        ? wk.key === 'w1'
                          ? studioW1
                          : wk.key === 'w2'
                            ? studioW2
                            : wk.key === 'w3'
                              ? studioW3
                              : studioW4
                        : focalWeeks[wk.key];
                      const isActCol = activeWeek === wk.key;
                      return (
                        <td
                          key={`tot-${wk.key}`}
                          className={`px-3 py-3.5 text-right tabular-nums ${
                            isActCol
                              ? 'bg-[#845E7D]/12 dark:bg-[#845E7D]/20 font-bold text-[#6B4666] dark:text-[#E7D4E3]'
                              : 'text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          {formatUSD(totVal)}
                        </td>
                      );
                    })}
                    <td className="px-4 py-3.5 text-right tabular-nums font-bold text-zinc-900 dark:text-white">
                      {formatUSD(isAllView ? studioMonthlyUsd : focalMonthlyUsd)}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-zinc-700 dark:text-zinc-300">
                      {formatIDR(
                        isAllView
                          ? studioMonthlyIdr
                          : usdToIdr(focalMonthlyUsd, fxRate)
                      )}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
        </section>
        )}

        {/* Single-Account Operational Details (Hidden when All Tab is active) */}
        {!isAllView && (
        <div
          className="space-y-6"
          onBlurCapture={(e) => {
            if (
              e.target instanceof HTMLInputElement ||
              e.target instanceof HTMLTextAreaElement ||
              e.target instanceof HTMLSelectElement
            ) {
              void flushPendingSupabaseSync();
            }
          }}
        >
        {isTier4Admin && perAccountStatusDiagramCard}

        {/* Read-Only Auto-Synced Target Summary (Single Source of Truth from Performa Admin) */}
        <section
          data-testid="weekly-account-target-banner"
          className={`${GLASS_CARD} py-3.5 px-5 flex flex-wrap items-center justify-between gap-3`}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                Target Bulanan · {cleanFocalName}:{' '}
                <span className="tabular-nums text-[#6B4666] dark:text-[#DFC5DA]">
                  {formatUSD(resolvedWeeklyTarget.targetUsd)}
                </span>
              </span>
              {resolvedWeeklyTarget.badgeLabel && (
                <span className="rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#6B4666] dark:text-[#DFC5DA]">
                  {resolvedWeeklyTarget.badgeLabel}
                </span>
              )}
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Auto-Sync Performa
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              Realisasi Bulan: {formatUSD(focalMonthlyUsd)} ({weeklyTargetProgressPct}% tercapai · {formatIDR(usdToIdr(resolvedWeeklyTarget.targetUsd, fxRate))})
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-28 h-2 rounded-full bg-zinc-200/80 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#845E7D] dark:bg-[#C8A2C0] transition-all"
                style={{ width: `${Math.min(100, Math.max(0, weeklyTargetProgressPct))}%` }}
              />
            </div>
            {viewerTier <= 3 && (
              <Link
                href="/dashboard/ops/daily"
                className="text-[11px] font-semibold text-[#6B4666] dark:text-[#DFC5DA] hover:underline whitespace-nowrap"
              >
                Atur Target di Daily Sheet &rarr;
              </Link>
            )}
          </div>
        </section>

        {/* Orders Detail (Read-Only Auto-Synced to Selected Week) */}
        <section className={`${GLASS_CARD} p-0 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Orders Detail · {cleanFocalName} ({focalAccount.platform} ·{' '}
                {activeWeek.toUpperCase()})
              </h2>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Auto-Sync Daily Sheet
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Link
                href="/dashboard/ops/daily"
                className="text-[11px] font-semibold text-[#6B4666] dark:text-[#DFC5DA] hover:underline"
              >
                Edit di Daily Sheet &rarr;
              </Link>
              <span className="font-sans tracking-tight text-xs text-zinc-500 dark:text-zinc-400">
                {totalOrdersCount} Orders
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-zinc-200/60 dark:divide-white/[0.06] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Donut */}
            <div className="flex flex-col justify-between p-4 sm:p-5 lg:col-span-4 min-w-0">
              <div className="my-2 flex flex-col sm:flex-row items-center gap-4">
                <div className="relative h-32 w-32 shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={donutData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={40}
                        outerRadius={58}
                        stroke="transparent"
                        isAnimationActive={false}
                      >
                        {donutData.map((entry, index) => (
                          <Cell
                            key={entry.name}
                            fill={DONUT_COLORS[index % DONUT_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-strong)',
                          borderRadius: '12px',
                          fontSize: '12px',
                          color: 'var(--ink-primary)',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-sans tracking-tight text-lg font-bold tabular-nums text-zinc-900 dark:text-white">
                      {totalOrdersCount}
                    </span>
                    <span className="text-[10px] text-zinc-400">Orders</span>
                  </div>
                </div>

                <div className="flex-1 space-y-1.5 w-full">
                  <div className="flex items-center justify-between rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                      <span className="h-2 w-2 rounded-full bg-[#845E7D]" />
                      In Progress
                    </span>
                    <span className="font-sans tracking-tight text-xs font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                      {inProgressCount}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                      <span className="h-2 w-2 rounded-full bg-[#D49A5A]" />
                      In Revision
                    </span>
                    <span className="font-sans tracking-tight text-xs font-bold tabular-nums text-[#967052] dark:text-[#D4B499]">
                      {inRevisionCount}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                      <span className="h-2 w-2 rounded-full bg-slate-400" />
                      Waitlist
                    </span>
                    <span className="font-sans tracking-tight text-xs font-bold tabular-nums text-zinc-600 dark:text-zinc-300">
                      {waitlistCount}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                      <span className="h-2 w-2 rounded-full bg-[#5E9E7E]" />
                      Delivered
                    </span>
                    <span className="font-sans tracking-tight text-xs font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                      {deliveredCount}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Active Slots (Read-Only Itemized Daily Sheet Breakdown) */}
            <div className="flex flex-col justify-between p-5 lg:col-span-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Active Order Slots
                  </span>
                  <span className="font-sans tracking-tight text-xs font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                    {totalActiveSlots} Slots
                  </span>
                </div>

                {focalWeekActivity.activeOrderSlots.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3 py-4 text-center text-xs text-zinc-400">
                    Tidak ada order aktif di {activeWeek.toUpperCase()}.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {focalWeekActivity.activeOrderSlots.items.map((slot) => (
                      <span
                        key={slot.label}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/75 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-100"
                      >
                        <span className="font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                          {slot.count}&times;
                        </span>
                        <span>{slot.label}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <p className="mt-3 text-[11px] text-zinc-400">
                Terhitung otomatis dari order belum Done + Place Order di Daily
                Sheet.
              </p>
            </div>

            {/* Financial Summary (Read-Only Auto-Synced to Selected Week) */}
            <div className="flex flex-col justify-between p-5 lg:col-span-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Real Earn ({activeWeek.toUpperCase()})
                </span>
                <div className="text-right">
                  <span className="font-sans tracking-tight font-bold text-zinc-900 dark:text-white">
                    {formatUSD(focalRealEarnUsd)}
                  </span>
                  <span className="block text-[10.5px] text-zinc-400 tabular-nums">
                    MTD: {formatUSD(focalMonthlyUsd)} &middot; &asymp;{' '}
                    {formatIDR(focalRealEarnIdr)}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-600 dark:text-zinc-300">
                    Potensi Queue
                  </span>
                  <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                    Queue: {focalWeekActivity.queueCount}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans tracking-tight text-sm font-bold tabular-nums text-zinc-900 dark:text-white">
                    {formatUSD(focalPotentialUsd)}
                  </span>
                  <span className="font-sans tracking-tight text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    &asymp; {formatIDR(focalPotentialIdr)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-zinc-200/60 dark:border-white/[0.06] pt-2.5 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Projected Total
                </span>
                <span className="font-sans tracking-tight font-bold text-zinc-900 dark:text-white tabular-nums">
                  {formatUSD(focalProjectedTotalUsd)} (
                  {formatIDR(focalProjectedTotalIdr)})
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Last 7 Days Activity (Read-Only Scoped to Selected Week + Per-Week Editable Catatan Admin) */}
        <section className={`${GLASS_CARD} p-0 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-zinc-200/60 dark:border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Last 7 Days Activity · {cleanFocalName} (
                {activeWeek.toUpperCase()})
              </h2>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Auto-Sync Daily Sheet
              </span>
            </div>
            <Link
              href="/dashboard/ops/daily"
              className="text-[11px] font-semibold text-[#6B4666] dark:text-[#DFC5DA] hover:underline"
            >
              Edit di Daily Sheet &rarr;
            </Link>
          </div>

          <div className="grid grid-cols-1 divide-y divide-zinc-200/60 dark:divide-white/[0.06] md:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="space-y-3 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  New Chat
                </span>
                <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 font-sans tracking-tight text-xs font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                  {focalWeekActivity.newChat.count}
                </span>
              </div>
              {focalWeekActivity.newChat.items.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Belum ada prospek chat di {activeWeek.toUpperCase()}.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {focalWeekActivity.newChat.items.map((item) => (
                    <span
                      key={item.label}
                      className="rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-2.5 py-1 text-xs"
                    >
                      <strong className="tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                        {item.count}
                      </strong>{' '}
                      &ndash; {item.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  New Order
                </span>
                <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 font-sans tracking-tight text-xs font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                  {focalWeekActivity.newOrder.count}
                </span>
              </div>
              {focalWeekActivity.newOrder.items.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Belum ada Place Order di {activeWeek.toUpperCase()}.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {focalWeekActivity.newOrder.items.map((item) => (
                    <span
                      key={item.label}
                      className="rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-2.5 py-1 text-xs"
                    >
                      <strong className="tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                        {item.count}
                      </strong>{' '}
                      &ndash; {item.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  New Payment
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 font-sans tracking-tight text-xs font-bold tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                    {focalWeekActivity.newPayment.count}
                  </span>
                  <span className="text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatUSD(focalWeekActivity.newPayment.totalUsd)}
                  </span>
                </div>
              </div>
              {focalWeekActivity.newPayment.items.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Belum ada DP/Partial payment di {activeWeek.toUpperCase()}.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {focalWeekActivity.newPayment.items.map((item) => (
                    <span
                      key={item.label}
                      className="rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-2.5 py-1 text-xs"
                    >
                      <strong className="tabular-nums text-[#845E7D] dark:text-[#C8A2C0]">
                        {item.count}
                      </strong>{' '}
                      &ndash; {item.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Completed
                </span>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-sans tracking-tight text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {focalWeekActivity.completed.count}
                </span>
              </div>

              <div className="space-y-2 rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    Earn (USD)
                  </span>
                  <span className="font-sans tracking-tight font-bold tabular-nums text-zinc-900 dark:text-white">
                    {formatUSD(focalWeekActivity.completed.earnUsd)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-zinc-200/60 dark:border-white/[0.06] pt-2 text-xs">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    Tip (USD)
                  </span>
                  <span className="font-sans tracking-tight font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatUSD(focalWeekActivity.completed.tipUsd)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-zinc-200/60 dark:border-white/[0.06] px-5 py-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                Catatan Admin ({cleanFocalName} · {activeWeek.toUpperCase()})
              </span>
              <span className="font-sans tracking-tight text-xs text-zinc-400">
                {currentWeekAdminNotes.length} notes
              </span>
            </div>

            <div className="space-y-1.5">
              {currentWeekAdminNotes.map((note, idx) => (
                <div
                  key={`${activeWeek}-${idx}`}
                  className="flex items-center gap-2 rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] px-3 py-1.5"
                >
                  <span className="font-sans tracking-tight text-xs font-semibold text-zinc-400">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    disabled={isPeriodLockedForCurrentUser}
                    value={note}
                    onChange={(e) => handleUpdateAdminNote(idx, e.target.value)}
                    className="flex-1 bg-transparent text-xs focus:outline-none disabled:opacity-60"
                  />
                  {!isPeriodLockedForCurrentUser && (
                    <button
                      type="button"
                      onClick={() => handleRemoveAdminNote(idx)}
                      className="text-zinc-400 hover:text-red-600"
                    >
                      &times;
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddAdminNote} className="flex gap-2">
              <input
                type="text"
                disabled={isPeriodLockedForCurrentUser}
                value={newAdminNote}
                onChange={(e) => setNewAdminNote(e.target.value)}
                placeholder={`Tambah catatan admin ${activeWeek.toUpperCase()}...`}
                className="h-8 flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/5 px-3 text-xs focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isPeriodLockedForCurrentUser}
                className="glass-pill-active disabled:opacity-50"
              >
                + Catatan
              </button>
            </form>
          </div>
        </section>

        {/* Renstra / KPI Board (Editable & Reorderable Pillars & Cards per Akun) */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Renstra / KPI · {cleanFocalName}
              </h2>
              <span className="rounded-full bg-zinc-900/5 dark:bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                {kpiPillars.reduce(
                  (sum, p) => sum + p.cards.filter((c) => c.completed).length,
                  0
                )}
                /{kpiPillars.reduce((sum, p) => sum + p.cards.length, 0)}{' '}
                Tercapai · {kpiPillars.length} Pilar
              </span>
              {isPeriodLockedForCurrentUser && (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Periode Terkunci (Read-only)
                </span>
              )}
            </div>

            {canEditKpiBoard && (
              <div className="flex items-center gap-2">
                {showAddPillarForm ? (
                  <form
                    onSubmit={handleAddPillarSubmit}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={newPillarTitle}
                      onChange={(e) => setNewPillarTitle(e.target.value)}
                      placeholder="Nama pilar baru (mis. Partnership)..."
                      className="h-8 w-52 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/5 px-2.5 text-xs focus:outline-none focus:border-[#845E7D]"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-[#845E7D] text-white hover:bg-[#9B7093] px-3 py-1.5 text-xs font-semibold transition-colors"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddPillarForm(false);
                        setNewPillarTitle('');
                      }}
                      className="rounded-xl bg-zinc-200/70 dark:bg-zinc-700/70 px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-200"
                    >
                      Batal
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddPillarForm(true)}
                    className="glass-pill-active text-xs"
                  >
                    + Tambah Pilar
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Delete Pillar Confirmation Bar (when pillar still contains cards) */}
          {pendingDeletePillarId &&
            (() => {
              const targetPillar = kpiPillars.find(
                (p) => p.id === pendingDeletePillarId
              );
              if (!targetPillar) return null;
              const otherPillars = kpiPillars.filter(
                (p) => p.id !== targetPillar.id
              );
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-semibold text-red-700 dark:text-red-300">
                      Hapus pilar &ldquo;{targetPillar.title}&rdquo; (
                      {targetPillar.cards.length} card)?
                    </p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                      Pilih apakah card di dalamnya ingin dipindahkan ke pilar
                      lain atau ikut dihapus.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {otherPillars.length > 0 && (
                      <select
                        value={deletePillarMoveTargetId}
                        onChange={(e) =>
                          setDeletePillarMoveTargetId(e.target.value)
                        }
                        className="h-8 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 text-xs text-zinc-800 dark:text-zinc-100"
                      >
                        <option value="">Hapus beserta semua card</option>
                        {otherPillars.map((op) => (
                          <option key={op.id} value={op.id}>
                            Pindahkan card ke: {op.title}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={handleConfirmDeletePillar}
                      className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                    >
                      Konfirmasi Hapus
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingDeletePillarId(null);
                        setDeletePillarMoveTargetId('');
                      }}
                      className="rounded-xl bg-zinc-200/80 dark:bg-white/10 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              );
            })()}

          {kpiPillars.length === 0 ? (
            <div className={`${GLASS_CARD} text-center py-8 space-y-2`}>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Belum ada pilar Renstra / KPI untuk akun {cleanFocalName}.
              </p>
              {canEditKpiBoard && (
                <button
                  type="button"
                  onClick={() => setShowAddPillarForm(true)}
                  className="glass-pill-active text-xs"
                >
                  + Tambah Pilar Pertama
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {kpiPillars.map((pillar, pillarIdx) => {
                const completedCount = pillar.cards.filter(
                  (c) => c.completed
                ).length;
                const draft = newKpiInputs[pillar.id] ?? {
                  title: '',
                  metric: '',
                };
                const isEditingPillar = editingPillarId === pillar.id;
                const isPillarDropTarget =
                  (dragOverPillarId === pillar.id &&
                    draggingPillarId &&
                    draggingPillarId !== pillar.id) ||
                  (dragOverCardTargetPillarId === pillar.id &&
                    draggingCard &&
                    draggingCard.pillarId !== pillar.id);

                return (
                  <div
                    key={pillar.id}
                    draggable={
                      canEditKpiBoard && !isEditingPillar && !draggingCard
                    }
                    onDragStart={(e) => {
                      if (!canEditKpiBoard || draggingCard) return;
                      setDraggingPillarId(pillar.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData(
                        'text/plain',
                        `pillar:${pillar.id}`
                      );
                    }}
                    onDragOver={(e) => {
                      if (!canEditKpiBoard) return;
                      e.preventDefault();
                      if (draggingCard) {
                        setDragOverCardTargetPillarId(pillar.id);
                      } else if (
                        draggingPillarId &&
                        draggingPillarId !== pillar.id
                      ) {
                        setDragOverPillarId(pillar.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverPillarId === pillar.id) {
                        setDragOverPillarId(null);
                      }
                      if (dragOverCardTargetPillarId === pillar.id) {
                        setDragOverCardTargetPillarId(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!canEditKpiBoard) return;
                      if (draggingCard) {
                        if (draggingCard.pillarId !== pillar.id) {
                          handleMoveKpiCardToPillar(
                            draggingCard.pillarId,
                            draggingCard.cardId,
                            pillar.id
                          );
                        }
                        setDraggingCard(null);
                        setDragOverCardTargetPillarId(null);
                        return;
                      }
                      if (draggingPillarId && draggingPillarId !== pillar.id) {
                        const fromIdx = kpiPillars.findIndex(
                          (p) => p.id === draggingPillarId
                        );
                        if (fromIdx >= 0) {
                          handleReorderPillar(fromIdx, pillarIdx);
                        }
                      }
                      setDraggingPillarId(null);
                      setDragOverPillarId(null);
                    }}
                    onDragEnd={() => {
                      setDraggingPillarId(null);
                      setDragOverPillarId(null);
                      setDraggingCard(null);
                      setDragOverCardTargetPillarId(null);
                    }}
                    className={`${GLASS_CARD} flex flex-col justify-between space-y-4 transition-all ${
                      isPillarDropTarget
                        ? 'ring-2 ring-[#845E7D] bg-[#845E7D]/[0.05]'
                        : ''
                    } ${draggingPillarId === pillar.id ? 'opacity-60' : ''}`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-1.5 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
                        {isEditingPillar ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleCommitRenamePillar(pillar.id);
                            }}
                            className="flex flex-1 items-center gap-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingPillarTitle}
                              onChange={(e) =>
                                setEditingPillarTitle(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingPillarId(null);
                                  setEditingPillarTitle('');
                                }
                              }}
                              className="h-7 flex-1 min-w-0 rounded-lg border border-[#845E7D]/50 bg-white dark:bg-[#161419] px-2 text-xs font-semibold text-zinc-900 dark:text-white focus:outline-none"
                            />
                            <button
                              type="submit"
                              title="Simpan nama pilar"
                              className="rounded-lg bg-[#845E7D] text-white px-2 py-1 text-[10px] font-semibold"
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              title="Batal"
                              onClick={() => {
                                setEditingPillarId(null);
                                setEditingPillarTitle('');
                              }}
                              className="rounded-lg bg-zinc-200/70 dark:bg-white/10 px-1.5 py-1 text-[10px] text-zinc-600 dark:text-zinc-300"
                            >
                              &times;
                            </button>
                          </form>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5 min-w-0">
                              {canEditKpiBoard && (
                                <span
                                  title="Tarik untuk urutkan pilar"
                                  className="cursor-grab select-none text-[11px] text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                                >
                                  ⋮⋮
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={!canEditKpiBoard}
                                onClick={() => handleStartRenamePillar(pillar)}
                                title={
                                  canEditKpiBoard
                                    ? 'Klik untuk ubah nama pilar'
                                    : pillar.title
                                }
                                className="truncate text-left text-sm font-semibold text-zinc-900 dark:text-white hover:text-[#845E7D] dark:hover:text-[#DFC5DA] transition-colors disabled:pointer-events-none"
                              >
                                {pillar.title}
                              </button>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <span className="rounded-full bg-zinc-900/5 dark:bg-white/10 px-2 py-0.5 font-sans tracking-tight text-[11px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                                {completedCount}/{pillar.cards.length}
                              </span>
                              {canEditKpiBoard && (
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={pillarIdx === 0}
                                    onClick={() =>
                                      handleReorderPillar(
                                        pillarIdx,
                                        pillarIdx - 1
                                      )
                                    }
                                    title="Geser pilar ke kiri"
                                    className="h-5 w-5 rounded-md text-[10px] text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                  >
                                    ←
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      pillarIdx === kpiPillars.length - 1
                                    }
                                    onClick={() =>
                                      handleReorderPillar(
                                        pillarIdx,
                                        pillarIdx + 1
                                      )
                                    }
                                    title="Geser pilar ke kanan"
                                    className="h-5 w-5 rounded-md text-[10px] text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                  >
                                    →
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStartRenamePillar(pillar)
                                    }
                                    title="Edit nama pilar"
                                    className="h-5 w-5 rounded-md text-[10px] text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-[#845E7D] dark:hover:text-[#DFC5DA]"
                                  >
                                    ✎
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRequestDeletePillar(pillar)
                                    }
                                    title="Hapus pilar"
                                    className="h-5 w-5 rounded-md text-xs text-zinc-400 hover:bg-red-500/10 hover:text-red-600"
                                  >
                                    &times;
                                  </button>
                                </div>
                              )}
                            </div>
                          </>
                        )}
                      </div>

                      <div className="space-y-2 min-h-[48px]">
                        {pillar.cards.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3 py-4 text-center text-[11px] text-zinc-400">
                            {canEditKpiBoard
                              ? 'Tarik card ke sini atau tambah KPI baru'
                              : 'Belum ada KPI pada pilar ini'}
                          </div>
                        ) : (
                          pillar.cards.map((item, cardIdx) => {
                            const isEditingThisCard =
                              editingCardKey?.pillarId === pillar.id &&
                              editingCardKey?.cardId === item.id;
                            return (
                              <div
                                key={item.id}
                                draggable={canEditKpiBoard && !isEditingThisCard}
                                onDragStart={(e) => {
                                  if (!canEditKpiBoard || isEditingThisCard)
                                    return;
                                  e.stopPropagation();
                                  setDraggingCard({
                                    pillarId: pillar.id,
                                    cardId: item.id,
                                  });
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData(
                                    'text/plain',
                                    `card:${pillar.id}:${item.id}`
                                  );
                                }}
                                onDragEnd={(e) => {
                                  e.stopPropagation();
                                  setDraggingCard(null);
                                  setDragOverCardTargetPillarId(null);
                                }}
                                className={`group rounded-xl border border-white/75 dark:border-white/10 bg-white/55 dark:bg-white/[0.04] p-2.5 transition-all ${
                                  draggingCard?.cardId === item.id
                                    ? 'opacity-50 ring-1 ring-[#845E7D]'
                                    : ''
                                }`}
                              >
                                {isEditingThisCard ? (
                                  <form
                                    onSubmit={handleSaveEditKpiCard}
                                    className="space-y-1.5"
                                  >
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingCardTitle}
                                      onChange={(e) =>
                                        setEditingCardTitle(e.target.value)
                                      }
                                      placeholder="Judul KPI / Card..."
                                      className="h-7 w-full rounded-lg border border-[#845E7D]/50 bg-white dark:bg-[#161419] px-2 text-xs text-zinc-900 dark:text-white focus:outline-none"
                                    />
                                    <input
                                      type="text"
                                      value={editingCardMetric}
                                      onChange={(e) =>
                                        setEditingCardMetric(e.target.value)
                                      }
                                      placeholder="Target / Catatan..."
                                      className="h-7 w-full rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 text-[11px] text-zinc-700 dark:text-zinc-200 focus:outline-none"
                                    />
                                    <div className="flex justify-end gap-1.5 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() => setEditingCardKey(null)}
                                        className="rounded-lg bg-zinc-200/70 dark:bg-white/10 px-2.5 py-1 text-[10px] font-medium text-zinc-600 dark:text-zinc-300"
                                      >
                                        Batal
                                      </button>
                                      <button
                                        type="submit"
                                        className="rounded-lg bg-[#845E7D] text-white hover:bg-[#9B7093] px-2.5 py-1 text-[10px] font-semibold"
                                      >
                                        Simpan
                                      </button>
                                    </div>
                                  </form>
                                ) : (
                                  <div className="space-y-2">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-start gap-2.5 min-w-0">
                                        <button
                                          type="button"
                                          disabled={!canEditKpiBoard}
                                          onClick={() =>
                                            handleToggleKpiItem(
                                              pillar.id,
                                              item.id
                                            )
                                          }
                                          className={`mt-0.5 h-5 w-5 shrink-0 rounded-md font-sans tracking-tight text-[11px] font-bold flex items-center justify-center transition-colors disabled:opacity-60 ${
                                            item.completed
                                              ? 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100'
                                              : 'border border-zinc-300 dark:border-white/20 bg-white/70 dark:bg-transparent text-transparent hover:text-zinc-400'
                                          }`}
                                        >
                                          ✓
                                        </button>
                                        <div className="space-y-0.5 min-w-0">
                                          <p
                                            className={`text-xs font-medium leading-snug break-words ${
                                              item.completed
                                                ? 'text-zinc-900 dark:text-white'
                                                : 'text-zinc-600 dark:text-zinc-300'
                                            }`}
                                          >
                                            {item.title}
                                          </p>
                                          {item.targetMetric && (
                                            <p className="font-sans tracking-tight text-[10px] text-zinc-400 break-words">
                                              {item.targetMetric}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      {canEditKpiBoard && (
                                        <button
                                          type="button"
                                          title="Hapus card"
                                          onClick={() =>
                                            handleRemoveKpiItem(
                                              pillar.id,
                                              item.id
                                            )
                                          }
                                          className="text-zinc-400 opacity-60 transition-opacity hover:text-red-600 group-hover:opacity-100 shrink-0"
                                        >
                                          &times;
                                        </button>
                                      )}
                                    </div>

                                    {canEditKpiBoard && (
                                      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-zinc-200/40 dark:border-white/[0.05] pt-1.5 text-[10px]">
                                        <div className="flex items-center gap-0.5">
                                          <button
                                            type="button"
                                            title="Edit card"
                                            onClick={() =>
                                              handleStartEditKpiCard(
                                                pillar.id,
                                                item
                                              )
                                            }
                                            className="rounded px-1.5 py-0.5 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-[#845E7D] dark:hover:text-[#DFC5DA]"
                                          >
                                            ✎ Edit
                                          </button>
                                          <button
                                            type="button"
                                            disabled={cardIdx === 0}
                                            title="Naikkan urutan"
                                            onClick={() =>
                                              handleReorderKpiCard(
                                                pillar.id,
                                                cardIdx,
                                                cardIdx - 1
                                              )
                                            }
                                            className="h-5 w-5 rounded text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                          >
                                            ↑
                                          </button>
                                          <button
                                            type="button"
                                            disabled={
                                              cardIdx ===
                                              pillar.cards.length - 1
                                            }
                                            title="Turunkan urutan"
                                            onClick={() =>
                                              handleReorderKpiCard(
                                                pillar.id,
                                                cardIdx,
                                                cardIdx + 1
                                              )
                                            }
                                            className="h-5 w-5 rounded text-zinc-400 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-800 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none"
                                          >
                                            ↓
                                          </button>
                                        </div>

                                        {kpiPillars.length > 1 && (
                                          <select
                                            aria-label="Pindah pilar"
                                            title="Pindahkan card ke pilar lain"
                                            value={pillar.id}
                                            onChange={(e) => {
                                              if (e.target.value !== pillar.id) {
                                                handleMoveKpiCardToPillar(
                                                  pillar.id,
                                                  item.id,
                                                  e.target.value
                                                );
                                              }
                                            }}
                                            className="max-w-[105px] truncate rounded-md border border-zinc-200/70 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300 focus:outline-none"
                                          >
                                            {kpiPillars.map((targetP) => (
                                              <option
                                                key={targetP.id}
                                                value={targetP.id}
                                              >
                                                {targetP.id === pillar.id
                                                  ? `↦ ${targetP.title}`
                                                  : `Pindah → ${targetP.title}`}
                                              </option>
                                            ))}
                                          </select>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {canEditKpiBoard && (
                      <form
                        onSubmit={(e) => handleAddKpiItem(pillar.id, e)}
                        className="space-y-1.5 border-t border-zinc-200/60 dark:border-white/[0.06] pt-2.5"
                      >
                        <input
                          type="text"
                          value={draft.title}
                          onChange={(e) =>
                            setNewKpiInputs((prev) => ({
                              ...prev,
                              [pillar.id]: {
                                ...(prev[pillar.id] ?? {
                                  title: '',
                                  metric: '',
                                }),
                                title: e.target.value,
                              },
                            }))
                          }
                          placeholder={`+ Tambah Card / KPI ${pillar.title}...`}
                          className="h-7 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/5 px-2.5 text-[11px] focus:outline-none"
                        />
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={draft.metric}
                            onChange={(e) =>
                              setNewKpiInputs((prev) => ({
                                ...prev,
                                [pillar.id]: {
                                  ...(prev[pillar.id] ?? {
                                    title: '',
                                    metric: '',
                                  }),
                                  metric: e.target.value,
                                },
                              }))
                            }
                            placeholder="Target / catatan"
                            className="h-7 flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/5 px-2.5 font-sans tracking-tight text-[11px] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-xl bg-[#845E7D] text-white hover:bg-[#9B7093] dark:text-zinc-100 px-3 text-[11px] font-semibold"
                          >
                            + Card
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        </div>
        )}
      </div>
    </div>
  );
}
