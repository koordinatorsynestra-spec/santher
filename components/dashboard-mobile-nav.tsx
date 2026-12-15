'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  setGlobalOpenIslandInstance,
  subscribeGlobalOpenIsland,
} from '@/components/dynamic-island-toolbar';

export interface MobileNavItem {
  label: string;
  href: string;
  badge?: string;
}

export interface MobileNavGroup {
  id: string;
  title: string;
  items: readonly MobileNavItem[];
}

const EASE = [0.22, 1, 0.36, 1] as const;

function isItemActive(pathname: string, href: string) {
  const cleanHref = href.split('?')[0];
  return (
    pathname === cleanHref ||
    (cleanHref === '/dashboard/overview' && pathname === '/dashboard')
  );
}

const SHORT_TAB_LABEL: Record<string, string> = {
  '/dashboard/overview': 'Overview',
  '/dashboard/leaderboard': 'Ranking',
  '/dashboard/ops/hub': 'Info & Dok',
  '/dashboard/ops/daily': 'Daily Sheet',
  '/dashboard/finance/weekly': 'Weekly',
  '/dashboard/finance/monthly': 'Monthly',
  '/dashboard/finance': 'Forecast',
  '/dashboard/finance/equity': 'Ekuitas',
  '/dashboard/finance/payslip': 'Gaji',
  '/dashboard/finance/payslip?tab=invoice': 'Invoice LTK',
  '/dashboard/finance/calendar': 'Kalender',
  '/dashboard/finance/household': 'Rumah Tangga',
  '/dashboard/finance/inventory': 'Inventaris',
  '/dashboard/rumah-usaha/santer': 'Financial Rumah Tangga',
  '/dashboard/rnd': 'Renstra',
  '/dashboard/ops/renstra': 'Renstra',
  '/dashboard/manifest': 'Manifest',
  '/dashboard/ops/manifest': 'Manifest',
  '/dashboard/ops/sop': 'SOP',
  '/dashboard/hr': 'HR',
  '/dashboard/ops/hr': 'HR',
  '/dashboard/reports': 'Reports',
  '/dashboard/admin': 'Admin',
};

function TabGlyph({
  href,
  className = 'h-[18px] w-[18px]',
}: {
  href: string;
  className?: string;
}) {
  const props = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  switch (href.split('?')[0]) {
    case '/dashboard/overview':
      return (
        <svg {...props}>
          <rect width="7" height="7" x="3" y="3" rx="1.5" />
          <rect width="7" height="7" x="14" y="3" rx="1.5" />
          <rect width="7" height="7" x="14" y="14" rx="1.5" />
          <rect width="7" height="7" x="3" y="14" rx="1.5" />
        </svg>
      );
    case '/dashboard/leaderboard':
      return (
        <svg {...props}>
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      );
    case '/dashboard/ops/daily':
      return (
        <svg {...props}>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M3 9h18" />
          <path d="M9 21V9" />
        </svg>
      );
    case '/dashboard/finance/weekly':
      return (
        <svg {...props}>
          <path d="M3 3v18h18" />
          <path d="M7 14v3" />
          <path d="M11 10v7" />
          <path d="M15 12v5" />
          <path d="M19 7v10" />
        </svg>
      );
    case '/dashboard/finance/monthly':
      return (
        <svg {...props}>
          <path d="M3 3v18h18" />
          <rect width="4" height="7" x="7" y="10" rx="1" />
          <rect width="4" height="12" x="15" y="5" rx="1" />
        </svg>
      );
    case '/dashboard/finance/payslip':
      return (
        <svg {...props}>
          <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
          <path d="M8 7h8" />
          <path d="M8 11h8" />
          <path d="M8 15h5" />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
          <polyline points="16 7 22 7 22 13" />
        </svg>
      );
  }
}

/**
 * Flagship Muted Helios Mobile Bottom Navigation Bar (`md:hidden`).
 * Shows up to 4 RBAC-tailored primary quick-access tabs + a 5th "Menu" button
 * that opens a smooth Mobile Slide-Up Drawer with all authorized groups + Lock Session.
 */
export default function DashboardMobileNav({
  groups,
  pathname,
  onSignOut,
  signingOut = false,
  isAuthReady = true,
}: {
  groups: readonly MobileNavGroup[];
  pathname: string;
  onSignOut?: () => void;
  signingOut?: boolean;
  isAuthReady?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  const authorizedGroups = useMemo(
    () => groups.filter((grp) => grp.items.length > 0),
    [groups]
  );

  const allAuthorizedItems = useMemo(
    () => authorizedGroups.flatMap((g) => g.items),
    [authorizedGroups]
  );

  // Pick up to 4 primary quick-access tabs tailored to the viewer's RBAC tier
  const primaryTabs = useMemo(() => {
    const byHref = new Map(allAuthorizedItems.map((it) => [it.href, it]));
    const preferredHrefs = byHref.has('/dashboard/overview')
      ? [
          '/dashboard/overview',
          '/dashboard/ops/daily',
          '/dashboard/finance/monthly',
          '/dashboard/finance',
        ]
      : byHref.has('/dashboard/leaderboard')
        ? [
            '/dashboard/leaderboard',
            '/dashboard/ops/daily',
            '/dashboard/finance/monthly',
            '/dashboard/finance',
          ]
        : [
            '/dashboard/ops/daily',
            '/dashboard/finance/weekly',
            '/dashboard/finance/payslip?tab=invoice',
            '/dashboard/finance/monthly',
            '/dashboard/finance/payslip',
          ];

    const picked: MobileNavItem[] = [];
    const pickedHrefs = new Set<string>();
    for (const href of preferredHrefs) {
      const item = byHref.get(href);
      if (item && picked.length < 4) {
        picked.push(item);
        pickedHrefs.add(item.href);
      }
    }
    for (const item of allAuthorizedItems) {
      if (picked.length >= 4) break;
      if (!pickedHrefs.has(item.href)) {
        picked.push(item);
        pickedHrefs.add(item.href);
      }
    }
    return picked;
  }, [allAuthorizedItems]);

  const isCurrentInPrimary = useMemo(
    () => primaryTabs.some((t) => isItemActive(pathname, t.href)),
    [primaryTabs, pathname]
  );

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    return subscribeGlobalOpenIsland((openId) => {
      if (openId) setMenuOpen(false);
    });
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    setGlobalOpenIslandInstance(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  if (!isAuthReady || authorizedGroups.length === 0) return null;

  return (
    <div className="md:hidden">
      {/* Backdrop while Slide-Up Menu Drawer is open */}
      <AnimatePresence>
        {menuOpen && (
          <motion.button
            type="button"
            aria-label="Close navigation menu"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-40 cursor-default bg-slate-950/45 dark:bg-black/65 backdrop-blur-md"
          />
        )}
      </AnimatePresence>

      {/* Smooth Mobile Slide-Up Drawer with all authorized groups + Lock Session */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            key="mobile-menu-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Santer Workspace Navigation Menu"
            initial={{ opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.24, ease: EASE }}
            className="sw-popover fixed inset-x-2.5 bottom-[calc(66px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-h-[72vh] max-w-md flex-col overflow-hidden rounded-[22px] border text-zinc-900 shadow-2xl dark:text-[#F3EEF2]"
          >
            {/* Drag handle & Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-zinc-200/80 px-4 py-3 dark:border-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#845E7D] dark:bg-[#C8A2C0]" />
                <span className="text-xs font-semibold tracking-wide text-zinc-800 dark:text-[#F3EEF2]">
                  Santer Workspace Navigation
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Tutup menu"
                className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-100 text-sm text-zinc-600 transition-colors hover:bg-zinc-200 dark:bg-white/[0.06] dark:text-zinc-300 dark:hover:bg-white/[0.12]"
              >
                &times;
              </button>
            </div>

            {/* Grouped Authorized Modules */}
            <div className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
              {authorizedGroups.map((group) => (
                <div key={group.id} className="space-y-1">
                  <p className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E5A79] dark:text-[#C8A2C0]">
                    {group.title}
                  </p>
                  <div className="grid grid-cols-1 gap-1">
                    {group.items.map((item) => {
                      const active = isItemActive(pathname, item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={false}
                          aria-current={active ? 'page' : undefined}
                          className={`flex min-h-[42px] items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors ${
                            active
                              ? 'bg-[#845E7D]/15 font-semibold text-[#5E415A] border border-[#845E7D]/30 dark:bg-[#845E7D]/25 dark:text-[#E7D4E3] dark:border-[#C8A2C0]/25'
                              : 'text-zinc-800 border border-transparent hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          <div className="ml-2 flex shrink-0 items-center gap-1.5">
                            {item.badge && (
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                  active
                                    ? 'bg-[#845E7D]/20 text-[#5E415A] dark:bg-white/15 dark:text-[#F3EEF2]'
                                    : 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-400'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                            {active && (
                              <span className="h-1.5 w-1.5 rounded-full bg-[#845E7D] dark:bg-[#C8A2C0]" />
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer: Lock Session (Logout to /) */}
            {onSignOut && (
              <div className="shrink-0 border-t border-zinc-200/80 p-3 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                  disabled={signingOut}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50 px-4 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
                >
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" x2="9" y1="12" y2="12" />
                  </svg>
                  <span>{signingOut ? 'Locking Session...' : 'Lock Session'}</span>
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Flagship Docked Matte Bottom Navigation Bar (compact 58px + safe-area) */}
      <nav
        aria-label="Primary mobile navigation"
        className="fixed bottom-0 inset-x-0 z-50 border-t border-[var(--sw-glass-border)] bg-[var(--sw-sidebar-bg)] backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex h-[58px] max-w-lg items-center justify-around gap-1 px-2">
          {primaryTabs.map((tab) => {
            const active = !menuOpen && isItemActive(pathname, tab.href);
            const shortLabel = SHORT_TAB_LABEL[tab.href] ?? tab.label;

            return (
              <Link
                key={tab.href}
                href={tab.href}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 transition-colors ${
                  active
                    ? 'bg-[#845E7D]/15 text-[#6D4764] dark:bg-[#845E7D]/20 dark:text-[#C8A2C0]'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-[#8E8690] dark:hover:text-[#F3EEF2]'
                }`}
              >
                <TabGlyph href={tab.href} className="h-[17px] w-[17px] shrink-0" />
                <span className="max-w-full truncate text-[10px] font-semibold leading-tight">
                  {shortLabel}
                </span>
              </Link>
            );
          })}

          {/* 5th Tab: Menu Drawer Trigger */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            aria-label="Buka menu navigasi"
            className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 transition-colors ${
              menuOpen || !isCurrentInPrimary
                ? 'bg-[#845E7D]/15 text-[#6D4764] dark:bg-[#845E7D]/20 dark:text-[#C8A2C0]'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-[#8E8690] dark:hover:text-[#F3EEF2]'
            }`}
          >
            {!isCurrentInPrimary && !menuOpen && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-3 h-1.5 w-1.5 rounded-full bg-[#845E7D] dark:bg-[#C8A2C0]"
              />
            )}
            <svg
              className="h-[17px] w-[17px] shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.85"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="4" x2="20" y1="6" y2="6" />
              <line x1="4" x2="20" y1="12" y2="12" />
              <line x1="4" x2="20" y1="18" y2="18" />
            </svg>
            <span className="max-w-full truncate text-[10px] font-semibold leading-tight">
              Menu
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
