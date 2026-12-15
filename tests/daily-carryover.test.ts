import { describe, expect, it } from 'vitest';
import {
  buildCarryOverOrderRows,
  buildCarryOverOutsourceRows,
  buildNormalizedAccountScopeMatcher,
  expandStudioDbIdsForCarryOver,
  extractCarryOverOriginPeriod,
  runPeriodCarryOverInSupabase,
  type CarryOverOrderInput,
  type CarryOverOutsourceInput,
} from '@/lib/daily-carryover';
import {
  computeAutoCounter,
  summarizeAccountOrders,
} from '@/lib/finance-engine';
import {
  applyCorePeriodPayloadToStore,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
} from '@/lib/workspace-store';
import type { DbOrderEntryRow, LiveCorePeriodPayload } from '@/lib/supabase/live-sync';

describe('Monthly Carry-Over Engine (Order Progress & Lempar Kerjaan)', () => {
  it('carries over ONLY unfinished (!is_done) order_entries and outsource_projects from 2026-11 -> 2026-12', () => {
    const prevOrders: CarryOverOrderInput[] = [
      {
        id: 'ord-nov-done',
        period_key: '2026-11',
        studio_id: 'synestra',
        account_id: 'acc-synestra-vgen',
        client_name: 'Client Done',
        item_title: 'Completed Bust',
        platform: 'VGen',
        payment_method: 'VGen Payments',
        status: 'Done',
        is_done: true,
        agreed_usd: 200,
        net_real_usd: 180,
        partial_usd: 0,
        boost_tip_usd: 20,
        order_date: '2026-11-05',
      },
      {
        id: 'ord-nov-wip',
        period_key: '2026-11',
        studio_id: 'synestra',
        account_id: 'acc-synestra-vgen',
        client_name: 'Client WIP',
        item_title: 'Full VTuber Model',
        platform: 'VGen',
        payment_method: 'VGen Payments',
        status: 'WIP',
        is_done: false,
        agreed_usd: 500,
        net_real_usd: 450,
        partial_usd: 150,
        boost_tip_usd: 35,
        order_date: '2026-11-18',
        notes: 'Milestone sketch approved',
      },
    ];

    const carriedOrders = buildCarryOverOrderRows(prevOrders, '2026-12', []);
    expect(carriedOrders).toHaveLength(1);
    expect(carriedOrders[0].client_name).toBe('Client WIP');
    expect(carriedOrders[0].period_key).toBe('2026-12');
    expect(carriedOrders[0].is_done).toBe(false);
    expect(carriedOrders[0].status).toBe('WIP');
    expect(carriedOrders[0].boost_usd).toBe(0);
    expect(carriedOrders[0].boost_tip_usd).toBe(0);
    expect(carriedOrders[0].partial_usd).toBe(150);
    expect(carriedOrders[0].notes).toContain('[Carry-Over 2026-11]');

    const prevOutsources: CarryOverOutsourceInput[] = [
      {
        id: 'out-nov-done',
        period_key: '2026-11',
        studio_id: 'synestra',
        account_id: 'acc-synestra-vgen',
        client_name: 'Client Done',
        freelancer_name: 'Raka',
        product: 'Emotes Pack',
        brief_date: '2026-11-03',
        real_value_usd: 100,
        deal_fee_idr: 400_000,
        is_done: true,
        is_paid: true,
      },
      {
        id: 'out-nov-wip-paid',
        period_key: '2026-11',
        studio_id: 'synestra',
        account_id: 'acc-synestra-vgen',
        client_name: 'Client Multi-Month',
        freelancer_name: 'Nara',
        product: 'Live2D Rigging',
        brief_date: '2026-11-20',
        deadline: '2026-12-12',
        real_value_usd: 600,
        budget_fee_idr: 3_060_000,
        deal_fee_idr: 2_400_000,
        focus_areas: ['Rigging', 'VBridger'],
        is_done: false,
        is_paid: true,
      },
    ];

    const carriedOutsources = buildCarryOverOutsourceRows(
      prevOutsources,
      '2026-12',
      []
    );
    expect(carriedOutsources).toHaveLength(1);
    expect(carriedOutsources[0].client_name).toBe('Client Multi-Month');
    expect(carriedOutsources[0].period_key).toBe('2026-12');
    expect(carriedOutsources[0].is_done).toBe(false);
    // Already-transferred freelance brief preserves is_paid = true
    expect(carriedOutsources[0].is_paid).toBe(true);
    expect(carriedOutsources[0].notes).toContain('[Carry-Over 2026-11]');
  });

  it('chains multi-month unfinished orders across 2026-11 -> 2026-12 -> 2027-01 without stacking [Carry-Over] tags', () => {
    const novOrders: CarryOverOrderInput[] = [
      {
        id: 'ord-long-project',
        period_key: '2026-11',
        studio_id: 'imajiro',
        account_id: 'acc-imajiro-1',
        client_name: 'Aurelia VT',
        item_title: 'Deluxe Rig + Toggle Pack',
        platform: 'VGen',
        status: 'WIP',
        is_done: false,
        agreed_usd: 800,
        net_real_usd: 720,
        partial_usd: 300,
        boost_tip_usd: 25,
        order_date: '2026-11-10',
        notes: '3-stage milestone',
      },
    ];

    const decCarried = buildCarryOverOrderRows(novOrders, '2026-12', []);
    expect(decCarried).toHaveLength(1);
    expect(decCarried[0].notes).toBe('3-stage milestone [Carry-Over 2026-11]');
    expect(extractCarryOverOriginPeriod(decCarried[0].notes)).toBe('2026-11');

    const janCarried = buildCarryOverOrderRows(decCarried, '2027-01', []);
    expect(janCarried).toHaveLength(1);
    expect(janCarried[0].period_key).toBe('2027-01');
    expect(janCarried[0].partial_usd).toBe(300);
    expect(janCarried[0].boost_usd).toBe(0);
    // Original 2026-11 marker preserved cleanly with ZERO stacked tags
    expect(janCarried[0].notes).toBe('3-stage milestone [Carry-Over 2026-11]');
    expect(janCarried[0].notes.match(/\[Carry-Over/gi)).toHaveLength(1);
  });

  it('is 100% idempotent on re-run into 2026-12 and never overwrites a row already marked Done in 2026-12', () => {
    const novOrders: CarryOverOrderInput[] = [
      {
        id: 'ord-nov-1',
        period_key: '2026-11',
        studio_id: 'clove',
        account_id: 'acc-clove-vgen',
        client_name: 'Kuro',
        item_title: 'Character Sheet',
        platform: 'VGen',
        status: 'WIP',
        is_done: false,
        agreed_usd: 300,
        net_real_usd: 270,
        partial_usd: 100,
        boost_tip_usd: 15,
        order_date: '2026-11-22',
      },
    ];

    const firstRun = buildCarryOverOrderRows(novOrders, '2026-12', []);
    expect(firstRun).toHaveLength(1);

    // User marks the carried-over order Done & adds a December tip inside 2026-12
    const decEditedExisting: CarryOverOrderInput[] = [
      {
        ...firstRun[0],
        status: 'Done',
        is_done: true,
        boost_tip_usd: 40,
        boost_usd: 40,
      },
    ];

    // Second run produces ZERO new rows and leaves user's Done row untouched
    const secondRun = buildCarryOverOrderRows(
      novOrders,
      '2026-12',
      decEditedExisting
    );
    expect(secondRun).toHaveLength(0);
    expect(decEditedExisting[0].is_done).toBe(true);
    expect(decEditedExisting[0].boost_usd).toBe(40);
  });

  it('keeps Upfront realizedEarnUsd & weeklyRollupUsd === 0 when carrying over 5 unfinished orders ($1,200 total, $250 partial) into empty 2026-12', () => {
    const novUnfinishedOrders: CarryOverOrderInput[] = [
      {
        id: 'u-1',
        period_key: '2026-11',
        studio_id: 'graviora',
        account_id: 'acc-vgen-1',
        client_name: 'Client 1',
        item_title: 'Model A',
        platform: 'VGen',
        status: 'WIP',
        is_done: false,
        net_real_usd: 300,
        partial_usd: 100,
        boost_tip_usd: 10,
        order_date: '2026-11-12',
      },
      {
        id: 'u-2',
        period_key: '2026-11',
        studio_id: 'graviora',
        account_id: 'acc-vgen-1',
        client_name: 'Client 2',
        item_title: 'Model B',
        platform: 'VGen',
        status: 'WIP',
        is_done: false,
        net_real_usd: 250,
        partial_usd: 50,
        boost_tip_usd: 20,
        order_date: '2026-11-15',
      },
      {
        id: 'u-3',
        period_key: '2026-11',
        studio_id: 'graviora',
        account_id: 'acc-vgen-1',
        client_name: 'Client 3',
        item_title: 'Model C',
        platform: 'VGen',
        status: 'Revision',
        is_done: false,
        net_real_usd: 200,
        partial_usd: 100,
        boost_tip_usd: 0,
        order_date: '2026-11-19',
      },
      {
        id: 'u-4',
        period_key: '2026-11',
        studio_id: 'graviora',
        account_id: 'acc-vgen-1',
        client_name: 'Client 4',
        item_title: 'Model D',
        platform: 'VGen',
        status: 'Waitlist',
        is_done: false,
        net_real_usd: 250,
        partial_usd: 0,
        boost_tip_usd: 0,
        order_date: '2026-11-23',
      },
      {
        id: 'u-5',
        period_key: '2026-11',
        studio_id: 'graviora',
        account_id: 'acc-vgen-1',
        client_name: 'Client 5',
        item_title: 'Model E',
        platform: 'VGen',
        status: 'WIP',
        is_done: false,
        net_real_usd: 200,
        partial_usd: 0,
        boost_tip_usd: 5,
        order_date: '2026-11-27',
      },
    ];

    const decCarried = buildCarryOverOrderRows(
      novUnfinishedOrders,
      '2026-12',
      []
    );
    expect(decCarried).toHaveLength(5);
    expect(decCarried.reduce((s, r) => s + r.real_value_usd, 0)).toBe(1200);
    expect(decCarried.reduce((s, r) => s + r.partial_usd, 0)).toBe(250);
    expect(decCarried.reduce((s, r) => s + r.boost_usd, 0)).toBe(0);

    const mappedOrders = decCarried.map((o) => ({
      accountId: o.account_id ?? 'acc-vgen-1',
      clientName: o.client_name,
      product: o.product,
      platform: o.platform,
      status: o.status,
      isDone: o.is_done,
      realValueUSD: o.real_value_usd,
      partialUSD: o.partial_usd,
      boostTipUSD: o.boost_usd,
      paymentMethod: o.payment_method,
    }));

    // Run computeAutoCounter & summarizeAccountOrders on empty 2026-12 Inbox Progress + these 5 carried-over orders
    const autoCounter = computeAutoCounter({
      orders: mappedOrders,
      inboxEntries: [],
      accountId: 'acc-vgen-1',
      accounts: [{ id: 'acc-vgen-1', platform: 'VGen' }],
      fxRate: 17000,
    });
    const summary = summarizeAccountOrders(mappedOrders, 17000, {
      accountId: 'acc-vgen-1',
      accounts: [{ id: 'acc-vgen-1', platform: 'VGen' }],
      inboxEntries: [],
    });

    // Revenue Sync Integrity: Weekly / Monthly / Overview / Leaderboard === $0
    expect(autoCounter.realizedEarnUsd).toBe(0);
    expect(autoCounter.boostUsd).toBe(0);
    expect(summary.weeklyRollupUsd).toBe(0);
    // Work queue & partial amounts tracked accurately
    expect(autoCounter.queueCount).toBe(5);
    expect(autoCounter.queueValueUsd).toBe(1200);
    expect(autoCounter.partialUsd).toBe(250);
  });

  it('preserves exact client_name & item_title (never blank or replaced by Carry-Over 2026-11) through full Supabase snake_case round-trip + UI hydration', () => {
    resetWorkspaceStoreForTest();
    const baseState = readWorkspaceStore();

    const novOrders: CarryOverOrderInput[] = [
      {
        id: '73b1c8a0-b9e8-4272-aebe-f02c1a052d01',
        period_key: '2026-11',
        studio_id: 'clove',
        account_id: 'acc-clove-studio',
        week_number: 2,
        client_name: 'Asagi',
        item_title: 'Character Sheet',
        platform: 'Fiverr',
        payment_method: 'VGen Payments',
        status: 'WIP',
        is_done: false,
        agreed_usd: 150,
        net_real_usd: 120,
        partial_usd: 60,
        boost_tip_usd: 15,
        order_date: '2026-11-10',
        notes: '<!--SW_ORDER_META:{"p":60,"dl":"2026-12-19","t1":"Habib"}-->',
      },
      {
        id: '73b1c8a0-b9e8-4272-aebe-f02c1a052d02',
        period_key: '2026-11',
        studio_id: 'clove',
        account_id: 'acc-clove-studio',
        week_number: 3,
        client_name: 'Vox Akuma',
        item_title: 'Live2D Full Body',
        platform: 'VGen',
        payment_method: 'VGen Payments',
        status: 'Revision',
        is_done: false,
        agreed_usd: 500,
        net_real_usd: 450,
        boost_tip_usd: 25,
        order_date: '2026-11-18',
        notes: null,
      },
    ];

    const carried = buildCarryOverOrderRows(novOrders, '2026-12', []);
    expect(carried).toHaveLength(2);
    expect(carried.map((r) => r.client_name)).toEqual(['Asagi', 'Vox Akuma']);
    expect(carried.map((r) => r.item_title)).toEqual([
      'Character Sheet',
      'Live2D Full Body',
    ]);
    expect(carried.every((r) => !/carry-over/i.test(r.client_name))).toBe(true);
    expect(carried.every((r) => extractCarryOverOriginPeriod(r.notes) === '2026-11')).toBe(true);
    expect(carried.every((r) => r.is_done === false && r.boost_tip_usd === 0)).toBe(true);

    // Map strictly to Supabase public.order_entries snake_case rows and hydrate into UI store
    const dbRows: DbOrderEntryRow[] = carried.map((o) => ({
      id: o.id,
      period_key: o.period_key,
      studio_id: o.studio_id,
      account_id: o.account_id,
      week_number: o.week_number,
      client_name: o.client_name,
      item_title: o.item_title,
      platform: o.platform,
      payment_method: o.payment_method,
      status: o.status,
      agreed_usd: o.agreed_usd,
      net_real_usd: o.net_real_usd,
      boost_tip_usd: o.boost_tip_usd,
      order_date: o.order_date,
      done_date: o.done_date,
      notes: o.notes,
    }));

    const payload: LiveCorePeriodPayload = {
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
      orderEntries: dbRows,
      inboxEntries: [],
    };

    const hydrated = applyCorePeriodPayloadToStore(baseState, payload, {
      period_key: '2026-12',
      label: 'Desember 2026',
      status: 'OPEN',
      fx_rate: 17000,
      locked_at: null,
      locked_by: null,
    });

    const uiOrders = hydrated.orderEntries['Clove'] ?? [];
    expect(uiOrders).toHaveLength(2);
    expect(uiOrders.map((o) => o.clientName)).toEqual(['Asagi', 'Vox Akuma']);
    expect(uiOrders.map((o) => o.product)).toEqual([
      'Character Sheet',
      'Live2D Full Body',
    ]);
    expect(uiOrders[0].talent1).toBe('Habib');
    expect(uiOrders[0].partialUSD).toBe(60);
    expect(uiOrders[0].deadlineDate).toBe('2026-12-19');
    expect(uiOrders[0].isDone).toBe(false);
    expect(uiOrders[0].boostTipUSD).toBe(0);
    expect(extractCarryOverOriginPeriod(uiOrders[0].notes)).toBe('2026-11');
    expect(extractCarryOverOriginPeriod(uiOrders[1].notes)).toBe('2026-11');
  });

  it('treats is_done=null / status!=Done orders and partially-done multi-artist outsources as unfinished, preserving per-artist isPaid, isDone & original briefDate', () => {
    const novOrders: CarryOverOrderInput[] = [
      {
        id: 'ord-null-done',
        period_key: '2026-11',
        studio_id: 'imajiro',
        account_id: 'acc-slot-a-uuid',
        client_name: 'Kira',
        item_title: 'Vtuber Chibi',
        platform: 'Ko-fi',
        status: 'WIP',
        is_done: null,
        agreed_usd: 120,
        net_real_usd: 110,
        order_date: '2026-11-14',
      },
      {
        id: 'ord-completed-status',
        period_key: '2026-11',
        studio_id: 'imajiro',
        account_id: 'acc-slot-a-uuid',
        client_name: 'Sora',
        item_title: 'Finished Banner',
        platform: 'Ko-fi',
        status: 'Completed',
        is_done: null,
        agreed_usd: 80,
        net_real_usd: 75,
        order_date: '2026-11-08',
      },
    ];

    const carriedOrders = buildCarryOverOrderRows(novOrders, '2026-12', []);
    expect(carriedOrders).toHaveLength(1);
    expect(carriedOrders[0].client_name).toBe('Kira');
    expect(carriedOrders[0].is_done).toBe(false);

    // Multi-artist brief where Artist #1 (Mido) is Done + Paid, Artist #2 (Raka) is WIP + Unpaid
    const novOutsources: CarryOverOutsourceInput[] = [
      {
        id: 'out-multi-artist-partial',
        period_key: '2026-11',
        studio_id: 'imajiro',
        project_title: 'Full Model Rig — Lumi',
        real_value_usd: 500,
        max_budget_usd: 150,
        total_deal_usd: 29.41,
        is_done: null,
        freelancers: [
          {
            id: 'slot-1',
            freelancerName: 'Mido',
            roleTag: 'Sketch',
            progress: 'Done',
            isDone: true,
            isPaid: true,
            projectIsDone: false,
            projectIsPaid: false,
            dealFeeIDR: 300_000,
            dealFeeUSD: 17.65,
            accountId: 'acc-slot-a-uuid',
            accountName: 'SlotA / AdminA',
            platform: 'Ko-fi',
            briefDate: '2026-11-20',
            deadline: '2026-12-10',
          },
          {
            id: 'slot-2',
            freelancerName: 'Raka',
            roleTag: 'Rigging',
            progress: 'WIP',
            isDone: false,
            isPaid: false,
            dealFeeIDR: 200_000,
            dealFeeUSD: 11.76,
          },
        ],
      },
    ];

    const carriedOut = buildCarryOverOutsourceRows(novOutsources, '2026-12', []);
    expect(carriedOut).toHaveLength(1);
    // Preserves original November Tgl Lempar (briefDate)
    expect(carriedOut[0].brief_date).toBe('2026-11-20');
    expect(carriedOut[0].freelancers[0].briefDate).toBe('2026-11-20');
    // Preserves individual per-artist isDone & isPaid flags
    expect(carriedOut[0].freelancers[0].isDone).toBe(true);
    expect(carriedOut[0].freelancers[0].isPaid).toBe(true);
    expect(carriedOut[0].freelancers[1].isDone).toBe(false);
    expect(carriedOut[0].freelancers[1].isPaid).toBe(false);
    expect(carriedOut[0].freelancers[0].projectIsDone).toBe(false);
    expect(carriedOut[0].freelancers[0].projectIsPaid).toBe(false);
    expect(carriedOut[0].is_done).toBe(false);
    expect(carriedOut[0].is_paid).toBe(false);
  });

  it('expands studio slug aliases and matches Tier 4 Admin accounts across UUID, slug, and display name in runPeriodCarryOverInSupabase without filtering is_done=false in SQL', async () => {
    expect(expandStudioDbIdsForCarryOver(['project-graviora'])).toEqual(
      expect.arrayContaining(['graviora', 'project-graviora'])
    );
    expect(expandStudioDbIdsForCarryOver(['Synestra'])).toEqual(
      expect.arrayContaining(['synestra'])
    );

    const matcher = buildNormalizedAccountScopeMatcher(
      ['acc-slot-a-uuid', 'acc-slot-b-uuid'],
      [
        { id: 'acc-slot-a-uuid', studio_id: 'imajiro', name: 'SlotA / AdminA' },
        { id: 'acc-slot-b-uuid', studio_id: 'imajiro', name: 'SlotB / AdminA' },
        { id: 'acc-other-uuid', studio_id: 'imajiro', name: 'OtherSlot / Other' },
      ]
    );
    expect(matcher.matchesAccount({ accountId: 'acc-slot-a-uuid' })).toBe(true);
    expect(matcher.matchesAccount({ accountId: 'slota' })).toBe(true);
    expect(matcher.matchesAccount({ accountName: 'SlotA / AdminA' })).toBe(true);
    expect(matcher.matchesAccount({ accountId: 'acc-other-uuid' })).toBe(false);
    expect(
      matcher.resolveCanonicalAccountId({ accountId: 'slota' })
    ).toBe('acc-slot-a-uuid');

    // Mock Supabase Admin client to verify SQL query never filters `.eq('is_done', false)`
    // and successfully carries over unfinished Nov rows for AdminA's accounts
    const eqCalls: Array<[string, string, unknown]> = [];
    const upsertedByTable: Record<string, Record<string, unknown>[]> = {
      order_entries: [],
      outsource_projects: [],
    };

    const mockData: Record<string, Record<string, unknown>[]> = {
      monthly_periods: [{ period_key: '2026-12', status: 'OPEN' }],
      accounts: [
        { id: 'acc-slot-a-uuid', studio_id: 'imajiro', name: 'SlotA / AdminA' },
        { id: 'acc-other-uuid', studio_id: 'imajiro', name: 'OtherAdmin / Budi' },
      ],
      order_entries: [
        {
          id: 'ord-nov-admina-1',
          period_key: '2026-11',
          studio_id: 'imajiro',
          account_id: 'slota', // legacy slug instead of UUID!
          week_number: 2,
          client_name: 'Client AdminA',
          item_title: 'Emote Set',
          platform: 'Ko-fi',
          payment_method: 'Ko-fi',
          status: 'WIP',
          agreed_usd: 100,
          net_real_usd: 95,
          boost_tip_usd: 5,
          order_date: '2026-11-19',
          done_date: null,
          notes: null,
        },
        {
          id: 'ord-nov-other-1',
          period_key: '2026-11',
          studio_id: 'imajiro',
          account_id: 'acc-other-uuid',
          week_number: 2,
          client_name: 'Other Admin Client',
          item_title: 'Should Not Carry',
          platform: 'VGen',
          payment_method: 'VGen Payments',
          status: 'WIP',
          agreed_usd: 200,
          net_real_usd: 180,
          boost_tip_usd: 0,
          order_date: '2026-11-20',
          done_date: null,
          notes: null,
        },
      ],
      outsource_projects: [
        {
          id: 'out-nov-admina-1',
          period_key: '2026-11',
          studio_id: 'imajiro',
          order_id: null,
          project_title: 'Illustration — Client AdminA',
          real_value_usd: 200,
          max_budget_usd: 60,
          total_deal_usd: 30,
          guardrail_status: 'AMAN',
          freelancers: [
            {
              id: 'fl-1',
              freelancerName: 'Mido',
              roleTag: 'Full',
              progress: 'WIP',
              isDone: false,
              isPaid: true,
              projectIsDone: false,
              projectIsPaid: false,
              dealFeeIDR: 300_000,
              dealFeeUSD: 17.65,
              accountName: 'SlotA / AdminA',
              briefDate: '2026-11-18',
            },
          ],
        },
      ],
    };

    const makeBuilder = (table: string) => {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          eqCalls.push([table, col, val]);
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: readonly unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        range() {
          return builder;
        },
        async maybeSingle() {
          const rows = (mockData[table] ?? []).filter((row) =>
            filters.every((fn) => fn(row))
          );
          return { data: rows[0] ?? null, error: null };
        },
        then<TResult>(
          onfulfilled?: ((value: { data: unknown[]; error: null }) => TResult | PromiseLike<TResult>) | null
        ) {
          const rows = (mockData[table] ?? []).filter((row) =>
            filters.every((fn) => fn(row))
          );
          return Promise.resolve({ data: rows, error: null }).then(onfulfilled);
        },
        async upsert(rows: Record<string, unknown>[]) {
          upsertedByTable[table] = [...(upsertedByTable[table] ?? []), ...rows];
          return { error: null };
        },
      };
      return builder;
    };

    const result = await runPeriodCarryOverInSupabase(
      { from: (table: string) => makeBuilder(table) } as never,
      '2026-12',
      {
        studioIds: ['imajiro'],
        accountIds: ['acc-slot-a-uuid'],
      }
    );

    expect(result.ok).toBe(true);
    expect(result.carriedOrdersCount).toBe(1);
    expect(result.carriedOutsourcesCount).toBe(1);
    // Never uses brittle `.eq('is_done', false)` in SQL
    expect(eqCalls.some(([, col]) => col === 'is_done')).toBe(false);
    // Canonicalizes legacy slug `slota` -> `acc-slot-a-uuid` and excludes other admin's rows
    expect(upsertedByTable.order_entries).toHaveLength(1);
    expect(upsertedByTable.order_entries[0].account_id).toBe('acc-slot-a-uuid');
    expect(upsertedByTable.order_entries[0].client_name).toBe('Client AdminA');
    expect(upsertedByTable.outsource_projects).toHaveLength(1);
  });
});
