import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTSOURCE_DEADLINE,
  filterOutsourceEntriesForTier4Sync,
  formatOutsourceHeaderLabel,
  isOutsourceEntryOwnedByAccounts,
  matchesAccountIdentity,
  resolveOutsourceActiveAccount,
  sortDailyRowsByDate,
} from '@/lib/outsource-utils';
import { expandCanonicalStudioDbAliases } from '@/lib/rbac-scope';
import { liveDbRowBuilders } from '@/lib/supabase/live-sync';
import {
  buildHrDirectoryHierarchy,
  getExecutiveTier,
} from '@/lib/hr-roster-utils';
import { normalizeHouseholdAccess } from '@/lib/auth/session-guard';

describe('FIX 1: Tier 4 Admin Lempar Kerjaan Account Scoping & RLS Parity (Admin A / Account B)', () => {
  const ADMIN_A_USER_ID = '8f43721e-5ed9-432d-b05c-6c23e19da158';
  const IMAJIRO_STUDIO_ACCOUNTS = [
    { id: 'acc-imajiro', name: 'Imajiro', platform: 'Open Market' },
    { id: 'acc-account-b', name: 'AccountB', platform: 'VGen' },
    { id: 'acc-account-c', name: 'AccountC', platform: 'Open Market' },
  ];
  const ADMIN_A_VISIBLE_ACCOUNTS = [IMAJIRO_STUDIO_ACCOUNTS[1]!];

  it('resolves Tier 4 Admin strictly to assigned account (never studio.accounts[0]) and formats header as Lempar Kerjaan (AccountB)', () => {
    const resolved = resolveOutsourceActiveAccount({
      isTier4Admin: true,
      selectedAccountId: 'ALL',
      visibleAccounts: ADMIN_A_VISIBLE_ACCOUNTS,
    });

    expect(resolved.effectiveAccountId).toBe('acc-account-b');
    expect(resolved.activeAccount?.name).toBe('AccountB');

    const header = formatOutsourceHeaderLabel({
      studioId: 'Imajiro',
      isTier4Admin: true,
      effectiveAccountId: resolved.effectiveAccountId,
      activeAccountName: resolved.activeAccount?.name,
    });
    expect(header).toBe('Lempar Kerjaan (AccountB)');

    // Tier 1-3 explicitly selecting Semua Akun shows studio name
    const coordResolved = resolveOutsourceActiveAccount({
      isTier4Admin: false,
      selectedAccountId: 'ALL',
      visibleAccounts: IMAJIRO_STUDIO_ACCOUNTS,
    });
    expect(coordResolved.effectiveAccountId).toBe('ALL');
    expect(
      formatOutsourceHeaderLabel({
        studioId: 'Imajiro',
        isTier4Admin: false,
        effectiveAccountId: coordResolved.effectiveAccountId,
        activeAccountName: coordResolved.activeAccount?.name,
      })
    ).toBe('Lempar Kerjaan (Imajiro)');
  });

  it('filters Tier 4 diff-sync strictly to owned accounts and stamps created_by + canonical accountId for RLS write parity', () => {
    const entries = [
      {
        id: '11111111-1111-4111-a111-111111111111',
        accountId: 'acc-account-b',
        accountName: 'AccountB',
        platform: 'VGen',
        clientName: 'Client Admin A',
        product: 'Chibi Pack',
        briefDate: '2026-11-28',
        deadline: '',
        realValueUSD: 200,
        dealFeeIDR: 500_000,
      },
      {
        id: '22222222-2222-4222-a222-222222222222',
        accountId: 'acc-account-c',
        accountName: 'AccountC',
        platform: 'Open Market',
        clientName: 'Client Other Admin',
        product: 'Fullbody',
        briefDate: '2026-11-27',
        deadline: '2026-12-05',
        realValueUSD: 300,
        dealFeeIDR: 900_000,
      },
      {
        id: '33333333-3333-4333-a333-333333333333',
        accountId: 'acc-imajiro',
        accountName: 'Imajiro',
        platform: 'Open Market',
        clientName: 'Client Studio Default',
        product: 'Banner',
        briefDate: '2026-11-26',
        deadline: '',
        realValueUSD: 150,
        dealFeeIDR: 400_000,
      },
    ];

    const scoped = filterOutsourceEntriesForTier4Sync(entries, {
      isTier4Admin: true,
      allowedAccountIds: ['acc-account-b'],
      studioAccounts: IMAJIRO_STUDIO_ACCOUNTS,
      actorUserId: ADMIN_A_USER_ID,
    });

    // ONLY AccountB row survives — zero AccountC or Imajiro rows leak into Tier 4 upsert!
    expect(scoped).toHaveLength(1);
    expect(scoped[0]?.accountId).toBe('acc-account-b');

    const dbRows = liveDbRowBuilders.buildOutsourceRows({
      periodKey: '2026-11',
      dbStudioId: 'imajiro',
      fxRate: 17000,
      actorUserId: ADMIN_A_USER_ID,
      knownDbAccountIds: new Set(['acc-imajiro', 'acc-account-b', 'acc-account-c']),
      entries: scoped,
    });

    expect(dbRows).toHaveLength(1);
    expect(dbRows[0]?.studio_id).toBe('imajiro');
    expect(dbRows[0]?.created_by).toBe(ADMIN_A_USER_ID);
    const firstSlot = (dbRows[0]?.freelancers as Array<Record<string, unknown>>)[0];
    expect(firstSlot?.accountId).toBe('acc-account-b');
    expect(firstSlot?.accountName).toBe('AccountB');
    expect(firstSlot?.deadline).toBeUndefined(); // empty deadline omitted, never 2026-11-20
  });
});

describe('FIX 2: Lempar Kerjaan Empty Default Deadline & Date Sort Toggle (desc / asc)', () => {
  it('defaults new brief deadline to empty string (never auto-generated 2026-11-20) and sorts desc vs asc cleanly', () => {
    expect(DEFAULT_OUTSOURCE_DEADLINE).toBe('');

    const rows = [
      { id: 'b-mid', briefDate: '2026-11-15', deadline: '' },
      { id: 'b-old', briefDate: '2026-11-03', deadline: '2026-11-20' },
      { id: 'b-new', briefDate: '2026-11-28', deadline: '' },
    ];

    const descSorted = sortDailyRowsByDate(
      rows,
      'desc',
      (r) => r.briefDate,
      (r) => r.deadline
    );
    expect(descSorted.map((r) => r.id)).toEqual(['b-new', 'b-mid', 'b-old']);

    const ascSorted = sortDailyRowsByDate(
      rows,
      'asc',
      (r) => r.briefDate,
      (r) => r.deadline
    );
    expect(ascSorted.map((r) => r.id)).toEqual(['b-old', 'b-mid', 'b-new']);
  });
});

describe('FIX 3: Pure DB-Driven Super Admin RBAC & HR Executive Tier Placement (Fendi Ardha & Aqila Nofal Aflakhi)', () => {
  it('places Tier 1 Super Admins in first executive row and Tier 2 Manajemen in second executive row with Santer RBAC scope', () => {
    const fendiUser = {
      id: '75df6d4c-a9b7-48e4-beb2-ba2479fdd8da',
      email: 'tanyafendiardha@gmail.com',
      name: 'Fendi Ardha',
      roleLabel: 'Super Admin',
      tier: 1,
      studio_ids: ['synestra', 'graviora', 'imajiro', 'clove'],
      household_access: ['santer'],
    };
    const nofalUser = {
      id: 'u-nofal',
      email: 'aqilanaufal45@gmail.com',
      name: 'Aqila Nofal Aflakhi',
      roleLabel: 'Super Admin',
      tier: 1,
      studio_ids: ['synestra', 'graviora', 'imajiro', 'clove'],
      household_access: ['santer'],
    };
    const manajemenUser = {
      id: 'u-mgmt',
      email: 'manajemen@santer.local',
      name: 'Manajemen Unit',
      roleLabel: 'Manajemen',
      tier: 2,
      studio_ids: ['imajiro', 'clove'],
      household_access: [],
    };

    const roster = [nofalUser, fendiUser, manajemenUser];

    expect(getExecutiveTier(fendiUser)).toBe('top');
    expect(getExecutiveTier(nofalUser)).toBe('top');
    expect(getExecutiveTier(manajemenUser)).toBe('second');
    const grouped = buildHrDirectoryHierarchy({
      members: roster,
      talents: [],
      orderedStudioSlugs: ['synestra', 'graviora', 'imajiro', 'clove'],
    });
    expect(grouped.executive.topTier.map((m) => m.name)).toEqual([
      'Fendi Ardha',
      'Aqila Nofal Aflakhi',
    ]);
    expect(grouped.executive.secondTier.map((m) => m.name)).toEqual([
      'Manajemen Unit',
    ]);

    expect(fendiUser.studio_ids).toEqual(['synestra', 'graviora', 'imajiro', 'clove']);
    expect(normalizeHouseholdAccess(fendiUser.household_access)).toEqual(['santer']);
    // Tier 1-2 executives are not duplicated into any studio bucket
    expect(grouped.studioGroups).toHaveLength(0);
  });
});

describe('FIX 4: Clove Coordinator -> Tier 4 Lempar Kerjaan Visibility & RLS Fix', () => {
  const COORD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ADMIN_FOUR_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const SLOT_A_UUID = '11111111-1111-4111-8111-111111111111';
  const SLOT_B_UUID = '22222222-2222-4222-8222-222222222222';

  const CLOVE_ACCOUNTS = [
    { id: SLOT_A_UUID, name: 'Clove Alpha / AdminA', platform: 'Ko-fi' },
    { id: SLOT_B_UUID, name: 'Clove Beta / AdminB', platform: 'VGen' },
  ];

  it('shows 100% of Coordinator-created Slot A briefs (UUID, acc-slug, legacy name) to Tier 4 AdminA with 0 Slot B leakage', () => {
    expect(expandCanonicalStudioDbAliases('clove')).toEqual(
      expect.arrayContaining(['clove'])
    );

    const coordinatorBriefs = [
      {
        id: 'b-1',
        accountId: SLOT_A_UUID,
        accountName: 'Clove Alpha · Ko-fi',
        createdBy: COORD_ID,
      },
      {
        id: 'b-2',
        accountId: 'acc-clove-alpha',
        accountName: 'Clove Alpha',
        createdBy: COORD_ID,
      },
      {
        id: 'b-3',
        accountId: 'acc-clove-alpha-9f2a',
        accountName: 'Clove Alpha / AdminA',
        createdBy: COORD_ID,
      },
      {
        id: 'b-4',
        accountId: 'acc-clove-alpha-1234',
        accountName: 'Clove Alpha',
        createdBy: COORD_ID,
      },
      {
        id: 'b-5',
        accountId: 'Clove Alpha',
        accountName: 'Clove Alpha · Ko-fi',
        createdBy: COORD_ID,
      },
      {
        id: 'b-6',
        accountId: '',
        accountName: 'Clove Alpha · Ko-fi',
        createdBy: COORD_ID,
      },
      {
        id: 'b-7',
        accountId: SLOT_A_UUID,
        accountName: 'Clove Alpha',
        createdBy: COORD_ID,
      },
      {
        id: 'b-8',
        accountId: 'clove alpha',
        accountName: 'Clove Alpha / Ko-fi',
        createdBy: COORD_ID,
      },
      // Non-Clove-Alpha briefs (must stay strictly invisible to AdminA!)
      {
        id: 'l-1',
        accountId: SLOT_B_UUID,
        accountName: 'Clove Beta · VGen',
        createdBy: COORD_ID,
      },
      {
        id: 'l-2',
        accountId: 'acc-clove-beta',
        accountName: 'Clove Beta',
        createdBy: COORD_ID,
      },
    ];

    const visibleToAdminA = coordinatorBriefs.filter((b) =>
      matchesAccountIdentity(
        { accountId: b.accountId, accountName: b.accountName },
        CLOVE_ACCOUNTS[0]!,
        CLOVE_ACCOUNTS
      )
    );
    expect(visibleToAdminA.map((b) => b.id)).toEqual([
      'b-1',
      'b-2',
      'b-3',
      'b-4',
      'b-5',
      'b-6',
      'b-7',
      'b-8',
    ]);

    const syncVisibleToAdminA = filterOutsourceEntriesForTier4Sync(
      coordinatorBriefs,
      {
        isTier4Admin: true,
        allowedAccountIds: [SLOT_A_UUID],
        studioAccounts: CLOVE_ACCOUNTS,
        actorUserId: ADMIN_FOUR_ID,
      }
    );
    expect(syncVisibleToAdminA).toHaveLength(8);

    // Even if a brief has corrupted accountName='Clove Alpha' but accountId='acc-clove-beta', Beta never leaks
    expect(
      isOutsourceEntryOwnedByAccounts(
        {
          id: 'corrupt-cross',
          accountId: SLOT_B_UUID,
          accountName: 'Clove Alpha',
          createdBy: COORD_ID,
        },
        {
          allowedAccountIds: new Set([SLOT_A_UUID]),
          ownedStudioAccounts: [CLOVE_ACCOUNTS[0]!],
          allStudioAccounts: CLOVE_ACCOUNTS,
          actorUserId: ADMIN_FOUR_ID,
        }
      )
    ).toBe(false);
  });

  it('ships idempotent Santer RLS migration allowing Tier 4 account-based SELECT on coordinator-created outsource_projects', () => {
    const sqlPath = path.join(
      process.cwd(),
      'supabase/migrations/001_santer_schema.sql'
    );
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.expand_studio_aliases');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.tier4_can_access_outsource_project');
    expect(sql).toContain('synestra');
    expect(sql).toContain('imajiro');
    expect(sql).toContain('clove');
    expect(sql).toContain('graviora');
    expect(sql).toContain('outsource_projects_select_rbac');
    expect(sql).toContain('outsource_projects_write_rbac');
  });
});
