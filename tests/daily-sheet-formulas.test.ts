import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FX_RATE,
  calculateAdminPerformance,
  calculateOrderFinancials,
  calculateOutsourceGuardrail,
  calculateOvertimeTotal,
  calculateRecognizedRevenue,
  calculateTargetProgressPct,
  computeAutoCounter,
  roundUsd,
  sortInboxEntriesByWeekAsc,
  summarizeAccountOrders,
  usdToIdr,
} from '../lib/finance-engine';
import {
  getAccountMonthlyUsd,
  getStudioMonthlyUsd,
  getStudioWeeklyUsd,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  type InboxProgressEntry,
  type OrderProgressEntry,
} from '../lib/workspace-store';
import {
  canViewerSeeHrMember,
  getMemberHomeStudios,
  isMemberOfStudio,
  type MemberScopeInput,
} from '../lib/rbac-scope';

describe('FIX C1: Inbox & Order Progress Formulas (Single Source of Truth)', () => {
  it('applies -10% Upfront cut on VGen, Ko-fi, Open Market, Draw Market ($100 -> $90) and 0% fee cut on LTK ($100 -> $100)', () => {
    const upfrontMinus10Platforms = ['VGen', 'Ko-fi', 'Open Market', 'Draw Market'] as const;
    const sampleResults: Array<{ platform: string; netUsd: number; netIdr: number; recognizedUsd: number }> = [];

    for (const platform of upfrontMinus10Platforms) {
      const fin = calculateOrderFinancials({
        platform,
        agreedUsd: 100,
        fxRate: DEFAULT_FX_RATE,
      });
      const rec = calculateRecognizedRevenue({
        platform,
        status: 'WIP',
        isDone: false,
        agreedUsd: 100,
        fxRate: DEFAULT_FX_RATE,
      });
      expect(fin.netMultiplier).toBe(0.9);
      expect(fin.netRealUsd).toBe(90);
      expect(fin.netRealIdr).toBe(1_530_000);
      expect(rec.recognized).toBe(true);
      expect(rec.totalRecognizedUsd).toBe(90);
      sampleResults.push({
        platform,
        netUsd: fin.netRealUsd,
        netIdr: fin.netRealIdr,
        recognizedUsd: rec.totalRecognizedUsd,
      });
    }

    // LTK (Lempar Terima Kerja antar-studio in IDR): strictly 0% fee / 0% tax
    const ltkFin = calculateOrderFinancials({
      platform: 'LTK',
      agreedUsd: 100,
      fxRate: DEFAULT_FX_RATE,
    });
    const ltkRec = calculateRecognizedRevenue({
      platform: 'LTK',
      status: 'WIP',
      isDone: false,
      agreedUsd: 100,
      fxRate: DEFAULT_FX_RATE,
    });
    expect(ltkFin.feeRate).toBe(0);
    expect(ltkFin.netMultiplier).toBe(1);
    expect(ltkFin.netRealUsd).toBe(100);
    expect(ltkFin.netRealIdr).toBe(1_700_000);
    expect(ltkRec.recognized).toBe(true);
    expect(ltkRec.totalRecognizedUsd).toBe(100);
    sampleResults.push({
      platform: 'LTK',
      netUsd: ltkFin.netRealUsd,
      netIdr: ltkFin.netRealIdr,
      recognizedUsd: ltkRec.totalRecognizedUsd,
    });
    console.info('[PROOF Inbox/Order Upfront -10% & LTK 0%]', JSON.stringify(sampleResults));
  });

  it('applies -20% On-Done recognition on Fiverr ($0 while WIP/Revision/Waitlist, $80 on Done)', () => {
    for (const activeStatus of ['WIP', 'Revision', 'Waitlist'] as const) {
      const held = calculateRecognizedRevenue({
        platform: 'Fiverr',
        status: activeStatus,
        isDone: false,
        agreedUsd: 100,
        fxRate: DEFAULT_FX_RATE,
      });
      expect(held.recognized).toBe(false);
      expect(held.totalRecognizedUsd).toBe(0);
      expect(held.pendingFiverrUsd).toBe(80);
    }

    const done = calculateRecognizedRevenue({
      platform: 'Fiverr',
      status: 'Done',
      isDone: true,
      agreedUsd: 100,
      fxRate: DEFAULT_FX_RATE,
    });
    expect(done.recognized).toBe(true);
    expect(done.totalRecognizedUsd).toBe(80);
    expect(done.totalRecognizedIdr).toBe(1_360_000);
    expect(done.pendingFiverrUsd).toBe(0);
    console.info(
      '[PROOF Fiverr On-Done -20%]',
      JSON.stringify({ wipRealizedUsd: 0, wipPendingUsd: 80, doneRealizedUsd: done.totalRecognizedUsd, doneIdr: done.totalRecognizedIdr })
    );
  });

  it('applies -35% Upfront cut on Etsy ($100 -> $65 immediately)', () => {
    const etsyFin = calculateOrderFinancials({
      platform: 'Etsy',
      agreedUsd: 100,
      fxRate: DEFAULT_FX_RATE,
    });
    const etsyRec = calculateRecognizedRevenue({
      platform: 'Etsy',
      status: 'WIP',
      isDone: false,
      agreedUsd: 100,
      fxRate: DEFAULT_FX_RATE,
    });
    expect(etsyFin.netMultiplier).toBe(0.65);
    expect(etsyFin.netRealUsd).toBe(65);
    expect(etsyFin.netRealIdr).toBe(1_105_000);
    expect(etsyRec.recognized).toBe(true);
    expect(etsyRec.totalRecognizedUsd).toBe(65);
    console.info(
      '[PROOF Etsy Upfront -35%]',
      JSON.stringify({ netRealUsd: etsyFin.netRealUsd, netRealIdr: etsyFin.netRealIdr })
    );
  });

  it('aggregates Partial (WIP), Boost/Tip, Kurs 17000, and $0 empty edge case cleanly', () => {
    const zeroSummary = summarizeAccountOrders([], DEFAULT_FX_RATE);
    expect(zeroSummary.totalRecognizedUsd).toBe(0);
    expect(zeroSummary.totalRecognizedIdr).toBe(0);
    expect(zeroSummary.partialUsd).toBe(0);
    expect(zeroSummary.boostTipUsd).toBe(0);

    const summary = summarizeAccountOrders(
      [
        {
          accountId: 'acc-vgen',
          platform: 'VGen',
          status: 'WIP',
          isDone: false,
          agreedValueUSD: 200,
          realValueUSD: 180,
          partialUSD: 90,
          boostTipUSD: 20,
          paymentMethod: 'VGen Payments',
        },
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'WIP',
          isDone: false,
          agreedValueUSD: 100,
          realValueUSD: 80,
          partialUSD: 40,
          boostTipUSD: 10,
          paymentMethod: 'Paypal',
        },
        {
          accountId: 'acc-etsy',
          platform: 'Etsy',
          status: 'Done',
          isDone: true,
          agreedValueUSD: 100,
          realValueUSD: 65,
          partialUSD: 0,
          boostTipUSD: 5,
          paymentMethod: 'Paypal',
        },
      ],
      DEFAULT_FX_RATE,
      {
        inboxEntries: [
          {
            accountId: 'acc-vgen',
            platform: 'VGen',
            status: 'Place Order',
            agreedValueUSD: 200,
            realValueUSD: 180,
            paymentMethod: 'VGen Payments',
          },
          {
            accountId: 'acc-etsy',
            platform: 'Etsy',
            status: 'Place Order',
            agreedValueUSD: 100,
            realValueUSD: 65,
            paymentMethod: 'Paypal',
          },
        ],
      }
    );

    expect(summary.realizedEarnUsd).toBe(270); // VGen Inbox 180 + Etsy Inbox 65 + VGen Boost 20 + Etsy Boost 5 (Fiverr WIP = 0)
    expect(summary.boostUsd).toBe(25); // VGen order boost 20 + Etsy order boost 5
    expect(summary.partialUsd).toBe(130); // VGen partial 90 + Fiverr partial 40
    expect(summary.pendingFiverrUsd).toBe(80);
    expect(summary.milestoneUsd).toBe(0); // Neither inbox row is a Milestone product
    expect(summary.milestoneCount).toBe(0);
    expect(summary.weeklyRollupUsd).toBe(270); // Upfront Inbox + Boost
    expect(summary.totalRecognizedUsd).toBe(270);
    expect(summary.totalRecognizedIdr).toBe(usdToIdr(270, 17000)); // 4,590,000
  });

  it('Scenario A + B + C end-to-end 1:1 rollup parity across Daily Sheet, Weekly, Monthly, Overview & Leaderboard', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Clove', [
      {
        id: 'acc-clove-vgen',
        studio_id: 'clove',
        name: 'Clove VGen',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const store = readWorkspaceStore();
    const cloveRec = store.records['November 2026'].Clove;
    const vgenAcc =
      cloveRec.accounts.find((a) => a.platform.toLowerCase().includes('vgen')) ??
      cloveRec.accounts[0];

    // Scenario A: 2 non-Milestone Inbox rows ($124.2 + $105.3) + 1 Order Partial ($250)
    const tasyaInboxes: InboxProgressEntry[] = [
      {
        id: 'tasya-inb-w2',
        studioId: 'Clove',
        accountId: vgenAcc.id,
        week: 2,
        date: '2026-11-10',
        clientName: 'ClientB',
        product: 'Anime Illustration',
        agreedValueUSD: 117,
        realValueUSD: 105.3,
        status: 'Place Order',
        paymentMethod: 'Paypal',
      },
      {
        id: 'tasya-inb-w1',
        studioId: 'Clove',
        accountId: vgenAcc.id,
        week: 1,
        date: '2026-11-04',
        clientName: 'ClientA',
        product: 'Character Sheet',
        agreedValueUSD: 138,
        realValueUSD: 124.2,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
    ];
    const tasyaOrders: OrderProgressEntry[] = [
      {
        id: 'tasya-ord-1',
        studioId: 'Clove',
        accountId: vgenAcc.id,
        week: 1,
        clientName: 'CarryOverClient',
        product: 'VTuber Model',
        executorType: 'Team',
        talent1: 'ArtistA',
        talent2: '',
        orderInDate: '2026-11-02',
        deadlineDate: '2026-11-20',
        realValueUSD: 500,
        status: 'WIP',
        isDone: false,
        partialUSD: 250,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
    ];

    const tasyaCounter = computeAutoCounter({
      orders: tasyaOrders,
      inboxEntries: tasyaInboxes,
      accountId: vgenAcc.id,
      accounts: cloveRec.accounts,
      fxRate: 17000,
    });
    expect(tasyaCounter.realizedEarnUsd).toBe(229.5);
    expect(tasyaCounter.milestoneUsd).toBe(0);
    expect(tasyaCounter.partialUsd).toBe(250);
    expect(calculateTargetProgressPct(tasyaCounter.realizedEarnUsd, 2000)).toBe(11);

    const syncedTasyaRec = syncOrderAndInboxToStudioRecord(
      cloveRec,
      tasyaOrders,
      tasyaInboxes
    );
    const syncedVgenAcc = syncedTasyaRec.accounts.find((a) => a.id === vgenAcc.id)!;
    const weeklySumUsd = roundUsd(
      getStudioWeeklyUsd(syncedTasyaRec, 'w1') +
        getStudioWeeklyUsd(syncedTasyaRec, 'w2') +
        getStudioWeeklyUsd(syncedTasyaRec, 'w3') +
        getStudioWeeklyUsd(syncedTasyaRec, 'w4')
    );
    expect(syncedVgenAcc.w1).toBe(124.2);
    expect(syncedVgenAcc.w2).toBe(105.3);
    expect(getAccountMonthlyUsd(syncedVgenAcc)).toBe(229.5);
    expect(weeklySumUsd).toBe(229.5);
    expect(getStudioMonthlyUsd(syncedTasyaRec)).toBe(229.5);

    // Scenario B (Google Sheet COUNTER VGEN_3 exact numbers rolled up into w1)
    const sheetInbox: InboxProgressEntry[] = [
      {
        id: 'sheet-inb-w1',
        studioId: 'Clove',
        accountId: vgenAcc.id,
        week: 1,
        date: '2026-11-05',
        clientName: 'MilestoneClient',
        product: 'Milestone',
        agreedValueUSD: 168,
        realValueUSD: 151.2,
        status: 'Place Order',
        paymentMethod: 'Paypal',
      },
    ];
    const sheetCarryOverOrders: OrderProgressEntry[] = [
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `sheet-q-${i}`,
        studioId: 'Clove' as const,
        accountId: vgenAcc.id,
        week: 1 as const,
        clientName: `QueueClient${i}`,
        product: 'Carry-over',
        executorType: 'Team' as const,
        talent1: 'ArtistA',
        talent2: '',
        orderInDate: '2026-11-02',
        deadlineDate: '2026-11-25',
        realValueUSD: [500, 450, 400, 350, 320, 290.61, 250][i],
        status: 'WIP' as const,
        isDone: false,
        partialUSD: i === 0 ? 250 : 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments' as const,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `sheet-d-${i}`,
        studioId: 'Clove' as const,
        accountId: vgenAcc.id,
        week: 1 as const,
        clientName: `DoneClient${i}`,
        product: 'Carry-over',
        executorType: 'Team' as const,
        talent1: 'ArtistA',
        talent2: '',
        orderInDate: '2026-11-02',
        deadlineDate: '2026-11-12',
        realValueUSD: [200, 180, 175, 165, 156.96][i],
        status: 'Done' as const,
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments' as const,
      })),
    ];

    const sheetCounter = computeAutoCounter({
      orders: sheetCarryOverOrders,
      inboxEntries: sheetInbox,
      accountId: vgenAcc.id,
      accounts: cloveRec.accounts,
      fxRate: 17000,
    });
    expect(sheetCounter.realizedEarnUsd).toBe(151.2);
    expect(sheetCounter.milestoneUsd).toBe(151.2);
    expect(sheetCounter.partialUsd).toBe(250);
    expect(sheetCounter.boostUsd).toBe(0);
    expect(sheetCounter.queueCount).toBe(7);
    expect(sheetCounter.doneCount).toBe(5);
    expect(sheetCounter.paymentRailSplit.paypal).toBe(151.2);

    const syncedSheetRec = syncOrderAndInboxToStudioRecord(
      cloveRec,
      sheetCarryOverOrders,
      sheetInbox
    );
    const syncedSheetAcc = syncedSheetRec.accounts.find((a) => a.id === vgenAcc.id)!;
    expect(syncedSheetAcc.w1).toBe(151.2);
    expect(getStudioMonthlyUsd(syncedSheetRec)).toBe(151.2);

    // Scenario C: Inbox Progress sorting places W1 before W2, W3, W4
    const sortedTasya = sortInboxEntriesByWeekAsc(tasyaInboxes);
    expect(sortedTasya.map((i) => i.week)).toEqual([1, 2]);
  });
});

describe('FIX C2: Lempar Kerjaan 30% Budget Guardrail & Max-3 Artist Clamp', () => {
  it('enforces max 3 artists, 30% guardrail (Real USD * 17000 * 0.30), AMAN vs OVER_BUDGET', () => {
    // Real $500 * 17,000 * 0.30 = Rp 2.550.000
    const aman = calculateOutsourceGuardrail({
      realValueUsd: 500,
      fxRate: DEFAULT_FX_RATE,
      freelancers: [
        { id: '1', freelancerName: 'Umar', dealFeeIdr: 900_000 },
        { id: '2', freelancerName: 'Jundi', dealFeeIdr: 800_000 },
        { id: '3', freelancerName: 'Fadil', dealFeeIdr: 700_000 },
        { id: '4', freelancerName: 'Extra4Clamped', dealFeeIdr: 500_000 },
      ],
    });
    expect(aman.freelancers).toHaveLength(3);
    expect(aman.maxBudgetIdr).toBe(2_550_000);
    expect(aman.totalDealIdr).toBe(2_400_000);
    expect(aman.status).toBe('AMAN');
    expect(aman.isOverBudget).toBe(false);

    const over = calculateOutsourceGuardrail({
      realValueUsd: 500,
      fxRate: DEFAULT_FX_RATE,
      freelancers: [
        { id: '1', freelancerName: 'Umar', dealFeeIdr: 1_100_000 },
        { id: '2', freelancerName: 'Jundi', dealFeeIdr: 950_000 },
        { id: '3', freelancerName: 'Fadil', dealFeeIdr: 800_000 },
      ],
    });
    expect(over.maxBudgetIdr).toBe(2_550_000);
    expect(over.totalDealIdr).toBe(2_850_000);
    expect(over.status).toBe('OVER_BUDGET');
    expect(over.isOverBudget).toBe(true);
    expect(over.remainingBudgetIdr).toBe(-300_000);

    console.info(
      '[PROOF Lempar Kerjaan 30%]',
      JSON.stringify({
        realUsd: 500,
        maxBudgetIdr: aman.maxBudgetIdr,
        amanDealIdr: aman.totalDealIdr,
        amanStatus: aman.status,
        overDealIdr: over.totalDealIdr,
        overStatus: over.status,
      })
    );
  });

  it('guards against NaN when 0 briefs exist', () => {
    const empty = calculateOutsourceGuardrail({
      realValueUsd: 0,
      fxRate: DEFAULT_FX_RATE,
      freelancers: [],
    });
    expect(empty.maxBudgetIdr).toBe(0);
    expect(empty.totalDealIdr).toBe(0);
    expect(empty.utilizationPct).toBe(0);
    expect(Number.isNaN(empty.utilizationPct)).toBe(false);
  });
});

describe('FIX C3: Performa, Bonus & Lembur Formulas', () => {
  it('computes BONUS ("SEMANGAT" vs BonusPool * Share%), KOMISI 5%, and LEMBUR accurately', () => {
    const below = calculateAdminPerformance({
      pendapatanUsd: 900,
      targetUsd: 1000,
      poolIdr: 1_650_000,
      percentageShare: 0.5,
      fxRate: 17000,
      commissionRate: 0.05,
    });
    expect(below.bonus.eligible).toBe(false);
    expect(below.bonus.label).toBe('SEMANGAT');
    expect(below.bonus.amountIdr).toBe(0);
    expect(below.komisi.eligible).toBe(false);
    expect(below.komisi.label).toBe('KEJAR BONUS DULU YA!');
    expect(below.komisi.amountIdr).toBe(0);

    // Exact threshold: Pendapatan === Target -> Bonus eligible (50% * 1,650,000 = 825,000), Komisi = 0 ("KEJAR BONUS DULU YA!")
    const exact = calculateAdminPerformance({
      pendapatanUsd: 1000,
      targetUsd: 1000,
      poolIdr: 1_650_000,
      percentageShare: 0.5,
      fxRate: 17000,
      commissionRate: 0.05,
    });
    expect(exact.bonus.eligible).toBe(true);
    expect(exact.bonus.amountIdr).toBe(825_000);
    expect(exact.komisi.eligible).toBe(false);
    expect(exact.komisi.label).toBe('KEJAR BONUS DULU YA!');

    // Above target: (1600 - 1000) * 0.05 * 17000 = 510,000
    const above = calculateAdminPerformance({
      pendapatanUsd: 1600,
      targetUsd: 1000,
      poolIdr: 1_650_000,
      percentageShare: 0.5,
      fxRate: 17000,
      commissionRate: 0.05,
    });
    expect(above.bonus.eligible).toBe(true);
    expect(above.bonus.amountIdr).toBe(825_000);
    expect(above.komisi.eligible).toBe(true);
    expect(above.komisi.amountIdr).toBe(510_000);
    expect(above.totalTakeHomeIdr).toBe(1_335_000);

    const lembur = calculateOvertimeTotal(4, 50_000);
    expect(lembur).toBe(200_000);
    expect(calculateOvertimeTotal(0, 50_000)).toBe(0);

    console.info(
      '[PROOF Bonus/Komisi/Lembur]',
      JSON.stringify({
        belowBonus: below.bonus.label,
        exactThresholdBonusIdr: exact.bonus.amountIdr,
        exactThresholdKomisi: exact.komisi.label,
        aboveBonusIdr: above.bonus.amountIdr,
        aboveKomisiIdr: above.komisi.amountIdr,
        lembur4JamIdr: lembur,
      })
    );
  });
});

describe('FIX A & FIX C4: Home Studio Membership & Zero Tier 1/2 Roster Leak', () => {
  const ALL_SANTER = [
    'synestra',
    'imajiro',
    'clove',
    'graviora',
  ];

  const PERSONNEL: Array<MemberScopeInput & { fullName: string }> = [
    // Tier 1 Super Admins (dual-role leads for Graviora & Synestra)
    { id: 'u-fendi', email: 'tanyafendiardha@gmail.com', fullName: 'Fendi Ardha', tier: 1, studio_ids: ALL_SANTER },
    { id: 'u-nofal', email: 'aqilanaufal45@gmail.com', fullName: 'Aqila Nofal Aflakhi', tier: 1, studio_ids: ALL_SANTER },
    // Pure global Tier 2 Manajemen (no assigned accounts -> [] home studio)
    { id: 'u-mgmt', email: 'manajemen@santer.local', fullName: 'Manajemen Unit', tier: 2, studio_ids: ['imajiro', 'clove'] },
    // Dedicated Finance PIC (operational studio_ids = [])
    { id: 'u-finpic', email: 'pic.keuangan@santer.local', fullName: 'PIC Keuangan', tier: 3, studio_ids: [], finance_studio_ids: ALL_SANTER },
    // Imajiro Studio Team (4 members)
    { id: 'u-dewansyah', email: 'dewansyah@santer.local', fullName: 'Dewansyah Putra', tier: 3, studio_ids: ['imajiro'] },
    { id: 'u-adm-1', email: 'admin1.ima@santer.local', fullName: 'Admin Satu', tier: 4, studio_ids: ['imajiro'] },
    { id: 'u-adm-2', email: 'admin2.ima@santer.local', fullName: 'Admin Dua', tier: 4, studio_ids: ['imajiro'] },
    { id: 'u-adm-3', email: 'admin3.ima@santer.local', fullName: 'Admin Tiga', tier: 4, studio_ids: ['imajiro'] },
    // Clove Team
    { id: 'u-ibnu', email: 'ibnu@santer.local', fullName: 'Ibnu Maulana', tier: 3, studio_ids: ['clove'] },
    // Graviora Second Line
    { id: 'u-bahar', email: 'bahar@santer.local', fullName: 'Bahar Sukoco', tier: 3, studio_ids: ['graviora'] },
  ];

  it('pins Tier 1 dual-role leaders strictly to their configured home studios and keeps pure Manajemen/PIC empty', () => {
    expect(getMemberHomeStudios(PERSONNEL[0])).toEqual(['graviora']);
    expect(getMemberHomeStudios(PERSONNEL[1])).toEqual(['synestra']);
    expect(getMemberHomeStudios(PERSONNEL[2])).toEqual([]); // Global Tier 2 without assigned accounts
    expect(getMemberHomeStudios(PERSONNEL[3])).toEqual([]); // Finance PIC
  });

  it('gives Imajiro exact roster size === 4 (Dewansyah, Admin 1..3) with ZERO Tier 1/Tier 2 leaks', () => {
    const imajiroRoster = PERSONNEL.filter((m) => isMemberOfStudio(m, 'imajiro'));
    const dewansyah = PERSONNEL.find((p) => p.id === 'u-dewansyah')!;
    const imajiroHrForDewansyah = PERSONNEL.filter((m) => canViewerSeeHrMember(dewansyah, m));

    expect(imajiroRoster.map((m) => m.fullName)).toEqual([
      'Dewansyah Putra',
      'Admin Satu',
      'Admin Dua',
      'Admin Tiga',
    ]);
    expect(imajiroRoster).toHaveLength(4);
    expect(imajiroHrForDewansyah).toHaveLength(4);
    expect(imajiroHrForDewansyah.some((m) => ['Fendi Ardha', 'Aqila Nofal Aflakhi', 'Manajemen Unit'].includes(m.fullName))).toBe(false);

    expect(PERSONNEL.filter((m) => isMemberOfStudio(m, 'clove')).map((m) => m.fullName)).toEqual(['Ibnu Maulana']);
    expect(PERSONNEL.filter((m) => isMemberOfStudio(m, 'graviora')).map((m) => m.fullName)).toEqual(['Fendi Ardha', 'Bahar Sukoco']);
    expect(PERSONNEL.filter((m) => isMemberOfStudio(m, 'synestra')).map((m) => m.fullName)).toEqual(['Aqila Nofal Aflakhi']);

    console.info(
      '[PROOF Imajiro HR Isolation]',
      JSON.stringify({
        imajiroCount: imajiroHrForDewansyah.length,
        imajiroMembers: imajiroHrForDewansyah.map((m) => m.fullName),
      })
    );
  });
});
