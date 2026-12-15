/**
 * Pure Financial Forecasting (FF) hydration, deduplication, sequential numbering,
 * and subgroup/row ordering utilities.
 *
 * Kept framework-agnostic (zero React/Supabase runtime imports) so both client UI,
 * live-sync, and automated Vitest regression suites share one source of truth.
 */

export interface DbFFItemLike {
  id: string;
  period_key?: string;
  studio_id?: string;
  item_type: 'expense' | 'revenue';
  category: string;
  person_name: string | null;
  label: string;
  usd_amount?: number;
  idr_amount: number;
  is_paid: boolean;
  sort_order: number;
  subgroup_order?: number | null;
}

export interface FFExpenseItemLike {
  id: string;
  name: string;
  amount: number;
  is_paid: boolean;
  subGroup?: string;
  subgroupOrder?: number;
  sortOrder?: number;
  syncSource?: 'payroll_db' | 'manual';
  syncKey?: string;
  syncBaselineAmount?: number;
  syncBaselineName?: string;
  isManualOverride?: boolean;
}

export interface FFExpenseGroupLike {
  id: string;
  title: string;
  isOpen: boolean;
  items: FFExpenseItemLike[];
}

export interface VisualSubgroupBucket<T extends FFExpenseItemLike = FFExpenseItemLike> {
  name: string;
  order: number;
  items: T[];
}

const UNGROUPED_SUBGROUP_ORDER = 9999;

export function generateFFItemUuid(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  const randHex = (len: number) =>
    Array.from({ length: len }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join('');
  return `${randHex(8)}-${randHex(4)}-4${randHex(3)}-a${randHex(3)}-${randHex(12)}`;
}

export function stripFFCategoryPrefix(title: string): string {
  return (title ?? '').trim().replace(/^\d+\.\s*/, '').trim();
}

export function formatFFCategoryTitle(
  title: string,
  zeroBasedIndex: number
): string {
  const clean = stripFFCategoryPrefix(title) || 'Kategori';
  return `${zeroBasedIndex + 1}. ${clean}`;
}

export function slugifyFFCategoryId(categoryTitle: string): string {
  const clean = stripFFCategoryPrefix(categoryTitle)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ff-cat-${clean || 'general'}`;
}

function normalizeKeyPart(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getCategorySortRank(title: string, firstIdx: number): [number, number] {
  const match = (title ?? '').trim().match(/^(\d+)\./);
  if (match) {
    return [Number(match[1]), firstIdx];
  }
  return [1000 + firstIdx, firstIdx];
}

/**
 * Deduplicates `public.ff_items` rows:
 *  1. Strictly drops duplicate `id` rows (case-insensitive).
 *  2. Collapses exact legacy twin rows (same studio_id, item_type, category,
 *     person_name/subgroup, label, idr_amount) when label is non-empty or
 *     idr_amount > 0 — recovering studios impacted by prior seed-vs-db-grp
 *     ID drift and returning duplicate IDs to queue for SQL DELETE.
 */
export function deduplicateDbFFItems<T extends DbFFItemLike>(
  rows: readonly T[]
): {
  deduped: T[];
  duplicateIdsToDelete: string[];
} {
  const seenIds = new Set<string>();
  const seenContentKeys = new Set<string>();
  const deduped: T[] = [];
  const duplicateIdsToDelete: string[] = [];

  // Sort deterministically by (subgroup_order, sort_order, id) so the canonical
  // earliest row always wins and twin cleanup is stable across reloads.
  const ordered = [...rows].sort((a, b) => {
    const sgA = Number.isFinite(Number(a.subgroup_order))
      ? Number(a.subgroup_order)
      : 0;
    const sgB = Number.isFinite(Number(b.subgroup_order))
      ? Number(b.subgroup_order)
      : 0;
    if (sgA !== sgB) return sgA - sgB;
    const soA = Number.isFinite(Number(a.sort_order)) ? Number(a.sort_order) : 0;
    const soB = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 0;
    if (soA !== soB) return soA - soB;
    return (a.id ?? '').localeCompare(b.id ?? '');
  });

  for (const row of ordered) {
    const cleanId = (row.id ?? '').trim().toLowerCase();
    if (cleanId) {
      if (seenIds.has(cleanId)) {
        continue;
      }
      seenIds.add(cleanId);
    }

    const labelKey = normalizeKeyPart(row.label);
    const amountKey = Math.round(Number(row.idr_amount) || 0);

    // Only collapse content-identical twins when the row has real content
    // (never collapse two freshly inserted blank rows with label === '' & amount === 0)
    if (labelKey.length > 0 || amountKey > 0) {
      const contentKey = [
        normalizeKeyPart(row.studio_id),
        normalizeKeyPart(row.item_type),
        normalizeKeyPart(row.category),
        normalizeKeyPart(row.person_name),
        labelKey,
        String(amountKey),
      ].join('||');

      if (seenContentKeys.has(contentKey)) {
        if (cleanId) {
          duplicateIdsToDelete.push(row.id);
        }
        continue;
      }
      seenContentKeys.add(contentKey);
    }

    deduped.push(row);
  }

  return { deduped, duplicateIdsToDelete };
}

/**
 * Organizes items inside a single ExpenseGroup into visual render order:
 *   1. Subgroups ordered by `subgroupOrder` ASC (falling back to first appearance)
 *      with items inside each subgroup ordered by `sortOrder` ASC.
 *   2. Ungrouped items (no `subGroup`) at the bottom in `sortOrder` ASC.
 */
export function getVisualSubgroups<T extends FFExpenseItemLike>(
  items: readonly T[]
): {
  subGroups: VisualSubgroupBucket<T>[];
  ungrouped: T[];
} {
  const subgroupMap = new Map<
    string,
    {
      name: string;
      firstIdx: number;
      explicitOrder: number | null;
      items: Array<{ item: T; origIdx: number }>;
    }
  >();
  const ungroupedWithIdx: Array<{ item: T; origIdx: number }> = [];

  items.forEach((item, idx) => {
    const sgName = (item.subGroup ?? '').trim();
    if (sgName) {
      const existing = subgroupMap.get(sgName);
      const rawOrder =
        typeof item.subgroupOrder === 'number' &&
        Number.isFinite(item.subgroupOrder)
          ? item.subgroupOrder
          : null;
      if (!existing) {
        subgroupMap.set(sgName, {
          name: sgName,
          firstIdx: idx,
          explicitOrder: rawOrder,
          items: [{ item, origIdx: idx }],
        });
      } else {
        existing.items.push({ item, origIdx: idx });
        if (
          rawOrder !== null &&
          (existing.explicitOrder === null || rawOrder < existing.explicitOrder)
        ) {
          existing.explicitOrder = rawOrder;
        }
      }
    } else {
      ungroupedWithIdx.push({ item, origIdx: idx });
    }
  });

  // Only treat explicit subgroupOrder as meaningful when at least one subgroup has a distinct order
  const bucketList = Array.from(subgroupMap.values());
  const hasDistinctExplicitOrder =
    bucketList.length > 1 &&
    new Set(
      bucketList.map((b) =>
        b.explicitOrder !== null ? b.explicitOrder : b.firstIdx
      )
    ).size > 1;

  bucketList.sort((a, b) => {
    if (hasDistinctExplicitOrder) {
      const ordA = a.explicitOrder !== null ? a.explicitOrder : a.firstIdx;
      const ordB = b.explicitOrder !== null ? b.explicitOrder : b.firstIdx;
      if (ordA !== ordB) return ordA - ordB;
    }
    return a.firstIdx - b.firstIdx;
  });

  const sortBucketItems = (
    list: Array<{ item: T; origIdx: number }>
  ): T[] => {
    const hasDistinctSort =
      list.length > 1 &&
      new Set(
        list.map((x) =>
          typeof x.item.sortOrder === 'number' &&
          Number.isFinite(x.item.sortOrder)
            ? x.item.sortOrder
            : x.origIdx
        )
      ).size > 1;

    if (!hasDistinctSort) {
      return list.map((x) => x.item);
    }
    return [...list]
      .sort((a, b) => {
        const sa =
          typeof a.item.sortOrder === 'number' &&
          Number.isFinite(a.item.sortOrder)
            ? a.item.sortOrder
            : a.origIdx;
        const sb =
          typeof b.item.sortOrder === 'number' &&
          Number.isFinite(b.item.sortOrder)
            ? b.item.sortOrder
            : b.origIdx;
        if (sa !== sb) return sa - sb;
        return a.origIdx - b.origIdx;
      })
      .map((x) => x.item);
  };

  const subGroups: VisualSubgroupBucket<T>[] = bucketList.map((b, idx) => ({
    name: b.name,
    order: idx,
    items: sortBucketItems(b.items),
  }));

  const ungrouped = sortBucketItems(ungroupedWithIdx);

  return { subGroups, ungrouped };
}

/**
 * Normalizes a group's `items` array into strict visual order and stamps fresh
 * contiguous `subgroupOrder` (0, 1, 2...; 9999 for ungrouped) and `sortOrder` (1..N).
 */
export function normalizeGroupItemsOrder<T extends FFExpenseItemLike>(
  items: readonly T[]
): T[] {
  const { subGroups, ungrouped } = getVisualSubgroups(items);
  const next: T[] = [];
  let sortSeq = 1;

  subGroups.forEach((sg, sgIdx) => {
    for (const item of sg.items) {
      next.push({
        ...item,
        subGroup: sg.name,
        subgroupOrder: sgIdx,
        sortOrder: sortSeq++,
      });
    }
  });

  for (const item of ungrouped) {
    next.push({
      ...item,
      subGroup: undefined,
      subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
      sortOrder: sortSeq++,
    });
  }

  return next;
}

/**
 * Strict replace-only hydration of `ExpenseGroup[]` from `public.ff_items` rows.
 * Preserves exact PostgreSQL `id` verbatim, deduplicates legacy twins, and sorts
 * strictly by `(subgroup_order ASC, sort_order ASC)`.
 */
export function buildOrderedExpenseGroupsFromDb(
  rows: readonly DbFFItemLike[]
): {
  groups: FFExpenseGroupLike[];
  duplicateIdsToDelete: string[];
} {
  const expenseRows = rows.filter((r) => r.item_type === 'expense');
  const { deduped, duplicateIdsToDelete } = deduplicateDbFFItems(expenseRows);

  const byCategory = new Map<
    string,
    { title: string; firstIdx: number; items: FFExpenseItemLike[] }
  >();

  deduped.forEach((row, idx) => {
    const title = (row.category ?? '').trim() || 'Lainnya';
    const existing = byCategory.get(title);
    const parsedItem: FFExpenseItemLike = {
      id: row.id,
      name: row.label ?? '',
      amount: Math.round(Number(row.idr_amount) || 0),
      is_paid: Boolean(row.is_paid),
      subGroup: row.person_name?.trim() ? row.person_name.trim() : undefined,
      subgroupOrder:
        row.subgroup_order !== null &&
        row.subgroup_order !== undefined &&
        Number.isFinite(Number(row.subgroup_order))
          ? Number(row.subgroup_order)
          : undefined,
      sortOrder: Number.isFinite(Number(row.sort_order))
        ? Number(row.sort_order)
        : idx + 1,
    };

    if (!existing) {
      byCategory.set(title, { title, firstIdx: idx, items: [parsedItem] });
    } else {
      existing.items.push(parsedItem);
    }
  });

  const sortedCategories = Array.from(byCategory.values()).sort((a, b) => {
    const [rankA, idxA] = getCategorySortRank(a.title, a.firstIdx);
    const [rankB, idxB] = getCategorySortRank(b.title, b.firstIdx);
    if (rankA !== rankB) return rankA - rankB;
    return idxA - idxB;
  });

  const usedGroupIds = new Set<string>();
  const groups: FFExpenseGroupLike[] = sortedCategories.map((cat, catIdx) => {
    const baseId = slugifyFFCategoryId(cat.title);
    let uniqueId = baseId;
    let suffix = 2;
    while (usedGroupIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix++}`;
    }
    usedGroupIds.add(uniqueId);
    return {
      id: uniqueId,
      title: formatFFCategoryTitle(cat.title, catIdx),
      isOpen: true,
      items: normalizeGroupItemsOrder(cat.items),
    };
  });

  return { groups, duplicateIdsToDelete };
}

/**
 * Computes 100% automatic sequential `#1, #2, #3...` row numbers strictly matching
 * the live rendered visual order across categories -> subgroups -> items -> ungrouped.
 * Eliminates the `#21` numbering jump when inserting rows into earlier subgroups.
 */
export function computeVisualFFRowNumbers(
  groups: readonly FFExpenseGroupLike[]
): Map<string, number> {
  const map = new Map<string, number>();
  let seq = 1;
  for (const grp of groups) {
    const { subGroups, ungrouped } = getVisualSubgroups(grp.items);
    for (const sg of subGroups) {
      for (const item of sg.items) {
        map.set(item.id, seq++);
      }
    }
    for (const item of ungrouped) {
      map.set(item.id, seq++);
    }
  }
  return map;
}

/**
 * Moves a subgroup up (`-1`) or down (`+1`) within its category group and
 * re-stamps contiguous `subgroupOrder` & `sortOrder`.
 */
export function moveSubgroupInGroup<G extends FFExpenseGroupLike>(
  group: G,
  subGroupName: string,
  direction: -1 | 1
): G {
  const { subGroups, ungrouped } = getVisualSubgroups(group.items);
  const idx = subGroups.findIndex((sg) => sg.name === subGroupName);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= subGroups.length) {
    return group;
  }

  const reordered = [...subGroups];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);

  const nextItems: FFExpenseItemLike[] = [];
  let sortSeq = 1;
  reordered.forEach((sg, sgIdx) => {
    for (const item of sg.items) {
      nextItems.push({
        ...item,
        subGroup: sg.name,
        subgroupOrder: sgIdx,
        sortOrder: sortSeq++,
      });
    }
  });
  for (const item of ungrouped) {
    nextItems.push({
      ...item,
      subGroup: undefined,
      subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
      sortOrder: sortSeq++,
    });
  }

  return { ...group, items: nextItems };
}

/**
 * Moves a single row up (`-1`) or down (`+1`) inside its subgroup (or ungrouped list)
 * and re-stamps contiguous `subgroupOrder` & `sortOrder`.
 */
export function moveItemWithinSubgroup<G extends FFExpenseGroupLike>(
  group: G,
  itemId: string,
  direction: -1 | 1
): G {
  const { subGroups, ungrouped } = getVisualSubgroups(group.items);
  let mutated = false;

  const nextSubGroups = subGroups.map((sg) => {
    const idx = sg.items.findIndex((it) => it.id === itemId);
    if (idx < 0) return sg;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= sg.items.length) return sg;
    const nextList = [...sg.items];
    const [moved] = nextList.splice(idx, 1);
    nextList.splice(targetIdx, 0, moved);
    mutated = true;
    return { ...sg, items: nextList };
  });

  let nextUngrouped = ungrouped;
  if (!mutated) {
    const idx = ungrouped.findIndex((it) => it.id === itemId);
    const targetIdx = idx + direction;
    if (idx >= 0 && targetIdx >= 0 && targetIdx < ungrouped.length) {
      nextUngrouped = [...ungrouped];
      const [moved] = nextUngrouped.splice(idx, 1);
      nextUngrouped.splice(targetIdx, 0, moved);
      mutated = true;
    }
  }

  if (!mutated) return group;

  const nextItems: FFExpenseItemLike[] = [];
  let sortSeq = 1;
  nextSubGroups.forEach((sg, sgIdx) => {
    for (const item of sg.items) {
      nextItems.push({
        ...item,
        subGroup: sg.name,
        subgroupOrder: sgIdx,
        sortOrder: sortSeq++,
      });
    }
  });
  for (const item of nextUngrouped) {
    nextItems.push({
      ...item,
      subGroup: undefined,
      subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
      sortOrder: sortSeq++,
    });
  }

  return { ...group, items: nextItems };
}

/**
 * Adds a new collapsible subgroup with 1 starter item (default: `Gaji`).
 * Prevents duplicate subgroup creation (case-insensitive).
 */
export function addSubgroupToGroup<G extends FFExpenseGroupLike>(
  group: G,
  subGroupName: string,
  starterItemName = 'Gaji',
  idFactory: () => string = generateFFItemUuid
): { group: G; added: boolean } {
  const cleanName = (subGroupName ?? '').trim();
  if (!cleanName) return { group, added: false };

  const { subGroups } = getVisualSubgroups(group.items);
  const exists = subGroups.some(
    (sg) => normalizeKeyPart(sg.name) === normalizeKeyPart(cleanName)
  );
  if (exists) return { group, added: false };

  const starter: FFExpenseItemLike = {
    id: idFactory(),
    name: starterItemName.trim() || 'Gaji',
    amount: 0,
    is_paid: false,
    subGroup: cleanName,
    subgroupOrder: subGroups.length,
    sortOrder: group.items.length + 1,
  };

  return {
    group: {
      ...group,
      isOpen: true,
      items: normalizeGroupItemsOrder([...group.items, starter]),
    },
    added: true,
  };
}

/**
 * Appends a new item inside an existing subgroup (or ungrouped) and normalizes
 * visual ordering so the new row immediately appears sequentially with no jumps.
 */
export function addItemToGroup<G extends FFExpenseGroupLike>(
  group: G,
  subGroupName?: string,
  itemName = '',
  idFactory: () => string = generateFFItemUuid
): G {
  const cleanSub = subGroupName?.trim() || undefined;
  const { subGroups, ungrouped } = getVisualSubgroups(group.items);
  const existingSgIdx = cleanSub
    ? subGroups.findIndex(
        (sg) => normalizeKeyPart(sg.name) === normalizeKeyPart(cleanSub)
      )
    : -1;

  const newItem: FFExpenseItemLike = {
    id: idFactory(),
    name: itemName,
    amount: 0,
    is_paid: false,
    subGroup: existingSgIdx >= 0 ? subGroups[existingSgIdx].name : cleanSub,
    subgroupOrder:
      existingSgIdx >= 0
        ? existingSgIdx
        : cleanSub
          ? subGroups.length
          : UNGROUPED_SUBGROUP_ORDER,
    sortOrder:
      existingSgIdx >= 0
        ? subGroups[existingSgIdx].items.length + 1
        : cleanSub
          ? 1
          : ungrouped.length + 1,
  };

  return {
    ...group,
    isOpen: true,
    items: normalizeGroupItemsOrder([...group.items, newItem]),
  };
}

/**
 * Renames a subgroup cleanly across all of its items.
 */
export function renameSubgroupInGroup<G extends FFExpenseGroupLike>(
  group: G,
  oldName: string,
  newName: string
): G {
  const cleanNew = (newName ?? '').trim();
  if (!cleanNew || cleanNew === oldName) return group;

  const updated = group.items.map((it) =>
    it.subGroup === oldName ? { ...it, subGroup: cleanNew } : it
  );
  return {
    ...group,
    items: normalizeGroupItemsOrder(updated),
  };
}

/**
 * Deletes an entire subgroup and returns the removed item IDs so the caller
 * can queue explicit SQL DELETEs against `public.ff_items`.
 */
export function deleteSubgroupInGroup<G extends FFExpenseGroupLike>(
  group: G,
  subGroupName: string
): { group: G; removedIds: string[] } {
  const removedIds: string[] = [];
  const remaining: FFExpenseItemLike[] = [];

  for (const it of group.items) {
    if (it.subGroup === subGroupName) {
      removedIds.push(it.id);
    } else {
      remaining.push(it);
    }
  }

  return {
    group: {
      ...group,
      items: normalizeGroupItemsOrder(remaining),
    },
    removedIds,
  };
}

function subgroupMatchesMemberName(
  existingSubgroup: string,
  candidateName: string
): boolean {
  const a = normalizeKeyPart(existingSubgroup);
  const b = normalizeKeyPart(candidateName);
  if (!a || !b) return false;
  if (a === b) return true;
  const firstA = a.split(' ')[0] ?? '';
  const firstB = b.split(' ')[0] ?? '';
  if (firstA.length >= 4 && firstA === firstB && (a.includes(b) || b.includes(a))) {
    return true;
  }
  return false;
}

/**
 * Syncs active studio team members & talents from HR into the
 * `1. Tim Internal & Tunjangan` category without duplicating existing subgroups.
 */
export function syncMembersIntoTimInternalGroup<G extends FFExpenseGroupLike>(
  group: G,
  memberNames: readonly string[],
  idFactory: () => string = generateFFItemUuid
): { group: G; addedNames: string[] } {
  let nextGroup = group;
  const addedNames: string[] = [];

  for (const rawName of memberNames) {
    const clean = (rawName ?? '').trim();
    if (!clean) continue;

    const currentSubgroups = getVisualSubgroups(nextGroup.items).subGroups;
    const alreadyExists = currentSubgroups.some((sg) =>
      subgroupMatchesMemberName(sg.name, clean)
    );
    if (alreadyExists) continue;

    const res = addSubgroupToGroup(nextGroup, clean, 'Gaji', idFactory);
    if (res.added) {
      nextGroup = res.group;
      addedNames.push(clean);
    }
  }

  return { group: nextGroup, addedNames };
}

/**
 * Re-stamps sequential `1. `, `2. `, `3. ` prefixes across all category groups
 * and normalizes each group's internal subgroup/item ordering.
 */
export function normalizeExpenseGroupsSequential<G extends FFExpenseGroupLike>(
  groups: readonly G[]
): G[] {
  return groups.map((grp, idx) => ({
    ...grp,
    title: formatFFCategoryTitle(grp.title, idx),
    items: normalizeGroupItemsOrder(grp.items),
  }));
}

/**
 * Appends a new main category ("tab") with 1 editable starter row so it persists
 * directly to `public.ff_items` without requiring a separate categories table.
 */
export function addCategoryGroup<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  rawTitle: string,
  starterItemName = 'Item Baru',
  idFactory: () => string = generateFFItemUuid
): { groups: G[]; added: boolean; groupId: string | null } {
  const cleanTitle = stripFFCategoryPrefix(rawTitle);
  if (!cleanTitle) {
    return { groups: [...groups], added: false, groupId: null };
  }

  const existing = groups.find(
    (g) =>
      normalizeKeyPart(stripFFCategoryPrefix(g.title)) ===
      normalizeKeyPart(cleanTitle)
  );
  if (existing) {
    return { groups: [...groups], added: false, groupId: existing.id };
  }

  const usedIds = new Set(groups.map((g) => g.id));
  const baseId = slugifyFFCategoryId(cleanTitle);
  let uniqueId = baseId;
  let suffix = 2;
  while (usedIds.has(uniqueId)) {
    uniqueId = `${baseId}-${suffix++}`;
  }

  const starterItem: FFExpenseItemLike = {
    id: idFactory(),
    name: starterItemName.trim() || 'Item Baru',
    amount: 0,
    is_paid: false,
    subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
    sortOrder: 1,
  };

  const newGroup = {
    id: uniqueId,
    title: formatFFCategoryTitle(cleanTitle, groups.length),
    isOpen: true,
    items: [starterItem],
  } as G;

  return {
    groups: normalizeExpenseGroupsSequential([...groups, newGroup]),
    added: true,
    groupId: uniqueId,
  };
}

/**
 * Checks whether any category in `groups` (excluding `excludeGroupId`) already uses
 * `rawTitle` case-insensitively after stripping leading `1. `, `2. `, ... prefixes.
 */
export function hasDuplicateCategoryTitle(
  groups: readonly FFExpenseGroupLike[],
  rawTitle: string,
  excludeGroupId?: string
): boolean {
  const targetKey = normalizeKeyPart(stripFFCategoryPrefix(rawTitle));
  if (!targetKey) return false;
  return groups.some(
    (grp) =>
      grp.id !== excludeGroupId &&
      normalizeKeyPart(stripFFCategoryPrefix(grp.title)) === targetKey
  );
}

/**
 * Renames a main category ("tab") while rejecting empty or duplicate titles
 * (case-insensitive) and preserving sequential category numbering.
 */
export function renameCategoryGroupWithResult<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  groupId: string,
  rawNewTitle: string
): {
  groups: G[];
  renamed: boolean;
  reason?: 'empty' | 'duplicate' | 'not_found';
} {
  const cleanTitle = stripFFCategoryPrefix(rawNewTitle);
  if (!cleanTitle) {
    return { groups: [...groups], renamed: false, reason: 'empty' };
  }
  if (!groups.some((grp) => grp.id === groupId)) {
    return { groups: [...groups], renamed: false, reason: 'not_found' };
  }
  if (hasDuplicateCategoryTitle(groups, cleanTitle, groupId)) {
    return { groups: [...groups], renamed: false, reason: 'duplicate' };
  }

  const updated = groups.map((grp) =>
    grp.id === groupId ? { ...grp, title: cleanTitle } : grp
  );
  return {
    groups: normalizeExpenseGroupsSequential(updated),
    renamed: true,
  };
}

/**
 * Renames a main category ("tab") while keeping live sequential category numbering
 * and guarding against case-insensitive duplicate category names.
 */
export function renameCategoryGroup<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  groupId: string,
  rawNewTitle: string
): G[] {
  return renameCategoryGroupWithResult(groups, groupId, rawNewTitle).groups;
}

/**
 * Deletes a main category ("tab") and returns removed child item IDs + re-sequenced groups.
 */
export function deleteCategoryGroup<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  groupId: string
): { groups: G[]; removedIds: string[] } {
  const removedIds: string[] = [];
  const remaining: G[] = [];

  for (const grp of groups) {
    if (grp.id === groupId) {
      for (const item of grp.items) {
        removedIds.push(item.id);
      }
    } else {
      remaining.push(grp);
    }
  }

  return {
    groups: normalizeExpenseGroupsSequential(remaining),
    removedIds,
  };
}

/**
 * Moves a main category ("tab") up (`-1`) or down (`+1`) and immediately re-numbers `1., 2., 3., ...`.
 */
export function moveCategoryGroup<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  groupId: string,
  direction: -1 | 1
): G[] {
  const idx = groups.findIndex((g) => g.id === groupId);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= groups.length) {
    return [...groups];
  }

  const reordered = [...groups];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);
  return normalizeExpenseGroupsSequential(reordered);
}

/**
 * Drag-and-drop reorders a main category ("tab") onto another category's position
 * and immediately re-numbers `1., 2., 3., ...`.
 */
export function reorderCategoryGroupToTarget<G extends FFExpenseGroupLike>(
  groups: readonly G[],
  sourceGroupId: string,
  targetGroupId: string
): G[] {
  if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) {
    return [...groups];
  }
  const sourceIdx = groups.findIndex((g) => g.id === sourceGroupId);
  const targetIdx = groups.findIndex((g) => g.id === targetGroupId);
  if (sourceIdx < 0 || targetIdx < 0 || sourceIdx === targetIdx) {
    return [...groups];
  }

  const reordered = [...groups];
  const [moved] = reordered.splice(sourceIdx, 1);
  reordered.splice(targetIdx, 0, moved);
  return normalizeExpenseGroupsSequential(reordered);
}

/**
 * Drag-and-drop reorders a subgroup ("subtab") onto another subgroup's position
 * within the same category and re-stamps contiguous `subgroupOrder` & `sortOrder`.
 */
export function reorderSubgroupToTarget<G extends FFExpenseGroupLike>(
  group: G,
  sourceSubgroupName: string,
  targetSubgroupName: string
): G {
  if (
    !sourceSubgroupName ||
    !targetSubgroupName ||
    sourceSubgroupName === targetSubgroupName
  ) {
    return group;
  }

  const { subGroups, ungrouped } = getVisualSubgroups(group.items);
  const sourceIdx = subGroups.findIndex((sg) => sg.name === sourceSubgroupName);
  const targetIdx = subGroups.findIndex((sg) => sg.name === targetSubgroupName);
  if (sourceIdx < 0 || targetIdx < 0 || sourceIdx === targetIdx) {
    return group;
  }

  const reordered = [...subGroups];
  const [moved] = reordered.splice(sourceIdx, 1);
  reordered.splice(targetIdx, 0, moved);

  const nextItems: FFExpenseItemLike[] = [];
  let sortSeq = 1;
  reordered.forEach((sg, sgIdx) => {
    for (const item of sg.items) {
      nextItems.push({
        ...item,
        subGroup: sg.name,
        subgroupOrder: sgIdx,
        sortOrder: sortSeq++,
      });
    }
  });
  for (const item of ungrouped) {
    nextItems.push({
      ...item,
      subGroup: undefined,
      subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
      sortOrder: sortSeq++,
    });
  }

  return { ...group, items: nextItems };
}

export const CANONICAL_STARTER_STAFF_ITEMS = [
  'Gaji',
  'Makan Siang',
  'Komunikasi',
  'Transport',
  'Kesehatan',
] as const;

/**
 * Computes the immediately preceding accounting period key (`YYYY-MM`),
 * e.g. `'2026-11'` -> `'2026-10'`, `'2026-01'` -> `'2025-12'`.
 */
export function getPreviousPeriodKey(periodKey: string): string | null {
  const match = (periodKey ?? '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return null;
  }
  if (month === 1) {
    return `${year - 1}-12`;
  }
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

/**
 * Returns true if at least one expense category group contains a persisted item.
 * Used to distinguish an empty OPEN month (0 saved DB rows) from a hydrated/edited month.
 */
export function hasPersistedFFExpenseItems(
  groups: readonly FFExpenseGroupLike[]
): boolean {
  return groups.some((grp) => Array.isArray(grp.items) && grp.items.length > 0);
}

/**
 * Builds the 6-category Rp 0 Unpaid Starter Template for a blank OPEN month (0 DB rows).
 * Purely local draft — produces strictly `totalCpmIdr === 0` and MUST NEVER be merged
 * onto existing DB rows during hydration.
 */
export function buildOpenMonthStarterExpenseGroups(
  memberNames: readonly string[],
  idFactory: () => string = generateFFItemUuid
): FFExpenseGroupLike[] {
  const seenMembers = new Set<string>();
  const uniqueMembers: string[] = [];
  for (const raw of memberNames) {
    const clean = (raw ?? '').trim();
    if (!clean) continue;
    const key = normalizeKeyPart(clean);
    if (seenMembers.has(key)) continue;
    seenMembers.add(key);
    uniqueMembers.push(clean);
  }

  const timInternalItems: FFExpenseItemLike[] = [];
  let timSort = 1;
  if (uniqueMembers.length > 0) {
    uniqueMembers.forEach((memberName, sgIdx) => {
      for (const label of CANONICAL_STARTER_STAFF_ITEMS) {
        timInternalItems.push({
          id: idFactory(),
          name: label,
          amount: 0,
          is_paid: false,
          subGroup: memberName,
          subgroupOrder: sgIdx,
          sortOrder: timSort++,
        });
      }
    });
  } else {
    timInternalItems.push({
      id: idFactory(),
      name: 'Gaji',
      amount: 0,
      is_paid: false,
      subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
      sortOrder: 1,
    });
  }

  const starterCategories: Array<{ title: string; items: FFExpenseItemLike[] }> = [
    {
      title: '1. Tim Internal & Tunjangan',
      items: timInternalItems,
    },
    {
      title: '2. Pendamping / Mentor',
      items: [
        {
          id: idFactory(),
          name: 'Fee Pendamping / Mentor',
          amount: 0,
          is_paid: false,
          subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
          sortOrder: 1,
        },
      ],
    },
    {
      title: '3. SHU Pendamping / Mentor',
      items: [
        {
          id: idFactory(),
          name: 'SHU Pendamping / Mentor',
          amount: 0,
          is_paid: false,
          subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
          sortOrder: 1,
        },
      ],
    },
    {
      title: '4. Support System',
      items: [
        {
          id: idFactory(),
          name: 'Support System / Operasional',
          amount: 0,
          is_paid: false,
          subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
          sortOrder: 1,
        },
      ],
    },
    {
      title: '5. Subscription / Langganan',
      items: [
        {
          id: idFactory(),
          name: 'Subscription / Langganan',
          amount: 0,
          is_paid: false,
          subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
          sortOrder: 1,
        },
      ],
    },
    {
      title: '6. Lainnya',
      items: [
        {
          id: idFactory(),
          name: 'Pengeluaran Lainnya',
          amount: 0,
          is_paid: false,
          subgroupOrder: UNGROUPED_SUBGROUP_ORDER,
          sortOrder: 1,
        },
      ],
    },
  ];

  return normalizeExpenseGroupsSequential(
    starterCategories.map((cat) => ({
      id: slugifyFFCategoryId(cat.title),
      title: cat.title,
      isOpen: true,
      items: cat.items,
    }))
  );
}

/**
 * Clones expense rows from the previous accounting period into fresh target-period
 * ExpenseGroups: preserves categories (re-sequenced `1..N`), subgroups (`person_name`),
 * `subgroup_order`, `sort_order`, `label`, and `idr_amount`, generates brand-new UUIDs,
 * and forces `is_paid: false` (Unpaid) on every single cloned row.
 */
export function cloneExpenseGroupsFromPreviousPeriod(
  sourceRows: readonly DbFFItemLike[],
  idFactory: () => string = generateFFItemUuid
): FFExpenseGroupLike[] {
  const { groups: canonicalSourceGroups } =
    buildOrderedExpenseGroupsFromDb(sourceRows);

  if (canonicalSourceGroups.length === 0) {
    return [];
  }

  return normalizeExpenseGroupsSequential(
    canonicalSourceGroups.map((grp) => ({
      id: grp.id,
      title: grp.title,
      isOpen: true,
      items: grp.items.map((item) => ({
        ...item,
        id: idFactory(),
        amount: Math.max(0, Math.round(Number(item.amount) || 0)),
        is_paid: false,
      })),
    }))
  );
}
