import { describe, expect, it, vi } from 'vitest';
import {
  buildDefaultWorkspaceStore,
  buildEmptyStudioRecordsForMonth,
  isResetToBaselineAllowed,
  resolveTargetPeriodLockInputs,
  runGuardedResetToBaseline,
  STUDIO_LIST,
  type WorkspaceStoreState,
  type MonthKey,
  type StudioAccount,
  type StudioEquityItem,
  type StudioId,
  type StudioMonthlyRecord,
} from '@/lib/workspace-store';

function makeTestAccount(id: string, name: string, platform = 'VGen'): StudioAccount {
  return {
    id,
    name,
    platform,
    handle: `@${id}`,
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
}
import {
  buildExecutiveUnitsFromStore,
  buildGeneralReportExportPackage,
  buildLeaderboardExportSlides,
  buildMonthlyExportSlides,
  buildSingleStudioDetailSlide,
} from '@/lib/executive-report-engine';
import {
  aggregateRollingRevenueFromSupabaseRows,
  buildStudioRollingMrgSeries,
  getRollingFiveMonthKeys,
  monthLabelToRollingPeriodKey,
  periodKeyToFullLabel,
} from '@/lib/monthly-deck-templates';
import {
  formatPeriodKeyToIndonesianLabel,
  getNextPeriodKey,
  getPreviousPeriodKeyFromKey,
} from '@/lib/period-utils';
import {
  buildMonthlyStudioSnapshotPayload,
  type LiveCorePeriodPayload,
} from '@/lib/supabase/live-sync';

function cloneRecordWithWeeklyTotals(
  base: StudioMonthlyRecord,
  month: MonthKey,
  totalUsdForFirstAccount: number
): StudioMonthlyRecord {
  const firstAcc = base.accounts[0];
  return {
    ...base,
    month,
    accounts: base.accounts.map((acc, idx) => ({
      ...acc,
      w1: idx === 0 && firstAcc ? totalUsdForFirstAccount : 0,
      w2: 0,
      w3: 0,
      w4: 0,
      kpiChecklist: [],
      kpiPillars: undefined,
      payoutStreams: [],
    })),
  };
}

describe('Audit Batch 6 — Sedang #1: Dynamic 2027+ Period Support', () => {
  it('handles 2026-12 <-> 2027-01 rollover & rolling 5-month keys cleanly', () => {
    expect(getNextPeriodKey('2026-12')).toBe('2027-01');
    expect(getPreviousPeriodKeyFromKey('2027-01')).toBe('2026-12');
    expect(formatPeriodKeyToIndonesianLabel('2027-01')).toBe('Januari 2027');
    expect(monthLabelToRollingPeriodKey('Januari 2027')).toBe('2027-01');

    expect(getRollingFiveMonthKeys('2027-01')).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
    ]);
  });

  it('computes dynamic MoM & rolling trend slides for Desember 2026 -> Januari 2027 (no frozen Jul-Okt)', () => {
    const store = buildDefaultWorkspaceStore();
    const oct = {
      ...store.records['Oktober 2026'],
      Synestra: {
        ...store.records['Oktober 2026'].Synestra,
        accounts: [makeTestAccount('acc-syn-1', 'Synestra Studio', 'VGen')],
      },
    };
    const desRecords = buildEmptyStudioRecordsForMonth(oct, 'Desember 2026');
    const janRecords = buildEmptyStudioRecordsForMonth(oct, 'Januari 2027');

    desRecords.Synestra = cloneRecordWithWeeklyTotals(
      desRecords.Synestra,
      'Desember 2026',
      4000
    );
    janRecords.Synestra = cloneRecordWithWeeklyTotals(
      janRecords.Synestra,
      'Januari 2027',
      5000
    );

    const records: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>> = {
      ...store.records,
      'Desember 2026': desRecords,
      'Januari 2027': janRecords,
    };

    const units = buildExecutiveUnitsFromStore({
      studioIds: ['Synestra'],
      records,
      activeMonth: 'Januari 2027',
      fxRate: 17000,
    });

    expect(units).toHaveLength(1);
    expect(units[0]?.prevMonthUsd).toBe(4000);
    expect(units[0]?.activeMonthUsd).toBe(5000);
    expect(units[0]?.rollingTrend?.map((t) => t.periodKey)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
    ]);

    const detailSlide = buildSingleStudioDetailSlide(units[0]!, 'Januari 2027');
    expect(detailSlide.studioDetailData?.trend.map((t) => t.label)).toEqual([
      'Sep',
      'Okt',
      'Nov',
      'Des',
      'Jan',
    ]);
    expect(detailSlide.studioDetailData?.trend[3]?.value).toBe(4000);
    expect(detailSlide.studioDetailData?.trend[4]).toMatchObject({
      label: 'Jan',
      value: 5000,
      highlight: true,
    });

    const pkg = buildGeneralReportExportPackage({
      selectedModules: ['cover_global', 'omset_rekap'],
      units,
      activeMonth: 'Januari 2027',
      fxRate: 17000,
      viewerName: 'Tester',
      viewerRole: 'Super Admin',
    });

    const overviewSlide = pkg.slides.find((s) => s.id === 'overview-page');
    const omzetCard = overviewSlide?.overviewData?.topCards[0];
    expect(omzetCard?.badge).toBe('+25.0% vs bulan lalu');
    expect(omzetCard?.sparkBars?.map((b) => b.label)).toEqual([
      'Sep',
      'Okt',
      'Nov',
      'Des',
      'Jan',
    ]);
    expect(omzetCard?.sparkBars?.[4]?.highlight).toBe(true);

    const monthlySlides = buildMonthlyExportSlides({
      studioId: 'Synestra',
      activeMonth: 'Januari 2027',
      fxRate: 17000,
      record: janRecords.Synestra,
      monthlyTrend: (units[0]?.rollingTrend ?? []).map((t) => ({
        label: t.label,
        usd: t.usd,
      })),
      totalUsd: 5000,
      totalEquityIdr: 0,
    });
    expect(monthlySlides[0]?.title).toContain('Sep–Jan');
    expect(monthlySlides[0]?.title).not.toContain('Jul–Okt');

    const leaderboardSlides = buildLeaderboardExportSlides({
      periodLabel: 'Januari 2027',
      fxRate: 17000,
      standings: [
        {
          studioId: 'Synestra',
          coordinator: 'Aqila Nofal Aflakhi',
          w1Usd: 5000,
          w2Usd: 0,
          w3Usd: 0,
          w4Usd: 0,
          periodRevenueUsd: 5000,
          periodRevenueIdr: 85_000_000,
          platforms: ['VGen'],
        },
      ],
      topAccountName: 'Synestra',
      topAccountUsd: 5000,
    });
    expect(leaderboardSlides[1]?.badge).toContain('OKT–JAN');
    expect(leaderboardSlides[1]?.badge).not.toContain('JUL–OKT');
  });
});

describe('Audit Batch 6 — Sedang #2: Snapshot Key Parity & Target-Period Equity Locking', () => {
  it('writes BOTH totalOmzetUsd and totalUsd and resolves non-zero MRG across all snapshot key variants', () => {
    const built = buildMonthlyStudioSnapshotPayload({
      periodKey: '2026-12',
      dbStudioId: 'synestra',
      fxRate: 17000,
      studioInput: {
        studioSlug: 'synestra',
        studioName: 'Synestra',
        accounts: [
          {
            id: 'acc-synestra',
            name: 'Synestra Studio',
            platform: 'VGen',
            w1: 2100,
            w2: 1900,
            w3: 2500,
            w4: 3000,
          },
        ],
        expenseGroups: [],
        verifiedNetEquityIDR: 120_000_000,
        cpm: 18.4,
      },
      lockedAt: '2026-12-31T17:00:00.000Z',
    });

    expect(built.payload.totalOmzetUsd).toBe(9500);
    expect(built.payload.totalUsd).toBe(9500);
    expect(Array.isArray(built.payload.accounts)).toBe(true);

    // Reader must resolve non-zero USD regardless of whether legacy row has ONLY totalOmzetUsd,
    // ONLY totalUsd, or both keys + accounts.
    const liveRevenue = aggregateRollingRevenueFromSupabaseRows({
      weeklyReports: [],
      monthlySnapshots: [
        {
          period_key: '2026-11',
          studio_id: 'synestra',
          snapshot_data: { totalOmzetUsd: 8400 },
        },
        {
          period_key: '2026-12',
          studio_id: 'synestra',
          snapshot_data: { totalUsd: 9500 },
        },
        {
          period_key: '2027-01',
          studio_id: 'graviora',
          snapshot_data: built.payload,
        },
      ],
    });

    expect(liveRevenue['2026-11']?.synestra).toBe(8400);
    expect(liveRevenue['2026-12']?.synestra).toBe(9500);
    expect(liveRevenue['2027-01']?.graviora).toBe(9500);

    const series = buildStudioRollingMrgSeries({
      studioSlug: 'synestra',
      studioId: 'Synestra',
      activePeriodKey: '2027-01',
      activeMonthUsd: 10000,
      liveRevenueByPeriodAndStudio: liveRevenue,
    });
    expect(series.points.find((p) => p.periodKey === '2026-11')?.val).toBe(8400);
    expect(series.points.find((p) => p.periodKey === '2026-12')?.val).toBe(9500);
    expect(series.momDelta?.pct).toBe(5);
  });

  it('locks a non-active target period (2026-11) using 2026-11 own equity & revenue, NEVER activePeriodKey (2026-12)', async () => {
    const baseStoreRaw = buildDefaultWorkspaceStore();
    const synDefaultAcc = makeTestAccount('acc-syn-default-1', 'Synestra Default', 'VGen');
    const octWithAcc = {
      ...baseStoreRaw.records['Oktober 2026'],
      Synestra: {
        ...baseStoreRaw.records['Oktober 2026'].Synestra,
        accounts: [synDefaultAcc],
      },
    };
    const novWithAcc = {
      ...baseStoreRaw.records['November 2026'],
      Synestra: {
        ...baseStoreRaw.records['November 2026'].Synestra,
        accounts: [synDefaultAcc],
      },
    };
    const baseStore: WorkspaceStoreState = {
      ...baseStoreRaw,
      records: {
        ...baseStoreRaw.records,
        'Oktober 2026': octWithAcc,
        'November 2026': novWithAcc,
      },
    };
    const desRecords = buildEmptyStudioRecordsForMonth(
      baseStore.records['Oktober 2026'],
      'Desember 2026'
    );
    desRecords.Synestra = cloneRecordWithWeeklyTotals(
      desRecords.Synestra,
      'Desember 2026',
      9999
    );

    const decEquitySynestra: StudioEquityItem[] = [
      {
        id: 'eq-dec-only',
        category: 'bank',
        institutionName: 'BCA Desember',
        amountIDR: 777_000_000,
        proofImageUrl: 'https://cdn.example.com/dec-proof.png',
        isVerified: true,
        updatedAt: '2026-12-01',
      },
    ];

    const currentState: WorkspaceStoreState = {
      ...baseStore,
      activeMonth: 'Desember 2026',
      records: {
        ...baseStore.records,
        'Desember 2026': desRecords,
      },
      equityItemsByStudio: {
        ...baseStore.equityItemsByStudio,
        Synestra: decEquitySynestra,
      },
    };

    const synNovAccount = baseStore.records['Oktober 2026'].Synestra.accounts[0]!;
    const fetchCorePeriod = vi.fn(
      async (periodKey: string): Promise<LiveCorePeriodPayload | null> => {
        expect(periodKey).toBe('2026-11');
        return {
          periodKey: '2026-11',
          snapshots: [],
          weeklyReports: [
            {
              id: 'wr-nov-syn',
              period_key: '2026-11',
              studio_id: 'synestra',
              account_id: synNovAccount.id,
              week_1_usd: 1200,
              week_2_usd: 1300,
              week_3_usd: 0,
              week_4_usd: 0,
              notes: null,
            },
          ],
          ffItems: [],
          equityRecords: [
            {
              id: 'eq-nov-syn',
              period_key: '2026-11',
              studio_id: 'synestra',
              record_type: 'bank',
              platform_or_bank: 'BCA November',
              account_number: '1234',
              amount_idr: 150_000_000,
              amount_usd: 0,
              proof_url: 'https://cdn.example.com/nov-proof.png',
              is_verified: true,
              notes: null,
              updated_at: '2026-11-30T10:00:00Z',
            },
          ],
          inboxEntries: [],
          orderEntries: [],
        };
      }
    );

    const { studioInputs } = await resolveTargetPeriodLockInputs({
      periodKey: '2026-11',
      targetStatus: 'LOCKED',
      currentState,
      activePeriodKey: '2026-12',
      targetPeriodRow: {
        period_key: '2026-11',
        label: 'November 2026',
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      },
      coreCache: new Map(),
      equityCache: new Map(),
      fetchCorePeriod,
    });

    expect(fetchCorePeriod).toHaveBeenCalledTimes(1);
    const synInput = studioInputs.find((s) => s.studioName === 'Synestra');
    expect(synInput?.verifiedNetEquityIDR).toBe(150_000_000);
    expect(synInput?.accounts[0]?.w1).toBe(1200);
    expect(synInput?.accounts[0]?.w2).toBe(1300);
  });

  it('prefers live order_entries rollup over stale weekly_reports when locking a non-active OPEN target period that has daily orders', async () => {
    const baseStoreRaw = buildDefaultWorkspaceStore();
    const synAccFixed = makeTestAccount('acc-syn-default-1', 'Synestra Default', 'VGen');
    const baseStore: WorkspaceStoreState = {
      ...baseStoreRaw,
      records: {
        ...baseStoreRaw.records,
        'Oktober 2026': {
          ...baseStoreRaw.records['Oktober 2026'],
          Synestra: {
            ...baseStoreRaw.records['Oktober 2026'].Synestra,
            accounts: [synAccFixed],
          },
        },
        'November 2026': {
          ...baseStoreRaw.records['November 2026'],
          Synestra: {
            ...baseStoreRaw.records['November 2026'].Synestra,
            accounts: [synAccFixed],
          },
        },
      },
    };
    const synAcc = synAccFixed;
    const currentState: WorkspaceStoreState = {
      ...baseStore,
      activeMonth: 'Desember 2026',
    };

    const fetchCorePeriod = vi.fn(
      async (): Promise<LiveCorePeriodPayload | null> => ({
        periodKey: '2026-11',
        snapshots: [],
        weeklyReports: [
          {
            id: 'wr-nov-stale',
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: synAcc.id,
            week_1_usd: 9999,
            week_2_usd: 0,
            week_3_usd: 0,
            week_4_usd: 0,
            notes: null,
          },
        ],
        ffItems: [],
        equityRecords: [
          {
            id: 'eq-nov-live',
            period_key: '2026-11',
            studio_id: 'synestra',
            record_type: 'bank',
            platform_or_bank: 'BCA Nov',
            account_number: null,
            amount_idr: 88_000_000,
            amount_usd: 0,
            proof_url: 'https://cdn.example.com/nov-live.png',
            is_verified: true,
            notes: null,
            updated_at: '2026-11-30T10:00:00Z',
          },
        ],
        inboxEntries: [
          {
            id: 'inb-nov-1',
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: synAcc.id,
            week_number: 2,
            entry_date: '2026-11-10',
            client_name: 'Client Nov',
            platform: String(synAcc.platform),
            inquiry_status: 'Place Order',
            agreed_usd: 500,
            notes: 'Illustration (VGen Payments)',
            created_at: '2026-11-10T10:00:00Z',
          },
        ],
        orderEntries: [
          {
            id: 'ord-nov-1',
            period_key: '2026-11',
            studio_id: 'synestra',
            account_id: synAcc.id,
            week_number: 2,
            client_name: 'Client Nov',
            item_title: 'Illustration',
            platform: String(synAcc.platform),
            payment_method: 'VGen Payments',
            status: 'Done',
            agreed_usd: 500,
            net_real_usd: 450,
            boost_tip_usd: 0,
            order_date: '2026-11-10',
            done_date: '2026-11-12',
            notes: null,
          },
        ],
      })
    );

    const { studioInputs } = await resolveTargetPeriodLockInputs({
      periodKey: '2026-11',
      targetStatus: 'LOCKED',
      currentState,
      activePeriodKey: '2026-12',
      targetPeriodRow: {
        period_key: '2026-11',
        label: 'November 2026',
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      },
      coreCache: new Map(),
      equityCache: new Map(),
      fetchCorePeriod,
    });

    const synInput = studioInputs.find((s) => s.studioName === 'Synestra');
    expect(synInput?.verifiedNetEquityIDR).toBe(88_000_000);
    expect(synInput?.accounts[0]?.w1).toBe(0);
    expect(synInput?.accounts[0]?.w2).toBe(450);
  });
});

describe('Audit Batch 6 — Sedang #3: Stop October Seed Leaks & Guard resetToBaseline', () => {
  it('initializes new periods (Desember 2026, Januari 2027) with clean zeroed weeks, empty kpiChecklist, and empty payoutStreams across all 4 studios', () => {
    const store = buildDefaultWorkspaceStore();
    const oct = store.records['Oktober 2026'];

    for (const monthLabel of ['Desember 2026', 'Januari 2027'] as MonthKey[]) {
      const emptyMonth = buildEmptyStudioRecordsForMonth(oct, monthLabel);
      for (const studioId of STUDIO_LIST) {
        const rec = emptyMonth[studioId];
        expect(rec.notes).toEqual([]);
        expect(rec.equity).toEqual({
          aset_tertahan: 0,
          kas_bank: 0,
          dana_pengaman: 0,
          piutang: 0,
          hutang: 0,
        });
        for (const grp of rec.expenseGroups) {
          expect(grp.items).toEqual([]);
        }
        for (const acc of rec.accounts) {
          expect(acc.w1).toBe(0);
          expect(acc.w2).toBe(0);
          expect(acc.w3).toBe(0);
          expect(acc.w4).toBe(0);
          expect(acc.nominalIdrOverride).toBeUndefined();
          expect(acc.kpiChecklist).toEqual([]);
          expect(acc.kpiPillars).toBeUndefined();
          expect(acc.payoutStreams).toEqual([]);
        }
      }
    }

    expect(periodKeyToFullLabel('2027-01')).toBe('Januari 2027');
  });

  it('blocks resetToBaseline in production and permits it in non-production', () => {
    expect(isResetToBaselineAllowed('production')).toBe(false);
    expect(isResetToBaselineAllowed('development')).toBe(true);
    expect(isResetToBaselineAllowed('test')).toBe(true);

    const onReset = vi.fn();
    expect(runGuardedResetToBaseline(onReset, 'production')).toBe(false);
    expect(onReset).not.toHaveBeenCalled();

    expect(runGuardedResetToBaseline(onReset, 'development')).toBe(true);
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
