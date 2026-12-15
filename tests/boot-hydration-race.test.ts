import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LiveCorePeriodPayload,
  LiveLazyModulePayload,
  LiveMasterSnapshot,
} from '@/lib/supabase/live-sync';

const mocks = vi.hoisted(() => ({
  fetchMasterDataFromSupabase: vi.fn(),
  fetchModuleVisibilityFromServer: vi.fn(),
  fetchMaintenanceModeFromServer: vi.fn(),
  fetchCorePeriodDataFromSupabase: vi.fn(),
  fetchLazyModuleDataFromSupabase: vi.fn(),
}));

vi.mock('@/lib/supabase/live-sync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase/live-sync')>(
    '@/lib/supabase/live-sync'
  );
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    fetchMasterDataFromSupabase: mocks.fetchMasterDataFromSupabase,
    fetchModuleVisibilityFromServer: mocks.fetchModuleVisibilityFromServer,
    fetchMaintenanceModeFromServer: mocks.fetchMaintenanceModeFromServer,
    fetchCorePeriodDataFromSupabase: mocks.fetchCorePeriodDataFromSupabase,
    fetchLazyModuleDataFromSupabase: mocks.fetchLazyModuleDataFromSupabase,
  };
});

import {
  applyStudioExtrasToStoreDirect,
  ensureWorkspaceModuleLoaded,
  getModuleLoadStateForTest,
  getStoreMutationStateForTest,
  getStudioMonthlyUsd,
  hydrateWorkspaceFromSupabase,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  setWorkspaceActiveStudio,
  setWorkspaceActiveWeek,
  syncStudioAccountsFromApiDirect,
  writeWorkspaceStore,
} from '@/lib/workspace-store';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createStorageMock() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}

const DEC_PERIOD_ROW = {
  period_key: '2026-12',
  label: 'Desember 2026',
  status: 'OPEN' as const,
  fx_rate: 16800,
  locked_at: null,
  locked_by: null,
};

const NOV_PERIOD_ROW = {
  period_key: '2026-11',
  label: 'November 2026',
  status: 'LOCKED' as const,
  fx_rate: 17000,
  locked_at: '2026-12-01T00:00:00Z',
  locked_by: 'u-t1',
};

function buildMasterSnapshot(): LiveMasterSnapshot {
  return {
    currentUser: {
      id: 'u-t1',
      auth_user_id: 'auth-u-t1',
      email: 'tanyafendiardha@gmail.com',
      full_name: 'Fendi Ardha',
      role_label: 'Super Admin',
      division: 'Executive',
      tier: 1,
      studio_ids: ['synestra', 'graviora'],
      finance_studio_ids: ['synestra', 'graviora'],
      assigned_account_ids: [],
      household_access: ['santer'],
      avatar_url: null,
      is_active: true,
      session_revoked_at: null,
    },
    studios: [
      {
        id: 'synestra',
        name: 'Synestra',
        unit_type: 'Studio',
        rumah_usaha: 'santer',
        niche: 'VTuber Live2D',
        markets: ['VGen'],
        coordinator_name: 'Aqila Nofal Aflakhi',
        logo_url: null,
      },
    ],
    accounts: [
      {
        id: 'acc-synestra-main',
        studio_id: 'synestra',
        name: 'Synestra Official',
        platform: 'VGen',
        status: 'Active',
        monthly_target_usd: 3000,
        notes: null,
      },
    ],
    users: [],
    monthlyPeriods: [DEC_PERIOD_ROW, NOV_PERIOD_ROW],
    hadTimeout: false,
  };
}

describe('Boot & Hydration First-Load Race Regression Guards', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  beforeEach(() => {
    vi.clearAllMocks();
    const localStorage = createStorageMock();
    localStorage.setItem('santer_workspace_store_v1', '{"stale":true}');

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        visibilityState: 'visible',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    mocks.fetchModuleVisibilityFromServer.mockResolvedValue({
      visibility: {},
      persisted: true,
      migrationPending: false,
    });
    mocks.fetchMaintenanceModeFromServer.mockResolvedValue({
      maintenance: { enabled: false },
      persisted: true,
    });

    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
  });

  afterEach(() => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
    if (origWindow === undefined) {
      // @ts-expect-error test cleanup
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: origWindow,
      });
    }
    if (origDocument === undefined) {
      // @ts-expect-error test cleanup
      delete globalThis.document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: origDocument,
      });
    }
  });

  it('1. Survives concurrent mount calls (extras, accounts, studio, week) during in-flight core+daily hydration without bumping storeMutationSeq', async () => {
    const masterDef = createDeferred<LiveMasterSnapshot>();
    const coreDef = createDeferred<LiveCorePeriodPayload | null>();
    const dailyDef = createDeferred<LiveLazyModulePayload | null>();

    mocks.fetchMasterDataFromSupabase.mockReturnValue(masterDef.promise);
    mocks.fetchCorePeriodDataFromSupabase.mockReturnValue(coreDef.promise);
    mocks.fetchLazyModuleDataFromSupabase.mockImplementation(
      async (periodKey: string, mod: string) => {
        if (mod === 'daily') return dailyDef.promise;
        if (mod === 'renstra') {
          return {
            periodKey,
            module: 'renstra',
            renstraItems: [
              {
                id: 'ren-syn-dec',
                period_key: periodKey,
                studio_id: 'synestra',
                title: 'Target Desember $8k',
                target_usd: 8000,
                action_plan: 'Scale VGen Slots',
                monthly_notes: 'Fokus Q4',
                status: 'Active',
              },
            ],
          };
        }
        return null;
      }
    );

    const hydratePromise = hydrateWorkspaceFromSupabase(true);
    const dailyPromise = ensureWorkspaceModuleLoaded('daily');

    // Phase 1 resolves with Desember 2026 OPEN
    masterDef.resolve(buildMasterSnapshot());
    // Allow Phase 1 microtasks to unblock both Phase 2 & ensureWorkspaceModuleLoaded('daily')
    await new Promise((r) => setTimeout(r, 10));

    // Legacy localStorage cache keys were purged on boot
    expect(window.localStorage.getItem('santer_workspace_store_v1')).toBeNull();

    // While Phase 2 & Daily lazy fetch are STILL IN-FLIGHT, simulate mount calls from Weekly/Monthly/Daily UI
    applyStudioExtrasToStoreDirect(
      'Synestra',
      '2026-12',
      {
        ffAdditionalNotes: [{ id: 'extra-n-1', text: 'Note Extra Desember' }],
        nominalIdrOverrides: { 'acc-synestra-main': 50_400_000 },
      },
      ['TikTok Shop']
    );
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-synestra-main',
        studio_id: 'synestra',
        name: 'Synestra Official',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    setWorkspaceActiveStudio('synestra');
    setWorkspaceActiveWeek('w2');

    // STRICT INVARIANT: ZERO false mutation bumps from system/mount calls!
    expect(getStoreMutationStateForTest()).toEqual({
      storeMutationSeq: 0,
      dirtySlices: [],
      hasPendingRollback: false,
    });

    // Now settle Phase 2 Core + Lazy Daily + Renstra
    coreDef.resolve({
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [
        {
          id: 'wr-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-synestra-main',
          week_1_usd: 400,
          week_2_usd: 250,
          week_3_usd: 0,
          week_4_usd: 0,
          notes: null,
        },
      ],
      ffItems: [
        {
          id: 'ff-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          item_type: 'expense',
          category: '1. Tim Inti',
          person_name: 'Artist A',
          label: 'Fee Artist A',
          usd_amount: 0,
          idr_amount: 3_000_000,
          is_paid: true,
          sort_order: 1,
        },
      ],
      equityRecords: [],
      inboxEntries: [
        {
          id: 'inb-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-synestra-main',
          week_number: 2,
          entry_date: '2026-12-09',
          client_name: 'Client Dec',
          platform: 'VGen',
          inquiry_status: 'Place Order',
          agreed_usd: 700,
          notes: 'Fullbody Rig',
          created_at: '2026-12-09T08:00:00Z',
        },
      ],
      orderEntries: [
        {
          id: 'ord-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-synestra-main',
          week_number: 2,
          client_name: 'Client Dec',
          item_title: 'Fullbody Rig',
          platform: 'VGen',
          payment_method: 'VGen Payments',
          status: 'Done',
          agreed_usd: 700,
          net_real_usd: 630,
          boost_tip_usd: 20,
          order_date: '2026-12-09',
          done_date: '2026-12-10',
          notes: null,
        },
      ],
      hadPartialError: false,
      hadLiveOrdersError: false,
    });

    dailyDef.resolve({
      periodKey: '2026-12',
      module: 'daily',
      inboxEntries: [
        {
          id: 'inb-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-synestra-main',
          week_number: 2,
          entry_date: '2026-12-09',
          client_name: 'Client Dec',
          platform: 'VGen',
          inquiry_status: 'Place Order',
          agreed_usd: 700,
          notes: 'Fullbody Rig',
          created_at: '2026-12-09T08:00:00Z',
        },
      ],
      orderEntries: [
        {
          id: 'ord-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          account_id: 'acc-synestra-main',
          week_number: 2,
          client_name: 'Client Dec',
          item_title: 'Fullbody Rig',
          platform: 'VGen',
          payment_method: 'VGen Payments',
          status: 'Done',
          agreed_usd: 700,
          net_real_usd: 630,
          boost_tip_usd: 20,
          order_date: '2026-12-09',
          done_date: '2026-12-10',
          notes: null,
        },
      ],
      outsourceProjects: [
        {
          id: 'out-syn-1',
          period_key: '2026-12',
          studio_id: 'synestra',
          order_id: 'ord-syn-1',
          project_title: 'Fullbody Rig — Client Dec',
          real_value_usd: 650,
          max_budget_usd: 300,
          freelancers: [],
          total_deal_usd: 200,
          guardrail_status: 'AMAN',
        },
      ],
      hadError: false,
    });

    await Promise.all([hydratePromise, dailyPromise]);
    await ensureWorkspaceModuleLoaded('renstra');

    expect(getStoreMutationStateForTest()).toEqual({
      storeMutationSeq: 0,
      dirtySlices: [],
      hasPendingRollback: false,
    });

    const finalState = readWorkspaceStore();
    expect(finalState.activeMonth).toBe('Desember 2026');
    expect(finalState.activeStudio).toBe('Synestra');
    expect(finalState.activeWeek).toBe('w2');
    expect(finalState.inboxEntries.Synestra).toHaveLength(1);
    expect(finalState.orderEntries.Synestra).toHaveLength(1);
    expect(finalState.outsourceEntries.Synestra).toHaveLength(1);
    expect(getStudioMonthlyUsd(finalState.records['Desember 2026'].Synestra)).toBe(
      650 // 630 inbox (700 - 10% VGen) + 20 boost_tip_usd on ord-syn-1
    );
    expect(finalState.records['Desember 2026'].Synestra.notes).toEqual([
      { id: 'extra-n-1', text: 'Note Extra Desember' },
    ]);
    expect(
      finalState.records['Desember 2026'].Synestra.accounts[0]?.nominalIdrOverride
    ).toBe(50_400_000);
    expect(finalState.renstraByStudio.Synestra.monthlyGoal).toBe(
      'Target Desember $8k'
    );
    expect(getModuleLoadStateForTest().loadedCorePeriods).toContain('2026-12');
    expect(getModuleLoadStateForTest().loadedPeriodModules).toContain(
      '2026-12:daily'
    );
  });

  it('2. Waits for Phase 1 period resolution so ensureModuleLoaded("daily") called at mount fetches 2026-12 instead of stale 2026-11', async () => {
    const masterDef = createDeferred<LiveMasterSnapshot>();
    mocks.fetchMasterDataFromSupabase.mockReturnValue(masterDef.promise);
    mocks.fetchCorePeriodDataFromSupabase.mockResolvedValue({
      periodKey: '2026-12',
      snapshots: [],
      weeklyReports: [],
      ffItems: [],
      equityRecords: [],
    });
    mocks.fetchLazyModuleDataFromSupabase.mockResolvedValue({
      periodKey: '2026-12',
      module: 'daily',
      inboxEntries: [],
      orderEntries: [],
      outsourceProjects: [],
      hadError: false,
    });

    const hydratePromise = hydrateWorkspaceFromSupabase(true);
    const dailyPromise = ensureWorkspaceModuleLoaded('daily');

    await new Promise((r) => setTimeout(r, 10));
    // Must NOT have fetched daily against pre-boot '2026-11' before Phase 1 settled!
    expect(mocks.fetchLazyModuleDataFromSupabase).not.toHaveBeenCalled();

    masterDef.resolve(buildMasterSnapshot());
    await Promise.all([hydratePromise, dailyPromise]);

    expect(mocks.fetchLazyModuleDataFromSupabase).toHaveBeenCalledTimes(1);
    expect(mocks.fetchLazyModuleDataFromSupabase).toHaveBeenCalledWith(
      '2026-12',
      'daily'
    );
  });

  it('3. NEVER marks core or daily caches as loaded when Supabase returns null, hadError, or hadPartialError', async () => {
    mocks.fetchMasterDataFromSupabase.mockResolvedValue(buildMasterSnapshot());
    mocks.fetchCorePeriodDataFromSupabase
      .mockResolvedValueOnce({
        periodKey: '2026-12',
        snapshots: [],
        weeklyReports: [],
        ffItems: [],
        equityRecords: [],
        hadPartialError: true,
      })
      .mockResolvedValueOnce({
        periodKey: '2026-12',
        snapshots: [],
        weeklyReports: [],
        ffItems: [],
        equityRecords: [],
        hadPartialError: false,
      });

    mocks.fetchLazyModuleDataFromSupabase
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        periodKey: '2026-12',
        module: 'daily',
        inboxEntries: [],
        orderEntries: [],
        outsourceProjects: [],
        hadError: true,
      })
      .mockResolvedValueOnce({
        periodKey: '2026-12',
        module: 'daily',
        inboxEntries: [],
        orderEntries: [
          {
            id: 'ord-retry-ok',
            period_key: '2026-12',
            studio_id: 'synestra',
            account_id: 'acc-synestra-main',
            week_number: 1,
            client_name: 'Retry Client',
            item_title: 'Emote Pack',
            platform: 'VGen',
            payment_method: 'VGen Payments',
            status: 'Done',
            agreed_usd: 100,
            net_real_usd: 90,
            boost_tip_usd: 0,
            order_date: '2026-12-03',
            done_date: '2026-12-04',
            notes: null,
          },
        ],
        outsourceProjects: [],
        hadError: false,
      });

    await hydrateWorkspaceFromSupabase(true);
    expect(getModuleLoadStateForTest().loadedCorePeriods).not.toContain('2026-12');

    // Attempt 1 (null) -> NOT marked loaded
    await ensureWorkspaceModuleLoaded('daily');
    expect(getModuleLoadStateForTest().loadedPeriodModules).not.toContain(
      '2026-12:daily'
    );

    // Attempt 2 (hadError: true) -> still NOT marked loaded
    await ensureWorkspaceModuleLoaded('daily');
    expect(getModuleLoadStateForTest().loadedPeriodModules).not.toContain(
      '2026-12:daily'
    );

    // Attempt 3 (success) -> loads and caches cleanly
    await ensureWorkspaceModuleLoaded('daily');
    expect(getModuleLoadStateForTest().loadedPeriodModules).toContain(
      '2026-12:daily'
    );
    expect(readWorkspaceStore().orderEntries.Synestra).toHaveLength(1);
    expect(readWorkspaceStore().orderEntries.Synestra[0]?.id).toBe(
      'ord-retry-ok'
    );

    // Retrying core hydration (hadPartialError: false) now caches '2026-12'
    await hydrateWorkspaceFromSupabase(true);
    expect(getModuleLoadStateForTest().loadedCorePeriods).toContain('2026-12');
  });

  it('4. Preserves Batch 3 Kritis #11: genuine user edit still bumps storeMutationSeq and blocks stale server overwrite', async () => {
    resetWorkspaceStoreForTest({
      periodKey: '2026-12',
      monthlyPeriods: [DEC_PERIOD_ROW, NOV_PERIOD_ROW],
    });
    const lazyDef = createDeferred<LiveLazyModulePayload | null>();
    mocks.fetchLazyModuleDataFromSupabase.mockReturnValue(lazyDef.promise);

    const lazyPromise = ensureWorkspaceModuleLoaded('daily');

    // Genuine user edit WITHOUT isSystemHydration while fetch is in-flight
    writeWorkspaceStore((prev) => ({
      ...prev,
      inboxEntries: {
        ...prev.inboxEntries,
        Synestra: [
          {
            id: 'unsaved-user-inbox-1',
            studioId: 'Synestra',
            accountId: 'synestra',
            week: 1,
            date: '2026-12-02',
            clientName: 'User Edit Client',
            product: 'Illustration',
            agreedValueUSD: 500,
            realValueUSD: 450,
            status: 'Ongoing',
            paymentMethod: 'VGen Payments',
          },
        ],
      },
    }));

    const mutState = getStoreMutationStateForTest();
    expect(mutState.storeMutationSeq).toBe(1);
    expect(mutState.dirtySlices).toContain('inboxEntries');

    // Stale server response arrives with empty rows — MUST be dropped to protect unsaved user edit
    lazyDef.resolve({
      periodKey: '2026-12',
      module: 'daily',
      inboxEntries: [],
      orderEntries: [],
      outsourceProjects: [],
      hadError: false,
    });
    await lazyPromise;

    expect(readWorkspaceStore().inboxEntries.Synestra).toHaveLength(1);
    expect(readWorkspaceStore().inboxEntries.Synestra[0]?.id).toBe(
      'unsaved-user-inbox-1'
    );
  });

  it('5. PWA Service Worker & Registration never cache Next.js chunks, navigations, APIs, or Supabase across deploys', () => {
    const swSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'public/sw.js'),
      'utf8'
    );
    const registerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'components/pwa/pwa-register.tsx'),
      'utf8'
    );

    expect(swSrc).toContain("SW_VERSION = 'santer-workspace-pwa-v1'");
    expect(swSrc).toContain('self.skipWaiting()');
    expect(swSrc).toContain('self.clients.claim()');
    expect(swSrc).toContain('caches.keys()');
    expect(swSrc).toContain("request.mode === 'navigate'");
    expect(swSrc).toContain("url.pathname.startsWith('/_next/static/')");
    expect(swSrc).toContain("url.pathname.startsWith('/_next/data/')");
    expect(swSrc).toContain("url.pathname.startsWith('/api/')");
    expect(swSrc).toContain("url.hostname.endsWith('supabase.co')");

    expect(registerSrc).toContain("updateViaCache: 'none'");
    expect(registerSrc).toContain('reg.update()');
    expect(registerSrc).toContain('controllerchange');
  });
});
