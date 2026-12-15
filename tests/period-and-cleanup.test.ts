import { beforeEach, describe, expect, it } from 'vitest';
import {
  formatShortPeriodPillLabel,
  resolveDefaultOpenPeriodKey,
  sortPeriodsDescending,
  type PeriodLike,
} from '@/lib/period-utils';
import {
  applyCorePeriodPayloadToStore,
  flushDiffToSupabase,
  getAccountMonthlyUsd,
  getPeriodCachesForTest,
  getStudioMonthlyUsd,
  MONTH_LIST,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  STUDIO_LIST,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  writeWorkspaceStore,
  type InboxProgressEntry,
  type OrderProgressEntry,
} from '@/lib/workspace-store';
import {
  DEFAULT_MONTHLY_PERIODS,
  getQueuedDeletedRowIds,
  resetDeletedRowQueues,
  type LiveCorePeriodPayload,
  type SupabaseClientLike,
} from '@/lib/supabase/live-sync';
import { calculateOrderFinancials, roundUsd } from '@/lib/finance-engine';

const PROD_PERIODS: PeriodLike[] = [
  { period_key: '2026-07', label: 'Juli 2026', status: 'LOCKED', fx_rate: 17000 },
  { period_key: '2026-08', label: 'Agustus 2026', status: 'LOCKED', fx_rate: 17000 },
  { period_key: '2026-09', label: 'September 2026', status: 'LOCKED', fx_rate: 17000 },
  { period_key: '2026-10', label: 'Oktober 2026', status: 'LOCKED', fx_rate: 17000 },
  { period_key: '2026-11', label: 'November 2026', status: 'OPEN', fx_rate: 17000 },
];

describe('FIX 3 & FIX 4: Default Landing Period (Latest OPEN) & Descending Period Tab Ordering', () => {
  it('resolves default landing active period to latest OPEN period (2026-11), never 2026-10', () => {
    expect(resolveDefaultOpenPeriodKey(PROD_PERIODS)).toBe('2026-11');
    expect(resolveDefaultOpenPeriodKey(DEFAULT_MONTHLY_PERIODS)).toBe('2026-11');

    // Even when a newer OPEN month (2026-12) is opened later, resolves to newest OPEN
    const withDec = [
      ...PROD_PERIODS,
      { period_key: '2026-12', label: 'Desember 2026', status: 'OPEN' as const },
    ];
    expect(resolveDefaultOpenPeriodKey(withDec)).toBe('2026-12');
  });

  it('sorts period tabs strictly descending: Nov | Okt 🔒 | Sep 🔒 | Agu 🔒 | Jul 🔒', () => {
    const sorted = sortPeriodsDescending(PROD_PERIODS);
    expect(sorted.map((p) => p.period_key)).toEqual([
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
      '2026-07',
    ]);
    expect(sorted.map((p) => formatShortPeriodPillLabel(p.label))).toEqual([
      'Nov',
      'Okt',
      'Sep',
      'Agu',
      'Jul',
    ]);
    expect(sorted.map((p) => p.status)).toEqual([
      'OPEN',
      'LOCKED',
      'LOCKED',
      'LOCKED',
      'LOCKED',
    ]);
    expect([...MONTH_LIST]).toEqual([
      'November 2026',
      'Oktober 2026',
      'September 2026',
      'Agustus 2026',
      'Juli 2026',
    ]);
  });
});

describe('FIX 1: OPEN Month Delete-Sync Zeroing & Stale weekly_reports / Snapshot Override Guard', () => {
  beforeEach(() => {
    resetDeletedRowQueues();
    resetWorkspaceStoreForTest({ periodKey: '2026-11', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-alpha',
        studio_id: 'synestra',
        name: 'Synestra Alpha',
        platform: 'VGen',
        status: 'Active',
      },
      {
        id: 'acc-syn-vgen',
        studio_id: 'synestra',
        name: 'Synestra VGen',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
  });

  it('reconciles OPEN month strictly from live order_entries so stale $110.7 weekly_reports & snapshots drop to $0 on reload', () => {
    const base = readWorkspaceStore();
    const studioId = 'Synestra' as const;
    const alphaAcc = base.records['November 2026'][studioId].accounts.find((a) =>
      a.name.toLowerCase().includes('alpha')
    )!;
    expect(alphaAcc).toBeDefined();

    // Simulate a hard refresh on OPEN period 2026-11 where stale weekly_reports still has $110.7
    // (plus a duplicate sibling weekly_reports row!) and stale monthly_snapshots exists,
    // while live order_entries & inbox_entries are EMPTY (0 orders remaining).
    const stalePayload: LiveCorePeriodPayload = {
      periodKey: '2026-11',
      snapshots: [
        {
          id: 'snap-nov-stale',
          period_key: '2026-11',
          studio_id: 'synestra',
          snapshot_data: { totalOmzetUsd: 110.7 },
          created_at: '2026-11-26T00:00:00Z',
        },
      ],
      weeklyReports: [
        {
          id: '11111111-1111-4111-a111-111111111111',
          period_key: '2026-11',
          studio_id: 'synestra',
          account_id: alphaAcc.id,
          week_1_usd: 110.7,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: alphaAcc.name,
        },
        {
          id: '22222222-2222-4222-a222-222222222222',
          period_key: '2026-11',
          studio_id: 'synestra',
          account_id: alphaAcc.id,
          week_1_usd: 0,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: alphaAcc.name,
        },
      ],
      ffItems: [],
      equityRecords: [],
      orderEntries: [],
      inboxEntries: [],
    };

    const hydrated = applyCorePeriodPayloadToStore(base, stalePayload, {
      period_key: '2026-11',
      label: 'November 2026',
      status: 'OPEN',
      fx_rate: 17000,
      locked_at: null,
      locked_by: null,
    });

    const alphaAfterReload = hydrated.records['November 2026'][studioId].accounts.find(
      (a) => a.id === alphaAcc.id
    )!;
    expect(alphaAfterReload.w1).toBe(0);
    expect(alphaAfterReload.w2).toBe(0);
    expect(alphaAfterReload.w3).toBe(0);
    expect(alphaAfterReload.w4).toBe(0);
    expect(getAccountMonthlyUsd(alphaAfterReload)).toBe(0);
    expect(getStudioMonthlyUsd(hydrated.records['November 2026'][studioId])).toBe(0);

    // Duplicate sibling weekly_reports row was queued for SQL DELETE
    expect(getQueuedDeletedRowIds('2026-11').weekly_reports).toContain(
      '22222222-2222-4222-a222-222222222222'
    );

    // Global total across all 4 studios is strictly $0
    const globalUsd = STUDIO_LIST.reduce(
      (sum, st) => roundUsd(sum + getStudioMonthlyUsd(hydrated.records['November 2026'][st])),
      0
    );
    expect(globalUsd).toBe(0);

    // Period cache is also strictly $0 (zero stale cache bleed on route/tab switch)
    const caches = getPeriodCachesForTest('2026-11');
    expect(getStudioMonthlyUsd(caches.core![studioId])).toBe(0);
  });

  it('reuses hydrated weekly_reports UUID when deleting the last order so PostgreSQL row updates to $0 in-place', async () => {
    const studioId = 'Synestra' as const;
    const base = readWorkspaceStore();
    const alphaAcc = base.records['November 2026'][studioId].accounts.find((a) =>
      a.name.toLowerCase().includes('alpha')
    )!;

    const existingWeeklyUuid = '99999999-9999-4999-a999-999999999999';
    const orderUuid = '88888888-8888-4888-a888-888888888888';
    const inboxUuid = '77777777-7777-4777-a777-777777777777';

    // Hydrate an OPEN 2026-11 state containing 1 Upfront Place Order ($110.7 realized) and its existing DB weekly_reports UUID
    const hydratedWithOrder = applyCorePeriodPayloadToStore(
      base,
      {
        periodKey: '2026-11',
        snapshots: [],
        weeklyReports: [
          {
            id: existingWeeklyUuid,
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: alphaAcc.id,
            week_1_usd: 110.7,
            week_2_usd: 0,
            week_3_usd: 0,
            week_4_usd: 0,
            notes: alphaAcc.name,
          },
        ],
        ffItems: [],
        equityRecords: [],
        orderEntries: [
          {
            id: orderUuid,
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: alphaAcc.id,
            week_number: 1,
            client_name: 'Test Client',
            item_title: 'Open Market Order',
            platform: 'Open Market',
            payment_method: 'VGen Payments',
            status: 'WIP',
            agreed_usd: 123,
            net_real_usd: calculateOrderFinancials({
              platform: 'Open Market',
              agreedUsd: 123,
              fxRate: 17000,
            }).netRealUsd,
            boost_tip_usd: 0,
            order_date: '2026-11-03',
            done_date: null,
            notes: null,
          },
        ],
        inboxEntries: [
          {
            id: inboxUuid,
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: alphaAcc.id,
            client_name: 'Test Client',
            platform: 'Open Market',
            inquiry_status: 'Place Order',
            agreed_usd: 123,
            notes: 'Open Market Order (VGen Payments)',
            created_at: '2026-11-03T10:00:00Z',
          },
        ],
      },
      {
        period_key: '2026-11',
        label: 'November 2026',
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    expect(
      getStudioMonthlyUsd(hydratedWithOrder.records['November 2026'][studioId])
    ).toBe(110.7);

    // Commit hydrated state and delete both order & inbox rows
    writeWorkspaceStore(() => hydratedWithOrder);
    const afterDelete = writeWorkspaceStore((prev) => {
      const nextOrders: OrderProgressEntry[] = [];
      const nextInboxes: InboxProgressEntry[] = [];
      const synced = syncOrderAndInboxToStudioRecord(
        prev.records['November 2026'][studioId],
        nextOrders,
        nextInboxes
      );
      return {
        ...prev,
        orderEntries: { ...prev.orderEntries, [studioId]: nextOrders },
        inboxEntries: { ...prev.inboxEntries, [studioId]: nextInboxes },
        records: {
          ...prev.records,
          'November 2026': {
            ...prev.records['November 2026'],
            [studioId]: synced,
          },
        },
      };
    });

    const ops: Array<{ op: string; table: string; ids?: string[]; rows?: Array<Record<string, unknown>> }> = [];
    const mockSupabase: SupabaseClientLike = {
      from(table: string) {
        return {
          delete() {
            return {
              async in(_col: string, values: string[]) {
                ops.push({ op: 'delete', table, ids: [...values] });
                return { error: null };
              },
            };
          },
          async upsert(values: unknown) {
            const rows = Array.isArray(values)
              ? (values as Array<Record<string, unknown>>)
              : [values as Record<string, unknown>];
            ops.push({ op: 'upsert', table, rows });
            return { error: null };
          },
        };
      },
    };

    await flushDiffToSupabase(hydratedWithOrder, afterDelete, '2026-11', mockSupabase);

    // 1. Deleted the order UUID first
    const delOp = ops.find((o) => o.op === 'delete' && o.table === 'order_entries');
    expect(delOp?.ids).toEqual([orderUuid]);

    // 2. Updated the EXACT existing weekly_reports UUID in-place to 0 (no duplicate sibling row!)
    const wkOp = ops.find((o) => o.op === 'upsert' && o.table === 'weekly_reports');
    const alphaWkRow = wkOp?.rows?.find((r) => r.notes === alphaAcc.name);
    expect(alphaWkRow?.id).toBe(existingWeeklyUuid);
    expect(alphaWkRow?.week_1_usd).toBe(0);
    expect(alphaWkRow?.week_2_usd).toBe(0);
    expect(alphaWkRow?.week_3_usd).toBe(0);
    expect(alphaWkRow?.week_4_usd).toBe(0);
  });

  it('rolls up W1..W4 strictly from Upfront Inbox Place Order ($151.20) with ZERO bleed from 12 carry-over Order Progress rows ($3,437.57)', () => {
    const studioId = 'Synestra' as const;
    const base = readWorkspaceStore();
    const record = base.records['November 2026'][studioId];
    const vgenAcc = record.accounts.find((a) =>
      String(a.platform).toLowerCase().includes('vgen')
    )!;
    expect(vgenAcc).toBeDefined();

    const inboxRows: InboxProgressEntry[] = [
      {
        id: 'inb-nov-vgen-168',
        studioId,
        accountId: vgenAcc.id,
        week: 1,
        date: '2026-11-04',
        clientName: 'Luna',
        product: 'VTuber Model',
        agreedValueUSD: 168,
        realValueUSD: 151.2,
        status: 'Place Order',
        paymentMethod: 'Paypal',
      },
    ];

    const queueValues = [500, 450, 400, 350, 320, 290.61, 250];
    const doneValues = [200, 180, 175, 165, 156.96];
    const carryOverOrders: OrderProgressEntry[] = [
      ...queueValues.map((val, idx) => ({
        id: `ord-carry-q-${idx + 1}`,
        studioId,
        accountId: vgenAcc.id,
        week: 1 as const,
        clientName: `Carry Queue ${idx + 1}`,
        product: 'Carry-over Commission',
        executorType: 'Team' as const,
        talent1: 'Artist',
        talent2: '',
        orderInDate: '2026-10-15',
        deadlineDate: '2026-11-20',
        realValueUSD: val,
        status: 'WIP' as const,
        isDone: false,
        partialUSD: idx === 0 ? 250 : 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments' as const,
      })),
      ...doneValues.map((val, idx) => ({
        id: `ord-carry-d-${idx + 1}`,
        studioId,
        accountId: vgenAcc.id,
        week: 1 as const,
        clientName: `Carry Done ${idx + 1}`,
        product: 'Carry-over Delivered',
        executorType: 'Team' as const,
        talent1: 'Artist',
        talent2: '',
        orderInDate: '2026-10-10',
        deadlineDate: '2026-11-08',
        realValueUSD: val,
        status: 'Done' as const,
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments' as const,
      })),
    ];

    const synced = syncOrderAndInboxToStudioRecord(
      record,
      carryOverOrders,
      inboxRows
    );
    const updatedAcc = synced.accounts.find((a) => a.id === vgenAcc.id)!;

    expect(updatedAcc.w1).toBe(151.2);
    expect(updatedAcc.w2).toBe(0);
    expect(updatedAcc.w3).toBe(0);
    expect(updatedAcc.w4).toBe(0);
    expect(getAccountMonthlyUsd(updatedAcc)).toBe(151.2);
    expect(getStudioMonthlyUsd(synced)).toBe(151.2);
    expect(updatedAcc.ordersDetail.queueCount).toBe(7);
    expect(updatedAcc.ordersDetail.delivered).toBe(5);
  });
});
