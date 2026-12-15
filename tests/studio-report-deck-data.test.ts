import React, { isValidElement, type ReactNode } from 'react';
import { Page } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import { buildWeeklyVisualExportData } from '@/lib/visual-export-data';
import {
  applyCorePeriodPayloadToStore,
  resetWorkspaceStoreForTest,
} from '@/lib/workspace-store';
import {
  buildStudioAccountBreakdownDeckData,
  MAX_RENSTRA_STUDIO_PAGES,
  MAX_TEAM_MEMBERS_PER_SLIDE,
} from '@/lib/studio-report-deck-data';
import { computeWeeklyAccountActivityFromDaily } from '@/lib/weekly-daily-sync';
import {
  buildStudioMonthlyDeckFinancialSummary,
  buildStudioMonthlyOutsourceBreakdown,
} from '@/components/reports/studio-monthly-report-pdf';
import { StudioWeeklyReportPdfDocument } from '@/components/reports/studio-weekly-report-pdf';

describe('Weekly topContributor sorting bugfix (lib/visual-export-data)', () => {
  it('ALWAYS selects the highest-earning account (SynWeb $100.80 / 100%), NEVER accounts[0] (Arusaki $0)', () => {
    const result = buildWeeklyVisualExportData({
      studioId: 'Synestra',
      coordinator: 'Aqila Nofal Aflakhi',
      activeMonth: 'November 2026',
      activeWeek: 'w1',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts: [
        {
          id: 'acc-arusaki',
          name: 'Arusaki',
          adminName: 'Rara',
          platform: 'VGen',
          w1: 0,
          w2: 0,
          w3: 0,
          w4: 0,
        },
        {
          id: 'acc-pipi',
          name: 'SynWeb / Admin Satu (SynWeb)',
          adminName: 'Admin Satu',
          platform: 'VGen',
          w1: 100.8,
          w2: 0,
          w3: 0,
          w4: 0,
        },
        {
          id: 'acc-ravier',
          name: 'Ravier',
          adminName: 'Ajeng',
          platform: 'Fiverr',
          w1: 0,
          w2: 0,
          w3: 0,
          w4: 0,
        },
      ],
    });

    expect(result.topContributor).toEqual({
      accountId: 'acc-pipi',
      accountName: 'SynWeb',
      market: 'VGen',
      totalUsd: 100.8,
      sharePct: 100,
    });
    expect(result.highlightNote).toContain('SynWeb');
    expect(result.highlightNote).toContain('100%');
    expect(result.highlightNote).not.toContain('Arusaki');
  });

  it('outputs "Belum ada realisasi omzet minggu ini" when all accounts are $0', () => {
    const result = buildWeeklyVisualExportData({
      studioId: 'Graviora',
      coordinator: 'Fendi Ardha',
      activeMonth: 'November 2026',
      activeWeek: 'w1',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts: [
        {
          id: 'acc-1',
          name: 'Arusaki',
          adminName: 'Admin A',
          platform: 'VGen',
          w1: 0,
          w2: 0,
          w3: 0,
          w4: 0,
        },
      ],
    });

    expect(result.topContributor).toBeNull();
    expect(result.highlightNote).toContain('Belum ada realisasi omzet minggu ini');
  });
});

describe('Studio Account Breakdown Deck Data Builder (lib/studio-report-deck-data)', () => {
  const SAMPLE_ACCOUNTS = [
    {
      id: 'acc-arusaki',
      name: 'Arusaki',
      adminName: 'Rara',
      platform: 'VGen',
      w1: 0,
      w2: 0,
      w3: 0,
      w4: 0,
      ordersDetail: {
        inProgress: 0,
        inRevision: 0,
        delivered: 0,
        activeOrderItems: [],
        realEarnUsdOverride: null,
        queueCount: 0,
        potentialEarnUsd: 0,
      },
      last7Days: {
        newChatCount: 2,
        newChatNotes: 'Follow up inquiry rigging',
        newOrderCount: 0,
        newOrderItems: [],
        newPaymentCount: 0,
        newPaymentItems: [],
        completedCount: 0,
        completedEarnUsd: 0,
        completedTipUsd: 0,
        adminNotes: ['Belum ada closing minggu ini'],
      },
      kpiChecklist: [],
    },
    {
      id: 'acc-pipi',
      name: 'SynWeb / Admin Satu (SynWeb)',
      adminName: 'Admin Satu',
      platform: 'VGen',
      w1: 100.8,
      w2: 0,
      w3: 0,
      w4: 0,
      ordersDetail: {
        inProgress: 1,
        inRevision: 0,
        delivered: 2,
        activeOrderItems: [],
        realEarnUsdOverride: null,
        queueCount: 0,
        potentialEarnUsd: 0,
      },
      last7Days: {
        newChatCount: 9,
        newChatNotes: '3 lead VTuber full body',
        newOrderCount: 4,
        newOrderItems: ['VTuber Model Full Body'],
        newPaymentCount: 3,
        newPaymentItems: ['DP $50 VGen'],
        completedCount: 2,
        completedEarnUsd: 100.8,
        completedTipUsd: 12.5,
        adminNotes: [
          'Klien repeat order untuk Chibi VTuber\nSlot minggu depan tersisa 2',
          'Perlu update portofolio VGen showcase',
        ],
      },
      kpiChecklist: [
        {
          id: 'k1',
          category: 'Produksi',
          title: 'Selesaikan 4 VTuber Model tepat waktu',
          targetMetric: '4/4',
          completed: true,
        },
        {
          id: 'k2',
          category: 'Marketing',
          title: 'Post 3 showcase X & VGen',
          targetMetric: '3 post',
          completed: false,
        },
        {
          id: 'k3',
          category: 'Finance',
          title: 'Rekonsiliasi payout VGen W1',
          targetMetric: '100%',
          completed: true,
        },
        {
          id: 'k4',
          category: 'SDM',
          title: 'Sync brief rigging dengan talent',
          targetMetric: 'Done',
          completed: true,
        },
      ],
    },
  ];

  const SAMPLE_ORDERS = [
    // SynWeb live orders: 2 Done (with Done partialUSD 99 ignored), 4 WIP (VTuber Model, o3 partialUSD 40),
    // 2 Revision (Chibi VTuber, o7 partialUSD 25), 1 Waitlist (Chibi VTuber), 1 Canceled (partialUSD 500 ignored!)
    {
      id: 'o1',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'VTuber Model',
      status: 'Done',
      isDone: true,
      realValueUSD: 60,
      partialUSD: 99,
      boostTipUSD: 12.5,
    },
    {
      id: 'o2',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'Chibi VTuber',
      status: 'Done',
      isDone: true,
      realValueUSD: 40.8,
      partialUSD: 0,
    },
    {
      id: 'o3',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'VTuber Model',
      status: 'WIP',
      isDone: false,
      realValueUSD: 80,
      partialUSD: 40,
    },
    {
      id: 'o4',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'VTuber Model',
      status: 'WIP',
      isDone: false,
      realValueUSD: 75,
      partialUSD: 0,
    },
    {
      id: 'o5',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'VTuber Model',
      status: 'WIP',
      isDone: false,
      realValueUSD: 70,
      partialUSD: 0,
    },
    {
      id: 'o6',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'VTuber Model',
      status: 'WIP',
      isDone: false,
      realValueUSD: 65,
      partialUSD: 0,
    },
    {
      id: 'o7',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'Chibi VTuber',
      status: 'Revision',
      isDone: false,
      realValueUSD: 35,
      partialUSD: 25,
    },
    {
      id: 'o8',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'Chibi VTuber',
      status: 'Revision',
      isDone: false,
      realValueUSD: 30,
      partialUSD: 0,
    },
    {
      id: 'o9',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'Chibi VTuber',
      status: 'Waitlist',
      isDone: false,
      realValueUSD: 25,
      partialUSD: 0,
    },
    {
      id: 'o10',
      accountId: 'acc-pipi',
      platform: 'VGen',
      product: 'Ignored Canceled Order',
      status: 'Cancelled',
      isDone: false,
      realValueUSD: 999,
      partialUSD: 500,
    },
  ];

  const SAMPLE_HR_MEMBERS = [
    {
      id: 'm1',
      full_name: 'Aqila Nofal Aflakhi',
      role_label: 'Koordinator Studio',
      studio_ids: ['synestra'],
      avatar_url: 'https://cdn.example.com/nofal.png',
      is_active: true,
    },
    {
      id: 'm2',
      full_name: 'Admin Satu',
      role_label: 'Second Line',
      studio_ids: ['synestra'],
      avatar_url: 'https://cdn.example.com/admin1.png',
      is_active: true,
    },
    {
      id: 'm3',
      full_name: 'Rara',
      role_label: 'Admin Marketing',
      studio_ids: ['synestra'],
      avatar_url: 'https://cdn.example.com/rara.png',
      is_active: true,
    },
  ];

  const SAMPLE_HR_TALENTS = [
    { id: 't1', full_name: 'Talent Satu', role_label: 'Ilustrator', studio_slug: 'synestra', is_active: true },
    { id: 't2', full_name: 'Talent Dua', role_label: 'Rigger', studio_slug: 'synestra', is_active: true },
    { id: 't3', full_name: 'Talent Tiga', role_label: 'Artist', studio_slug: 'synestra', is_active: true },
    { id: 't4', full_name: 'Talent Empat', role_label: 'Artist', studio_slug: 'synestra', is_active: true },
    { id: 't5', full_name: 'Talent Lima', role_label: 'Artist', studio_slug: 'synestra', is_active: true },
  ];

  it('computes accurate topContributor, Donut counts, product groups, Earn vs Queue, Last 7 Days, and 4-pillar KPIs', () => {
    const deck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-11',
      activeMonth: 'November 2026',
      selectedWeek: 'w1',
      fxRate: 17000,
      accounts: SAMPLE_ACCOUNTS,
      orderEntries: SAMPLE_ORDERS,
      hrMembers: SAMPLE_HR_MEMBERS,
      hrTalents: SAMPLE_HR_TALENTS,
      monthlyGoal: 'Tembus $5,000 bulan November',
      studioNotes: ['Fokus peningkatan konversi chat VGen'],
    });

    // Top contributor strictly picks SynWeb ($100.80 / 100%), NEVER Arusaki ($0)
    expect(deck.topContributor).toEqual({
      accountId: 'acc-pipi',
      accountName: 'SynWeb',
      platform: 'VGen',
      totalUsd: 100.8,
      sharePct: 100,
    });
    expect(deck.omsetMatrixRows[0].accountName).toBe('SynWeb');
    expect(deck.omsetMatrixRows[1].accountName).toBe('Arusaki');

    // Per-account spotlight for SynWeb
    const pipi = deck.accountSpotlights.find((a) => a.accountId === 'acc-pipi')!;
    expect(pipi).toBeDefined();
    expect(pipi.picName).toBe('Admin Satu');
    expect(pipi.picAvatarUrl).toBe('https://cdn.example.com/admin1.png');

    // Donut counts (excluding canceled order!)
    expect(pipi.orderCounts).toEqual({
      deliveredCount: 2,
      inProgressCount: 4,
      inRevisionCount: 2,
      waitlistCount: 1,
      activeCount: 7,
      totalOrderCount: 9,
    });

    // Active orders grouped by product: VTuber Model x 4, Chibi VTuber x 3
    expect(pipi.activeOrdersByProduct).toEqual([
      { label: 'VTuber Model', count: 4 },
      { label: 'Chibi VTuber', count: 3 },
    ]);

    // Financial metrics: Earn Real $100.80 vs Potensi Pendapatan (VGen Upfront = active Partial $40 + $25 = $65, NOT backlog realValueUSD $380)
    expect(pipi.financial.realEarnUsd).toBe(100.8);
    expect(pipi.financial.realEarnIdr).toBe(Math.round(100.8 * 17000));
    expect(pipi.financial.potentialQueueUsd).toBe(65);
    expect(pipi.financial.potentialQueueIdr).toBe(65 * 17000);
    expect(pipi.financial.potentialSourceMode).toBe('partial');
    expect(pipi.financial.potentialSourceLabel).toBe('Partial');
    expect(pipi.financial.potentialItemCount).toBe(2);
    expect(pipi.financial.queueCount).toBe(7);

    // Last 7 Days & Catatan Admin newline splitting
    expect(pipi.last7Days.newChatCount).toBe(9);
    expect(pipi.last7Days.newOrderCount).toBe(4);
    expect(pipi.last7Days.newPaymentCount).toBe(3);
    expect(pipi.last7Days.completedCount).toBe(2);
    expect(pipi.last7Days.completedEarnUsd).toBe(100.8);
    expect(pipi.last7Days.completedTipUsd).toBe(12.5);
    expect(pipi.last7Days.completedItems).toEqual([
      { label: 'Chibi VTuber', count: 1 },
      { label: 'VTuber Model', count: 1 },
    ]);
    expect(pipi.last7Days.adminNotes).toEqual([
      'Klien repeat order untuk Chibi VTuber',
      'Slot minggu depan tersisa 2',
      'Perlu update portofolio VGen showcase',
    ]);

    // 4-pillar KPI grouping
    expect(pipi.totalKpiCount).toBe(4);
    expect(pipi.doneKpiCount).toBe(3);
    expect(pipi.kpiPillars.Produksi.items[0]).toMatchObject({
      text: 'Selesaikan 4 VTuber Model tepat waktu',
      done: true,
    });
    expect(pipi.kpiPillars.Marketing.items[0]).toMatchObject({
      text: 'Post 3 showcase X & VGen',
      done: false,
    });
    expect(pipi.kpiPillars.Finance.doneCount).toBe(1);
    expect(pipi.kpiPillars.SDM.doneCount).toBe(1);
  });

  it('chunks Personal Team cleanly into max 6 members/slide and strictly enforces Tier 4 single-account scoping', () => {
    // 8 total active studio members (3 HR staff + 5 talents) -> 2 team pages: [6, 2]
    const studioDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-11',
      activeMonth: 'November 2026',
      selectedWeek: 1,
      accounts: SAMPLE_ACCOUNTS,
      orderEntries: SAMPLE_ORDERS,
      hrMembers: SAMPLE_HR_MEMBERS,
      hrTalents: SAMPLE_HR_TALENTS,
    });

    expect(MAX_TEAM_MEMBERS_PER_SLIDE).toBe(6);
    expect(studioDeck.teamMembers.length).toBe(8);
    expect(studioDeck.teamPages).toHaveLength(2);
    expect(studioDeck.teamPages[0]).toHaveLength(6);
    expect(studioDeck.teamPages[1]).toHaveLength(2);
    // Studio slide count = Cover (1) + Progress/MRG (1) + Market/PIC (1) + 2 accounts + 2 team pages + Closing (1) = 8
    expect(studioDeck.totalSlides).toBe(8);

    // Tier 4 single-account scoping: strictly isolates SynWeb ONLY (Cover + 1 Account Slide + Closing = 3 slides)
    const scopedDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-11',
      activeMonth: 'November 2026',
      selectedWeek: 'w2',
      scopeAccountId: 'acc-pipi',
      accounts: SAMPLE_ACCOUNTS,
      orderEntries: SAMPLE_ORDERS,
      hrMembers: SAMPLE_HR_MEMBERS,
      hrTalents: SAMPLE_HR_TALENTS,
    });

    expect(scopedDeck.scopeMode).toBe('account');
    expect(scopedDeck.accountCount).toBe(1);
    expect(scopedDeck.accountSpotlights).toHaveLength(1);
    expect(scopedDeck.accountSpotlights[0].accountId).toBe('acc-pipi');
    expect(scopedDeck.periodSubtitle).toBe('SynWeb · November 2026 · Week 2');
    expect(scopedDeck.totalSlides).toBe(3);
  });
});

describe('Studio Monthly Report PDF Financial, Outsource Per-Artist Split & Account W1-W4 KPIs', () => {
  it('computes exact 4-KPI monthly financial summary (Omzet, Kas + Ekuitas, % Likuid, CPM, Estimasi Laba & Runway)', () => {
    const fin = buildStudioMonthlyDeckFinancialSummary({
      totalOmzetUsd: 4598,
      totalOmzetIdr: 4598 * 17000, // Rp 78.166.000
      kasEquityIdr: 120_000_000,
      kasTabunganIdr: 96_000_000,
      cpmIdr: 40_000_000,
    });

    expect(fin.totalOmzetUsd).toBe(4598);
    expect(fin.totalOmzetIdr).toBe(78_166_000);
    expect(fin.kasEquityIdr).toBe(120_000_000);
    expect(fin.kasTabunganIdr).toBe(96_000_000);
    expect(fin.kasLikuidPct).toBe(80);
    expect(fin.cpmIdr).toBe(40_000_000);
    expect(fin.estimasiLabaIdr).toBe(38_166_000);
    expect(fin.isSurplus).toBe(true);
    expect(fin.runwayMonths).toBe(3.0);
    expect(fin.runwayLabel).toBe('Runway 3.0 bln');
  });

  it('computes exact per-artist outsource summary (Freelance Dalam vs Luar & Paid vs Unpaid split)', () => {
    const out = buildStudioMonthlyOutsourceBreakdown({
      entries: [
        {
          id: 'out-1',
          // Multi-artist brief: Artist 1 (Dalam, Paid Rp 1.500.000) + Artist 2 (Luar, Unpaid Rp 2.000.000)
          isPaid: false,
          freelancers: [
            {
              dealFeeIDR: 1_500_000,
              isPaid: true,
              executorType: 'Freelance Dalam',
            },
            {
              dealFeeIDR: 2_000_000,
              isPaid: false,
              executorType: 'Freelance Luar',
            },
          ],
        },
        {
          id: 'out-2',
          // Single-artist brief: Dalam, Paid Rp 1.000.000
          isPaid: true,
          freelancers: [
            {
              dealFeeIDR: 1_000_000,
              isPaid: true,
              executorType: 'Freelance Dalam',
            },
          ],
        },
        {
          id: 'out-3',
          // Legacy single-entry without freelancers array: Luar, Unpaid Rp 500.000
          isPaid: false,
          dealFeeIDR: 500_000,
          executorType: 'Freelance Luar',
        },
      ],
    });

    expect(out.briefCount).toBe(3);
    expect(out.totalDealIdr).toBe(5_000_000);
    expect(out.paidCount).toBe(2);
    expect(out.paidIdr).toBe(2_500_000);
    expect(out.unpaidCount).toBe(2);
    expect(out.unpaidIdr).toBe(2_500_000);
    expect(out.dalamCount).toBe(2);
    expect(out.luarCount).toBe(2);
    expect(out.dalamPct).toBe(50);
    expect(out.luarPct).toBe(50);
  });

  it('computes full-month per-account W1-W4 totals, Share %, and 4-pillar KPI completion ratios cleanly', () => {
    const monthlyDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-11',
      activeMonth: 'November 2026',
      selectedWeek: 4,
      scopeMode: 'studio',
      fxRate: 17000,
      accounts: [
        {
          id: 'acc-alpha',
          name: 'SynWeb / Admin Satu (SynWeb)',
          adminName: 'Admin Satu',
          platform: 'VGen',
          w1: 200,
          w2: 300,
          w3: 250,
          w4: 250,
          kpiChecklist: [
            { id: '1', category: 'Produksi', title: 'Rigging tepat waktu', completed: true },
            { id: '2', category: 'Marketing', title: 'Promo VGen', completed: true },
            { id: '3', category: 'Finance', title: 'Rekap bulanan', completed: true },
            { id: '4', category: 'SDM', title: 'Onboarding artist', completed: false },
          ],
        },
        {
          id: 'acc-beta',
          name: 'Ravier / Rara',
          adminName: 'Rara',
          platform: 'Fiverr',
          w1: 100,
          w2: 150,
          w3: 125,
          w4: 125,
          kpiChecklist: [
            { id: '5', category: 'Produksi', title: 'Delivery < 7 hari', completed: true },
            { id: '6', category: 'Marketing', title: 'Gig SEO update', completed: false },
          ],
        },
      ],
    });

    expect(monthlyDeck.totals.totalUsd).toBe(1500);
    expect(monthlyDeck.totals.w1Usd).toBe(300);
    expect(monthlyDeck.totals.w2Usd).toBe(450);
    expect(monthlyDeck.totals.w3Usd).toBe(375);
    expect(monthlyDeck.totals.w4Usd).toBe(375);

    const alpha = monthlyDeck.accountSpotlights.find((a) => a.accountId === 'acc-alpha')!;
    expect(alpha.financial.w1).toBe(200);
    expect(alpha.financial.w2).toBe(300);
    expect(alpha.financial.w3).toBe(250);
    expect(alpha.financial.w4).toBe(250);
    expect(alpha.financial.realEarnUsd).toBe(1000);
    expect(alpha.financial.sharePct).toBe(67);
    expect(alpha.doneKpiCount).toBe(3);
    expect(alpha.totalKpiCount).toBe(4);

    const beta = monthlyDeck.accountSpotlights.find((a) => a.accountId === 'acc-beta')!;
    expect(beta.financial.realEarnUsd).toBe(500);
    expect(beta.financial.sharePct).toBe(33);
    expect(beta.doneKpiCount).toBe(1);
    expect(beta.totalKpiCount).toBe(2);
  });
});

const REACT_FRAGMENT_SYMBOL = Symbol.for('react.fragment');

interface CollectedPdfPage {
  wrap?: boolean;
  text: string;
}

function collectTextFromPdfTree(node: ReactNode): string[] {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return [];
  }
  if (typeof node === 'string' || typeof node === 'number') {
    const clean = String(node).trim();
    return clean ? [clean] : [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => collectTextFromPdfTree(child));
  }
  if (!isValidElement(node)) {
    return [];
  }
  const props = (node.props ?? {}) as { children?: ReactNode };
  if ((node.type as unknown) === REACT_FRAGMENT_SYMBOL) {
    return collectTextFromPdfTree(props.children);
  }
  if (typeof node.type === 'function' && node.type !== Page) {
    const rendered = (node.type as (p: Record<string, unknown>) => ReactNode)(
      node.props as Record<string, unknown>
    );
    return collectTextFromPdfTree(rendered);
  }
  return collectTextFromPdfTree(props.children);
}

function collectPdfPagesFromTree(node: ReactNode): CollectedPdfPage[] {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => collectPdfPagesFromTree(child));
  }
  if (!isValidElement(node)) {
    return [];
  }
  const props = (node.props ?? {}) as { wrap?: boolean; children?: ReactNode };
  if (node.type === Page) {
    return [
      {
        wrap: props.wrap,
        text: collectTextFromPdfTree(props.children).join(' | '),
      },
    ];
  }
  if ((node.type as unknown) === REACT_FRAGMENT_SYMBOL) {
    return collectPdfPagesFromTree(props.children);
  }
  if (typeof node.type === 'function') {
    const rendered = (node.type as (p: Record<string, unknown>) => ReactNode)(
      node.props as Record<string, unknown>
    );
    return collectPdfPagesFromTree(rendered);
  }
  return collectPdfPagesFromTree(props.children);
}

describe('Weekly Report Studio PDF Redesign — Potensi Pendapatan, Itemized Last 7 Days & 2-Page-Per-Account Layout', () => {
  it('computes Potensi Pendapatan strictly from active Partial for VGen/Etsy/Upfront platforms and Queue (realValueUSD) for Fiverr', () => {
    const upfrontPlatforms = [
      'VGen',
      'Etsy',
      'Ko-fi',
      'Website',
      'Open Market',
      'Draw Market',
      'LTK',
      'Lain-lain',
    ] as const;

    for (const platform of upfrontPlatforms) {
      const orders = [
        {
          id: `${platform}-wip-partial`,
          accountId: 'acc-upfront',
          week: 2,
          product: 'VTuber Halfbody',
          platform,
          status: 'WIP',
          isDone: false,
          realValueUSD: 300, // backlog value MUST be ignored for Upfront Potensi Pendapatan
          partialUSD: 90,
        },
        {
          id: `${platform}-rev-partial`,
          accountId: 'acc-upfront',
          week: 2,
          product: 'Chibi Pack',
          platform,
          status: 'Revision',
          isDone: false,
          realValueUSD: 120, // ignored
          partialUSD: 35,
        },
        {
          id: `${platform}-done-ignored`,
          accountId: 'acc-upfront',
          week: 2,
          product: 'Finished Model',
          platform,
          status: 'Done',
          isDone: true,
          realValueUSD: 250,
          partialUSD: 100, // Done order partial MUST be excluded
        },
      ];

      const weekly = computeWeeklyAccountActivityFromDaily(
        { id: 'acc-upfront', name: 'Upfront Store', platform },
        [],
        orders,
        'W2',
        17000
      );
      expect(weekly.potentialQueueUsd).toBe(125); // 90 + 35 ONLY
      expect(weekly.activeOrderPartialUsd).toBe(125);
      expect(weekly.activeOrderPartialCount).toBe(2);

      const deck = buildStudioAccountBreakdownDeckData({
        studioId: 'Synestra',
        studioSlug: 'synestra',
        activePeriodKey: '2026-12',
        activeMonth: 'Desember 2026',
        selectedWeek: 2,
        fxRate: 17000,
        pagesPerAccount: 2,
        accounts: [
          {
            id: 'acc-upfront',
            name: 'Upfront Store',
            platform,
            adminName: 'Admin Satu',
            w1: 0,
            w2: 0,
            w3: 0,
            w4: 0,
          },
        ],
        inboxEntries: [],
        orderEntries: orders,
      });

      const spot = deck.accountSpotlights[0]!;
      expect(spot.financial.potentialQueueUsd).toBe(125);
      expect(spot.financial.potentialSourceMode).toBe('partial');
      expect(spot.financial.potentialSourceLabel).toBe('Partial');
      expect(spot.financial.potentialItemCount).toBe(2);
    }

    // Fiverr (On-Done) MUST use Queue (unfinished order realValueUSD)
    const fiverrOrders = [
      {
        id: 'fiv-1',
        accountId: 'acc-fiverr',
        week: 2,
        product: 'Logo Mascot',
        platform: 'Fiverr',
        status: 'WIP',
        isDone: false,
        realValueUSD: 160,
        partialUSD: 20, // not used for Fiverr Potensi Pendapatan
      },
      {
        id: 'fiv-2',
        accountId: 'acc-fiverr',
        week: 2,
        product: 'Overlay Pack',
        platform: 'Fiverr',
        status: 'Waitlist',
        isDone: false,
        realValueUSD: 80,
        partialUSD: 0,
      },
      {
        id: 'fiv-done',
        accountId: 'acc-fiverr',
        week: 2,
        product: 'Banner Kit',
        platform: 'Fiverr',
        status: 'Done',
        isDone: true,
        realValueUSD: 100,
      },
    ];

    const fiverrDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Imajiro',
      studioSlug: 'imajiro',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      selectedWeek: 2,
      fxRate: 17000,
      pagesPerAccount: 2,
      accounts: [
        {
          id: 'acc-fiverr',
          name: 'Imajiro Fiverr',
          platform: 'Fiverr',
          adminName: 'Octora',
          w1: 0,
          w2: 0,
          w3: 0,
          w4: 0,
        },
      ],
      inboxEntries: [],
      orderEntries: fiverrOrders,
    });

    const fivSpot = fiverrDeck.accountSpotlights[0]!;
    expect(fivSpot.financial.potentialQueueUsd).toBe(240); // 160 + 80 Queue
    expect(fivSpot.financial.potentialSourceMode).toBe('queue');
    expect(fivSpot.financial.potentialSourceLabel).toBe('Queue (Order Progress)');
    expect(fivSpot.financial.potentialItemCount).toBe(2);
  });

  it('builds itemized Last 7 Days breakdown across all 4 boxes (with +N lainnya cap) and renders 2 wrap={false} pages per account in Studio & Tier-4 Account PDF', () => {
    const accounts = [
      {
        id: 'acc-vgen',
        name: 'SynWeb / Admin Satu (SynWeb)',
        adminName: 'Admin Satu',
        platform: 'VGen',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
        last7Days: {
          adminNotesByWeek: {
            w2: [
              'Follow up klien fullbody untuk konversi minggu ini',
              'Konfirmasi jadwal rigging slot berikutnya dengan talent',
            ],
          },
        },
        kpiChecklist: [
          {
            id: 'k-prod',
            category: 'Produksi',
            title:
              'Selesaikan seluruh batch ilustrasi dan rigging karakter fullbody tepat waktu tanpa revisi mayor',
            targetMetric: '6/6 slot W2',
            completed: true,
          },
          {
            id: 'k-mkt',
            category: 'Marketing',
            title: 'Upload portofolio showcase X & VGen minimal 4 post per minggu',
            targetMetric: '4 post',
            completed: true,
          },
          {
            id: 'k-fin',
            category: 'Finance',
            title: 'Jaga rasio partial DP di atas 45% untuk order custom antrean panjang',
            targetMetric: '>= 45%',
            completed: false,
          },
          {
            id: 'k-sdm',
            category: 'SDM',
            title: 'Brief mingguan ilustrator dan rigger setiap Senin pagi',
            targetMetric: '100% hadir',
            completed: true,
          },
        ],
      },
      {
        id: 'acc-fiv',
        name: 'Imajiro Studio',
        adminName: 'Octora',
        platform: 'Fiverr',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
      },
    ];

    const inboxEntries = [
      // 5 distinct products in W2 non-Partial -> New Chat must cap at 3 + '+2 lainnya'
      { accountId: 'acc-vgen', week: 2, status: 'Ongoing', product: 'VTuber Model', realValueUSD: 0, clientName: 'C1' },
      { accountId: 'acc-vgen', week: 2, status: 'Ongoing', product: 'VTuber Model', realValueUSD: 0, clientName: 'C2' },
      { accountId: 'acc-vgen', week: 2, status: 'Place Order', product: 'Chibi Pack', realValueUSD: 90, clientName: 'C3' },
      { accountId: 'acc-vgen', week: 2, status: 'Place Order', product: 'Emote Set', realValueUSD: 50, clientName: 'C4' },
      { accountId: 'acc-vgen', week: 2, status: 'Ongoing', product: 'Banner Art', realValueUSD: 0, clientName: 'C5' },
      { accountId: 'acc-vgen', week: 2, status: 'Ongoing', product: 'Logo Badge', realValueUSD: 0, clientName: 'C6' },
      // Partial rows MUST be excluded from New Chat, included ONLY in New Payment
      { accountId: 'acc-vgen', week: 2, status: 'Partial', product: 'Rigging Upgrade', realValueUSD: 145, clientName: 'C7' },
      { accountId: 'acc-vgen', week: 2, status: 'Partial', product: 'Background Scene', realValueUSD: 55, clientName: 'C8' },
      // W1 row MUST NOT leak into W2
      { accountId: 'acc-vgen', week: 1, status: 'Place Order', product: 'Old W1 Item', realValueUSD: 80, clientName: 'Old' },
    ];

    const orderEntries = [
      {
        id: 'ord-v1',
        accountId: 'acc-vgen',
        week: 2,
        platform: 'VGen',
        product: 'Chibi Pack',
        status: 'WIP',
        isDone: false,
        realValueUSD: 180,
        partialUSD: 70,
      },
      {
        id: 'ord-v2',
        accountId: 'acc-vgen',
        week: 2,
        platform: 'VGen',
        product: 'VTuber Fullbody',
        status: 'Done',
        isDone: true,
        realValueUSD: 220,
        partialUSD: 0,
        boostTipUSD: 15,
      },
      {
        id: 'ord-f1',
        accountId: 'acc-fiv',
        week: 2,
        platform: 'Fiverr',
        product: 'Twitch Package',
        status: 'WIP',
        isDone: false,
        realValueUSD: 200,
        partialUSD: 0,
      },
    ];

    const deckData = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      selectedWeek: 2,
      fxRate: 17000,
      pagesPerAccount: 2,
      accounts,
      inboxEntries,
      orderEntries,
      hrMembers: [
        {
          id: 'hr-1',
          full_name: 'Aqila Nofal Aflakhi',
          role_label: 'Koordinator Studio',
          studio_ids: ['synestra'],
          is_active: true,
        },
      ],
    });

    const vgen = deckData.accountSpotlights.find((a) => a.accountId === 'acc-vgen')!;
    expect(vgen.last7Days.newChatCount).toBe(6);
    expect(vgen.last7Days.newChatItems).toEqual([
      { label: 'VTuber Model', count: 2 },
      { label: 'Banner Art', count: 1 },
      { label: 'Chibi Pack', count: 1 },
      { label: '+2 lainnya', count: 2, isOthers: true },
    ]);
    expect(vgen.last7Days.newOrderCount).toBe(2);
    expect(vgen.last7Days.newOrderItems).toEqual([
      { label: 'Chibi Pack', count: 1 },
      { label: 'Emote Set', count: 1 },
    ]);
    expect(vgen.last7Days.newPaymentCount).toBe(2);
    expect(vgen.last7Days.newPaymentTotalUsd).toBe(200);
    expect(vgen.last7Days.newPaymentItems).toEqual([
      { label: 'Background Scene', count: 1 },
      { label: 'Rigging Upgrade', count: 1 },
    ]);
    expect(vgen.last7Days.completedCount).toBe(1);
    expect(vgen.last7Days.completedEarnUsd).toBe(220);
    expect(vgen.last7Days.completedTipUsd).toBe(15);
    expect(vgen.last7Days.completedItems).toEqual([
      { label: 'VTuber Fullbody', count: 1 },
    ]);
    expect(vgen.financial.potentialQueueUsd).toBe(70);

    // 1. Studio Scope Weekly PDF: Cover (1) + Slide2 (1) + Slide3 (1) + 2*2 Account Pages (4) + Team (1) + Closing (1) = 9 Pages
    const studioDoc = React.createElement(StudioWeeklyReportPdfDocument, {
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      activeWeek: 'w2',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts,
      inboxEntries,
      orderEntries,
      hrMembers: [
        {
          id: 'hr-1',
          full_name: 'Aqila Nofal Aflakhi',
          role_label: 'Koordinator Studio',
          studio_ids: ['synestra'],
          is_active: true,
        },
      ],
    });
    const studioPages = collectPdfPagesFromTree(studioDoc);
    expect(studioPages).toHaveLength(9);
    for (const page of studioPages) {
      expect(page.wrap).toBe(false);
    }

    // Slide 2: Potensi Pendapatan ($) replaces Potensi Antrean ($)
    expect(studioPages[1]!.text).toContain('Potensi Pendapatan ($)');
    expect(studioPages[1]!.text).not.toContain('Potensi Antrean');

    // Account 1 (Fiverr vs VGen sorting: VGen has higher earn, so Account 1 = SynWeb)
    const acc1Page1 = studioPages[3]!.text;
    const acc1Page2 = studioPages[4]!.text;
    expect(acc1Page1).toContain('Akun 1/2 · 1/2');
    expect(acc1Page1).toContain('Potensi Pendapatan ($)');
    expect(acc1Page1).toContain('Partial');
    expect(acc1Page1).toContain('Last 7 Days Activity');
    expect(acc1Page1).toContain('New Chat');
    expect(acc1Page1).toContain('New Order');
    expect(acc1Page1).toContain('New Payment');
    expect(acc1Page1).toContain('Completed');
    expect(acc1Page1).toContain('+2 lainnya');
    expect(acc1Page1).toContain('Rigging Upgrade');
    expect(acc1Page1).toContain('VTuber Fullbody');
    expect(acc1Page1).toContain('Catatan Admin (Week 2)');
    expect(acc1Page1).toContain('Follow up klien fullbody untuk konversi minggu ini');

    expect(acc1Page2).toContain('Akun 1/2 · 2/2');
    expect(acc1Page2).toContain('Renstra / KPI Akun (4 Pilar)');
    expect(acc1Page2).toContain('3/4 Tercapai');
    expect(acc1Page2).toContain('Produksi');
    expect(acc1Page2).toContain('Marketing');
    expect(acc1Page2).toContain('Finance');
    expect(acc1Page2).toContain('SDM');
    // Generous untruncated KPI text (108+ chars) MUST appear in full
    expect(acc1Page2).toContain(
      'Selesaikan seluruh batch ilustrasi dan rigging karakter fullbody tepat waktu tanpa revisi mayor (6/6 slot W2)'
    );

    // Account 2 (Fiverr): Queue (Order Progress)
    const acc2Page1 = studioPages[5]!.text;
    expect(acc2Page1).toContain('Akun 2/2 · 1/2');
    expect(acc2Page1).toContain('Queue (Order Progress)');

    // 2. Account Scope (Tier 4 single-account): Cover (1) + Account Pages (2) + Closing (1) = 4 Pages
    const accountDoc = React.createElement(StudioWeeklyReportPdfDocument, {
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      activeWeek: 'w2',
      fxRate: 17000,
      scopeMode: 'account',
      focusedAccountId: 'acc-vgen',
      accounts,
      inboxEntries,
      orderEntries,
    });
    const accountPages = collectPdfPagesFromTree(accountDoc);
    expect(accountPages).toHaveLength(4);
    for (const page of accountPages) {
      expect(page.wrap).toBe(false);
    }
    expect(accountPages[1]!.text).toContain('Akun 1/1 · 1/2');
    expect(accountPages[2]!.text).toContain('Akun 1/1 · 2/2');
  });

  it('preserves W1 & carry-over active orders/partialUSD in Week 2 Pipeline Order & Potensi Pendapatan ($) across Studio & Account cards', () => {
    const pipiUuid = '11111111-1111-4111-8111-111111111111';
    const fivUuid = '22222222-2222-4222-8222-222222222222';
    const accounts = [
      {
        id: pipiUuid,
        name: 'SynWeb / Admin Satu (SynWeb)',
        adminName: 'Admin Satu',
        platform: 'Website',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
      },
      {
        id: fivUuid,
        name: 'Pinkkurina',
        adminName: 'Ajeng Dwi Manggiasih',
        platform: 'Fiverr',
        w1: 0,
        w2: 0,
        w3: 0,
        w4: 0,
      },
    ];

    const inboxEntries = [
      {
        id: 'inb-w1',
        accountId: pipiUuid,
        week: 1,
        status: 'Place Order',
        product: 'W1 Fullbody',
        realValueUSD: 200,
        clientName: 'W1Buyer',
      },
      {
        id: 'inb-w2',
        accountId: pipiUuid,
        week: 2,
        status: 'Ongoing',
        product: 'W2 Lead',
        realValueUSD: 0,
        clientName: 'W2Chatter',
      },
    ];

    const orderEntries = [
      // W1 active WIP on Website matched by name alias + partialUSD $175 -> MUST appear in W2!
      {
        id: 'ord-w1-partial',
        accountId: 'synweb',
        week: 1,
        platform: 'Website',
        product: 'Carryover VTuber Model',
        status: 'WIP',
        isDone: false,
        realValueUSD: 450,
        partialUSD: 175,
        orderInDate: '2026-11-28',
      },
      // W1 completed order -> MUST count in Delivered (Pipeline Order / Donut), NOT in Last 7 Days Completed for W2
      {
        id: 'ord-w1-done',
        accountId: pipiUuid,
        week: 1,
        platform: 'Website',
        product: 'W1 Finished Art',
        status: 'Done',
        isDone: true,
        realValueUSD: 200,
        partialUSD: 0,
        orderInDate: '2026-12-02',
        doneDate: '2026-12-05',
      },
      // Fiverr W1 active order -> MUST sum realValueUSD $180 into Pinkkurina & Studio Potensi Pendapatan in W2
      {
        id: 'ord-fiv-w1',
        accountId: 'pinkkurina',
        week: 1,
        platform: 'Fiverr',
        product: 'Overlay Kit',
        status: 'Revision',
        isDone: false,
        realValueUSD: 180,
        partialUSD: 0,
        orderInDate: '2026-12-04',
      },
    ];

    const deck = buildStudioAccountBreakdownDeckData({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      selectedWeek: 2,
      fxRate: 17000,
      pagesPerAccount: 2,
      accounts,
      inboxEntries,
      orderEntries,
    });

    // Studio Slide 2 totals MUST NOT be 0/0 or $0 in Week 2!
    expect(deck.totals.doneCount).toBe(1);
    expect(deck.totals.inProgressCount).toBe(1);
    expect(deck.totals.inRevisionCount).toBe(1);
    expect(deck.totals.activeOrderCount).toBe(2);
    expect(deck.totals.totalOrderCount).toBe(3);
    expect(deck.totals.potentialQueueUsd).toBe(355); // 175 + 180 exact sum
    expect(deck.totals.potentialQueueIdr).toBe(355 * 17000);

    const pipi = deck.accountSpotlights.find((a) => a.accountId === pipiUuid)!;
    expect(pipi.platform).toBe('Website');
    expect(pipi.orderCounts.activeCount).toBe(1);
    expect(pipi.orderCounts.deliveredCount).toBe(1);
    expect(pipi.financial.potentialQueueUsd).toBe(175);
    // Week 2 Last 7 Days strictly stays Week 2 (1 Ongoing chat, 0 newOrder, 0 W2 completed)
    expect(pipi.last7Days.newChatCount).toBe(1);
    expect(pipi.last7Days.newOrderCount).toBe(0);
    expect(pipi.last7Days.completedCount).toBe(0);

    const pink = deck.accountSpotlights.find((a) => a.accountId === fivUuid)!;
    expect(pink.platform).toBe('Fiverr');
    expect(pink.financial.potentialQueueUsd).toBe(180);

    const picAjeng = deck.adminPicBreakdown.find((p) =>
      p.picName.includes('Ajeng')
    )!;
    expect(picAjeng.activeCount).toBe(1);
  });

  it('renders custom Week 1-4 KPI pillars dynamically with zero empty 0/0 boxes, zero +N lainnya truncation, and zero October seed leakage', () => {
    const customPillars = [
      {
        id: 'p-w1',
        title: 'Week 1',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `w1-c-${i + 1}`,
          title: `Week 1 Deliverable Item #${i + 1} untuk produksi ilustrasi karakter`,
          targetMetric: 'Done W1',
          completed: true,
        })),
      },
      {
        id: 'p-w2',
        title: 'Week 2',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `w2-c-${i + 1}`,
          title: `Week 2 Deliverable Item #${i + 1} showcase & follow up klien aktif`,
          targetMetric: 'Done W2',
          completed: true,
        })),
      },
      {
        id: 'p-w3',
        title: 'Week 3',
        cards: Array.from({ length: 6 }, (_, i) => ({
          id: `w3-c-${i + 1}`,
          title: `Week 3 Target Sprint #${i + 1} dengan verifikasi QC koordinator`,
          targetMetric: 'Target W3',
          completed: false,
        })),
      },
      {
        id: 'p-w4',
        title: 'Week 4',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `w4-c-${i + 1}`,
          title: `Week 4 Closing & Payout Audit Item #${i + 1} laporan akhir bulan`,
          targetMetric: 'Target W4',
          completed: false,
        })),
      },
    ];

    const accounts = [
      {
        id: 'acc-pinkkurina',
        name: 'Pinkkurina',
        adminName: 'Ajeng Dwi Manggiasih',
        platform: 'Website',
        w1: 100,
        w2: 0,
        w3: 0,
        w4: 0,
        kpiPillars: customPillars,
      },
      // Empty account with stale October seed accidentally attached MUST be stripped in >= 2026-11
      {
        id: 'acc-synweb-empty',
        name: 'SynWeb',
        adminName: 'Admin Satu',
        platform: 'Website',
        w1: 50,
        w2: 0,
        w3: 0,
        w4: 0,
        kpiChecklist: [
          {
            id: 'kpi-prod-1',
            category: 'Produksi',
            title: 'Produksi BGM Shop',
            targetMetric: '4 Track Pack Ready',
            completed: true,
          },
          {
            id: 'kpi-prod-3',
            category: 'Produksi',
            title: 'Update Sample Showcase Rigging 2.0',
            targetMetric: 'W4 Oktober',
            completed: false,
          },
          {
            id: 'kpi-fin-1',
            category: 'Finance',
            title: 'Target Earning $2000',
            targetMetric: '$1,570 / $2,000',
            completed: false,
          },
        ],
      },
    ];

    const doc = React.createElement(StudioWeeklyReportPdfDocument, {
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      activeWeek: 'w2',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts,
      inboxEntries: [],
      orderEntries: [],
    });

    const pages = collectPdfPagesFromTree(doc);
    for (const page of pages) {
      expect(page.wrap).toBe(false);
    }

    const joinedAllText = pages.map((p) => p.text).join('\n');
    // ALL 21 items of Pinkkurina must be present with ZERO "+N lainnya" truncation
    expect(joinedAllText).toContain('10/21 Tercapai');
    expect(joinedAllText).toContain('Week 1');
    expect(joinedAllText).toContain('5/5 Tercapai');
    expect(joinedAllText).toContain('Week 3');
    expect(joinedAllText).toContain('0/6 Tercapai');
    expect(joinedAllText).toContain('Week 4');
    expect(joinedAllText).toContain('0/5 Tercapai');
    expect(joinedAllText).not.toContain('KPI lainnya');
    for (let i = 1; i <= 5; i++) {
      expect(joinedAllText).toContain(`Week 1 Deliverable Item #${i}`);
      expect(joinedAllText).toContain(`Week 2 Deliverable Item #${i}`);
      expect(joinedAllText).toContain(`Week 4 Closing & Payout Audit Item #${i}`);
    }
    for (let i = 1; i <= 6; i++) {
      expect(joinedAllText).toContain(`Week 3 Target Sprint #${i}`);
    }

    // Pinkkurina MUST NEVER show empty Marketing/Finance/SDM 0/0 cards
    const pinkKpiPages = pages.filter(
      (p) =>
        p.text.includes('Pinkkurina') &&
        p.text.includes('Renstra / KPI Akun') &&
        !p.text.includes('Last 7 Days Activity')
    );
    expect(pinkKpiPages.length).toBeGreaterThanOrEqual(1);
    for (const kp of pinkKpiPages) {
      expect(kp.text).not.toContain('0/0 Tercapai');
      expect(kp.text).not.toContain('Marketing');
      expect(kp.text).not.toContain('Finance');
      expect(kp.text).not.toContain('SDM');
    }

    // Empty SynWeb account in Dec 2026 MUST NEVER leak October dummy KPIs
    expect(joinedAllText).not.toContain('Produksi BGM Shop');
    expect(joinedAllText).not.toContain('W4 Oktober');
    expect(joinedAllText).not.toContain('$1,570 / $2,000');
    const pipiEmptyPage = pages.find(
      (p) =>
        p.text.includes('SynWeb') && p.text.includes('Belum ada KPI terdaftar')
    );
    expect(pipiEmptyPage).toBeDefined();

    // Store hydration for >= 2026-11 MUST also strip legacy seed KPIs when DB weekly_reports row omits meta.kpiPillars
    const baseState = resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    const synDbAcc = {
      id: 'acc-synweb-dec-test',
      name: 'SynWeb',
      platform: 'VGen',
      handle: '@synweb',
      adminName: 'Admin Satu',
      status: 'Active' as const,
      w1: 0,
      w2: 0,
      w3: 0,
      w4: 0,
      ordersDetail: {
        inProgress: 0,
        inRevision: 0,
        delivered: 0,
        activeOrderItems: [],
        realEarnUsdOverride: null,
        queueCount: 0,
        potentialEarnUsd: 0,
      },
      last7Days: {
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
      },
      kpiChecklist: [
        {
          id: 'kpi-legacy',
          category: 'Marketing',
          title: 'Legacy KPI',
          targetMetric: '$2,000',
          completed: false,
        },
      ],
      kpiPillars: [{ id: 'p-legacy', title: 'Legacy Pillar', cards: [] }],
    };
    baseState.records['Desember 2026']['Synestra'].accounts = [synDbAcc];
    const hydrated = applyCorePeriodPayloadToStore(
      baseState,
      {
        periodKey: '2026-12',
        snapshots: [],
        weeklyReports: [
          {
            id: 'wr-1',
            period_key: '2026-12',
            studio_id: 'synestra',
            account_id: synDbAcc.id,
            week_1_usd: 120,
            week_2_usd: 0,
            week_3_usd: 0,
            week_4_usd: 0,
            notes: synDbAcc.name,
            meta: null,
          },
        ],
        ffItems: [],
        equityRecords: [],
        orderEntries: [],
        inboxEntries: [],
      },
      {
        period_key: '2026-12',
        label: 'Desember 2026',
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );
    const hydratedAcc =
      hydrated.records['Desember 2026']['Synestra'].accounts[0]!;
    expect(hydratedAcc.kpiChecklist).toEqual([]);
    expect(hydratedAcc.kpiPillars).toBeUndefined();
  });

  it('includes dedicated paginated Renstra Studio slide(s) with full untruncated Goal & all custom pillar cards', () => {
    const longGoal =
      'Mencapai target omzet konsolidasi $6,500 pada Desember 2026 melalui ekspansi layanan VTuber Live2D penuh dan percepatan SLA delivery maksimal 12 hari kerja.';
    const renstraColumns = [
      {
        id: 'col-rd',
        title: 'R&D Layanan',
        cards: Array.from({ length: 6 }, (_, i) => ({
          id: `r-rd-${i + 1}`,
          title: `Inisiatif R&D #${i + 1}: Optimalisasi workflow layering PSD Live2D v2`,
          description: 'Standarisasi template file produksi untuk rigger',
          label: 'R&D',
          pic: 'Shane',
          dueDate: '2026-12-18',
        })),
      },
      {
        id: 'col-obj',
        title: 'Objektif Closing',
        cards: Array.from({ length: 6 }, (_, i) => ({
          id: `r-obj-${i + 1}`,
          title: `Target Objektif #${i + 1}: Konversi repeat buyer VGen & Website`,
          description: 'Follow up bundle karakter dan rigging',
          label: 'Objektif',
          pic: 'Ajeng Dwi Manggiasih',
          dueDate: '2026-12-22',
        })),
      },
      {
        id: 'col-mkt',
        title: 'Marketing Showcase',
        cards: Array.from({ length: 4 }, (_, i) => ({
          id: `r-mkt-${i + 1}`,
          title: `Kampanye Showcase #${i + 1} X/Twitter & Ko-fi`,
          label: 'Marketing',
          pic: 'Aqila Nofal Aflakhi',
          dueDate: '2026-12-24',
        })),
      },
    ];

    const doc = React.createElement(StudioWeeklyReportPdfDocument, {
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      activeWeek: 'w2',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts: [
        {
          id: 'acc-vgen',
          name: 'SynWeb',
          adminName: 'Admin Satu',
          platform: 'Website',
          w1: 200,
          w2: 150,
          w3: 0,
          w4: 0,
        },
      ],
      inboxEntries: [],
      orderEntries: [],
      monthlyGoal: longGoal,
      renstraBoardColumns: renstraColumns,
      renstraActionPlan: ['Audit kapasitas talent setiap Senin pukul 10:00 WIB'],
    });

    const pages = collectPdfPagesFromTree(doc);
    for (const page of pages) {
      expect(page.wrap).toBe(false);
    }

    const renstraPages = pages.filter((p) =>
      p.text.includes('Renstra Studio · Synestra')
    );
    expect(renstraPages).toHaveLength(2);
    expect(renstraPages.length).toBeLessThanOrEqual(MAX_RENSTRA_STUDIO_PAGES);
    expect(renstraPages[0]!.text).toContain(longGoal);
    expect(renstraPages[0]!.text).toContain('Hal 1/2');
    expect(renstraPages[1]!.text).toContain('Hal 2/2');

    const renstraAllText = renstraPages.map((p) => p.text).join('\n');
    expect(renstraAllText).toContain('16 Inisiatif');
    expect(renstraAllText).not.toContain('(lanjutan)');
    expect(renstraAllText).toContain('R&D Layanan');
    expect(renstraAllText).toContain('Objektif Closing');
    expect(renstraAllText).toContain('Marketing Showcase');
    expect(renstraAllText).toContain('Inisiatif R&D #6');
    expect(renstraAllText).toContain('Target Objektif #6');
    expect(renstraAllText).toContain('Kampanye Showcase #4');
    expect(renstraPages[1]!.text).toContain(
      'Audit kapasitas talent setiap Senin pukul 10:00 WIB'
    );

    const teamPage = pages.find((p) =>
      p.text.includes('Personal Team & Evaluasi Studio')
    )!;
    expect(teamPage).toBeDefined();
    expect(teamPage.text).not.toContain('Goal:');
    expect(teamPage.text).toContain('lihat Slide Renstra');
  });

  it('caps 4-pillar 20-initiative + 5-Action-Plan Studio Renstra to max 2 balanced pages (Hal 1/2 & 2/2, zero lanjutan, adaptive 1p light & 3-col dense fallback)', () => {
    const goal =
      'Menjaga net margin Synestra di atas 45% dan mempercepat turn-around VTuber Fullbody <= 14 hari sepanjang Desember 2026.';
    const fourPillarColumns = [
      {
        id: 'col-prod',
        title: 'Produksi & R&D',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `p-rd-${i + 1}`,
          title: `Standarisasi Live2D Rigging Template #${i + 1}`,
          description: 'Checklist QA layer sebelum serah terima talent',
          label: 'R&D',
          pic: 'Shane',
          dueDate: '2026-12-18',
        })),
      },
      {
        id: 'col-mkt',
        title: 'Marketing & SEO',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `p-mkt-${i + 1}`,
          title: `Showcase Portfolio & Listing SEO #${i + 1}`,
          description: 'Peningkatan keyword VGen, Ko-fi & Website',
          label: 'Marketing',
          pic: 'Ajeng Dwi Manggiasih',
          dueDate: '2026-12-20',
        })),
      },
      {
        id: 'col-fin',
        title: 'Finance & Ops',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `p-fin-${i + 1}`,
          title: `Rekonsiliasi Payout & Cashflow #${i + 1}`,
          description: 'Audit fee rail PayPal & Stripe mingguan',
          label: 'Objektif',
          pic: 'Aqila Nofal Aflakhi',
          dueDate: '2026-12-23',
        })),
      },
      {
        id: 'col-sdm',
        title: 'SDM & Culture',
        cards: Array.from({ length: 5 }, (_, i) => ({
          id: `p-sdm-${i + 1}`,
          title: `Coaching Shift Admin & Artist #${i + 1}`,
          description: 'Evaluasi SLA first-response < 15 menit',
          label: 'DND',
          pic: 'Admin Satu',
          dueDate: '2026-12-26',
        })),
      },
    ];
    const fiveActions = [
      'Review kapasitas slot harian setiap pukul 19:00 WIB',
      'Kunci approval sketch klien sebelum lanjut lineart',
      'Audit partial DP >= 45% pada order antrean panjang',
      'Publikasi minimal 3 showcase portofolio tiap minggu',
      'Tutup laporan kas & bonus sebelum tanggal 28',
    ];

    const doc = React.createElement(StudioWeeklyReportPdfDocument, {
      studioId: 'Synestra',
      studioSlug: 'synestra',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      activeWeek: 'w2',
      fxRate: 17000,
      scopeMode: 'studio',
      accounts: [
        {
          id: 'acc-web',
          name: 'SynWeb',
          adminName: 'Admin Satu',
          platform: 'Website',
          w1: 300,
          w2: 200,
          w3: 0,
          w4: 0,
        },
      ],
      inboxEntries: [],
      orderEntries: [],
      monthlyGoal: goal,
      renstraBoardColumns: fourPillarColumns,
      renstraActionPlan: fiveActions,
    });

    const pages = collectPdfPagesFromTree(doc);
    for (const p of pages) {
      expect(p.wrap).toBe(false);
    }

    const renstraPages = pages.filter((p) =>
      p.text.includes('Renstra Studio · Synestra')
    );
    expect(renstraPages).toHaveLength(2);
    expect(renstraPages.length).toBeLessThanOrEqual(MAX_RENSTRA_STUDIO_PAGES);

    const p1Text = renstraPages[0]!.text;
    const p2Text = renstraPages[1]!.text;

    expect(p1Text).toContain('Hal 1/2');
    expect(p1Text).toContain('20 Inisiatif');
    expect(p1Text).toContain(goal);
    expect(p1Text).toContain('Produksi & R&D');
    expect(p1Text).toContain('Marketing & SEO');
    expect(p1Text).not.toContain('Action Plan');

    expect(p2Text).toContain('Hal 2/2');
    expect(p2Text).toContain('Finance & Ops');
    expect(p2Text).toContain('SDM & Culture');
    expect(p2Text).toContain('Action Plan');
    for (const act of fiveActions) {
      expect(p2Text).toContain(act);
    }

    const joinedRenstra = `${p1Text}\n${p2Text}`;
    expect(joinedRenstra).not.toContain('(lanjutan)');
    for (let i = 1; i <= 5; i++) {
      expect(p1Text).toContain(`Standarisasi Live2D Rigging Template #${i}`);
      expect(p1Text).toContain(`Showcase Portfolio & Listing SEO #${i}`);
      expect(p2Text).toContain(`Rekonsiliasi Payout & Cashflow #${i}`);
      expect(p2Text).toContain(`Coaching Shift Admin & Artist #${i}`);
    }

    // Light studio (<= 2 pillars, <= 8 items + Action Plan) fits cleanly on 1 single page (1/1)
    const lightDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Clove',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      selectedWeek: 2,
      accounts: [
        {
          id: 'acc-1',
          name: 'Clove Store',
          platform: 'VGen',
          adminName: 'Admin A',
          w1: 100,
          w2: 0,
          w3: 0,
          w4: 0,
        },
      ],
      monthlyGoal: 'Focus 8 light slots',
      renstraBoardColumns: [
        {
          id: 'c1',
          title: 'Produksi',
          cards: Array.from({ length: 4 }, (_, i) => ({
            id: `l1-${i}`,
            title: `Light Prod #${i + 1}`,
            label: 'R&D',
          })),
        },
        {
          id: 'c2',
          title: 'Marketing',
          cards: Array.from({ length: 4 }, (_, i) => ({
            id: `l2-${i}`,
            title: `Light Mkt #${i + 1}`,
            label: 'Marketing',
          })),
        },
      ],
      renstraActionPlan: ['Action A', 'Action B'],
    });
    expect(lightDeck.studioRenstra.pages).toHaveLength(1);
    expect(lightDeck.studioRenstra.pages[0]!.totalPages).toBe(1);
    expect(lightDeck.studioRenstra.pages[0]!.layoutCols).toBe(2);
    expect(lightDeck.studioRenstra.pages[0]!.actionPlan).toEqual([
      'Action A',
      'Action B',
    ]);

    // Extra-dense studio (6 pillars, 26 initiatives) caps strictly at 2 pages with adaptive 3-column dense grid
    const denseDeck = buildStudioAccountBreakdownDeckData({
      studioId: 'Graviora',
      activePeriodKey: '2026-12',
      activeMonth: 'Desember 2026',
      selectedWeek: 2,
      accounts: [
        {
          id: 'acc-2',
          name: 'Graviora Store',
          platform: 'VGen',
          adminName: 'Admin B',
          w1: 100,
          w2: 0,
          w3: 0,
          w4: 0,
        },
      ],
      monthlyGoal: 'Dense 6-pillar roadmap',
      renstraBoardColumns: Array.from({ length: 6 }, (_, pIdx) => ({
        id: `dcol-${pIdx}`,
        title: `Pilar ${pIdx + 1}`,
        cards: Array.from({ length: pIdx < 2 ? 5 : 4 }, (_, cIdx) => ({
          id: `dc-${pIdx}-${cIdx}`,
          title: `Dense Item ${pIdx + 1}.${cIdx + 1}`,
          label: 'Objektif',
        })),
      })),
      renstraActionPlan: ['Dense Action 1', 'Dense Action 2', 'Dense Action 3'],
    });
    expect(denseDeck.studioRenstra.totalItems).toBe(26);
    expect(denseDeck.studioRenstra.pages).toHaveLength(2);
    expect(denseDeck.studioRenstra.pages[0]!.layoutCols).toBe(3);
    expect(denseDeck.studioRenstra.pages[1]!.layoutCols).toBe(3);
    expect(denseDeck.studioRenstra.pages[0]!.density).toBe('dense');
    expect(denseDeck.studioRenstra.pages[1]!.density).toBe('dense');
    expect(denseDeck.studioRenstra.pages[1]!.actionPlan).toHaveLength(3);
  });
});
