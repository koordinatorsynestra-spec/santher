import { describe, expect, it } from 'vitest';
import {
  ensureCurrentWibPeriodInList,
  formatPeriodKeyToIndonesianLabel,
  getCurrentWibPeriodKey,
  getNextPeriodKey,
  resolveDefaultOpenPeriodKey,
  sortPeriodsDescending,
  splitPeriodsForSwitcher,
} from '../lib/period-utils';
import {
  DEFAULT_MODULE_VISIBILITY,
  isRouteVisibleByModuleConfig,
  normalizeModuleVisibility,
} from '../lib/module-visibility';
import {
  createFailClosedInitialAuthState,
  resolveClampedStudioForViewer,
  type ViewerProfile,
} from '../lib/workspace-store';
import {
  getStudioDbCandidates,
  normalizeFreelanceStudioSlug,
  validateAndBuildFreelancerInsertPayload,
} from '../lib/freelance-utils';

describe('1. Dynamic Period Rollover (WIB) & Descending Period Switcher', () => {
  it('computes current WIB month accurately across UTC/WIB midnight boundary (Nov 30 17:00 UTC === Dec 1 00:00 WIB)', () => {
    const nov30Utc1659 = new Date('2026-11-30T16:59:59.000Z'); // 23:59:59 WIB Nov 30
    const dec01Wib0000 = new Date('2026-11-30T17:00:00.000Z'); // 00:00:00 WIB Dec 1

    expect(getCurrentWibPeriodKey(nov30Utc1659)).toBe('2026-11');
    expect(getCurrentWibPeriodKey(dec01Wib0000)).toBe('2026-12');
    expect(formatPeriodKeyToIndonesianLabel('2026-12')).toBe('Desember 2026');
    expect(formatPeriodKeyToIndonesianLabel('2027-01')).toBe('Januari 2027');
    expect(getNextPeriodKey('2026-11')).toBe('2026-12');
    expect(getNextPeriodKey('2026-12')).toBe('2027-01');
  });

  it('auto-provisions current WIB month as OPEN (fx_rate: 17000), sorts descending, and splits newest 4 + archive dropdown', () => {
    const existing = [
      { period_key: '2026-07', label: 'Juli 2026', status: 'LOCKED' as const, fx_rate: 17000 },
      { period_key: '2026-10', label: 'Oktober 2026', status: 'LOCKED' as const, fx_rate: 17000 },
      { period_key: '2026-08', label: 'Agustus 2026', status: 'LOCKED' as const, fx_rate: 17000 },
      { period_key: '2026-11', label: 'November 2026', status: 'OPEN' as const, fx_rate: 17000 },
      { period_key: '2026-09', label: 'September 2026', status: 'LOCKED' as const, fx_rate: 17000 },
    ];

    const dec1Wib = new Date('2026-12-01T01:00:00.000Z');
    const rolled = ensureCurrentWibPeriodInList(existing, dec1Wib, 17000);

    expect(rolled.autoProvisioned).toBe(true);
    expect(rolled.currentWibPeriodKey).toBe('2026-12');
    expect(rolled.periods.map((p) => p.period_key)).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
      '2026-07',
    ]);
    expect(rolled.periods[0]).toEqual({
      period_key: '2026-12',
      label: 'Desember 2026',
      status: 'OPEN',
      fx_rate: 17000,
    });
    expect(resolveDefaultOpenPeriodKey(rolled.periods, dec1Wib)).toBe('2026-12');

    // Switcher splits strictly into newest 4 pills + remaining archive dropdown
    const { quickPeriods, archivedPeriods } = splitPeriodsForSwitcher(
      sortPeriodsDescending(rolled.periods),
      4
    );
    expect(quickPeriods.map((p) => p.period_key)).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
      '2026-09',
    ]);
    expect(archivedPeriods.map((p) => p.period_key)).toEqual([
      '2026-08',
      '2026-07',
    ]);
  });
});

describe('2. Zero-Leak Fail-Closed Initial Auth State & Studio Clamping', () => {
  it('starts strictly fail-closed before /api/auth/me resolves (never defaults to Tier 1 or first unit)', () => {
    const initial = createFailClosedInitialAuthState();
    expect(initial.isAuthHydrated).toBe(false);
    expect(initial.activeViewer).toBeNull();
    expect(initial.activeStudioId).toBe('');
    expect(resolveClampedStudioForViewer(null, 'synestra')).toBe('');
    expect(resolveClampedStudioForViewer(null, 'imajiro')).toBe('');
  });

  it('clamps non-Tier-1 viewer strictly to allowedStudios and overwrites stale cached studio', () => {
    const cloveKoor: ViewerProfile = {
      id: 'user-ibnu',
      label: 'Ibnu Maulana — Koordinator Clove',
      name: 'Ibnu Maulana',
      email: 'ibnu@santer.local',
      role: 'Koordinator',
      roles: ['Koordinator'],
      allowedStudios: ['clove'],
      isCustomTier: 3,
      status: 'Active',
    };

    // Even if localStorage previously held another studio slug, clamping MUST force 'clove'
    expect(resolveClampedStudioForViewer(cloveKoor, 'synestra')).toBe('clove');
    expect(resolveClampedStudioForViewer(cloveKoor, 'imajiro')).toBe('clove');
    expect(resolveClampedStudioForViewer(cloveKoor, 'graviora')).toBe('clove');
    expect(resolveClampedStudioForViewer(cloveKoor, 'clove')).toBe('clove');

    const tier4AdminImajiro: ViewerProfile = {
      id: 'user-admin-ima',
      label: 'Admin Imajiro',
      name: 'Admin Imajiro',
      email: 'admin.ima@santer.local',
      role: 'Admin',
      roles: ['Admin'],
      allowedStudios: ['imajiro'],
      assignedAccounts: ['acc-imajiro-vgen'],
      isCustomTier: 4,
      status: 'Active',
    };
    expect(resolveClampedStudioForViewer(tier4AdminImajiro, 'synestra')).toBe('imajiro');
  });
});

describe('3. Non-Destructive Global Module Visibility (Rumah Usaha Hidden by Default)', () => {
  it('defaults rumah_usaha to false, hiding Rumah Tangga, Household, and Inventory routes while preserving them when toggled true', () => {
    expect(DEFAULT_MODULE_VISIBILITY.rumah_usaha).toBe(false);
    expect(DEFAULT_MODULE_VISIBILITY.info_dokumen).toBe(true);
    expect(DEFAULT_MODULE_VISIBILITY.general_report).toBe(true);

    const hiddenByDefault = [
      '/dashboard/rumah-usaha/santer',
      '/dashboard/finance/household',
      '/dashboard/finance/inventory',
    ];
    for (const route of hiddenByDefault) {
      expect(isRouteVisibleByModuleConfig(route, DEFAULT_MODULE_VISIBILITY)).toBe(false);
    }

    // Core routes remain always visible
    expect(isRouteVisibleByModuleConfig('/dashboard/ops/daily', DEFAULT_MODULE_VISIBILITY)).toBe(true);
    expect(isRouteVisibleByModuleConfig('/dashboard/overview', DEFAULT_MODULE_VISIBILITY)).toBe(true);
    expect(isRouteVisibleByModuleConfig('/dashboard/admin', DEFAULT_MODULE_VISIBILITY)).toBe(true);

    // Toggling rumah_usaha back to true restores RT + Household + Inventory routes non-destructively
    const reEnabled = normalizeModuleVisibility({ rumah_usaha: true });
    expect(reEnabled.rumah_usaha).toBe(true);
    for (const route of hiddenByDefault) {
      expect(isRouteVisibleByModuleConfig(route, reEnabled)).toBe(true);
    }
  });
});

describe('4. Freelancer Validation & Payload Builder (4 Santer Units)', () => {
  it('normalizes Santer unit slugs and builds non-null notes + products/specialties parity payload', () => {
    expect(normalizeFreelanceStudioSlug('clove')).toBe('clove');
    expect(normalizeFreelanceStudioSlug('Clove')).toBe('clove');
    expect(normalizeFreelanceStudioSlug('Synestra')).toBe('synestra');
    expect(getStudioDbCandidates('clove')).toEqual(['clove']);
    expect(getStudioDbCandidates('synestra')).toEqual(['synestra']);

    const cloveResult = validateAndBuildFreelancerInsertPayload({
      studio_id: 'clove',
      account_id: 'acc-clove-slot',
      name: 'Raka Illustrator',
      category: 'Luar (Personal)',
      whatsapp_url: 'https://wa.me/628123456789',
      products: ['Character Sheet', 'Anime Illustration'],
      focus_tags: ['Sketch', 'Line Art', 'Sketch'],
      rating: 5,
      // notes intentionally omitted to verify NOT NULL safety!
    });

    expect(cloveResult.ok).toBe(true);
    if (!cloveResult.ok) return;
    expect(cloveResult.studioSlug).toBe('clove');
    expect(cloveResult.payload).toEqual({
      studio_id: 'clove',
      account_id: 'acc-clove-slot',
      name: 'Raka Illustrator',
      category: 'Luar (Personal)',
      whatsapp_url: 'https://wa.me/628123456789',
      products: ['Character Sheet', 'Anime Illustration'],
      specialties: 'Character Sheet, Anime Illustration',
      focus_tags: ['Sketch', 'Line Art'],
      rating: 5,
      notes: '',
      created_by: null,
    });
    // Guarantee `notes` is NEVER null (fixes live PostgreSQL 23502 NOT NULL failure)
    expect(cloveResult.payload.notes).not.toBeNull();
    expect(typeof cloveResult.payload.notes).toBe('string');

    // Also validates UUID account IDs for newly added live accounts on any other studio
    const imajiroUuidAcc = validateAndBuildFreelancerInsertPayload({
      studio_id: 'imajiro',
      account_id: '550e8400-e29b-41d4-a716-446655440000',
      name: 'Miko Rigger',
      category: 'Dalam (Studio)',
      products: ['Live2D Rig'],
      focus_tags: ['Rigging', 'VBridger'],
      rating: 4,
      notes: null,
    });
    expect(imajiroUuidAcc.ok).toBe(true);
    if (imajiroUuidAcc.ok) {
      expect(imajiroUuidAcc.payload.studio_id).toBe('imajiro');
      expect(imajiroUuidAcc.payload.notes).toBe('');
      expect(imajiroUuidAcc.payload.specialties).toBe('Live2D Rig');
    }

    // Invalid studio / missing name rejected cleanly
    expect(
      validateAndBuildFreelancerInsertPayload({
        studio_id: 'unknown-studio',
        account_id: 'acc-1',
        name: 'Test',
      }).ok
    ).toBe(false);
    expect(
      validateAndBuildFreelancerInsertPayload({
        studio_id: 'clove',
        account_id: 'acc-clove-slot',
        name: '   ',
      }).ok
    ).toBe(false);
  });
});
