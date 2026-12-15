import { describe, expect, it } from 'vitest';
import {
  CANONICAL_DISPLAY_MARKETS,
  DEFAULT_FX_RATE,
  buildStudioReportBreakdown,
  calculateOrderFinancials,
  getPlatformFeeRule,
  getPlatformFeeSpec,
  normalizePlatformDisplay,
  roundUsd,
  type StudioReportAccountInput,
} from '@/lib/finance-engine';
import { computeMarketBreakdownAcrossUnits, normalizeMarketBucket } from '@/lib/executive-report-engine';

describe('TASK 1: Canonical Market Taxonomy (Open Market -> Website, Draw Market -> Lain-lain)', () => {
  it('maps Open Market -> Website and Draw Market / Other / Lainnya / custom -> Lain-lain while preserving VGen, Fiverr, Etsy, Ko-fi, LTK', () => {
    expect(normalizePlatformDisplay('Open Market')).toBe('Website');
    expect(normalizePlatformDisplay('open market')).toBe('Website');
    expect(normalizePlatformDisplay('OPENMARKET')).toBe('Website');
    expect(normalizePlatformDisplay('Website')).toBe('Website');

    expect(normalizePlatformDisplay('Draw Market')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('draw market')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('Other')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('Lainnya')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('Lain-lain')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('Custom Booth Market')).toBe('Lain-lain');
    expect(normalizePlatformDisplay('')).toBe('Lain-lain');

    expect(normalizePlatformDisplay('VGen')).toBe('VGen');
    expect(normalizePlatformDisplay('Fiverr')).toBe('Fiverr');
    expect(normalizePlatformDisplay('Etsy')).toBe('Etsy');
    expect(normalizePlatformDisplay('Ko-fi')).toBe('Ko-fi');
    expect(normalizePlatformDisplay('LTK')).toBe('LTK');

    expect(normalizeMarketBucket('Open Market')).toBe('Website');
    expect(normalizeMarketBucket('Draw Market')).toBe('Lain-lain');
  });

  it('keeps -10% Upfront (0.90) fee rule for Website, Lain-lain, Open Market, and Draw Market', () => {
    for (const market of ['Website', 'Lain-lain', 'Open Market', 'Draw Market']) {
      const rule = getPlatformFeeRule(market);
      const spec = getPlatformFeeSpec(market);
      const fin = calculateOrderFinancials({
        platform: market,
        agreedUsd: 200,
        fxRate: DEFAULT_FX_RATE,
      });

      expect(rule.netMultiplier).toBe(0.9);
      expect(rule.feePercent).toBe(10);
      expect(rule.recognitionMode).toBe('upfront');
      expect(spec.netMultiplier).toBe(0.9);
      expect(fin.netRealUsd).toBe(180);
      expect(fin.feeUsd).toBe(20);
    }

    // Fiverr stays -20% On-Done & Etsy stays -35% Upfront
    expect(getPlatformFeeRule('Fiverr').netMultiplier).toBe(0.8);
    expect(getPlatformFeeRule('Fiverr').recognitionMode).toBe('on_done');
    expect(getPlatformFeeRule('Etsy').netMultiplier).toBe(0.65);
    expect(getPlatformFeeRule('Etsy').recognitionMode).toBe('upfront');
  });
});

describe('TASK 2: Per-Market & Per-Admin-PIC Studio Report Aggregations (Zero Double-Counting)', () => {
  const SAMPLE_STUDIO_ACCOUNTS: StudioReportAccountInput[] = [
    {
      id: 'acc-1',
      name: 'AlphaWeb / Rara',
      adminName: 'Siti Rahma',
      platform: 'Open Market', // legacy -> Website
      w1: 320,
      w2: 410.5,
      w3: 280,
      w4: 390.25,
      inProgress: 4,
      inRevision: 1,
      delivered: 12,
      potentialQueueUsd: 450,
      newChatCount: 9,
      newOrderCount: 5,
      newPaymentCount: 5,
      completedCount: 4,
      completedEarnUsd: 390.25,
      adminNotes: ['Slot Website Q4 penuh'],
    },
    {
      id: 'acc-2',
      name: 'SanterVGen / Rara',
      adminName: 'siti rahma', // case-insensitive merge onto Siti Rahma!
      platform: 'VGen',
      w1: 500,
      w2: 600,
      w3: 450,
      w4: 550,
      inProgress: 6,
      inRevision: 2,
      delivered: 18,
      potentialQueueUsd: 720,
      newChatCount: 14,
      newOrderCount: 7,
      newPaymentCount: 7,
      completedCount: 6,
      completedEarnUsd: 550,
      adminNotes: ['Repeat client VGen naik 20%'],
    },
    {
      id: 'acc-3',
      name: 'SketchHub / Budi',
      adminName: 'Budi Santoso',
      platform: 'Draw Market', // legacy -> Lain-lain
      w1: 150,
      w2: 200,
      w3: 175.5,
      w4: 224.5,
      inProgress: 2,
      inRevision: 0,
      delivered: 8,
      potentialQueueUsd: 180,
      newChatCount: 4,
      newOrderCount: 3,
      newPaymentCount: 3,
      completedCount: 3,
      completedEarnUsd: 224.5,
    },
    {
      id: 'acc-4',
      name: 'FiverrProStore',
      adminName: '', // unassigned -> 'Belum di-assign'
      platform: 'Fiverr',
      w1: 250,
      w2: 300,
      w3: 250,
      w4: 400,
      inProgress: 3,
      inRevision: 1,
      waitlist: 2,
      delivered: 9,
      potentialQueueUsd: 600,
    },
  ];

  it('sums Per-Market and Per-Admin-PIC breakdowns cleanly to exact studioTotalUsd with zero double-counting', () => {
    const breakdown = buildStudioReportBreakdown(
      // Pass a duplicate entry intentionally to verify strict id deduplication
      [...SAMPLE_STUDIO_ACCOUNTS, SAMPLE_STUDIO_ACCOUNTS[0]],
      DEFAULT_FX_RATE
    );

    // Expected studio total: 1400.75 + 2100 + 750 + 1200 = 5450.75
    expect(breakdown.totalAccounts).toBe(4);
    expect(breakdown.studioTotalUsd).toBe(5450.75);

    const sumFromAccounts = roundUsd(
      breakdown.accountRows.reduce((s, r) => s + r.totalUsd, 0)
    );
    const sumFromMarkets = roundUsd(
      breakdown.marketRows.reduce((s, m) => s + m.totalUsd, 0)
    );
    const sumFromAdminPics = roundUsd(
      breakdown.adminPicRows.reduce((s, p) => s + p.totalUsd, 0)
    );

    expect(sumFromAccounts).toBe(breakdown.studioTotalUsd);
    expect(sumFromMarkets).toBe(breakdown.studioTotalUsd);
    expect(sumFromAdminPics).toBe(breakdown.studioTotalUsd);

    // Verify canonical 7 markets & Open/Draw mapping
    expect(breakdown.marketRows.map((m) => m.market).sort()).toEqual(
      [...CANONICAL_DISPLAY_MARKETS].sort()
    );
    const websiteRow = breakdown.marketRows.find((m) => m.market === 'Website')!;
    const lainRow = breakdown.marketRows.find((m) => m.market === 'Lain-lain')!;
    const vgenRow = breakdown.marketRows.find((m) => m.market === 'VGen')!;
    const fiverrRow = breakdown.marketRows.find((m) => m.market === 'Fiverr')!;

    expect(websiteRow.totalUsd).toBe(1400.75);
    expect(websiteRow.accountCount).toBe(1);
    expect(lainRow.totalUsd).toBe(750);
    expect(lainRow.accountCount).toBe(1);
    expect(vgenRow.totalUsd).toBe(2100);
    expect(fiverrRow.totalUsd).toBe(1200);

    // Verify Admin PIC grouping, case-insensitive merge, and descending revenue sort
    expect(breakdown.adminPicRows.map((p) => p.adminPic)).toEqual([
      'Siti Rahma',
      'Belum di-assign',
      'Budi Santoso',
    ]);

    const rahmaPic = breakdown.adminPicRows[0];
    expect(rahmaPic.accountCount).toBe(2);
    expect(rahmaPic.totalUsd).toBe(3500.75);
    expect(rahmaPic.markets).toEqual(['Website', 'VGen']);
    expect(rahmaPic.doneCount).toBe(30);
    expect(rahmaPic.wipCount).toBe(10);
    expect(rahmaPic.newOrderCount).toBe(12);
  });

  it('replaces Open Market & Draw Market labels in Full Report computeMarketBreakdownAcrossUnits', () => {
    const markets = computeMarketBreakdownAcrossUnits([
      {
        marketBreakdownUsd: [
          { market: normalizeMarketBucket('Open Market'), usd: 500, pct: 50, accountCount: 1 },
          { market: normalizeMarketBucket('Draw Market'), usd: 500, pct: 50, accountCount: 1 },
        ],
      } as never,
    ]);

    const names = markets.map((m) => m.market);
    expect(names).toContain('Website');
    expect(names).toContain('Lain-lain');
    expect(names).not.toContain('Open Market');
    expect(names).not.toContain('Draw Market');
  });
});
