import { describe, expect, it } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  buildDefaultWorkspaceStore,
  canViewerAccessRoute,
  computeAccountOrderCounter,
  ensureMonthRecordsBucket,
  getStoreMutationStateForTest,
  getStudioMonthlyUsd,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  resolveHydratedAccountId,
  shouldApplyPostAwaitServerPayload,
  STUDIO_LIST,
  syncStudioAccountsFromApiDirect,
  UNMATCHED_ACCOUNT_ID,
  writeWorkspaceStore,
  type StudioMonthlyRecord,
} from '@/lib/workspace-store';
import {
  expandCanonicalStudioDbAliases,
  normalizeCanonicalStudioSlug,
} from '@/lib/rbac-scope';
import type {
  DbMonthlyPeriodRow,
  LiveCorePeriodPayload,
} from '@/lib/supabase/live-sync';

function buildOpenDecPeriodRow(): DbMonthlyPeriodRow {
  return {
    period_key: '2026-12',
    label: 'Desember 2026',
    status: 'OPEN',
    fx_rate: 16800,
    locked_at: null,
    locked_by: null,
  };
}

describe('Emergency Hotfix — FF, Renstra Dec 2026, Sync & Parity', () => {
  it('1. BUG 1: preserves FF route parity (/dashboard/finance & /forecasting), Santer studio slugs, and 4-unit buckets', () => {
    const tier2Viewer = {
      id: 'u-t2',
      name: 'Manajemen Unit',
      email: 'manajemen@santer.local',
      roles: ['Kepala Unit' as const],
      role: 'Kepala Unit' as const,
      isCustomTier: 2 as const,
      allowedStudios: ['clove' as const],
    };
    const tier3Viewer = {
      id: 'u-t3',
      name: 'Koordinator Clove',
      email: 'ibnu@santer.local',
      roles: ['Koordinator' as const],
      role: 'Koordinator' as const,
      isCustomTier: 3 as const,
      allowedStudios: ['clove' as const],
    };

    expect(canViewerAccessRoute(tier2Viewer, '/dashboard/finance')).toBe(true);
    expect(canViewerAccessRoute(tier2Viewer, '/dashboard/finance/forecasting')).toBe(
      true
    );
    expect(canViewerAccessRoute(tier3Viewer, '/dashboard/finance')).toBe(true);
    expect(canViewerAccessRoute(tier3Viewer, '/dashboard/finance/forecasting')).toBe(
      true
    );

    expect(normalizeCanonicalStudioSlug('synestra')).toBe('synestra');
    expect(normalizeCanonicalStudioSlug('synestra-studio')).toBe('synestra');
    expect(normalizeCanonicalStudioSlug('imajiro')).toBe('imajiro');
    expect(normalizeCanonicalStudioSlug('project-graviora')).toBe('graviora');
    expect(expandCanonicalStudioDbAliases('synestra')).toEqual(['synestra']);
    expect(expandCanonicalStudioDbAliases('graviora')).toEqual(['graviora']);

    const seed = buildDefaultWorkspaceStore();
    const partialBucket = {
      Synestra: seed.records['Oktober 2026'].Synestra,
    } as Record<(typeof STUDIO_LIST)[number], StudioMonthlyRecord>;
    const repaired = ensureMonthRecordsBucket(
      {
        ...seed.records,
        'Desember 2026': partialBucket,
      },
      'Desember 2026'
    );

    expect(STUDIO_LIST).toHaveLength(4);
    for (const studioId of STUDIO_LIST) {
      expect(repaired[studioId]).toBeDefined();
      expect(Array.isArray(repaired[studioId].accounts)).toBe(true);
    }
  });

  it('2. BUG 2: keeps Desember 2026 active with 4 Santer units and ensures UI-only navigation never bumps storeMutationSeq', () => {
    const state = resetWorkspaceStoreForTest({ periodKey: '2026-12' });

    expect(state.activeMonth).toBe('Desember 2026');
    expect(state.records['Desember 2026']).toBeDefined();
    for (const studioId of STUDIO_LIST) {
      expect(state.records['Desember 2026'][studioId]).toBeDefined();
      expect(Array.isArray(state.records['Desember 2026'][studioId].accounts)).toBe(
        true
      );
    }

    const beforeSeq = getStoreMutationStateForTest().storeMutationSeq;
    writeWorkspaceStore(
      (prev) => ({
        ...prev,
        activeStudio: 'Imajiro',
        activeStudioId: 'imajiro',
      }),
      { isSystemHydration: true }
    );

    const afterMutation = getStoreMutationStateForTest();
    expect(readWorkspaceStore().activeStudio).toBe('Imajiro');
    expect(afterMutation.storeMutationSeq).toBe(beforeSeq);
    expect(afterMutation.dirtySlices).toEqual([]);
    expect(afterMutation.hasPendingRollback).toBe(false);

    expect(
      shouldApplyPostAwaitServerPayload({
        seqBefore: beforeSeq,
        seqAfter: afterMutation.storeMutationSeq,
        periodBefore: '2026-12',
        periodAfter: '2026-12',
        switchSeqBefore: 0,
        switchSeqAfter: 0,
        hasPendingRollback: afterMutation.hasPendingRollback,
      })
    ).toBe(true);
  });

  it('3A. BUG 3: ensures zero stale October 2026 demo seed leaks across default, 2026-12, and 2026-10 stores', () => {
    const defaultStore = buildDefaultWorkspaceStore();
    for (const studioId of STUDIO_LIST) {
      expect(defaultStore.inboxEntries[studioId]).toEqual([]);
      expect(defaultStore.orderEntries[studioId]).toEqual([]);
      expect(defaultStore.outsourceEntries[studioId]).toEqual([]);
      expect(defaultStore.equityItemsByStudio[studioId]).toEqual([]);
    }

    const decStore = resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    for (const studioId of STUDIO_LIST) {
      expect(decStore.inboxEntries[studioId]).toEqual([]);
      expect(decStore.orderEntries[studioId]).toEqual([]);
      expect(decStore.outsourceEntries[studioId]).toEqual([]);
      expect(decStore.equityItemsByStudio[studioId]).toEqual([]);
    }

    const octStore = resetWorkspaceStoreForTest({ periodKey: '2026-10' });
    expect(octStore.activeMonth).toBe('Oktober 2026');
    expect(octStore.orderEntries.Clove).toEqual([]);
    expect(octStore.equityItemsByStudio.Clove).toEqual([]);
  });

  it('3B. BUG 3: maps DB rows tagged with display-name/case variants cleanly into canonical Clove studio', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    syncStudioAccountsFromApiDirect('Clove', [
      {
        id: 'acc-clove-main',
        studio_id: 'clove',
        name: 'Clove Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const cloveAcc = baseState.records['Desember 2026'].Clove.accounts[0]!;
    const periodRow = buildOpenDecPeriodRow();

    const payload: LiveCorePeriodPayload = {
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [
        {
          id: 'wr-clv-1',
          period_key: '2026-12',
          studio_id: 'clove',
          account_id: cloveAcc.id,
          week_1_usd: 180,
          week_2_usd: 0,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: null,
        },
      ],
      ffItems: [],
      equityRecords: [],
      inboxEntries: [
        {
          id: 'inb-clv-1',
          period_key: '2026-12',
          studio_id: 'clove',
          account_id: cloveAcc.id,
          week_number: 1,
          entry_date: '2026-12-02',
          client_name: 'Client Clv',
          platform: String(cloveAcc.platform),
          inquiry_status: 'Place Order',
          agreed_usd: 200,
          notes: 'Rigging Model',
          created_at: '2026-12-02T10:00:00Z',
        },
      ],
      orderEntries: [
        {
          id: 'ord-clv-1',
          period_key: '2026-12',
          studio_id: 'clove',
          account_id: cloveAcc.id,
          week_number: 1,
          client_name: 'Client Clv',
          item_title: 'Rigging Model',
          platform: String(cloveAcc.platform),
          payment_method: 'VGen Payments',
          status: 'Done',
          agreed_usd: 200,
          net_real_usd: 180,
          boost_tip_usd: 0,
          order_date: '2026-12-02',
          done_date: '2026-12-04',
          notes: null,
        },
      ],
    };

    const applied = applyCorePeriodPayloadToStore(baseState, payload, periodRow);
    const cloveRec = applied.records['Desember 2026'].Clove;
    expect(applied.inboxEntries.Clove).toHaveLength(1);
    expect(applied.inboxEntries.Clove[0].accountId).toBe(cloveAcc.id);
    expect(applied.orderEntries.Clove).toHaveLength(1);
    expect(applied.orderEntries.Clove[0].accountId).toBe(cloveAcc.id);
    expect(getStudioMonthlyUsd(cloveRec)).toBe(180);
  });

  it('3C. BUG 3: reconciles Synestra Auto-Counter === Account Earnings === Weekly Report and isolates null/foreign account_id', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-primary',
        studio_id: 'synestra',
        name: 'Synestra Primary',
        platform: 'VGen',
        status: 'Active',
      },
      {
        id: 'slotb',
        studio_id: 'synestra',
        name: 'Slot B',
        platform: 'Ko-fi',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const synAccounts = baseState.records['Desember 2026'].Synestra.accounts;
    const primaryAcc = synAccounts[0]!;
    const periodRow = buildOpenDecPeriodRow();

    expect(
      resolveHydratedAccountId(primaryAcc.id.toUpperCase(), synAccounts).accountId
    ).toBe(primaryAcc.id);
    expect(
      resolveHydratedAccountId('acc-synestra-slotb-ab12', synAccounts).accountId
    ).toBe('slotb');
    expect(resolveHydratedAccountId('acc-slotb', synAccounts).accountId).toBe(
      'slotb'
    );
    expect(
      resolveHydratedAccountId(null, synAccounts, { platform: 'VGen' }).accountId
    ).toBe(UNMATCHED_ACCOUNT_ID);
    expect(
      resolveHydratedAccountId('acc-foreign-999', synAccounts, {
        platform: 'VGen',
      }).accountId
    ).toBe(UNMATCHED_ACCOUNT_ID);

    const payload: LiveCorePeriodPayload = {
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
      inboxEntries: [
        {
          id: 'inb-synestra-valid',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: primaryAcc.id.toUpperCase(),
          week_number: 1,
          entry_date: '2026-12-03',
          client_name: 'Valid Client',
          platform: String(primaryAcc.platform),
          inquiry_status: 'Place Order',
          agreed_usd: 300,
          notes: 'Live2D Art',
          created_at: '2026-12-03T10:00:00Z',
        },
        {
          id: 'inb-synestra-foreign',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-foreign-999',
          week_number: 2,
          entry_date: '2026-12-10',
          client_name: 'Foreign Account Leak',
          platform: String(primaryAcc.platform),
          inquiry_status: 'Place Order',
          agreed_usd: 1000,
          notes: 'Should Isolate',
          created_at: '2026-12-10T10:00:00Z',
        },
      ],
      orderEntries: [
        {
          id: 'ord-synestra-valid',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: primaryAcc.id.toUpperCase(),
          week_number: 1,
          client_name: 'Valid Client',
          item_title: 'Live2D Art',
          platform: String(primaryAcc.platform),
          payment_method: 'VGen Payments',
          status: 'Done',
          agreed_usd: 300,
          net_real_usd: 270,
          boost_tip_usd: 0,
          order_date: '2026-12-03',
          done_date: '2026-12-05',
          notes: null,
        },
        {
          id: 'ord-synestra-foreign',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-foreign-999',
          week_number: 2,
          client_name: 'Foreign Account Leak',
          item_title: 'Should Isolate',
          platform: String(primaryAcc.platform),
          payment_method: 'VGen Payments',
          status: 'Done',
          agreed_usd: 1000,
          net_real_usd: 900,
          boost_tip_usd: 0,
          order_date: '2026-12-10',
          done_date: '2026-12-11',
          notes: null,
        },
      ],
    };

    const applied = applyCorePeriodPayloadToStore(baseState, payload, periodRow);
    const synRec = applied.records['Desember 2026'].Synestra;
    const validIds = synRec.accounts.map((a) => a.id);

    const autoCounterAll = computeAccountOrderCounter(
      applied.orderEntries.Synestra,
      'ALL',
      {
        accounts: synRec.accounts,
        inboxEntries: applied.inboxEntries.Synestra,
        validAccountIds: validIds,
      }
    );

    const perAccountSum = synRec.accounts.reduce(
      (sum, acc) =>
        sum +
        computeAccountOrderCounter(applied.orderEntries.Synestra, acc.id, {
          accounts: synRec.accounts,
          inboxEntries: applied.inboxEntries.Synestra,
        }).earnUSD,
      0
    );

    expect(autoCounterAll.earnUSD).toBe(270);
    expect(perAccountSum).toBe(autoCounterAll.earnUSD);
    expect(getStudioMonthlyUsd(synRec)).toBe(autoCounterAll.earnUSD);
  });
});
