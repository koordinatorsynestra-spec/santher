import { describe, expect, it } from 'vitest';
import {
  calculateOrderFinancials,
  convertIdrToUsdExact,
  getPlatformFeeSpec,
} from '@/lib/finance-engine';
import {
  decodeInboxNotesMeta,
  encodeInboxNotesWithMeta,
} from '@/lib/persistence-meta';
import {
  buildCarryOverOrderRows,
  decodeOrderNotesMeta,
  encodeOrderNotesWithMeta,
} from '@/lib/daily-carryover';
import {
  buildInvoiceDraftFromDailyRows,
  canTier4UseInvoiceOnlyMode,
  convertInvoiceUnitPrice,
  getViewerAccessibleLtkAccounts,
  isLtkAccount,
  isTier4InvoiceOnlyMode,
  summarizeUnpaidLtkOrders,
} from '@/lib/ltk-invoice-utils';
import { canUserAccessPayslipOrInvoiceRoute } from '@/lib/rbac-scope';

describe('LTK Account Detection (isLtkAccount)', () => {
  it('detects LTK platform and explicit LTK account names cleanly', () => {
    expect(isLtkAccount({ name: 'LTK Rigging', platform: 'LTK' })).toBe(true);
    expect(isLtkAccount({ name: 'Synestra LTK', platform: 'ltk' })).toBe(true);
    expect(isLtkAccount({ name: 'LTK Studio · Direct', platform: 'Website' })).toBe(
      true
    );
  });

  it('strictly excludes VGen, Fiverr, Etsy, Ko-fi, Website, and Lain-lain accounts', () => {
    expect(isLtkAccount({ name: 'Ravier', platform: 'VGen' })).toBe(false);
    expect(isLtkAccount({ name: 'Imajiro Studio', platform: 'Fiverr' })).toBe(false);
    expect(isLtkAccount({ name: 'Synestra Shop', platform: 'Etsy' })).toBe(false);
    expect(isLtkAccount({ name: 'Clove Direct', platform: 'Website' })).toBe(false);
    expect(isLtkAccount({ name: 'Graviora Tip', platform: 'Ko-fi' })).toBe(false);
    expect(isLtkAccount({ name: 'Custom Studio', platform: 'Lain-lain' })).toBe(false);
    expect(isLtkAccount(null)).toBe(false);
  });
});

describe('LTK Daily Sheet -> Invoice Draft Mapping', () => {
  it('maps Inbox Progress & Order Progress rows accurately in USD mode', () => {
    const draft = buildInvoiceDraftFromDailyRows({
      studioId: 'Synestra',
      accountId: 'acc-ltk-1',
      accountName: 'LTK Rigging',
      periodKey: '2026-11',
      fxRate: 17000,
      currency: 'USD',
      rows: [
        {
          source: 'inbox',
          id: 'inb-1',
          accountId: 'acc-ltk-1',
          date: '2026-11-10',
          clientName: 'SoraVT',
          product: 'Fullbody Live2D Rig',
          agreedValueUSD: 450,
          realValueUSD: 430,
        },
        {
          source: 'order',
          id: 'ord-1',
          accountId: 'acc-ltk-1',
          orderInDate: '2026-11-11',
          clientName: 'KuroCh',
          product: 'Expression Toggle Pack',
          realValueUSD: 120,
          partialUSD: 60,
          usePartialAmount: true,
        },
      ],
    });

    expect(draft.currency).toBe('USD');
    expect(draft.recipientName).toBe('SoraVT, KuroCh');
    expect(draft.projectRef).toBe('LTK · LTK Rigging · November 2026');
    expect(draft.invoiceDate).toBe('2026-11-10');
    expect(draft.dueDate).toBe('2026-11-17');
    expect(draft.items).toHaveLength(2);
    expect(draft.items[0].description).toBe('Fullbody Live2D Rig (2026-11-10)');
    expect(draft.items[0].unitPrice).toBe(450);
    expect(draft.items[1].description).toBe('Expression Toggle Pack (Partial)');
    expect(draft.items[1].unitPrice).toBe(60);
  });

  it('converts Inbox & Order amounts cleanly into IDR using active fxRate (17.000)', () => {
    const draft = buildInvoiceDraftFromDailyRows({
      studioId: 'Synestra',
      accountId: 'acc-ltk-1',
      accountName: 'LTK Rigging',
      periodKey: '2026-11',
      fxRate: 17000,
      currency: 'IDR',
      rows: [
        {
          source: 'inbox',
          id: 'inb-2',
          accountId: 'acc-ltk-1',
          date: '2026-11-12',
          clientName: 'MinaVT',
          product: 'Chibi Rig',
          agreedValueUSD: 100,
          realValueUSD: 95,
        },
        {
          source: 'order',
          id: 'ord-2',
          accountId: 'acc-ltk-1',
          orderInDate: '2026-11-12',
          clientName: 'MinaVT',
          product: 'Physics Add-on',
          realValueUSD: 50,
          partialUSD: 0,
        },
      ],
    });

    expect(draft.currency).toBe('IDR');
    // Deduplicated client name when multiple rows belong to the same client
    expect(draft.recipientName).toBe('MinaVT');
    expect(draft.items[0].unitPrice).toBe(1_700_000);
    expect(draft.items[1].unitPrice).toBe(850_000);
  });

  it('converts unit prices bidirectionally between USD and IDR on currency toggle', () => {
    expect(convertInvoiceUnitPrice(250, 'USD', 'IDR', 17000)).toBe(4_250_000);
    expect(convertInvoiceUnitPrice(4_250_000, 'IDR', 'USD', 17000)).toBe(250);
  });
});

describe('Strict Tier 4 Invoice-Only Mode RBAC', () => {
  const studioAccounts = [
    { id: 'acc-vgen-1', name: 'Ravier', platform: 'VGen' },
    { id: 'acc-fiverr-1', name: 'Imajiro Studio', platform: 'Fiverr' },
    { id: 'acc-ltk-1', name: 'LTK Rigging', platform: 'LTK' },
    { id: 'acc-ltk-2', name: 'LTK Illustration', platform: 'LTK' },
  ];

  it('grants Tier 4 LTK Admin (without finance_studio_ids) Invoice-Only access scoped strictly to own LTK accounts', () => {
    const tier4LtkAdmin = {
      tier: 4,
      role: 'Admin',
      finance_studio_ids: [],
      assigned_account_ids: ['acc-ltk-1', 'acc-vgen-1'],
    };

    expect(isTier4InvoiceOnlyMode(tier4LtkAdmin)).toBe(true);
    expect(canTier4UseInvoiceOnlyMode(tier4LtkAdmin, studioAccounts)).toBe(true);

    const routeDecision = canUserAccessPayslipOrInvoiceRoute(
      tier4LtkAdmin,
      studioAccounts
    );
    expect(routeDecision).toEqual({
      allowed: true,
      isInvoiceOnlyMode: true,
    });

    const accessible = getViewerAccessibleLtkAccounts(
      tier4LtkAdmin,
      studioAccounts
    );
    expect(accessible.map((a) => a.id)).toEqual(['acc-ltk-1']);
  });

  it('BLOCKS non-LTK Tier 4 Admin (only VGen/Fiverr, no finance_studio_ids) from /dashboard/finance/payslip', () => {
    const tier4VgenOnlyAdmin = {
      tier: 4,
      role: 'Admin',
      finance_studio_ids: [],
      assigned_account_ids: ['acc-vgen-1', 'acc-fiverr-1'],
    };

    expect(isTier4InvoiceOnlyMode(tier4VgenOnlyAdmin)).toBe(true);
    expect(canTier4UseInvoiceOnlyMode(tier4VgenOnlyAdmin, studioAccounts)).toBe(
      false
    );
    expect(
      canUserAccessPayslipOrInvoiceRoute(tier4VgenOnlyAdmin, studioAccounts)
    ).toEqual({
      allowed: false,
      isInvoiceOnlyMode: true,
    });
  });

  it('preserves full Payslip + Invoice access for Tier 4 PIC Keuangan (with finance_studio_ids) and Tier 1-3', () => {
    const tier4FinancePic = {
      tier: 4,
      role: 'Admin',
      finance_studio_ids: ['synestra'],
      assigned_account_ids: ['acc-vgen-1'],
    };
    const tier1Executive = {
      tier: 1,
      role: 'Super Admin',
      finance_studio_ids: [],
      assigned_account_ids: [],
    };

    expect(
      canUserAccessPayslipOrInvoiceRoute(tier4FinancePic, studioAccounts)
    ).toEqual({
      allowed: true,
      isInvoiceOnlyMode: false,
    });

    expect(
      canUserAccessPayslipOrInvoiceRoute(tier1Executive, studioAccounts)
    ).toEqual({
      allowed: true,
      isInvoiceOnlyMode: false,
    });

    // Tier 1-3 sees all LTK accounts in active studio
    expect(
      getViewerAccessibleLtkAccounts(tier1Executive, studioAccounts).map(
        (a) => a.id
      )
    ).toEqual(['acc-ltk-1', 'acc-ltk-2']);
  });
});

describe('LTK IDR-First (0% Fee), Exact IDR Persistence, Carry-Over & Equity Bridge', () => {
  it('applies strictly 0% fee cut on LTK (Rp 1.500.000 -> agreedIdr: 1500000, realIdr: 1500000, realValueUsd: 88.24 at fxRate 17000)', () => {
    const spec = getPlatformFeeSpec('LTK');
    expect(spec.feeRate).toBe(0);
    expect(spec.feePercent).toBe(0);
    expect(spec.netMultiplier).toBe(1);
    expect(spec.recognitionMode).toBe('upfront');

    const usdExact = convertIdrToUsdExact(1_500_000, 17000);
    expect(usdExact).toBe(88.24);

    const fin = calculateOrderFinancials({
      platform: 'LTK',
      agreedUsd: usdExact,
      fxRate: 17000,
    });
    expect(fin.feeUsd).toBe(0);
    expect(fin.netRealUsd).toBe(88.24);
  });

  it('round-trips exact agreedIdr, realIdr, partialIdr, and isTransferred losslessly across Inbox, Order, and Carry-Over', () => {
    // Inbox meta round-trip
    const encodedInbox = encodeInboxNotesWithMeta(
      'Live2D Rigging Antar Studio',
      'Belum Bayar',
      {
        week: 2,
        date: '2026-11-14',
        feePct: 0,
        agreedIdr: 1_500_000,
        isTransferred: false,
      }
    );
    const decodedInbox = decodeInboxNotesMeta(encodedInbox);
    expect(decodedInbox.product).toBe('Live2D Rigging Antar Studio');
    expect(decodedInbox.agreedIdr).toBe(1_500_000);
    expect(decodedInbox.isTransferred).toBe(false);
    expect(decodedInbox.paymentMethod).toBe('Belum Bayar');
    expect(decodedInbox.feePct).toBe(0);

    // Order meta round-trip
    const encodedOrder = encodeOrderNotesWithMeta('Transfer antar studio', {
      partialUSD: 29.41,
      deadlineDate: '2026-11-28',
      talent1: 'Ravier',
      realIdr: 1_500_000,
      partialIdr: 500_000,
      isTransferred: false,
    });
    const decodedOrder = decodeOrderNotesMeta(encodedOrder);
    expect(decodedOrder.notes).toBe('Transfer antar studio');
    expect(decodedOrder.meta.realIdr).toBe(1_500_000);
    expect(decodedOrder.meta.partialIdr).toBe(500_000);
    expect(decodedOrder.meta.isTransferred).toBe(false);

    // Carry-over preserves exact realIdr, partialIdr, and Belum Bayar status
    const carried = buildCarryOverOrderRows(
      [
        {
          id: 'ltk-ord-prev-1',
          period_key: '2026-11',
          studio_id: 'synestra',
          account_id: 'acc-ltk-1',
          week_number: 3,
          client_name: 'Client Imajiro',
          item_title: 'Rigging Fullbody LTK',
          platform: 'LTK',
          payment_method: 'Belum Bayar',
          status: 'WIP',
          is_done: false,
          agreed_usd: 88.24,
          net_real_usd: 88.24,
          order_date: '2026-11-16',
          notes: encodedOrder,
        },
      ],
      '2026-12',
      []
    );
    expect(carried).toHaveLength(1);
    expect(carried[0].real_idr).toBe(1_500_000);
    expect(carried[0].partial_idr).toBe(500_000);
    expect(carried[0].is_transferred).toBe(false);
    expect(carried[0].payment_method).toBe('Belum Bayar');

    const decodedCarry = decodeOrderNotesMeta(carried[0].notes);
    expect(decodedCarry.meta.realIdr).toBe(1_500_000);
    expect(decodedCarry.meta.partialIdr).toBe(500_000);
    expect(decodedCarry.meta.isTransferred).toBe(false);
    expect(decodedCarry.notes).toContain('[Carry-Over 2026-11]');
  });

  it('outputs exact Rp 1.500.000 (NOT 88.24 * 17000 = Rp 1.500.080) in buildInvoiceDraftFromDailyRows IDR mode', () => {
    const draft = buildInvoiceDraftFromDailyRows({
      studioId: 'Synestra',
      accountId: 'acc-ltk-1',
      accountName: 'LTK Rigging',
      periodKey: '2026-12',
      fxRate: 17000,
      // currency omitted -> defaults to 'IDR'
      rows: [
        {
          source: 'inbox',
          id: 'inb-idr-1',
          accountId: 'acc-ltk-1',
          date: '2026-12-03',
          clientName: 'Client Graviora',
          product: 'Live2D Rigging LTK',
          agreedIdr: 1_500_000,
          agreedValueUSD: 88.24,
          realValueUSD: 88.24,
          isTransferred: false,
        },
        {
          source: 'order',
          id: 'ord-idr-1',
          accountId: 'acc-ltk-1',
          orderInDate: '2026-12-04',
          clientName: 'Client Graviora',
          product: 'Physics Upgrade LTK',
          realIdr: 1_500_000,
          partialIdr: 500_000,
          realValueUSD: 88.24,
          partialUSD: 29.41,
          usePartialAmount: false,
          isTransferred: false,
        },
        {
          source: 'order',
          id: 'ord-idr-partial',
          accountId: 'acc-ltk-1',
          orderInDate: '2026-12-05',
          clientName: 'Client Graviora',
          product: 'Cutting Add-on LTK',
          realIdr: 1_500_000,
          partialIdr: 500_000,
          realValueUSD: 88.24,
          partialUSD: 29.41,
          usePartialAmount: true,
          isTransferred: false,
        },
      ],
    });

    expect(draft.currency).toBe('IDR');
    expect(draft.items[0].unitPrice).toBe(1_500_000);
    expect(draft.items[1].unitPrice).toBe(1_500_000);
    expect(draft.items[2].unitPrice).toBe(500_000);
  });

  it('summarizeUnpaidLtkOrders sums strictly Belum Bayar (!isTransferred) LTK orders into exact IDR & USD totals', () => {
    const accounts = [
      { id: 'acc-ltk-1', name: 'LTK Rigging', platform: 'LTK' },
      { id: 'acc-vgen-1', name: 'Ravier', platform: 'VGen' },
    ];
    const orders = [
      {
        id: 'o-unpaid-1',
        accountId: 'acc-ltk-1',
        clientName: 'Client Imajiro',
        product: 'Fullbody Rig',
        realIdr: 1_500_000,
        realValueUSD: 88.24,
        isTransferred: false,
        paymentMethod: 'Belum Bayar',
        status: 'WIP',
      },
      {
        id: 'o-unpaid-2',
        accountId: 'acc-ltk-1',
        clientName: 'Client Graviora',
        product: 'Expression Pack',
        realIdr: 750_000,
        realValueUSD: 44.12,
        isTransferred: false,
        paymentMethod: 'Belum Bayar',
        status: 'Done',
      },
      {
        id: 'o-paid-ltk',
        accountId: 'acc-ltk-1',
        clientName: 'Client Clove',
        product: 'Sudah Ditransfer',
        realIdr: 2_000_000,
        realValueUSD: 117.65,
        isTransferred: true,
        paymentMethod: 'Sudah Bayar',
        status: 'Done',
      },
      {
        id: 'o-non-ltk',
        accountId: 'acc-vgen-1',
        clientName: 'VGen Client',
        product: 'Anime Art',
        realValueUSD: 200,
        isTransferred: false,
        paymentMethod: 'VGen Payments',
        status: 'WIP',
      },
    ];

    const unpaid = summarizeUnpaidLtkOrders({ accounts, orders }, 17000);
    expect(unpaid.count).toBe(2);
    expect(unpaid.totalIdr).toBe(2_250_000);
    expect(unpaid.totalUsd).toBe(convertIdrToUsdExact(2_250_000, 17000)); // 132.35
    expect(unpaid.items.map((i) => i.id)).toEqual(['o-unpaid-1', 'o-unpaid-2']);
    expect(unpaid.items[0].amountIdr).toBe(1_500_000);
    expect(unpaid.items[1].amountIdr).toBe(750_000);
  });
});
