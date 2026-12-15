import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FX_RATE,
  calculateAdminPerformance,
  calculateHouseholdSummary,
  calculateOrderFinancials,
  calculateOutsourceGuardrail,
  calculatePayslipSummary,
  calculatePayslipTotal,
  calculateRecognizedRevenue,
  calculateRunwayRatio,
  calculateStudioFFSummary,
  calculateTargetProgressPct,
  computeAutoCounter,
  convertIdrToUsdExact,
  getPlatformFeeSpec,
  getPlatformRecognitionMode,
  groupHouseholdJournals,
  idrToUsd,
  isFiverrPlatform,
  isOrderRecognizedAsRevenue,
  roundIdr,
  roundUsd,
  sortInboxEntriesByWeekAsc,
  summarizeAccountMonthly,
  summarizeAccountOrders,
  summarizeStudioLedgerWeek,
  summarizeStudioMonthly,
  summarizeStudioWeekly,
  usdToIdr,
} from '../finance-engine';

describe('1. Precision Helpers & FX Conversions', () => {
  it('rounds USD strictly to 2 decimal places without IEEE-754 drift', () => {
    expect(roundUsd(19.99)).toBe(19.99);
    expect(roundUsd(33.33)).toBe(33.33);
    expect(roundUsd(1.005)).toBe(1.01);
    expect(roundUsd(0.1 + 0.2)).toBe(0.3);
    expect(roundUsd(-12.345)).toBe(-12.35);
    expect(roundUsd(NaN)).toBe(0);
    expect(roundUsd(Infinity)).toBe(0);
    expect(roundUsd(null)).toBe(0);
    expect(roundUsd(undefined)).toBe(0);
    expect(roundUsd(-0)).toBe(0);
  });

  it('rounds IDR strictly to integers and guards NaN/Infinity', () => {
    expect(roundIdr(150000.4)).toBe(150000);
    expect(roundIdr(150000.5)).toBe(150001);
    expect(roundIdr(-250.6)).toBe(-251);
    expect(roundIdr(NaN)).toBe(0);
    expect(roundIdr(undefined)).toBe(0);
  });

  it('converts USD <-> IDR using default Rp 17.000 FX rate or explicit period FX rate', () => {
    expect(DEFAULT_FX_RATE).toBe(17000);
    expect(usdToIdr(100)).toBe(1_700_000);
    expect(usdToIdr(19.99, 17000)).toBe(339_830);
    expect(usdToIdr(100, 16500)).toBe(1_650_000);
    expect(idrToUsd(1_700_000, 17000)).toBe(100);
    expect(idrToUsd(500_000, 17000)).toBe(29.41);
    expect(convertIdrToUsdExact(1_500_000, 17000)).toBe(88.24);
    expect(convertIdrToUsdExact(-50_000, 17000)).toBe(0);
  });
});

describe('2. Marketplace Fee Deductions & Floating-Point Precision (All 8 Platforms)', () => {
  it.each([
    ['VGen', 100, 90, 10, 0.9],
    ['PayPal-VGen', 100, 90, 10, 0.9],
    ['Ko-fi', 100, 90, 10, 0.9],
    ['Open Market', 100, 90, 10, 0.9],
    ['Draw Market', 100, 90, 10, 0.9],
    ['LTK', 100, 100, 0, 1],
    ['Fiverr', 100, 80, 20, 0.8],
    ['Etsy', 100, 65, 35, 0.65],
  ])(
    'applies exact Santer Workspace fee multiplier for %s (%d USD -> %d USD net)',
    (platform, agreedUsd, expectedNet, expectedFee, expectedMultiplier) => {
      const res = calculateOrderFinancials({ platform, agreedUsd });
      expect(res.netMultiplier).toBe(expectedMultiplier);
      expect(res.netRealUsd).toBe(expectedNet);
      expect(res.feeUsd).toBe(expectedFee);
      expect(res.netRealIdr).toBe(usdToIdr(expectedNet, DEFAULT_FX_RATE));
    }
  );

  it('normalizes platform casing and whitespace', () => {
    expect(getPlatformFeeSpec('  fIvErR  ').netMultiplier).toBe(0.8);
    expect(getPlatformFeeSpec('ETSY').netMultiplier).toBe(0.65);
    expect(getPlatformFeeSpec('ko-fi').netMultiplier).toBe(0.9);
    expect(getPlatformFeeSpec('open market').netMultiplier).toBe(0.9);
    expect(getPlatformFeeSpec('draw market').netMultiplier).toBe(0.9);
    expect(getPlatformFeeSpec('ltk').netMultiplier).toBe(1);
    expect(getPlatformFeeSpec('ltk').feeRate).toBe(0);
    expect(getPlatformFeeSpec('vgen', 'Paypal').platform).toBe('PayPal-VGen');
  });

  it('preserves strict 2-decimal precision for fractional prices ($19.99, $33.33) and boostTipUsd', () => {
    const vgen1999 = calculateOrderFinancials({
      platform: 'VGen',
      agreedUsd: 19.99,
      boostTipUsd: 5.5,
    });
    expect(vgen1999.netRealUsd).toBe(17.99); // 19.99 * 0.90 = 17.991 -> 17.99
    expect(vgen1999.feeUsd).toBe(2); // 19.99 - 17.99 = 2.00
    expect(vgen1999.totalNetWithTipUsd).toBe(23.49);

    const etsy3333 = calculateOrderFinancials({
      platform: 'Etsy',
      agreedUsd: 33.33,
    });
    expect(etsy3333.netRealUsd).toBe(21.66); // 33.33 * 0.65 = 21.6645 -> 21.66
    expect(etsy3333.feeUsd).toBe(11.67);

    const fiverr3333 = calculateOrderFinancials({
      platform: 'Fiverr',
      agreedUsd: 33.33,
    });
    expect(fiverr3333.netRealUsd).toBe(26.66); // 33.33 * 0.80 = 26.664 -> 26.66
  });
});

describe('3. Revenue Recognition — Upfront vs On-Done (Fiverr)', () => {
  it('classifies Fiverr as on_done and all non-Fiverr platforms as upfront', () => {
    expect(isFiverrPlatform('Fiverr')).toBe(true);
    expect(getPlatformRecognitionMode('Fiverr')).toBe('on_done');
    for (const p of ['VGen', 'Ko-fi', 'Open Market', 'Draw Market', 'Etsy', 'LTK']) {
      expect(isFiverrPlatform(p)).toBe(false);
      expect(getPlatformRecognitionMode(p)).toBe('upfront');
    }
  });

  it('recognizes non-Fiverr platforms immediately on WIP (Upfront) and excludes Canceled ($0)', () => {
    const upfrontPlatforms = [
      { platform: 'VGen', agreedUsd: 100, expectedNet: 90 },
      { platform: 'Ko-fi', agreedUsd: 100, expectedNet: 90 },
      { platform: 'Open Market', agreedUsd: 100, expectedNet: 90 },
      { platform: 'Draw Market', agreedUsd: 100, expectedNet: 90 },
      { platform: 'Etsy', agreedUsd: 100, expectedNet: 65 },
      { platform: 'LTK', agreedUsd: 100, expectedNet: 100 },
    ];

    for (const item of upfrontPlatforms) {
      expect(
        isOrderRecognizedAsRevenue({ platform: item.platform, status: 'WIP' })
      ).toBe(true);
      const wip = calculateRecognizedRevenue({
        platform: item.platform,
        status: 'WIP',
        agreedUsd: item.agreedUsd,
      });
      expect(wip.recognized).toBe(true);
      expect(wip.recognizedUsd).toBe(item.expectedNet);
      expect(wip.pendingFiverrUsd).toBe(0);

      const canceled = calculateRecognizedRevenue({
        platform: item.platform,
        status: 'Canceled',
        agreedUsd: item.agreedUsd,
      });
      expect(canceled.recognized).toBe(false);
      expect(canceled.isCanceled).toBe(true);
      expect(canceled.recognizedUsd).toBe(0);
      expect(canceled.totalRecognizedUsd).toBe(0);
      expect(canceled.pendingFiverrUsd).toBe(0);
    }
  });

  it('holds Fiverr WIP/Revision/Queue/Waitlist at $0 recognized (pendingFiverrUsd) and recognizes 80% on Done', () => {
    for (const pendingStatus of ['Queue', 'WIP', 'Revision', 'Waitlist']) {
      const res = calculateRecognizedRevenue({
        platform: 'Fiverr',
        status: pendingStatus,
        agreedUsd: 200,
      });
      expect(res.recognized).toBe(false);
      expect(res.recognizedUsd).toBe(0);
      expect(res.totalRecognizedUsd).toBe(0);
      expect(res.pendingFiverrUsd).toBe(160); // 80% of $200 held until Done
    }

    const done = calculateRecognizedRevenue({
      platform: 'Fiverr',
      status: 'Done',
      agreedUsd: 200,
      boostTipUsd: 25,
    });
    expect(done.recognized).toBe(true);
    expect(done.recognizedUsd).toBe(160);
    expect(done.totalRecognizedUsd).toBe(185);
    expect(done.pendingFiverrUsd).toBe(0);

    const fiverrCanceled = calculateRecognizedRevenue({
      platform: 'Fiverr',
      status: 'Canceled',
      agreedUsd: 200,
    });
    expect(fiverrCanceled.recognizedUsd).toBe(0);
    expect(fiverrCanceled.pendingFiverrUsd).toBe(0);
  });

  it('strictly separates Upfront Inbox Progress (revenue) from Order Progress (carry-over work tracker) while preserving Fiverr On-Done', () => {
    const inboxEntries = [
      {
        accountId: 'acc-vgen',
        platform: 'VGen',
        status: 'Place Order',
        agreedValueUSD: 200, // -10% -> $180 realized
        paymentMethod: 'Paypal',
      },
      {
        accountId: 'acc-vgen',
        platform: 'VGen',
        status: 'Ongoing', // NOT Place Order -> $0
        agreedValueUSD: 500,
        paymentMethod: 'VGen Payments',
      },
    ];
    const orders = [
      {
        accountId: 'acc-vgen',
        platform: 'VGen',
        status: 'WIP',
        agreedValueUSD: 200, // carry-over work tracker -> NEVER added to realizedUsd
        boostTipUSD: 10,
        partialUSD: 50,
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-fiverr',
        platform: 'Fiverr',
        status: 'WIP',
        agreedValueUSD: 300, // $240 pending Fiverr
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-fiverr',
        platform: 'Fiverr',
        status: 'Done',
        isDone: true,
        agreedValueUSD: 100, // $80 realized Fiverr Done
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-vgen',
        platform: 'VGen',
        status: 'Canceled',
        agreedValueUSD: 500,
        paymentMethod: 'Paypal',
      },
    ];

    const summary = summarizeAccountOrders(orders, 17000, { inboxEntries });
    // VGen Inbox Place Order = 180 (PayPal) + VGen Order boost 10 (VGen Payments); Fiverr Done = 80 (VGen Payments); Fiverr WIP = 240 pending; Canceled = 0
    // VGen Order Progress carries boost 10 (included in realizedEarnUsd/weeklyRollupUsd/paymentRailSplit) + partial 50 (strictly excluded)
    expect(summary.realizedEarnUsd).toBe(270);
    expect(summary.realizedEarnCount).toBe(2);
    expect(summary.boostUsd).toBe(10);
    expect(summary.boostCount).toBe(1);
    expect(summary.partialUsd).toBe(50);
    expect(summary.partialCount).toBe(1);
    expect(summary.milestoneUsd).toBe(0);
    expect(summary.milestoneCount).toBe(0);
    expect(summary.milestoneTotalUsd).toBe(0);
    expect(summary.weeklyRollupUsd).toBe(270);
    expect(summary.totalRecognizedUsd).toBe(270);
    expect(summary.totalRecognizedIdr).toBe(4_590_000);
    expect(summary.pendingFiverrUsd).toBe(240);
    expect(summary.paymentRailSplit.paypal).toBe(180);
    expect(summary.paymentRailSplit.vgenPayments).toBe(90);
    expect(summary.statusCounts.canceledCount).toBe(1);

    // Fiverr On-Done adds boostTipUSD at most once when isDone === true, and 0 while WIP
    const fiverrWipBoost = computeAutoCounter({
      orders: [
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'WIP',
          isDone: false,
          agreedValueUSD: 100,
          boostTipUSD: 15,
          paymentMethod: 'VGen Payments',
        },
      ],
      inboxEntries: [],
      accountId: 'acc-fiverr',
    });
    expect(fiverrWipBoost.realizedEarnUsd).toBe(0);
    expect(fiverrWipBoost.boostUsd).toBe(0);
    expect(fiverrWipBoost.pendingFiverrUsd).toBe(80);

    const fiverrDoneBoost = computeAutoCounter({
      orders: [
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'Done',
          isDone: true,
          agreedValueUSD: 100,
          boostTipUSD: 15,
          paymentMethod: 'VGen Payments',
        },
      ],
      inboxEntries: [],
      accountId: 'acc-fiverr',
    });
    expect(fiverrDoneBoost.realizedEarnUsd).toBe(95);
    expect(fiverrDoneBoost.boostUsd).toBe(15);
    expect(fiverrDoneBoost.paymentRailSplit.vgenPayments).toBe(95);

    const weeklyAuto = summarizeStudioWeekly(orders, null, 17000, { inboxEntries });
    expect(weeklyAuto.weekUsd).toBe(270);
    expect(weeklyAuto.isManualOverride).toBe(false);

    const weeklyOverride = summarizeStudioWeekly(orders, 500, 17000, { inboxEntries });
    expect(weeklyOverride.weekUsd).toBe(500);
    expect(weeklyOverride.weekIdr).toBe(8_500_000);
    expect(weeklyOverride.isManualOverride).toBe(true);

    const accs = [
      { w1: 100.25, w2: 200.5, w3: 50.25, w4: 149 },
      { w1: 50, w2: 50, w3: 50, w4: 50 },
    ];
    expect(summarizeAccountMonthly(accs[0], 17000).monthlyUsd).toBe(500);
    expect(summarizeStudioLedgerWeek(accs, 'w1')).toBe(150.25);
    const monthly = summarizeStudioMonthly(accs, 17000);
    expect(monthly.totalUsd).toBe(700);
    expect(monthly.totalIdr).toBe(11_900_000);
  });

  it('Scenario A (Upfront VGen case): 2 non-Milestone Inbox rows ($124.2 + $105.3) + 1 Order Partial $250 -> realized=229.5, milestone=0, partial=250, targetPct=11% (NOT 24%)', () => {
    const inboxEntries = [
      {
        accountId: 'acc-synestra-vgen',
        platform: 'VGen',
        product: 'Character Sheet',
        status: 'Place Order',
        agreedValueUSD: 138,
        realValueUSD: 124.2,
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-synestra-vgen',
        platform: 'VGen',
        product: 'Anime Illustration',
        status: 'Place Order',
        agreedValueUSD: 117,
        realValueUSD: 105.3,
        paymentMethod: 'Paypal',
      },
    ];
    const orders = [
      {
        accountId: 'acc-synestra-vgen',
        platform: 'VGen',
        product: 'Carry-over Commission',
        status: 'WIP',
        isDone: false,
        realValueUSD: 500,
        partialUSD: 250,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
    ];

    const counter = computeAutoCounter({
      orders,
      inboxEntries,
      accountId: 'acc-synestra-vgen',
      fxRate: 17000,
    });

    expect(counter.realizedEarnUsd).toBe(229.5);
    expect(counter.realizedEarnCount).toBe(2);
    expect(counter.milestoneUsd).toBe(0);
    expect(counter.milestoneCount).toBe(0);
    expect(counter.partialUsd).toBe(250);
    expect(counter.partialCount).toBe(1);
    expect(counter.boostUsd).toBe(0);
    expect(counter.boostCount).toBe(0);
    expect(counter.weeklyRollupUsd).toBe(229.5);
    expect(
      roundUsd(counter.paymentRailSplit.vgenPayments + counter.paymentRailSplit.paypal)
    ).toBe(229.5);

    // Target Bulanan strictly uses Realized Earn ONLY: round(229.5 / 2000 * 100) = 11% (NOT 479.5 / 2000 = 24%)
    const targetPctWith250Partial = calculateTargetProgressPct(
      counter.realizedEarnUsd,
      2000
    );
    expect(targetPctWith250Partial).toBe(11);

    // Adding $500 more to Partial MUST leave Realized Earn and Target Bulanan % completely unchanged
    const counterWith750Partial = computeAutoCounter({
      orders: [{ ...orders[0], partialUSD: 750 }],
      inboxEntries,
      accountId: 'acc-synestra-vgen',
      fxRate: 17000,
    });
    expect(counterWith750Partial.realizedEarnUsd).toBe(229.5);
    expect(counterWith750Partial.partialUsd).toBe(750);
    expect(
      calculateTargetProgressPct(counterWith750Partial.realizedEarnUsd, 2000)
    ).toBe(11);
  });

  it('Scenario B (Google Sheet COUNTER VGEN_3 exact numbers): 1 Milestone Inbox ($168 -> $151.20 PayPal) + 12 carry-over orders (7 Queue $2,560.61, 5 Done $876.96, 1 Partial $250, 0 Boost)', () => {
    const inboxEntries = [
      {
        accountId: 'acc-vgen-1',
        platform: 'VGen',
        product: 'Milestone',
        status: 'Place Order',
        agreedValueUSD: 168, // -10% -> $151.20
        paymentMethod: 'PayPal',
      },
    ];

    // 7 Queue carry-over orders totaling exactly $2,560.61 (1 of them has Partial $250.00)
    const queueOrders = [
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'WIP', isDone: false, realValueUSD: 500.0, partialUSD: 250.0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'WIP', isDone: false, realValueUSD: 450.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'WIP', isDone: false, realValueUSD: 400.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Revision', isDone: false, realValueUSD: 350.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'WIP', isDone: false, realValueUSD: 320.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Waitlist', isDone: false, realValueUSD: 290.61, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'WIP', isDone: false, realValueUSD: 250.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
    ];

    // 5 Done carry-over orders totaling exactly $876.96
    const doneOrders = [
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Done', isDone: true, realValueUSD: 200.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Done', isDone: true, realValueUSD: 180.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Done', isDone: true, realValueUSD: 175.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Done', isDone: true, realValueUSD: 165.0, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-vgen-1', platform: 'VGen', status: 'Done', isDone: true, realValueUSD: 156.96, partialUSD: 0, boostTipUSD: 0, paymentMethod: 'VGen Payments' },
    ];

    const allCarryOverOrders = [...queueOrders, ...doneOrders];
    expect(allCarryOverOrders).toHaveLength(12);
    expect(
      roundUsd(allCarryOverOrders.reduce((sum, o) => sum + o.realValueUSD, 0))
    ).toBe(3437.57);

    const counter = computeAutoCounter({
      orders: allCarryOverOrders,
      inboxEntries,
      accountId: 'acc-vgen-1',
      fxRate: 17000,
    });

    expect(counter.realizedEarnUsd).toBe(151.2);
    expect(counter.realizedEarnCount).toBe(1);
    expect(counter.milestoneUsd).toBe(151.2);
    expect(counter.milestoneCount).toBe(1);
    expect(counter.partialUsd).toBe(250);
    expect(counter.partialCount).toBe(1);
    expect(counter.boostUsd).toBe(0);
    expect(counter.boostCount).toBe(0);
    expect(counter.queueCount).toBe(7);
    expect(counter.queueValueUsd).toBe(2560.61);
    expect(counter.doneCount).toBe(5);
    expect(counter.doneValueUsd).toBe(876.96);
    expect(counter.paymentRailSplit.paypal).toBe(151.2);
    expect(counter.paymentRailSplit.vgenPayments).toBe(0);
    expect(counter.weeklyRollupUsd).toBe(151.2); // ZERO bleed from $3,437.57 carry-over orders!
  });

  it('Scenario C: sorts Inbox Progress strictly W1 -> W2 -> W3 -> W4 with date ASC and stable tie-breaking', () => {
    const unsorted = [
      { id: 'r-w4', week: 4, date: '2026-11-24' },
      { id: 'r-w2-late', week: 2, date: '2026-11-12' },
      { id: 'r-w1-b', week: 1, date: '2026-11-03' },
      { id: 'r-w3', week: 3, date: '2026-11-18' },
      { id: 'r-w1-a', week: 1, date: '2026-11-01' },
      { id: 'r-w1-b-2', week: 1, date: '2026-11-03' },
      { id: 'r-w2-early', week: 2, date: '2026-11-09' },
    ];
    const sorted = sortInboxEntriesByWeekAsc(unsorted);
    expect(sorted.map((r) => r.id)).toEqual([
      'r-w1-a',
      'r-w1-b',
      'r-w1-b-2',
      'r-w2-early',
      'r-w2-late',
      'r-w3',
      'r-w4',
    ]);
  });
});

describe('4. Lempar Kerjaan / Outsource 30% Budget Guardrail', () => {
  it('supports 1, 2, and 3 freelancers and marks exact 30% boundary as AMAN', () => {
    const oneFl = calculateOutsourceGuardrail({
      realValueUsd: 100,
      freelancers: [{ freelancerName: 'Umar', dealFeeUsd: 30 }],
    });
    expect(oneFl.maxBudgetUsd).toBe(30);
    expect(oneFl.totalDealUsd).toBe(30);
    expect(oneFl.remainingBudgetUsd).toBe(0);
    expect(oneFl.status).toBe('AMAN');

    const twoFl = calculateOutsourceGuardrail({
      realValueUsd: 200,
      freelancers: [
        { freelancerName: 'A', dealFeeUsd: 25 },
        { freelancerName: 'B', dealFeeUsd: 35 },
      ],
    });
    expect(twoFl.maxBudgetUsd).toBe(60);
    expect(twoFl.totalDealUsd).toBe(60);
    expect(twoFl.remainingBudgetUsd).toBe(0);
    expect(twoFl.status).toBe('AMAN');

    const threeFl = calculateOutsourceGuardrail({
      realValueUsd: 500,
      freelancers: [
        { freelancerName: 'A', dealFeeUsd: 50 },
        { freelancerName: 'B', dealFeeUsd: 50 },
        { freelancerName: 'C', dealFeeUsd: 50 },
      ],
    });
    expect(threeFl.maxBudgetUsd).toBe(150);
    expect(threeFl.totalDealUsd).toBe(150);
    expect(threeFl.status).toBe('AMAN');
  });

  it('flags 30.01% as OVER_BUDGET', () => {
    const over = calculateOutsourceGuardrail({
      realValueUsd: 100,
      freelancers: [{ freelancerName: 'A', dealFeeUsd: 30.01 }],
    });
    expect(over.maxBudgetUsd).toBe(30);
    expect(over.totalDealUsd).toBe(30.01);
    expect(over.remainingBudgetUsd).toBe(-0.01);
    expect(over.status).toBe('OVER_BUDGET');
    expect(over.isOverBudget).toBe(true);
  });

  it('strictly clamps more than 3 freelancers to the first 3 slots', () => {
    const clamped = calculateOutsourceGuardrail({
      realValueUsd: 300, // maxBudget = $90
      freelancers: [
        { freelancerName: 'FL1', dealFeeUsd: 20 },
        { freelancerName: 'FL2', dealFeeUsd: 20 },
        { freelancerName: 'FL3', dealFeeUsd: 20 },
        { freelancerName: 'FL4-IGNORED', dealFeeUsd: 999 },
        { freelancerName: 'FL5-IGNORED', dealFeeUsd: 500 },
      ],
    });
    expect(clamped.freelancers).toHaveLength(3);
    expect(clamped.totalDealUsd).toBe(60);
    expect(clamped.remainingBudgetUsd).toBe(30);
    expect(clamped.status).toBe('AMAN');
  });
});

describe('5. Admin Performance — Bonus & Commission (Spreadsheet Parity)', () => {
  it('returns SEMANGAT and KEJAR BONUS DULU YA! when pendapatanUsd < targetUsd', () => {
    const below = calculateAdminPerformance({
      pendapatanUsd: 1500,
      targetUsd: 2000,
      poolIdr: 2_000_000,
      percentageShare: 0.5,
      fxRate: 17000,
    });
    expect(below.bonus.eligible).toBe(false);
    expect(below.bonus.label).toBe('SEMANGAT');
    expect(below.bonus.amountIdr).toBe(0);
    expect(below.komisi.eligible).toBe(false);
    expect(below.komisi.label).toBe('KEJAR BONUS DULU YA!');
    expect(below.komisi.amountIdr).toBe(0);
    expect(below.totalTakeHomeIdr).toBe(0);
  });

  it('unlocks Bonus at exact target while Komisi stays ineligible (0 excess)', () => {
    const exact = calculateAdminPerformance({
      pendapatanUsd: 2000,
      targetUsd: 2000,
      poolIdr: 2_000_000,
      percentageShare: 0.5,
      fxRate: 17000,
    });
    expect(exact.bonus.eligible).toBe(true);
    expect(exact.bonus.amountIdr).toBe(1_000_000);
    expect(exact.komisi.eligible).toBe(false);
    expect(exact.komisi.label).toBe('KEJAR BONUS DULU YA!');
    expect(exact.komisi.amountIdr).toBe(0);
    expect(exact.totalTakeHomeIdr).toBe(1_000_000);
  });

  it('calculates both Bonus and 5% * fxRate Komisi above target', () => {
    const above = calculateAdminPerformance({
      pendapatanUsd: 2500,
      targetUsd: 2000,
      poolIdr: 2_000_000,
      percentageShare: 0.4,
      fxRate: 17000,
    });
    expect(above.bonus.eligible).toBe(true);
    expect(above.bonus.amountIdr).toBe(800_000);
    // (2500 - 2000) * 0.05 * 17000 = 500 * 850 = 425_000
    expect(above.komisi.eligible).toBe(true);
    expect(above.komisi.amountIdr).toBe(425_000);
    expect(above.totalTakeHomeIdr).toBe(1_225_000);
  });
});

describe('6. Studio FF (CPM & Net Profit) + Slip Gaji Toggle Aggregation', () => {
  it('computes CPM total, paid/unpaid split, positive surplus and negative deficit', () => {
    const surplus = calculateStudioFFSummary(
      [
        { nominal: 4_500_000, isPaid: true },
        { nominal: 500_000, isPaid: false },
      ],
      [{ nominal: 12_000_000 }]
    );
    expect(surplus.totalCpmIdr).toBe(5_000_000);
    expect(surplus.totalPaidCpmIdr).toBe(4_500_000);
    expect(surplus.totalUnpaidCpmIdr).toBe(500_000);
    expect(surplus.totalEstRevenueIdr).toBe(12_000_000);
    expect(surplus.netProfitIdr).toBe(7_000_000);

    const deficit = calculateStudioFFSummary(
      [{ amount: 50_000_000, is_paid: true }],
      [{ nominal: 35_000_000 }]
    );
    expect(deficit.netProfitIdr).toBe(-15_000_000);
    expect(calculateRunwayRatio(150_000_000, 50_000_000)).toBe(3);
    expect(calculateRunwayRatio(150_000_000, 0)).toBe(0);
  });

  it('aggregates ONLY enabled Slip Gaji earnings minus enabled deductions', () => {
    const items = [
      { amount: 4_500_000, type: 'earning' as const, enabled: true },
      { amount: 525_000, type: 'earning' as const, enabled: true }, // SHU ON
      { amount: 1_000_000, type: 'earning' as const, enabled: false }, // Lembur OFF
      { amount: 300_000, type: 'earning' as const, enabled: true }, // Makan Siang ON
      { amount: 250_000, type: 'deduction' as const, enabled: true }, // Deduksi ON
      { amount: 500_000, type: 'deduction' as const, enabled: false }, // Deduksi OFF
    ];

    expect(calculatePayslipTotal(items)).toBe(5_075_000);
    const summary = calculatePayslipSummary(items);
    expect(summary.totalEarningsIdr).toBe(5_325_000);
    expect(summary.totalDeductionsIdr).toBe(250_000);
    expect(summary.netPayIdr).toBe(5_075_000);
    expect(summary.takeHomePayIdr).toBe(5_075_000);
  });
});

describe('7. Rumah Tangga Auto-Group & Summary (Zero NaN & Negative Balance)', () => {
  it('groups Debet/Kredit by category accurately and excludes Saldo Awal from operating totals', () => {
    const grouped = groupHouseholdJournals([
      { posting: 'Saldo Awal', debet: 113_542, kredit: 0 },
      { posting: 'Iuran Kontribusi Rumah', debet: 2_000_000, kredit: 0 },
      { posting: 'Iuran Kontribusi Rumah', debet: 1_500_000, kredit: 0 },
      { posting: 'Biaya Entertainment', debet: 0, kredit: 1_200_000 },
      { posting: 'Biaya Entertainment', debet: 0, kredit: 800_000 },
    ]);

    expect(grouped.totalDebetIdr).toBe(3_613_542);
    expect(grouped.totalKreditIdr).toBe(2_000_000);
    expect(grouped.saldoAkhirIdr).toBe(1_613_542);
    expect(grouped.postingIncomeIdr).toBe(3_500_000);
    expect(grouped.postingExpenseIdr).toBe(2_000_000);
    expect(grouped.groups['Iuran Kontribusi Rumah'].subtotalDebetIdr).toBe(3_500_000);
    expect(grouped.groups['Biaya Entertainment'].subtotalKreditIdr).toBe(2_000_000);
  });

  it('returns 0 (NEVER NaN) on empty arrays and preserves negative balances', () => {
    const empty = groupHouseholdJournals([]);
    expect(empty.totalDebetIdr).toBe(0);
    expect(empty.totalKreditIdr).toBe(0);
    expect(empty.saldoAkhirIdr).toBe(0);
    expect(empty.postingIncomeIdr).toBe(0);
    expect(empty.postingExpenseIdr).toBe(0);
    expect(Number.isNaN(empty.saldoAkhirIdr)).toBe(false);

    const negativeJournal = groupHouseholdJournals([
      { posting: 'Iuran Kontribusi Rumah', debet: 1_000_000, kredit: 0 },
      { posting: 'Biaya Entertainment', debet: 0, kredit: 4_500_000 },
    ]);
    expect(negativeJournal.saldoAkhirIdr).toBe(-3_500_000);

    const fullSummary = calculateHouseholdSummary({
      expenses: [{ amount: 5_000_000, checked: true }],
      incomes: [{ amount: 2_000_000, checked: true }],
      journal: [
        { posting: 'Iuran Kontribusi Rumah', debet: 1_000_000, kredit: 0 },
        { posting: 'Biaya Entertainment', debet: 0, kredit: 4_500_000 },
      ],
      kasAwalRumahTangga: 500_000,
      syncPostingToFF: true,
    });
    expect(fullSummary.estimasiLaba).toBe(-3_000_000);
    expect(fullSummary.pemasukanKas).toBe(1_000_000);
    expect(fullSummary.danaTerpakai).toBe(4_500_000);
    expect(fullSummary.totalKasRumahTangga).toBe(-3_000_000);
  });
});
