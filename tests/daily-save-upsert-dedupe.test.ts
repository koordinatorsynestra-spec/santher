import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  flushDiffToSupabase,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncOrderAndInboxToStudioRecord,
  writeWorkspaceStore,
  type InboxProgressEntry,
  type StudioAccount,
} from '../lib/workspace-store';
import {
  buildWeeklyReportMapKey,
  dedupeRowsByConflictKey,
  getQueuedDeletedRowIds,
  liveDbRowBuilders,
  resetDeletedRowQueues,
  syncStudioPeriodToSupabase,
  type LiveCorePeriodPayload,
  type SupabaseClientLike,
} from '../lib/supabase/live-sync';

interface CapturedUpsert {
  table: string;
  rows: Array<Record<string, unknown>>;
  onConflict?: string;
}

function createStrictMockSupabase(): {
  client: SupabaseClientLike;
  upserts: CapturedUpsert[];
} {
  const upserts: CapturedUpsert[] = [];
  const client: SupabaseClientLike = {
    from(table: string) {
      return {
        delete() {
          return {
            async in() {
              return { error: null };
            },
          };
        },
        async upsert(values: unknown, options?: { onConflict?: string }) {
          const rows = Array.isArray(values)
            ? (values as Array<Record<string, unknown>>)
            : [values as Record<string, unknown>];
          // Simulate PostgreSQL ON CONFLICT DO UPDATE uniqueness enforcement per batch
          const conflictCols = (options?.onConflict ?? 'id')
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean);
          const seen = new Set<string>();
          for (const r of rows) {
            const key = JSON.stringify(conflictCols.map((c) => r[c] ?? null));
            if (seen.has(key)) {
              return {
                error: {
                  message:
                    'ON CONFLICT DO UPDATE command cannot affect row a second time',
                },
              };
            }
            seen.add(key);
          }
          upserts.push({ table, rows, onConflict: options?.onConflict });
          return { error: null };
        },
        update() {
          return {
            async eq() {
              return { error: null };
            },
          };
        },
      };
    },
  };
  return { client, upserts };
}

function buildCloveAccounts(): StudioAccount[] {
  const baseTemplate: StudioAccount = {
    id: 'template-acc',
    name: 'Clove Studio',
    platform: 'VGen',
    handle: '@clove',
    adminName: 'Admin',
    status: 'Active',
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
    kpiChecklist: [],
  };
  return [
    {
      ...baseTemplate,
      id: 'acc-clove-kofi-alpha',
      name: 'AlphaKofi',
      platform: 'Ko-fi',
    },
    {
      ...baseTemplate,
      id: 'acc-clove-vgen',
      name: 'Clove Studio',
      platform: 'VGen',
    },
    {
      ...baseTemplate,
      id: 'acc-clove-fiverr',
      name: 'Clove Studio',
      platform: 'Fiverr',
    },
    {
      ...baseTemplate,
      id: 'acc-clove-etsy-beta',
      name: 'BetaEtsy',
      platform: 'Etsy',
    },
  ];
}

describe('Daily Sheet Save & Same-Name Multi-Platform Upsert Deduplication', () => {
  beforeEach(() => {
    resetDeletedRowQueues();
    resetWorkspaceStoreForTest({ periodKey: '2026-11', fxRate: 17000 });
  });

  it('produces 100% unique weekly_reports & inbox_entries IDs for Clove 4-account setup (Clove Studio · VGen + Clove Studio · Fiverr)', async () => {
    const periodKey = '2026-11';
    const dbStudioId = 'clove';
    const cloveAccounts = buildCloveAccounts();
    const knownDbAccountIds = new Set(cloveAccounts.map((a) => a.id));

    // Seed store with Clove's 4-account roster
    const seeded = writeWorkspaceStore((prev) => ({
      ...prev,
      records: {
        ...prev.records,
        'November 2026': {
          ...prev.records['November 2026'],
          Clove: {
            ...prev.records['November 2026'].Clove,
            accounts: cloveAccounts,
          },
        },
      },
    }));

    // Hydrate existing DB weekly_reports where BOTH `Clove Studio · VGen` and `Clove Studio · Fiverr`
    // share the exact same `notes: 'Clove Studio'`
    const vgenDbRowId = '11111111-1111-4111-8111-111111111111';
    const fiverrDbRowId = '22222222-2222-4222-8222-222222222222';
    const kofiDbRowId = '33333333-3333-4333-8333-333333333333';
    const etsyDbRowId = '44444444-4444-4444-8444-444444444444';

    const corePayload: LiveCorePeriodPayload = {
      periodKey,
      snapshots: [],
      weeklyReports: [
        {
          id: kofiDbRowId,
          period_key: periodKey,
          studio_id: dbStudioId,
          account_id: 'acc-clove-kofi-alpha',
          week_1_usd: 0,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: 'AlphaKofi',
        },
        {
          id: vgenDbRowId,
          period_key: periodKey,
          studio_id: dbStudioId,
          account_id: 'acc-clove-vgen',
          week_1_usd: 45,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: 'Clove Studio',
        },
        {
          id: fiverrDbRowId,
          period_key: periodKey,
          studio_id: dbStudioId,
          account_id: 'acc-clove-fiverr',
          week_1_usd: 80,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: 'Clove Studio',
        },
        {
          id: etsyDbRowId,
          period_key: periodKey,
          studio_id: dbStudioId,
          account_id: 'acc-clove-etsy-beta',
          week_1_usd: 0,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: 'BetaEtsy',
        },
      ],
      ffItems: [],
      equityRecords: [],
    };

    const hydrated = applyCorePeriodPayloadToStore(seeded, corePayload, {
      period_key: periodKey,
      label: 'November 2026',
      status: 'OPEN',
      fx_rate: 17000,
      locked_at: null,
      locked_by: null,
    });

    // Neither Clove Studio VGen nor Fiverr should ever be mistakenly queued for deletion
    expect(getQueuedDeletedRowIds(periodKey).weekly_reports).toEqual([]);

    // Both same-name accounts must preserve their own distinct W1 values after hydration
    const hydratedClove = hydrated.records['November 2026'].Clove.accounts;
    expect(
      hydratedClove.find((a) => a.id === 'acc-clove-vgen')?.w1
    ).toBe(45);
    expect(
      hydratedClove.find((a) => a.id === 'acc-clove-fiverr')?.w1
    ).toBe(80);

    // Direct builder verification: buildWeeklyReportRows & buildInboxEntryRows
    const hydratedMap = new Map<string, string>([
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-kofi-alpha', 'Ko-fi'),
        kofiDbRowId,
      ],
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-vgen', 'VGen'),
        vgenDbRowId,
      ],
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-fiverr', 'Fiverr'),
        fiverrDbRowId,
      ],
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-etsy-beta', 'Etsy'),
        etsyDbRowId,
      ],
    ]);

    const builtWeeklyRows = liveDbRowBuilders.buildWeeklyReportRows({
      periodKey,
      dbStudioId,
      accounts: hydratedClove,
      knownDbAccountIds,
      hydratedRowIdByKey: hydratedMap,
    });
    expect(builtWeeklyRows).toHaveLength(4);
    const weeklyIds = builtWeeklyRows.map((r) => String(r.id));
    expect(new Set(weeklyIds).size).toBe(4);
    expect(
      builtWeeklyRows.find((r) => r.account_id === 'acc-clove-vgen')?.id
    ).toBe(vgenDbRowId);
    expect(
      builtWeeklyRows.find((r) => r.account_id === 'acc-clove-fiverr')?.id
    ).toBe(fiverrDbRowId);
    expect(
      builtWeeklyRows.find((r) => r.account_id === 'acc-clove-vgen')?.id
    ).not.toBe(
      builtWeeklyRows.find((r) => r.account_id === 'acc-clove-fiverr')?.id
    );

    // Even if a corrupted map ever pointed both same-name accounts at the same UUID,
    // buildWeeklyReportRows still emits 4 unique IDs with zero collisions
    const poisonedMap = new Map<string, string>([
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-vgen', 'VGen'),
        vgenDbRowId,
      ],
      [
        buildWeeklyReportMapKey(periodKey, dbStudioId, 'acc-clove-fiverr', 'Fiverr'),
        vgenDbRowId,
      ],
    ]);
    const builtFromPoisoned = liveDbRowBuilders.buildWeeklyReportRows({
      periodKey,
      dbStudioId,
      accounts: hydratedClove,
      knownDbAccountIds,
      hydratedRowIdByKey: poisonedMap,
    });
    expect(builtFromPoisoned).toHaveLength(4);
    expect(new Set(builtFromPoisoned.map((r) => String(r.id))).size).toBe(4);

    // Now add an Inbox Progress row on Clove Studio · VGen and verify buildInboxEntryRows + flushDiffToSupabase
    const newInboxEntry: InboxProgressEntry = {
      id: '99999999-9999-4999-8999-999999999999',
      studioId: 'Clove',
      accountId: 'acc-clove-vgen',
      week: 1,
      date: '2026-11-04',
      clientName: 'KitsuneVT',
      product: 'Fullbody Live2D Rig',
      agreedValueUSD: 200,
      realValueUSD: 180,
      status: 'Place Order',
      paymentMethod: 'VGen Payments',
    };

    const accountPlatforms = new Map(
      hydratedClove.map((a) => [a.id, String(a.platform)])
    );
    const builtInboxRows = liveDbRowBuilders.buildInboxEntryRows({
      periodKey,
      dbStudioId,
      inbox: [newInboxEntry],
      accountPlatforms,
      knownDbAccountIds,
    });
    expect(builtInboxRows).toHaveLength(1);
    expect(builtInboxRows[0].id).toBe(newInboxEntry.id);
    expect(builtInboxRows[0].platform).toBe('VGen');

    const afterInboxAdd = writeWorkspaceStore(() => {
      const nextInboxes = [newInboxEntry];
      const syncedClove = syncOrderAndInboxToStudioRecord(
        hydrated.records['November 2026'].Clove,
        hydrated.orderEntries.Clove ?? [],
        nextInboxes
      );
      return {
        ...hydrated,
        inboxEntries: {
          ...hydrated.inboxEntries,
          Clove: nextInboxes,
        },
        records: {
          ...hydrated.records,
          'November 2026': {
            ...hydrated.records['November 2026'],
            Clove: syncedClove,
          },
        },
      };
    });

    const strictMock = createStrictMockSupabase();
    await expect(
      flushDiffToSupabase(hydrated, afterInboxAdd, periodKey, strictMock.client)
    ).resolves.toBeUndefined();

    const weeklyBatch = strictMock.upserts.find(
      (u) => u.table === 'weekly_reports'
    );
    const inboxBatch = strictMock.upserts.find(
      (u) => u.table === 'inbox_entries'
    );
    expect(weeklyBatch?.rows).toHaveLength(4);
    expect(new Set(weeklyBatch?.rows.map((r) => String(r.id))).size).toBe(4);
    expect(inboxBatch?.rows).toHaveLength(1);
    expect(inboxBatch?.rows[0].id).toBe(newInboxEntry.id);
  });

  it('dedupeRowsByConflictKey collapses single-column and composite duplicate conflict keys using keep-last-wins', async () => {
    const singleColInput = [
      { id: 'row-1', amount: 100, label: 'Initial' },
      { id: 'row-2', amount: 250, label: 'Second' },
      { id: 'row-1', amount: 175, label: 'Latest User Edit' },
    ];
    const singleDeduped = dedupeRowsByConflictKey(singleColInput, ['id']);
    expect(singleDeduped).toHaveLength(2);
    expect(singleDeduped.find((r) => r.id === 'row-1')).toEqual({
      id: 'row-1',
      amount: 175,
      label: 'Latest User Edit',
    });
    expect(singleDeduped.find((r) => r.id === 'row-2')?.amount).toBe(250);

    const compositeInput = [
      { period_key: '2026-11', studio_id: 'clove', total: 100 },
      { period_key: '2026-11', studio_id: 'imajiro', total: 200 },
      { period_key: '2026-11', studio_id: 'clove', total: 350 },
    ];
    const compositeDeduped = dedupeRowsByConflictKey(compositeInput, [
      'period_key',
      'studio_id',
    ]);
    expect(compositeDeduped).toHaveLength(2);
    expect(
      compositeDeduped.find((r) => r.studio_id === 'clove')?.total
    ).toBe(350);

    // Verify syncStudioPeriodToSupabase applies dedupeRowsByConflictKey before calling `.upsert(...)`
    const strictMock = createStrictMockSupabase();
    await expect(
      syncStudioPeriodToSupabase({
        periodKey: '2026-11',
        supabase: strictMock.client,
        upserts: {
          weekly_reports: [
            { id: 'dup-wk-id', week_1_usd: 10, notes: 'Clove Studio' },
            { id: 'dup-wk-id', week_1_usd: 180, notes: 'Clove Studio' },
          ],
          inbox_entries: [
            { id: 'dup-inb-id', agreed_usd: 50 },
            { id: 'dup-inb-id', agreed_usd: 200 },
          ],
        },
      })
    ).resolves.toBeUndefined();

    const wk = strictMock.upserts.find((u) => u.table === 'weekly_reports');
    const inb = strictMock.upserts.find((u) => u.table === 'inbox_entries');
    expect(wk?.rows).toEqual([
      { id: 'dup-wk-id', week_1_usd: 180, notes: 'Clove Studio' },
    ]);
    expect(inb?.rows).toEqual([{ id: 'dup-inb-id', agreed_usd: 200 }]);
  });
});
