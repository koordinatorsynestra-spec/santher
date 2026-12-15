import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  applyLazyModulePayloadToStore,
  computeOutsourceBudgetMetrics,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  type InboxProgressEntry,
  type OutsourceEntry,
} from '@/lib/workspace-store';
import {
  calculateNetWithCustomFee,
  calculateOrderFinancials,
  computeAutoCounter,
  getDefaultPaymentRailForPlatform,
  getPaymentRailOptionsForPlatform,
  INBOX_FEE_CUT_OPTIONS,
} from '@/lib/finance-engine';
import {
  decodeInboxNotesMeta,
  encodeInboxNotesWithMeta,
} from '@/lib/persistence-meta';
import {
  liveDbRowBuilders,
  type DbInboxEntryRow,
  type DbOutsourceProjectRow,
  type LiveCorePeriodPayload,
  type LiveLazyModulePayload,
} from '@/lib/supabase/live-sync';
import { isOutsourceRowDone } from '@/lib/daily-carryover';
import { buildDailyVisualExportData } from '@/lib/visual-export-data';

describe('Daily Sheet Section 3 Features (#9 % Cut, #11 Generalized Payment Rail, #6/#12 Editable Lempar Kerjaan & 2 Sub-Tabs)', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTest();
  });

  it('#9: calculates exact realValueUsd for 5%–50% step 5% custom % Cut, round-trips losslessly through encodeInboxMeta/decodeInboxMeta, and rolls up into Auto-Counter & Weekly W1–W4', () => {
    expect([...INBOX_FEE_CUT_OPTIONS]).toEqual([
      5, 10, 15, 20, 25, 30, 35, 40, 45, 50,
    ]);

    for (const pct of INBOX_FEE_CUT_OPTIONS) {
      expect(calculateNetWithCustomFee(200, pct)).toBe(
        Math.round(200 * (1 - pct / 100) * 100) / 100
      );
      expect(
        calculateOrderFinancials({
          platform: 'VGen',
          agreedUsd: 200,
          feePct: pct,
        }).netRealUsd
      ).toBe(calculateNetWithCustomFee(200, pct));
    }

    // Encode + Decode lossless persistence (0 SQL)
    const encoded = encodeInboxNotesWithMeta('Live2D Full Body', 'PayPal', {
      week: 2,
      date: '2026-12-05',
      feePct: 25,
    });
    const decoded = decodeInboxNotesMeta(encoded);
    expect(decoded.product).toBe('Live2D Full Body');
    expect(decoded.paymentMethod).toBe('PayPal');
    expect(decoded.week).toBe(2);
    expect(decoded.date).toBe('2026-12-05');
    expect(decoded.feePct).toBe(25);

    // End-to-end DB serialization -> hydration -> Auto-Counter -> Weekly W1–W4 rollup
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-synestra-vgen',
        studio_id: 'synestra',
        name: 'Synestra VGen',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const synRecord = baseState.records['November 2026']['Synestra'];
    const vgenAcc =
      synRecord.accounts.find((a) => a.platform === 'VGen') ??
      synRecord.accounts[0]!;

    const inboxRows: InboxProgressEntry[] = [
      {
        id: '33333333-3333-4333-8333-333333333301',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 1,
        date: '2026-11-04',
        clientName: 'Alpha',
        product: 'Chibi Custom',
        agreedValueUSD: 200,
        realValueUSD: calculateNetWithCustomFee(200, 15), // $170
        feePct: 15,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: '33333333-3333-4333-8333-333333333302',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 3,
        date: '2026-11-18',
        clientName: 'Beta',
        product: 'Rigging Rush',
        agreedValueUSD: 400,
        realValueUSD: calculateNetWithCustomFee(400, 40), // $240
        feePct: 40,
        status: 'Place Order',
        paymentMethod: 'PayPal',
      },
    ];

    const builtDbRows = liveDbRowBuilders.buildInboxRows({
      periodKey: '2026-11',
      dbStudioId: 'synestra',
      inbox: inboxRows,
      accountPlatforms: new Map([[vgenAcc.id, vgenAcc.platform]]),
      knownDbAccountIds: new Set([vgenAcc.id]),
    }) as DbInboxEntryRow[];

    const payload: LiveCorePeriodPayload = {
      periodKey: '2026-11',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
      orderEntries: [],
      inboxEntries: builtDbRows,
    };

    const hydrated = applyCorePeriodPayloadToStore(baseState, payload, {
      period_key: '2026-11',
      label: 'November 2026',
      status: 'OPEN',
      fx_rate: 17000,
      locked_at: null,
      locked_by: null,
    });

    const hydratedInboxes = hydrated.inboxEntries['Synestra'] ?? [];
    expect(hydratedInboxes.map((i) => i.feePct)).toEqual([15, 40]);
    expect(hydratedInboxes.map((i) => i.realValueUSD)).toEqual([170, 240]);

    const counter = computeAutoCounter({
      orders: [],
      inboxEntries: hydratedInboxes,
      accountId: vgenAcc.id,
      accounts: [{ id: vgenAcc.id, platform: vgenAcc.platform }],
      fxRate: 17000,
    });
    expect(counter.realizedEarnUsd).toBe(410);

    const rolled = syncOrderAndInboxToStudioRecord(
      hydrated.records['November 2026']['Synestra'],
      [],
      hydratedInboxes
    );
    const rolledAcc = rolled.accounts.find((a) => a.id === vgenAcc.id)!;
    expect(rolledAcc.w1).toBe(170);
    expect(rolledAcc.w2).toBe(0);
    expect(rolledAcc.w3).toBe(240);
    expect(rolledAcc.w4).toBe(0);
  });

  it('#11: generalizes Payment Rail options per market, groups multi-market studios cleanly, and strictly separates LTK from marketplace rail ratios', () => {
    expect(getPaymentRailOptionsForPlatform('VGen')).toEqual([
      'VGen Payments',
      'PayPal',
      'Stripe',
    ]);
    expect(getPaymentRailOptionsForPlatform('Etsy')).toEqual([
      'Etsy Payments',
      'PayPal',
      'Bank Transfer',
    ]);
    expect(getPaymentRailOptionsForPlatform('Fiverr')).toEqual([
      'Fiverr Balance',
      'PayPal',
      'Payoneer',
    ]);
    expect(getPaymentRailOptionsForPlatform('Ko-fi')).toEqual([
      'PayPal',
      'Stripe',
      'Ko-fi Balance',
    ]);
    expect(getPaymentRailOptionsForPlatform('Website')).toEqual([
      'PayPal',
      'Stripe',
      'Wise',
      'Bank Transfer',
    ]);
    expect(getDefaultPaymentRailForPlatform('Etsy')).toBe('Etsy Payments');
    expect(getDefaultPaymentRailForPlatform('Fiverr')).toBe('Fiverr Balance');

    const accounts = [
      { id: 'acc-vgen', name: 'Ravier', platform: 'VGen' },
      { id: 'acc-etsy', name: 'Pinkkurina', platform: 'Etsy' },
      { id: 'acc-fiverr', name: 'Arusaki', platform: 'Fiverr' },
      { id: 'acc-kofi', name: 'Tasyakura', platform: 'Ko-fi' },
      { id: 'acc-web', name: 'PipiPetals', platform: 'Website' },
      { id: 'acc-ltk', name: 'LTK Rigging', platform: 'LTK' },
    ];

    const counter = computeAutoCounter({
      accounts,
      fxRate: 17000,
      orders: [
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'Done',
          isDone: true,
          realValueUSD: 200,
          paymentMethod: 'Fiverr Balance',
        },
      ],
      inboxEntries: [
        {
          accountId: 'acc-vgen',
          platform: 'VGen',
          status: 'Place Order',
          realValueUSD: 300,
          paymentMethod: 'VGen Payments',
        },
        {
          accountId: 'acc-vgen',
          platform: 'VGen',
          status: 'Place Order',
          realValueUSD: 100,
          paymentMethod: 'PayPal',
        },
        {
          accountId: 'acc-etsy',
          platform: 'Etsy',
          status: 'Place Order',
          realValueUSD: 150,
          paymentMethod: 'Etsy Payments',
        },
        {
          accountId: 'acc-kofi',
          platform: 'Ko-fi',
          status: 'Place Order',
          realValueUSD: 120,
          paymentMethod: 'Ko-fi Balance',
        },
        {
          accountId: 'acc-web',
          platform: 'Website',
          status: 'Place Order',
          realValueUSD: 130,
          paymentMethod: 'Wise',
        },
        {
          accountId: 'acc-ltk',
          platform: 'LTK',
          status: 'Place Order',
          realValueUSD: 500,
          paymentMethod: 'LTK (Invoice)',
        },
      ],
    });

    // Total realized includes all 6 ($1500), while non-LTK marketplace rails total strictly $1000
    expect(counter.realizedEarnUsd).toBe(1500);
    expect(counter.paymentRailSplit.nonLtkTotalUsd).toBe(1000);
    expect(counter.paymentRailSplit.ltkExcludedUsd).toBe(500);
    expect(counter.paymentRailSplit.hasLtkActivity).toBe(true);

    const markets = counter.paymentRailSplit.byMarket.map((m) => m.market);
    expect(markets).toEqual(['VGen', 'Fiverr', 'Etsy', 'Website', 'Ko-fi']);
    expect(markets).not.toContain('LTK');

    // VGen sub-rail breakdown: $300 VGen Payments (75%) vs $100 PayPal (25%)
    const vgenMkt = counter.paymentRailSplit.byMarket.find(
      (m) => m.market === 'VGen'
    )!;
    expect(vgenMkt.amountUsd).toBe(400);
    expect(vgenMkt.rails).toEqual([
      {
        rail: 'VGen Payments',
        amountUsd: 300,
        amountIdr: 5100000,
        pct: 75,
      },
      {
        rail: 'PayPal',
        amountUsd: 100,
        amountIdr: 1700000,
        pct: 25,
      },
    ]);

    // Visual export also reflects dynamic multi-market segments excluding LTK
    const visual = buildDailyVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Aqila Nofal Aflakhi',
      activeMonth: 'Desember 2026',
      fxRate: 17000,
      monthlyTargetUsd: 2000,
      accountId: 'ALL',
      visibleAccounts: accounts,
      inboxEntries: [
        {
          accountId: 'acc-vgen',
          week: 1,
          status: 'Place Order',
          realValueUSD: 300,
          paymentMethod: 'VGen Payments',
        },
        {
          accountId: 'acc-etsy',
          week: 2,
          status: 'Place Order',
          realValueUSD: 150,
          paymentMethod: 'Etsy Payments',
        },
        {
          accountId: 'acc-ltk',
          week: 2,
          status: 'Place Order',
          realValueUSD: 500,
          paymentMethod: 'LTK (Invoice)',
        },
      ],
      orderEntries: [],
    });
    expect(visual.paymentRailSegments.map((s) => s.label)).toEqual([
      'VGen',
      'Etsy',
    ]);
  });

  it('#6 & #12: persists per-artist isDone & projectIsDone inside freelancers JSONB (0 SQL), auto-completes project when all artists are Done, and splits Done Project vs Pembayaran tab counts cleanly', () => {
    const baseState = readWorkspaceStore();

    const briefA: OutsourceEntry = {
      id: '44444444-4444-4444-8444-444444444401',
      studioId: 'Imajiro',
      accountId: 'acc-mikeru',
      briefDate: '2026-12-02',
      clientName: 'Nervosities',
      platform: 'VGen',
      accountName: 'Mikeru',
      freelancerName: 'Defran',
      product: 'Stream Overlay Pack',
      details: 'Full animated pack',
      executorType: 'Freelance Luar',
      deadline: '2026-12-20',
      realValueUSD: 300,
      budgetFeeIDR: 1530000,
      dealFeeIDR: 1200000,
      focusAreas: ['Sketch', 'Finishing', 'Animation'],
      freelancers: [
        {
          id: 'slot-a1',
          freelancerName: 'Defran',
          roleTag: 'Sketch',
          progress: 'Done',
          isDone: true,
          dealFeeUSD: 41.18,
          dealFeeIDR: 700000,
          executorType: 'Freelance Luar',
        },
        {
          id: 'slot-a2',
          freelancerName: 'Dini',
          roleTag: 'Finishing',
          progress: 'Done',
          isDone: true,
          dealFeeUSD: 29.41,
          dealFeeIDR: 500000,
          executorType: 'Freelance Dalam',
        },
      ],
      isDone: true,
      isPaid: false,
    };

    const briefB: OutsourceEntry = {
      ...briefA,
      id: '44444444-4444-4444-8444-444444444402',
      clientName: 'Maxlvlnoob',
      product: 'Anime Illustration',
      freelancers: [
        {
          id: 'slot-b1',
          freelancerName: 'Defran',
          roleTag: 'Line Art',
          progress: 'Done',
          isDone: true,
          dealFeeUSD: 29.41,
          dealFeeIDR: 500000,
          executorType: 'Freelance Luar',
        },
        {
          id: 'slot-b2',
          freelancerName: 'Kay',
          roleTag: 'Base Color',
          progress: 'WIP',
          isDone: false,
          dealFeeUSD: 29.41,
          dealFeeIDR: 500000,
          executorType: 'Freelance Luar',
        },
      ],
      isDone: false,
      isPaid: true,
    };

    // Per-artist sum matches brief totalDealIDR
    expect(computeOutsourceBudgetMetrics(briefA, 17000).totalDealIDR).toBe(
      1200000
    );

    const dbOutRows = liveDbRowBuilders.buildOutsourceRows({
      periodKey: '2026-12',
      dbStudioId: 'imajiro',
      fxRate: 17000,
      entries: [briefA, briefB],
    }) as unknown as DbOutsourceProjectRow[];

    expect(dbOutRows).toHaveLength(2);
    // Carry-over helper detects briefA = done (skip) and briefB = unfinished (carry over)
    expect(
      isOutsourceRowDone(
        dbOutRows[0] as unknown as Parameters<typeof isOutsourceRowDone>[0]
      )
    ).toBe(true);
    expect(
      isOutsourceRowDone(
        dbOutRows[1] as unknown as Parameters<typeof isOutsourceRowDone>[0]
      )
    ).toBe(false);

    const lazyPayload: LiveLazyModulePayload = {
      periodKey: '2026-12',
      module: 'daily',
      outsourceProjects: dbOutRows,
    };
    const hydrated = applyLazyModulePayloadToStore(baseState, lazyPayload, 17000);
    const hydratedList = hydrated.outsourceEntries['Imajiro'] ?? [];
    expect(hydratedList).toHaveLength(2);

    const hA = hydratedList.find((r) => r.clientName === 'Nervosities')!;
    const hB = hydratedList.find((r) => r.clientName === 'Maxlvlnoob')!;

    expect(hA.isDone).toBe(true);
    expect(hA.isPaid).toBe(false);
    expect(hA.freelancers?.map((s) => s.isDone)).toEqual([true, true]);

    expect(hB.isDone).toBe(false);
    expect(hB.isPaid).toBe(true);
    expect(hB.freelancers?.map((s) => s.isDone)).toEqual([true, false]);

    // Tab 1 (Done Project) vs Tab 2 (Pembayaran) split counts:
    const belumDone = hydratedList.filter((r) => !r.isDone);
    const doneProjects = hydratedList.filter((r) => r.isDone);
    const unpaid = hydratedList.filter((r) => !r.isPaid);
    const paid = hydratedList.filter((r) => r.isPaid);
    expect(belumDone.map((r) => r.clientName)).toEqual(['Maxlvlnoob']);
    expect(doneProjects.map((r) => r.clientName)).toEqual(['Nervosities']);
    expect(unpaid.map((r) => r.clientName)).toEqual(['Nervosities']);
    expect(paid.map((r) => r.clientName)).toEqual(['Maxlvlnoob']);
  });
});
