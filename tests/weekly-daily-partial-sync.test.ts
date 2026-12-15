import { describe, expect, it, vi } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  applyLazyModulePayloadToStore,
  computeAccountOrderCounter,
  computeZeroRefPerformance,
  getAccountMonthlyUsd,
  getStudioMonthlyUsd,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  type InboxProgressEntry,
  type OrderProgressEntry,
} from '@/lib/workspace-store';
import { buildCarryOverOrderRows } from '@/lib/daily-carryover';
import { computeAutoCounter, roundUsd } from '@/lib/finance-engine';
import {
  decodeInboxNotesMeta,
  encodeInboxNotesWithMeta,
} from '@/lib/persistence-meta';
import {
  liveDbRowBuilders,
  syncStudioPeriodToSupabase,
  type DbMonthlyPeriodRow,
  type LiveCorePeriodPayload,
  type SupabaseClientLike,
} from '@/lib/supabase/live-sync';
import {
  computeMonthlyAccountActivityFromDaily,
  computeWeeklyAccountActivityFromDaily,
} from '@/lib/weekly-daily-sync';

function buildOpenDecPeriod(): DbMonthlyPeriodRow {
  return {
    period_key: '2026-12',
    label: 'Desember 2026',
    status: 'OPEN',
    fx_rate: 17000,
    locked_at: null,
    locked_by: null,
  };
}

describe('Daily Sheet Partial Status & Per-Week / Full-Month Sync Aggregator', () => {
  it('1. Losslessly round-trips Partial status in notes meta and handles Postgres 23514 CHECK fallback cleanly', async () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-1',
        studio_id: 'synestra',
        name: 'Synestra Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const synestraAcc = baseState.records['Desember 2026'].Synestra.accounts[0]!;
    const periodRow = buildOpenDecPeriod();

    const rows = liveDbRowBuilders.buildInboxRows({
      periodKey: '2026-12',
      dbStudioId: 'synestra',
      accountPlatforms: new Map([[synestraAcc.id, String(synestraAcc.platform)]]),
      knownDbAccountIds: new Set([synestraAcc.id]),
      inbox: [
        {
          id: 'inb-partial-1',
          accountId: synestraAcc.id,
          week: 2,
          date: '2026-12-09',
          clientName: 'Partial Client',
          product: 'L2D Model + Rig',
          agreedValueUSD: 500,
          feePct: 10,
          status: 'Partial',
          paymentMethod: 'VGen Payments',
        },
        {
          id: 'inb-place-1',
          accountId: synestraAcc.id,
          week: 2,
          date: '2026-12-10',
          clientName: 'Full Order Client',
          product: 'Anime Illust',
          agreedValueUSD: 200,
          feePct: 10,
          status: 'Place Order',
          paymentMethod: 'PayPal',
        },
      ],
    });

    expect(rows[0].inquiry_status).toBe('Partial');
    expect(decodeInboxNotesMeta(String(rows[0].notes)).status).toBe('Partial');
    // Non-Partial rows remain untouched without unnecessary `st` tag
    expect(
      decodeInboxNotesMeta(String(rows[1].notes)).status
    ).toBeUndefined();

    // Native DB hydration mode (DB stores inquiry_status: 'Partial')
    const nativePayload: LiveCorePeriodPayload = {
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
      orderEntries: [],
      inboxEntries: rows.map((r) => ({
        id: String(r.id),
        period_key: String(r.period_key),
        studio_id: String(r.studio_id),
        account_id: (r.account_id as string | null) ?? null,
        week_number: Number(r.week_number),
        entry_date: (r.entry_date as string | undefined) ?? null,
        client_name: String(r.client_name),
        platform: String(r.platform),
        inquiry_status: String(r.inquiry_status),
        agreed_usd: Number(r.agreed_usd),
        notes: String(r.notes),
        created_at: '2026-12-09T10:00:00Z',
      })),
    };

    const hydratedNative = applyCorePeriodPayloadToStore(
      baseState,
      nativePayload,
      periodRow
    );
    expect(hydratedNative.inboxEntries.Synestra[0].status).toBe('Partial');
    expect(hydratedNative.inboxEntries.Synestra[1].status).toBe('Place Order');

    // Simulate Postgres 23514 CHECK constraint rejection -> automatic retry with 'Place Order' while meta preserves 'Partial'
    const capturedBatches: Array<Array<Record<string, unknown>>> = [];
    let attempt = 0;
    const mockSupabase = {
      from: vi.fn((table: string) => ({
        delete: () => ({ in: async () => ({ error: null }) }),
        upsert: async (payloadRows: Array<Record<string, unknown>>) => {
          capturedBatches.push(payloadRows);
          attempt += 1;
          if (table === 'inbox_entries' && attempt === 1) {
            return {
              error: {
                code: '23514',
                message:
                  'new row for relation "inbox_entries" violates check constraint "inbox_entries_inquiry_status_check"',
              },
            };
          }
          return { error: null };
        },
      })),
    } as unknown as SupabaseClientLike;

    await syncStudioPeriodToSupabase({
      periodKey: '2026-12',
      supabase: mockSupabase,
      upserts: {
        inbox_entries: rows,
      },
    });

    expect(capturedBatches).toHaveLength(2);
    expect(capturedBatches[0][0].inquiry_status).toBe('Partial');
    expect(capturedBatches[1][0].inquiry_status).toBe('Place Order');
    expect(capturedBatches[1][1].inquiry_status).toBe('Place Order');

    // Hydrate from fallback DB rows (inquiry_status = 'Place Order', meta.st = 'Partial')
    const fallbackHydratedCore = applyCorePeriodPayloadToStore(
      baseState,
      {
        ...nativePayload,
        inboxEntries: capturedBatches[1].map((r) => ({
          id: String(r.id),
          period_key: String(r.period_key),
          studio_id: String(r.studio_id),
          account_id: (r.account_id as string | null) ?? null,
          week_number: Number(r.week_number),
          entry_date: (r.entry_date as string | undefined) ?? null,
          client_name: String(r.client_name),
          platform: String(r.platform),
          inquiry_status: String(r.inquiry_status),
          agreed_usd: Number(r.agreed_usd),
          notes: String(r.notes),
          created_at: '2026-12-09T10:00:00Z',
        })),
      },
      periodRow
    );
    expect(fallbackHydratedCore.inboxEntries.Synestra[0].status).toBe('Partial');
    expect(fallbackHydratedCore.inboxEntries.Synestra[1].status).toBe(
      'Place Order'
    );

    const fallbackHydratedLazy = applyLazyModulePayloadToStore(
      baseState,
      {
        periodKey: '2026-12',
        module: 'daily',
        inboxEntries: capturedBatches[1].map((r) => ({
          id: String(r.id),
          period_key: String(r.period_key),
          studio_id: String(r.studio_id),
          account_id: (r.account_id as string | null) ?? null,
          week_number: Number(r.week_number),
          entry_date: (r.entry_date as string | undefined) ?? null,
          client_name: String(r.client_name),
          platform: String(r.platform),
          inquiry_status: String(r.inquiry_status),
          agreed_usd: Number(r.agreed_usd),
          notes: String(r.notes),
          created_at: '2026-12-09T10:00:00Z',
        })),
        orderEntries: [],
        outsourceProjects: [],
      },
      17000
    );
    expect(fallbackHydratedLazy.inboxEntries.Synestra[0].status).toBe('Partial');
    expect(fallbackHydratedLazy.inboxEntries.Synestra[1].status).toBe(
      'Place Order'
    );

    // Explicitly verify encodeInboxNotesWithMeta direct round-trip
    const encodedCustom = encodeInboxNotesWithMeta('Chibi Sheet', 'PayPal', {
      week: 4,
      date: '2026-12-25',
      feePct: 15,
      status: 'Partial',
    });
    expect(decodeInboxNotesMeta(encodedCustom)).toEqual({
      product: 'Chibi Sheet',
      paymentMethod: 'PayPal',
      week: 4,
      date: '2026-12-25',
      feePct: 15,
      status: 'Partial',
    });
  });

  it('2. Counts Partial as realized payment for Upfront platforms while excluding from New Chat/New Order and preserving Fiverr On-Done', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-1',
        studio_id: 'synestra',
        name: 'Synestra Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const synestraRec = baseState.records['Desember 2026'].Synestra;
    const upfrontAcc = synestraRec.accounts[0]!;

    const inboxRows: InboxProgressEntry[] = [
      {
        id: 'i-partial-w1',
        studioId: 'Synestra',
        accountId: upfrontAcc.id,
        week: 1,
        date: '2026-12-02',
        clientName: 'Client Partial',
        product: 'L2D Model + Rig',
        agreedValueUSD: 300,
        realValueUSD: 270, // net after 10% fee
        status: 'Partial',
        paymentMethod: 'PayPal',
      },
      {
        id: 'i-order-w1',
        studioId: 'Synestra',
        accountId: upfrontAcc.id,
        week: 1,
        date: '2026-12-03',
        clientName: 'Client PlaceOrder',
        product: 'Anime Illust',
        agreedValueUSD: 200,
        realValueUSD: 180,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'i-chat-w1',
        studioId: 'Synestra',
        accountId: upfrontAcc.id,
        week: 1,
        date: '2026-12-04',
        clientName: 'Client ChatOnly',
        product: 'Skeb',
        agreedValueUSD: 100,
        realValueUSD: 90,
        status: 'Ongoing',
        paymentMethod: 'VGen Payments',
      },
    ];

    const counter = computeAccountOrderCounter([], upfrontAcc.id, {
      accounts: synestraRec.accounts,
      inboxEntries: inboxRows,
    });
    expect(counter.earnUSD).toBe(450); // 270 + 180
    expect(counter.earnCount).toBe(2);
    expect(counter.paypalUSD).toBe(270);
    expect(counter.vgenPaymentsUSD).toBe(180);

    const syncedRec = syncOrderAndInboxToStudioRecord(synestraRec, [], inboxRows);
    const syncedAcc = syncedRec.accounts.find((a) => a.id === upfrontAcc.id)!;
    expect(syncedAcc.w1).toBe(450);
    expect(syncedAcc.last7Days.newChatCount).toBe(2); // Ongoing + Place Order (excludes Partial)
    expect(syncedAcc.last7Days.newOrderCount).toBe(1); // Place Order only
    expect(syncedAcc.last7Days.newPaymentCount).toBe(1); // Partial only

    // Fiverr On-Done (-20%) MUST remain strict: Partial/Place Order in inbox yields $0 until Order isDone
    const fiverrCounter = computeAutoCounter({
      accountId: 'acc-fiverr',
      accounts: [{ id: 'acc-fiverr', platform: 'Fiverr' }],
      inboxEntries: [
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'Partial',
          agreedValueUSD: 500,
          realValueUSD: 400,
          paymentMethod: 'Fiverr Balance',
        },
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'Place Order',
          agreedValueUSD: 250,
          realValueUSD: 200,
          paymentMethod: 'Fiverr Balance',
        },
      ],
      orders: [
        {
          accountId: 'acc-fiverr',
          platform: 'Fiverr',
          status: 'WIP',
          isDone: false,
          agreedValueUSD: 250,
          realValueUSD: 200,
        },
      ],
    });
    expect(fiverrCounter.realizedEarnUsd).toBe(0);
    expect(fiverrCounter.pendingFiverrUsd).toBe(200);
  });

  it('3. Produces strictly isolated W1 vs W4 breakdowns, case-insensitive product grouping, and ALL === W1+W2+W3+W4 parity', () => {
    const account = {
      id: 'synestra',
      name: 'Synestra',
      platform: 'VGen',
    };

    const inboxEntries: InboxProgressEntry[] = [
      // W1: 2 Place Order ('Anime Illust', 'anime illust'), 1 Ongoing ('Skeb'), 1 Ghosting ('   '), 2 Partial ('L2D Model + Rig')
      {
        id: 'inb-w1-1',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        date: '2026-12-01',
        clientName: 'Alice',
        product: 'Anime Illust',
        agreedValueUSD: 200,
        realValueUSD: 180,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-w1-2',
        studioId: 'Synestra',
        accountId: 'SYNESTRA',
        week: 1,
        date: '2026-12-02',
        clientName: 'Bob',
        product: 'anime illust',
        agreedValueUSD: 100,
        realValueUSD: 90,
        status: 'Place Order',
        paymentMethod: 'PayPal',
      },
      {
        id: 'inb-w1-3',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        date: '2026-12-03',
        clientName: 'Cara',
        product: 'Skeb',
        agreedValueUSD: 80,
        realValueUSD: 72,
        status: 'Ongoing',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-w1-4',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        date: '2026-12-04',
        clientName: 'Dan',
        product: '   ',
        agreedValueUSD: 50,
        realValueUSD: 45,
        status: 'Ghosting',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-w1-5',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        date: '2026-12-05',
        clientName: 'Eli',
        product: 'L2D Model + Rig',
        agreedValueUSD: 400,
        realValueUSD: 360,
        status: 'Partial',
        paymentMethod: 'PayPal',
      },
      // W4: 1 Place Order ('Anime Illust'), 1 Skeb Ongoing, 1 Partial ('Skeb')
      {
        id: 'inb-w4-1',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        date: '2026-12-23',
        clientName: 'Fay',
        product: 'Anime Illust',
        agreedValueUSD: 300,
        realValueUSD: 270,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-w4-2',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        date: '2026-12-24',
        clientName: 'Gus',
        product: 'Skeb',
        agreedValueUSD: 60,
        realValueUSD: 54,
        status: 'Ongoing',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-w4-3',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        date: '2026-12-25',
        clientName: 'Hana',
        product: 'Skeb',
        agreedValueUSD: 150,
        realValueUSD: 135,
        status: 'Partial',
        paymentMethod: 'Stripe',
      },
    ];

    const orderEntries: OrderProgressEntry[] = [
      // W1: Alice Done (+boost $15), Bob WIP (+partial $120) -> Bob matches inb-w1-2 so not double-counted in activeOrderSlots
      {
        id: 'ord-w1-1',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        clientName: 'Alice',
        product: 'Anime Illust',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-01',
        deadlineDate: '2026-12-06',
        agreedValueUSD: 200,
        realValueUSD: 180,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 15,
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'ord-w1-2',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 1,
        clientName: 'Bob',
        product: 'Anime Illust',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-02',
        deadlineDate: '2026-12-10',
        agreedValueUSD: 100,
        realValueUSD: 90,
        status: 'WIP',
        isDone: false,
        partialUSD: 120,
        boostTipUSD: 0,
        paymentMethod: 'PayPal',
      },
      // W4: 2 Done orders (+boost $10 & $5), 1 Revision (+partial $200), 1 Waitlist
      {
        id: 'ord-w4-1',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        clientName: 'Fay',
        product: 'Anime Illust',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-23',
        deadlineDate: '2026-12-28',
        agreedValueUSD: 300,
        realValueUSD: 270,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 10,
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'ord-w4-2',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        clientName: 'Ivo',
        product: 'L2D Model + Rig',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-22',
        deadlineDate: '2026-12-27',
        agreedValueUSD: 500,
        realValueUSD: 450,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 5,
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'ord-w4-3',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        clientName: 'Jude',
        product: 'L2D Model + Rig',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-24',
        deadlineDate: '2026-12-30',
        agreedValueUSD: 600,
        realValueUSD: 540,
        status: 'Revision',
        isDone: false,
        partialUSD: 200,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'ord-w4-4',
        studioId: 'Synestra',
        accountId: 'synestra',
        week: 4,
        clientName: 'Ken',
        product: 'Skeb',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-25',
        deadlineDate: '2026-12-31',
        agreedValueUSD: 80,
        realValueUSD: 72,
        status: 'Waitlist',
        isDone: false,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
    ];

    const w1 = computeWeeklyAccountActivityFromDaily(
      account,
      inboxEntries,
      orderEntries,
      'W1',
      17000
    );
    const w4 = computeWeeklyAccountActivityFromDaily(
      account,
      inboxEntries,
      orderEntries,
      'W4',
      17000
    );
    const monthly = computeMonthlyAccountActivityFromDaily(
      account,
      inboxEntries,
      orderEntries,
      17000
    );

    // Strictly isolated W1 checks
    expect(w1.newChat.count).toBe(4); // excludes 1 Partial
    expect(w1.newChat.items).toEqual([
      { label: 'Anime Illust', count: 2 },
      { label: 'Skeb', count: 1 },
      { label: 'Umum', count: 1 },
    ]);
    expect(w1.newOrder.count).toBe(2);
    expect(w1.newOrder.items).toEqual([{ label: 'Anime Illust', count: 2 }]);
    expect(w1.newPayment.count).toBe(1);
    expect(w1.newPayment.totalUsd).toBe(360);
    expect(w1.newPayment.items).toEqual([{ label: 'L2D Model + Rig', count: 1 }]);
    expect(w1.completed).toEqual({
      count: 1,
      earnUsd: 180,
      earnIdr: 180 * 17000,
      tipUsd: 15,
      tipIdr: 15 * 17000,
    });
    // Period-wide live pipeline (`ordersDetail`, `activeOrderSlots`, `potentialQueueUsd`)
    // spans all active orders & all completed orders across W1..W4 so W1/carry-over backlog never vanishes in W2..W4.
    const expectedPeriodOrdersDetail = {
      inProgress: 1, // Bob (W1 WIP)
      inRevision: 1, // Jude (W4 Revision)
      waitlist: 1, // Ken (W4 Waitlist)
      delivered: 3, // Alice (W1) + Fay & Ivo (W4)
    };
    const expectedPeriodActiveSlots = {
      totalCount: 3,
      items: [
        { label: 'Anime Illust', count: 1 },
        { label: 'L2D Model + Rig', count: 1 },
        { label: 'Skeb', count: 1 },
      ],
    };
    const expectedPeriodPotentialUsd = 320; // Bob $120 + Jude $200

    expect(w1.ordersDetail).toEqual(expectedPeriodOrdersDetail);
    expect(w1.activeOrderSlots).toEqual(expectedPeriodActiveSlots);
    expect(w1.realEarnUsd).toBe(645); // 180 + 90 + 360 + boost 15 (strictly W1)
    expect(w1.potentialQueueUsd).toBe(expectedPeriodPotentialUsd);
    expect(w1.projectedTotalUsd).toBe(645 + expectedPeriodPotentialUsd);

    // Strictly isolated W4 checks for weekly inbox/completed/earn metrics
    expect(w4.newChat.count).toBe(2); // Place Order + Ongoing (excludes Partial)
    expect(w4.newOrder.count).toBe(1);
    expect(w4.newPayment.count).toBe(1);
    expect(w4.newPayment.totalUsd).toBe(135);
    expect(w4.completed).toEqual({
      count: 2,
      earnUsd: 720, // 270 + 450
      earnIdr: 720 * 17000,
      tipUsd: 15, // 10 + 5
      tipIdr: 15 * 17000,
    });
    expect(w4.ordersDetail).toEqual(expectedPeriodOrdersDetail);
    expect(w4.activeOrderSlots).toEqual(expectedPeriodActiveSlots);
    expect(w4.realEarnUsd).toBe(420); // 270 + 135 + boost 15 (10 + 5)
    expect(w4.potentialQueueUsd).toBe(expectedPeriodPotentialUsd);
    expect(w4.projectedTotalUsd).toBe(420 + expectedPeriodPotentialUsd);

    // Empty W2 & W3 keep $0 realized weekly earn while STILL preserving active pipeline backlog
    expect(monthly.byWeek.W2.realEarnUsd).toBe(0);
    expect(monthly.byWeek.W3.realEarnUsd).toBe(0);
    expect(monthly.byWeek.W2.ordersDetail).toEqual(expectedPeriodOrdersDetail);
    expect(monthly.byWeek.W2.potentialQueueUsd).toBe(expectedPeriodPotentialUsd);

    // ALL === exact sum W1 + W2 + W3 + W4 parity for strictly weekly metrics,
    // and live parity with period-wide pipeline metrics.
    const weeks = [
      monthly.byWeek.W1,
      monthly.byWeek.W2,
      monthly.byWeek.W3,
      monthly.byWeek.W4,
    ];
    expect(monthly.newChat.count).toBe(
      weeks.reduce((s, w) => s + w.newChat.count, 0)
    );
    expect(monthly.newOrder.count).toBe(
      weeks.reduce((s, w) => s + w.newOrder.count, 0)
    );
    expect(monthly.newPayment.count).toBe(
      weeks.reduce((s, w) => s + w.newPayment.count, 0)
    );
    expect(monthly.newPayment.totalUsd).toBe(
      weeks.reduce((s, w) => s + w.newPayment.totalUsd, 0)
    );
    expect(monthly.completed.count).toBe(
      weeks.reduce((s, w) => s + w.completed.count, 0)
    );
    expect(monthly.completed.earnUsd).toBe(
      weeks.reduce((s, w) => s + w.completed.earnUsd, 0)
    );
    expect(monthly.completed.tipUsd).toBe(
      weeks.reduce((s, w) => s + w.completed.tipUsd, 0)
    );
    expect(monthly.ordersDetail).toEqual(expectedPeriodOrdersDetail);
    expect(monthly.realEarnUsd).toBe(
      weeks.reduce((s, w) => s + w.realEarnUsd, 0)
    );
    expect(monthly.potentialQueueUsd).toBe(expectedPeriodPotentialUsd);
    expect(monthly.projectedTotalUsd).toBe(
      roundUsd(monthly.realEarnUsd + monthly.potentialQueueUsd)
    );
  });

  it('4. Reproduces exact GravWeb Website scenario ($100.80 Inbox + $56 Boost = $156.80 across Counter, PayPal rail, W1-W4, Weekly, Monthly, Performa & zero carry-over boost)', () => {
    resetWorkspaceStoreForTest({
      periodKey: '2026-12',
      fxRate: 17000,
    });
    syncStudioAccountsFromApiDirect('Graviora', [
      {
        id: 'acc-grav-web',
        studio_id: 'graviora',
        name: 'GravWeb / AdminA',
        platform: 'Website',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const studioId = 'Graviora' as const;
    const baseRec = baseState.records['Desember 2026'][studioId];
    const gravAcc =
      baseRec.accounts.find((a) => a.name.toLowerCase().includes('grav')) ??
      baseRec.accounts[0]!;

    const websiteAcc = { ...gravAcc, platform: 'Website' as const };
    const cleanRec = {
      ...baseRec,
      accounts: [websiteAcc],
    };

    const inboxEntries: InboxProgressEntry[] = [
      {
        id: 'grav-inb-partial-1',
        studioId,
        accountId: websiteAcc.id,
        week: 1,
        date: '2026-12-03',
        clientName: 'ClientPartialWeb',
        product: 'VTuber Model',
        agreedValueUSD: 112,
        realValueUSD: 100.8,
        status: 'Partial',
        paymentMethod: 'PayPal',
      },
    ];

    const orderEntries: OrderProgressEntry[] = [
      {
        id: 'grav-ord-persona-1',
        studioId,
        accountId: websiteAcc.id,
        week: 1,
        clientName: 'Persona37161',
        product: 'Fullbody Rigging',
        executorType: 'Team',
        talent1: 'Ravier',
        talent2: '',
        orderInDate: '2026-12-02',
        deadlineDate: '2026-12-10',
        realValueUSD: 252, // Carry-over / production value MUST remain excluded
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 56,
        paymentMethod: 'PayPal',
      },
    ];

    const counter = computeAutoCounter({
      orders: orderEntries,
      inboxEntries,
      accountId: websiteAcc.id,
      accounts: [{ id: websiteAcc.id, platform: 'Website' }],
      fxRate: 17000,
    });

    expect(counter.boostUsd).toBe(56);
    expect(counter.boostCount).toBe(1);
    expect(counter.realizedEarnUsd).toBe(156.8);
    expect(counter.paymentRailSplit.paypal).toBe(156.8);
    expect(counter.paymentRailSplit.nonLtkTotalUsd).toBe(156.8);

    const syncedRec = syncOrderAndInboxToStudioRecord(
      cleanRec,
      orderEntries,
      inboxEntries
    );
    const syncedGrav = syncedRec.accounts.find((a) => a.id === websiteAcc.id)!;
    const rolledSum = roundUsd(
      syncedGrav.w1 + syncedGrav.w2 + syncedGrav.w3 + syncedGrav.w4
    );
    expect(syncedGrav.w1).toBe(156.8);
    expect(rolledSum).toBe(156.8);
    expect(getAccountMonthlyUsd(syncedGrav)).toBe(156.8);
    expect(getStudioMonthlyUsd(syncedRec)).toBe(156.8);

    const weeklyW1 = computeWeeklyAccountActivityFromDaily(
      { id: websiteAcc.id, name: websiteAcc.name, platform: 'Website' },
      inboxEntries,
      orderEntries,
      'W1',
      17000
    );
    const monthly = computeMonthlyAccountActivityFromDaily(
      { id: websiteAcc.id, name: websiteAcc.name, platform: 'Website' },
      inboxEntries,
      orderEntries,
      17000
    );
    expect(weeklyW1.realEarnUsd).toBe(156.8);
    expect(monthly.realEarnUsd).toBe(156.8);
    expect(monthly.byWeek.W1.realEarnUsd).toBe(156.8);

    const perf = computeZeroRefPerformance({
      record: syncedRec,
      orderEntries,
      inboxEntries,
      adminTargets: [
        {
          id: 'adm-grav-test',
          studioId,
          accountId: websiteAcc.id,
          accountName: websiteAcc.name,
          adminName: websiteAcc.adminName || 'AdminA',
          targetUSD: 1000,
          bonusPoolIDR: 1_000_000,
          sharePct: 100,
        },
      ],
      artistTargets: [],
      fxRate: 17000,
    });
    expect(perf.adminRows[0]?.revenueUSD).toBe(156.8);

    // Next-month carry-over MUST reset boost_usd & boost_tip_usd to 0 so prior-month tips never double-count
    const carriedOrders = buildCarryOverOrderRows(
      [
        {
          id: 'grav-ord-unfinished-tip',
          period_key: '2026-12',
          studio_id: 'graviora',
          account_id: websiteAcc.id,
          client_name: 'CarryTipClient',
          item_title: 'VTuber Outfit',
          platform: 'Website',
          payment_method: 'PayPal',
          status: 'WIP',
          is_done: false,
          agreed_usd: 200,
          net_real_usd: 180,
          partial_usd: 50,
          boost_tip_usd: 56,
          boost_usd: 56,
          order_date: '2026-12-12',
        },
      ],
      '2027-01',
      []
    );
    expect(carriedOrders).toHaveLength(1);
    expect(carriedOrders[0].boost_usd).toBe(0);
    expect(carriedOrders[0].boost_tip_usd).toBe(0);
  });

  it('5. Keeps W1 & carry-over active orders/partialUSD alive in Week 2 and matches account name/slug fallback cleanly', () => {
    const gravUuid = '11111111-1111-4111-8111-111111111111';
    const ravierUuid = '22222222-2222-4222-8222-222222222222';
    const knownAccountIdsLower = new Set([gravUuid, ravierUuid]);

    const gravAcc = {
      id: gravUuid,
      name: 'Web / AdminA (GravWeb)',
      platform: 'Website',
    };
    const ravierAcc = {
      id: ravierUuid,
      name: 'Ravier / AdminB',
      platform: 'Fiverr',
    };

    const orderEntries: OrderProgressEntry[] = [
      // Opened in W1 by slug/name alias -> must match GravWeb & stay visible in W2!
      {
        id: 'ord-carry-w1',
        studioId: 'Graviora',
        accountId: 'gravweb',
        week: 1,
        clientName: 'CarryClient',
        product: 'VTuber Fullbody',
        executorType: 'Team',
        talent1: 'Shane',
        talent2: '',
        orderInDate: '2026-11-28',
        deadlineDate: '2026-12-20',
        realValueUSD: 400,
        status: 'WIP',
        isDone: false,
        partialUSD: 150,
        boostTipUSD: 0,
        paymentMethod: 'PayPal',
      },
      // Done in W1 by UUID -> stays in Delivered count while completed in Week 2 stays 0
      {
        id: 'ord-done-w1',
        studioId: 'Graviora',
        accountId: gravUuid,
        week: 1,
        clientName: 'DoneW1Client',
        product: 'Chibi Pack',
        executorType: 'Team',
        talent1: 'Mido',
        talent2: '',
        orderInDate: '2026-12-02',
        deadlineDate: '2026-12-06',
        realValueUSD: 90,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'PayPal',
      },
      // Fiverr W1 active backlog matched by display name 'Ravier'
      {
        id: 'ord-fiv-w1',
        studioId: 'Graviora',
        accountId: 'Ravier',
        week: 1,
        clientName: 'FiverrCarry',
        product: 'Logo Design',
        executorType: 'Team',
        talent1: 'Aji',
        talent2: '',
        orderInDate: '2026-12-03',
        deadlineDate: '2026-12-18',
        realValueUSD: 240,
        status: 'Revision',
        isDone: false,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'Fiverr Balance',
      },
    ];

    const w2Grav = computeWeeklyAccountActivityFromDaily(
      gravAcc,
      [],
      orderEntries,
      'W2',
      17000,
      { knownAccountIdsLower }
    );
    expect(w2Grav.ordersDetail).toEqual({
      inProgress: 1,
      inRevision: 0,
      waitlist: 0,
      delivered: 1,
    });
    expect(w2Grav.potentialQueueUsd).toBe(150);
    expect(w2Grav.completed.count).toBe(0); // W1 done excluded from Week 2 Completed
    expect(w2Grav.realEarnUsd).toBe(0);

    const w2Ravier = computeWeeklyAccountActivityFromDaily(
      ravierAcc,
      [],
      orderEntries,
      'W2',
      17000,
      { knownAccountIdsLower }
    );
    expect(w2Ravier.ordersDetail).toEqual({
      inProgress: 0,
      inRevision: 1,
      waitlist: 0,
      delivered: 0,
    });
    expect(w2Ravier.potentialQueueUsd).toBe(240);
    expect(w2Ravier.pendingFiverrUsd).toBe(240);
  });
});
