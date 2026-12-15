// ============================================================================
// SANTER WORKSPACE — SHARED PERSISTENCE & RBAC HELPERS (0 SQL MIGRATIONS)
// Pure TypeScript · Zero React / Next / Supabase imports · Used by API, UI & Tests
// ============================================================================

import {
  canAccessRumahUsahaUnit,
  getInventoryAllowedStudioSlugs,
  type RumahUsahaUnitId,
} from '@/lib/auth/session-guard';
import { normalizeStudioSlugList } from '@/lib/rbac-scope';

export const CANONICAL_STUDIO_SLUGS = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

export type CanonicalStudioSlug = (typeof CANONICAL_STUDIO_SLUGS)[number];

const CANONICAL_STUDIO_SET = new Set<string>(CANONICAL_STUDIO_SLUGS);

/**
 * Normalizes any studio identifier or display name into its canonical lowercase
 * Santer unit slug used in `public.app_settings` keys (`synestra`, `imajiro`,
 * `clove`, `graviora`).
 */
export function normalizeAppSettingsStudioId(
  raw: string | null | undefined
): string {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!clean) return '';

  const stripped = clean
    .replace(/\s+studio$/i, '')
    .replace(/\s+project$/i, '')
    .replace(/^project\s+/i, '')
    .trim();

  if (CANONICAL_STUDIO_SET.has(stripped)) {
    return stripped;
  }

  return stripped.replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
}

export function isValidCalendarPeriodKey(
  raw: string | null | undefined
): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(raw ?? '').trim());
}

export function normalizePeriodKeyOrFallback(
  raw: string | null | undefined,
  fallback = '2026-11'
): string {
  const clean = String(raw ?? '').trim();
  return isValidCalendarPeriodKey(clean) ? clean : fallback;
}

// ============================================================================
// PUBLIC.APP_SETTINGS KEY BUILDERS
// ============================================================================

export function buildPaymentCalendarSettingsKey(
  periodKey: string,
  studioId: string
): string {
  const pk = String(periodKey ?? '').trim();
  const canonicalStudio = normalizeAppSettingsStudioId(studioId);
  if (!isValidCalendarPeriodKey(pk) || !canonicalStudio) {
    throw new Error('Invalid periodKey or studioId for payment calendar key.');
  }
  return `payment_calendar:${pk}:${canonicalStudio}`;
}

export function buildInventorySettingsKey(studioId: string): string {
  const canonicalStudio = normalizeAppSettingsStudioId(studioId);
  if (!canonicalStudio) {
    throw new Error('Invalid studioId for studio inventory key.');
  }
  return `studio_inventory:${canonicalStudio}`;
}

export function buildRndSettingsKey(studioId: string): string {
  const canonicalStudio = normalizeAppSettingsStudioId(studioId);
  if (!canonicalStudio) {
    throw new Error('Invalid studioId for R&D workspace key.');
  }
  return `rnd_workspace:${canonicalStudio}`;
}

export function buildHouseholdStateSettingsKey(
  periodKey: string,
  unit: RumahUsahaUnitId | string
): string {
  const pk = String(periodKey ?? '').trim();
  const cleanUnit = String(unit ?? '').trim().toLowerCase();
  if (
    !isValidCalendarPeriodKey(pk) ||
    cleanUnit !== 'santer'
  ) {
    throw new Error('Invalid periodKey or unit for household state key.');
  }
  return `household_state:${pk}:${cleanUnit}`;
}

export const SOP_DOCS_SETTINGS_KEY = 'sop_docs_global';

// ============================================================================
// SERVER-SAFE UUID / URL / DEDUPE HELPERS (ZERO 'use client' BOUNDARY)
// ============================================================================

export function isServerSafeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value ?? '').trim()
  );
}

export function toServerSafeDeterministicUuid(input: string): string {
  if (isServerSafeUuid(input)) return input.trim().toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  let h3 = 0xdeadbeef;
  let h4 = 0xcafebabe;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35);
    h4 = Math.imul(h4 ^ (ch + 17 * i), 0x27d4eb2f);
  }
  const hex = [h1, h2, h3, h4]
    .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function resolveServerSafeDbRowUuid(
  rawId: string,
  deterministicSeed: string
): string {
  const clean = String(rawId ?? '').trim();
  if (isServerSafeUuid(clean)) return clean.toLowerCase();
  return toServerSafeDeterministicUuid(deterministicSeed);
}

export function sanitizeServerSafeUrl(
  val: string | null | undefined
): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }
  return trimmed;
}

export function dedupeServerRowsByKey<T extends Record<string, unknown>>(
  rows: readonly T[],
  keyColumns: readonly (keyof T)[]
): T[] {
  if (rows.length <= 1 || keyColumns.length === 0) return [...rows];
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const composite = JSON.stringify(
      keyColumns.map((col) => (row[col] === undefined ? null : row[col]))
    );
    byKey.set(composite, row);
  }
  return Array.from(byKey.values());
}

// ============================================================================
// 4-TIER + PIC KEUANGAN RBAC CHECKS
// ============================================================================

export interface PersistenceCallerProfile {
  id?: string | null;
  tier: number;
  is_active?: boolean | null;
  studio_ids?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  household_access?: readonly string[] | null;
}

export type ApiCallerProfile = PersistenceCallerProfile;

function normalizeCallerSlugs(raw?: readonly string[] | null): string[] {
  const base = normalizeStudioSlugList(raw);
  return Array.from(
    new Set(base.map((s) => normalizeAppSettingsStudioId(s)).filter(Boolean))
  );
}

/**
 * Payment Calendar RBAC:
 * - Tier 1: all studios
 * - Tier 2 & Tier 3: studios in `studio_ids` or `finance_studio_ids`
 * - Tier 4 PIC Keuangan: studios in `finance_studio_ids`
 * - Tier 4 non-finance: denied (false)
 */
export function canAccessPaymentCalendarStudio(
  caller: PersistenceCallerProfile | null | undefined,
  studioId: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  const canonical = normalizeAppSettingsStudioId(studioId);
  if (!canonical) return false;

  const tier = Number(caller.tier);
  if (tier === 1) return true;

  const financeSlugs = normalizeCallerSlugs(caller.finance_studio_ids);
  if (financeSlugs.includes(canonical)) return true;

  if (tier === 2 || tier === 3) {
    const opSlugs = normalizeCallerSlugs(caller.studio_ids);
    return opSlugs.includes(canonical);
  }

  return false;
}

/**
 * Inventaris Studio RBAC:
 * - Tier 1: all 4 Santer units
 * - Non-Tier-1: strictly units belonging to the user's `household_access`
 */
export function canAccessInventoryStudio(
  caller: PersistenceCallerProfile | null | undefined,
  studioId: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  const canonical = normalizeAppSettingsStudioId(studioId);
  if (!canonical) return false;

  const allowed = getInventoryAllowedStudioSlugs(
    Number(caller.tier),
    caller.studio_ids,
    caller.household_access
  ).map((s) => normalizeAppSettingsStudioId(s));

  return allowed.includes(canonical);
}

/**
 * R&D Workspace RBAC:
 * - Tier 1: all studios
 * - Tier 2 & Tier 3: studios in `studio_ids`
 * - Tier 4: denied
 */
export function canAccessRndStudio(
  caller: PersistenceCallerProfile | null | undefined,
  studioId: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  const canonical = normalizeAppSettingsStudioId(studioId);
  if (!canonical) return false;

  const tier = Number(caller.tier);
  if (tier === 1) return true;
  if (tier === 2 || tier === 3) {
    return normalizeCallerSlugs(caller.studio_ids).includes(canonical);
  }
  return false;
}

/**
 * SOP & Aturan Studio Write RBAC:
 * - Tier 1, 2, 3: allowed to edit/create/delete
 * - Tier 4: read-only (write denied)
 */
export function canEditSopDocs(
  caller: PersistenceCallerProfile | null | undefined
): boolean {
  if (!caller || caller.is_active === false) return false;
  const tier = Number(caller.tier);
  return tier >= 1 && tier <= 3;
}

/**
 * Manifest RBAC:
 * - Read: Tier 1 (all), Tier 2/3/4 (own `studio_ids`)
 * - Write: Tier 1 (all), Tier 2/3 (own `studio_ids`), Tier 4 denied
 * - Delete/Revoke: Tier 1 only
 */
export function canReadManifestStudio(
  caller: PersistenceCallerProfile | null | undefined,
  studioId: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  const canonical = normalizeAppSettingsStudioId(studioId);
  if (!canonical) return false;
  const tier = Number(caller.tier);
  if (tier === 1) return true;
  return normalizeCallerSlugs(caller.studio_ids).includes(canonical);
}

export function canWriteManifestStudio(
  caller: PersistenceCallerProfile | null | undefined,
  studioId: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  const tier = Number(caller.tier);
  if (tier < 1 || tier > 3) return false;
  return canReadManifestStudio(caller, studioId);
}

/**
 * Rumah Usaha / Rumah Tangga RBAC:
 * Delegates directly to `canAccessRumahUsahaUnit`.
 */
export function canAccessHouseholdUnit(
  caller: PersistenceCallerProfile | null | undefined,
  unit: string
): boolean {
  if (!caller || caller.is_active === false) return false;
  return canAccessRumahUsahaUnit(
    unit,
    Number(caller.tier),
    caller.studio_ids,
    caller.household_access
  );
}

/**
 * Enforces monthly period lock: LOCKED periods reject writes for non-Tier-1 users.
 */
export function canWriteToPeriodStatus(
  callerTier: number,
  periodStatus: 'OPEN' | 'LOCKED' | string | null | undefined
): boolean {
  if (String(periodStatus ?? 'OPEN').toUpperCase() === 'LOCKED') {
    return Number(callerTier) === 1;
  }
  return true;
}

// ============================================================================
// PAYMENT CALENDAR PAYLOAD SANITIZATION & SERIALIZATION
// ============================================================================

export type PaymentCalendarCategory =
  | 'Freelance'
  | 'Subscription'
  | 'Operasional';
export type PaymentCalendarStatus = 'Pending' | 'Paid';
export type PaymentCategory = PaymentCalendarCategory;
export type PaymentStatus = PaymentCalendarStatus;

export interface ScheduledPaymentItem {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  category: PaymentCalendarCategory;
  amount: number;
  status: PaymentCalendarStatus;
}

export interface PaymentCalendarStoredPayload {
  items: ScheduledPaymentItem[];
  updatedAt: string | null;
  updatedBy: string | null;
}

const VALID_PAYMENT_CATEGORIES = new Set<PaymentCalendarCategory>([
  'Freelance',
  'Subscription',
  'Operasional',
]);

export function sanitizePaymentCalendarItems(
  raw: unknown,
  fallbackPeriodKey?: string
): ScheduledPaymentItem[] {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) {
      console.warn(
        '[sanitizePaymentCalendarItems] Non-array payment calendar payload coerced to empty list',
        { receivedType: typeof raw, fallbackPeriodKey }
      );
    }
    return [];
  }
  const defaultDate = isValidCalendarPeriodKey(fallbackPeriodKey)
    ? `${fallbackPeriodKey}-01`
    : '2026-11-01';
  const seenIds = new Set<string>();
  const out: ScheduledPaymentItem[] = [];

  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      console.warn(
        '[sanitizePaymentCalendarItems] Dropped non-object schedule item',
        { idx, entryType: typeof entry, fallbackPeriodKey }
      );
      return;
    }
    const obj = entry as Record<string, unknown>;
    const title = String(obj.title ?? '').trim();
    if (!title) {
      console.warn(
        '[sanitizePaymentCalendarItems] Dropped schedule item with missing title',
        { idx, id: obj.id ?? null, fallbackPeriodKey }
      );
      return;
    }

    const rawId = String(obj.id ?? '').trim() || `pay-${idx + 1}`;
    const id = seenIds.has(rawId) ? `${rawId}-${idx + 1}` : rawId;
    seenIds.add(id);

    const rawDate = String(obj.date ?? '').trim();
    const isValidDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate);
    if (!isValidDate) {
      console.warn(
        '[sanitizePaymentCalendarItems] Malformed schedule date coerced to day-01 fallback',
        { id, rawDate, defaultDate }
      );
    }
    const date = isValidDate ? rawDate : defaultDate;

    const rawCat = String(obj.category ?? 'Operasional').trim();
    const hasValidCat = VALID_PAYMENT_CATEGORIES.has(
      rawCat as PaymentCalendarCategory
    );
    if (!hasValidCat) {
      console.warn(
        '[sanitizePaymentCalendarItems] Unknown schedule category coerced to Operasional',
        { id, rawCategory: obj.category ?? null }
      );
    }
    const category: PaymentCalendarCategory = hasValidCat
      ? (rawCat as PaymentCalendarCategory)
      : 'Operasional';

    const rawAmt = Number(obj.amount);
    const hasValidAmt = Number.isFinite(rawAmt) && rawAmt >= 0;
    if (!hasValidAmt) {
      console.warn(
        '[sanitizePaymentCalendarItems] Malformed or negative schedule amount coerced to 0',
        { id, rawAmount: obj.amount ?? null }
      );
    }
    const amount = hasValidAmt ? Math.round(rawAmt) : 0;

    const rawStatus = String(obj.status ?? 'Pending').trim();
    if (rawStatus !== 'Paid' && rawStatus !== 'Pending') {
      console.warn(
        '[sanitizePaymentCalendarItems] Unknown schedule status coerced to Pending',
        { id, rawStatus: obj.status ?? null }
      );
    }
    const status: PaymentCalendarStatus =
      rawStatus === 'Paid' ? 'Paid' : 'Pending';

    out.push({ id, date, title, category, amount, status });
  });

  return out.sort(
    (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)
  );
}

export function parsePaymentCalendarPayload(
  raw: unknown,
  fallbackPeriodKey?: string
): PaymentCalendarStoredPayload {
  if (!raw || typeof raw !== 'object') {
    return { items: [], updatedAt: null, updatedBy: null };
  }
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(raw) ? raw : obj.items;
  return {
    items: sanitizePaymentCalendarItems(rawItems, fallbackPeriodKey),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : null,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : null,
  };
}

// ============================================================================
// STUDIO INVENTORY PAYLOAD SANITIZATION
// ============================================================================

export interface PersistedInventoryItem {
  id: string;
  studioId: string;
  name: string;
  category: string;
  qty: number | string;
  unitPrice: number;
  totalValue: number;
  condition: string;
  location: string;
  documented: boolean;
  notes: string;
}

export interface InventoryStoredPayload {
  items: PersistedInventoryItem[];
  updatedAt: string | null;
  updatedBy: string | null;
}

function parseQtyNumber(qty: number | string): number {
  if (typeof qty === 'number') {
    return Number.isFinite(qty) && qty >= 0 ? qty : 0;
  }
  const match = String(qty).replace(',', '.').match(/[\d.]+/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function sanitizeInventoryItems(
  raw: unknown,
  canonicalStudioSlug: string
): PersistedInventoryItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PersistedInventoryItem[] = [];

  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const name = String(obj.name ?? '').trim();
    if (!name) return;

    const rawId =
      String(obj.id ?? '').trim() || `inv-${canonicalStudioSlug}-${idx + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${idx + 1}` : rawId;
    seen.add(id);

    const rawQty = obj.qty;
    const qty: number | string =
      typeof rawQty === 'number' && Number.isFinite(rawQty) && rawQty >= 0
        ? rawQty
        : String(rawQty ?? '1').trim() || 1;

    const rawUnitPrice = Number(obj.unitPrice);
    const unitPrice =
      Number.isFinite(rawUnitPrice) && rawUnitPrice >= 0
        ? Math.round(rawUnitPrice)
        : 0;
    const rawTotal = Number(obj.totalValue);
    const computedTotal = Math.round(parseQtyNumber(qty) * unitPrice);
    const totalValue =
      Number.isFinite(rawTotal) && rawTotal >= 0 && unitPrice === 0
        ? Math.round(rawTotal)
        : computedTotal;

    out.push({
      id,
      studioId: canonicalStudioSlug,
      name,
      category: String(obj.category ?? 'Lain-lain').trim() || 'Lain-lain',
      qty,
      unitPrice,
      totalValue,
      condition: String(obj.condition ?? 'Masih Bagus').trim() || 'Masih Bagus',
      location: String(obj.location ?? 'Jogja').trim() || 'Jogja',
      documented: Boolean(obj.documented),
      notes: String(obj.notes ?? '').trim(),
    });
  });

  return out;
}

export function parseInventoryPayload(
  raw: unknown,
  canonicalStudioSlug: string
): InventoryStoredPayload {
  if (!raw || typeof raw !== 'object') {
    return { items: [], updatedAt: null, updatedBy: null };
  }
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(raw) ? raw : obj.items;
  return {
    items: sanitizeInventoryItems(rawItems, canonicalStudioSlug),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : null,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : null,
  };
}

// ============================================================================
// R&D WORKSPACE PAYLOAD SANITIZATION
// ============================================================================

export type RndCardLabel = 'R&D' | 'Objektif' | 'Marketing' | 'DND';

export interface RndKanbanCardPayload {
  id: string;
  title: string;
  description: string;
  label: RndCardLabel;
  pic: string;
  dueDate: string;
  hasCoverStrip?: boolean;
}

export interface RndKanbanColumnPayload {
  id: string;
  title: string;
  cards: RndKanbanCardPayload[];
}

export interface RndIdeaPayload {
  id: string;
  text: string;
  author: string;
  createdAt: string;
}

export interface RndWorkspaceStatePayload {
  thesis: string;
  coverImage: string | null;
  ideas: RndIdeaPayload[];
  columns: RndKanbanColumnPayload[];
}

const VALID_RND_LABELS = new Set<RndCardLabel>([
  'R&D',
  'Objektif',
  'Marketing',
  'DND',
]);

export function sanitizeRndWorkspaceState(
  raw: unknown
): RndWorkspaceStatePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const thesis = typeof obj.thesis === 'string' ? obj.thesis.trim() : '';
  const rawCover =
    typeof obj.coverImage === 'string' ? obj.coverImage.trim() : '';
  const coverImage =
    rawCover && !rawCover.startsWith('data:') && !rawCover.startsWith('blob:')
      ? rawCover
      : null;

  const ideas: RndIdeaPayload[] = Array.isArray(obj.ideas)
    ? obj.ideas
        .map((it, idx) => {
          if (!it || typeof it !== 'object') return null;
          const row = it as Record<string, unknown>;
          const text = String(row.text ?? '').trim();
          if (!text) return null;
          return {
            id: String(row.id ?? '').trim() || `idea-${idx + 1}`,
            text,
            author: String(row.author ?? 'Koordinator').trim() || 'Koordinator',
            createdAt:
              String(row.createdAt ?? '').trim() ||
              new Date().toISOString().slice(0, 10),
          };
        })
        .filter((x): x is RndIdeaPayload => Boolean(x))
    : [];

  const columns: RndKanbanColumnPayload[] = Array.isArray(obj.columns)
    ? obj.columns
        .map((col, cIdx) => {
          if (!col || typeof col !== 'object') return null;
          const c = col as Record<string, unknown>;
          const title = String(c.title ?? '').trim();
          if (!title) return null;
          const cards: RndKanbanCardPayload[] = Array.isArray(c.cards)
            ? c.cards
                .map((card, cardIdx) => {
                  if (!card || typeof card !== 'object') return null;
                  const cd = card as Record<string, unknown>;
                  const cTitle = String(cd.title ?? '').trim();
                  if (!cTitle) return null;
                  const rawLabel = String(cd.label ?? 'R&D').trim();
                  const label: RndCardLabel = VALID_RND_LABELS.has(
                    rawLabel as RndCardLabel
                  )
                    ? (rawLabel as RndCardLabel)
                    : 'R&D';
                  return {
                    id:
                      String(cd.id ?? '').trim() ||
                      `card-${cIdx + 1}-${cardIdx + 1}`,
                    title: cTitle,
                    description: String(cd.description ?? '').trim(),
                    label,
                    pic:
                      String(cd.pic ?? 'Koordinator').trim() || 'Koordinator',
                    dueDate: String(cd.dueDate ?? '').trim(),
                    ...(cd.hasCoverStrip ? { hasCoverStrip: true } : {}),
                  };
                })
                .filter((x): x is RndKanbanCardPayload => Boolean(x))
            : [];
          return {
            id: String(c.id ?? '').trim() || `col-${cIdx + 1}`,
            title,
            cards,
          };
        })
        .filter((x): x is RndKanbanColumnPayload => Boolean(x))
    : [];

  return { thesis, coverImage, ideas, columns };
}

// ============================================================================
// SOP BLOCKS PAYLOAD SANITIZATION
// ============================================================================

export type PersistedSopSectionId =
  | 'admin_koordinator'
  | 'menjalankan_akun'
  | 'aturan_studio';

export interface PersistedSopBlock {
  id: string;
  section: PersistedSopSectionId;
  title: string;
  tag: string;
  content: string;
  bullets: string[];
  updatedAt: string;
  updatedBy: string;
}

const VALID_SOP_SECTIONS = new Set<PersistedSopSectionId>([
  'admin_koordinator',
  'menjalankan_akun',
  'aturan_studio',
]);

export function sanitizeSopBlocks(raw: unknown): PersistedSopBlock[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PersistedSopBlock[] = [];

  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const title = String(obj.title ?? '').trim();
    if (!title) return;

    const rawId = String(obj.id ?? '').trim() || `sop-${idx + 1}`;
    const id = seen.has(rawId) ? `${rawId}-${idx + 1}` : rawId;
    seen.add(id);

    const rawSection = String(obj.section ?? 'aturan_studio').trim();
    const section: PersistedSopSectionId = VALID_SOP_SECTIONS.has(
      rawSection as PersistedSopSectionId
    )
      ? (rawSection as PersistedSopSectionId)
      : 'aturan_studio';

    const bullets = Array.isArray(obj.bullets)
      ? obj.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
      : [];

    out.push({
      id,
      section,
      title,
      tag: String(obj.tag ?? 'SOP').trim() || 'SOP',
      content: String(obj.content ?? '').trim(),
      bullets,
      updatedAt:
        String(obj.updatedAt ?? '').trim() ||
        new Date().toISOString().slice(0, 10),
      updatedBy:
        String(obj.updatedBy ?? 'Tim Manajemen Santer Workspace').trim() ||
        'Tim Manajemen Santer Workspace',
    });
  });

  return out;
}

// ============================================================================
// BATCH 5: HOUSEHOLD JOURNAL METADATA, OWNERSHIP CONFLICT & SCHEMA ERROR HELPERS
// ============================================================================

export type HouseholdJournalAccount = 'Jenius' | 'Tunai';

export interface HouseholdJournalRowMeta {
  akun: HouseholdJournalAccount;
  verified: boolean;
}

export type HouseholdJournalMetaMap = Record<string, HouseholdJournalRowMeta>;

export function normalizeHouseholdJournalAccount(
  raw: unknown
): HouseholdJournalAccount {
  const clean = String(raw ?? '').trim().toLowerCase();
  return clean === 'tunai' ? 'Tunai' : 'Jenius';
}

export function sanitizeHouseholdJournalMetaMap(
  raw: unknown
): HouseholdJournalMetaMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: HouseholdJournalMetaMap = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || !val || typeof val !== 'object' || Array.isArray(val)) {
      continue;
    }
    const entry = val as Record<string, unknown>;
    out[cleanKey] = {
      akun: normalizeHouseholdJournalAccount(entry.akun),
      verified: Boolean(entry.verified),
    };
  }
  return out;
}

export function resolveHydratedHouseholdJournalFields(params: {
  id: string;
  proofUrl?: string | null;
  rowAkun?: unknown;
  rowVerified?: unknown;
  journalMeta?: HouseholdJournalMetaMap | null;
}): { akun: HouseholdJournalAccount; verified: boolean } {
  const metaEntry = params.journalMeta?.[params.id];
  const akun: HouseholdJournalAccount =
    params.rowAkun === 'Tunai' || params.rowAkun === 'Jenius'
      ? params.rowAkun
      : metaEntry
        ? normalizeHouseholdJournalAccount(metaEntry.akun)
        : normalizeHouseholdJournalAccount(params.rowAkun);

  const verified =
    typeof params.rowVerified === 'boolean'
      ? params.rowVerified
      : typeof metaEntry?.verified === 'boolean'
        ? metaEntry.verified
        : Boolean(params.proofUrl);

  return { akun, verified };
}

export interface ExistingHouseholdRowOwnership {
  id: string;
  rumah_usaha_id?: string | null;
  period_key?: string | null;
}

export function findHouseholdRowOwnershipConflict(params: {
  existingRows: readonly ExistingHouseholdRowOwnership[];
  expectedUnit: string;
  expectedPeriodKey: string;
  periodLockStatusByKey:
    | ReadonlyMap<string, 'OPEN' | 'LOCKED'>
    | Record<string, 'OPEN' | 'LOCKED'>;
}):
  | { ok: true }
  | {
      ok: false;
      reason: 'cross_unit' | 'locked_period';
      conflictingId: string;
      ownerUnit: string;
      ownerPeriodKey: string;
    } {
  const normalizedExpectedUnit = params.expectedUnit.trim().toLowerCase();
  const normalizedExpectedPeriod = params.expectedPeriodKey.trim();

  for (const row of params.existingRows) {
    const ownerUnit = String(row.rumah_usaha_id ?? '').trim().toLowerCase();
    if (ownerUnit && ownerUnit !== normalizedExpectedUnit) {
      return {
        ok: false,
        reason: 'cross_unit',
        conflictingId: row.id,
        ownerUnit,
        ownerPeriodKey: String(row.period_key ?? '').trim(),
      };
    }

    const ownerPeriodKey = String(row.period_key ?? '').trim();
    if (ownerPeriodKey && ownerPeriodKey !== normalizedExpectedPeriod) {
      const lockStatus =
        params.periodLockStatusByKey instanceof Map
          ? params.periodLockStatusByKey.get(ownerPeriodKey)
          : (params.periodLockStatusByKey as Record<string, 'OPEN' | 'LOCKED'>)[
              ownerPeriodKey
            ];
      if (lockStatus !== 'OPEN') {
        return {
          ok: false,
          reason: 'locked_period',
          conflictingId: row.id,
          ownerUnit,
          ownerPeriodKey,
        };
      }
    }
  }

  return { ok: true };
}

export function isMissingDbSchemaError(
  err: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code ?? '').trim().toUpperCase();
  if (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205'
  ) {
    return true;
  }
  const msg = String(err.message ?? '').toLowerCase();
  return (
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the column')
  );
}

export function formatPersistenceDbError(
  err: { code?: string | null; message?: string | null } | null | undefined,
  tableName: string
): { status: 500 | 503; error: string } {
  const rawMessage = String(err?.message ?? '').trim();
  if (isMissingDbSchemaError(err)) {
    return {
      status: 503,
      error: `Skema database belum siap pada tabel ${tableName}: ${
        rawMessage || 'tabel atau kolom yang dibutuhkan tidak ditemukan.'
      }`,
    };
  }
  return {
    status: 500,
    error: rawMessage || `Gagal mengakses tabel ${tableName}.`,
  };
}
