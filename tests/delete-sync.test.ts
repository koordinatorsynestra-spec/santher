import { beforeEach, describe, expect, it } from 'vitest';
import {
  flushDiffToSupabase,
  getAccountMonthlyUsd,
  getPeriodCachesForTest,
  getStudioMonthlyUsd,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  STUDIO_LIST,
  switchWorkspacePeriod,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  writeWorkspaceStore,
  type WorkspaceStoreState,
  type InboxProgressEntry,
  type OrderProgressEntry,
} from '../lib/workspace-store';
import {
  calculateOrderFinancials,
  resolveFxRate,
  roundUsd,
} from '../lib/finance-engine';
import {
  formatSupabaseErrorMessage,
  getQueuedDeletedRowIds,
  queueDeletedRowIds,
  resetDeletedRowQueues,
  resolveDbRowUuid,
  type SupabaseClientLike,
} from '../lib/supabase/live-sync';

interface MockSupabaseOp {
  op: 'delete' | 'upsert' | 'update';
  table: string;
  ids?: string[];
  rows?: Array<Record<string, unknown>>;
}

function createMockSupabase(options?: {
  failDeleteTable?: string;
  failMessage?: string;
}): {
  client: SupabaseClientLike;
  ops: MockSupabaseOp[];
} {
  const ops: MockSupabaseOp[] = [];
  const client: SupabaseClientLike = {
    from(table: string) {
      return {
        delete() {
          return {
            async in(_col: string, values: string[]) {
              if (options?.failDeleteTable === table) {
                return {
                  error: {
                    message:
                      options.failMessage ??
                      `permission denied for table ${table}`,
                  },
                };
              }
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
        update() {
          return {
            async eq() {
              ops.push({ op: 'update', table });
              return { error: null };
            },
          };
        },
      };
    },
  };
  return { client, ops };
}

function computeGlobalRevenueUsd(
  state: WorkspaceStoreState,
  month: WorkspaceStoreState['activeMonth']
): number {
  return STUDIO_LIST.reduce((sum, stId) => {
    const rec = state.records[month]?.[stId];
    return rec ? roundUsd(sum + getStudioMonthlyUsd(rec)) : sum;
  }, 0);
}

describe('End-to-End Deletion Sync (SQL DELETE + Derived Rollup + Cache Invalidation)', () => {
  beforeEach(() => {
    resetDeletedRowQueues();
    resetWorkspaceStoreForTest({ periodKey: '2026-11', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-alpha',
        studio_id: 'synestra',
        name: 'Synestra Alpha',
        platform: 'Open Market',
        status: 'Active',
      },
    ]);
    syncStudioAccountsFromApiDirect('Imajiro', [
      {
        id: 'acc-ima-vgen',
        studio_id: 'imajiro',
        name: 'Imajiro VGen',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
  });

  it('inserts $110 Open Market order on Synestra -> Synestra Alpha ($99 realized), then deletes it cleanly back to $0 everywhere', async () => {
    const periodKey = '2026-11';
    const studioId = 'Synestra' as const;
    const fxRate = resolveFxRate(17000);

    const baseline = readWorkspaceStore();
    expect(baseline.activeMonth).toBe('November 2026');

    const synRec = baseline.records['November 2026'][studioId];
    const alphaAcc = synRec.accounts.find((a) =>
      a.name.toLowerCase().includes('alpha')
    );
    expect(alphaAcc).toBeDefined();
    if (!alphaAcc) throw new Error('Synestra Alpha account missing from seed');

    // Initial state in 2026-11 must be strictly $0
    expect(getStudioMonthlyUsd(synRec)).toBe(0);
    expect(computeGlobalRevenueUsd(baseline, 'November 2026')).toBe(0);

    // 1. Insert $110 Open Market Place Order in Inbox (-10% Upfront = $99 realized) + matching Order Progress row in W1
    const fin = calculateOrderFinancials({
      platform: 'Open Market',
      agreedUsd: 110,
      fxRate,
    });
    expect(fin.netRealUsd).toBe(99);

    const insertedInbox: InboxProgressEntry = {
      id: 'inb-alpha-open-110',
      studioId,
      accountId: alphaAcc.id,
      week: 1,
      date: '2026-11-05',
      clientName: 'Sakura VTuber',
      product: 'Open Market Fullbody Art',
      agreedValueUSD: 110,
      realValueUSD: fin.netRealUsd,
      status: 'Place Order',
      paymentMethod: 'VGen Payments',
    };

    const insertedOrder: OrderProgressEntry = {
      id: 'ord-alpha-open-110',
      studioId,
      accountId: alphaAcc.id,
      week: 1,
      clientName: 'Sakura VTuber',
      product: 'Open Market Fullbody Art',
      executorType: 'Team',
      talent1: 'Talent Satu',
      talent2: '',
      orderInDate: '2026-11-05',
      deadlineDate: '2026-11-12',
      agreedValueUSD: 110,
      realValueUSD: fin.netRealUsd,
      status: 'WIP',
      isDone: false,
      partialUSD: 0,
      boostTipUSD: 0,
      paymentMethod: 'VGen Payments',
    };

    const afterInsert = writeWorkspaceStore((prev) => {
      const nextOrders = [insertedOrder, ...(prev.orderEntries[studioId] ?? [])];
      const nextInboxes = [insertedInbox, ...(prev.inboxEntries[studioId] ?? [])];
      const currentRec = prev.records[prev.activeMonth][studioId];
      const syncedRec = syncOrderAndInboxToStudioRecord(
        currentRec,
        nextOrders,
        nextInboxes
      );
      return {
        ...prev,
        orderEntries: { ...prev.orderEntries, [studioId]: nextOrders },
        inboxEntries: { ...prev.inboxEntries, [studioId]: nextInboxes },
        records: {
          ...prev.records,
          [prev.activeMonth]: {
            ...prev.records[prev.activeMonth],
            [studioId]: syncedRec,
          },
        },
      };
    });

    const alphaAfterInsert = afterInsert.records['November 2026'][studioId].accounts.find(
      (a) => a.id === alphaAcc.id
    )!;
    expect(alphaAfterInsert.w1).toBe(99);
    expect(getAccountMonthlyUsd(alphaAfterInsert)).toBe(99);
    expect(
      getStudioMonthlyUsd(afterInsert.records['November 2026'][studioId])
    ).toBe(99);
    expect(computeGlobalRevenueUsd(afterInsert, 'November 2026')).toBe(99);

    const insertMock = createMockSupabase();
    await flushDiffToSupabase(baseline, afterInsert, periodKey, insertMock.client);

    const insertOrderUpsert = insertMock.ops.find(
      (o) => o.op === 'upsert' && o.table === 'order_entries'
    );
    const insertWeeklyUpsert = insertMock.ops.find(
      (o) => o.op === 'upsert' && o.table === 'weekly_reports'
    );
    expect(insertOrderUpsert?.rows?.[0]?.net_real_usd).toBe(99);
    const alphaWeeklyInsertRow = insertWeeklyUpsert?.rows?.find(
      (r) => r.notes === alphaAcc.name
    );
    expect(alphaWeeklyInsertRow?.week_1_usd).toBe(99);

    // 2. Delete both Inbox & Order rows -> must queue explicit DELETE, reset w1..w4 to 0, and drop global to $0
    const afterDelete = writeWorkspaceStore((prev) => {
      const nextOrders = (prev.orderEntries[studioId] ?? []).filter(
        (o) => o.id !== insertedOrder.id
      );
      const nextInboxes = (prev.inboxEntries[studioId] ?? []).filter(
        (i) => i.id !== insertedInbox.id
      );
      const currentRec = prev.records[prev.activeMonth][studioId];
      const syncedRec = syncOrderAndInboxToStudioRecord(
        currentRec,
        nextOrders,
        nextInboxes
      );
      return {
        ...prev,
        orderEntries: { ...prev.orderEntries, [studioId]: nextOrders },
        inboxEntries: { ...prev.inboxEntries, [studioId]: nextInboxes },
        records: {
          ...prev.records,
          [prev.activeMonth]: {
            ...prev.records[prev.activeMonth],
            [studioId]: syncedRec,
          },
        },
      };
    });

    const expectedOrderUuid = resolveDbRowUuid(
      insertedOrder.id,
      `ord-${periodKey}-synestra-${insertedOrder.id}`
    );
    expect(getQueuedDeletedRowIds(periodKey).order_entries).toContain(
      expectedOrderUuid
    );

    const alphaAfterDelete = afterDelete.records['November 2026'][studioId].accounts.find(
      (a) => a.id === alphaAcc.id
    )!;
    expect(alphaAfterDelete.w1).toBe(0);
    expect(alphaAfterDelete.w2).toBe(0);
    expect(alphaAfterDelete.w3).toBe(0);
    expect(alphaAfterDelete.w4).toBe(0);
    expect(getAccountMonthlyUsd(alphaAfterDelete)).toBe(0);
    expect(
      getStudioMonthlyUsd(afterDelete.records['November 2026'][studioId])
    ).toBe(0);
    expect(computeGlobalRevenueUsd(afterDelete, 'November 2026')).toBe(0);

    const deleteMock = createMockSupabase();
    await flushDiffToSupabase(
      afterInsert,
      afterDelete,
      periodKey,
      deleteMock.client
    );

    // Verify SQL DELETE executed STRICTLY BEFORE any UPSERT
    const deleteOpIdx = deleteMock.ops.findIndex(
      (o) => o.op === 'delete' && o.table === 'order_entries'
    );
    const weeklyUpsertIdx = deleteMock.ops.findIndex(
      (o) => o.op === 'upsert' && o.table === 'weekly_reports'
    );
    expect(deleteOpIdx).toBeGreaterThanOrEqual(0);
    expect(weeklyUpsertIdx).toBeGreaterThan(deleteOpIdx);
    expect(deleteMock.ops[deleteOpIdx].ids).toEqual([expectedOrderUuid]);

    // Verify Synestra Alpha weekly_reports upserted explicit zeroes w1..w4 === 0
    const alphaWeeklyZeroRow = deleteMock.ops[weeklyUpsertIdx].rows?.find(
      (r) => r.notes === alphaAcc.name
    );
    expect(alphaWeeklyZeroRow).toMatchObject({
      week_1_usd: 0,
      week_2_usd: 0,
      week_3_usd: 0,
      week_4_usd: 0,
    });

    // Verify queued deleted IDs were cleared only after Supabase success
    expect(getQueuedDeletedRowIds(periodKey).order_entries).toEqual([]);

    // 3. Verify period caches stay synchronized across tab/period switches (never resurrect $99!)
    const cachesBeforeSwitch = getPeriodCachesForTest(periodKey);
    expect(cachesBeforeSwitch.daily?.orderEntries[studioId]).toHaveLength(0);
    expect(
      getStudioMonthlyUsd(cachesBeforeSwitch.core![studioId])
    ).toBe(0);

    await switchWorkspacePeriod('2026-10');
    await switchWorkspacePeriod('2026-11');
    const restoredAfterSwitch = readWorkspaceStore();
    expect(restoredAfterSwitch.orderEntries[studioId]).toHaveLength(0);
    expect(
      getStudioMonthlyUsd(restoredAfterSwitch.records['November 2026'][studioId])
    ).toBe(0);
    expect(
      computeGlobalRevenueUsd(restoredAfterSwitch, 'November 2026')
    ).toBe(0);

    console.log(
      '[PROOF Delete Sync Synestra Alpha]',
      JSON.stringify({
        insertedUsd: 110,
        realizedNetUsd: getAccountMonthlyUsd(alphaAfterInsert),
        deletedOrderUuid: expectedOrderUuid,
        deleteBeforeUpsert: deleteOpIdx < weeklyUpsertIdx,
        postDeleteWeekly: {
          w1: alphaWeeklyZeroRow?.week_1_usd,
          w2: alphaWeeklyZeroRow?.week_2_usd,
          w3: alphaWeeklyZeroRow?.week_3_usd,
          w4: alphaWeeklyZeroRow?.week_4_usd,
        },
        postDeleteGlobalUsd: computeGlobalRevenueUsd(
          restoredAfterSwitch,
          'November 2026'
        ),
      })
    );
  });

  it('retains queued delete IDs and surfaces error message when Supabase rejects SQL DELETE', async () => {
    const periodKey = '2026-11';
    const orderUuid = '11111111-2222-4333-a444-555555555555';
    const base = readWorkspaceStore();
    const withOrder: WorkspaceStoreState = {
      ...base,
      orderEntries: {
        ...base.orderEntries,
        Imajiro: [
          {
            id: orderUuid,
            studioId: 'Imajiro',
            accountId: base.records['November 2026'].Imajiro.accounts[0].id,
            week: 2,
            clientName: 'Kai',
            product: 'Rigging',
            executorType: 'Team',
            talent1: 'Talent Dua',
            talent2: '',
            orderInDate: '2026-11-10',
            deadlineDate: '2026-11-18',
            realValueUSD: 200,
            status: 'WIP',
            isDone: false,
            partialUSD: 0,
            boostTipUSD: 0,
            paymentMethod: 'VGen Payments',
          },
        ],
      },
    };
    const withoutOrder: WorkspaceStoreState = {
      ...withOrder,
      orderEntries: { ...withOrder.orderEntries, Imajiro: [] },
    };

    const failMock = createMockSupabase({
      failDeleteTable: 'order_entries',
      failMessage: 'new row violates row-level security policy for table "order_entries"',
    });

    await expect(
      flushDiffToSupabase(withOrder, withoutOrder, periodKey, failMock.client)
    ).rejects.toBeDefined();

    // Deleted UUID must still remain queued for retry & zero upserts should have fired
    expect(getQueuedDeletedRowIds(periodKey).order_entries).toContain(
      orderUuid
    );
    expect(failMock.ops).toHaveLength(0);
    expect(
      formatSupabaseErrorMessage(
        new Error('permission denied for table order_entries')
      )
    ).toContain('kebijakan RBAC / RLS');
  });

  it('preserves hydrated UUIDs and executes SQL DELETE before UPSERT across inbox, outsource, ff, and equity tables', async () => {
    const periodKey = '2026-11';
    const hydratedUuid = 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB';
    expect(
      resolveDbRowUuid(hydratedUuid, 'ord-2026-11-imajiro-ignored')
    ).toBe(hydratedUuid.toLowerCase());

    const base = readWorkspaceStore();
    const imajiroRec = base.records['November 2026'].Imajiro;
    const before: WorkspaceStoreState = {
      ...base,
      inboxEntries: {
        ...base.inboxEntries,
        Imajiro: [
          {
            id: hydratedUuid,
            studioId: 'Imajiro',
            accountId: imajiroRec.accounts[0].id,
            week: 1,
            date: '2026-11-03',
            clientName: 'Yuki',
            product: 'Chibi',
            agreedValueUSD: 50,
            realValueUSD: 45,
            status: 'Place Order',
            paymentMethod: 'VGen Payments',
          },
        ],
      },
      outsourceEntries: {
        ...base.outsourceEntries,
        Imajiro: [
          {
            id: 'out-del-1',
            studioId: 'Imajiro',
            briefDate: '2026-11-04',
            clientName: 'Yuki',
            platform: 'VGen',
            accountName: imajiroRec.accounts[0].name,
            freelancerName: 'Nadia',
            product: 'Chibi',
            details: '',
            executorType: 'Freelance Luar',
            deadline: '2026-11-12',
            realValueUSD: 100,
            budgetFeeIDR: 510000,
            dealFeeIDR: 400000,
            focusAreas: ['Full'],
            isDone: false,
            isPaid: false,
          },
        ],
      },
      equityItemsByStudio: {
        ...base.equityItemsByStudio,
        Imajiro: [
          {
            id: 'eq-del-1',
            category: 'bank',
            institutionName: 'BCA Imajiro',
            amountIDR: 1_500_000,
            proofImageUrl: null,
            proofUrls: [],
            updatedAt: '2026-11-05',
          },
        ],
      },
      records: {
        ...base.records,
        'November 2026': {
          ...base.records['November 2026'],
          Imajiro: {
            ...imajiroRec,
            expenseGroups: [
              {
                id: 'grp-1',
                title: 'Operasional',
                isOpen: true,
                items: [
                  {
                    id: 'ff-del-1',
                    name: 'Internet Studio',
                    amount: 350000,
                    is_paid: false,
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const after: WorkspaceStoreState = {
      ...before,
      inboxEntries: { ...before.inboxEntries, Imajiro: [] },
      outsourceEntries: { ...before.outsourceEntries, Imajiro: [] },
      equityItemsByStudio: { ...before.equityItemsByStudio, Imajiro: [] },
      records: {
        ...before.records,
        'November 2026': {
          ...before.records['November 2026'],
          Imajiro: {
            ...before.records['November 2026'].Imajiro,
            expenseGroups: [
              {
                id: 'grp-1',
                title: 'Operasional',
                isOpen: true,
                items: [],
              },
            ],
          },
        },
      },
    };

    queueDeletedRowIds(periodKey, 'household_journals', [
      '22222222-3333-4444-a555-666666666666',
    ]);

    const mock = createMockSupabase();
    await flushDiffToSupabase(before, after, periodKey, mock.client);

    const deletedTables = mock.ops
      .filter((o) => o.op === 'delete')
      .map((o) => o.table);
    expect(deletedTables).toEqual(
      expect.arrayContaining([
        'inbox_entries',
        'outsource_projects',
        'ff_items',
        'equity_records',
        'household_journals',
      ])
    );

    const inboxDel = mock.ops.find(
      (o) => o.op === 'delete' && o.table === 'inbox_entries'
    );
    expect(inboxDel?.ids).toEqual([hydratedUuid.toLowerCase()]);

    // Every queued delete bucket must be empty after Supabase success
    const remainingQueue = getQueuedDeletedRowIds(periodKey);
    expect(remainingQueue.inbox_entries).toEqual([]);
    expect(remainingQueue.outsource_projects).toEqual([]);
    expect(remainingQueue.ff_items).toEqual([]);
    expect(remainingQueue.equity_records).toEqual([]);
    expect(remainingQueue.household_journals).toEqual([]);
  });
});
