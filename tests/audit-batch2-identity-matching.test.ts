import { describe, expect, it } from 'vitest';
import {
  applyCorePeriodPayloadToStore,
  applyLazyModulePayloadToStore,
  canViewerAccessStudio,
  filterAccountsForViewer,
  flushDiffToSupabase,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  resolveHydratedAccountId,
  resolveStudioSlug,
  syncOrderAndInboxToStudioRecord,
  syncStudioAccountsFromApiDirect,
  type WorkspaceStoreState,
  type StudioAccount,
  type ViewerProfile,
} from '@/lib/workspace-store';
import { getEffectiveHouseholdUnits } from '@/lib/auth/session-guard';
import { normalizeFreelanceStudioSlug } from '@/lib/freelance-utils';
import {
  buildHrAvatarLookupMap,
  buildStudioTimKerjaFromHr,
  getExecutiveTier,
  resolveHrAvatarUrl,
  resolveHrAvatarUrlForName,
} from '@/lib/hr-roster-utils';
import { canTier4UseInvoiceOnlyMode } from '@/lib/ltk-invoice-utils';
import {
  buildNormalizedAssignedAccountMatcher,
  filterOutsourceEntriesForTier4Sync,
  matchesAccountIdentity,
} from '@/lib/outsource-utils';
import {
  getDefaultStudioPayrollDatabase,
  reconcilePayrollDatabaseWithHr,
} from '@/lib/payroll-database';
import {
  normalizeCanonicalStudioSlug,
  normalizeStudioSlug,
  UNMATCHED_ACCOUNT_ID,
} from '@/lib/rbac-scope';
import {
  normalizeDbStudioIdToSlug,
  normalizeSlugToDbStudioId,
  resolvePersistableAccountId,
  type SupabaseClientLike,
} from '@/lib/supabase/live-sync';

function makeViewer(overrides: Partial<ViewerProfile> = {}): ViewerProfile {
  return {
    id: 'user-1',
    dbUserId: '11111111-1111-4111-a111-111111111111',
    label: 'User One — Admin',
    roles: ['Admin'],
    role: 'Admin',
    name: 'User One',
    email: 'user1@santer.local',
    allowedStudios: ['graviora'],
    financeStudios: [],
    householdAccess: [],
    assignedAccounts: [],
    isCustomTier: 4,
    status: 'Active',
    ...overrides,
  };
}

function makeAccount(
  id: string,
  name: string,
  adminName = 'Admin',
  extra: Partial<StudioAccount> = {}
): StudioAccount {
  return {
    id,
    name,
    adminName,
    platform: 'VGen',
    handle: `vgen.com/${id}`,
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
    ...extra,
  };
}

describe('Sedang #7 — Single canonical studio alias normalizer (zero silent fallback)', () => {
  it('normalizes Santer unit names, slugs, uppercase & whitespace consistently everywhere', () => {
    expect(normalizeStudioSlug('synestra')).toBe('synestra');
    expect(normalizeStudioSlug('  Synestra Studio  ')).toBe('synestra');
    expect(normalizeCanonicalStudioSlug('SYNESTRA')).toBe('synestra');
    expect(normalizeStudioSlug('Imajiro')).toBe('imajiro');
    expect(normalizeStudioSlug('  Clove  ')).toBe('clove');
    expect(normalizeCanonicalStudioSlug('  GRAVIORA  ')).toBe('graviora');

    expect(normalizeDbStudioIdToSlug('SYNESTRA')).toBe('synestra');
    expect(normalizeDbStudioIdToSlug('Imajiro Studio')).toBe('imajiro');
    expect(normalizeSlugToDbStudioId('synestra', new Set(['synestra']))).toBe('synestra');
    expect(normalizeSlugToDbStudioId('clove', new Set(['clove']))).toBe('clove');
    expect(normalizeFreelanceStudioSlug('synestra')).toBe('synestra');
    expect(normalizeFreelanceStudioSlug('graviora')).toBe('graviora');

    // Tier 2 RU household inference handles Santer units cleanly
    expect(getEffectiveHouseholdUnits(2, ['SYNESTRA'])).toEqual(['santer']);
  });

  it('returns null from resolveStudioSlug on unknown/empty studio codes and denies access instead of falling back', () => {
    expect(resolveStudioSlug('unknown-studio')).toBeNull();
    expect(resolveStudioSlug('   ')).toBeNull();
    expect(resolveStudioSlug('clove')).toBe('clove');
    expect(resolveStudioSlug('synestra')).toBe('synestra');
    expect(resolveStudioSlug('  GRAVIORA  ')).toBe('graviora');

    const viewerSynestra = makeViewer({
      allowedStudios: ['synestra'],
      isCustomTier: 3,
      roles: ['Koordinator'],
      role: 'Koordinator',
    });
    expect(
      canViewerAccessStudio(viewerSynestra, 'unknown-studio' as never)
    ).toBe(false);
    expect(canViewerAccessStudio(viewerSynestra, 'synestra' as never)).toBe(
      true
    );
  });
});

describe('Kritis #1 — Tier 4 assigned_account_ids ID persistence + case-insensitive & legacy exact-name compatibility', () => {
  it('matches case-insensitive account.id AND preserves exact-name legacy fallback across outsource & LTK invoice checks', () => {
    const accounts = [
      makeAccount('8B0E6412-1111-4111-A111-000000000001', 'Ravier / Rara', 'Rara', {
        platform: 'LTK',
      }),
      makeAccount('8b0e6412-2222-4222-a222-000000000002', 'Tasyakura / Ajeng', 'Ajeng', {
        platform: 'VGen',
      }),
    ];

    // Case-insensitive ID match
    const matcherUpper = buildNormalizedAssignedAccountMatcher(
      ['8b0e6412-1111-4111-a111-000000000001'],
      accounts
    );
    expect(matcherUpper.matchesAccount(accounts[0])).toBe(true);
    expect(matcherUpper.matchesAccount(accounts[1])).toBe(false);

    // Backward-compatible exact-name legacy fallback
    const matcherLegacy = buildNormalizedAssignedAccountMatcher(
      ['Ravier / Rara'],
      accounts
    );
    expect(matcherLegacy.matchesAccount(accounts[0])).toBe(true);
    expect(matcherLegacy.matchesAccountId(accounts[0].id)).toBe(true);
    expect(matcherLegacy.matchesAccount(accounts[1])).toBe(false);

    // Outsource Tier 4 sync filter keeps entries owned via ID or legacy exact name, rejects other admin's entries
    const entries = [
      { id: 'out-1', accountId: '8b0e6412-1111-4111-a111-000000000001' },
      { id: 'out-2', accountId: '8b0e6412-2222-4222-a222-000000000002' },
    ];
    expect(
      filterOutsourceEntriesForTier4Sync(entries, {
        isTier4Admin: true,
        allowedAccountIds: ['8B0E6412-1111-4111-A111-000000000001'],
        studioAccounts: accounts,
      }).map((e) => e.id)
    ).toEqual(['out-1']);

    expect(
      filterOutsourceEntriesForTier4Sync(entries, {
        isTier4Admin: true,
        allowedAccountIds: ['Ravier / Rara'],
        studioAccounts: accounts,
      }).map((e) => e.id)
    ).toEqual(['out-1']);

    // LTK Invoice-only check accepts both canonical ID and legacy name
    expect(
      canTier4UseInvoiceOnlyMode(
        {
          tier: 4,
          finance_studio_ids: [],
          assigned_account_ids: ['8b0e6412-1111-4111-a111-000000000001'],
        },
        accounts
      )
    ).toBe(true);
    expect(
      canTier4UseInvoiceOnlyMode(
        {
          tier: 4,
          finance_studio_ids: [],
          assigned_account_ids: ['Ravier / Rara'],
        },
        accounts
      )
    ).toBe(true);
  });

  it('flushDiffToSupabase persists Tier 4 Daily/Weekly edits when assignedAccounts uses canonical ID (any case) or legacy exact name', async () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
    syncStudioAccountsFromApiDirect('Graviora', [
      {
        id: '11111111-1111-4111-a111-111111111101',
        studio_id: 'graviora',
        name: 'Graviora Utama',
        platform: 'VGen',
        status: 'Active',
      },
      {
        id: '11111111-1111-4111-a111-111111111102',
        studio_id: 'graviora',
        name: 'Graviora Kedua',
        platform: 'Ko-fi',
        status: 'Active',
      },
    ]);
    const baseState = readWorkspaceStore();
    const gravioraAccs = baseState.records['November 2026']?.['Graviora']?.accounts ?? [];
    const ownedAcc = gravioraAccs[0];
    const otherAcc = gravioraAccs[1] ?? gravioraAccs[0];
    expect(ownedAcc).toBeDefined();

    const tier4Viewer = makeViewer({
      allowedStudios: ['graviora'],
      assignedAccounts: [ownedAcc.id.toUpperCase()],
      isCustomTier: 4,
    });

    const baseline: WorkspaceStoreState = {
      ...baseState,
      currentViewer: tier4Viewer,
    };
    const nextOrders = [
      {
        id: 'ord-owned-1',
        studioId: 'Graviora' as const,
        accountId: ownedAcc.id,
        week: 1 as const,
        clientName: 'Client A',
        product: 'Illustration',
        executorType: 'Team' as const,
        talent1: 'Rina',
        talent2: '',
        orderInDate: '2026-11-03',
        deadlineDate: '2026-11-10',
        realValueUSD: 250,
        status: 'WIP' as const,
        isDone: false,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
      ...(otherAcc.id !== ownedAcc.id
        ? [
            {
              id: 'ord-other-2',
              studioId: 'Graviora' as const,
              accountId: otherAcc.id,
              week: 1 as const,
              clientName: 'Client B',
              product: 'Rig',
              executorType: 'Team' as const,
              talent1: 'Budi',
              talent2: '',
              orderInDate: '2026-11-04',
              deadlineDate: '2026-11-12',
              realValueUSD: 500,
              status: 'WIP' as const,
              isDone: false,
              partialUSD: 0,
              boostTipUSD: 0,
              paymentMethod: 'VGen Payments',
            },
          ]
        : []),
    ];

    const current: WorkspaceStoreState = {
      ...baseline,
      orderEntries: {
        ...baseline.orderEntries,
        Graviora: nextOrders,
      },
    };

    const upsertedByTable = new Map<string, Array<Record<string, unknown>>>();
    const fakeSupabase: SupabaseClientLike = {
      from: (table: string) => ({
        delete: () => ({
          in: async () => ({ error: null }),
        }),
        upsert: async (values: unknown) => {
          const rows = Array.isArray(values)
            ? (values as Array<Record<string, unknown>>)
            : [values as Record<string, unknown>];
          upsertedByTable.set(table, rows);
          return { error: null };
        },
      }),
    };

    await flushDiffToSupabase(baseline, current, '2026-11', fakeSupabase);

    const savedOrders = upsertedByTable.get('order_entries') ?? [];
    expect(savedOrders).toHaveLength(1);
    expect(savedOrders[0].client_name).toBe('Client A');
    expect(savedOrders[0].account_id).toBe(ownedAcc.id);
  });
});

describe('Kritis #10 — Stop orders & revenue silently hijacking accounts[0]', () => {
  it('resolvePersistableAccountId matches knownDbAccountIds case-insensitively and preserves UUIDs when unhydrated', () => {
    const known = new Set(['A1B2C3D4-0000-4000-8000-000000000001']);
    expect(
      resolvePersistableAccountId(
        'a1b2c3d4-0000-4000-8000-000000000001',
        known
      )
    ).toBe('A1B2C3D4-0000-4000-8000-000000000001');

    // Empty/unhydrated knownDbAccountIds must NOT wipe account_id to null
    expect(resolvePersistableAccountId('grav-vgen-1', new Set())).toBe(
      'grav-vgen-1'
    );

    // Valid UUID not yet in knownDbAccountIds is preserved
    const validUuid = '99999999-1111-4111-a111-111111111111';
    expect(resolvePersistableAccountId(validUuid, known)).toBe(validUuid);

    // Explicit unmatched sentinel never persists as an invalid FK
    expect(resolvePersistableAccountId(UNMATCHED_ACCOUNT_ID, known)).toBeNull();
  });

  it('isolates null/unmatched account_id rows under UNMATCHED_ACCOUNT_ID on hydration and NEVER pollutes accounts[0] revenue', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
    syncStudioAccountsFromApiDirect('Graviora', [
      {
        id: '11111111-1111-4111-a111-111111111001',
        studio_id: 'graviora',
        name: 'Graviora Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const base = readWorkspaceStore();
    const studioAccounts = base.records['November 2026']?.['Graviora']?.accounts ?? [];
    const acc0 = studioAccounts[0];
    expect(acc0).toBeDefined();

    // Case-insensitive exact ID resolves; null or unknown resolves to UNMATCHED_ACCOUNT_ID
    expect(resolveHydratedAccountId(acc0.id.toUpperCase(), studioAccounts).accountId).toBe(
      acc0.id
    );
    expect(resolveHydratedAccountId(null, studioAccounts).accountId).toBe(
      UNMATCHED_ACCOUNT_ID
    );
    expect(resolveHydratedAccountId('deleted-acc-999', studioAccounts).accountId).toBe(
      UNMATCHED_ACCOUNT_ID
    );

    // Core period hydration
    const coreHydrated = applyCorePeriodPayloadToStore(
      base,
      {
        periodKey: '2026-11',
        snapshots: [],
        weeklyReports: [],
        ffItems: [],
        equityRecords: [],
        inboxEntries: [
          {
            id: 'inb-orphan',
            period_key: '2026-11',
            studio_id: 'graviora',
            account_id: null,
            week_number: 1,
            client_name: 'Orphan Inbox Client',
            platform: 'VGen',
            inquiry_status: 'Place Order',
            agreed_usd: 150,
            notes: 'Orphan',
            created_at: '2026-11-05T10:00:00Z',
          },
        ],
        orderEntries: [
          {
            id: 'ord-orphan',
            period_key: '2026-11',
            studio_id: 'graviora',
            account_id: null,
            week_number: 1,
            client_name: 'Orphan Order Client',
            item_title: 'Orphan Illustration',
            platform: 'VGen',
            payment_method: 'VGen Payments',
            status: 'WIP',
            agreed_usd: 999,
            net_real_usd: 999,
            boost_tip_usd: 0,
            order_date: '2026-11-05',
            done_date: null,
            notes: '',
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

    const gravOrders = coreHydrated.orderEntries['Graviora'];
    const gravInboxes = coreHydrated.inboxEntries['Graviora'];
    expect(gravOrders[0].accountId).toBe(UNMATCHED_ACCOUNT_ID);
    expect(gravInboxes[0].accountId).toBe(UNMATCHED_ACCOUNT_ID);
    expect(
      coreHydrated.records['November 2026']['Graviora'].accounts[0].w1
    ).toBe(0);

    // Lazy module hydration + direct rollup check
    const lazyHydrated = applyLazyModulePayloadToStore(
      base,
      {
        periodKey: '2026-11',
        module: 'daily',
        inboxEntries: [],
        orderEntries: [
          {
            id: 'ord-unmatched',
            period_key: '2026-11',
            studio_id: 'graviora',
            account_id: 'nonexistent-account-id',
            week_number: 2,
            client_name: 'Mystery Client',
            item_title: 'Unmatched Item',
            platform: 'VGen',
            payment_method: 'VGen Payments',
            status: 'WIP',
            agreed_usd: 450,
            net_real_usd: 450,
            boost_tip_usd: 0,
            order_date: '2026-11-10',
            done_date: null,
            notes: '',
          },
        ],
        outsourceProjects: [],
      },
      17000
    );
    expect(lazyHydrated.orderEntries['Graviora'][0].accountId).toBe(
      UNMATCHED_ACCOUNT_ID
    );

    const rolled = syncOrderAndInboxToStudioRecord(
      coreHydrated.records['November 2026']['Graviora'],
      lazyHydrated.orderEntries['Graviora'],
      []
    );
    expect(rolled.accounts[0].w1).toBe(0);
    expect(rolled.accounts[0].w2).toBe(0);
  });
});

describe('Sedang #8 — Eliminate loose substring matching & filter Pendamping from Payroll Tim Inti', () => {
  it('blocks first-name collision between unassigned Tier 4 admins (Anisa Rahma vs Anisa Putri, Muhammad Ali vs Muhammad Reza)', () => {
    const accounts = [
      makeAccount('acc-anisa-1', 'Tasyakura', 'Anisa Rahma', {
        picUserId: 'uid-anisa-rahma',
      }),
      makeAccount('acc-anisa-2', 'Ravier', 'Anisa Putri', {
        picUserId: 'uid-anisa-putri',
      }),
      makeAccount('acc-muh-1', 'Mikeru', 'Muhammad Ali'),
      makeAccount('acc-muh-2', 'Minttara', 'Muhammad Reza'),
    ];

    const anisaRahma = makeViewer({
      id: 'uid-anisa-rahma',
      dbUserId: 'uid-anisa-rahma',
      name: 'Anisa Rahma',
      email: 'anisa.rahma@santer.local',
      assignedAccounts: [],
    });
    const visibleForAnisa = filterAccountsForViewer(
      anisaRahma,
      'Graviora',
      accounts
    );
    expect(visibleForAnisa.map((a) => a.id)).toEqual(['acc-anisa-1']);

    const muhammadAli = makeViewer({
      id: 'uid-muh-ali',
      dbUserId: 'uid-muh-ali',
      name: 'Muhammad Ali',
      email: 'm.ali@santer.local',
      assignedAccounts: [],
    });
    const visibleForAli = filterAccountsForViewer(
      muhammadAli,
      'Graviora',
      accounts
    );
    expect(visibleForAli.map((a) => a.id)).toEqual(['acc-muh-1']);
  });

  it('never falls back to accountName in matchesAccountIdentity when explicit accountId differs', () => {
    const target = {
      id: '11111111-1111-4111-a111-111111111111',
      name: 'VGen Studio Alpha',
    };
    expect(
      matchesAccountIdentity(
        {
          accountId: '22222222-2222-4222-a222-222222222222',
          accountName: 'VGen Studio Alpha',
        },
        target
      )
    ).toBe(false);

    expect(
      matchesAccountIdentity(
        {
          accountId: 'acc-different',
          accountName: 'VGen Studio Alpha',
        },
        { id: 'acc-target', name: 'VGen Studio Alpha' }
      )
    ).toBe(false);

    // Same ID (case-insensitive) still matches
    expect(
      matchesAccountIdentity(
        {
          accountId: '11111111-1111-4111-A111-111111111111',
          accountName: 'Old Name',
        },
        target
      )
    ).toBe(true);
  });

  it('does NOT misclassify Firdaus or Efendi or Baharuddin across executive tier, Tim Kerja, or HR avatars (pure DB tier driven)', () => {
    // Default/unassigned tier or tier 3-4 must NOT be elevated to Manajemen
    expect(
      getExecutiveTier({
        id: 'u-firdaus',
        full_name: 'Firdaus Maulana',
        email: 'firdaus@santer.local',
      })
    ).toBeNull();
    expect(
      getExecutiveTier({
        id: 'u-efendi',
        full_name: 'Efendi Saputra',
        email: 'efendi@santer.local',
      })
    ).toBeNull();

    // Legitimate DB-driven leaders resolve strictly from tier
    expect(
      getExecutiveTier({
        id: 'u-mgmt',
        full_name: 'Manajemen Santer',
        email: 'manajemen@santer.local',
        tier: 2,
      })
    ).toBe('second');
    expect(
      getExecutiveTier({
        id: 'u-fendi',
        full_name: 'Fendi Ardha',
        email: 'tanyafendiardha@gmail.com',
        tier: 1,
      })
    ).toBe('top');

    // Dual-role leader token guard in Tim Kerja must not give Firdaus/Baharuddin leader ranks
    const timGraviora = buildStudioTimKerjaFromHr({
      studioSlug: 'graviora',
      members: [
        {
          id: 'u-baharuddin',
          full_name: 'Baharuddin',
          role_label: 'Admin Marketing',
          division: 'Graviora',
          tier: 4,
          studio_ids: ['graviora'],
          is_active: true,
        },
        {
          id: 'u-bahar',
          full_name: 'Bahar Sukoco',
          role_label: 'Second Line',
          division: 'Graviora',
          tier: 3,
          studio_ids: ['graviora'],
          is_active: true,
        },
      ],
      talents: [],
    });
    expect(
      timGraviora.find((m) => m.name === 'Baharuddin')?.group
    ).toBe('Admin');
    expect(
      timGraviora.find((m) => m.name === 'Bahar Sukoco')?.group
    ).toBe('Second Line');

    // Avatar lookup: Fendi Saputra must NOT match Efendi Saputra via endsWith/substring; ID lookup wins first
    const lookup = buildHrAvatarLookupMap([
      {
        id: 'hr-efendi',
        full_name: 'Efendi Saputra',
        email: 'efendi@santer.local',
        avatar_url: 'https://cdn.example.com/efendi.webp',
        is_active: true,
      },
      {
        id: 'hr-mira',
        full_name: 'Mira Pratama',
        email: 'mira@santer.local',
        avatar_url: 'https://cdn.example.com/mira.webp',
        is_active: true,
      },
    ]);
    expect(resolveHrAvatarUrlForName('Fendi Saputra', lookup)).toBeUndefined();
    expect(resolveHrAvatarUrlForName('Raka Pratama', lookup)).toBeUndefined();
    expect(
      resolveHrAvatarUrl(
        { id: 'hr-efendi', name: 'Different Display' },
        lookup
      )
    ).toBe('https://cdn.example.com/efendi.webp');
  });

  it('filters out isHrPendampingRole users so they are never appended to Payroll Tim Inti', () => {
    const baseDb = getDefaultStudioPayrollDatabase('graviora');
    const reconciled = reconcilePayrollDatabaseWithHr(
      baseDb,
      [
        {
          id: 'usr-pendamping-1',
          full_name: 'Rudi Pendamping Test',
          email: 'rudi.pendamping@santer.local',
          role_label: 'Pendamping Studio',
          division: 'Operasional',
          tier: 3,
          studio_ids: ['graviora'],
          is_active: true,
        },
        {
          id: 'usr-staff-1',
          full_name: 'Dewi Staff Test',
          email: 'dewi.staff@santer.local',
          role_label: 'Admin Marketing',
          division: 'Marketing',
          tier: 4,
          studio_ids: ['graviora'],
          is_active: true,
        },
      ],
      [],
      []
    );

    const names = reconciled.members.map((m) => m.name);
    expect(names).not.toContain('Rudi Pendamping Test');
    expect(names).toContain('Dewi Staff Test');
  });
});
