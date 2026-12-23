import { describe, expect, it } from 'vitest';
import {
  isGravioraLtkEarningScope,
  resolveReportRevenueUsd,
  summarizeAccountOrders,
} from '@/lib/finance-engine';
import { computeMonthlyAccountActivityFromDaily } from '@/lib/weekly-daily-sync';
import {
  computeZeroRefPerformance,
  getStudioMonthlyUsd,
  syncOrderAndInboxToStudioRecord,
  type StudioMonthlyRecord,
} from '@/lib/workspace-store';

const LTK = { id: 'acc-ltk', name: 'Graviora LTK - Admin 1', platform: 'LTK' };
const ETSY = { id: 'acc-etsy', name: 'Nanikalua', platform: 'Etsy' };

const ltkOrders = [
  { id: 'o1', accountId: LTK.id, status: 'Done', week: 1, orderInDate: '2026-12-01', realValueUSD: 26.47, paymentMethod: 'Sudah Bayar', isTransferred: true },
  { id: 'o2', accountId: LTK.id, status: 'WIP', week: 1, orderInDate: '2026-12-02', realValueUSD: 67.65, paymentMethod: 'Belum Bayar', isTransferred: false },
  { id: 'o3', accountId: LTK.id, status: 'Done', week: 2, orderInDate: '2026-12-09', realValueUSD: 44.12, paymentMethod: 'Belum Bayar', isTransferred: false },
];

function record(studioId: string, month: string): StudioMonthlyRecord {
  return {
    studioId,
    coordinator: '-',
    month,
    fxRate: 17000,
    equity: {},
    attachments: {},
    expenseGroups: [],
    accounts: [
      { ...LTK, w1: 0, w2: 0, w3: 0, w4: 0 },
      { ...ETSY, w1: 0, w2: 0, w3: 0, w4: 0 },
    ],
    notes: [],
    updatedAt: null,
  } as unknown as StudioMonthlyRecord;
}

describe('isGravioraLtkEarningScope', () => {
  it('Graviora from Desember 2026 onward only', () => {
    expect(isGravioraLtkEarningScope('Graviora', 'Desember 2026')).toBe(true);
    expect(isGravioraLtkEarningScope('graviora', '2027-01')).toBe(true);
    expect(isGravioraLtkEarningScope('Graviora', 'November 2026')).toBe(false);
    expect(isGravioraLtkEarningScope('Graviora', '2026-10')).toBe(false);
    expect(isGravioraLtkEarningScope('Synestra', 'Desember 2026')).toBe(false);
  });
});

describe('resolveReportRevenueUsd', () => {
  it('adds unpaid LTK orders only when ltkAsEarning', () => {
    const s = summarizeAccountOrders(ltkOrders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(resolveReportRevenueUsd(s, false)).toBeCloseTo(26.47, 2);
    expect(resolveReportRevenueUsd(s, true)).toBeCloseTo(138.24, 2);
  });
});

describe('Posisi Kas ledger (syncOrderAndInboxToStudioRecord)', () => {
  it('Graviora Desember 2026: weekly ledger reports LTK as Earning', () => {
    const synced = syncOrderAndInboxToStudioRecord(record('Graviora', 'Desember 2026'), ltkOrders as never, []);
    const acc = synced.accounts.find((a) => a.id === LTK.id)!;
    expect(acc.w1).toBeCloseTo(26.47 + 67.65, 2);
    expect(acc.w2).toBeCloseTo(44.12, 2);
    expect(getStudioMonthlyUsd(synced)).toBeCloseTo(138.24, 2);
  });

  it('Graviora November 2026 (older period) keeps Omzet', () => {
    const synced = syncOrderAndInboxToStudioRecord(record('Graviora', 'November 2026'), ltkOrders as never, []);
    expect(getStudioMonthlyUsd(synced)).toBeCloseTo(26.47, 2);
  });

  it('other studios keep Omzet', () => {
    const synced = syncOrderAndInboxToStudioRecord(record('Synestra', 'Desember 2026'), ltkOrders as never, []);
    expect(getStudioMonthlyUsd(synced)).toBeCloseTo(26.47, 2);
  });
});

describe('Weekly/Monthly Report (computeMonthlyAccountActivityFromDaily)', () => {
  it('ltkAsEarning: realEarnUsd per week = Earning', () => {
    const r = computeMonthlyAccountActivityFromDaily(LTK, [], ltkOrders, 17000, { ltkAsEarning: true });
    expect(r.realEarnUsd).toBeCloseTo(138.24, 2);
    expect(r.byWeek.W1.realEarnUsd).toBeCloseTo(26.47 + 67.65, 2);
    expect(r.byWeek.W2.realEarnUsd).toBeCloseTo(44.12, 2);
  });

  it('default: realEarnUsd = Omzet (Sudah Bayar only)', () => {
    const r = computeMonthlyAccountActivityFromDaily(LTK, [], ltkOrders, 17000);
    expect(r.realEarnUsd).toBeCloseTo(26.47, 2);
  });
});

describe('Bonus & Komisi (Performa) stay on Omzet', () => {
  it('Graviora Desember 2026: admin revenue excludes unpaid LTK orders', () => {
    const synced = syncOrderAndInboxToStudioRecord(record('Graviora', 'Desember 2026'), ltkOrders as never, []);
    expect(getStudioMonthlyUsd(synced)).toBeCloseTo(138.24, 2); // ledger = Earning
    const perf = computeZeroRefPerformance({
      record: synced,
      orderEntries: ltkOrders as never,
      inboxEntries: [],
      adminTargets: [
        {
          id: 't1',
          studioId: 'Graviora',
          adminName: 'Admin LTK',
          accountId: LTK.id,
          accountName: LTK.name,
          targetUSD: 100,
          bonusPoolIDR: 1000000,
        } as never,
      ],
      artistTargets: [],
      fxRate: 17000,
    });
    expect(perf.adminRows[0]?.revenueUSD).toBeCloseTo(26.47, 2);
    expect(perf.adminRows[0]?.bonusQualified).toBe(false);
  });
});
