'use client';

import {
  isMonthlyGateActiveForPeriod,
  isPathAllowedForCoordinatorGate,
  type MonthlyGateDecision,
} from '@/lib/monthly-gate';
import {
  formatPeriodKeyToIndonesianLabel,
  getCurrentWibPeriodKey,
} from '@/lib/period-utils';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  formatEcosystemUnitSummary,
  formatIDR,
  formatUSD,
  getDefaultRouteForViewer,
  getManifestSubmissionKey,
  getSafeStudioMonthlyRecord,
  getStudioSwitcherUsd,
  getStudioVerifiedEquity,
  getViewerDisplayRole,
  resetWorkspaceAuthForSignOut,
  STUDIO_SHORT_NAMES,
  STUDIO_SLUG_LIST,
  STUDIO_SLUG_TO_ID,
  STUDIO_UNIT_TYPES,
  useWorkspaceStore,
  useWorkspaceSyncStatus,
  type StudioScopeSlug,
  type StudioSlug,
} from '@/lib/workspace-store';
import {
  clearBrowserAuthUserCache,
  createClient,
  getCachedBrowserAuthUser,
} from '@/lib/supabase/client';
import {
  clearAuthenticatedUserCache,
  isSupabaseConfigured,
} from '@/lib/supabase/live-sync';
import { isRouteVisibleByModuleConfig } from '@/lib/module-visibility';
import {
  isUserBlockedByMaintenance,
  normalizeMaintenanceBlurPx,
  sanitizeMaintenanceBackgroundGifUrl,
} from '@/lib/maintenance-mode';
import {
  canTier4UseInvoiceOnlyMode,
  isTier4InvoiceOnlyMode,
} from '@/lib/ltk-invoice-utils';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import {
  prewarmRouteData,
  resetRoutePrewarmCache,
} from '@/lib/route-prewarm';
import { normalizePayrollStudioKey } from '@/lib/payroll-database';
import { isSessionExpiredByWeeklyReset } from '@/lib/auth/session-guard';
import {
  filterActiveStudios,
  getActiveStudioIds,
  isUserHeldByArchivedStudio,
} from '@/lib/studio-archive-guard';
import { resolveStudioDisplayProfile } from '@/lib/overview-sync-utils';
import { useTheme } from '@/components/theme-provider';
import { IdleSessionGuard } from '@/components/idle-session-guard';
import DashboardMobileNav from '@/components/dashboard-mobile-nav';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { PwaInstallButton } from '@/components/pwa/pwa-register';
import {
  DynamicIslandToolbar,
  OPEN_COMMAND_PALETTE_EVENT,
} from '@/components/dynamic-island-toolbar';
import { ThemeCustomizerModal } from '@/components/theme-customizer-modal';
import { BrandMark } from '@/components/brand-mark';
import {
  applyUserThemeToDocument,
  DEFAULT_USER_THEME_CONFIG,
  loadUserThemeConfig,
  resolveThemeCssVariables,
  saveUserThemeConfig,
  type UserThemeConfig,
} from '@/lib/theme-presets';

interface NavGroupItem {
  label: string;
  href: string;
  badge?: string;
  icon: NavIconName;
}

interface NavGroup {
  id: string;
  title: string;
  items: NavGroupItem[];
}

type NavIconName =
  | 'trophy'
  | 'grid'
  | 'megaphone'
  | 'daily'
  | 'target'
  | 'clipboard'
  | 'book'
  | 'users'
  | 'shield'
  | 'trending'
  | 'monthly'
  | 'weekly'
  | 'calendar'
  | 'receipt'
  | 'home'
  | 'package'
  | 'download'
  | 'lock';

function NavIcon({
  name,
  className = 'h-4 w-4',
}: {
  name: NavIconName;
  className?: string;
}) {
  const props = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (name) {
    case 'trophy':
      return (
        <svg {...props}>
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      );
    case 'grid':
      return (
        <svg {...props}>
          <rect width="7" height="7" x="3" y="3" rx="1.5" />
          <rect width="7" height="7" x="14" y="3" rx="1.5" />
          <rect width="7" height="7" x="14" y="14" rx="1.5" />
          <rect width="7" height="7" x="3" y="14" rx="1.5" />
        </svg>
      );
    case 'daily':
      return (
        <svg {...props}>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M3 9h18" />
          <path d="M9 21V9" />
        </svg>
      );
    case 'target':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" />
        </svg>
      );
    case 'book':
      return (
        <svg {...props}>
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
      );
    case 'users':
      return (
        <svg {...props}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case 'trending':
      return (
        <svg {...props}>
          <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
          <polyline points="16 7 22 7 22 13" />
        </svg>
      );
    case 'monthly':
      return (
        <svg {...props}>
          <path d="M3 3v18h18" />
          <rect width="4" height="7" x="7" y="10" rx="1" />
          <rect width="4" height="12" x="15" y="5" rx="1" />
        </svg>
      );
    case 'weekly':
      return (
        <svg {...props}>
          <path d="M3 3v18h18" />
          <path d="M7 14v3" />
          <path d="M11 10v7" />
          <path d="M15 12v5" />
          <path d="M19 7v10" />
        </svg>
      );
    case 'calendar':
      return (
        <svg {...props}>
          <rect width="18" height="18" x="3" y="4" rx="2" />
          <path d="M16 2v4" />
          <path d="M8 2v4" />
          <path d="M3 10h18" />
        </svg>
      );
    case 'receipt':
      return (
        <svg {...props}>
          <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
          <path d="M8 7h8" />
          <path d="M8 11h8" />
          <path d="M8 15h5" />
        </svg>
      );
    case 'home':
      return (
        <svg {...props}>
          <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
      );
    case 'package':
      return (
        <svg {...props}>
          <path d="m7.5 4.27 9 5.15" />
          <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
          <path d="m3.3 7 8.7 5 8.7-5" />
          <path d="M12 22V12" />
        </svg>
      );
    case 'download':
      return (
        <svg {...props}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...props}>
          <rect width="18" height="11" x="3" y="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      );
    case 'clipboard':
      return (
        <svg {...props}>
          <rect width="8" height="4" x="8" y="2" rx="1" />
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          <path d="M9 12h6" />
          <path d="M9 16h4" />
        </svg>
      );
    case 'megaphone':
      return (
        <svg {...props}>
          <path d="m3 11 18-5v12L3 13v-2Z" />
          <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
        </svg>
      );
  }
}

const SIDEBAR_GROUPS: readonly NavGroup[] = [
  {
    id: 'group-executive',
    title: 'Executive',
    items: [
      { label: 'Leaderboard', href: '/dashboard/leaderboard', icon: 'trophy' },
      { label: 'Overview', href: '/dashboard/overview', icon: 'grid' },
    ],
  },
  {
    id: 'group-operations',
    title: 'Operations',
    items: [
      { label: 'Info & Dokumen', href: '/dashboard/ops/hub', badge: 'HUB', icon: 'megaphone' },
      { label: 'Daily Sheet', href: '/dashboard/ops/daily', badge: 'DAILY', icon: 'daily' },
      { label: 'Weekly Report', href: '/dashboard/finance/weekly', icon: 'weekly' },
      { label: 'Monthly Report', href: '/dashboard/finance/monthly', icon: 'monthly' },
      { label: 'Renstra', href: '/dashboard/ops/renstra', icon: 'target' },
      { label: 'Manifest', href: '/dashboard/ops/manifest', badge: 'TGL 1', icon: 'clipboard' },
      { label: 'SOP & Aturan Studio', href: '/dashboard/ops/sop', icon: 'book' },
      { label: 'HR & Database', href: '/dashboard/ops/hr', icon: 'users' },
    ],
  },
  {
    id: 'group-finance',
    title: 'Finance',
    items: [
      {
        label: 'Posisi Kas & Ekuitas',
        href: '/dashboard/finance/equity',
        badge: 'PROOF',
        icon: 'shield',
      },
      { label: 'Financial Forecasting', href: '/dashboard/finance', icon: 'trending' },
      { label: 'Kalender Pembayaran', href: '/dashboard/finance/calendar', icon: 'calendar' },
      { label: 'Mutasi Gaji & Invoice', href: '/dashboard/finance/payslip', icon: 'receipt' },
    ],
  },
  {
    id: 'group-rumah-usaha',
    title: 'Rumah Usaha',
    items: [
      { label: 'Financial Rumah Tangga', href: '/dashboard/rumah-usaha/santer', icon: 'home' },
      { label: 'Inventaris Studio', href: '/dashboard/finance/inventory', icon: 'package' },
    ],
  },
  {
    id: 'group-system',
    title: 'System',
    items: [
      { label: 'General Report Download', href: '/dashboard/reports', icon: 'download' },
      { label: 'Super Admin', href: '/dashboard/admin', badge: 'ROOT', icon: 'lock' },
    ],
  },
] as const;

const FLAT_NAV_LOOKUP: Record<string, { groupTitle: string; label: string }> = {
  '/dashboard': { groupTitle: 'Executive', label: 'Overview' },
  '/dashboard/overview': { groupTitle: 'Executive', label: 'Overview' },
  '/dashboard/leaderboard': { groupTitle: 'Executive', label: 'Leaderboard' },
  '/dashboard/ops/hub': { groupTitle: 'Operations', label: 'Info & Dokumen' },
  '/dashboard/ops/daily': { groupTitle: 'Operations', label: 'Daily Sheet' },
  '/dashboard/finance/weekly': { groupTitle: 'Operations', label: 'Weekly Report' },
  '/dashboard/finance/monthly': { groupTitle: 'Operations', label: 'Monthly Report' },
  '/dashboard/rnd': { groupTitle: 'Operations', label: 'Renstra' },
  '/dashboard/ops/renstra': { groupTitle: 'Operations', label: 'Renstra' },
  '/dashboard/manifest': { groupTitle: 'Operations', label: 'Manifest' },
  '/dashboard/ops/manifest': { groupTitle: 'Operations', label: 'Manifest' },
  '/dashboard/ops/sop': { groupTitle: 'Operations', label: 'SOP & Aturan Studio' },
  '/dashboard/hr': { groupTitle: 'Operations', label: 'HR & Database' },
  '/dashboard/ops/hr': { groupTitle: 'Operations', label: 'HR & Database' },
  '/dashboard/finance/equity': { groupTitle: 'Finance', label: 'Posisi Kas & Ekuitas' },
  '/dashboard/finance': { groupTitle: 'Finance', label: 'Financial Forecasting' },
  '/dashboard/finance/calendar': { groupTitle: 'Finance', label: 'Kalender Pembayaran' },
  '/dashboard/finance/payslip': { groupTitle: 'Finance', label: 'Mutasi Gaji & Invoice' },
  '/dashboard/finance/household': { groupTitle: 'Rumah Usaha', label: 'Financial Rumah Tangga' },
  '/dashboard/finance/inventory': { groupTitle: 'Rumah Usaha', label: 'Inventaris Studio' },
  '/dashboard/rumah-usaha/santer': { groupTitle: 'Rumah Usaha', label: 'Financial Rumah Tangga' },
  '/dashboard/reports': { groupTitle: 'System', label: 'General Report Download' },
  '/dashboard/admin': { groupTitle: 'System', label: 'Super Admin' },
};

// Helios status dots: matte plum / sage / sand / rose family, matched to the
// reference palette so studio identity stays legible without neon chroma.
const STUDIO_ACCENT_DOT: Record<StudioSlug, string> = {
  synestra: 'bg-[#B98EB3]/25 text-[#6D4764] dark:bg-[#B98EB3]/20 dark:text-[#EDDCEA]',
  imajiro: 'bg-[#A67BA0]/25 text-[#6D4764] dark:bg-[#A67BA0]/25 dark:text-[#EFE3EC]',
  clove: 'bg-[#9BA98C]/25 text-[#55603F] dark:bg-[#9BA98C]/20 dark:text-[#D6DCC7]',
  graviora: 'bg-[#D4B499]/25 text-[#8A6544] dark:bg-[#D4B499]/20 dark:text-[#EBD8C6]',
};

/**
 * Isolated topbar sync badge component so syncStatus / lastSavedWib updates
 * never trigger re-renders across DashboardLayout or heavy workspace tables/charts.
 */
const TopbarSyncBadge = memo(function TopbarSyncBadge({
  fallbackSavedWib,
}: {
  fallbackSavedWib: string;
}) {
  const { syncStatus, lastSavedWib, syncError, clearSyncError } =
    useWorkspaceSyncStatus();

  return (
    <>
      <span
        className={`hidden items-center gap-1 rounded-full px-2 py-0.5 font-sans text-[10px] font-medium tabular-nums shrink-0 ${
          syncStatus === 'error'
            ? 'sm:inline-flex bg-rose-500/12 text-rose-700 dark:text-rose-300'
            : syncStatus === 'syncing'
              ? 'xl:inline-flex bg-amber-500/12 text-amber-700 dark:text-amber-300'
              : 'xl:inline-flex bg-[#5E9E7E]/12 text-[#4E7A56] dark:text-[#5E9E7E]'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            syncStatus === 'error'
              ? 'bg-rose-500'
              : syncStatus === 'syncing'
                ? 'bg-amber-500 animate-pulse'
                : 'bg-[#5E9E7E]'
          }`}
        />
        {syncStatus === 'syncing' ? (
          <span>Syncing...</span>
        ) : syncStatus === 'error' ? (
          <span>Gagal simpan</span>
        ) : (
          <>
            <span>Saved</span>
            <span className="opacity-70">
              · {lastSavedWib ?? fallbackSavedWib}
            </span>
          </>
        )}
      </span>
      {syncError && (
        <div
          role="alert"
          className="fixed bottom-5 right-5 z-[80] flex max-w-md items-center gap-3 rounded-2xl border border-rose-500/35 bg-white/95 dark:bg-[#1A161F]/95 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300 shadow-2xl backdrop-blur-xl"
        >
          <span className="flex-1">{syncError}</span>
          <button
            type="button"
            onClick={clearSyncError}
            aria-label="Tutup peringatan"
            className="shrink-0 rounded-full px-1.5 py-0.5 text-sm opacity-75 hover:opacity-100"
          >
            &times;
          </button>
        </div>
      )}
    </>
  );
});

export default function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { theme, setTheme } = useTheme();
  const {
    store,
    hydrated,
    liveHydrated,
    isAuthHydrated,
    activeViewer,
    moduleVisibility,
    maintenanceMode,
    refreshMaintenanceMode,
    updateMaintenanceMode,
    isRouteHiddenByAdmin,
    activePeriodKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    dbCurrentUser,
    viewerTier,
    isTier1Super,
    isPovPreviewMode,
    allowedStudioScopes,
    isStudioLocked,
    canAccessStudio,
    canAccessRoute,
    viewerProfiles,
    ensureModuleLoaded,
    ensureAdminUsersLoaded,
    setActiveStudio,
    setViewerPreset,
    startPovPreview,
    exitPovPreview,
  } = useWorkspaceStore();

  const authReady =
    !isSupabaseConfigured() ||
    (hydrated && isAuthHydrated && Boolean(activeViewer));

  const [isSidebarPinned, setIsSidebarPinned] = useState(false);
  const [studioPopoverOpen, setStudioPopoverOpen] = useState(false);
  const [profilePopoverOpen, setProfilePopoverOpen] = useState(false);
  const [mobileProfileSheetOpen, setMobileProfileSheetOpen] = useState(false);
  const [mobileStudioSheetOpen, setMobileStudioSheetOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [checkingMaintenance, setCheckingMaintenance] = useState(false);
  const [disablingMaintenance, setDisablingMaintenance] = useState(false);
  const [maintenanceBgFailed, setMaintenanceBgFailed] = useState(false);

  useEffect(() => {
    setMaintenanceBgFailed(false);
  }, [maintenanceMode.backgroundGifUrl]);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [userThemeConfig, setUserThemeConfig] = useState<UserThemeConfig>(
    DEFAULT_USER_THEME_CONFIG
  );

  // Scoped per-user localStorage key (falls back to default before auth hydrates)
  const themeUserId = isAuthHydrated
    ? (dbCurrentUser?.id ?? activeViewer?.id ?? null)
    : null;

  useEffect(() => {
    const loaded = loadUserThemeConfig(themeUserId);
    setUserThemeConfig(loaded);
    const resolved = applyUserThemeToDocument(loaded);
    setTheme(resolved.baseMode);
  }, [themeUserId, setTheme]);

  const activeThemeTokens = useMemo(
    () => resolveThemeCssVariables(userThemeConfig),
    [userThemeConfig]
  );

  const handleSelectThemeConfig = useCallback(
    (nextConfig: UserThemeConfig) => {
      setUserThemeConfig(nextConfig);
      const resolved = applyUserThemeToDocument(nextConfig);
      saveUserThemeConfig(themeUserId, nextConfig);
      setTheme(resolved.baseMode);
    },
    [themeUserId, setTheme]
  );

  const handleQuickToggleLightDark = useCallback(() => {
    const nextMode = activeThemeTokens.baseMode === 'dark' ? 'light' : 'dark';
    const nextConfig: UserThemeConfig = {
      presetId: nextMode === 'dark' ? 'helios-dark' : 'helios-light',
      ...(userThemeConfig.custom ? { custom: userThemeConfig.custom } : {}),
    };
    handleSelectThemeConfig(nextConfig);
  }, [activeThemeTokens.baseMode, userThemeConfig.custom, handleSelectThemeConfig]);

  useEffect(() => {
    let active = true;
    let lastSignInAt: string | null = null;
    let signingOutOnReset = false;

    const handleWeeklyExpiry = async () => {
      if (signingOutOnReset) return;
      signingOutOnReset = true;
      clearBrowserAuthUserCache();
      clearAuthenticatedUserCache();
      invalidateClientFetchCache();
      resetRoutePrewarmCache();
      resetWorkspaceAuthForSignOut();
      try {
        await supabase.auth.signOut();
      } catch {
        // Proceed to redirect cleanly.
      }
      router.replace('/login?reason=weekly_reset');
      router.refresh();
    };

    // Read authenticated user ONCE from shared in-memory session cache (0 repeated auth round-trips)
    void getCachedBrowserAuthUser().then((user) => {
      if (!active || !user) return;
      if (user.email) {
        setUserEmail(user.email);
      }
      lastSignInAt = user.last_sign_in_at ?? null;
      if (lastSignInAt && isSessionExpiredByWeeklyReset(lastSignInAt)) {
        void handleWeeklyExpiry();
      }
    });

    // Pure local clock check every 60s — ZERO Supabase Auth network calls!
    const intervalId = window.setInterval(() => {
      if (lastSignInAt && isSessionExpiredByWeeklyReset(lastSignInAt)) {
        void handleWeeklyExpiry();
      }
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [supabase, router]);

  useEffect(() => {
    setStudioPopoverOpen(false);
    setProfilePopoverOpen(false);
    setMobileProfileSheetOpen(false);
    setMobileStudioSheetOpen(false);
    setCommandOpen(false);
  }, [pathname]);

  // Client-side failsafe enforcement: if active session belongs to a studio-archived user
  // (or Super Admin archives their studio mid-session), revoke & redirect immediately.
  useEffect(() => {
    if (!authReady || !isSupabaseConfigured() || isPovPreviewMode || !activeViewer) {
      return;
    }
    if (isUserHeldByArchivedStudio(activeViewer, store.studioProfiles)) {
      clearBrowserAuthUserCache();
      clearAuthenticatedUserCache();
      invalidateClientFetchCache();
      resetRoutePrewarmCache();
      resetWorkspaceAuthForSignOut();
      void supabase.auth.signOut().catch(() => undefined);
      router.replace('/login?reason=studio_archived');
      router.refresh();
    }
  }, [
    authReady,
    isPovPreviewMode,
    activeViewer,
    store.studioProfiles,
    supabase,
    router,
  ]);

  // Refresh Maintenance Mode & live active session validity on route transitions, window focus & visibility change
  // so toggling Maintenance ON or archiving a studio blocks active Tier 2–4 tabs promptly without adding boot waterfall.
  useEffect(() => {
    if (!authReady) return;
    let lastCheckedAt = 0;
    let lastAuthMeCheckedAt = 0;
    const checkNow = () => {
      const now = Date.now();
      if (now - lastCheckedAt >= 2500) {
        lastCheckedAt = now;
        void refreshMaintenanceMode();
      }
      if (
        viewerTier !== 1 &&
        !isPovPreviewMode &&
        isSupabaseConfigured() &&
        now - lastAuthMeCheckedAt >= 5000
      ) {
        lastAuthMeCheckedAt = now;
        void fetch('/api/auth/me', { method: 'GET', cache: 'no-store' })
          .then(async (res) => {
            if (res.status === 401 || res.status === 403) {
              const payload = (await res.json().catch(() => null)) as {
                code?: string;
              } | null;
              const reason =
                payload?.code === 'studio_archived'
                  ? 'studio_archived'
                  : 'inactive';
              clearBrowserAuthUserCache();
              clearAuthenticatedUserCache();
              invalidateClientFetchCache();
              resetRoutePrewarmCache();
              resetWorkspaceAuthForSignOut();
              try {
                await supabase.auth.signOut();
              } catch {
                // Redirect cleanly even if remote signOut fails
              }
              router.replace(`/login?reason=${reason}`);
              router.refresh();
            }
          })
          .catch(() => undefined);
      }
    };
    checkNow();
    const onFocus = () => checkNow();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkNow();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    pathname,
    authReady,
    viewerTier,
    isPovPreviewMode,
    refreshMaintenanceMode,
    supabase,
    router,
  ]);

  // Lazy per-module data hydration on active route & period_key (cached in store)
  useEffect(() => {
    if (!authReady) return;
    if (
      pathname.startsWith('/dashboard/ops/daily') ||
      pathname.startsWith('/dashboard/ops/weekly') ||
      pathname.startsWith('/dashboard/finance/weekly') ||
      pathname.startsWith('/dashboard/finance/monthly') ||
      pathname.startsWith('/dashboard/ops/monthly') ||
      pathname.startsWith('/dashboard/overview') ||
      pathname.startsWith('/dashboard/leaderboard') ||
      pathname === '/dashboard'
    ) {
      void ensureModuleLoaded('daily');
    } else if (
      pathname.startsWith('/dashboard/ops/manifest') ||
      pathname.startsWith('/dashboard/manifest')
    ) {
      void ensureModuleLoaded('manifests');
    } else if (
      pathname.startsWith('/dashboard/ops/renstra') ||
      pathname.startsWith('/dashboard/rnd') ||
      pathname.startsWith('/dashboard/reports')
    ) {
      void ensureModuleLoaded('renstra');
    } else if (pathname.startsWith('/dashboard/ops/sop')) {
      void ensureModuleLoaded('sop');
    } else if (pathname.startsWith('/dashboard/finance/payslip')) {
      void ensureModuleLoaded('daily');
      if (!isTier4InvoiceOnlyMode(store.currentViewer)) {
        void ensureModuleLoaded('payslips');
      }
    }
    if (viewerTier === 3) {
      void ensureModuleLoaded('manifests');
    }
  }, [pathname, activePeriodKey, authReady, liveHydrated, viewerTier, store.currentViewer, ensureModuleLoaded]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
        setCommandQuery('');
      } else if (e.key === 'Escape') {
        setCommandOpen(false);
        setStudioPopoverOpen(false);
        setProfilePopoverOpen(false);
        setMobileProfileSheetOpen(false);
        setMobileStudioSheetOpen(false);
      }
    };
    const onOpenCommandPalette = () => {
      setCommandQuery('');
      setCommandOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenCommandPalette);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(
        OPEN_COMMAND_PALETTE_EVENT,
        onOpenCommandPalette
      );
    };
  }, []);

  const handleSignOut = async () => {
    setSigningOut(true);
    clearBrowserAuthUserCache();
    clearAuthenticatedUserCache();
    invalidateClientFetchCache();
    resetRoutePrewarmCache();
    try {
      await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
    } catch {
      // Proceed cleanly even if offline.
    }
    try {
      await supabase.auth.signOut();
    } catch {
      // Supabase optional in passcode mode.
    }
    router.push('/');
    router.refresh();
  };

  const activeRole = useMemo(
    () => getViewerDisplayRole(store.currentViewer),
    [store.currentViewer]
  );
  // Tier 1 Super Admin access is strictly driven by public.users.tier === 1.
  const isSuperAdmin = isTier1Super;

  const defaultRouteForRole = useMemo(
    () => getDefaultRouteForViewer(store.currentViewer),
    [store.currentViewer]
  );

  // Monthly Renstra & Manifestasi Gate (from 2027-01, see lib/monthly-gate.ts):
  // a studio's Koordinator must fill BOTH for the new month; until then the Koordinator is
  // limited to the Renstra & Manifestasi pages and other members see a notice page.
  // Tier 1 Super Admins are exempt. The decision is computed server-side from the session.
  const [monthlyGate, setMonthlyGate] = useState<MonthlyGateDecision | null>(null);
  const [checkingMonthlyGate, setCheckingMonthlyGate] = useState(false);
  const [monthlyGateChecked, setMonthlyGateChecked] = useState(false);
  const isMonthlyGateExempt = isTier1Super || Number(dbCurrentUser?.tier) === 1;
  const isMonthlyGatePeriodActive = isMonthlyGateActiveForPeriod(getCurrentWibPeriodKey());
  const refreshMonthlyGate = useCallback(async (): Promise<MonthlyGateDecision | null> => {
    try {
      const res = await fetch('/api/access/monthly-gate', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        decision?: MonthlyGateDecision;
      } | null;
      if (res.ok && json?.ok && json.decision) {
        setMonthlyGate(json.decision);
        return json.decision;
      }
    } catch {
      // Network/API failure: keep the last known decision (fail-open on first load).
    } finally {
      setMonthlyGateChecked(true);
    }
    return null;
  }, []);
  useEffect(() => {
    if (
      !authReady ||
      !isSupabaseConfigured() ||
      isPovPreviewMode ||
      isMonthlyGateExempt ||
      !isMonthlyGatePeriodActive
    ) {
      return;
    }
    let cancelled = false;
    fetch('/api/access/monthly-gate', { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          decision?: MonthlyGateDecision;
        } | null;
        if (!cancelled && res.ok && json?.ok && json.decision) {
          setMonthlyGate(json.decision);
        }
      })
      .catch(() => {
        // Network/API failure: keep the last known decision (fail-open on first load).
      })
      .finally(() => {
        if (!cancelled) setMonthlyGateChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    isPovPreviewMode,
    isMonthlyGateExempt,
    isMonthlyGatePeriodActive,
    pathname,
  ]);
  const isMonthlyGateApplicable =
    authReady &&
    isSupabaseConfigured() &&
    !isPovPreviewMode &&
    !isMonthlyGateExempt &&
    isMonthlyGatePeriodActive;
  const activeMonthlyGate = isMonthlyGateApplicable ? monthlyGate : null;
  const isMonthlyGateCoordinatorOffPath =
    activeMonthlyGate?.mode === 'coordinator' &&
    !isPathAllowedForCoordinatorGate(pathname);
  useEffect(() => {
    if (activeMonthlyGate?.mode !== 'coordinator') return;
    if (isPathAllowedForCoordinatorGate(pathname)) return;
    const needsRenstra = activeMonthlyGate.coordinatorStudios.some((st) => !st.renstraFilled);
    router.replace(needsRenstra ? '/dashboard/ops/renstra' : '/dashboard/ops/manifest');
  }, [activeMonthlyGate, pathname, router]);

  // Mandatory Date-1 Manifest Lock for Tier 3 (Koordinator / Secondline)
  const isDate1OrLater =
    new Date().getDate() >= 1 || store.simulateDate1ManifestLock;
  const activeManifestKey = getManifestSubmissionKey(
    store.activeStudio,
    store.activeMonth
  );
  const isActiveStudioManifestSubmitted = Boolean(
    store.manifestSubmissions?.[activeManifestKey]
  );
  const isOnManifestRoute =
    pathname === '/dashboard/ops/manifest' ||
    pathname.startsWith('/dashboard/ops/manifest/') ||
    pathname === '/dashboard/manifest';
  const isManifestLockBlocking =
    hydrated &&
    // Superseded by the Monthly Renstra & Manifestasi Gate from 2027-01.
    !isMonthlyGatePeriodActive &&
    isDate1OrLater &&
    viewerTier === 3 &&
    !isActiveStudioManifestSubmitted &&
    !isOnManifestRoute;

  const viewerStudioAccounts = useMemo(() => {
    const activeRec = getSafeStudioMonthlyRecord(
      store,
      store.activeMonth,
      store.activeStudio
    );
    const byId = new Map<string, (typeof activeRec.accounts)[number]>();
    for (const acc of activeRec.accounts ?? []) {
      byId.set(acc.id, acc);
    }
    const monthRecs = store.records[store.activeMonth];
    if (monthRecs) {
      for (const scope of allowedStudioScopes) {
        const studioId = STUDIO_SLUG_TO_ID[scope];
        const studioRec = studioId ? monthRecs[studioId] : undefined;
        for (const acc of studioRec?.accounts ?? []) {
          if (!byId.has(acc.id)) byId.set(acc.id, acc);
        }
      }
    }
    return Array.from(byId.values());
  }, [store, allowedStudioScopes]);

  // Tier 4 Admin (without finance_studio_ids) assigned to >=1 LTK account gets
  // Invoice-Only access to /dashboard/finance/payslip?tab=invoice under Operations.
  const isTier4LtkInvoiceOnly = useMemo(
    () =>
      isTier4InvoiceOnlyMode(store.currentViewer) &&
      canTier4UseInvoiceOnlyMode(store.currentViewer, viewerStudioAccounts),
    [store.currentViewer, viewerStudioAccounts]
  );

  const canAccessRouteWithLtk = useCallback(
    (href: string) => {
      const cleanHref = href.split('?')[0];
      if (
        isTier4LtkInvoiceOnly &&
        (cleanHref === '/dashboard/finance/payslip' ||
          cleanHref.startsWith('/dashboard/finance/payslip/'))
      ) {
        return true;
      }
      return canAccessRoute(cleanHref);
    },
    [canAccessRoute, isTier4LtkInvoiceOnly]
  );

  const routeAuthorized = useMemo(() => {
    if (!authReady) return false;
    if (pathname.startsWith('/dashboard/login')) return true;
    return canAccessRouteWithLtk(pathname);
  }, [authReady, canAccessRouteWithLtk, pathname]);

  useEffect(() => {
    if (!authReady) return;
    if (pathname.startsWith('/dashboard/login')) return;
    if (canAccessRouteWithLtk(pathname)) return;
    router.replace(defaultRouteForRole);
  }, [authReady, canAccessRouteWithLtk, pathname, defaultRouteForRole, router]);

  const visibleGroups = useMemo(() => {
    if (!authReady) return [];
    return SIDEBAR_GROUPS.map((grp) => {
      const filteredItems = grp.items.filter(
        (item) =>
          canAccessRoute(item.href) &&
          isRouteVisibleByModuleConfig(item.href, moduleVisibility)
      );
      if (grp.id === 'group-operations' && isTier4LtkInvoiceOnly) {
        const ltkInvoiceItem: NavGroupItem = {
          label: 'Invoice LTK',
          href: '/dashboard/finance/payslip?tab=invoice',
          badge: 'LTK',
          icon: 'receipt',
        };
        const dailyIdx = filteredItems.findIndex(
          (i) => i.href === '/dashboard/ops/daily'
        );
        const nextItems = [...filteredItems];
        if (dailyIdx >= 0) {
          nextItems.splice(dailyIdx + 1, 0, ltkInvoiceItem);
        } else {
          nextItems.push(ltkInvoiceItem);
        }
        return { ...grp, items: nextItems };
      }
      return {
        ...grp,
        items: filteredItems,
      };
    }).filter((grp) => grp.items.length > 0);
  }, [authReady, canAccessRoute, moduleVisibility, isTier4LtkInvoiceOnly]);

  const hoverPrewarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const prefetchedRoutesRef = useRef<Set<string>>(new Set());
  const idlePrewarmedRef = useRef(false);

  const activeStudioSlugForPrewarm = store.activeStudioId;
  const activePayrollKeyForPrewarm = useMemo(
    () => normalizePayrollStudioKey(activeStudioSlugForPrewarm),
    [activeStudioSlugForPrewarm]
  );

  const triggerRoutePrewarm = useCallback(
    (href: string) => {
      if (!authReady) return;
      const cleanHref = href.split('?')[0] || href;
      if (!prefetchedRoutesRef.current.has(cleanHref)) {
        prefetchedRoutesRef.current.add(cleanHref);
        try {
          router.prefetch(href);
        } catch {
          // Non-fatal if router prefetch is unavailable
        }
      }
      void prewarmRouteData(href, {
        studioSlug: activeStudioSlugForPrewarm,
        payrollStudioKey: activePayrollKeyForPrewarm,
        isTier4InvoiceOnly: isTier4LtkInvoiceOnly,
      });
    },
    [
      authReady,
      router,
      activeStudioSlugForPrewarm,
      activePayrollKeyForPrewarm,
      isTier4LtkInvoiceOnly,
    ]
  );

  const cancelHoverPrewarm = useCallback(() => {
    if (hoverPrewarmTimerRef.current !== null) {
      clearTimeout(hoverPrewarmTimerRef.current);
      hoverPrewarmTimerRef.current = null;
    }
  }, []);

  const scheduleHoverPrewarm = useCallback(
    (href: string) => {
      cancelHoverPrewarm();
      hoverPrewarmTimerRef.current = setTimeout(() => {
        hoverPrewarmTimerRef.current = null;
        triggerRoutePrewarm(href);
      }, 60);
    },
    [cancelHoverPrewarm, triggerRoutePrewarm]
  );

  useEffect(() => {
    return () => {
      cancelHoverPrewarm();
    };
  }, [cancelHoverPrewarm]);

  // Post-boot idle background pre-warm for top permitted high-traffic tabs
  useEffect(() => {
    if (!authReady || idlePrewarmedRef.current) return;
    let cancelled = false;
    let idleHandle: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const runIdleWarmup = () => {
      if (cancelled || idlePrewarmedRef.current) return;
      idlePrewarmedRef.current = true;
      const candidates = [
        '/dashboard/ops/daily',
        '/dashboard/overview',
        '/dashboard/finance',
        '/dashboard/finance/weekly',
      ];
      const topRoutes = candidates
        .filter(
          (href) =>
            href !== pathname &&
            canAccessRouteWithLtk(href) &&
            !isRouteHiddenByAdmin(href)
        )
        .slice(0, 3);
      for (const href of topRoutes) {
        triggerRoutePrewarm(href);
      }
    };

    const bootDelayTimer = setTimeout(() => {
      if (cancelled) return;
      const win = window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          opts?: { timeout: number }
        ) => number;
        cancelIdleCallback?: (handle: number) => void;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleHandle = win.requestIdleCallback(runIdleWarmup, { timeout: 2500 });
      } else {
        fallbackTimer = setTimeout(runIdleWarmup, 120);
      }
    }, 1500);

    return () => {
      cancelled = true;
      clearTimeout(bootDelayTimer);
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
      }
      const win = window as Window & {
        cancelIdleCallback?: (handle: number) => void;
      };
      if (idleHandle !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle);
      }
    };
  }, [
    authReady,
    pathname,
    canAccessRouteWithLtk,
    isRouteHiddenByAdmin,
    triggerRoutePrewarm,
  ]);

  const commandResults = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    const flatRoutes = visibleGroups.flatMap((grp) =>
      grp.items.map((item) => ({ ...item, group: grp.title }))
    );
    if (!q) return flatRoutes;
    return flatRoutes.filter(
      (r) =>
        r.label.toLowerCase().includes(q) ||
        r.group.toLowerCase().includes(q) ||
        r.href.toLowerCase().includes(q)
    );
  }, [visibleGroups, commandQuery]);

  const currentNavMeta = useMemo(() => {
    if (isTier4LtkInvoiceOnly && pathname.startsWith('/dashboard/finance/payslip')) {
      return { groupTitle: 'Operations', label: 'Invoice LTK' };
    }
    return (
      FLAT_NAV_LOOKUP[pathname] ?? {
        groupTitle: 'Workspace',
        label: pathname.split('/').filter(Boolean).pop() ?? 'Overview',
      }
    );
  }, [pathname, isTier4LtkInvoiceOnly]);

  const activeStudioName = store.activeStudio;
  const activeStudioDisplayLabel = (() => {
    const liveProf = resolveStudioDisplayProfile(
      store.studioProfiles,
      activeStudioName
    );
    const customName = (liveProf?.name ?? '').trim();
    if (
      customName &&
      customName.toLowerCase() !== activeStudioName.toLowerCase()
    ) {
      return customName;
    }
    return STUDIO_SHORT_NAMES[activeStudioName] ?? activeStudioName;
  })();
  const activeMonth = store.activeMonth;
  const displayName = store.currentViewer.name || userEmail || 'Member';
  const userInitial = displayName.charAt(0).toUpperCase();

  // Single-studio roles (Tier 3 Koordinator/Secondline & Tier 4 Admin) see only a locked static pill.
  const hasLockedStudioSwitcher = isStudioLocked;

  function handleSelectStudio(scope: StudioScopeSlug) {
    if (!canAccessStudio(scope)) return;
    setActiveStudio(scope);
    setStudioPopoverOpen(false);
    setMobileStudioSheetOpen(false);
  }

  // Zero-Leak Fail-Closed Loading Shell:
  // Before real /api/auth/me profile hydration completes (or while redirecting an unauthorized route),
  // strictly render ZERO sidebar nav items, ZERO studio names, ZERO mobile nav, and ZERO page children.
  if (!authReady || !routeAuthorized) {
    return (
      <div
        aria-busy="true"
        aria-label="Memuat workspace Santher"
        className="sw-workspace flex h-screen w-full max-w-[100vw] overflow-hidden antialiased"
      >
        {/* Neutral Left Rail Skeleton (Logo + Generic Pulse Bars ONLY — ZERO Nav Labels) */}
        <aside className="sw-rail hidden md:flex flex-col justify-between shrink-0 my-4 ml-4 w-[72px] rounded-[36px] py-5 px-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#845E7D]/[0.08] border border-[#845E7D]/20 dark:bg-white/[0.04] dark:border-white/[0.06]">
            <BrandMark className="h-8 w-8" />
          </div>
          <div className="my-6 flex-1 flex flex-col items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-zinc-200/75 dark:bg-white/[0.07] animate-pulse" />
            <div className="h-9 w-9 rounded-full bg-zinc-200/60 dark:bg-white/[0.06] animate-pulse" />
            <div className="h-9 w-9 rounded-full bg-zinc-200/50 dark:bg-white/[0.05] animate-pulse" />
            <div className="h-9 w-9 rounded-full bg-zinc-200/40 dark:bg-white/[0.04] animate-pulse" />
          </div>
          <div className="h-9 w-9 rounded-full bg-zinc-200/60 dark:bg-white/[0.06] animate-pulse mx-auto" />
        </aside>

        {/* Neutral Main Canvas Skeleton (Generic Gray Pulse Bars ONLY — ZERO Studio Names / Data) */}
        <div className="sw-plate flex-1 flex flex-col overflow-hidden md:my-4 md:ml-3 md:mr-4 p-5 md:p-7 gap-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <BrandMark className="h-8 w-8 md:hidden" />
              <div className="h-8 w-44 rounded-full bg-zinc-200/80 dark:bg-white/[0.08] animate-pulse" />
            </div>
            <div className="h-9 w-52 rounded-full bg-zinc-200/70 dark:bg-white/[0.07] animate-pulse" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="h-28 rounded-2xl bg-zinc-200/70 dark:bg-white/[0.06] animate-pulse" />
            <div className="h-28 rounded-2xl bg-zinc-200/60 dark:bg-white/[0.05] animate-pulse" />
            <div className="h-28 rounded-2xl bg-zinc-200/55 dark:bg-white/[0.05] animate-pulse" />
            <div className="h-28 rounded-2xl bg-zinc-200/50 dark:bg-white/[0.04] animate-pulse" />
          </div>

          <div className="flex-1 rounded-3xl bg-zinc-200/55 dark:bg-white/[0.04] animate-pulse" />
        </div>
      </div>
    );
  }

  const isRealTier1Admin =
    isTier1Super || Number(dbCurrentUser?.tier) === 1;
  const isBlockedByMaintenance = isUserBlockedByMaintenance(
    maintenanceMode,
    isRealTier1Admin ? 1 : viewerTier
  );

  // Full-Screen, Non-Dismissible Maintenance Freeze Screen for Tier 2–4 (NEVER mounts dashboard pages or allows writes)
  if (isBlockedByMaintenance) {
    const validBgGifUrl = sanitizeMaintenanceBackgroundGifUrl(
      maintenanceMode.backgroundGifUrl
    );
    const showBgGif = Boolean(validBgGifUrl) && !maintenanceBgFailed;
    const bgBlurPx = normalizeMaintenanceBlurPx(
      maintenanceMode.backgroundBlurPx
    );

    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="maintenance-title"
        className={`relative isolate overflow-hidden flex min-h-screen w-full items-center justify-center p-5 antialiased ${
          showBgGif
            ? 'bg-transparent'
            : 'bg-gradient-to-br from-[#141118] via-[#1C1622] to-[#0E0C12]'
        }`}
      >
        {showBgGif && (
          <>
            <img
              key={validBgGifUrl}
              src={validBgGifUrl}
              alt=""
              aria-hidden="true"
              onError={() => setMaintenanceBgFailed(true)}
              style={{ filter: `blur(${bgBlurPx}px)` }}
              className="pointer-events-none fixed inset-0 z-0 h-full w-full object-cover scale-105 select-none"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-[1] bg-slate-950/55"
            />
          </>
        )}

        <div className="relative z-10 w-full max-w-lg rounded-[28px] border border-[#845E7D]/25 bg-white/95 dark:bg-[#161419]/95 p-7 sm:p-9 text-center shadow-[0_24px_70px_rgba(20,18,23,0.22)] backdrop-blur-xl space-y-6">
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#845E7D]/[0.09] border border-[#845E7D]/25 dark:bg-white/[0.05] dark:border-white/10 shadow-sm">
              <BrandMark className="h-11 w-11" />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/12 px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-amber-700 dark:text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              MAINTENANCE MODE
            </span>
          </div>

          <div className="space-y-2.5">
            <h1
              id="maintenance-title"
              className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-white"
            >
              {maintenanceMode.title}
            </h1>
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
              {maintenanceMode.message}
            </p>
          </div>

          {maintenanceMode.estimatedEnd && (
            <div className="inline-flex items-center gap-2 rounded-2xl border border-[#845E7D]/25 bg-[#845E7D]/[0.07] dark:bg-[#845E7D]/[0.14] px-4 py-2 text-xs font-medium text-[#6D4764] dark:text-[#DFC5DA]">
              <span>Estimasi Selesai:</span>
              <strong className="font-bold">
                {maintenanceMode.estimatedEnd}
              </strong>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              disabled={checkingMaintenance}
              onClick={async () => {
                setCheckingMaintenance(true);
                try {
                  const latest = await refreshMaintenanceMode();
                  if (!latest.enabled) {
                    router.refresh();
                  }
                } finally {
                  setCheckingMaintenance(false);
                }
              }}
              className="w-full sm:w-auto rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-55"
            >
              {checkingMaintenance
                ? 'Memeriksa Status...'
                : 'Cek Status / Muat Ulang'}
            </button>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="w-full sm:w-auto rounded-full border border-zinc-200/80 dark:border-white/15 bg-zinc-100/80 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-5 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-55"
            >
              {signingOut ? 'Keluar...' : 'Keluar'}
            </button>
          </div>

          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
            Data operasional &amp; keuangan Anda tetap aman. Akses akan otomatis
            terbuka begitu pemeliharaan selesai.
          </p>
        </div>
      </div>
    );
  }

  // Monthly gate: wait for the first server decision before showing any page.
  const isMonthlyGatePending =
    isSupabaseConfigured() &&
    !isPovPreviewMode &&
    !isMonthlyGateExempt &&
    isMonthlyGatePeriodActive &&
    !monthlyGateChecked;
  if (isMonthlyGatePending) {
    return (
      <div aria-busy="true" className="flex min-h-screen w-full items-center justify-center p-8">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memeriksa Manifestasi &amp; Renstra bulan ini...
        </span>
      </div>
    );
  }

  // Monthly gate: members of a studio whose Koordinator has not filled Renstra & Manifestasi
  if (activeMonthlyGate?.mode === 'blocked') {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="monthly-gate-title"
        className="relative isolate flex min-h-screen w-full items-center justify-center p-5 antialiased bg-gradient-to-br from-[#141118] via-[#1C1622] to-[#0E0C12]"
      >
        <div className="relative z-10 w-full max-w-lg rounded-[28px] border border-[#845E7D]/25 bg-white/95 dark:bg-[#161419]/95 p-7 sm:p-9 text-center shadow-[0_24px_70px_rgba(20,18,23,0.22)] backdrop-blur-xl space-y-6">
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#845E7D]/[0.09] border border-[#845E7D]/25 dark:bg-white/[0.05] dark:border-white/10 shadow-sm">
              <BrandMark className="h-11 w-11" />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/12 px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-amber-700 dark:text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              Menunggu Koordinator
            </span>
          </div>
          <div className="space-y-2.5">
            <h1
              id="monthly-gate-title"
              className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-white"
            >
              Koordinator belum mengisi Manifestasi &amp; Renstra
            </h1>
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
              Website akan terbuka otomatis setelah Koordinator studio kamu mengisi
              Manifestasi dan Renstra bulan{' '}
              <strong>{formatPeriodKeyToIndonesianLabel(activeMonthlyGate.periodKey)}</strong>.
            </p>
          </div>
          <ul className="space-y-2 text-left">
            {activeMonthlyGate.pendingStudios.map((st) => (
              <li
                key={st.studioId}
                className="rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.04] px-4 py-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {st.studioName}
                  </span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Koordinator: {st.coordinatorLabel}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] font-medium">
                  <span className={st.manifestFilled ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>
                    {st.manifestFilled ? '✓ Manifestasi sudah diisi' : '⏳ Manifestasi belum diisi'}
                  </span>
                  <span className={st.renstraFilled ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>
                    {st.renstraFilled ? '✓ Renstra sudah diisi' : '⏳ Renstra belum diisi'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={checkingMonthlyGate}
              onClick={async () => {
                setCheckingMonthlyGate(true);
                try {
                  await refreshMonthlyGate();
                } finally {
                  setCheckingMonthlyGate(false);
                }
              }}
              className="w-full sm:w-auto rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-55"
            >
              {checkingMonthlyGate ? 'Memeriksa...' : 'Cek Lagi'}
            </button>
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="w-full sm:w-auto rounded-full border border-zinc-200/80 dark:border-white/15 bg-zinc-100/80 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-5 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-55"
            >
              {signingOut ? 'Keluar...' : 'Keluar'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isCurrentRouteHiddenByAdmin =
    isTier4LtkInvoiceOnly && pathname.startsWith('/dashboard/finance/payslip')
      ? false
      : isRouteHiddenByAdmin(pathname);

  return (
    <div className="sw-workspace flex h-screen w-full max-w-[100vw] overflow-hidden overflow-x-hidden antialiased">
      <IdleSessionGuard />

      {/* 1. Desktop Navigation: Hover-Expandable & Pinnable Muted Helios Floating Pill Rail */}
      <aside
        aria-label="Primary rail"
        className={`sw-rail sw-rail-glow group/rail hidden md:flex flex-col justify-between shrink-0 my-2.5 ml-2.5 xl:my-3.5 xl:ml-3.5 2xl:my-4 2xl:ml-4 text-[#2A1F2D] dark:text-[#F3EEF2] py-3.5 px-2.5 xl:py-4 xl:px-3 2xl:py-5 2xl:px-3.5 z-40 relative overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] select-none ${
          isSidebarPinned
            ? 'md:w-[208px] xl:w-[228px] 2xl:w-[248px] rounded-[26px] 2xl:rounded-[28px]'
            : 'w-[64px] xl:w-[68px] 2xl:w-[72px] rounded-[32px] 2xl:rounded-[36px] hover:w-[208px] xl:hover:w-[228px] 2xl:hover:w-[248px] hover:rounded-[26px] 2xl:hover:rounded-[28px]'
        }`}
      >
        {/* Top: Clickable SW Monogram to Pin/Unpin Rail */}
        <button
          type="button"
          data-rail-brand="true"
          onClick={() => setIsSidebarPinned((prev) => !prev)}
          aria-pressed={isSidebarPinned}
          aria-label={isSidebarPinned ? 'Unpin sidebar' : 'Pin sidebar open'}
          title={
            isSidebarPinned
              ? 'Sidebar terkunci terbuka (klik untuk auto-shrink)'
              : 'Klik untuk kunci sidebar tetap terbuka'
          }
          className="flex items-center justify-between w-full h-10 2xl:h-11 shrink-0 rounded-2xl text-[#2A1F2D] dark:text-[#F3EEF2] transition-colors hover:bg-[#845E7D]/[0.07] dark:hover:bg-white/[0.04] pr-1.5"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-10 w-11 2xl:h-11 2xl:w-11 shrink-0 items-center justify-center rounded-2xl bg-[#845E7D]/[0.08] border border-[#845E7D]/20 dark:bg-white/[0.04] dark:border-white/[0.06]">
              <BrandMark className="h-7 w-7 2xl:h-8 2xl:w-8" />
            </span>
            <span
              className={`text-sm xl:text-[15px] font-semibold tracking-tight text-[#2A1F2D] dark:text-[#F3EEF2] transition-all duration-200 whitespace-nowrap ${
                isSidebarPinned
                  ? 'opacity-100 translate-x-0'
                  : 'opacity-0 translate-x-2 group-hover/rail:opacity-100 group-hover/rail:translate-x-0'
              }`}
            >
              Santher
            </span>
          </span>

          <span
            className={`font-sans text-[9px] font-semibold uppercase tracking-[0.12em] whitespace-nowrap px-1.5 py-0.5 rounded-full border transition-all duration-200 shrink-0 ${
              isSidebarPinned
                ? 'opacity-100 bg-[#845E7D]/[0.10] border-[#845E7D]/25 text-[#6D4764] dark:bg-[#C99EC2]/[0.12] dark:border-[#C99EC2]/25 dark:text-[#D5C2D3]'
                : 'opacity-0 group-hover/rail:opacity-100 bg-[#845E7D]/[0.05] border-[#845E7D]/15 text-[#928A96] dark:bg-white/[0.04] dark:border-white/[0.06] dark:text-[#8E8690]'
            }`}
          >
            {isSidebarPinned ? 'PINNED' : 'PIN'}
          </span>
        </button>

        {/* Center Icons & Labels (RBAC Filtered) */}
        <nav
          aria-label="Dashboard modules"
          className="my-2 2xl:my-3 flex-1 min-h-0 w-full space-y-1 overflow-y-auto overflow-x-hidden py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleGroups.map((group, groupIndex) => (
            <div key={group.id} className="space-y-0.5">
              {groupIndex > 0 && (
                <div
                  className={`mx-auto my-1 h-px bg-[#845E7D]/12 dark:bg-white/[0.05] transition-all duration-300 ${
                    isSidebarPinned ? 'w-full' : 'w-6 group-hover/rail:w-full'
                  }`}
                />
              )}

              {/* Section Header revealed when pinned or on rail hover */}
              <div
                className={`overflow-hidden transition-all duration-200 px-2.5 flex items-center ${
                  isSidebarPinned
                    ? 'h-4 xl:h-5 opacity-100'
                    : 'h-0 opacity-0 group-hover/rail:h-4 xl:group-hover/rail:h-5 group-hover/rail:opacity-100'
                }`}
              >
                <span className="font-sans text-[9px] font-semibold uppercase tracking-[0.16em] text-[#845E7D] dark:text-[#C99EC2] whitespace-nowrap">
                  {group.title}
                </span>
              </div>

              {group.items.map((item) => {
                const itemBaseHref = item.href.split('?')[0];
                const isActive =
                  pathname === itemBaseHref ||
                  (itemBaseHref === '/dashboard/overview' &&
                    pathname === '/dashboard');

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    onMouseEnter={() => scheduleHoverPrewarm(item.href)}
                    onMouseLeave={cancelHoverPrewarm}
                    onFocus={() => triggerRoutePrewarm(item.href)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`sw-nav-item relative flex py-1.5 w-full items-center ${
                      isActive
                        ? 'sw-nav-item-active rounded-2xl'
                        : isSidebarPinned
                          ? 'rounded-2xl border border-transparent'
                          : 'rounded-full border border-transparent group-hover/rail:rounded-2xl'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-11 shrink-0 items-center justify-center transition-colors ${
                        isActive ? 'text-[#845E7D] dark:text-[#F5EFF4]' : ''
                      }`}
                    >
                      <NavIcon name={item.icon} className="h-4 w-4 xl:h-[17px] xl:w-[17px]" />
                    </span>

                    <span
                      className={`min-w-0 pr-1.5 text-[12.5px] xl:text-[13px] font-medium transition-all duration-200 whitespace-nowrap truncate flex-1 ${
                        isSidebarPinned
                          ? 'opacity-100 translate-x-0'
                          : 'opacity-0 translate-x-2 group-hover/rail:opacity-100 group-hover/rail:translate-x-0'
                      }`}
                    >
                      {item.label}
                    </span>

                    {item.badge && (
                      <span
                        className={`mr-2 shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 font-sans text-[8px] font-semibold uppercase ${
                          isSidebarPinned
                            ? 'inline-flex'
                            : 'hidden group-hover/rail:inline-flex'
                        } ${
                          isActive
                            ? 'bg-[#845E7D]/20 text-[#6D4764] dark:bg-[#C99EC2]/20 dark:text-[#EFE3EC]'
                            : 'bg-[#845E7D]/[0.08] text-[#6E6472] dark:bg-white/[0.06] dark:text-[#8E8690]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}

                    {/* Collapsed active right-edge indicator dot */}
                    {isActive && !isSidebarPinned && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-1 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[var(--sw-accent)] shadow-[0_0_8px_var(--sw-accent-ring)] group-hover/rail:opacity-0 transition-opacity"
                      />
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom of Rail: Install App (PWA), Theme Toggle & Lock Session */}
        <div className="flex w-full shrink-0 flex-col gap-1.5 pt-3 border-t border-[#845E7D]/12 dark:border-white/[0.06]">
          {/* Subtle PWA Install App trigger (visible only when beforeinstallprompt fires) */}
          <PwaInstallButton isSidebarPinned={isSidebarPinned} />

          {/* Split Theme Control: Quick Light/Dark Toggle + Personal Color Theme Swatch */}
          <div className="flex flex-col gap-1.5 w-full">
            <div
              className={`flex w-full gap-1.5 ${
                isSidebarPinned
                  ? 'flex-row items-center'
                  : 'flex-col group-hover/rail:flex-row group-hover/rail:items-center'
              }`}
            >
              {/* Quick Light / Dark Toggle */}
              <button
                type="button"
                onClick={handleQuickToggleLightDark}
                aria-label={
                  theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
                }
                title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
                className={`sw-nav-item flex h-10 items-center justify-center hover:bg-[#845E7D]/[0.07] dark:hover:bg-white/[0.04] ${
                  isSidebarPinned
                    ? 'flex-1 rounded-2xl px-2.5 justify-start gap-2'
                    : 'w-full rounded-full group-hover/rail:flex-1 group-hover/rail:rounded-2xl group-hover/rail:px-2.5 group-hover/rail:justify-start group-hover/rail:gap-2'
                }`}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                  {theme === 'dark' ? (
                    <svg
                      style={{ color: 'var(--sw-accent-text)' }}
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2" />
                      <path d="M12 20v2" />
                      <path d="m4.93 4.93 1.41 1.41" />
                      <path d="m17.66 17.66 1.41 1.41" />
                      <path d="M2 12h2" />
                      <path d="M20 12h2" />
                      <path d="m6.34 17.66-1.41 1.41" />
                      <path d="m19.07 4.93-1.41 1.41" />
                    </svg>
                  ) : (
                    <svg
                      style={{ color: 'var(--sw-accent-text)' }}
                      className="h-4 w-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                    </svg>
                  )}
                </span>
                <span
                  className={`text-xs font-medium whitespace-nowrap transition-all duration-200 ${
                    isSidebarPinned
                      ? 'inline opacity-100'
                      : 'hidden group-hover/rail:inline opacity-0 group-hover/rail:opacity-100'
                  }`}
                >
                  {theme === 'dark' ? 'Light' : 'Dark'}
                </span>
              </button>

              {/* Tema Swatch Button -> Opens ThemeCustomizerModal */}
              <button
                type="button"
                onClick={() => setThemeModalOpen(true)}
                aria-label="Atur Tema Tampilan Personal"
                title={`Tema: ${activeThemeTokens.label}`}
                className={`sw-nav-item flex h-10 items-center justify-center border border-[#845E7D]/15 dark:border-white/10 hover:bg-[#845E7D]/[0.07] dark:hover:bg-white/[0.04] ${
                  isSidebarPinned
                    ? 'flex-1 rounded-2xl px-2.5 justify-start gap-2'
                    : 'w-full rounded-full group-hover/rail:flex-1 group-hover/rail:rounded-2xl group-hover/rail:px-2.5 group-hover/rail:justify-start group-hover/rail:gap-2'
                }`}
              >
                <span
                  aria-hidden="true"
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${activeThemeTokens.swatchFrom} 0%, ${activeThemeTokens.swatchTo} 100%)`,
                  }}
                  className="h-5 w-5 shrink-0 rounded-full border border-black/15 dark:border-white/25 shadow-sm"
                />
                <span
                  className={`text-xs font-medium whitespace-nowrap transition-all duration-200 ${
                    isSidebarPinned
                      ? 'inline opacity-100'
                      : 'hidden group-hover/rail:inline opacity-0 group-hover/rail:opacity-100'
                  }`}
                >
                  Tema
                </span>
              </button>
            </div>
          </div>

          {/* Lock Session */}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-label="Lock Session"
            className={`flex h-10 w-full items-center bg-rose-50 text-rose-700 border border-rose-200/80 transition-all hover:bg-rose-600 hover:text-white dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/20 dark:hover:bg-rose-500/25 disabled:opacity-50 ${
              isSidebarPinned
                ? 'rounded-2xl'
                : 'rounded-full group-hover/rail:rounded-2xl'
            }`}
          >
            <span className="flex h-10 w-11 shrink-0 items-center justify-center">
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" x2="9" y1="12" y2="12" />
              </svg>
            </span>
            <span
              className={`text-xs font-semibold transition-all duration-200 whitespace-nowrap ${
                isSidebarPinned
                  ? 'opacity-100 translate-x-0'
                  : 'opacity-0 translate-x-2 group-hover/rail:opacity-100 group-hover/rail:translate-x-0'
              }`}
            >
              {signingOut ? 'Locking...' : 'Lock Session'}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell — inner Helios workspace plate over the outer canvas */}
      <div className="sw-plate ml-0 mr-0 flex min-w-0 max-w-[100vw] flex-1 flex-col overflow-hidden md:my-2.5 md:ml-2.5 md:mr-2.5 xl:my-3.5 xl:ml-3 xl:mr-3.5 2xl:my-4 2xl:ml-3 2xl:mr-4">
        {/* Tier 1 High-Visibility Maintenance Active Banner (NEVER locks out Super Admin) */}
        {isRealTier1Admin && maintenanceMode.enabled && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 z-50 flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/40 bg-gradient-to-r from-amber-600 via-amber-500 to-rose-600 px-3.5 py-2 text-xs text-white sm:px-6 shadow-sm"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/20 text-[11px] font-bold">
                ⚠
              </span>
              <span className="truncate font-semibold">
                MAINTENANCE MODE AKTIF — Akses Tier 2–4 sedang dibekukan sementara
                {maintenanceMode.estimatedEnd
                  ? ` · Estimasi: ${maintenanceMode.estimatedEnd}`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              disabled={disablingMaintenance}
              onClick={async () => {
                setDisablingMaintenance(true);
                try {
                  await updateMaintenanceMode({ enabled: false });
                } finally {
                  setDisablingMaintenance(false);
                }
              }}
              className="shrink-0 rounded-full bg-white text-amber-900 hover:bg-amber-50 px-3.5 py-1 text-[11px] font-bold shadow-sm transition-colors disabled:opacity-60"
            >
              {disablingMaintenance ? 'Mematikan...' : 'Matikan Maintenance'}
            </button>
          </div>
        )}

        {/* Explicit POV Preview Floating Banner (only when Super Admin clicks "Lihat POV") */}
        {isPovPreviewMode && (
          <div
            role="status"
            aria-live="polite"
            style={{
              backgroundImage:
                'linear-gradient(90deg, var(--sw-accent-hover) 0%, var(--sw-accent) 50%, var(--sw-accent-hover) 100%)',
              color: 'var(--sw-accent-fg)',
            }}
            className="shrink-0 z-40 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sw-accent-border)] px-3.5 py-2 text-xs sm:px-6"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#D9F99D] animate-pulse" />
              <span className="truncate font-medium">
                Mode Preview POV:{' '}
                <strong className="font-bold">
                  {store.currentViewer.name}
                </strong>{' '}
                <span className="opacity-85">
                  ({activeRole})
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                exitPovPreview();
                router.push('/dashboard/admin');
              }}
              className="sw-btn-solid-white shrink-0 rounded-full bg-white text-[#1F1926] hover:bg-zinc-100 dark:bg-white dark:text-[#1F1926] dark:hover:bg-zinc-100 px-3 py-1 text-[11px] font-semibold shadow-sm transition-transform active:scale-95"
            >
              Kembali ke Super Admin
            </button>
          </div>
        )}

        {/* 2A. Slim Sticky Mobile Header (md:hidden, h-12 px-3) */}
        <header className="md:hidden sticky top-0 shrink-0 h-12 px-3 border-b border-black/5 dark:border-white/[0.06] bg-[#FCFBFD]/95 dark:bg-[#161419]/95 backdrop-blur-xl flex items-center justify-between gap-2 z-30">
          {/* Left: Santher logo + current page title (truncated cleanly) */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Link
              href={defaultRouteForRole}
              prefetch={false}
              aria-label="Santher home"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            >
              <BrandMark className="h-6 w-6" />
            </Link>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold leading-tight text-[#1C181F] dark:text-[#F3EEF2]">
                {currentNavMeta.label}
              </p>
              <p className="truncate text-[9px] font-medium text-[#6E6472] dark:text-[#8E8690]">
                Santher · {store.lastLedgerSyncAt}
              </p>
            </div>
          </div>

          {/* Right: Compact Studio Pill (RBAC) + Search + Theme Toggle + Avatar */}
          <div className="flex shrink-0 items-center gap-1">
            {hasLockedStudioSwitcher ? (
              <div
                title={activeStudioName}
                className="flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#2A1F2D] dark:border-white/10 dark:bg-white/[0.06] dark:text-[#F3EEF2]"
              >
                <StudioAvatar
                  studioId={activeStudioName}
                  sizeClass="w-5 h-5"
                  roundedClass="rounded-md"
                  textClass="text-[8px] font-bold"
                  fallbackClass={STUDIO_ACCENT_DOT[store.activeStudioId]}
                />
                <span className="max-w-[58px] truncate">
                  {STUDIO_SHORT_NAMES[activeStudioName]}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileStudioSheetOpen(true);
                  setMobileProfileSheetOpen(false);
                }}
                aria-label="Pilih Studio"
                className="flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#2A1F2D] transition-colors active:scale-95 dark:border-white/10 dark:bg-white/[0.06] dark:text-[#F3EEF2]"
              >
                <StudioAvatar
                  studioId={activeStudioName}
                  sizeClass="w-5 h-5"
                  roundedClass="rounded-md"
                  textClass="text-[8px] font-bold"
                  fallbackClass={STUDIO_ACCENT_DOT[store.activeStudioId]}
                />
                <span className="max-w-[54px] truncate">
                  {activeStudioDisplayLabel}
                </span>
                <svg
                  className="h-2.5 w-2.5 shrink-0 opacity-70"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            )}

            {/* Search Trigger (⌘K Modal) */}
            <button
              type="button"
              onClick={() => {
                setCommandQuery('');
                setCommandOpen(true);
              }}
              aria-label="Quick Search"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-200/80 bg-zinc-100/90 text-[#6E6472] transition-colors active:scale-95 dark:border-white/10 dark:bg-white/[0.06] dark:text-[#B3A8B1]"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={handleQuickToggleLightDark}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-200/80 bg-zinc-100/90 text-[#6E6472] transition-colors active:scale-95 dark:border-white/10 dark:bg-white/[0.06] dark:text-[#C99EC2]"
            >
              {theme === 'dark' ? (
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2" />
                  <path d="M12 20v2" />
                  <path d="m4.93 4.93 1.41 1.41" />
                  <path d="m17.66 17.66 1.41 1.41" />
                  <path d="M2 12h2" />
                  <path d="M20 12h2" />
                  <path d="m6.34 17.66-1.41 1.41" />
                  <path d="m19.07 4.93-1.41 1.41" />
                </svg>
              ) : (
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                </svg>
              )}
            </button>

            {/* User Avatar -> Mobile Profile/Logout Sheet */}
            <button
              type="button"
              onClick={() => {
                setMobileProfileSheetOpen(true);
                setMobileStudioSheetOpen(false);
                if (isSuperAdmin) void ensureAdminUsersLoaded();
              }}
              aria-label="Profil & Logout"
              className="shrink-0 rounded-full transition-transform active:scale-95 focus:outline-none"
            >
              <UserAvatar
                name={displayName}
                email={store.currentViewer.email ?? userEmail ?? undefined}
                userId={store.currentViewer.id}
                avatarUrl={
                  isAuthHydrated ? (store.currentViewer.avatarUrl ?? null) : null
                }
                size="sm"
              />
            </button>
          </div>
        </header>

        {/* 2A-bis. Mobile Dynamic Island Capsule Strip (< md) — Centered Tactile Control Hub */}
        {isAuthHydrated && activeViewer && (
          <div className="md:hidden shrink-0 flex items-center justify-center px-2.5 py-1.5 border-b border-black/5 dark:border-white/[0.05] bg-[#F7F3F8]/90 dark:bg-[#131115]/90 z-30">
            <DynamicIslandToolbar variant="mobile" />
          </div>
        )}

        {/* 2B. Anti-Collision Desktop Top Floating Bar (md:+) */}
        <header className="hidden md:flex shrink-0 h-12 xl:h-14 px-3 xl:px-5 2xl:px-6 items-center justify-between gap-2 xl:gap-3">
          {/* Left Side: Santher > Current Page Title + Saved Status */}
          <div className="flex min-w-0 items-center gap-2">
            <div className="sw-bar flex min-w-0 max-w-[195px] lg:max-w-[250px] xl:max-w-[350px] 2xl:max-w-none items-center gap-1.5 xl:gap-2 rounded-full px-3 xl:px-4 py-1 xl:py-1.5 text-xs">
              <span className="hidden font-semibold tracking-tight text-[#2A1F2D] lg:inline dark:text-[#F3EEF2]">
                Santher
              </span>
              <span className="hidden text-[#928A96] lg:inline">
                &gt;
              </span>
              <span className="min-w-0 truncate font-semibold text-[#1C181F] dark:text-[#F3EEF2]">
                {currentNavMeta.label}
              </span>
              <TopbarSyncBadge fallbackSavedWib={store.lastLedgerSyncAt} />
              {activePeriodStatus === 'LOCKED' && (
                <span
                  title={
                    isPeriodLockedForCurrentUser
                      ? 'Periode terkunci (Read-only untuk non-Tier 1)'
                      : 'Periode terkunci (Tutup Buku)'
                  }
                  className="hidden items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-sans text-[10px] font-semibold text-amber-700 dark:text-amber-300 xl:inline-flex shrink-0"
                >
                  🔒 Locked
                </span>
              )}
            </div>
          </div>

          {/* Center: Desktop Dynamic Island Control Hub */}
          <div className="flex-1 flex justify-center min-w-0 px-1 xl:px-2">
            {isAuthHydrated && activeViewer && (
              <DynamicIslandToolbar variant="desktop" />
            )}
          </div>

          {/* Right Side: Strict RBAC Studio Badge/Selector + User Profile Pill */}
          <div className="flex shrink-0 items-center gap-1.5 xl:gap-2">
            {/* Strict RBAC Studio Badge / Selector */}
            <div className="relative">
              {hasLockedStudioSwitcher ? (
                <div
                  title={activeStudioName}
                  className="sw-bar flex max-w-[130px] xl:max-w-[165px] items-center gap-1.5 xl:gap-2 rounded-full px-2.5 py-1 xl:px-3 xl:py-1.5 text-xs"
                >
                  <StudioAvatar
                    studioId={activeStudioName}
                    sizeClass="w-6 h-6 xl:w-7 xl:h-7"
                    roundedClass="rounded-lg xl:rounded-xl"
                    textClass="text-[9px] xl:text-[10px] font-bold"
                    fallbackClass={STUDIO_ACCENT_DOT[store.activeStudioId]}
                  />
                  <span className="min-w-0 truncate font-semibold text-[#2A1F2D] dark:text-[#F3EEF2]">
                    {activeStudioDisplayLabel}
                  </span>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setStudioPopoverOpen((prev) => !prev);
                      setProfilePopoverOpen(false);
                    }}
                    aria-expanded={studioPopoverOpen}
                    className="sw-bar flex max-w-[130px] xl:max-w-[165px] items-center gap-1.5 xl:gap-2 rounded-full px-2.5 py-1 xl:px-3 xl:py-1.5 text-xs transition-colors hover:bg-[#845E7D]/[0.05] dark:hover:bg-white/[0.04]"
                  >
                    <StudioAvatar
                      studioId={activeStudioName}
                      sizeClass="w-6 h-6 xl:w-7 xl:h-7"
                      roundedClass="rounded-lg xl:rounded-xl"
                      textClass="text-[9px] xl:text-[10px] font-bold"
                      fallbackClass={STUDIO_ACCENT_DOT[store.activeStudioId]}
                    />
                    <span className="min-w-0 truncate font-semibold text-[#2A1F2D] dark:text-[#F3EEF2]">
                      {activeStudioDisplayLabel}
                    </span>
                    <svg
                      className={`h-3 w-3 xl:h-3.5 xl:w-3.5 shrink-0 text-[#928A96] dark:text-[#8E8690] transition-transform ${
                        studioPopoverOpen ? 'rotate-180 text-[#845E7D] dark:text-[#C99EC2]' : ''
                      }`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>

                    {studioPopoverOpen && (
                      <div className="sw-popover absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-[20px] border text-zinc-900 dark:text-[#F3EEF2] p-1.5">
                        <div className="flex items-center justify-between border-b border-zinc-200/80 px-3 py-2 dark:border-white/[0.08]">
                          <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                            Switch Studio
                          </span>
                          <span className="font-sans text-[10px] font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                            {isStudioLocked
                              ? 'Locked'
                              : formatEcosystemUnitSummary(
                                  filterActiveStudios(
                                    allowedStudioScopes,
                                    store.studioProfiles
                                  ).map((s) => STUDIO_SLUG_TO_ID[s])
                                )}
                          </span>
                        </div>
                        <div className="mt-1 max-h-72 space-y-0.5 overflow-y-auto">
                          {filterActiveStudios(
                            allowedStudioScopes,
                            store.studioProfiles
                          ).map((slug) => {
                            const stId = STUDIO_SLUG_TO_ID[slug];
                            const rec = getSafeStudioMonthlyRecord(store, activeMonth, stId);
                            const monthlyUsd = getStudioSwitcherUsd(
                  rec,
                  store.orderEntries[stId],
                  store.inboxEntries[stId]
                );
                            const eqSummary = getStudioVerifiedEquity(
                              store.equityItemsByStudio[stId] ?? []
                            );
                            const isSelected = store.activeStudioId === slug;
                            const isProject =
                              STUDIO_UNIT_TYPES[stId] === 'project';
                            const viewerOpStudios = store.currentViewer.allowedStudios ?? [];
                            const viewerFinStudios = store.currentViewer.financeStudios ?? [];
                            const isFinanceOnly =
                              viewerTier !== 1 &&
                              viewerFinStudios.includes(slug) &&
                              !viewerOpStudios.includes(slug);
                            const isCompanionOp =
                              viewerTier >= 3 &&
                              viewerOpStudios.includes(slug) &&
                              viewerOpStudios[0] !== slug;

                            return (
                              <button
                                key={slug}
                                type="button"
                                onClick={() => handleSelectStudio(slug)}
                                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                                  isSelected
                                    ? 'bg-[#7E5A79] text-white border border-transparent dark:bg-[#8E6889] dark:text-white'
                                    : 'text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <StudioAvatar
                                    studioId={stId}
                                    sizeClass="w-9 h-9"
                                    roundedClass="rounded-xl"
                                    textClass="text-[11px] font-bold"
                                    fallbackClass={
                                      isSelected
                                        ? 'bg-white/20 text-white'
                                        : STUDIO_ACCENT_DOT[slug]
                                    }
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span
                                        className={`truncate text-[12px] font-semibold ${
                                          isSelected
                                            ? 'text-white'
                                            : 'text-zinc-900 dark:text-zinc-100'
                                        }`}
                                      >
                                        {stId}
                                      </span>
                                      {isProject && (
                                        <span
                                          className={`rounded-full px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                                            isSelected
                                              ? 'bg-white/20 text-white'
                                              : 'bg-[#D4B499]/25 text-[#8A6544] dark:text-[#D4B499]'
                                          }`}
                                        >
                                          Project
                                        </span>
                                      )}
                                      {isFinanceOnly && (
                                        <span
                                          className={`rounded-full px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                                            isSelected
                                              ? 'bg-white/20 text-white'
                                              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                          }`}
                                        >
                                          Finance
                                        </span>
                                      )}
                                      {isCompanionOp && (
                                        <span
                                          className={`rounded-full px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                                            isSelected
                                              ? 'bg-white/20 text-white'
                                              : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#DFC5DA]'
                                          }`}
                                        >
                                          Pendamping
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className={`mt-0.5 truncate font-sans text-[10px] tabular-nums ${
                                        isSelected
                                          ? 'text-white/80'
                                          : 'text-zinc-500 dark:text-zinc-400'
                                      }`}
                                    >
                                      {rec.coordinator} ·{' '}
                                      {formatIDR(eqSummary.verifiedNetIDR)}
                                    </p>
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 font-sans text-[11px] font-semibold tabular-nums tracking-tight ${
                                    isSelected
                                      ? 'text-white'
                                      : 'text-zinc-800 dark:text-zinc-100'
                                  }`}
                                >
                                  {formatUSD(monthlyUsd)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* User Profile Pill (+ Role Simulator Popover for Super Admins) */}
              <div className="relative">
                {isSuperAdmin ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setProfilePopoverOpen((prev) => {
                          const next = !prev;
                          if (next) void ensureAdminUsersLoaded();
                          return next;
                        });
                        setStudioPopoverOpen(false);
                      }}
                      aria-expanded={profilePopoverOpen}
                      className="sw-bar flex items-center gap-1.5 xl:gap-2.5 rounded-full py-0.5 xl:py-1 pr-2.5 xl:pr-3 pl-1 xl:pl-1.5 text-left transition-colors hover:bg-[#845E7D]/[0.05] dark:hover:bg-white/[0.04]"
                    >
                      <UserAvatar
                        name={displayName}
                        email={store.currentViewer.email ?? userEmail ?? undefined}
                        userId={store.currentViewer.id}
                        avatarUrl={
                          isAuthHydrated
                            ? (store.currentViewer.avatarUrl ?? null)
                            : null
                        }
                        size="sm"
                      />
                      <div className="hidden min-w-0 lg:block">
                        <p className="max-w-[100px] xl:max-w-[135px] truncate text-[11px] font-semibold leading-tight text-[#2A1F2D] dark:text-[#F3EEF2]">
                          {displayName}
                        </p>
                        <p className="hidden 2xl:block max-w-[135px] truncate font-sans text-[9px] text-[#6E6472] dark:text-[#B3A8B1]">
                          {activeRole}
                        </p>
                      </div>
                      <svg
                        className="hidden h-3 w-3 text-[#6E6472] dark:text-[#B3A8B1] sm:block"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>

                    {profilePopoverOpen && (
                      <div className="sw-popover absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-[20px] border text-zinc-900 dark:text-[#F3EEF2] p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                            Role Simulator (Tier 1 Super)
                          </span>
                          <span className="rounded-full bg-[#7E5A79] px-2 py-0.5 font-sans text-[9px] font-semibold text-white dark:bg-[#8E6889] dark:text-white">
                            {allowedStudioScopes.length > 0 &&
                            allowedStudioScopes.length >=
                              getActiveStudioIds(
                                store.studioProfiles,
                                STUDIO_SLUG_LIST
                              ).length
                              ? `ALL ${allowedStudioScopes.length}`
                              : `${allowedStudioScopes.length} STUDIO`}
                          </span>
                        </div>

                        <select
                          aria-label="Role Simulator"
                          value={store.currentViewer.id}
                          onChange={(e) => {
                            const selectedId = e.target.value;
                            if (dbCurrentUser && selectedId === dbCurrentUser.id) {
                              exitPovPreview();
                            } else if (dbCurrentUser) {
                              startPovPreview(selectedId);
                            } else {
                              setViewerPreset(selectedId);
                            }
                            setProfilePopoverOpen(false);
                          }}
                          className="h-9 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-900 focus:border-[#7E5A79] focus:outline-none dark:border-white/10 dark:bg-[#1C1920] dark:text-[#F3EEF2]"
                        >
                          {viewerProfiles.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.label}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center justify-between pt-1 border-t border-zinc-200/80 dark:border-white/[0.08] md:hidden">
                          <button
                            type="button"
                            onClick={handleQuickToggleLightDark}
                            className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10 px-3 py-1 text-[11px] font-medium"
                          >
                            {theme === 'dark' ? '☀ Light' : '🌙 Dark'}
                          </button>
                          <button
                            type="button"
                            onClick={handleSignOut}
                            disabled={signingOut}
                            className="rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/20 px-3 py-1 text-[11px] font-semibold"
                          >
                            Lock &amp; Logout
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="sw-bar flex items-center gap-1.5 xl:gap-2.5 rounded-full py-0.5 xl:py-1 pr-2.5 xl:pr-3 pl-1 xl:pl-1.5">
                    <UserAvatar
                      name={displayName}
                      email={store.currentViewer.email ?? userEmail ?? undefined}
                      userId={store.currentViewer.id}
                      avatarUrl={
                        isAuthHydrated
                          ? (store.currentViewer.avatarUrl ?? null)
                          : null
                      }
                      size="sm"
                    />
                    <div className="hidden min-w-0 lg:block">
                      <p className="max-w-[100px] xl:max-w-[135px] truncate text-[11px] font-semibold leading-tight text-[#2A1F2D] dark:text-[#F3EEF2]">
                        {displayName}
                      </p>
                      <p className="hidden 2xl:block max-w-[135px] truncate font-sans text-[9px] text-[#928A96] dark:text-[#8E8690]">
                        {activeRole}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Mobile Sign-Out Button */}
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                aria-label="Lock and sign out"
                className="sw-bar flex h-9 w-9 items-center justify-center rounded-full text-[#6E6472] dark:text-[#8E8690] md:hidden"
              >
                <NavIcon name="lock" className="h-4 w-4" />
              </button>
            </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="sw-main-scroll flex-1 min-w-0 overflow-y-auto overflow-x-hidden bg-transparent px-3 pt-2.5 pb-24 sm:px-4 md:px-4 md:py-3.5 xl:px-6 xl:py-5 2xl:px-7 text-[var(--ink-primary)]">
          {isCurrentRouteHiddenByAdmin ? (
            <div className="min-h-[72vh] flex items-center justify-center p-4 sm:p-8">
              <div className="glass-card w-full max-w-md p-6 sm:p-8 text-center space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[#845E7D]/25 bg-[#845E7D]/10 text-[#845E7D] dark:text-[#C99EC2]">
                  <NavIcon name="lock" className="h-6 w-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Modul ini sedang disembunyikan sementara oleh Admin
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    Seluruh data tetap aman tersimpan. Halaman ini dapat diaktifkan kembali kapan saja oleh Super Admin melalui menu Visibilitas Modul.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
                  <Link
                    href={defaultRouteForRole}
                    prefetch={false}
                    className="w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] text-white px-5 py-2 text-xs font-semibold transition-colors"
                  >
                    Kembali ke Dashboard
                  </Link>
                  {isSuperAdmin && (
                    <Link
                      href="/dashboard/admin"
                      prefetch={false}
                      className="w-full sm:w-auto inline-flex items-center justify-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-4 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition-colors"
                    >
                      Atur Visibilitas Modul
                    </Link>
                  )}
                </div>
              </div>
            </div>
          ) : isManifestLockBlocking ? (
            <div className="min-h-[72vh] flex items-center justify-center p-4 sm:p-8">
              <div className="w-full max-w-lg rounded-[26px] border border-[#845E7D]/35 bg-white/90 dark:bg-[#18151D]/95 backdrop-blur-xl p-6 sm:p-8 shadow-2xl text-center space-y-5">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#845E7D]/15 border border-[#845E7D]/30 text-[#845E7D] dark:text-[#C8A2C0]">
                  <NavIcon name="clipboard" className="h-7 w-7" />
                </div>

                <div className="space-y-2">
                  <span className="inline-block rounded-full bg-[#D4B499]/20 border border-[#D4B499]/40 px-3 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#8A6544] dark:text-[#D4B499]">
                    Wajib Tanggal 1 · Akses Terkunci Sementara
                  </span>
                  <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
                    Submit Manifest {store.activeStudio} Terlebih Dahulu
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    Halo <strong>{store.currentViewer.name}</strong>, Manifest
                    bulanan untuk <strong>{store.activeStudio}</strong> periode{' '}
                    <strong>{store.activeMonth}</strong> belum disubmit. Silakan
                    lengkapi &amp; kirim Manifest untuk membuka seluruh halaman
                    dashboard secara otomatis.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                  <Link
                    href="/dashboard/ops/manifest"
                    prefetch={false}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-6 py-2.5 text-xs font-semibold shadow-md transition-colors"
                  >
                    Isi &amp; Submit Manifest Sekarang &rarr;
                  </Link>
                </div>

                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Begitu Manifest disubmit, seluruh modul dashboard langsung
                  terbuka kembali.
                </p>
              </div>
            </div>
          ) : isMonthlyGateCoordinatorOffPath ? (
            <div className="min-h-[60vh] flex items-center justify-center p-8">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Mengalihkan ke Renstra &amp; Manifestasi...
              </span>
            </div>
          ) : (
            <>
              {activeMonthlyGate?.mode === 'coordinator' && (
                <div className="mb-4 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    Isi Manifestasi &amp; Renstra{' '}
                    {formatPeriodKeyToIndonesianLabel(activeMonthlyGate.periodKey)} dulu untuk
                    membuka website bagi kamu dan member studio.
                  </p>
                  <ul className="mt-1.5 space-y-0.5">
                    {activeMonthlyGate.coordinatorStudios.map((st) => (
                      <li key={st.studioId}>
                        <strong>{st.studioName}</strong>:{' '}
                        {st.manifestFilled ? '✓ Manifestasi' : '⏳ Manifestasi belum'} ·{' '}
                        {st.renstraFilled ? '✓ Renstra' : '⏳ Renstra belum'}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link
                      href="/dashboard/ops/manifest"
                      prefetch={false}
                      className="rounded-full bg-[#845E7D] px-3 py-1 font-semibold text-white hover:bg-[#9B7093]"
                    >
                      Isi Manifestasi
                    </Link>
                    <Link
                      href="/dashboard/ops/renstra"
                      prefetch={false}
                      className="rounded-full bg-[#845E7D] px-3 py-1 font-semibold text-white hover:bg-[#9B7093]"
                    >
                      Isi Renstra
                    </Link>
                    <button
                      type="button"
                      disabled={checkingMonthlyGate}
                      onClick={async () => {
                        setCheckingMonthlyGate(true);
                        try {
                          await refreshMonthlyGate();
                        } finally {
                          setCheckingMonthlyGate(false);
                        }
                      }}
                      className="rounded-full border border-amber-600/40 px-3 py-1 font-semibold disabled:opacity-55"
                    >
                      {checkingMonthlyGate ? 'Memeriksa...' : 'Sudah diisi? Cek lagi'}
                    </button>
                  </div>
                </div>
              )}
              {children}
            </>
          )}
        </main>
      </div>

      {/* 3. Mobile Bottom Bar: Flagship Muted Helios Dock */}
      <DashboardMobileNav
        groups={visibleGroups}
        pathname={pathname}
        onSignOut={handleSignOut}
        signingOut={signingOut}
        isAuthReady={authReady}
      />

      {/* Mobile Studio Switcher Sheet (md:hidden) */}
      {mobileStudioSheetOpen && !hasLockedStudioSwitcher && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md md:hidden"
          onClick={() => setMobileStudioSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Switch Studio"
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-md rounded-t-[24px] border-t p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="mb-3 flex items-center justify-between border-b border-zinc-200/80 pb-2.5 dark:border-white/[0.08]">
              <div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-[#F3EEF2]">
                  Switch Studio
                </p>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  {formatEcosystemUnitSummary(
                    filterActiveStudios(
                      allowedStudioScopes,
                      store.studioProfiles
                    ).map((s) => STUDIO_SLUG_TO_ID[s])
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileStudioSheetOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-100 text-sm text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>
            <div className="max-h-[58vh] space-y-1 overflow-y-auto">
              {filterActiveStudios(
                allowedStudioScopes,
                store.studioProfiles
              ).map((slug) => {
                const stId = STUDIO_SLUG_TO_ID[slug];
                const rec = getSafeStudioMonthlyRecord(store, activeMonth, stId);
                const monthlyUsd = getStudioSwitcherUsd(
                  rec,
                  store.orderEntries[stId],
                  store.inboxEntries[stId]
                );
                const eqSummary = getStudioVerifiedEquity(
                  store.equityItemsByStudio[stId] ?? []
                );
                const isSelected = store.activeStudioId === slug;
                const isProject = STUDIO_UNIT_TYPES[stId] === 'project';
                const viewerOpStudios = store.currentViewer.allowedStudios ?? [];
                const viewerFinStudios = store.currentViewer.financeStudios ?? [];
                const isFinanceOnly =
                  viewerTier !== 1 &&
                  viewerFinStudios.includes(slug) &&
                  !viewerOpStudios.includes(slug);
                const isCompanionOp =
                  viewerTier >= 3 &&
                  viewerOpStudios.includes(slug) &&
                  viewerOpStudios[0] !== slug;
                return (
                  <button
                    key={slug}
                    type="button"
                    onClick={() => handleSelectStudio(slug)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#7E5A79] text-white dark:bg-[#8E6889]'
                        : 'text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <StudioAvatar
                        studioId={stId}
                        sizeClass="w-9 h-9"
                        roundedClass="rounded-xl"
                        textClass="text-[11px] font-bold"
                        fallbackClass={
                          isSelected
                            ? 'bg-white/20 text-white'
                            : STUDIO_ACCENT_DOT[slug]
                        }
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="truncate text-xs font-semibold">
                            {stId}
                          </span>
                          {isProject && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#D4B499]/25 text-[#8A6544] dark:text-[#D4B499]'
                              }`}
                            >
                              Project
                            </span>
                          )}
                          {isFinanceOnly && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                              }`}
                            >
                              Finance
                            </span>
                          )}
                          {isCompanionOp && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#DFC5DA]'
                              }`}
                            >
                              Pendamping
                            </span>
                          )}
                        </div>
                        <p
                          className={`truncate text-[10px] tabular-nums ${
                            isSelected
                              ? 'text-white/80'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {rec.coordinator} · {formatIDR(eqSummary.verifiedNetIDR)}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {formatUSD(monthlyUsd)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile User Profile & Logout Sheet (md:hidden) */}
      {mobileProfileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md md:hidden"
          onClick={() => setMobileProfileSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="User Profile"
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-md space-y-4 rounded-t-[24px] border-t p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="flex items-center justify-between border-b border-zinc-200/80 pb-3 dark:border-white/[0.08]">
              <div className="flex min-w-0 items-center gap-3">
                <UserAvatar
                  name={displayName}
                  email={store.currentViewer.email ?? userEmail ?? undefined}
                  userId={store.currentViewer.id}
                  avatarUrl={
                    isAuthHydrated
                      ? (store.currentViewer.avatarUrl ?? null)
                      : null
                  }
                  size="lg"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-900 dark:text-[#F3EEF2]">
                    {displayName}
                  </p>
                  <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    {activeRole}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileProfileSheetOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-100 text-sm text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>

            {isSuperAdmin && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                    Role Simulator (Tier 1 Super)
                  </span>
                  <span className="rounded-full bg-[#7E5A79] px-2 py-0.5 text-[9px] font-semibold text-white dark:bg-[#8E6889]">
                    {formatEcosystemUnitSummary(
                      allowedStudioScopes.map((s) => STUDIO_SLUG_TO_ID[s])
                    )}
                  </span>
                </div>
                <select
                  aria-label="Role Simulator Mobile"
                  value={store.currentViewer.id}
                  onChange={(e) => {
                    setViewerPreset(e.target.value);
                    setMobileProfileSheetOpen(false);
                  }}
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-900 focus:border-[#7E5A79] focus:outline-none dark:border-white/10 dark:bg-[#1C1920] dark:text-[#F3EEF2]"
                >
                  {viewerProfiles.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={handleQuickToggleLightDark}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/80 bg-zinc-100 text-xs font-semibold text-zinc-800 dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200"
              >
                {theme === 'dark' ? '☀ Light' : '🌙 Dark'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileProfileSheetOpen(false);
                  setThemeModalOpen(true);
                }}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/80 bg-zinc-100 text-xs font-semibold text-zinc-800 dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200"
              >
                <span
                  aria-hidden="true"
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${activeThemeTokens.swatchFrom} 0%, ${activeThemeTokens.swatchTo} 100%)`,
                  }}
                  className="h-3.5 w-3.5 rounded-full border border-black/15 dark:border-white/25"
                />
                <span>Tema</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileProfileSheetOpen(false);
                  handleSignOut();
                }}
                disabled={signingOut}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200/80 bg-rose-50 text-xs font-semibold text-rose-700 disabled:opacity-50 dark:border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300"
              >
                {signingOut ? 'Locking...' : 'Logout'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive ⌘K Quick Command Palette */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 dark:bg-black/65 pt-20 px-4 backdrop-blur-md"
          onClick={() => setCommandOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Quick navigation"
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-lg overflow-hidden rounded-[20px] border text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="flex items-center gap-2.5 border-b border-zinc-200/80 px-4 py-3 dark:border-white/[0.08]">
              <svg
                className="h-4 w-4 text-zinc-500 dark:text-zinc-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                type="text"
                autoFocus
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
                placeholder="Search studios, orders, actions..."
                className="flex-1 bg-transparent text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-[#F3EEF2] dark:placeholder:text-zinc-500"
              />
              <button
                type="button"
                onClick={handleQuickToggleLightDark}
                className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10 px-2.5 py-1 text-[10px] font-semibold"
              >
                {theme === 'dark' ? '☀ Light' : '🌙 Dark'}
              </button>
            </div>

            <div className="max-h-80 space-y-0.5 overflow-y-auto p-2">
              {commandResults.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Tidak ada modul yang cocok.
                </div>
              ) : (
                commandResults.map((item) => (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => {
                      router.push(item.href);
                      setCommandOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2.5">
                      <NavIcon name={item.icon} className="h-4 w-4 text-[#7E5A79] dark:text-[#C99EC2]" />
                      <span className="font-medium">{item.label}</span>
                    </span>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{item.group}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Per-User Discord-Style Color Theme Customizer Modal */}
      <ThemeCustomizerModal
        open={themeModalOpen}
        onClose={() => setThemeModalOpen(false)}
        config={userThemeConfig}
        onChange={handleSelectThemeConfig}
      />
    </div>
  );
}
