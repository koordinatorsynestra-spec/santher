import { describe, expect, it } from 'vitest';
import { summarizeLtkOrdersIdr } from '@/lib/finance-engine';

describe('summarizeLtkOrdersIdr (Graviora LTK card, IDR-first)', () => {
  const orders = [
    { status: 'Done', realIdr: 750000, realValueUSD: 44.12, isTransferred: true },
    { status: 'Revision', realIdr: 250000, realValueUSD: 14.71, isTransferred: false },
    { status: 'Done', realIdr: 450000, realValueUSD: 26.47, paymentMethod: 'Sudah Bayar' },
    { status: 'WIP', realIdr: 1150000, realValueUSD: 67.65, paymentMethod: 'Belum Bayar' },
    { status: 'Canceled', realIdr: 999000, realValueUSD: 58.76, isTransferred: true },
  ];

  it('Earning Rupiah = exact sum of Real (Rp), not a USD round-trip', () => {
    const s = summarizeLtkOrdersIdr(orders, 17000);
    expect(s.earningIdr).toBe(2600000);
    expect(s.paidIdr).toBe(1200000);
  });

  it('USD is derived from the Rupiah total', () => {
    const s = summarizeLtkOrdersIdr(orders, 17000);
    expect(s.earningUsd).toBeCloseTo(2600000 / 17000, 2);
    expect(s.paidUsd).toBeCloseTo(1200000 / 17000, 2);
  });

  it('falls back to realValueUSD x kurs when realIdr is missing', () => {
    const s = summarizeLtkOrdersIdr([{ status: 'Done', realValueUSD: 10, isTransferred: false }], 17000);
    expect(s.earningIdr).toBe(170000);
    expect(s.paidIdr).toBe(0);
  });
});
