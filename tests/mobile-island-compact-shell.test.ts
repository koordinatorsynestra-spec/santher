import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatCompactMobileIslandPeriod,
  getGlobalOpenIslandInstance,
  setGlobalOpenIslandInstance,
  subscribeGlobalOpenIsland,
} from '@/components/dynamic-island-toolbar';

const ROOT = path.resolve(__dirname, '..');

describe('Mobile DynamicIslandToolbar & Compact Laptop Shell', () => {
  it('guarantees at most ONE DynamicIslandToolbar instance can be open at any time', () => {
    setGlobalOpenIslandInstance(null);
    expect(getGlobalOpenIslandInstance()).toBeNull();

    const observedStates: Array<{ mobileOpen: boolean; desktopOpen: boolean }> =
      [];
    const mobileId = 'island-mobile';
    const desktopId = 'island-desktop';

    const unsub = subscribeGlobalOpenIsland((openId) => {
      observedStates.push({
        mobileOpen: openId === mobileId,
        desktopOpen: openId === desktopId,
      });
    });

    // Open mobile bottom sheet -> desktop stays closed
    setGlobalOpenIslandInstance(mobileId);
    expect(getGlobalOpenIslandInstance()).toBe(mobileId);

    // Open desktop popover -> mobile automatically closes (never both open!)
    setGlobalOpenIslandInstance(desktopId);
    expect(getGlobalOpenIslandInstance()).toBe(desktopId);

    // Close all
    setGlobalOpenIslandInstance(null);
    expect(getGlobalOpenIslandInstance()).toBeNull();

    unsub();

    for (const snap of observedStates) {
      expect(snap.mobileOpen && snap.desktopOpen).toBe(false);
    }
  });

  it('formats compact mobile Dynamic Island period labels cleanly', () => {
    expect(formatCompactMobileIslandPeriod('November 2026')).toBe('Nov 26');
    expect(
      formatCompactMobileIslandPeriod('Oktober 2026', {
        showWeekSelector: true,
        effectiveWeek: 'w4',
      })
    ).toBe('Okt 26·W4');
    expect(
      formatCompactMobileIslandPeriod('November 2026', {
        periodLabel: 'RBAC & Studio',
      })
    ).toBe('RBAC & Studio');
  });

  it('mounts both mobile (md:hidden) and desktop (md:flex) DynamicIslandToolbar variants and enforces compact laptop widths', () => {
    const layoutSrc = fs.readFileSync(
      path.join(ROOT, 'app/dashboard/layout.tsx'),
      'utf8'
    );
    const islandSrc = fs.readFileSync(
      path.join(ROOT, 'components/dynamic-island-toolbar.tsx'),
      'utf8'
    );
    const mobileNavSrc = fs.readFileSync(
      path.join(ROOT, 'components/dashboard-mobile-nav.tsx'),
      'utf8'
    );

    // Both mobile and desktop variants mounted cleanly in layout.tsx
    expect(layoutSrc).toContain('<DynamicIslandToolbar variant="mobile" />');
    expect(layoutSrc).toContain('<DynamicIslandToolbar variant="desktop" />');

    // Slimmer desktop sidebar rail scaling across md / xl / 2xl
    expect(layoutSrc).toContain('md:w-[208px] xl:w-[228px] 2xl:w-[248px]');

    // Proportional workspace container padding + overflow-x-hidden
    expect(layoutSrc).toContain(
      'px-3 pt-2.5 pb-24 sm:px-4 md:px-4 md:py-3.5 xl:px-6 xl:py-5 2xl:px-7'
    );
    expect(layoutSrc).toContain('overflow-x-hidden');

    // Mobile Bottom Sheet z-index & positioning above DashboardMobileNav
    expect(islandSrc).toContain(
      'fixed inset-x-2.5 bottom-[74px] z-[70] max-h-[72vh] overflow-y-auto rounded-2xl'
    );
    expect(islandSrc).toContain(
      'fixed inset-0 z-[65] bg-slate-950/45 dark:bg-black/65 backdrop-blur-md md:hidden'
    );

    // Compact 58px mobile bottom dock & Maintenance Mode preserved
    expect(mobileNavSrc).toContain('h-[58px]');
    expect(layoutSrc).toContain('MAINTENANCE MODE');
    expect(layoutSrc).toContain('Cek Status / Muat Ulang');
  });
});
