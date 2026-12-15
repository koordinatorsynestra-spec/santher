import { describe, expect, it } from 'vitest';
import {
  addCategoryGroup,
  addItemToGroup,
  addSubgroupToGroup,
  buildOpenMonthStarterExpenseGroups,
  buildOrderedExpenseGroupsFromDb,
  CANONICAL_STARTER_STAFF_ITEMS,
  cloneExpenseGroupsFromPreviousPeriod,
  computeVisualFFRowNumbers,
  deduplicateDbFFItems,
  deleteCategoryGroup,
  deleteSubgroupInGroup,
  formatFFCategoryTitle,
  getPreviousPeriodKey,
  hasPersistedFFExpenseItems,
  moveCategoryGroup,
  moveItemWithinSubgroup,
  moveSubgroupInGroup,
  renameCategoryGroup,
  renameSubgroupInGroup,
  reorderCategoryGroupToTarget,
  reorderSubgroupToTarget,
  stripFFCategoryPrefix,
  syncMembersIntoTimInternalGroup,
  type DbFFItemLike,
  type FFExpenseGroupLike,
} from '@/lib/ff-utils';
import { calculateStudioFFSummary } from '@/lib/finance-engine';
import { liveDbRowBuilders } from '@/lib/supabase/live-sync';
import {
  canAccessInventoryRoute,
  getInventoryAllowedStudioSlugs,
  isRouteAllowedForUser,
} from '@/lib/auth/session-guard';

describe('FIX 5: FF Replace-Only Hydration & Deduplication (Zero 2x CPM on Hard Refresh)', () => {
  it('collapses legacy twin duplicate rows on hydration, preserves exact DB UUIDs, and never doubles CPM', () => {
    const dbRowsWithLegacyTwins: DbFFItemLike[] = [
      {
        id: '11111111-1111-4111-a111-111111111111',
        period_key: '2026-11',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Ihsan',
        label: 'Gaji Pokok',
        idr_amount: 3_000_000,
        is_paid: true,
        subgroup_order: 0,
        sort_order: 1,
      },
      {
        id: '22222222-2222-4222-a222-222222222222',
        period_key: '2026-11',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Farid',
        label: 'Gaji Pokok',
        idr_amount: 2_500_000,
        is_paid: false,
        subgroup_order: 1,
        sort_order: 2,
      },
      // Legacy twin duplicates caused by prior seed vs db-grp ID drift
      {
        id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
        period_key: '2026-11',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Ihsan',
        label: 'Gaji Pokok',
        idr_amount: 3_000_000,
        is_paid: true,
        subgroup_order: 0,
        sort_order: 10,
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb',
        period_key: '2026-11',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Farid',
        label: 'Gaji Pokok',
        idr_amount: 2_500_000,
        is_paid: false,
        subgroup_order: 1,
        sort_order: 11,
      },
    ];

    const { groups, duplicateIdsToDelete } =
      buildOrderedExpenseGroupsFromDb(dbRowsWithLegacyTwins);

    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(2);
    expect(groups[0].items.map((i) => i.id)).toEqual([
      '11111111-1111-4111-a111-111111111111',
      '22222222-2222-4222-a222-222222222222',
    ]);
    expect(duplicateIdsToDelete).toEqual([
      'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb',
    ]);

    const summary = calculateStudioFFSummary(
      groups.flatMap((g) => g.items),
      [{ amount: 10_000_000 }]
    );
    expect(summary.totalCpmIdr).toBe(5_500_000); // Exact 1x CPM, never 11_000_000 (2x)

    // Simulate save -> hard refresh round-trip 3 consecutive times
    let currentGroups = groups;
    for (let refresh = 0; refresh < 3; refresh += 1) {
      const upsertRows = liveDbRowBuilders.buildFFExpenseRows({
        periodKey: '2026-11',
        dbStudioId: 'imajiro',
        fxRate: 17000,
        expenseGroups: currentGroups,
      }) as unknown as DbFFItemLike[];

      const rehydrated = buildOrderedExpenseGroupsFromDb(upsertRows);
      expect(rehydrated.duplicateIdsToDelete).toEqual([]);
      expect(rehydrated.groups[0].items).toHaveLength(2);
      expect(rehydrated.groups[0].items.map((i) => i.id)).toEqual([
        '11111111-1111-4111-a111-111111111111',
        '22222222-2222-4222-a222-222222222222',
      ]);
      currentGroups = rehydrated.groups;
    }

    const afterHardRefreshCpm = calculateStudioFFSummary(
      currentGroups.flatMap((g) => g.items),
      []
    ).totalCpmIdr;
    expect(afterHardRefreshCpm).toBe(5_500_000);
  });

  it('does NOT accidentally collapse two freshly added empty rows', () => {
    const blankRows: DbFFItemLike[] = [
      {
        id: '11111111-1111-4111-a111-111111111111',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '2. Operasional',
        person_name: null,
        label: '',
        idr_amount: 0,
        is_paid: false,
        sort_order: 1,
      },
      {
        id: '22222222-2222-4222-a222-222222222222',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '2. Operasional',
        person_name: null,
        label: '',
        idr_amount: 0,
        is_paid: false,
        sort_order: 2,
      },
    ];
    const { deduped, duplicateIdsToDelete } = deduplicateDbFFItems(blankRows);
    expect(deduped).toHaveLength(2);
    expect(duplicateIdsToDelete).toHaveLength(0);
  });
});

describe('FIX 9: FF Sequential Auto-Numbering (#1..#N) & Subgroup/Row Reordering', () => {
  it('assigns strict sequential #1..#N when adding a row inside the first subgroup (zero #21 jump)', () => {
    const initialGroup: FFExpenseGroupLike = {
      id: 'ff-cat-tim-internal',
      title: '1. Tim Internal & Tunjangan',
      isOpen: true,
      items: [
        { id: 'a1', name: 'Gaji', amount: 2_000_000, is_paid: true, subGroup: 'Arif' },
        { id: 'a2', name: 'Bonus', amount: 500_000, is_paid: false, subGroup: 'Arif' },
        { id: 'b1', name: 'Gaji', amount: 1_800_000, is_paid: true, subGroup: 'Budi' },
        { id: 'c1', name: 'Gaji', amount: 1_500_000, is_paid: false, subGroup: 'Citra' },
      ],
    };

    // Add a new row inside the FIRST subgroup ("Arif")
    const updatedGroup = addItemToGroup(
      initialGroup,
      'Arif',
      'Tunjangan Internet',
      () => 'a3'
    );
    const numbers = computeVisualFFRowNumbers([updatedGroup]);

    // Visual order MUST be: a1 (#1), a2 (#2), a3 (#3), b1 (#4), c1 (#5)
    expect(numbers.get('a1')).toBe(1);
    expect(numbers.get('a2')).toBe(2);
    expect(numbers.get('a3')).toBe(3); // Immediately follows #2, NOT #5!
    expect(numbers.get('b1')).toBe(4);
    expect(numbers.get('c1')).toBe(5);
  });

  it('reorders subgroups and rows with ↑/↓ while preserving total CPM and persisting subgroup_order & sort_order', () => {
    let group: FFExpenseGroupLike = {
      id: 'ff-cat-tim-internal',
      title: '1. Tim Internal & Tunjangan',
      isOpen: true,
      items: [
        { id: '11111111-1111-4111-a111-111111111111', name: 'Gaji', amount: 2_000_000, is_paid: true, subGroup: 'Arif' },
        { id: '22222222-2222-4222-a222-222222222222', name: 'Bonus', amount: 400_000, is_paid: false, subGroup: 'Arif' },
        { id: '33333333-3333-4333-a333-333333333333', name: 'Gaji', amount: 1_600_000, is_paid: true, subGroup: 'Budi' },
      ],
    };

    const cpmBefore = calculateStudioFFSummary(group.items, []).totalCpmIdr;
    expect(cpmBefore).toBe(4_000_000);

    // Move subgroup "Budi" UP above "Arif"
    group = moveSubgroupInGroup(group, 'Budi', -1);
    // Move "Bonus" UP above "Gaji" inside "Arif"
    group = moveItemWithinSubgroup(
      group,
      '22222222-2222-4222-a222-222222222222',
      -1
    );

    const nums = computeVisualFFRowNumbers([group]);
    expect(nums.get('33333333-3333-4333-a333-333333333333')).toBe(1); // Budi
    expect(nums.get('22222222-2222-4222-a222-222222222222')).toBe(2); // Arif - Bonus
    expect(nums.get('11111111-1111-4111-a111-111111111111')).toBe(3); // Arif - Gaji

    // Persist through buildFFExpenseRows -> rehydrate via buildOrderedExpenseGroupsFromDb
    const persistedRows = liveDbRowBuilders.buildFFExpenseRows({
      periodKey: '2026-11',
      dbStudioId: 'clove',
      fxRate: 17000,
      expenseGroups: [group],
    }) as unknown as DbFFItemLike[];

    expect(persistedRows.map((r) => [r.person_name, r.label, r.subgroup_order, r.sort_order])).toEqual([
      ['Budi', 'Gaji', 0, 1],
      ['Arif', 'Bonus', 1, 2],
      ['Arif', 'Gaji', 1, 3],
    ]);

    const rehydrated = buildOrderedExpenseGroupsFromDb(persistedRows).groups[0];
    expect(rehydrated.items.map((i) => `${i.subGroup}:${i.name}`)).toEqual([
      'Budi:Gaji',
      'Arif:Bonus',
      'Arif:Gaji',
    ]);
    expect(calculateStudioFFSummary(rehydrated.items, []).totalCpmIdr).toBe(
      cpmBefore
    );
  });

  it('supports adding, renaming, deleting subgroups and syncing HR members without duplicating existing subgroups', () => {
    let group: FFExpenseGroupLike = {
      id: 'ff-cat-tim-internal',
      title: '1. Tim Internal & Tunjangan',
      isOpen: true,
      items: [],
    };

    const addRes = addSubgroupToGroup(group, 'Raka', 'Gaji', () => 'id-raka');
    expect(addRes.added).toBe(true);
    group = addRes.group;

    // Duplicate subgroup blocked
    expect(addSubgroupToGroup(group, 'raka', 'Gaji').added).toBe(false);

    // Sync from HR adds only missing members
    const syncRes = syncMembersIntoTimInternalGroup(
      group,
      ['Raka', 'Nadia', 'Dimas'],
      () => `id-${Math.random().toString(36).slice(2, 8)}`
    );
    expect(syncRes.addedNames).toEqual(['Nadia', 'Dimas']);
    group = syncRes.group;
    expect(group.items).toHaveLength(3);

    // Rename & delete subgroup
    group = renameSubgroupInGroup(group, 'Raka', 'Raka Pratama');
    expect(group.items.some((i) => i.subGroup === 'Raka Pratama')).toBe(true);

    const delRes = deleteSubgroupInGroup(group, 'Raka Pratama');
    expect(delRes.removedIds).toEqual(['id-raka']);
    expect(delRes.group.items).toHaveLength(2);
  });
});

describe('FIX 3, FIX 7, FIX 8: Tightened RBAC for Info & Dokumen, Renstra, and Inventaris Studio', () => {
  it('blocks Tier 4 (both regular Admin and PIC Keuangan) from Info & Dokumen and Renstra, while allowing Tiers 1-3', () => {
    for (const tier of [1, 2, 3]) {
      expect(isRouteAllowedForUser('/dashboard/ops/hub', tier, [], ['imajiro'])).toBe(true);
      expect(isRouteAllowedForUser('/dashboard/ops/renstra', tier, [], ['imajiro'])).toBe(true);
      expect(isRouteAllowedForUser('/dashboard/rnd', tier, [], ['imajiro'])).toBe(true);
    }

    // Tier 4 regular Admin
    expect(isRouteAllowedForUser('/dashboard/ops/hub', 4, [], ['imajiro'])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/renstra', 4, [], ['imajiro'])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/rnd', 4, [], ['imajiro'])).toBe(false);

    // Tier 4 PIC Keuangan still blocked from Info & Dokumen and Renstra
    expect(isRouteAllowedForUser('/dashboard/ops/hub', 4, ['synestra'], ['clove'], ['santer'])).toBe(false);
    expect(isRouteAllowedForUser('/dashboard/ops/renstra', 4, ['synestra'], ['clove'], ['santer'])).toBe(false);
  });

  it('scopes Inventaris Studio strictly to Santer household_access holders and filters allowed studios', () => {
    // Tier 1: allowed & sees all 4 Santer units
    expect(isRouteAllowedForUser('/dashboard/finance/inventory', 1)).toBe(true);
    expect(getInventoryAllowedStudioSlugs(1)).toHaveLength(4);

    // Tier 3 Koordinator WITHOUT household_access -> strictly BLOCKED
    expect(isRouteAllowedForUser('/dashboard/finance/inventory', 3, [], ['imajiro'], [])).toBe(false);
    expect(canAccessInventoryRoute(3, ['imajiro'], [])).toBe(false);
    expect(getInventoryAllowedStudioSlugs(3, ['imajiro'], [])).toEqual([]);

    // Tier 4 Admin WITHOUT household_access -> strictly BLOCKED
    expect(isRouteAllowedForUser('/dashboard/finance/inventory', 4, [], ['imajiro'], [])).toBe(false);

    // Tier 2 & Tier 4 with household_access: ['santer'] -> ALLOWED, sees all 4 Santer units
    expect(isRouteAllowedForUser('/dashboard/finance/inventory', 2, [], ['synestra', 'graviora'], ['santer'])).toBe(true);
    expect(isRouteAllowedForUser('/dashboard/finance/inventory', 4, ['graviora'], ['graviora'], ['santer'])).toBe(true);
    expect(getInventoryAllowedStudioSlugs(4, ['graviora'], ['santer'])).toEqual([
      'synestra',
      'imajiro',
      'clove',
      'graviora',
    ]);
  });
});

describe('FF Auto Sequential Category Numbering, Category CRUD & Drag-and-Drop Reordering', () => {
  it('re-numbers categories strictly sequentially (1..5) with zero 2 -> 4 gap when SHU Pendamping is absent', () => {
    const dbRowsWithGap: DbFFItemLike[] = [
      {
        id: '10000000-0000-4000-a000-000000000001',
        period_key: '2026-11',
        studio_id: 'graviora',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Rafi',
        label: 'Gaji',
        idr_amount: 2_500_000,
        is_paid: true,
        subgroup_order: 0,
        sort_order: 1,
      },
      {
        id: '10000000-0000-4000-a000-000000000002',
        period_key: '2026-11',
        studio_id: 'graviora',
        item_type: 'expense',
        category: '2. Pendamping / Mentor',
        person_name: null,
        label: 'Fee Pendamping',
        idr_amount: 500_000,
        is_paid: false,
        subgroup_order: 9999,
        sort_order: 2,
      },
      // Category 3 (SHU Pendamping / Mentor) intentionally absent in unit without SHU pool
      {
        id: '10000000-0000-4000-a000-000000000004',
        period_key: '2026-11',
        studio_id: 'graviora',
        item_type: 'expense',
        category: '4. Support System',
        person_name: null,
        label: 'Internet & Listrik',
        idr_amount: 750_000,
        is_paid: true,
        subgroup_order: 9999,
        sort_order: 3,
      },
      {
        id: '10000000-0000-4000-a000-000000000005',
        period_key: '2026-11',
        studio_id: 'graviora',
        item_type: 'expense',
        category: '5. Subscription / Langganan',
        person_name: null,
        label: 'Adobe CC',
        idr_amount: 350_000,
        is_paid: false,
        subgroup_order: 9999,
        sort_order: 4,
      },
      {
        id: '10000000-0000-4000-a000-000000000006',
        period_key: '2026-11',
        studio_id: 'graviora',
        item_type: 'expense',
        category: '6. Lainnya',
        person_name: null,
        label: 'ATK',
        idr_amount: 100_000,
        is_paid: false,
        subgroup_order: 9999,
        sort_order: 5,
      },
    ];

    expect(stripFFCategoryPrefix('4. Support System')).toBe('Support System');
    expect(formatFFCategoryTitle('4. Support System', 2)).toBe(
      '3. Support System'
    );

    const { groups } = buildOrderedExpenseGroupsFromDb(dbRowsWithGap);
    expect(groups.map((g) => g.title)).toEqual([
      '1. Tim Internal & Tunjangan',
      '2. Pendamping / Mentor',
      '3. Support System',
      '4. Subscription / Langganan',
      '5. Lainnya',
    ]);

    const rowNumbers = computeVisualFFRowNumbers(groups);
    expect(Array.from(rowNumbers.values())).toEqual([1, 2, 3, 4, 5]);
  });

  it('adds, renames, deletes, and drag/arrow reorders categories & sub-bagian while preserving exact visual order and CPM across DB round-trip', () => {
    let groups: FFExpenseGroupLike[] = [
      {
        id: 'ff-cat-tim-internal',
        title: '1. Tim Internal & Tunjangan',
        isOpen: true,
        items: [
          {
            id: '11111111-1111-4111-a111-111111111111',
            name: 'Gaji',
            amount: 2_000_000,
            is_paid: true,
            subGroup: 'Arif',
          },
          {
            id: '22222222-2222-4222-a222-222222222222',
            name: 'Gaji',
            amount: 1_800_000,
            is_paid: true,
            subGroup: 'Budi',
          },
          {
            id: '33333333-3333-4333-a333-333333333333',
            name: 'Gaji',
            amount: 1_500_000,
            is_paid: false,
            subGroup: 'Citra',
          },
        ],
      },
      {
        id: 'ff-cat-support-system',
        title: '4. Support System',
        isOpen: true,
        items: [
          {
            id: '44444444-4444-4444-a444-444444444444',
            name: 'Listrik',
            amount: 600_000,
            is_paid: true,
          },
        ],
      },
    ];

    // 1. Add new category ("Marketing & Ads") with starter row
    const addRes = addCategoryGroup(
      groups,
      'Marketing & Ads',
      'Iklan Meta',
      () => '55555555-5555-4555-a555-555555555555'
    );
    expect(addRes.added).toBe(true);
    groups = addRes.groups;
    expect(groups.map((g) => g.title)).toEqual([
      '1. Tim Internal & Tunjangan',
      '2. Support System',
      '3. Marketing & Ads',
    ]);

    // Update starter row amount
    groups = groups.map((g) =>
      g.id === addRes.groupId
        ? {
            ...g,
            items: g.items.map((it) => ({ ...it, amount: 900_000 })),
          }
        : g
    );

    // 2. Rename new category
    groups = renameCategoryGroup(
      groups,
      addRes.groupId!,
      'Growth & Marketing'
    );
    expect(groups[2].title).toBe('3. Growth & Marketing');

    // 3. Drag-and-drop reorder category #3 ("Growth & Marketing") to position #1
    groups = reorderCategoryGroupToTarget(
      groups,
      addRes.groupId!,
      'ff-cat-tim-internal'
    );
    expect(groups.map((g) => g.title)).toEqual([
      '1. Growth & Marketing',
      '2. Tim Internal & Tunjangan',
      '3. Support System',
    ]);

    // 4. Arrow-move "Support System" UP above "Tim Internal"
    groups = moveCategoryGroup(groups, 'ff-cat-support-system', -1);
    expect(groups.map((g) => g.title)).toEqual([
      '1. Growth & Marketing',
      '2. Support System',
      '3. Tim Internal & Tunjangan',
    ]);

    // 5. Drag-and-drop reorder subgroup "Citra" onto "Arif" inside "Tim Internal"
    groups = groups.map((g) =>
      g.id === 'ff-cat-tim-internal'
        ? reorderSubgroupToTarget(g, 'Citra', 'Arif')
        : g
    );

    const expectedTotalCpm = calculateStudioFFSummary(
      groups.flatMap((g) => g.items),
      []
    ).totalCpmIdr;
    expect(expectedTotalCpm).toBe(6_800_000);

    // Verify visual row numbers #1..#5
    const nums = computeVisualFFRowNumbers(groups);
    expect(nums.get('55555555-5555-4555-a555-555555555555')).toBe(1); // Growth & Marketing
    expect(nums.get('44444444-4444-4444-a444-444444444444')).toBe(2); // Support System
    expect(nums.get('33333333-3333-4333-a333-333333333333')).toBe(3); // Tim Internal -> Citra
    expect(nums.get('11111111-1111-4111-a111-111111111111')).toBe(4); // Tim Internal -> Arif
    expect(nums.get('22222222-2222-4222-a222-222222222222')).toBe(5); // Tim Internal -> Budi

    // 6. Round-trip persist via buildFFExpenseRows -> hard-refresh hydrate via buildOrderedExpenseGroupsFromDb
    const persisted = liveDbRowBuilders.buildFFExpenseRows({
      periodKey: '2026-11',
      dbStudioId: 'graviora',
      fxRate: 17000,
      expenseGroups: groups,
    }) as unknown as DbFFItemLike[];

    const rehydrated = buildOrderedExpenseGroupsFromDb(persisted);
    expect(rehydrated.duplicateIdsToDelete).toEqual([]);
    expect(rehydrated.groups.map((g) => g.title)).toEqual([
      '1. Growth & Marketing',
      '2. Support System',
      '3. Tim Internal & Tunjangan',
    ]);
    expect(
      rehydrated.groups[2].items.map((it) => `${it.subGroup}:${it.name}`)
    ).toEqual(['Citra:Gaji', 'Arif:Gaji', 'Budi:Gaji']);
    expect(
      calculateStudioFFSummary(
        rehydrated.groups.flatMap((g) => g.items),
        []
      ).totalCpmIdr
    ).toBe(expectedTotalCpm);

    // 7. Delete category #2 ("Support System") -> remaining re-number cleanly 1., 2. & returns deleted item ID
    const delRes = deleteCategoryGroup(rehydrated.groups, rehydrated.groups[1].id);
    expect(delRes.removedIds).toEqual(['44444444-4444-4444-a444-444444444444']);
    expect(delRes.groups.map((g) => g.title)).toEqual([
      '1. Growth & Marketing',
      '2. Tim Internal & Tunjangan',
    ]);
    expect(
      calculateStudioFFSummary(
        delRes.groups.flatMap((g) => g.items),
        []
      ).totalCpmIdr
    ).toBe(6_200_000);
  });
});

describe('FF Starter Template (Blank OPEN Month) & 1-Click Copy Previous Month', () => {
  it('builds the 6-category Rp 0 Unpaid starter template on blank OPEN month (0 DB rows) with totalCpm === 0 and never merges onto existing DB rows', () => {
    expect(getPreviousPeriodKey('2026-11')).toBe('2026-10');
    expect(getPreviousPeriodKey('2026-01')).toBe('2025-12');
    expect(getPreviousPeriodKey('invalid')).toBeNull();

    // Empty OPEN month hydrated with 0 DB rows has no persisted items
    const emptyHydrated = buildOrderedExpenseGroupsFromDb([]).groups;
    expect(hasPersistedFFExpenseItems(emptyHydrated)).toBe(false);

    // Build starter draft pre-grouped with studio HR staff & active talents
    let uuidSeq = 1;
    const nextUuid = () =>
      `00000000-0000-4000-a000-${String(uuidSeq++).padStart(12, '0')}`;
    const starterWithStaff = buildOpenMonthStarterExpenseGroups(
      ['Ihsan', 'Farid', 'ihsan'], // duplicate case-insensitive ignored
      nextUuid
    );

    expect(starterWithStaff.map((g) => g.title)).toEqual([
      '1. Tim Internal & Tunjangan',
      '2. Pendamping / Mentor',
      '3. SHU Pendamping / Mentor',
      '4. Support System',
      '5. Subscription / Langganan',
      '6. Lainnya',
    ]);

    // Tim Internal pre-grouped with 2 unique staff x 5 canonical items = 10 rows
    expect(starterWithStaff[0].items).toHaveLength(
      2 * CANONICAL_STARTER_STAFF_ITEMS.length
    );
    expect(
      starterWithStaff[0].items
        .filter((it) => it.subGroup === 'Ihsan')
        .map((it) => it.name)
    ).toEqual([...CANONICAL_STARTER_STAFF_ITEMS]);
    expect(
      starterWithStaff[0].items
        .filter((it) => it.subGroup === 'Farid')
        .map((it) => it.name)
    ).toEqual([...CANONICAL_STARTER_STAFF_ITEMS]);

    // Categories 2..6 each have 1 Rp 0 Unpaid starter row
    for (let i = 1; i < 6; i += 1) {
      expect(starterWithStaff[i].items).toHaveLength(1);
    }

    // Strict zero fake CPM & all Unpaid
    const allStarterItems = starterWithStaff.flatMap((g) => g.items);
    expect(allStarterItems.every((it) => it.amount === 0 && !it.is_paid)).toBe(
      true
    );
    expect(calculateStudioFFSummary(allStarterItems, []).totalCpmIdr).toBe(0);

    // Fallback when no HR staff matched yet -> 1 blank starter row in Tim Internal
    const starterWithoutStaff = buildOpenMonthStarterExpenseGroups([], nextUuid);
    expect(starterWithoutStaff).toHaveLength(6);
    expect(starterWithoutStaff[0].items).toHaveLength(1);
    expect(
      calculateStudioFFSummary(
        starterWithoutStaff.flatMap((g) => g.items),
        []
      ).totalCpmIdr
    ).toBe(0);

    // FIX 5 protection: as soon as DB has >= 1 row, hasPersistedFFExpenseItems is true (starter NEVER merges)
    const savedDbRow: DbFFItemLike[] = [
      {
        id: '99999999-9999-4999-a999-999999999999',
        period_key: '2026-11',
        studio_id: 'imajiro',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Ihsan',
        label: 'Gaji',
        idr_amount: 3_000_000,
        is_paid: false,
        subgroup_order: 0,
        sort_order: 1,
      },
    ];
    const hydratedFromDb = buildOrderedExpenseGroupsFromDb(savedDbRow).groups;
    expect(hasPersistedFFExpenseItems(hydratedFromDb)).toBe(true);
    expect(hydratedFromDb).toHaveLength(1);
    expect(hydratedFromDb[0].items).toHaveLength(1);
  });

  it('copies previous month categories/subgroups/amounts with 100% is_paid === false, brand-new UUIDs, exact 1x CPM, and survives hard refresh cleanly', () => {
    const octoberDbRows: DbFFItemLike[] = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-aaaa-000000000001',
        period_key: '2026-10',
        studio_id: 'clove',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Rafi',
        label: 'Gaji',
        idr_amount: 2_500_000,
        is_paid: true,
        subgroup_order: 0,
        sort_order: 1,
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-aaaa-000000000002',
        period_key: '2026-10',
        studio_id: 'clove',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Rafi',
        label: 'Makan Siang',
        idr_amount: 400_000,
        is_paid: true,
        subgroup_order: 0,
        sort_order: 2,
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-aaaa-000000000003',
        period_key: '2026-10',
        studio_id: 'clove',
        item_type: 'expense',
        category: '1. Tim Internal & Tunjangan',
        person_name: 'Nadia',
        label: 'Gaji',
        idr_amount: 2_000_000,
        is_paid: true,
        subgroup_order: 1,
        sort_order: 3,
      },
      // Category 3 intentionally absent in October -> re-numbered sequentially in November
      {
        id: 'aaaaaaaa-aaaa-4aaa-aaaa-000000000004',
        period_key: '2026-10',
        studio_id: 'clove',
        item_type: 'expense',
        category: '4. Support System',
        person_name: null,
        label: 'Internet Kantor',
        idr_amount: 600_000,
        is_paid: true,
        subgroup_order: 9999,
        sort_order: 4,
      },
    ];

    const octCpm = calculateStudioFFSummary(
      octoberDbRows.map((r) => ({ amount: r.idr_amount, is_paid: r.is_paid })),
      []
    ).totalCpmIdr;
    expect(octCpm).toBe(5_500_000);

    let cloneSeq = 1;
    const clonedForNov = cloneExpenseGroupsFromPreviousPeriod(
      octoberDbRows,
      () => `bbbbbbbb-bbbb-4bbb-abbb-${String(cloneSeq++).padStart(12, '0')}`
    );

    // 1. Sequential categories (no gap)
    expect(clonedForNov.map((g) => g.title)).toEqual([
      '1. Tim Internal & Tunjangan',
      '2. Support System',
    ]);

    // 2. Brand-new UUIDs (zero overlap with October IDs)
    const octIds = new Set(octoberDbRows.map((r) => r.id));
    const novItems = clonedForNov.flatMap((g) => g.items);
    expect(novItems).toHaveLength(4);
    expect(novItems.every((it) => !octIds.has(it.id))).toBe(true);

    // 3. 100% is_paid === false & exact 1x CPM
    expect(novItems.every((it) => it.is_paid === false)).toBe(true);
    const novSummary = calculateStudioFFSummary(novItems, []);
    expect(novSummary.totalCpmIdr).toBe(5_500_000);
    expect(novSummary.totalPaidCpmIdr).toBe(0);
    expect(novSummary.totalUnpaidCpmIdr).toBe(5_500_000);

    // 4. Sequential #1..#4 row numbers
    const rowNumbers = computeVisualFFRowNumbers(clonedForNov);
    expect(Array.from(rowNumbers.values())).toEqual([1, 2, 3, 4]);

    // 5. Persist to 2026-11 via buildFFExpenseRows -> simulate hard refresh hydration
    const persistedNovRows = liveDbRowBuilders.buildFFExpenseRows({
      periodKey: '2026-11',
      dbStudioId: 'clove',
      fxRate: 17000,
      expenseGroups: clonedForNov,
    }) as unknown as DbFFItemLike[];

    const rehydratedNov = buildOrderedExpenseGroupsFromDb(persistedNovRows);
    expect(rehydratedNov.duplicateIdsToDelete).toEqual([]);
    expect(rehydratedNov.groups.map((g) => g.title)).toEqual([
      '1. Tim Internal & Tunjangan',
      '2. Support System',
    ]);
    expect(
      rehydratedNov.groups[0].items.map((it) => `${it.subGroup}:${it.name}:${it.is_paid}`)
    ).toEqual([
      'Rafi:Gaji:false',
      'Rafi:Makan Siang:false',
      'Nadia:Gaji:false',
    ]);
    expect(
      calculateStudioFFSummary(
        rehydratedNov.groups.flatMap((g) => g.items),
        []
      ).totalCpmIdr
    ).toBe(5_500_000); // Exact 1x CPM after hard refresh, never 2x
  });

  it('persists + Tambah Kategori and + Tambah Sub-Bagian / Orang starter rows cleanly through buildFFExpenseRows -> buildOrderedExpenseGroupsFromDb round-trip without filtering or reverting', () => {
    let seq = 1;
    const nextUuid = () =>
      `cccccccc-cccc-4ccc-accc-${String(seq++).padStart(12, '0')}`;

    // Start from blank OPEN month starter draft
    let groups = buildOpenMonthStarterExpenseGroups(['Ihsan'], nextUuid);

    // 1. + Tambah Kategori ("Marketing & Ads") -> creates starter row ('Item Baru', amount: 0)
    const addedCat = addCategoryGroup(groups, 'Marketing & Ads', 'Item Baru', nextUuid);
    expect(addedCat.added).toBe(true);
    groups = addedCat.groups;
    expect(groups).toHaveLength(7);
    expect(groups[6].title).toBe('7. Marketing & Ads');
    expect(groups[6].items[0].name).toBe('Item Baru');
    expect(groups[6].items[0].amount).toBe(0);

    // 2. + Tambah Sub-Bagian / Orang ("Raka") inside new category & ("Farid") inside Tim Internal
    groups = groups.map((g) => {
      if (g.id === groups[0].id) {
        return addSubgroupToGroup(g, 'Farid', 'Gaji', nextUuid).group;
      }
      if (g.id === addedCat.groupId) {
        return addSubgroupToGroup(g, 'Meta Ads', 'Item Baru', nextUuid).group;
      }
      return g;
    });

    // 3. Serialize to public.ff_items rows via liveDbRowBuilders.buildFFExpenseRows
    const upsertRows = liveDbRowBuilders.buildFFExpenseRows({
      periodKey: '2026-11',
      dbStudioId: 'imajiro',
      fxRate: 17000,
      expenseGroups: groups,
    }) as unknown as DbFFItemLike[];

    // Starter rows with amount === 0 and non-empty labels MUST NOT be filtered out
    expect(
      upsertRows.some(
        (r) => r.category === '7. Marketing & Ads' && r.person_name === 'Meta Ads' && r.label === 'Item Baru'
      )
    ).toBe(true);
    expect(
      upsertRows.some(
        (r) => r.category === '7. Marketing & Ads' && r.person_name === null && r.label === 'Item Baru'
      )
    ).toBe(true);
    expect(
      upsertRows.some(
        (r) => r.category === '1. Tim Internal & Tunjangan' && r.person_name === 'Farid' && r.label === 'Gaji'
      )
    ).toBe(true);

    // 4. Rehydrate via buildOrderedExpenseGroupsFromDb (simulating hard refresh Ctrl+Shift+R)
    const rehydrated = buildOrderedExpenseGroupsFromDb(upsertRows);
    expect(rehydrated.duplicateIdsToDelete).toEqual([]);
    expect(rehydrated.groups).toHaveLength(7);
    expect(rehydrated.groups[6].title).toBe('7. Marketing & Ads');
    expect(
      rehydrated.groups[6].items.map((it) => `${it.subGroup ?? 'UNGROUPED'}:${it.name}`)
    ).toEqual(['Meta Ads:Item Baru', 'UNGROUPED:Item Baru']);
    expect(
      rehydrated.groups[0].items.some((it) => it.subGroup === 'Farid' && it.name === 'Gaji')
    ).toBe(true);

    // Sequential #1..#N item numbering intact
    const nums = computeVisualFFRowNumbers(rehydrated.groups);
    expect(Array.from(nums.values())).toEqual(
      Array.from({ length: nums.size }, (_, idx) => idx + 1)
    );
  });
});
