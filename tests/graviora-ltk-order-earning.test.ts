import { describe, expect, it } from 'vitest';
import {
  isLtkOrderTransferred,
  summarizeAccountOrders,
} from '@/lib/finance-engine';
import { computeAccountOrderCounter } from '@/lib/workspace-store';

const LTK = { id: 'acc-graviora-ltk', platform: 'LTK' };
const VGEN = { id: 'acc-graviora-vgen', platform: 'VGen' };

describe('Graviora LTK: order nominal = Earning, Sudah Bayar = Omzet', () => {
  const orders = [
    { accountId: LTK.id, status: 'Done', realValueUSD: 26.47, paymentMethod: 'Sudah Bayar', isTransferred: true },
    { accountId: LTK.id, status: 'WIP', realValueUSD: 67.65, paymentMethod: 'Belum Bayar', isTransferred: false },
    { accountId: LTK.id, status: 'Done', realValueUSD: 44.12, paymentMethod: 'Belum Bayar' },
    // legacy row without explicit flag: payment method decides
    { accountId: LTK.id, status: 'Revision', realValueUSD: 10, paymentMethod: 'Sudah Bayar' },
    // canceled rows never count
    { accountId: LTK.id, status: 'Canceled', realValueUSD: 99, paymentMethod: 'Sudah Bayar', isTransferred: true },
  ];

  it('counts every non-canceled LTK order as Earning', () => {
    const s = summarizeAccountOrders(orders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(s.ltkOrderEarnUsd).toBeCloseTo(26.47 + 67.65 + 44.12 + 10, 2);
    expect(s.ltkOrderEarnCount).toBe(4);
  });

  it('counts only Sudah Bayar LTK orders as Omzet (realized + weekly rollup)', () => {
    const s = summarizeAccountOrders(orders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(s.ltkOrderPaidUsd).toBeCloseTo(36.47, 2);
    expect(s.ltkOrderPaidCount).toBe(2);
    expect(s.realizedEarnUsd).toBeCloseTo(36.47, 2);
    expect(s.weeklyRollupUsd).toBeCloseTo(36.47, 2);
    expect(s.paymentRailSplit.ltkExcludedUsd).toBeCloseTo(36.47, 2);
    // LTK stays out of the non-LTK marketplace split
    expect(s.paymentRailSplit.nonLtkTotalUsd).toBe(0);
  });

  it('unpaid-only LTK month has Earning but zero Omzet', () => {
    const s = summarizeAccountOrders(
      [{ accountId: LTK.id, status: 'Done', realValueUSD: 50, paymentMethod: 'PayPal' }],
      17000,
      { accountId: LTK.id, accounts: [LTK] }
    );
    expect(s.ltkOrderEarnUsd).toBe(50);
    expect(s.realizedEarnUsd).toBe(0);
  });

  it('keeps legacy LTK Inbox Place Order revenue (historical months unchanged)', () => {
    const s = summarizeAccountOrders(
      [{ accountId: LTK.id, status: 'Done', realValueUSD: 786, paymentMethod: 'Paypal' }],
      17000,
      {
        accountId: LTK.id,
        accounts: [LTK],
        inboxEntries: [{ accountId: LTK.id, status: 'Place Order', realValueUSD: 786 }],
      }
    );
    expect(s.realizedEarnUsd).toBe(786);
  });

  it('does not change non-LTK upfront accounts (order value is still a work tracker)', () => {
    const s = summarizeAccountOrders(
      [{ accountId: VGEN.id, status: 'Done', realValueUSD: 100, paymentMethod: 'Sudah Bayar', isTransferred: true }],
      17000,
      { accountId: VGEN.id, accounts: [VGEN] }
    );
    expect(s.realizedEarnUsd).toBe(0);
    expect(s.ltkOrderEarnUsd).toBe(0);
  });

  it('exposes Earning/Omzet through computeAccountOrderCounter', () => {
    const c = computeAccountOrderCounter(orders as never, LTK.id, { accounts: [LTK] });
    expect(c.ltkOrderEarnUSD).toBeCloseTo(148.24, 2);
    expect(c.ltkOrderPaidUSD).toBeCloseTo(36.47, 2);
    expect(c.earnUSD).toBeCloseTo(36.47, 2);
  });

  it('isLtkOrderTransferred: explicit flag wins over payment method', () => {
    expect(isLtkOrderTransferred({ isTransferred: false, paymentMethod: 'Sudah Bayar' })).toBe(false);
    expect(isLtkOrderTransferred({ paymentMethod: ' sudah bayar ' })).toBe(true);
    expect(isLtkOrderTransferred({ paymentMethod: 'Belum Bayar' })).toBe(false);
  });

  it('targetEarnUsd: Target Bulanan uses Earning (all LTK orders) for LTK', () => {
    const s = summarizeAccountOrders(orders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(s.targetEarnUsd).toBeCloseTo(148.24, 2);
    expect(s.realizedEarnUsd).toBeCloseTo(36.47, 2);
  });

  it('targetEarnUsd: legacy LTK Inbox month is not double-counted', () => {
    const s = summarizeAccountOrders(
      [{ accountId: LTK.id, status: 'Done', realValueUSD: 786, paymentMethod: 'Paypal' }],
      17000,
      {
        accountId: LTK.id,
        accounts: [LTK],
        inboxEntries: [{ accountId: LTK.id, status: 'Place Order', realValueUSD: 786 }],
      }
    );
    expect(s.targetEarnUsd).toBe(786);
  });

  it('targetEarnUsd equals realized Omzet for non-LTK accounts', () => {
    const s = summarizeAccountOrders(
      [{ accountId: VGEN.id, status: 'Done', realValueUSD: 100, boostTipUSD: 5 }],
      17000,
      {
        accountId: VGEN.id,
        accounts: [VGEN],
        inboxEntries: [{ accountId: VGEN.id, status: 'Place Order', realValueUSD: 90 }],
      }
    );
    expect(s.targetEarnUsd).toBe(s.realizedEarnUsd);
    expect(s.targetEarnUsd).toBe(95);
  });

  it('targetEarnUsd across LTK + VGen accounts (studio ALL view)', () => {
    const s = summarizeAccountOrders(
      [
        ...orders,
        { accountId: VGEN.id, status: 'Done', realValueUSD: 100 },
      ],
      17000,
      {
        accounts: [LTK, VGEN],
        inboxEntries: [{ accountId: VGEN.id, status: 'Place Order', realValueUSD: 90 }],
      }
    );
    expect(s.targetEarnUsd).toBeCloseTo(90 + 148.24, 2);
    expect(s.realizedEarnUsd).toBeCloseTo(90 + 36.47, 2);
  });

  it('Semua Akun view: per-account counter gives LTK Earning via targetEarnUSD', () => {
    const accounts = [LTK, VGEN];
    const all = [...orders, { accountId: VGEN.id, status: 'Done', realValueUSD: 100 }];
    const ltk = computeAccountOrderCounter(all as never, LTK.id, { accounts });
    const vgen = computeAccountOrderCounter(all as never, VGEN.id, { accounts });
    expect(ltk.targetEarnUSD).toBeCloseTo(148.24, 2);
    expect(ltk.earnUSD).toBeCloseTo(36.47, 2);
    expect(vgen.targetEarnUSD).toBe(vgen.earnUSD);
    const studio = computeAccountOrderCounter(all as never, 'ALL', { accounts });
    expect(studio.targetEarnUSD).toBeCloseTo(148.24, 2);
  });
});
