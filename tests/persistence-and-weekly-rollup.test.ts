import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  type InboxProgressEntry,
  type StudioAccount,
} from '@/lib/workspace-store';
import {
  decodeInboxNotesMeta,
  decodeWeeklyNotesMeta,
  encodeWeeklyNotesWithMeta,
  resolveExplicitInboxWeek,
} from '@/lib/persistence-meta';
import {
  formatSupabaseErrorMessage,
  liveDbRowBuilders,
  type DbInboxEntryRow,
  type DbWeeklyReportRow,
  type LiveCorePeriodPayload,
} from '@/lib/supabase/live-sync';

const PERIOD_KEY = '2026-11';
const MONTH_LABEL = 'November 2026' as const;

describe('Persistence & Weekly Rollup Regression Suite', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTest({ periodKey: PERIOD_KEY });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: '11111111-1111-4111-8111-1111111111aa',
        name: 'SynVGen',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
  });

  it('preserves explicit W1–W4 Inbox weeks across DB serialization + hydration (native & pre-migration fallback) and rolls up into 4 separate bars (never merged into W4)', () => {
    const baseState = readWorkspaceStore();
    const synRecord = baseState.records[MONTH_LABEL]['Synestra'];
    const vgenAcc =
      synRecord.accounts.find((a) => a.platform === 'VGen') ??
      synRecord.accounts[0];
    expect(vgenAcc).toBeDefined();

    // All 4 entries have date & created_at on 2026-11-30 (day 30 -> would collapse to W4 if date-derived!)
    const inboxEntries: InboxProgressEntry[] = [
      {
        id: '11111111-1111-4111-8111-111111111101',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 1,
        date: '2026-11-30',
        clientName: 'Client W1',
        product: 'Chibi Pack',
        agreedValueUSD: 100,
        realValueUSD: 90,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: '11111111-1111-4111-8111-111111111102',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 2,
        date: '2026-11-30',
        clientName: 'Client W2',
        product: 'PNGTuber',
        agreedValueUSD: 200,
        realValueUSD: 180,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: '11111111-1111-4111-8111-111111111103',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 3,
        date: '2026-11-30',
        clientName: 'Client W3',
        product: 'Emotes',
        agreedValueUSD: 300,
        realValueUSD: 270,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: '11111111-1111-4111-8111-111111111104',
        studioId: 'Synestra',
        accountId: vgenAcc.id,
        week: 4,
        date: '2026-11-30',
        clientName: 'Client W4',
        product: 'Live2D Model',
        agreedValueUSD: 400,
        realValueUSD: 360,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
    ];

    const knownDbAccountIds = new Set(synRecord.accounts.map((a) => a.id));
    const accountPlatforms = new Map(
      synRecord.accounts.map((a) => [a.id, a.platform])
    );

    const builtRows = liveDbRowBuilders.buildInboxRows({
      periodKey: PERIOD_KEY,
      dbStudioId: 'synestra',
      inbox: inboxEntries,
      accountPlatforms,
      knownDbAccountIds,
    }) as DbInboxEntryRow[];

    expect(builtRows).toHaveLength(4);
    expect(builtRows.map((r) => r.week_number)).toEqual([1, 2, 3, 4]);
    expect(builtRows.map((r) => r.entry_date)).toEqual([
      '2026-11-30',
      '2026-11-30',
      '2026-11-30',
      '2026-11-30',
    ]);

    // Verify metadata tag is cleanly decoded back to product + paymentMethod + explicit week
    const decodedW1 = decodeInboxNotesMeta(builtRows[0].notes);
    expect(decodedW1.week).toBe(1);
    expect(decodedW1.date).toBe('2026-11-30');
    expect(decodedW1.product).toBe('Chibi Pack');
    expect(decodedW1.paymentMethod).toBe('VGen Payments');

    // (a) Native schema hydration path (DB returns week_number + entry_date + created_at = Nov 30)
    const nativeDbRows: DbInboxEntryRow[] = builtRows.map((row) => ({
      ...row,
      created_at: '2026-11-30T15:30:00.000Z',
    }));

    const nativePayload: LiveCorePeriodPayload = {
      periodKey: PERIOD_KEY,
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
      orderEntries: [],
      inboxEntries: nativeDbRows,
    };

    const hydratedNative = applyCorePeriodPayloadToStore(
      baseState,
      nativePayload,
      {
        period_key: PERIOD_KEY,
        label: MONTH_LABEL,
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    const hydratedNativeInboxes =
      hydratedNative.inboxEntries['Synestra'] ?? [];
    expect(hydratedNativeInboxes.map((e) => e.week)).toEqual([1, 2, 3, 4]);
    expect(hydratedNativeInboxes.map((e) => e.product)).toEqual([
      'Chibi Pack',
      'PNGTuber',
      'Emotes',
      'Live2D Model',
    ]);

    const nativeAcc = hydratedNative.records[MONTH_LABEL][
      'Synestra'
    ].accounts.find((a) => a.id === vgenAcc.id)!;
    expect(nativeAcc.w1).toBe(90);
    expect(nativeAcc.w2).toBe(180);
    expect(nativeAcc.w3).toBe(270);
    expect(nativeAcc.w4).toBe(360);

    // (b) Pre-migration fallback path (DB lacks week_number & entry_date columns; created_at is Nov 30)
    const fallbackDbRows: DbInboxEntryRow[] = builtRows.map((row) => {
      const copy: DbInboxEntryRow = {
        ...row,
        created_at: '2026-11-30T15:30:00.000Z',
      };
      delete copy.week_number;
      delete copy.entry_date;
      return copy;
    });

    const fallbackPayload: LiveCorePeriodPayload = {
      ...nativePayload,
      inboxEntries: fallbackDbRows,
    };

    const hydratedFallback = applyCorePeriodPayloadToStore(
      baseState,
      fallbackPayload,
      {
        period_key: PERIOD_KEY,
        label: MONTH_LABEL,
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    const hydratedFallbackInboxes =
      hydratedFallback.inboxEntries['Synestra'] ?? [];
    expect(hydratedFallbackInboxes.map((e) => e.week)).toEqual([1, 2, 3, 4]);
    expect(hydratedFallbackInboxes.map((e) => e.date)).toEqual([
      '2026-11-30',
      '2026-11-30',
      '2026-11-30',
      '2026-11-30',
    ]);

    const fallbackAcc = hydratedFallback.records[MONTH_LABEL][
      'Synestra'
    ].accounts.find((a) => a.id === vgenAcc.id)!;
    expect(fallbackAcc.w1).toBe(90);
    expect(fallbackAcc.w2).toBe(180);
    expect(fallbackAcc.w3).toBe(270);
    expect(fallbackAcc.w4).toBe(360);

    // Explicit week resolver must NEVER override explicit W1 with Nov 30 date
    expect(
      resolveExplicitInboxWeek({
        weekNumber: 1,
        metaWeek: 1,
        entryDate: '2026-11-30',
        createdAt: '2026-11-30T15:30:00.000Z',
      })
    ).toBe(1);
  });

  it('round-trips per-account Weekly Report adminNotes, kpiChecklist, last7Days, and ordersDetail cleanly and never wipes them in syncOrderAndInboxToStudioRecord', () => {
    const baseState = readWorkspaceStore();
    const synRecord = baseState.records[MONTH_LABEL]['Synestra'];
    const targetAcc =
      synRecord.accounts.find((a) => a.platform === 'VGen') ??
      synRecord.accounts[0];

    const enrichedAccount: StudioAccount = {
      ...targetAcc,
      w1: 120,
      w2: 240,
      w3: 360,
      w4: 480,
      ordersDetail: {
        inProgress: 4,
        inRevision: 1,
        delivered: 7,
        realEarnUsdOverride: null,
        queueCount: 3,
        potentialEarnUsd: 650,
        activeOrderItems: [
          { id: 'slot-1', count: 2, label: 'Halfbody Live2D' },
          { id: 'slot-2', count: 2, label: 'Chibi Emote Pack' },
        ],
      },
      last7Days: {
        newChatCount: 19,
        newChatNotes: '5 warm leads dari Twitter/X promo',
        newOrderCount: 3,
        newOrderItems: ['Client A ($180)', 'Client B ($220)'],
        newPaymentCount: 2,
        newPaymentItems: ['DP 50% Client A', 'Full Pay Client B'],
        completedCount: 5,
        completedEarnUsd: 920,
        completedTipUsd: 45,
        adminNotes: [
          'Follow up client US jam 21:00 WIB',
          'Update showcase portofolio VGen minggu ini',
        ],
      },
      kpiChecklist: [
        {
          id: 'kpi-1',
          category: 'Marketing',
          title: 'Upload 3 reel proses rigging',
          targetMetric: '3 Reels / minggu',
          completed: true,
        },
        {
          id: 'kpi-2',
          category: 'Produksi',
          title: 'Zero revisi telat deadline',
          targetMetric: '100% On-Time',
          completed: false,
        },
      ],
    };

    const updatedRecord = {
      ...synRecord,
      accounts: synRecord.accounts.map((a) =>
        a.id === targetAcc.id ? enrichedAccount : a
      ),
    };

    const knownDbAccountIds = new Set(updatedRecord.accounts.map((a) => a.id));

    const weeklyRows = liveDbRowBuilders.buildWeeklyReportRows({
      periodKey: PERIOD_KEY,
      dbStudioId: 'synestra',
      accounts: updatedRecord.accounts,
      knownDbAccountIds,
    }) as unknown as DbWeeklyReportRow[];

    const builtTargetRow = weeklyRows.find(
      (r) => r.notes === enrichedAccount.name
    );
    expect(builtTargetRow).toBeDefined();
    expect(builtTargetRow?.notes).toBe(enrichedAccount.name);
    expect(builtTargetRow?.meta).toBeDefined();

    // (a) Native meta jsonb hydration
    const nativePayload: LiveCorePeriodPayload = {
      periodKey: PERIOD_KEY,
      snapshots: [],
      weeklyReports: weeklyRows,
      ffItems: [],
      equityRecords: [],
      orderEntries: [],
      inboxEntries: [],
    };

    const hydratedNative = applyCorePeriodPayloadToStore(
      baseState,
      nativePayload,
      {
        period_key: PERIOD_KEY,
        label: MONTH_LABEL,
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    const restoredNative = hydratedNative.records[MONTH_LABEL][
      'Synestra'
    ].accounts.find((a) => a.id === targetAcc.id)!;

    expect(restoredNative.last7Days.adminNotes).toEqual(
      enrichedAccount.last7Days.adminNotes
    );
    expect(restoredNative.last7Days.newChatNotes).toBe(
      '5 warm leads dari Twitter/X promo'
    );
    expect(restoredNative.last7Days.newOrderItems).toEqual([
      'Client A ($180)',
      'Client B ($220)',
    ]);
    expect(restoredNative.last7Days.newPaymentItems).toEqual([
      'DP 50% Client A',
      'Full Pay Client B',
    ]);
    expect(restoredNative.kpiChecklist).toEqual(enrichedAccount.kpiChecklist);
    expect(restoredNative.ordersDetail.activeOrderItems).toEqual(
      enrichedAccount.ordersDetail.activeOrderItems
    );
    expect(restoredNative.ordersDetail.potentialEarnUsd).toBe(650);

    // (b) Pre-migration fallback where `meta` column does not exist yet and payload is embedded in `notes`
    const fallbackRows: DbWeeklyReportRow[] = weeklyRows.map((row) => {
      const next: DbWeeklyReportRow = {
        ...row,
        notes: encodeWeeklyNotesWithMeta(
          row.notes ?? '',
          row.meta as Parameters<typeof encodeWeeklyNotesWithMeta>[1]
        ),
      };
      delete next.meta;
      return next;
    });

    const decodedMeta = decodeWeeklyNotesMeta(
      fallbackRows.find((r) =>
        (r.notes ?? '').startsWith(enrichedAccount.name)
      )?.notes
    );
    expect(decodedMeta.accountLabel).toBe(enrichedAccount.name);
    expect(decodedMeta.meta?.last7Days?.adminNotes).toEqual(
      enrichedAccount.last7Days.adminNotes
    );

    const hydratedFallback = applyCorePeriodPayloadToStore(
      baseState,
      { ...nativePayload, weeklyReports: fallbackRows },
      {
        period_key: PERIOD_KEY,
        label: MONTH_LABEL,
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    const restoredFallback = hydratedFallback.records[MONTH_LABEL][
      'Synestra'
    ].accounts.find((a) => a.id === targetAcc.id)!;

    expect(restoredFallback.last7Days.adminNotes).toEqual(
      enrichedAccount.last7Days.adminNotes
    );
    expect(restoredFallback.kpiChecklist).toEqual(enrichedAccount.kpiChecklist);
    expect(restoredFallback.ordersDetail.activeOrderItems).toEqual(
      enrichedAccount.ordersDetail.activeOrderItems
    );

    // (c) Recomputing W1–W4 via syncOrderAndInboxToStudioRecord MUST NEVER wipe adminNotes, kpiChecklist, or manual 7-day/order detail fields!
    const afterRollup = syncOrderAndInboxToStudioRecord(
      hydratedNative.records[MONTH_LABEL]['Synestra'],
      [],
      [
        {
          id: '22222222-2222-4222-8222-222222222201',
          studioId: 'Synestra',
          accountId: targetAcc.id,
          week: 2,
          date: '2026-11-30',
          clientName: 'Rollup Client',
          product: 'Sketch',
          agreedValueUSD: 175,
          realValueUSD: 157.5,
          status: 'Place Order',
          paymentMethod: 'VGen Payments',
        },
      ]
    );

    const rolledAcc = afterRollup.accounts.find((a) => a.id === targetAcc.id)!;
    expect(rolledAcc.w1).toBe(0);
    expect(rolledAcc.w2).toBe(157.5);
    expect(rolledAcc.w3).toBe(0);
    expect(rolledAcc.w4).toBe(0);
    expect(rolledAcc.last7Days.adminNotes).toEqual(
      enrichedAccount.last7Days.adminNotes
    );
    expect(rolledAcc.last7Days.newChatNotes).toBe(
      '5 warm leads dari Twitter/X promo'
    );
    expect(rolledAcc.last7Days.newOrderItems).toEqual([
      'Client A ($180)',
      'Client B ($220)',
    ]);
    expect(rolledAcc.last7Days.newPaymentItems).toEqual([
      'DP 50% Client A',
      'Full Pay Client B',
    ]);
    expect(rolledAcc.kpiChecklist).toEqual(enrichedAccount.kpiChecklist);
    expect(rolledAcc.ordersDetail.activeOrderItems).toEqual(
      enrichedAccount.ordersDetail.activeOrderItems
    );
  });

  it('preserves [table] prefix and Postgres details in formatSupabaseErrorMessage for visible save failure banners', () => {
    const rlsMsg = formatSupabaseErrorMessage(
      new Error(
        '[weekly_reports] new row violates row-level security policy for table "weekly_reports"'
      )
    );
    expect(rlsMsg).toContain('[weekly_reports]');
    expect(rlsMsg).toContain('kebijakan RBAC / RLS');

    const colMsg = formatSupabaseErrorMessage(
      new Error('[inbox_entries] column "week_number" does not exist')
    );
    expect(colMsg).toContain('[inbox_entries]');
    expect(colMsg).toContain('week_number');
  });
});
