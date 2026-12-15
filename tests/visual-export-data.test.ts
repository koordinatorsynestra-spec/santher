import { describe, expect, it } from 'vitest';
import {
  calculateStudioFFSummary,
  computeAutoCounter,
} from '@/lib/finance-engine';
import {
  buildDailyVisualExportData,
  buildEquityVisualExportData,
  buildFFVisualExportData,
  buildMonthlyVisualExportData,
  buildWeeklyVisualExportData,
  CANONICAL_FF_CATEGORIES,
  collapseRankedItems,
  describeSvgArcPath,
  EDITORIAL_PALETTE,
  sanitizeExportFileSegment,
} from '@/lib/visual-export-data';

describe('visual-export-data', () => {
  it('collapses long ranked lists cleanly to Top 5 + +N lainnya while preserving exact total sum', () => {
    const items = [
      { label: 'Akun A', valueUsd: 500 },
      { label: 'Akun B', valueUsd: 400 },
      { label: 'Akun C', valueUsd: 300 },
      { label: 'Akun D', valueUsd: 200 },
      { label: 'Akun E', valueUsd: 150 },
      { label: 'Akun F', valueUsd: 100 },
      { label: 'Akun G', valueUsd: 50 },
      { label: 'Akun H', valueUsd: 25 },
    ];

    const collapsed = collapseRankedItems(items, 5);
    expect(collapsed).toHaveLength(6);
    expect(collapsed[0]?.label).toBe('Akun A');
    expect(collapsed[4]?.label).toBe('Akun E');
    expect(collapsed[5]?.label).toBe('+3 lainnya');
    expect(collapsed[5]?.valueUsd).toBe(175);
    expect(collapsed[5]?.isOthersAggregate).toBe(true);

    const totalCollapsed = collapsed.reduce((s, r) => s + r.valueUsd, 0);
    const totalInput = items.reduce((s, r) => s + r.valueUsd, 0);
    expect(totalCollapsed).toBe(totalInput);
  }, 15_000);

  it('matches finance-engine computeAutoCounter 100% (including Boost, zero bleed from Partial or Queue) in Daily Studio Scope', () => {
    const accounts = [
      { id: 'acc-1', name: 'Ravier / Rara', platform: 'VGen', adminName: 'Rara' },
      { id: 'acc-2', name: 'Tasyakura / Ajeng', platform: 'VGen', adminName: 'Ajeng' },
      { id: 'acc-3', name: 'Fiverr Studio', platform: 'Fiverr', adminName: 'Budi' },
      { id: 'acc-4', name: 'Etsy Print', platform: 'Etsy', adminName: 'Dina' },
      { id: 'acc-5', name: 'Kofi Art', platform: 'Ko-fi', adminName: 'Siti' },
      { id: 'acc-6', name: 'Website Studio', platform: 'Website', adminName: 'Riko' },
    ];

    const inboxEntries = [
      {
        accountId: 'acc-1',
        week: 1,
        date: '2026-11-02',
        product: 'VTuber Halfbody',
        status: 'Place Order',
        realValueUSD: 300,
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-1',
        week: 2,
        date: '2026-11-10',
        product: 'Emote Pack',
        status: 'Inquiry',
        realValueUSD: 120,
        paymentMethod: 'PayPal',
      },
      {
        accountId: 'acc-2',
        week: 2,
        date: '2026-11-11',
        product: 'Milestone 50%',
        status: 'Place Order',
        realValueUSD: 250,
        paymentMethod: 'PayPal',
      },
      {
        accountId: 'acc-4',
        week: 3,
        date: '2026-11-18',
        product: 'Sticker Sheet',
        status: 'Place Order',
        realValueUSD: 100,
        paymentMethod: 'PayPal',
      },
      {
        accountId: 'acc-5',
        week: 4,
        date: '2026-11-24',
        product: 'Sketch Bust',
        status: 'Place Order',
        realValueUSD: 80,
        paymentMethod: 'PayPal',
      },
      {
        accountId: 'acc-6',
        week: 1,
        date: '2026-11-03',
        product: 'Custom Rig',
        status: 'Place Order',
        realValueUSD: 400,
        paymentMethod: 'VGen Payments',
      },
    ];

    const orderEntries = [
      {
        accountId: 'acc-1',
        week: 1,
        product: 'VTuber Halfbody',
        status: 'WIP',
        isDone: false,
        realValueUSD: 300,
        partialUSD: 75,
        boostTipUSD: 40,
        paymentMethod: 'VGen Payments',
      },
      {
        accountId: 'acc-3',
        week: 3,
        product: 'Logo Animation',
        status: 'Done',
        isDone: true,
        realValueUSD: 160,
        partialUSD: 0,
        boostTipUSD: 25,
        paymentMethod: 'PayPal',
      },
      {
        accountId: 'acc-3',
        week: 4,
        product: 'Intro Video',
        status: 'WIP',
        isDone: false,
        realValueUSD: 220,
        partialUSD: 50,
        boostTipUSD: 0,
        paymentMethod: 'PayPal',
      },
    ];

    const expectedCounter = computeAutoCounter({
      orders: orderEntries,
      inboxEntries,
      accountId: 'ALL',
      accounts,
      fxRate: 17000,
    });

    const visual = buildDailyVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Alya',
      activeMonth: 'November 2026',
      fxRate: 17000,
      monthlyTargetUsd: 2000,
      accountId: 'ALL',
      visibleAccounts: accounts,
      inboxEntries,
      orderEntries,
    });

    expect(visual.realizedEarnUsd).toBe(expectedCounter.realizedEarnUsd);
    expect(visual.realizedEarnUsd).toBe(1355);
    expect(visual.counter.partialUsd).toBe(125);
    expect(visual.counter.boostUsd).toBe(65);
    expect(visual.counter.milestoneUsd).toBe(250);
    expect(visual.targetProgressPct).toBe(68);

    const weeklySum = visual.weeklyTrend.reduce((s, b) => s + b.valueUsd, 0);
    expect(weeklySum).toBe(visual.realizedEarnUsd);

    expect(visual.scopeMode).toBe('studio');
    expect(visual.rankedSectionTitle).toBe('Performa Akun (Top 5)');
    expect(visual.rankedItems).toHaveLength(6);
    expect(visual.rankedItems[5]?.label).toBe('+1 lainnya');
  }, 15_000);

  it('scopes Daily Visual Export strictly to single account with Top Products & Order/Inbox ratio', () => {
    const accounts = [
      { id: 'acc-1', name: 'Alpha / Sari (AlphaShop)', platform: 'VGen', adminName: 'Sari' },
      { id: 'acc-2', name: 'Other Account', platform: 'VGen', adminName: 'Rara' },
    ];
    const inboxEntries = [
      { accountId: 'acc-1', week: 1, product: 'PNGTuber', status: 'Place Order', realValueUSD: 150, paymentMethod: 'VGen Payments' },
      { accountId: 'acc-1', week: 2, product: 'Emote Pack', status: 'Place Order', realValueUSD: 90, paymentMethod: 'PayPal' },
      { accountId: 'acc-1', week: 3, product: 'Banner', status: 'Waitlist', realValueUSD: 60, paymentMethod: 'PayPal' },
      { accountId: 'acc-1', week: 4, product: 'Avatar', status: 'Cancel', realValueUSD: 50, paymentMethod: 'PayPal' },
      { accountId: 'acc-2', week: 1, product: 'Leak Guard', status: 'Place Order', realValueUSD: 999, paymentMethod: 'PayPal' },
    ];

    const visual = buildDailyVisualExportData({
      studioId: 'Studio II',
      activeMonth: 'November 2026',
      fxRate: 17000,
      monthlyTargetUsd: 1000,
      accountId: 'acc-1',
      focusedAccount: accounts[0],
      visibleAccounts: accounts,
      inboxEntries,
      orderEntries: [],
    });

    expect(visual.scopeMode).toBe('account');
    expect(visual.scopeBadge).toBe('AlphaShop');
    expect(visual.platformBadge).toBe('VGen');
    expect(visual.realizedEarnUsd).toBe(240);
    expect(visual.rankedSectionTitle).toBe('Produk Terlaris (Top 5)');
    expect(visual.rankedItems.map((r) => r.label)).toEqual(['PNGTuber', 'Emote Pack']);
    expect(visual.conversionBadge).toBe('Order / Inbox: 2 / 4 (50%)');
  });

  it('builds Weekly Visual Export cleanly for Multi-Account Studio Scope (Slide 2 ON) vs Single Account Scope (Slide 2 OFF)', () => {
    const accounts = [
      { id: 'a1', name: 'Ravier / Rara', adminName: 'Rara', platform: 'VGen', w1: 300, w2: 400, w3: 250, w4: 200, inProgress: 3, delivered: 5, potentialQueueUsd: 450 },
      { id: 'a2', name: 'Tasyakura / Ajeng', adminName: 'Ajeng', platform: 'Fiverr', w1: 150, w2: 200, w3: 100, w4: 150, inProgress: 2, inRevision: 1, delivered: 4, potentialQueueUsd: 300 },
      { id: 'a3', name: 'Web Direct', adminName: 'Rara', platform: 'Website', w1: 100, w2: 50, w3: 0, w4: 100, waitlist: 2, delivered: 2, potentialQueueUsd: 120 },
    ];

    const studioWeekly = buildWeeklyVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Alya',
      activeMonth: 'November 2026',
      activeWeek: 'w3',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts,
    });

    expect(studioWeekly.heroKpis.totalOmzetUsd).toBe(2000);
    expect(studioWeekly.heroKpis.avgPerWeekUsd).toBe(500);
    expect(studioWeekly.heroKpis.doneCount).toBe(11);
    expect(studioWeekly.heroKpis.activeQueueCount).toBe(8);
    expect(studioWeekly.includeSlide2).toBe(true);
    expect(studioWeekly.marketDonutSlices).toHaveLength(3);
    expect(studioWeekly.adminPicRanked.map((p) => p.label)).toEqual(['Rara', 'Ajeng']);

    const accountWeekly = buildWeeklyVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Alya',
      activeMonth: 'November 2026',
      activeWeek: 'w3',
      fxRate: 17000,
      scopeMode: 'account',
      focusedAccountId: 'a1',
      focusedAccountName: 'Ravier',
      focusedAccountPlatform: 'VGen',
      accounts,
      inboxEntries: [
        { accountId: 'a1', product: 'Live2D Model', status: 'Place Order', realValueUSD: 800 },
        { accountId: 'a1', product: 'Chibi Overlay', status: 'Place Order', realValueUSD: 350 },
      ],
    });

    expect(accountWeekly.includeSlide2).toBe(false);
    expect(accountWeekly.heroKpis.totalOmzetUsd).toBe(1150);
    expect(accountWeekly.rankedTitle).toBe('Produk Terlaris Akun');
    expect(accountWeekly.rankedItems.map((i) => i.label)).toEqual([
      'Live2D Model',
      'Chibi Overlay',
    ]);
  });

  it('builds Monthly Report Visual Export with 4-month MoM growth, market donut, outsource split, and deduplicated team pills', () => {
    const monthly = buildMonthlyVisualExportData({
      studioId: 'Imajiro',
      niche: 'Digital Visual Studio',
      coordinator: 'Dewansyah',
      activeMonth: 'November 2026',
      fxRate: 17000,
      accounts: [
        { id: 'm1', name: 'Ravier / Rara', adminName: 'Rara', platform: 'VGen', w1: 400, w2: 500, w3: 300, w4: 300 },
        { id: 'm2', name: 'OpenStore / Farid', adminName: 'Farid', platform: 'Open Market', w1: 100, w2: 200, w3: 100, w4: 100 },
      ],
      monthlyTrend: [
        { label: 'Agu', usd: 1200 },
        { label: 'Sep', usd: 1500 },
        { label: 'Okt', usd: 1600 },
        { label: 'Nov', usd: 2000, isActive: true },
      ],
      kasEquityIdr: 48_500_000,
      cpmIdr: 22_000_000,
      adminMarketing: ['Rara', 'Farid', 'Dewansyah'], // Dewansyah deduplicated against coordinator
      talentProduksi: ['Fahmi', 'Anggi'],
      monthlyGoal: 'Tembus $2,500 dari slot VGen Q4',
      studioNotes: ['Pipeline Live2D stabil dan 0 refund'],
      outsourceSummary: {
        briefCount: 5,
        totalDealIdr: 4_500_000,
        paidCount: 3,
        paidIdr: 2_800_000,
        unpaidCount: 2,
        unpaidIdr: 1_700_000,
        dalamCount: 4,
        luarCount: 1,
      },
    });

    expect(monthly.heroKpis.totalOmzetUsd).toBe(2000);
    expect(monthly.heroKpis.totalOmzetIdr).toBe(34_000_000);
    expect(monthly.heroKpis.kasEquityIdr).toBe(48_500_000);
    expect(monthly.heroKpis.cpmIdr).toBe(22_000_000);
    expect(monthly.heroKpis.estimasiLabaIdr).toBe(12_000_000);
    expect(monthly.heroKpis.isSurplus).toBe(true);
    expect(monthly.momGrowthPct).toBe(25); // 2000 vs 1600 = +25%
    expect(monthly.teamSize).toBe(5); // Dewansyah, Rara, Farid, Fahmi, Anggi
    expect(monthly.marketDonutSlices.map((s) => s.label)).toEqual(['VGen', 'Website']);
    expect(monthly.outsource.executorSegments[0]?.pct).toBe(80);
    expect(monthly.evaluationBullets).toHaveLength(2);
  });

  it('builds Posisi Kas & Ekuitas Visual Export with exact Kas Bank vs Dana Tertahan net equity, SS valid %, and Top 6 + lainnya cap', () => {
    const items = [
      { id: 'e1', category: 'bank' as const, institutionName: 'Bank BCA', amountIDR: 25_000_000, isValid: true, screenshotCount: 2 },
      { id: 'e2', category: 'bank' as const, institutionName: 'Bank Mandiri', amountIDR: 15_000_000, isValid: true, screenshotCount: 1 },
      { id: 'e3', category: 'safety_fund' as const, institutionName: 'Dana Pengaman Jago', amountIDR: 5_000_000, isValid: true, screenshotCount: 1 },
      { id: 'e4', category: 'market_hold' as const, institutionName: 'VGen Payments Ravier', amountIDR: 12_000_000, isValid: true, screenshotCount: 2 },
      { id: 'e5', category: 'market_hold' as const, institutionName: 'PayPal Utama', amountIDR: 8_000_000, isValid: true, screenshotCount: 1 },
      { id: 'e6', category: 'receivable' as const, institutionName: 'Piutang LTK', amountIDR: 4_000_000, isValid: true, screenshotCount: 1 },
      { id: 'e7', category: 'payable' as const, institutionName: 'Hutang Freelance', amountIDR: 3_000_000, isValid: true, screenshotCount: 1 },
      { id: 'e8', category: 'market_hold' as const, institutionName: 'Ko-fi Balance', amountIDR: 2_000_000, isValid: true, screenshotCount: 1 },
      // Unverified rows -> excluded from verifiedNetIDR, counted in pending SS!
      { id: 'e9', category: 'market_hold' as const, institutionName: 'Fiverr Clearing', amountIDR: 1_500_000, isValid: false, screenshotCount: 0 },
      { id: 'e10', category: 'bank' as const, institutionName: 'Bank BNI', amountIDR: 1_000_000, isValid: false, screenshotCount: 0 },
    ];

    const eq = buildEquityVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Alya',
      activeMonth: 'November 2026',
      fxRate: 17000,
      items,
    });

    // Verified Kas Bank (25M + 15M + 5M = 45M), Dana Tertahan (12M + 8M + 2M = 22M), Piutang (4M), Hutang (-3M) => 68M
    expect(eq.kasBankIdr).toBe(45_000_000);
    expect(eq.danaTertahanIdr).toBe(22_000_000);
    expect(eq.piutangIdr).toBe(4_000_000);
    expect(eq.hutangIdr).toBe(3_000_000);
    expect(eq.totalEquityIdr).toBe(68_000_000);

    // 8 out of 10 valid = 80%, 10 total screenshots
    expect(eq.verification.validCount).toBe(8);
    expect(eq.verification.pendingCount).toBe(2);
    expect(eq.verification.validPct).toBe(80);
    expect(eq.verification.totalScreenshots).toBe(10);

    // 9 non-payable items -> Top 6 + "+3 lainnya" (length 7)
    expect(eq.assetDonutSlices).toHaveLength(7);
    expect(eq.assetDonutSlices[6]?.label).toBe('+3 lainnya');
    expect(eq.accountBalanceRanked).toHaveLength(7);
    expect(eq.accountBalanceRanked[0]?.badge).toBe('✓ Valid');
  });

  it('aggregates 45+ FF expense rows into the 6 canonical categories summing 100% identically to totalCpmIdr', () => {
    const timInternalItems = Array.from({ length: 30 }, (_, idx) => ({
      id: `ti-${idx}`,
      name: idx % 3 === 0 ? 'Gaji Pokok' : idx % 3 === 1 ? 'Tunjangan Makan' : 'Tunjangan Kos',
      subGroup: `Anggota ${Math.floor(idx / 3) + 1}`,
      amount: 750_000 + (idx % 4) * 100_000,
      is_paid: idx < 18,
    }));

    const expenseGroups = [
      { id: 'g1', title: '1. Tim Internal & Tunjangan', isOpen: true, items: timInternalItems },
      {
        id: 'g2',
        title: '2. Pendamping / Mentor',
        isOpen: true,
        items: [
          { id: 'p1', name: 'Fee Pendamping A', amount: 2_500_000, is_paid: true },
          { id: 'p2', name: 'Fee Pendamping B', amount: 1_500_000, is_paid: false },
        ],
      },
      {
        id: 'g3',
        title: '3. SHU Pendamping / Mentor',
        isOpen: true,
        items: [
          { id: 's1', name: 'SHU Utama', amount: 3_200_000, is_paid: false },
        ],
      },
      {
        id: 'g4',
        title: '4. Support System & Langganan',
        isOpen: true,
        items: [
          { id: 'ss1', subGroup: 'Operasional Studio', name: 'Listrik & Internet', amount: 1_200_000, is_paid: true },
          { id: 'ss2', subGroup: 'Langganan Software', name: 'Adobe Creative Cloud', amount: 850_000, is_paid: true },
          { id: 'ss3', subGroup: 'Subscription AI', name: 'ChatGPT Plus', amount: 350_000, is_paid: false },
        ],
      },
      {
        id: 'g5',
        title: '6. Lainnya',
        isOpen: true,
        items: [
          { id: 'l1', name: 'Perawatan PC', amount: 900_000, is_paid: false },
        ],
      },
    ];

    const accounts = [
      { id: 'r1', name: 'Ravier / Rara', platform: 'VGen', monthlyUsd: 1200, monthlyIdr: 20_400_000 },
      { id: 'r2', name: 'WebStudio', platform: 'Website', monthlyUsd: 900, monthlyIdr: 15_300_000 },
      { id: 'r3', name: 'FiverrPro', platform: 'Fiverr', monthlyUsd: 600, monthlyIdr: 10_200_000 },
      { id: 'r4', name: 'EtsyShop', platform: 'Etsy', monthlyUsd: 400, monthlyIdr: 6_800_000 },
      { id: 'r5', name: 'KofiPage', platform: 'Ko-fi', monthlyUsd: 300, monthlyIdr: 5_100_000 },
      { id: 'r6', name: 'LtkBrand', platform: 'LTK', monthlyUsd: 200, monthlyIdr: 3_400_000 },
    ];

    const engineFF = calculateStudioFFSummary(
      expenseGroups.flatMap((g) => g.items),
      accounts.map((a) => ({ nominal: a.monthlyIdr }))
    );

    const ff = buildFFVisualExportData({
      studioId: 'Imajiro',
      coordinator: 'Dewansyah',
      activeMonth: 'November 2026',
      fxRate: 17000,
      expenseGroups,
      accounts,
      kasIdr: 30_000_000,
      nonKasEquityIdr: 15_000_000,
      totalEquityIdr: 45_000_000,
      equityValidPct: 90,
      notes: ['Fokus pelunasan SHU minggu ke-4'],
    });

    // Exact 6 categories in canonical order
    expect(ff.categoryCards.map((c) => c.category)).toEqual([...CANONICAL_FF_CATEGORIES]);

    // Sum of all 6 categories MUST equal engineFF.totalCpmIdr to the exact Rupiah!
    const sumCategoriesIdr = ff.categoryCards.reduce((s, c) => s + c.totalIdr, 0);
    expect(sumCategoriesIdr).toBe(engineFF.totalCpmIdr);
    expect(ff.totalCpmIdr).toBe(engineFF.totalCpmIdr);
    expect(ff.paidCpmIdr).toBe(engineFF.totalPaidCpmIdr);
    expect(ff.unpaidCpmIdr).toBe(engineFF.totalUnpaidCpmIdr);
    expect(ff.netProfitIdr).toBe(engineFF.netProfitIdr);

    // Combined "Support System & Langganan" split cleanly into Support System (1.2M) and Subscription (1.2M)
    const supportCard = ff.categoryCards.find((c) => c.category === 'Support System');
    const subCard = ff.categoryCards.find((c) => c.category === 'Subscription');
    expect(supportCard?.totalIdr).toBe(1_200_000);
    expect(subCard?.totalIdr).toBe(1_200_000);

    // Each category card caps topItems at max 3 (never dumping 30 rows!)
    const timInternalCard = ff.categoryCards.find((c) => c.category === 'Tim Internal');
    expect(timInternalCard?.topItems.length).toBeLessThanOrEqual(3);

    // Target Level Ladder strictly monotonic (Level 1 < Level 2 < Level 3)
    expect(ff.targetLadder).toHaveLength(3);
    expect(ff.targetLadder[0]!.targetIdr).toBeLessThan(ff.targetLadder[1]!.targetIdr);
    expect(ff.targetLadder[1]!.targetIdr).toBeLessThan(ff.targetLadder[2]!.targetIdr);

    // Top-5 revenue sources + "+1 lainnya"
    expect(ff.topRevenueSources).toHaveLength(6);
    expect(ff.topRevenueSources[5]?.label).toBe('+1 lainnya');
  });

  it('produces valid arc paths, clean filenames, and hard-locked warm editorial tokens', () => {
    const arc = describeSvgArcPath(50, 50, 40, 0, 180);
    expect(arc.startsWith('M ')).toBe(true);
    expect(arc.includes(' A 40 40 0 0 1 ')).toBe(true);
    expect(sanitizeExportFileSegment('Santer Workspace / W1')).toBe('Santer_Workspace_W1');
    expect(EDITORIAL_PALETTE.canvas).toBe('#FAF8F9');
    expect(EDITORIAL_PALETTE.heroDark).toBe('#1B1620');
    expect(EDITORIAL_PALETTE.primary).toBe('#7E5A79');
  });
});
