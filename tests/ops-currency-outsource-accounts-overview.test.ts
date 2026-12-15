import { describe, expect, it } from 'vitest';
import {
  formatIdrCurrency,
  formatIdrInput,
  formatUsdCurrency,
  formatUsdInput,
  parseDecimalCurrencyInput,
  parseIdrInput,
  sanitizeDecimalDraft,
} from '@/lib/format-currency';
import {
  DEFAULT_FX_RATE,
  formatEngineIdr,
  formatEngineUsd,
  normalizePlatformDisplay,
} from '@/lib/finance-engine';
import {
  computeOutsourceBudgetPedoman,
  computeOutsourceTransferSplitPerArtist,
  deriveOutsourceProjectFlags,
  doesOutsourceEntryHaveUnpaidArtist,
  getDefaultBriefDateForPeriod,
  getTodayWibIsoDate,
} from '@/lib/outsource-utils';
import {
  filterAssignableAccountUsers,
  getDbPlatformFallbackCandidates,
  isAccountsPlatformCheckError,
} from '@/lib/account-platform-utils';
import {
  applyCorePeriodPayloadToStore,
  applyLazyModulePayloadToStore,
  computeOutsourceSummary,
  filterAccountsForViewer,
  formatIDR,
  formatUSD,
  mergeDbStudiosIntoState,
  resetWorkspaceStoreForTest,
  type OutsourceEntry,
  type StudioAccount,
  type ViewerProfile,
} from '@/lib/workspace-store';
import { liveDbRowBuilders } from '@/lib/supabase/live-sync';
import {
  formatSavedWibLabel,
  lookupOverviewPayrollSummary,
  resolveLiveStudioCoordinator,
  resolveOverviewStudioCpmIdr,
  resolveStudioDisplayProfile,
  sanitizeCoordinatorDisplayName,
} from '@/lib/overview-sync-utils';

describe('TASK 1 (#1): Standardized Currency Formatting & 2-Decimal Input Support (Rp & $)', () => {
  it('formats IDR with Indonesian dot thousands separator and USD with US comma + 2-decimal precision', () => {
    expect(formatIdrInput(141_371_216)).toBe('141.371.216');
    expect(formatIdrCurrency(141_371_216)).toBe('Rp 141.371.216');
    expect(formatEngineIdr(141_371_216)).toBe('Rp 141.371.216');
    expect(formatIDR(141_371_216)).toBe('Rp 141.371.216');

    expect(formatUsdInput(8315.95)).toBe('8,315.95');
    expect(formatUsdCurrency(8315.95)).toBe('$8,315.95');
    expect(formatEngineUsd(8315.95)).toBe('$8,315.95');
    expect(formatUSD(8315.95)).toBe('$8,315.95');
    expect(formatUsdCurrency(100.5)).toBe('$100.50');
    expect(formatUsdCurrency(100)).toBe('$100');
    expect(formatUsdCurrency(100, { alwaysTwoDecimals: true })).toBe('$100.00');
  });

  it('parses IDR safely without 100x inflation when decimal suffixes are pasted', () => {
    expect(parseIdrInput('141.371.216')).toBe(141_371_216);
    expect(parseIdrInput('Rp 141.371.216')).toBe(141_371_216);
    expect(parseIdrInput('1.500')).toBe(1_500);
    expect(parseIdrInput('Rp 1.500.000,00')).toBe(1_500_000);
    expect(parseIdrInput('1.500.000,50')).toBe(1_500_001);
    expect(parseIdrInput('1500000.50')).toBe(1_500_001);
    expect(parseIdrInput('1,500,000.00')).toBe(1_500_000);
    expect(parseIdrInput('')).toBe(0);
  });

  it('retains 2 trailing decimal digits (.50 / ,50) during typing and parses accurately on blur', () => {
    expect(sanitizeDecimalDraft('12.')).toBe('12.');
    expect(sanitizeDecimalDraft('12,')).toBe('12.');
    expect(sanitizeDecimalDraft('12.5')).toBe('12.5');
    expect(sanitizeDecimalDraft('12.50')).toBe('12.50');
    expect(sanitizeDecimalDraft('12,50')).toBe('12.50');
    expect(sanitizeDecimalDraft('12.567')).toBe('12.56');
    expect(sanitizeDecimalDraft('8,315.95')).toBe('8315.95');

    expect(parseDecimalCurrencyInput('12.50')).toBe(12.5);
    expect(parseDecimalCurrencyInput('12,50')).toBe(12.5);
    expect(parseDecimalCurrencyInput('8,315.95')).toBe(8315.95);
    expect(parseDecimalCurrencyInput('8.315,95')).toBe(8315.95);
    expect(parseDecimalCurrencyInput('1,250')).toBe(1250);
    expect(parseDecimalCurrencyInput('.75')).toBe(0.75);
    expect(parseDecimalCurrencyInput(',50')).toBe(0.5);
  });
});

describe('TASK 2 (#2): Individual Freelancer Fees + 30% Budget Fee Pedoman in Lempar Kerjaan', () => {
  it('preserves each artist individual fee (1..3) and computes exact AMAN remaining Rp vs 30% pedoman', () => {
    const res = computeOutsourceBudgetPedoman({
      realValueUsd: 200,
      fxRate: DEFAULT_FX_RATE,
      slots: [
        { id: 'slot-1', freelancerName: 'Rara', dealFeeIDR: 300_000 },
        { id: 'slot-2', freelancerName: 'Budi', dealFeeIDR: 250_000 },
        { id: 'slot-3', freelancerName: 'Siti', dealFeeIDR: 150_000 },
      ],
    });

    // 200 * 17000 * 0.30 = 1,020,000
    expect(res.maxBudgetIdr).toBe(1_020_000);
    expect(res.totalDealIdr).toBe(700_000);
    expect(res.dealFeeIdr).toBe(700_000);
    expect(res.remainingIdr).toBe(320_000);
    expect(res.overByIdr).toBe(0);
    expect(res.isOverBudget).toBe(false);
    expect(res.status).toBe('AMAN');
    expect(res.individualFeesIdr).toEqual([
      { id: 'slot-1', freelancerName: 'Rara', dealFeeIDR: 300_000 },
      { id: 'slot-2', freelancerName: 'Budi', dealFeeIDR: 250_000 },
      { id: 'slot-3', freelancerName: 'Siti', dealFeeIDR: 150_000 },
    ]);
  });

  it('flags OVER_BUDGET with exact overage Rp when combined individual artist fees exceed 30% pedoman', () => {
    const res = computeOutsourceBudgetPedoman({
      realValueUsd: 200,
      fxRate: DEFAULT_FX_RATE,
      slots: [
        { id: 'slot-1', freelancerName: 'Rara', dealFeeIDR: 600_000 },
        { id: 'slot-2', freelancerName: 'Budi', dealFeeIDR: 500_000 },
      ],
    });

    expect(res.maxBudgetIdr).toBe(1_020_000);
    expect(res.totalDealIdr).toBe(1_100_000);
    expect(res.dealFeeIdr).toBe(1_100_000);
    expect(res.remainingIdr).toBe(0);
    expect(res.overByIdr).toBe(80_000);
    expect(res.isOverBudget).toBe(true);
    expect(res.status).toBe('OVER_BUDGET');
  });
});

describe('TASK 3 (#3): accounts_platform_check Fallback & Tier 1 Super Admin Full Account Access', () => {
  it('provides ordered DB constraint fallback candidates that round-trip cleanly via normalizePlatformDisplay', () => {
    const webCandidates = getDbPlatformFallbackCandidates('Website');
    expect(webCandidates[0]).toBe('Website');
    expect(webCandidates).toContain('Open Market');
    expect(normalizePlatformDisplay('Open Market')).toBe('Website');

    const otherCandidates = getDbPlatformFallbackCandidates('Lain-lain');
    expect(otherCandidates[0]).toBe('Lain-lain');
    expect(otherCandidates).toContain('Draw Market');
    expect(otherCandidates).toContain('Other');
    expect(normalizePlatformDisplay('Draw Market')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('Other')).toBe('Lain-lain');

    expect(
      isAccountsPlatformCheckError({
        code: '23514',
        message:
          'new row for relation "accounts" violates check constraint "accounts_platform_check"',
      })
    ).toBe(true);
    expect(
      isAccountsPlatformCheckError({
        code: '42501',
        message: 'permission denied',
      })
    ).toBe(false);
  });

  it('allows Tier 1 Super Admin to be selected as PIC Admin and handle any account in any studio', () => {
    const users = [
      {
        id: 'u-sa-1',
        email: 'aqilanaufal45@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        role_label: 'Super Admin',
        tier: 1,
        is_active: true,
        studio_ids: [],
        assigned_account_ids: [],
      },
      {
        id: 'u-imajiro-admin',
        email: 'anggiwave35@gmail.com',
        full_name: 'Anggi Wanda',
        role_label: 'Admin',
        tier: 4,
        is_active: true,
        studio_ids: ['imajiro'],
        assigned_account_ids: ['acc-jobbusikeru'],
      },
      {
        id: 'u-synestra-admin',
        email: 'rara@gmail.com',
        full_name: 'Rara',
        role_label: 'Admin',
        tier: 4,
        is_active: true,
        studio_ids: ['synestra'],
        assigned_account_ids: ['acc-ravier'],
      },
    ];

    const assignableImajiro = filterAssignableAccountUsers(
      users,
      'imajiro',
      new Map([['acc-jobbusikeru', 'imajiro']])
    );
    expect(assignableImajiro.map((u) => u.id)).toEqual([
      'u-sa-1',
      'u-imajiro-admin',
    ]);

    const assignableClove = filterAssignableAccountUsers(
      users,
      'clove',
      new Map()
    );
    expect(assignableClove.map((u) => u.id)).toEqual(['u-sa-1']);

    const superAdminViewer: ViewerProfile = {
      id: 'u-sa-1',
      label: 'Aqila Nofal Aflakhi',
      name: 'Aqila Nofal Aflakhi',
      email: 'aqilanaufal45@gmail.com',
      role: 'Super Admin',
      roles: ['Super Admin'],
      displayRole: 'Super Admin',
      isCustomTier: 1,
      allowedStudios: ['synestra', 'imajiro', 'clove', 'graviora'],
      assignedAccounts: [],
    };
    const emptyOrdersDetail = {
      inProgress: 0,
      inRevision: 0,
      delivered: 0,
      activeOrderItems: [],
      realEarnUsdOverride: null,
      queueCount: 0,
      potentialEarnUsd: 0,
    };
    const emptyLast7Days = {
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
    };
    const accounts: StudioAccount[] = [
      {
        id: 'acc-1',
        name: 'Jobbusikeru',
        platform: 'Etsy',
        handle: '@jobbusikeru',
        adminName: 'Anggi Wanda',
        status: 'Active',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
        ordersDetail: emptyOrdersDetail,
        last7Days: emptyLast7Days,
        kpiChecklist: [],
      },
      {
        id: 'acc-2',
        name: 'Viora',
        platform: 'VGen',
        handle: '@viora',
        adminName: 'Aqila Nofal Aflakhi',
        status: 'Active',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
        ordersDetail: emptyOrdersDetail,
        last7Days: emptyLast7Days,
        kpiChecklist: [],
      },
    ];
    expect(filterAccountsForViewer(superAdminViewer, 'Imajiro', accounts)).toHaveLength(2);
  });
});

describe('TASK 4 (#4): Executive Overview Live Coordinator & CPM Sync', () => {
  it('resolves live HR Koordinator and overrides stale hardcoded names while ignoring Pendamping', () => {
    const hrUsers = [
      {
        id: 'hr-pendamping',
        full_name: 'Fachry Husaeni',
        email: 'fachry@gmail.com',
        role_label: 'Pendamping Studio',
        tier: 2,
        is_active: true,
        studio_ids: ['synestra'],
      },
      {
        id: 'hr-syn-koor',
        full_name: 'Aisyah Putri',
        email: 'aisyah@gmail.com',
        role_label: 'Koordinator Studio',
        tier: 3,
        is_active: true,
        studio_ids: ['synestra'],
      },
      {
        id: 'hr-clv-koor',
        full_name: 'Nadia Kusuma',
        email: 'nadia@gmail.com',
        role_label: 'Koordinator Clove',
        tier: 3,
        is_active: true,
        studio_ids: ['clove'],
      },
    ];

    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Synestra',
        hrUsers,
        fallbackCoordinator: 'Fachry Husaeni',
      })
    ).toBe('Aisyah Putri');

    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Clove',
        hrUsers,
        fallbackCoordinator: 'Zefanya Stevan',
      })
    ).toBe('Nadia Kusuma');

    // Falls back to live Payroll DB Koordinator when HR list has no coordinator for that studio
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Imajiro',
        hrUsers,
        payrollCoordinatorName: 'Bima Saputra',
        fallbackCoordinator: 'Admin Multi',
      })
    ).toBe('Bima Saputra');
  });

  it('syncs Overview CPM from live FF when available and falls back to live Payroll DB when new month FF is empty (never Rp 0)', () => {
    // Live FF items present -> authoritative
    expect(
      resolveOverviewStudioCpmIdr({
        recordCpmIdr: 28_500_000,
        payrollFallbackCpmIdr: 26_000_000,
      })
    ).toBe(28_500_000);

    // Fresh open month (e.g. 2026-12) with empty ff_items -> falls back to live Payroll Database CPM
    expect(
      resolveOverviewStudioCpmIdr({
        recordCpmIdr: 0,
        payrollFallbackCpmIdr: 26_450_000,
      })
    ).toBe(26_450_000);

    // Studio key normalization across aliases
    const summaryMap = {
      synestra: {
        studioKey: 'synestra',
        cpmIdr: 18_750_000,
        koordinatorName: 'Bima Saputra',
        source: 'database' as const,
      },
    };
    expect(
      lookupOverviewPayrollSummary(summaryMap, 'Synestra')?.cpmIdr
    ).toBe(18_750_000);
  });

  it('strictly honors Administrasi Studio (public.studios.coordinator_name) as Priority #1 and never lets multi-studio Tier 2 staff bleed into Synestra or Clove', () => {
    const studioProfiles = {
      Synestra: {
        id: 'Synestra',
        slug: 'synestra',
        name: 'Synestra',
        unitType: 'studio',
        coordinator: 'Fachry Husaeni',
        logoUrl: 'https://cdn.example.com/synestra.webp',
      },
      Clove: {
        id: 'Clove',
        slug: 'clove',
        name: 'Clove',
        unitType: 'studio',
        coordinator: 'Zefanya Stevan Kurniawan',
        logoUrl: 'https://cdn.example.com/clove.webp',
      },
      Graviora: {
        id: 'Graviora',
        slug: 'graviora',
        name: 'Graviora',
        unitType: 'project',
        coordinator: 'Bahar Sukoco',
        logoUrl: 'https://cdn.example.com/graviora.webp',
      },
      Imajiro: {
        id: 'Imajiro',
        slug: 'imajiro',
        name: 'Imajiro',
        unitType: 'studio',
        coordinator: "Dewansyah Putra'",
      },
    };

    const hrUsersWithMultiStudioAndPendamping = [
      {
        id: 'hr-multi-t2',
        full_name: 'Admin Multi Studio',
        email: 'multi@santer.workspace',
        role_label: 'Manajemen & Koordinator Pendamping',
        tier: 2,
        is_active: true,
        studio_ids: ['imajiro', 'synestra', 'clove'],
      },
      {
        id: 'hr-other-syn',
        full_name: 'Aisyah Putri',
        email: 'aisyah@gmail.com',
        role_label: 'Koordinator Studio',
        tier: 3,
        is_active: true,
        studio_ids: ['synestra'],
      },
    ];

    // Priority #1: Administrasi Studio PIC beats Payroll DB and HR
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Synestra',
        studioProfiles,
        hrUsers: hrUsersWithMultiStudioAndPendamping,
        payrollCoordinatorName: 'Admin Multi Studio',
        fallbackCoordinator: 'Admin Multi Studio',
      })
    ).toBe('Fachry Husaeni');

    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Clove',
        studioProfiles,
        hrUsers: hrUsersWithMultiStudioAndPendamping,
        payrollCoordinatorName: 'Admin Multi Studio',
        fallbackCoordinator: 'Zefanya Stevan',
      })
    ).toBe('Zefanya Stevan Kurniawan');

    // Legacy 'Bahar Sukoco' on Graviora resolves to official Koordinator 'Fendi Ardha',
    // while a custom non-Bahar adminCoordinator in Administrasi Studio still takes Priority #1
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Graviora',
        studioProfiles,
        hrUsers: hrUsersWithMultiStudioAndPendamping,
        fallbackCoordinator: 'Bahar Sukoco',
      })
    ).toBe('Fendi Ardha');
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Graviora',
        adminCoordinator: 'Dewi Saputri',
        studioProfiles,
        hrUsers: hrUsersWithMultiStudioAndPendamping,
      })
    ).toBe('Dewi Saputri');

    // Strips trailing quote artifact cleanly
    expect(
      sanitizeCoordinatorDisplayName("Dewansyah Putra'")
    ).toBe('Dewansyah Putra');
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Imajiro',
        studioProfiles,
      })
    ).toBe('Dewansyah Putra');

    // When Administrasi Studio PIC is genuinely blank, multi-studio Tier 1/2 user MUST NOT match
    expect(
      resolveLiveStudioCoordinator({
        studioId: 'Clove',
        studioProfiles: { Clove: { coordinator: '' } },
        hrUsers: hrUsersWithMultiStudioAndPendamping,
        fallbackCoordinator: '-',
      })
    ).toBe('-');
  });

  it('propagates edited studio metadata (name, pic, logoUrl) via public.studios without stale INITIAL_STUDIOS override', () => {
    const seeded = resetWorkspaceStoreForTest({ periodKey: '2026-11' });
    const hydratedState = mergeDbStudiosIntoState(seeded, [
      {
        id: 'synestra',
        name: 'Synestra Studio',
        unit_type: 'Studio',
        rumah_usaha: 'Santer',
        niche: 'Visual Storytelling',
        markets: ['VGen', 'Fiverr'],
        coordinator_name: 'Fachry Husaeni',
        logo_url: 'https://storage.example.com/logos/synestra-live.webp',
      },
      {
        id: 'clove',
        name: 'Clove Creative',
        unit_type: 'Studio',
        rumah_usaha: 'Santer',
        niche: '2D Animation & Live2D',
        markets: ['VGen', 'Ko-fi'],
        coordinator_name: 'Zefanya Stevan Kurniawan',
        logo_url: 'https://storage.example.com/logos/clove-live.webp',
      },
      {
        id: 'graviora',
        name: 'Graviora',
        unit_type: 'Project',
        rumah_usaha: 'Santer',
        niche: 'Ilustrasi GFS',
        markets: ['LTK', 'VGen'],
        coordinator_name: 'Bahar Sukoco',
        logo_url: 'https://storage.example.com/logos/graviora-live.webp',
      },
    ]);

    const cloveProf = resolveStudioDisplayProfile(
      hydratedState.studioProfiles,
      'Clove'
    );
    expect(cloveProf?.name).toBe('Clove Creative');
    expect(cloveProf?.coordinator).toBe('Zefanya Stevan Kurniawan');
    expect(cloveProf?.logoUrl).toBe(
      'https://storage.example.com/logos/clove-live.webp'
    );

    expect(hydratedState.records['November 2026'].Synestra.coordinator).toBe(
      'Fachry Husaeni'
    );
    expect(hydratedState.records['November 2026'].Clove.coordinator).toBe(
      'Zefanya Stevan Kurniawan'
    );
    expect(hydratedState.records['November 2026'].Graviora.coordinator).toBe(
      'Bahar Sukoco'
    );

    // Core period application must preserve live public.studios metadata instead of reverting to seed
    const afterCore = applyCorePeriodPayloadToStore(hydratedState, {
      periodKey: '2026-11',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
    });
    expect(afterCore.records['November 2026'].Graviora.coordinator).toBe(
      'Bahar Sukoco'
    );
    expect(afterCore.studioProfiles.Clove.name).toBe('Clove Creative');
  });

  it('formats Dynamic Island Saved timestamp without duplicate WIB WIB', () => {
    expect(formatSavedWibLabel('00:40 WIB')).toBe('Saved · 00:40 WIB');
    expect(formatSavedWibLabel('00:40')).toBe('Saved · 00:40 WIB');
    expect(formatSavedWibLabel('00:40 WIB WIB')).toBe('Saved · 00:40 WIB');
    expect(formatSavedWibLabel('')).toBe('Saved');
    expect(formatSavedWibLabel(null)).toBe('Saved');
  });
});

describe('TASKS #6 & #7: Per-Artist Paid / Done Transfer Split & Inline Tgl Lempar Round-Trip', () => {
  it('computes Status Transfer & Pembayaran Unpaid per artist slot (Mido Rp 300k Paid + Artist #2 Rp 200k Unpaid)', () => {
    const partialPaidBrief: OutsourceEntry = {
      id: 'out-multi-1',
      studioId: 'Imajiro',
      accountId: 'acc-minttara',
      briefDate: '2026-11-22',
      clientName: 'Lumi',
      platform: 'Ko-fi',
      accountName: 'Minttara / Anggi',
      freelancerName: 'Mido',
      product: 'Full Live2D Model',
      details: 'Sketch + Rigging split',
      executorType: 'Freelance Luar',
      deadline: '2026-12-12',
      realValueUSD: 300,
      budgetFeeIDR: 1_530_000,
      dealFeeIDR: 500_000,
      focusAreas: ['Sketch', 'Rigging'],
      freelancers: [
        {
          id: 'fl-mido',
          freelancerName: 'Mido',
          roleTag: 'Sketch',
          progress: 'Done',
          isDone: true,
          isPaid: true,
          dealFeeUSD: 17.65,
          dealFeeIDR: 300_000,
          executorType: 'Freelance Luar',
        },
        {
          id: 'fl-raka',
          freelancerName: 'Raka',
          roleTag: 'Rigging',
          progress: 'WIP',
          isDone: false,
          isPaid: false,
          dealFeeUSD: 11.76,
          dealFeeIDR: 200_000,
          executorType: 'Freelance Dalam',
        },
      ],
      isDone: false,
      isPaid: false,
    };

    const flagsPartial = deriveOutsourceProjectFlags(partialPaidBrief.freelancers!);
    expect(flagsPartial.isDone).toBe(false);
    expect(flagsPartial.isPaid).toBe(false);
    expect(flagsPartial.paidArtistCount).toBe(1);
    expect(flagsPartial.unpaidArtistCount).toBe(1);
    expect(flagsPartial.hasUnpaidArtist).toBe(true);
    expect(doesOutsourceEntryHaveUnpaidArtist(partialPaidBrief)).toBe(true);

    const splitDirect = computeOutsourceTransferSplitPerArtist([partialPaidBrief]);
    expect(splitDirect.transferredIDR).toBe(300_000);
    expect(splitDirect.transferredCount).toBe(1);
    expect(splitDirect.belumTransferIDR).toBe(200_000);
    expect(splitDirect.belumTransferCount).toBe(1);
    expect(splitDirect.totalTrackableSlots).toBe(2);

    const summaryPartial = computeOutsourceSummary([partialPaidBrief], DEFAULT_FX_RATE);
    expect(summaryPartial.transferSplit.transferredIDR).toBe(300_000);
    expect(summaryPartial.transferSplit.transferredCount).toBe(1);
    expect(summaryPartial.transferSplit.belumTransferIDR).toBe(200_000);
    expect(summaryPartial.transferSplit.belumTransferCount).toBe(1);
    expect(
      summaryPartial.byFreelancer.find((f) => f.freelancerName === 'Mido')
    ).toMatchObject({ paidIDR: 300_000, unpaidIDR: 0, doneCount: 1 });
    expect(
      summaryPartial.byFreelancer.find((f) => f.freelancerName === 'Raka')
    ).toMatchObject({ paidIDR: 0, unpaidIDR: 200_000, doneCount: 0 });

    // Mark Artist #2 paid -> full Rp 500k Transferred (2 Lunas) & Rp 0 Belum Transfer (0 Antre)
    const allPaidBrief: OutsourceEntry = {
      ...partialPaidBrief,
      freelancers: partialPaidBrief.freelancers!.map((s) => ({
        ...s,
        isPaid: true,
      })),
      isPaid: true,
    };
    const flagsAllPaid = deriveOutsourceProjectFlags(allPaidBrief.freelancers!);
    expect(flagsAllPaid.isPaid).toBe(true);
    expect(flagsAllPaid.hasUnpaidArtist).toBe(false);
    expect(doesOutsourceEntryHaveUnpaidArtist(allPaidBrief)).toBe(false);

    const summaryAllPaid = computeOutsourceSummary([allPaidBrief], DEFAULT_FX_RATE);
    expect(summaryAllPaid.transferSplit.transferredIDR).toBe(500_000);
    expect(summaryAllPaid.transferSplit.transferredCount).toBe(2);
    expect(summaryAllPaid.transferSplit.belumTransferIDR).toBe(0);
    expect(summaryAllPaid.transferSplit.belumTransferCount).toBe(0);

    // Legacy brief with project-level isPaid=true and no per-slot isPaid field stays backward-compatible
    const legacyPaidBrief: OutsourceEntry = {
      ...partialPaidBrief,
      id: 'out-legacy-paid',
      isPaid: true,
      freelancers: [
        {
          id: 'fl-legacy-1',
          freelancerName: 'Nara',
          roleTag: 'Full',
          progress: 'Done',
          isDone: true,
          dealFeeUSD: 20,
          dealFeeIDR: 340_000,
        },
      ],
    };
    const legacySummary = computeOutsourceSummary([legacyPaidBrief], DEFAULT_FX_RATE);
    expect(legacySummary.transferSplit.transferredIDR).toBe(340_000);
    expect(legacySummary.transferSplit.transferredCount).toBe(1);
    expect(legacySummary.transferSplit.belumTransferIDR).toBe(0);
    expect(doesOutsourceEntryHaveUnpaidArtist(legacyPaidBrief)).toBe(false);
  });

  it('round-trips per-artist isPaid, isDone, and Tgl Lempar (briefDate) cleanly via buildOutsourceRows + applyLazyModulePayloadToStore (0 SQL)', () => {
    // WIB date helpers
    const fixedUtc = new Date('2026-12-01T18:30:00Z'); // 2026-12-02 01:30 WIB
    expect(getTodayWibIsoDate(fixedUtc)).toBe('2026-12-02');
    expect(getDefaultBriefDateForPeriod('2026-12', fixedUtc)).toBe('2026-12-02');
    expect(getDefaultBriefDateForPeriod('2026-11', fixedUtc)).toBe('2026-11-01');

    const builtRows = liveDbRowBuilders.buildOutsourceRows({
      periodKey: '2026-12',
      dbStudioId: 'imajiro',
      fxRate: DEFAULT_FX_RATE,
      entries: [
        {
          id: '89f8b2f1-2f10-4c6e-91c2-0d5f901a0001',
          accountId: 'acc-minttara',
          accountName: 'Minttara / Anggi',
          platform: 'Ko-fi',
          briefDate: '2026-11-25',
          deadline: '2026-12-15',
          product: 'Character Sheet',
          clientName: 'Yuki',
          realValueUSD: 250,
          dealFeeIDR: 500_000,
          isDone: false,
          isPaid: false,
          freelancers: [
            {
              id: 'fl-1',
              freelancerName: 'Mido',
              roleTag: 'Lineart',
              progress: 'Done',
              isDone: true,
              isPaid: true,
              dealFeeUSD: 17.65,
              dealFeeIDR: 300_000,
              executorType: 'Freelance Luar',
            },
            {
              id: 'fl-2',
              freelancerName: 'Raka',
              roleTag: 'Coloring',
              progress: 'WIP',
              isDone: false,
              isPaid: false,
              dealFeeUSD: 11.76,
              dealFeeIDR: 200_000,
              executorType: 'Freelance Dalam',
            },
          ],
        },
      ],
    });

    expect(builtRows).toHaveLength(1);
    const dbRow = builtRows[0];
    const slot0 = dbRow.freelancers[0] as Record<string, unknown>;
    const slot1 = dbRow.freelancers[1] as Record<string, unknown>;
    expect(slot0.briefDate).toBe('2026-11-25');
    expect(slot0.deadline).toBe('2026-12-15');
    expect(slot0.isDone).toBe(true);
    expect(slot0.isPaid).toBe(true);
    expect(slot0.projectIsDone).toBe(false);
    expect(slot0.projectIsPaid).toBe(false);
    expect(slot1.isDone).toBe(false);
    expect(slot1.isPaid).toBe(false);

    const baseState = resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    const hydrated = applyLazyModulePayloadToStore(
      baseState,
      {
        periodKey: '2026-12',
        module: 'daily',
        inboxEntries: [],
        orderEntries: [],
        outsourceProjects: [
          {
            id: dbRow.id,
            period_key: dbRow.period_key,
            studio_id: dbRow.studio_id,
            order_id: null,
            project_title: dbRow.project_title,
            real_value_usd: dbRow.real_value_usd,
            max_budget_usd: dbRow.max_budget_usd,
            freelancers: dbRow.freelancers,
            total_deal_usd: dbRow.total_deal_usd,
            guardrail_status: dbRow.guardrail_status as 'AMAN' | 'OVER_BUDGET',
            created_by: null,
          },
        ],
      },
      DEFAULT_FX_RATE
    );

    const uiEntries = hydrated.outsourceEntries['Imajiro'] ?? [];
    expect(uiEntries).toHaveLength(1);
    expect(uiEntries[0].briefDate).toBe('2026-11-25');
    expect(uiEntries[0].deadline).toBe('2026-12-15');
    expect(uiEntries[0].isDone).toBe(false);
    expect(uiEntries[0].isPaid).toBe(false);
    expect(uiEntries[0].freelancers?.[0]).toMatchObject({
      freelancerName: 'Mido',
      isDone: true,
      isPaid: true,
      dealFeeIDR: 300_000,
    });
    expect(uiEntries[0].freelancers?.[1]).toMatchObject({
      freelancerName: 'Raka',
      isDone: false,
      isPaid: false,
      dealFeeIDR: 200_000,
    });
  });
});
