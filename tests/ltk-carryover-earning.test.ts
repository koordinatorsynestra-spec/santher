import { describe, expect, it } from 'vitest';
import {
  isCarryOverOrderRow,
  resolveLtkOrderRecognition,
  summarizeAccountOrders,
  summarizeLtkOrdersIdr,
} from '@/lib/finance-engine';
import { buildCarryOverOrderRows, decodeOrderNotesMeta } from '@/lib/daily-carryover';

const LTK = { id: 'acc-graviora-ltk', platform: 'LTK' };
const VGEN = { id: 'acc-vgen', platform: 'VGen' };

describe('LTK carry-over: tidak dihitung Earning di bulan baru', () => {
  const janOrders = [
    // order baru Januari
    { accountId: LTK.id, status: 'WIP', realValueUSD: 20, realIdr: 340000, paymentMethod: 'Belum Bayar', notes: '' },
    { accountId: LTK.id, status: 'Done', realValueUSD: 10, realIdr: 170000, isTransferred: true, notes: undefined },
    // lanjutan Desember, belum dibayar
    { accountId: LTK.id, status: 'WIP', realValueUSD: 30, realIdr: 510000, isTransferred: false, notes: '[Carry-Over 2026-12]' },
    // lanjutan Desember, dibayar SETELAH dipindah -> Omzet Januari
    { accountId: LTK.id, status: 'Done', realValueUSD: 15, realIdr: 255000, isTransferred: true, notes: '[Carry-Over 2026-12]' },
    // lanjutan Desember, SUDAH dibayar sebelum dipindah -> bukan Omzet Januari
    { accountId: LTK.id, status: 'Revision', realValueUSD: 14.71, realIdr: 250000, isTransferred: true, carriedPaid: true, notes: '[Carry-Over 2026-12]' },
  ];

  it('Earning hanya order baru bulan ini', () => {
    const s = summarizeAccountOrders(janOrders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(s.ltkOrderEarnUsd).toBe(30);
    expect(s.ltkOrderEarnCount).toBe(2);
  });

  it('Omzet: order baru yang dibayar + lanjutan yang dibayar setelah dipindah', () => {
    const s = summarizeAccountOrders(janOrders, 17000, { accountId: LTK.id, accounts: [LTK] });
    expect(s.ltkOrderPaidUsd).toBe(25);
    expect(s.realizedEarnUsd).toBe(25);
    expect(s.weeklyRollupUsd).toBe(25);
  });

  it('kartu Rupiah (IDR-first) mengikuti aturan yang sama', () => {
    const s = summarizeLtkOrdersIdr(janOrders, 17000);
    expect(s.earningIdr).toBe(510000);
    expect(s.paidIdr).toBe(425000);
  });

  it('akun non-LTK tidak terpengaruh tanda carry-over', () => {
    const s = summarizeAccountOrders(
      [{ accountId: VGEN.id, status: 'WIP', realValueUSD: 50, boostTipUSD: 5, notes: '[Carry-Over 2026-12]' }],
      17000,
      { accountId: VGEN.id, accounts: [VGEN] }
    );
    expect(s.realizedEarnUsd).toBe(5);
    expect(s.ltkOrderEarnUsd).toBe(0);
  });

  it('helper recognition', () => {
    expect(isCarryOverOrderRow({ notes: 'catatan [Carry-Over 2026-12]' })).toBe(true);
    expect(isCarryOverOrderRow({ notes: 'catatan biasa' })).toBe(false);
    expect(resolveLtkOrderRecognition({ notes: '', isTransferred: false })).toEqual({
      isCarryOver: false,
      countsAsEarning: true,
      countsAsOmzet: false,
    });
    expect(
      resolveLtkOrderRecognition({ notes: '[Carry-Over 2026-12]', isTransferred: true, carriedPaid: true })
        .countsAsOmzet
    ).toBe(false);
  });
});

describe('carry-over menandai order LTK yang sudah dibayar sebelum dipindah', () => {
  const base = {
    period_key: '2026-12',
    studio_id: 'graviora',
    account_id: LTK.id,
    week_number: 2,
    client_name: 'Klien',
    item_title: 'Rigging',
    status: 'Revision',
    is_done: false,
    agreed_usd: 14.71,
    net_real_usd: 14.71,
    order_date: '2026-12-05',
  };

  it('LTK Sudah Bayar -> carriedPaid; Belum Bayar -> tidak', () => {
    const rows = buildCarryOverOrderRows(
      [
        { ...base, id: 'a', platform: 'LTK', payment_method: 'Sudah Bayar', notes: '<!--SW_ORDER_META:{"tr":true}-->' },
        { ...base, id: 'b', client_name: 'Klien 2', platform: 'LTK', payment_method: 'Belum Bayar', notes: '<!--SW_ORDER_META:{"tr":false}-->' },
        { ...base, id: 'c', client_name: 'Klien 3', platform: 'VGen', payment_method: 'PayPal', notes: null },
      ] as never,
      '2027-01',
      []
    );
    expect(rows).toHaveLength(3);
    const byClient = new Map(rows.map((r) => [r.client_name, decodeOrderNotesMeta(r.notes)]));
    expect(byClient.get('Klien')?.meta.carriedPaid).toBe(true);
    expect(byClient.get('Klien')?.notes).toContain('[Carry-Over 2026-12]');
    expect(byClient.get('Klien 2')?.meta.carriedPaid).toBeUndefined();
    expect(byClient.get('Klien 3')?.meta.carriedPaid).toBeUndefined();
  });
});
