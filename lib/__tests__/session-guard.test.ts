import { describe, expect, it } from 'vitest';
import {
  canAccessRumahUsahaUnit,
  getDefaultDashboardRoute,
  getLastMonday07WibUtc,
  isRouteAllowedForUser,
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '../auth/session-guard';

describe('session-guard: Weekly Monday 07:00 WIB Reset', () => {
  it('computes the exact most recent Monday 07:00 WIB (Monday 00:00 UTC) cutoff across the week', () => {
    // Sunday 2026-11-22 23:30:00 WIB -> Monday 2026-11-16 07:00:00 WIB (2026-11-16T00:00:00.000Z)
    expect(
      getLastMonday07WibUtc(new Date('2026-11-22T23:30:00+07:00')).toISOString()
    ).toBe('2026-11-16T00:00:00.000Z');

    // Monday 2026-11-23 02:00:00 WIB (overtime before 07:00 WIB) -> STILL previous Monday 2026-11-16 07:00 WIB
    expect(
      getLastMonday07WibUtc(new Date('2026-11-23T02:00:00+07:00')).toISOString()
    ).toBe('2026-11-16T00:00:00.000Z');

    // Monday 2026-11-23 06:59:59 WIB -> STILL previous Monday 2026-11-16 07:00 WIB
    expect(
      getLastMonday07WibUtc(new Date('2026-11-23T06:59:59+07:00')).toISOString()
    ).toBe('2026-11-16T00:00:00.000Z');

    // Monday 2026-11-23 07:00:00 WIB (exact boundary) -> NEW Monday 2026-11-23 07:00 WIB
    expect(
      getLastMonday07WibUtc(new Date('2026-11-23T07:00:00+07:00')).toISOString()
    ).toBe('2026-11-23T00:00:00.000Z');

    // Wednesday 2026-11-25 14:15:00 WIB -> Monday 2026-11-23 07:00 WIB
    expect(
      getLastMonday07WibUtc(new Date('2026-11-25T14:15:00+07:00')).toISOString()
    ).toBe('2026-11-23T00:00:00.000Z');

    // Year rollover: Thursday 2026-01-01 09:00:00 WIB -> Monday 2025-12-29 07:00 WIB
    expect(
      getLastMonday07WibUtc(new Date('2026-01-01T09:00:00+07:00')).toISOString()
    ).toBe('2025-12-29T00:00:00.000Z');
  });

  it('keeps Sunday 23:30 WIB login valid at Monday 02:00 WIB overtime, and expires it at Monday 07:00:01 WIB', () => {
    const sundayLogin = '2026-11-22T23:30:00+07:00';

    // Valid during Monday 02:00 WIB overtime
    expect(
      isSessionExpiredByWeeklyReset(
        sundayLogin,
        new Date('2026-11-23T02:00:00+07:00')
      )
    ).toBe(false);

    // Still valid at Monday 06:59:59 WIB
    expect(
      isSessionExpiredByWeeklyReset(
        sundayLogin,
        new Date('2026-11-23T06:59:59+07:00')
      )
    ).toBe(false);

    // Expires immediately at Monday 07:00:00 WIB & 07:00:01 WIB
    expect(
      isSessionExpiredByWeeklyReset(
        sundayLogin,
        new Date('2026-11-23T07:00:00+07:00')
      )
    ).toBe(true);
    expect(
      isSessionExpiredByWeeklyReset(
        sundayLogin,
        new Date('2026-11-23T07:00:01+07:00')
      )
    ).toBe(true);
  });

  it('keeps Monday 07:05 WIB login valid all week until next Monday 07:00 WIB', () => {
    const mondayMorningLogin = '2026-11-23T07:05:00+07:00';

    // Valid throughout the week (Wed, Fri, Sun, and next Monday 06:59:59 WIB)
    expect(
      isSessionExpiredByWeeklyReset(
        mondayMorningLogin,
        new Date('2026-11-25T12:00:00+07:00')
      )
    ).toBe(false);
    expect(
      isSessionExpiredByWeeklyReset(
        mondayMorningLogin,
        new Date('2026-11-29T23:59:00+07:00')
      )
    ).toBe(false);
    expect(
      isSessionExpiredByWeeklyReset(
        mondayMorningLogin,
        new Date('2026-11-30T06:59:59+07:00')
      )
    ).toBe(false);

    // Expires on next Monday 07:00:00 WIB
    expect(
      isSessionExpiredByWeeklyReset(
        mondayMorningLogin,
        new Date('2026-11-30T07:00:00+07:00')
      )
    ).toBe(true);
  });

  it('fails closed when lastSignInAt is missing or invalid', () => {
    expect(isSessionExpiredByWeeklyReset(null)).toBe(true);
    expect(isSessionExpiredByWeeklyReset(undefined)).toBe(true);
    expect(isSessionExpiredByWeeklyReset('not-a-date')).toBe(true);
  });

  it('enforces Super Admin session revocation timestamps accurately', () => {
    expect(isSessionRevoked('2026-11-23T08:00:00+07:00', null)).toBe(false);
    expect(
      isSessionRevoked(
        '2026-11-23T08:00:00+07:00',
        '2026-11-23T09:00:00+07:00'
      )
    ).toBe(true);
    expect(
      isSessionRevoked(
        '2026-11-23T09:05:00+07:00',
        '2026-11-23T09:00:00+07:00'
      )
    ).toBe(false);
  });
});

describe('session-guard: 4-Tier + PIC Keuangan Route RBAC', () => {
  it('allows Tier 1 everywhere and defaults to /dashboard/overview', () => {
    expect(getDefaultDashboardRoute(1)).toBe('/dashboard/overview');
    expect(isRouteAllowedForUser('/dashboard/admin', 1)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/household', 1)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/reports', 1)).toBe(true);
  });

  it('blocks Tier 2 & Tier 3 from executive/household/reports/admin routes', () => {
    for (const tier of [2, 3]) {
      expect(getDefaultDashboardRoute(tier)).toBe('/dashboard/ops/daily');
      expect(isRouteAllowedForUser('/dashboard/leaderboard', tier)).toBe(false);
      expect(isRouteAllowedForUser('/dashboard/overview', tier)).toBe(false);
      expect(isRouteAllowedForUser('/dashboard/finance/household', tier)).toBe(false);
      expect(isRouteAllowedForUser('/dashboard/reports', tier)).toBe(false);
      expect(isRouteAllowedForUser('/dashboard/admin', tier)).toBe(false);
      expect(isRouteAllowedForUser('/dashboard/ops/daily', tier)).toBe(true);
      expect(isRouteAllowedForUser('/dashboard/finance/equity', tier)).toBe(true);
    }
  });

  it('restricts Tier 4 Admin to base ops routes unless finance_studio_ids grants PIC Keuangan access', () => {
    // Plain Tier 4 Admin (Info & Dokumen and Renstra are strictly Tier 1-3 only)
    expect(isRouteAllowedForUser('/dashboard/ops/daily', 4, [])).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/ops/weekly', 4, [])).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/ops/renstra', 4, [])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/hub', 4, [])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/sop', 4, [])).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/equity', 4, [])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/finance/payslip', 4, [])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/monthly', 4, [])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/admin', 4, [])).toBe(false);

    // Tier 4 Dual-Role PIC Keuangan
    const picStudios = ['synestra', 'imajiro'];
    expect(isRouteAllowedForUser('/dashboard/ops/daily', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/equity', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/forecasting', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/calendar', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/payslip', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/payroll', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/ops/monthly', 4, picStudios)).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/monthly', 4, picStudios)).toBe(true);

    // Still strictly blocked from restricted modules
    expect(isRouteAllowedForUser('/dashboard/finance/household', 4, picStudios)).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/reports', 4, picStudios)).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/admin', 4, picStudios)).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/leaderboard', 4, picStudios)).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/overview', 4, picStudios)).toBe(false);
  });

  it('enforces Rumah Tangga (santer) RBAC and restricts /dashboard/ops/hub & /dashboard/ops/renstra to Tiers 1-3', () => {
    // Info & Dokumen (/dashboard/ops/hub) and Renstra allowed strictly for Tiers 1-3, blocked for Tier 4
    for (const tier of [1, 2, 3]) {
      expect(isRouteAllowedForUser('/dashboard/ops/hub', tier, [], ['synestra'])).toBe(true);
      expect(isRouteAllowedForUser('/dashboard/ops/renstra', tier, [], ['synestra'])).toBe(true);
    }
    expect(isRouteAllowedForUser('/dashboard/ops/hub', 4, [], ['synestra'])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/renstra', 4, [], ['synestra'])).toBe(false);

    // Tier 1 accesses Financial Rumah Tangga (santer)
    expect(isRouteAllowedForUser('/dashboard/rumah-usaha/santer', 1)).toBe(true);

    // Tier 2 without household_access CANNOT access Rumah Tangga automatically
    expect(canAccessRumahUsahaUnit('santer', 2, ['synestra', 'graviora', 'imajiro', 'clove'])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/rumah-usaha/santer', 2, [], ['synestra', 'graviora', 'imajiro', 'clove'])).toBe(false);

    // Tier 3 & Tier 4 without household_access strictly blocked from /dashboard/rumah-usaha/**
    for (const tier of [3, 4]) {
      expect(isRouteAllowedForUser('/dashboard/rumah-usaha/santer', tier, ['synestra'], ['synestra'], [])).toBe(false);
    }

    // Exact public.users.household_access RBAC Matrix:
    expect(isRouteAllowedForUser('/dashboard/rumah-usaha/santer', 2, [], ['synestra', 'graviora'], ['santer'])).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/rumah-usaha/santer', 4, ['graviora'], ['graviora'], ['santer'])).toBe(true);
  });
});
