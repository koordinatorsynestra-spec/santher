// ============================================================================
// SANTHER — RENSTRA EXECUTION BOARD PILLAR & PERSISTENCE ENGINE
// Pure TypeScript · Zero React / Supabase runtime imports · Shared by UI, Store & Tests
// ============================================================================

export type RenstraCardLabel = 'R&D' | 'Objektif' | 'Marketing' | 'DND';

export interface RenstraBoardCard {
  id: string;
  title: string;
  description: string;
  label: RenstraCardLabel;
  pic: string;
  dueDate: string;
  /** Optional pillar title snapshot kept in sync on rename/move for audit clarity. */
  pillarTitle?: string;
}

export interface RenstraBoardColumn {
  id: string;
  title: string;
  cards: RenstraBoardCard[];
}

export const RENSTRA_BOARD_ROW_TITLE = '__RENSTRA_BOARD_V1__';
export const RENSTRA_BOARD_ROW_STATUS = 'Board';

export const DEFAULT_EMPTY_RENSTRA_PILLARS: ReadonlyArray<{
  key: string;
  title: string;
}> = [
  { key: 'rd', title: 'Produksi & R&D' },
  { key: 'mkt', title: 'Marketing & SEO' },
  { key: 'fin', title: 'Finance & Ops' },
  { key: 'sdm', title: 'SDM & Culture' },
];

/**
 * Builds clean empty default Execution Board pillar columns for a studio with ZERO demo/seed cards.
 * Every new/blank OPEN month MUST start with 0 cards (`cards: []`).
 */
export function buildEmptyRenstraBoardColumns(
  studioSlugOrName: string
): RenstraBoardColumn[] {
  const slug =
    (studioSlugOrName ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'studio';
  return DEFAULT_EMPTY_RENSTRA_PILLARS.map((p) => ({
    id: `${slug}-col-${p.key}`,
    title: p.title,
    cards: [],
  }));
}

const VALID_LABELS = new Set<string>(['R&D', 'Objektif', 'Marketing', 'DND']);

function sanitizeCardLabel(raw: unknown): RenstraCardLabel {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return VALID_LABELS.has(s) ? (s as RenstraCardLabel) : 'R&D';
}

export function isRenstraBoardDbRow(row: {
  title?: string | null;
  status?: string | null;
}): boolean {
  return (
    (row.status ?? '').trim() === RENSTRA_BOARD_ROW_STATUS ||
    (row.title ?? '').trim() === RENSTRA_BOARD_ROW_TITLE
  );
}

/**
 * Serializes an ordered array of Renstra Execution Board pillars & cards into
 * a compact JSON string persisted in `public.renstra_items.action_plan` on the
 * studio's deterministic Board row.
 */
export function encodeRenstraBoardColumns(
  columns: readonly RenstraBoardColumn[]
): string {
  const normalized = columns.map((col, idx) => ({
    id: (col.id ?? '').trim() || `col-${idx + 1}`,
    title: (col.title ?? '').trim() || `Pilar ${idx + 1}`,
    cards: Array.isArray(col.cards)
      ? col.cards.map((card, cIdx) => ({
          id: (card.id ?? '').trim() || `card-${idx + 1}-${cIdx + 1}`,
          title: (card.title ?? '').trim(),
          description: card.description ?? '',
          label: sanitizeCardLabel(card.label),
          pic: (card.pic ?? '').trim() || 'Koordinator',
          dueDate: (card.dueDate ?? '').trim(),
          pillarTitle: (col.title ?? '').trim() || `Pilar ${idx + 1}`,
        }))
      : [],
  }));
  return JSON.stringify({
    version: 1,
    columns: normalized,
  });
}

/**
 * Parses a persisted Board JSON payload back into `RenstraBoardColumn[]`.
 * Returns `null` if the string is not a valid encoded board payload so callers
 * can cleanly distinguish "never customized" (`null`) from "customized" (including `[]`).
 */
export function decodeRenstraBoardColumns(
  raw: string | null | undefined
): RenstraBoardColumn[] | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as {
      version?: number;
      columns?: unknown;
    };
    if (!parsed || !Array.isArray(parsed.columns)) return null;
    const result: RenstraBoardColumn[] = [];
    const seenColIds = new Set<string>();
    for (let i = 0; i < parsed.columns.length; i++) {
      const col = parsed.columns[i] as Partial<RenstraBoardColumn> | null;
      if (!col || typeof col !== 'object') continue;
      const id = (col.id ?? '').trim() || `col-${i + 1}`;
      if (seenColIds.has(id)) continue;
      seenColIds.add(id);
      const title = (col.title ?? '').trim() || `Pilar ${i + 1}`;
      const rawCards = Array.isArray(col.cards) ? col.cards : [];
      const cards: RenstraBoardCard[] = [];
      const seenCardIds = new Set<string>();
      for (let j = 0; j < rawCards.length; j++) {
        const c = rawCards[j] as Partial<RenstraBoardCard> | null;
        if (!c || typeof c !== 'object') continue;
        const cardTitle = (c.title ?? '').trim();
        if (!cardTitle) continue;
        const cardId = (c.id ?? '').trim() || `card-${i + 1}-${j + 1}`;
        if (seenCardIds.has(cardId)) continue;
        seenCardIds.add(cardId);
        cards.push({
          id: cardId,
          title: cardTitle,
          description: typeof c.description === 'string' ? c.description : '',
          label: sanitizeCardLabel(c.label),
          pic: (c.pic ?? '').trim() || 'Koordinator',
          dueDate: typeof c.dueDate === 'string' ? c.dueDate : '',
          pillarTitle: title,
        });
      }
      result.push({ id, title, cards });
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Adds a new empty pillar column to the Execution Board.
 */
export function addRenstraPillar(
  columns: readonly RenstraBoardColumn[],
  title: string,
  explicitId?: string
): RenstraBoardColumn[] {
  const cleanTitle = title.trim();
  if (!cleanTitle) return [...columns];
  const id = (explicitId ?? '').trim() || `col-${Date.now()}`;
  return [
    ...columns,
    {
      id,
      title: cleanTitle,
      cards: [],
    },
  ];
}

/**
 * Renames an existing pillar and updates every card's `pillarTitle` reference inside it.
 */
export function renameRenstraPillar(
  columns: readonly RenstraBoardColumn[],
  colId: string,
  nextTitle: string
): RenstraBoardColumn[] {
  const cleanTitle = nextTitle.trim();
  if (!cleanTitle) return [...columns];
  return columns.map((col) => {
    if (col.id !== colId) return col;
    return {
      ...col,
      title: cleanTitle,
      cards: col.cards.map((card) => ({
        ...card,
        pillarTitle: cleanTitle,
      })),
    };
  });
}

/**
 * Reorders pillars cleanly by moving the pillar at `fromIndex` to `toIndex`
 * (supports both step left/right `←`/`→` buttons and drag-and-drop column reordering).
 */
export function reorderRenstraPillars(
  columns: readonly RenstraBoardColumn[],
  fromIndex: number,
  toIndex: number
): RenstraBoardColumn[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= columns.length ||
    toIndex >= columns.length ||
    fromIndex === toIndex
  ) {
    return [...columns];
  }
  const next = [...columns];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return [...columns];
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Deletes a pillar from the Execution Board:
 * - If `moveCardsToColId` is specified and matches another pillar, moves all cards from the
 *   deleted pillar into that target pillar before removing the source pillar.
 * - Otherwise deletes the pillar (and any remaining cards inside it after explicit confirmation).
 */
export function deleteRenstraPillar(
  columns: readonly RenstraBoardColumn[],
  colId: string,
  options?: { moveCardsToColId?: string | null }
): RenstraBoardColumn[] {
  const source = columns.find((c) => c.id === colId);
  if (!source) return [...columns];

  const targetId = (options?.moveCardsToColId ?? '').trim();
  const hasValidTarget =
    Boolean(targetId) &&
    targetId !== colId &&
    columns.some((c) => c.id === targetId);

  if (hasValidTarget && source.cards.length > 0) {
    return columns
      .filter((c) => c.id !== colId)
      .map((col) => {
        if (col.id !== targetId) return col;
        const relocatedCards = source.cards.map((card) => ({
          ...card,
          pillarTitle: col.title,
        }));
        return {
          ...col,
          cards: [...col.cards, ...relocatedCards],
        };
      });
  }

  return columns.filter((c) => c.id !== colId);
}

// ----------------------------------------------------------------------------
// PIC picker options (Renstra card PIC = a person from the studio's HR roster)
// ----------------------------------------------------------------------------

export interface RenstraPicSourceMember {
  name: string;
  group: string;
}

export interface RenstraPicOptionGroup {
  group: string;
  options: Array<{ value: string; label: string }>;
}

/**
 * Builds grouped PIC dropdown options from the studio's HR Tim Kerja roster.
 * - Names are de-duplicated case-insensitively (first occurrence wins).
 * - The studio coordinator is added under "Koordinator" if missing from the roster.
 * - A current PIC that is not in HR (older free-text value) is kept as its own
 *   "PIC saat ini" option so opening and saving a card never silently changes it.
 */
export function buildRenstraPicOptionGroups(params: {
  members: ReadonlyArray<RenstraPicSourceMember>;
  coordinatorName?: string | null;
  currentPic?: string | null;
}): RenstraPicOptionGroup[] {
  const seen = new Set<string>();
  const groups: RenstraPicOptionGroup[] = [];
  const pushOption = (group: string, name: string) => {
    const clean = name.trim();
    const key = clean.toLowerCase();
    if (!clean || clean === '-' || seen.has(key)) return;
    seen.add(key);
    let bucket = groups.find((g) => g.group === group);
    if (!bucket) {
      bucket = { group, options: [] };
      groups.push(bucket);
    }
    bucket.options.push({ value: clean, label: clean });
  };

  for (const m of params.members) pushOption(m.group || 'Tim Kerja', m.name ?? '');

  const coordinator = (params.coordinatorName ?? '').trim();
  if (coordinator && coordinator !== '-' && !seen.has(coordinator.toLowerCase())) {
    pushOption('Koordinator', coordinator);
    const idx = groups.findIndex((g) => g.group === 'Koordinator');
    if (idx > 0) groups.unshift(...groups.splice(idx, 1));
  }

  const current = (params.currentPic ?? '').trim();
  if (current && !seen.has(current.toLowerCase())) {
    groups.push({
      group: 'PIC saat ini (tidak ada di HR)',
      options: [{ value: current, label: current }],
    });
  }

  return groups;
}
