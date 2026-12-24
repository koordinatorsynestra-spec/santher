import { describe, expect, it } from 'vitest';
import {
  getStudioMonthlyUsd,
  getStudioSwitcherUsd,
  type StudioMonthlyRecord,
} from '@/lib/workspace-store';

function rec(studioId: string): StudioMonthlyRecord {
  return {
    studioId,
    coordinator: '-',
    month: '2026-12',
    fxRate: 17000,
    equity: {},
    attachments: {},
    expenseGroups: [],
    accounts: [
      { id: 'acc-ltk', name: 'Graviora LTK - Admin 1', platform: 'LTK' },
      { id: 'acc-etsy', name: 'Nanikalua', platform: 'Etsy' },
    ],
    notes: [],
    updatedAt: null,
  } as unknown as StudioMonthlyRecord;
}

const orders = [
  { accountId: 'acc-ltk', status: 'Done', realValueUSD: 26.47, paymentMethod: 'Sudah Bayar', isTransferred: true },
  { accountId: 'acc-ltk', status: 'WIP', realValueUSD: 67.65, paymentMethod: 'Belum Bayar', isTransferred: false },
  { accountId: 'acc-ltk', status: 'Done', realValueUSD: 44.12, paymentMethod: 'Belum Bayar' },
] as never;

describe('getStudioSwitcherUsd', () => {
  it('Graviora: shows LTK as Earning (all LTK orders)', () => {
    const r = rec('Graviora');
    const base = getStudioMonthlyUsd(r);
    expect(base).toBe(0);
    // live Daily Earning: paid 26.47 + unpaid 67.65 + 44.12
    expect(getStudioSwitcherUsd(r, orders, [])).toBeCloseTo(26.47 + 67.65 + 44.12, 2);
  });

  it('Graviora without loaded orders falls back to monthly Omzet', () => {
    const r = rec('Graviora');
    expect(getStudioSwitcherUsd(r, undefined, undefined)).toBe(getStudioMonthlyUsd(r));
  });

  it('other studios are unchanged', () => {
    const r = rec('Synestra');
    expect(getStudioSwitcherUsd(r, orders, [])).toBe(getStudioMonthlyUsd(r));
  });
});
