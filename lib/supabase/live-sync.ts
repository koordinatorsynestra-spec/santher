'use client';

import {
  createClient,
  getCachedBrowserAuthUser,
  seedCachedBrowserAuthUser,
} from '@/lib/supabase/client';
import {
  calculateOrderFinancials,
  calculateOutsourceGuardrail,
  calculateStudioFFSummary,
  DEFAULT_FX_RATE,
  normalizePlatformDisplay,
  roundIdr,
  roundUsd,
  summarizeStudioMonthly,
  usdToIdr,
} from '@/lib/finance-engine';
import {
  DEFAULT_MODULE_VISIBILITY,
  normalizeModuleVisibility,
  type ModuleVisibilityConfig,
} from '@/lib/module-visibility';
import {
  DEFAULT_MAINTENANCE_MODE,
  normalizeMaintenanceMode,
  type MaintenanceModeConfig,
} from '@/lib/maintenance-mode';
import {
  formatFFCategoryTitle,
  getVisualSubgroups,
  slugifyFFCategoryId,
  stripFFCategoryPrefix,
} from '@/lib/ff-utils';
import { encodeOrderNotesWithMeta } from '@/lib/daily-carryover';
import {
  deriveOutsourceProjectFlags,
  resolveOutsourceSlotIsDone,
  resolveOutsourceSlotIsPaid,
} from '@/lib/outsource-utils';
import {
  extractProofStoragePath,
  isStorageProofObjectPath,
} from '@/lib/equity-proof-utils';
import {
  buildWeeklyAccountMetaPayload,
  encodeInboxNotesWithMeta,
  encodeWeeklyNotesWithMeta,
  type WeeklyAccountMetaPayload,
} from '@/lib/persistence-meta';
import { sanitizeCoordinatorDisplayName } from '@/lib/overview-sync-utils';
import {
  normalizeStudioSlug,
  UNMATCHED_ACCOUNT_ID,
} from '@/lib/rbac-scope';
import {
  STUDIO_STATUSES_SETTINGS_KEY,
  normalizeStudioStatus,
  normalizeStudioStatusMap,
  resolveStudioArchiveKey,
  type StudioArchiveStatus,
  type StudioStatusMap,
} from '@/lib/studio-archive-guard';

export type SyncStatus = 'idle' | 'syncing' | 'saved' | 'error';

export interface DbStudioRow {
  id: string;
  name: string;
  unit_type: 'Studio' | 'Project';
  rumah_usaha: string | null;
  niche: string;
  markets: string[];
  coordinator_name: string;
  logo_url: string | null;
  custom_focus_tags?: string[] | null;
  status?: StudioArchiveStatus;
}

export interface DbAccountRow {
  id: string;
  studio_id: string;
  name: string;
  platform: string;
  status: string;
  monthly_target_usd: number;
  notes: string | null;
}

export interface HrUserMeta {
  phone?: string;
  whatsapp?: string;
  whatsapp_url?: string;
  email?: string;
  address?: string;
  gender?: string;
  bank_account?: string;
  bank_holder?: string;
  join_date?: string;
  birth_date?: string;
  employment_status?: string;
  joinDate?: string;
  bankAccountNumber?: string;
  contractStart?: string;
  contractEnd?: string;
  contract_start?: string;
  contract_end?: string;
  display_order?: number | null;
  notes?: string;
  documents?: {
    ktp?: boolean;
    nda?: boolean;
    skbb?: boolean;
    bankBook?: boolean;
  };
  documentFiles?: Record<
    string,
    {
      fileName: string;
      fileSize?: number;
      fileType?: string;
      dataUrl: string;
      uploadedAt: string;
    } | null
  >;
}

export interface DbUserRow {
  id: string;
  auth_user_id: string | null;
  email: string;
  full_name: string;
  role_label: string;
  division: string;
  tier: 1 | 2 | 3 | 4;
  studio_ids: string[];
  finance_studio_ids: string[];
  assigned_account_ids: string[];
  household_access?: string[] | null;
  avatar_url: string | null;
  is_active: boolean;
  session_revoked_at: string | null;
  hr_meta?: HrUserMeta | null;
}

export interface DbMonthlyPeriodRow {
  period_key: string;
  label: string;
  status: 'OPEN' | 'LOCKED';
  fx_rate: number;
  locked_at: string | null;
  locked_by: string | null;
}

export interface DbMonthlySnapshotRow {
  id: string;
  period_key: string;
  studio_id: string | null;
  snapshot_data: Record<string, unknown>;
  created_at: string;
}

export interface DbInboxEntryRow {
  id: string;
  period_key: string;
  studio_id: string;
  account_id: string | null;
  week_number?: number | null;
  entry_date?: string | null;
  client_name: string;
  platform: string;
  inquiry_status: string;
  agreed_usd: number;
  notes: string | null;
  created_at: string;
}

export interface DbOrderEntryRow {
  id: string;
  period_key: string;
  studio_id: string;
  account_id: string | null;
  week_number: number;
  client_name: string;
  item_title: string;
  platform: string;
  payment_method: string;
  status: string;
  agreed_usd: number;
  net_real_usd: number;
  boost_tip_usd: number;
  order_date: string | null;
  done_date: string | null;
  notes: string | null;
}

export interface DbOutsourceProjectRow {
  id: string;
  period_key: string;
  studio_id: string;
  order_id: string | null;
  project_title: string;
  real_value_usd: number;
  max_budget_usd: number;
  freelancers: unknown[];
  total_deal_usd: number;
  guardrail_status: 'AMAN' | 'OVER_BUDGET';
  created_by?: string | null;
}

export interface DbWeeklyReportRow {
  id: string;
  period_key: string;
  studio_id: string;
  account_id: string | null;
  week_1_usd: number;
  week_2_usd: number;
  week_3_usd: number;
  week_4_usd: number;
  notes: string | null;
  meta?: WeeklyAccountMetaPayload | Record<string, unknown> | null;
}

export interface DbFFItemRow {
  id: string;
  period_key: string;
  studio_id: string;
  item_type: 'expense' | 'revenue';
  category: string;
  person_name: string | null;
  label: string;
  usd_amount: number;
  idr_amount: number;
  is_paid: boolean;
  sort_order: number;
  subgroup_order?: number | null;
}

export interface DbEquityProofShot {
  url: string;
  path?: string;
  caption?: string;
}

export interface DbEquityRecordRow {
  id: string;
  period_key: string;
  studio_id: string;
  record_type: 'bank' | 'held_fund' | 'asset' | 'receivable';
  platform_or_bank: string;
  account_number: string | null;
  amount_idr: number;
  amount_usd: number;
  proof_url: string | null;
  proof_urls?: DbEquityProofShot[] | null;
  sort_order?: number;
  category_code?: string | null;
  is_verified: boolean;
  notes: string | null;
  updated_at: string;
}

export interface DbHouseholdJournalRow {
  id: string;
  period_key: string;
  rumah_usaha_id?: 'santer';
  entry_date: string;
  pos_category: string;
  description: string;
  debet_idr: number;
  kredit_idr: number;
  proof_url: string | null;
  created_by: string | null;
  created_at: string;
}

export interface DbManifestRow {
  id: string;
  period_key: string;
  studio_id: string;
  content: string;
  submitted_by: string | null;
  submitted_at: string;
}

export interface DbRenstraItemRow {
  id: string;
  period_key: string;
  studio_id: string;
  title: string;
  target_usd: number;
  action_plan: string | null;
  monthly_notes: string | null;
  status: string;
  updated_at?: string | null;
}

export interface DbSopDocRow {
  id: string;
  studio_id: string | null;
  title: string;
  category: string;
  content: string;
  updated_at: string;
}

export interface DbPayslipRow {
  id: string;
  period_key: string;
  studio_id: string;
  recipient_name: string;
  recipient_role: string;
  slip_code: string;
  items: unknown[];
  total_idr: number;
  status: string;
}

export interface DbAuditLogRow {
  id: number;
  user_id: string | null;
  user_email: string | null;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  table_name: string;
  record_id: string | null;
  period_key: string | null;
  studio_id: string | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
  created_at_wib: string;
}

export interface LiveMasterSnapshot {
  currentUser: DbUserRow | null;
  studios: DbStudioRow[];
  studioStatusMap?: StudioStatusMap;
  accounts: DbAccountRow[];
  users: DbUserRow[];
  monthlyPeriods: DbMonthlyPeriodRow[];
  renstraEarlyOpenPeriodKey?: string | null;
  hadTimeout?: boolean;
  lateMasterPromise?: Promise<LiveMasterSnapshot | null>;
}

export interface LivePeriodPayload {
  periodKey: string;
  snapshots: DbMonthlySnapshotRow[];
  inboxEntries: DbInboxEntryRow[];
  orderEntries: DbOrderEntryRow[];
  outsourceProjects: DbOutsourceProjectRow[];
  weeklyReports: DbWeeklyReportRow[];
  ffItems: DbFFItemRow[];
  equityRecords: DbEquityRecordRow[];
  householdJournals: DbHouseholdJournalRow[];
  manifests: DbManifestRow[];
  renstraItems: DbRenstraItemRow[];
  sopDocs: DbSopDocRow[];
  payslips: DbPayslipRow[];
}

const MONTH_LABEL_TO_PERIOD_KEY: Record<string, string> = {
  'Juli 2026': '2026-07',
  'Agustus 2026': '2026-08',
  'September 2026': '2026-09',
  'Oktober 2026': '2026-10',
  'November 2026': '2026-11',
  'Desember 2026': '2026-12',
};

const PERIOD_KEY_TO_MONTH_LABEL: Record<string, string> = {
  '2026-07': 'Juli 2026',
  '2026-08': 'Agustus 2026',
  '2026-09': 'September 2026',
  '2026-10': 'Oktober 2026',
  '2026-11': 'November 2026',
  '2026-12': 'Desember 2026',
};

const ID_MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const DEFAULT_MONTHLY_PERIODS: DbMonthlyPeriodRow[] = [
  { period_key: '2026-11', label: 'November 2026', status: 'OPEN', fx_rate: 17000, locked_at: null, locked_by: null },
  { period_key: '2026-10', label: 'Oktober 2026', status: 'LOCKED', fx_rate: 17000, locked_at: null, locked_by: null },
  { period_key: '2026-09', label: 'September 2026', status: 'LOCKED', fx_rate: 17000, locked_at: null, locked_by: null },
  { period_key: '2026-08', label: 'Agustus 2026', status: 'LOCKED', fx_rate: 17000, locked_at: null, locked_by: null },
  { period_key: '2026-07', label: 'Juli 2026', status: 'LOCKED', fx_rate: 17000, locked_at: null, locked_by: null },
];

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  return (
    Boolean(url) &&
    Boolean(key) &&
    !url.includes('placeholder.supabase.co') &&
    !key.includes('placeholder')
  );
}

export function monthLabelToPeriodKey(labelOrKey: string): string {
  const trimmed = (labelOrKey ?? '').trim();
  if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
  if (MONTH_LABEL_TO_PERIOD_KEY[trimmed]) {
    return MONTH_LABEL_TO_PERIOD_KEY[trimmed];
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 2) {
    const mIdx = ID_MONTH_NAMES.findIndex(
      (m) => m.toLowerCase() === parts[0].toLowerCase()
    );
    const yr = Number(parts[1]);
    if (mIdx >= 0 && Number.isFinite(yr)) {
      return `${yr}-${String(mIdx + 1).padStart(2, '0')}`;
    }
  }
  return '2026-10';
}

export function periodKeyToMonthLabel(periodKey: string): string {
  const trimmed = (periodKey ?? '').trim();
  if (PERIOD_KEY_TO_MONTH_LABEL[trimmed]) {
    return PERIOD_KEY_TO_MONTH_LABEL[trimmed];
  }
  const match = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    const yr = match[1];
    const mIdx = Number(match[2]) - 1;
    if (mIdx >= 0 && mIdx < 12) {
      return `${ID_MONTH_NAMES[mIdx]} ${yr}`;
    }
  }
  return 'Oktober 2026';
}

export function normalizeDbStudioIdToSlug(raw: string): string {
  return normalizeStudioSlug(raw);
}

export function normalizeSlugToDbStudioId(
  slug: string,
  _knownDbStudioIds?: Set<string>
): string {
  return normalizeStudioSlug(slug);
}

/**
 * Resolves a persistable DB `account_id` case-insensitively against `knownDbAccountIds`.
 * NEVER nulls out a valid UUID when `knownDbAccountIds` is empty or unhydrated.
 */
export function resolvePersistableAccountId(
  rawAccountId: string | null | undefined,
  knownDbAccountIds?: ReadonlySet<string>
): string | null {
  const trimmed = String(rawAccountId ?? '').trim();
  if (!trimmed || trimmed === UNMATCHED_ACCOUNT_ID) return null;
  if (!knownDbAccountIds || knownDbAccountIds.size === 0) {
    return trimmed;
  }
  if (knownDbAccountIds.has(trimmed)) {
    return trimmed;
  }
  const targetLow = trimmed.toLowerCase();
  for (const knownId of Array.from(knownDbAccountIds)) {
    if (knownId.trim().toLowerCase() === targetLow) {
      return knownId;
    }
  }
  if (isUuidString(trimmed)) {
    return trimmed;
  }
  return null;
}

export function formatNowWibHHmm(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hh = (parts.find((p) => p.type === 'hour')?.value ?? '00').padStart(2, '0');
  const mm = (parts.find((p) => p.type === 'minute')?.value ?? '00').padStart(2, '0');
  return `${hh}:${mm} WIB`;
}

export function isBase64DataUrl(val: string | null | undefined): boolean {
  return typeof val === 'string' && val.trim().startsWith('data:');
}

export function sanitizePersistableUrl(
  val: string | null | undefined
): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }
  return trimmed;
}

export function formatSupabaseErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : String(err ?? '');

  const tablePrefixMatch = raw.match(/^(\[[a-z0-9_]+\])\s*/i);
  const tablePrefix = tablePrefixMatch ? `${tablePrefixMatch[1]} ` : '';
  const cleanRaw = tablePrefixMatch ? raw.slice(tablePrefixMatch[0].length) : raw;

  const lower = cleanRaw.toLowerCase();
  if (lower.includes('locked')) {
    return `${tablePrefix}Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat mengubah data.`;
  }
  if (
    lower.includes('row-level security') ||
    lower.includes('42501') ||
    lower.includes('permission denied')
  ) {
    return `${tablePrefix}Akses tulis ditolak oleh kebijakan RBAC / RLS (${cleanRaw}).`;
  }
  if (lower.includes('foreign key') || lower.includes('23503')) {
    return `${tablePrefix}Referensi studio, akun, atau periode belum tersedia di database (${cleanRaw}).`;
  }
  return raw || 'Gagal menyimpan perubahan ke database.';
}

export function isUuidString(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value
  );
}

/**
 * Deterministically maps any string key into a valid UUID v5-like string
 * when local UI records use non-UUID slug IDs (e.g. `eq-synestra-1`, `ff-1`)
 * so PostgreSQL UUID primary keys accept idempotent upserts cleanly.
 */
export function toDeterministicUuid(input: string): string {
  if (isUuidString(input)) return input.toLowerCase();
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

/**
 * Preserves existing PostgreSQL UUIDs verbatim on hydrated rows instead of
 * double-hashing them into mismatched IDs during UPDATE / DELETE.
 */
export function resolveDbRowUuid(
  rawId: string,
  deterministicSeed: string
): string {
  const clean = (rawId ?? '').trim();
  if (isUuidString(clean)) return clean.toLowerCase();
  return toDeterministicUuid(deterministicSeed);
}

/**
 * Derives 1-4 week bucket from explicit week or YYYY-MM-DD date string.
 * Emits a structured warning when malformed inputs are coerced to W1.
 */
export function resolveEntryWeekNumber(input: {
  week?: number;
  orderInDate?: string | null;
  date?: string | null;
}): 1 | 2 | 3 | 4 {
  if (input.week !== undefined && input.week !== null) {
    const w = Number(input.week);
    if (w === 1 || w === 2 || w === 3 || w === 4) return w;
    console.warn(
      '[resolveEntryWeekNumber] Malformed week coerced via date/W1 fallback',
      { week: input.week, orderInDate: input.orderInDate ?? null, date: input.date ?? null }
    );
  }
  const rawDate = (input.orderInDate || input.date || '').trim();
  const match = rawDate.match(/^\d{4}-\d{2}-(\d{2})$/);
  if (match) {
    const day = Number(match[1]);
    if (Number.isFinite(day) && day >= 1 && day <= 31) {
      if (day <= 7) return 1;
      if (day <= 14) return 2;
      if (day <= 21) return 3;
      return 4;
    }
  }
  console.warn(
    '[resolveEntryWeekNumber] Missing or malformed date coerced to W1',
    { week: input.week ?? null, rawDate }
  );
  return 1;
}

export const DELETABLE_SYNC_TABLES = [
  'inbox_entries',
  'order_entries',
  'outsource_projects',
  'weekly_reports',
  'ff_items',
  'equity_records',
  'household_journals',
  'household_ff_items',
] as const;

export type DeletableSyncTable = (typeof DELETABLE_SYNC_TABLES)[number];

const deletedIdsByPeriod = new Map<
  string,
  Record<DeletableSyncTable, Set<string>>
>();

function getOrCreatePeriodDeleteBucket(
  periodKey: string
): Record<DeletableSyncTable, Set<string>> {
  const existing = deletedIdsByPeriod.get(periodKey);
  if (existing) return existing;
  const fresh: Record<DeletableSyncTable, Set<string>> = {
    inbox_entries: new Set<string>(),
    order_entries: new Set<string>(),
    outsource_projects: new Set<string>(),
    weekly_reports: new Set<string>(),
    ff_items: new Set<string>(),
    equity_records: new Set<string>(),
    household_journals: new Set<string>(),
    household_ff_items: new Set<string>(),
  };
  deletedIdsByPeriod.set(periodKey, fresh);
  return fresh;
}

export function queueDeletedRowIds(
  periodKey: string,
  table: DeletableSyncTable,
  ids: readonly string[]
): void {
  if (!periodKey || ids.length === 0) return;
  const bucket = getOrCreatePeriodDeleteBucket(periodKey);
  const set = bucket[table];
  for (const id of ids) {
    const clean = (id ?? '').trim();
    if (clean) set.add(clean);
  }
}

export function getQueuedDeletedRowIds(
  periodKey: string
): Record<DeletableSyncTable, string[]> {
  const bucket = deletedIdsByPeriod.get(periodKey);
  return {
    inbox_entries: bucket ? Array.from(bucket.inbox_entries) : [],
    order_entries: bucket ? Array.from(bucket.order_entries) : [],
    outsource_projects: bucket ? Array.from(bucket.outsource_projects) : [],
    weekly_reports: bucket ? Array.from(bucket.weekly_reports) : [],
    ff_items: bucket ? Array.from(bucket.ff_items) : [],
    equity_records: bucket ? Array.from(bucket.equity_records) : [],
    household_journals: bucket ? Array.from(bucket.household_journals) : [],
    household_ff_items: bucket ? Array.from(bucket.household_ff_items) : [],
  };
}

export function clearQueuedDeletedRowIds(
  periodKey: string,
  table: DeletableSyncTable,
  ids: readonly string[]
): void {
  const bucket = deletedIdsByPeriod.get(periodKey);
  if (!bucket) return;
  const set = bucket[table];
  for (const id of ids) {
    set.delete(id);
  }
}

export function resetDeletedRowQueues(): void {
  deletedIdsByPeriod.clear();
}

export const PERIOD_SCOPED_DELETE_TABLES: ReadonlySet<DeletableSyncTable> =
  new Set<DeletableSyncTable>([
    'ff_items',
    'inbox_entries',
    'order_entries',
    'outsource_projects',
    'weekly_reports',
    'equity_records',
    'household_journals',
    'household_ff_items',
  ]);

export interface SupabaseDeleteFilterLike
  extends PromiseLike<{ error: { message?: string } | null }> {
  eq?(column: string, value: string): SupabaseDeleteFilterLike;
}

export interface SupabaseTableQueryLike {
  delete(): {
    in(column: string, values: string[]): SupabaseDeleteFilterLike;
    eq?(column: string, value: string): SupabaseDeleteFilterLike;
  };
  upsert(
    values: unknown,
    options?: { onConflict?: string }
  ): PromiseLike<{ error: { message?: string } | null }>;
  update?(values: unknown): {
    eq(
      column: string,
      value: string
    ): PromiseLike<{ error: { message?: string } | null }>;
  };
}

export interface SupabaseClientLike {
  from(table: string): SupabaseTableQueryLike;
}

/**
 * Executes explicit SQL `DELETE ... WHERE id IN (...) AND period_key = ...` for
 * queued deletions in `periodKey`. Clears flushed IDs ONLY after Supabase confirms
 * `{ error: null }`. Supports table filtering & upserted-ID exclusion so
 * upsert-before-delete tables (like `ff_items`) never delete rows just upserted.
 */
export async function executeQueuedDeletesInSupabase(
  supabase: SupabaseClientLike,
  periodKey: string,
  options?: {
    tables?: readonly DeletableSyncTable[];
    excludeTables?: readonly DeletableSyncTable[];
    excludeIdsByTable?: Partial<Record<DeletableSyncTable, ReadonlySet<string>>>;
  }
): Promise<void> {
  const queued = getQueuedDeletedRowIds(periodKey);
  const excludeTableSet = options?.excludeTables
    ? new Set<DeletableSyncTable>(options.excludeTables)
    : null;
  const candidateTables = options?.tables ?? DELETABLE_SYNC_TABLES;

  for (const table of candidateTables) {
    if (excludeTableSet?.has(table)) continue;
    const rawIds = queued[table];
    if (!rawIds || rawIds.length === 0) continue;

    const excludeIdSet = options?.excludeIdsByTable?.[table];
    let idsToDelete = rawIds;
    if (excludeIdSet && excludeIdSet.size > 0) {
      const skippedIds: string[] = [];
      const keptForDelete: string[] = [];
      for (const id of rawIds) {
        if (excludeIdSet.has(id)) {
          skippedIds.push(id);
        } else {
          keptForDelete.push(id);
        }
      }
      if (skippedIds.length > 0) {
        clearQueuedDeletedRowIds(periodKey, table, skippedIds);
      }
      idsToDelete = keptForDelete;
    }

    if (idsToDelete.length === 0) continue;
    const deleteQuery = supabase.from(table).delete().in('id', idsToDelete);
    const { error } =
      periodKey &&
      PERIOD_SCOPED_DELETE_TABLES.has(table) &&
      typeof deleteQuery.eq === 'function'
        ? await deleteQuery.eq('period_key', periodKey)
        : await deleteQuery;
    if (error) {
      throw error;
    }
    clearQueuedDeletedRowIds(periodKey, table, idsToDelete);
  }
}

/**
 * Pure keep-last-wins deduplication guard for batch `.upsert(...)` payloads.
 * Collapses any duplicate rows sharing the exact same conflict key column(s)
 * so PostgreSQL NEVER throws:
 * `ON CONFLICT DO UPDATE command cannot affect row a second time`.
 */
export function dedupeRowsByConflictKey<T extends Record<string, unknown>>(
  rows: readonly T[],
  keyColumns: readonly (keyof T)[]
): T[] {
  if (rows.length <= 1 || keyColumns.length === 0) {
    return [...rows];
  }
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const keyParts = keyColumns.map((col) => {
      const val = row[col];
      return val === undefined ? null : val;
    });
    const compositeKey = JSON.stringify(keyParts);
    byKey.set(compositeKey, row);
  }
  const deduped = Array.from(byKey.values());
  if (deduped.length < rows.length) {
    console.warn('[live-sync] dedupeRowsByConflictKey collapsed duplicate rows', {
      keyColumns: keyColumns.map((col) => String(col)),
      inputCount: rows.length,
      outputCount: deduped.length,
      collapsedCount: rows.length - deduped.length,
    });
  }
  return deduped;
}

/**
 * Client-side deduplication guard for `weekly_reports` payloads (keep-last-wins)
 * across `(period_key, studio_id, account_id)` for account-linked rows as well as `id`.
 */
export function dedupeWeeklyReportRows<T extends Record<string, unknown>>(
  rows: readonly T[]
): T[] {
  if (rows.length <= 1) return [...rows];
  const byNaturalKey = new Map<string, T>();
  for (const row of rows) {
    const accountId =
      typeof row.account_id === 'string' ? row.account_id.trim().toLowerCase() : '';
    const periodKey =
      typeof row.period_key === 'string' ? row.period_key.trim().toLowerCase() : '';
    const studioId =
      typeof row.studio_id === 'string' ? row.studio_id.trim().toLowerCase() : '';
    const rowId = typeof row.id === 'string' ? row.id.trim() : '';
    const key = accountId
      ? `acct::${periodKey}::${studioId}::${accountId}`
      : `id::${rowId}`;
    byNaturalKey.set(key, row);
  }
  return dedupeRowsByConflictKey(Array.from(byNaturalKey.values()), ['id']);
}

/**
 * Client-side deduplication guard for `accounts` payloads (keep-last-wins)
 * across `(studio_id, lower(name), lower(platform))` as well as `id`.
 */
export function dedupeAccountRows<T extends Record<string, unknown>>(
  rows: readonly T[]
): T[] {
  if (rows.length <= 1) return [...rows];
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const studioId =
      typeof row.studio_id === 'string' ? row.studio_id.trim().toLowerCase() : '';
    const name = typeof row.name === 'string' ? row.name.trim().toLowerCase() : '';
    const platform =
      typeof row.platform === 'string' ? row.platform.trim().toLowerCase() : '';
    const rowId = typeof row.id === 'string' ? row.id.trim() : '';
    const key = name
      ? `acct::${studioId}::${name}::${platform}`
      : `id::${rowId}`;
    byKey.set(key, row);
  }
  return dedupeRowsByConflictKey(Array.from(byKey.values()), ['id']);
}

/**
 * Client-side deduplication guard for `freelancers` payloads (keep-last-wins)
 * across `(studio_id, account_id, lower(name))` as well as `id`.
 */
export function dedupeFreelancerRows<T extends Record<string, unknown>>(
  rows: readonly T[]
): T[] {
  if (rows.length <= 1) return [...rows];
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const studioId =
      typeof row.studio_id === 'string'
        ? row.studio_id.trim().toLowerCase()
        : typeof row.studioId === 'string'
          ? row.studioId.trim().toLowerCase()
          : '';
    const accountId =
      typeof row.account_id === 'string'
        ? row.account_id.trim().toLowerCase()
        : typeof row.accountId === 'string'
          ? row.accountId.trim().toLowerCase()
          : '';
    const rawName =
      typeof row.name === 'string'
        ? row.name
        : typeof row.freelancerName === 'string'
          ? row.freelancerName
          : typeof row.freelancer_name === 'string'
            ? row.freelancer_name
            : '';
    const name = rawName.trim().toLowerCase();
    const rowId = typeof row.id === 'string' ? row.id.trim() : '';
    const key = name
      ? `fl::${studioId}::${accountId}::${name}`
      : `id::${rowId}`;
    byKey.set(key, row);
  }
  return dedupeRowsByConflictKey(Array.from(byKey.values()), ['id']);
}

/**
 * Client-side deduplication guard for `studio_talents` / `talents` payloads (keep-last-wins)
 * across `(studio_id, lower(full_name))` as well as `id`.
 */
export function dedupeTalentRows<T extends Record<string, unknown>>(
  rows: readonly T[]
): T[] {
  if (rows.length <= 1) return [...rows];
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const studioId =
      typeof row.studio_id === 'string'
        ? row.studio_id.trim().toLowerCase()
        : typeof row.studioId === 'string'
          ? row.studioId.trim().toLowerCase()
          : '';
    const rawName =
      typeof row.full_name === 'string'
        ? row.full_name
        : typeof row.name === 'string'
          ? row.name
          : '';
    const name = rawName.trim().toLowerCase();
    const rowId = typeof row.id === 'string' ? row.id.trim() : '';
    const key = name ? `tal::${studioId}::${name}` : `id::${rowId}`;
    byKey.set(key, row);
  }
  return dedupeRowsByConflictKey(Array.from(byKey.values()), ['id']);
}

/**
 * Canonical map key for hydrated `weekly_reports` row IDs.
 * Always incorporates canonical account ID AND normalized platform so two
 * accounts sharing the exact same display name on different platforms
 * (e.g., `Synestra Studio · VGen` vs `Synestra Studio · Fiverr`) NEVER collide.
 */
export function buildWeeklyReportMapKey(
  periodKey: string,
  dbStudioId: string,
  accountId: string,
  platform?: string
): string {
  const cleanAccountId = (accountId ?? '').trim();
  const normalizedPlatform = normalizePlatformDisplay(platform ?? 'VGen')
    .trim()
    .toLowerCase();
  return `${periodKey}::${dbStudioId}::${cleanAccountId}::${normalizedPlatform}`;
}

export interface StudioPeriodUpsertPayload {
  weekly_reports?: Array<Record<string, unknown>>;
  ff_items?: Array<Record<string, unknown>>;
  equity_records?: Array<Record<string, unknown>>;
  inbox_entries?: Array<Record<string, unknown>>;
  order_entries?: Array<Record<string, unknown>>;
  outsource_projects?: Array<Record<string, unknown>>;
  renstra_items?: Array<Record<string, unknown>>;
}

/**
 * Syncs period mutations to Supabase:
 * - For `ff_items`: runs strict `.upsert(...)` FIRST and deletes ONLY explicitly removed
 *   IDs (excluding any ID in the just-upserted rows) AFTER upsert confirms success, so a
 *   network error mid-sync can NEVER wipe a studio's Financial Forecasting table.
 * - For remaining tables: executes explicit SQL DELETEs cleanly before `.upsert(...)`.
 */
export async function syncStudioPeriodToSupabase(params: {
  periodKey: string;
  upserts: StudioPeriodUpsertPayload;
  supabase?: SupabaseClientLike;
}): Promise<void> {
  const supabase =
    params.supabase ?? (createClient() as unknown as SupabaseClientLike);

  await executeQueuedDeletesInSupabase(supabase, params.periodKey, {
    excludeTables: ['ff_items'],
  });

  const upsertedFfIds = new Set<string>();
  let ffDeletesFlushed = false;

  const orderedTables: Array<keyof StudioPeriodUpsertPayload> = [
    'weekly_reports',
    'ff_items',
    'equity_records',
    'inbox_entries',
    'order_entries',
    'outsource_projects',
    'renstra_items',
  ];

  for (const table of orderedTables) {
    const rawRows = params.upserts[table];
    if (!rawRows || rawRows.length === 0) continue;

    const rows =
      table === 'weekly_reports'
        ? dedupeWeeklyReportRows(rawRows)
        : dedupeRowsByConflictKey(rawRows, ['id']);
    if (rows.length === 0) continue;

    if (table === 'weekly_reports') {
      const { error } = await supabase
        .from('weekly_reports')
        .upsert(rows, { onConflict: 'id' });
      if (error) {
        const msg = error.message ?? '';
        if (msg.includes('meta') || msg.includes('schema cache') || msg.includes('42703')) {
          const legacyRows = dedupeWeeklyReportRows<Record<string, unknown>>(
            rows.map(({ meta, notes, ...rest }): Record<string, unknown> => ({
              ...rest,
              notes: encodeWeeklyNotesWithMeta(
                typeof notes === 'string' ? notes : '',
                meta && typeof meta === 'object'
                  ? (meta as WeeklyAccountMetaPayload)
                  : undefined
              ),
            }))
          );
          const { error: fallbackErr } = await supabase
            .from('weekly_reports')
            .upsert(legacyRows, { onConflict: 'id' });
          if (fallbackErr) {
            throw new Error(`[weekly_reports] ${fallbackErr.message ?? String(fallbackErr)}`);
          }
        } else {
          throw new Error(`[weekly_reports] ${msg}`);
        }
      }
      continue;
    }

    if (table === 'inbox_entries') {
      let currentRows: Array<Record<string, unknown>> = rows;
      let { error } = await supabase
        .from('inbox_entries')
        .upsert(currentRows, { onConflict: 'id' });

      if (error) {
        const errCode = String((error as { code?: unknown }).code ?? '');
        const errMsg = error.message ?? '';
        const isCheckConstraintError =
          errCode === '23514' ||
          errMsg.includes('23514') ||
          errMsg.toLowerCase().includes('check constraint') ||
          errMsg.toLowerCase().includes('inquiry_status');
        const hasPartialStatus = currentRows.some(
          (r) =>
            typeof r.inquiry_status === 'string' &&
            r.inquiry_status.trim().toLowerCase() === 'partial'
        );
        if (isCheckConstraintError && hasPartialStatus) {
          let remappedCount = 0;
          currentRows = dedupeRowsByConflictKey(
            currentRows.map((r) => {
              if (
                typeof r.inquiry_status === 'string' &&
                r.inquiry_status.trim().toLowerCase() === 'partial'
              ) {
                remappedCount += 1;
                return { ...r, inquiry_status: 'Place Order' };
              }
              return r;
            }),
            ['id']
          );
          console.warn(
            '[live-sync] inbox_entries 23514 check-constraint fallback: remapping Partial -> Place Order',
            {
              periodKey: params.periodKey,
              errorCode: errCode || '23514',
              remappedCount,
            }
          );
          const retryRes = await supabase
            .from('inbox_entries')
            .upsert(currentRows, { onConflict: 'id' });
          error = retryRes.error;
        }
      }

      if (error) {
        const msg = error.message ?? '';
        if (
          msg.includes('week_number') ||
          msg.includes('entry_date') ||
          msg.includes('schema cache') ||
          msg.includes('42703')
        ) {
          const legacyRows = dedupeRowsByConflictKey(
            currentRows.map(({ week_number: _wn, entry_date: _ed, ...rest }) => {
              void _wn;
              void _ed;
              return rest;
            }),
            ['id']
          );
          const { error: fallbackErr } = await supabase
            .from('inbox_entries')
            .upsert(legacyRows, { onConflict: 'id' });
          if (fallbackErr) {
            throw new Error(
              `[inbox_entries] ${fallbackErr.message ?? String(fallbackErr)}`
            );
          }
        } else {
          throw new Error(`[inbox_entries] ${msg}`);
        }
      }
      continue;
    }

    if (table === 'equity_records') {
      const { error } = await supabase
        .from('equity_records')
        .upsert(rows, { onConflict: 'id' });
      if (error) {
        const msg = error.message ?? '';
        if (
          msg.includes('proof_urls') ||
          msg.includes('sort_order') ||
          msg.includes('category_code')
        ) {
          const legacyRows = dedupeRowsByConflictKey(
            rows.map(
              ({
                proof_urls: _p,
                sort_order: _s,
                category_code: _c,
                ...rest
              }) => {
                void _p;
                void _s;
                void _c;
                return rest;
              }
            ),
            ['id']
          );
          const { error: fallbackErr } = await supabase
            .from('equity_records')
            .upsert(legacyRows, { onConflict: 'id' });
          if (fallbackErr) {
            throw new Error(`[equity_records] ${fallbackErr.message ?? String(fallbackErr)}`);
          }
        } else {
          throw new Error(`[equity_records] ${msg}`);
        }
      }
      continue;
    }

    if (table === 'ff_items') {
      const { error } = await supabase
        .from('ff_items')
        .upsert(rows, { onConflict: 'id' });
      if (error) {
        const msg = error.message ?? '';
        if (msg.includes('subgroup_order')) {
          const legacyRows = dedupeRowsByConflictKey(
            rows.map(({ subgroup_order: _so, ...rest }) => {
              void _so;
              return rest;
            }),
            ['id']
          );
          const { error: fallbackErr } = await supabase
            .from('ff_items')
            .upsert(legacyRows, { onConflict: 'id' });
          if (fallbackErr) {
            throw new Error(`[ff_items] ${fallbackErr.message ?? String(fallbackErr)}`);
          }
        } else {
          throw new Error(`[ff_items] ${msg}`);
        }
      }

      for (const row of rows) {
        if (typeof row.id === 'string' && row.id.trim()) {
          upsertedFfIds.add(row.id);
        }
      }

      // Safe post-upsert delete: only delete explicitly removed FF IDs AFTER upsert succeeded
      await executeQueuedDeletesInSupabase(supabase, params.periodKey, {
        tables: ['ff_items'],
        excludeIdsByTable: { ff_items: upsertedFfIds },
      });
      ffDeletesFlushed = true;
      continue;
    }

    if (table === 'renstra_items') {
      const { error } = await supabase
        .from('renstra_items')
        .upsert(rows, { onConflict: 'id' });
      if (error) {
        const errCode = String((error as { code?: unknown }).code ?? '');
        const errMsg = error.message ?? '';
        const isMissingPeriodFk =
          errCode === '23503' ||
          errMsg.toLowerCase().includes('renstra_items_period_key_fkey') ||
          errMsg.toLowerCase().includes('foreign key constraint');
        if (isMissingPeriodFk && typeof window !== 'undefined') {
          const earlyRes = await fetch('/api/ops/renstra-early', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ periodKey: params.periodKey, rows }),
          });
          const earlyJson = (await earlyRes.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
          } | null;
          if (!earlyRes.ok || !earlyJson?.ok) {
            throw new Error(
              earlyJson?.error || `[renstra_items] ${errMsg || 'Gagal menyimpan Renstra periode awal.'}`
            );
          }
          continue;
        }
        throw new Error(`[renstra_items] ${errMsg}`);
      }
      continue;
    }

    const { error } = await supabase
      .from(table)
      .upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`[${table}] ${error.message ?? String(error)}`);
    }
  }

  // Handle pure-deletion syncs where upserts.ff_items was empty/omitted
  if (!ffDeletesFlushed) {
    await executeQueuedDeletesInSupabase(supabase, params.periodKey, {
      tables: ['ff_items'],
    });
  }
}

let cachedAuthProfile: DbUserRow | null | undefined = undefined;
let inFlightAuthProfilePromise: Promise<DbUserRow | null> | null = null;

export function clearAuthenticatedUserCache(): void {
  cachedAuthProfile = undefined;
  inFlightAuthProfilePromise = null;
}

export async function fetchAuthenticatedUserProfile(options?: {
  force?: boolean;
}): Promise<DbUserRow | null> {
  if (!options?.force && cachedAuthProfile !== undefined) {
    return cachedAuthProfile;
  }
  if (!options?.force && inFlightAuthProfilePromise) {
    return inFlightAuthProfilePromise;
  }

  const req = (async (): Promise<DbUserRow | null> => {
    // 1. Prefer server-side /api/auth/me (supports both Supabase Auth and signed test@admin session)
    //    Also seeds the browser auth user cache so layout & IdleSessionGuard need ZERO extra auth.getUser() calls!
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/auth/me', {
          method: 'GET',
          cache: 'no-store',
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            ok?: boolean;
            user?: DbUserRow | null;
            authUser?: {
              id: string;
              email: string | null;
              last_sign_in_at: string | null;
            } | null;
          };
          if (payload.authUser) {
            seedCachedBrowserAuthUser(payload.authUser);
          }
          if (payload.ok && payload.user) {
            cachedAuthProfile = payload.user;
            return payload.user;
          }
        } else if (res.status === 401 || res.status === 403) {
          const errPayload = (await res.json().catch(() => null)) as {
            code?: string;
          } | null;
          cachedAuthProfile = null;
          if (
            errPayload?.code === 'studio_archived' &&
            window.location.pathname !== '/login'
          ) {
            window.location.replace('/login?reason=studio_archived');
          }
          return null;
        }
      } catch {
        // Fallback to direct Supabase query below.
      }
    }

    if (!isSupabaseConfigured()) return null;

    try {
      const user = await getCachedBrowserAuthUser({ force: options?.force });
      if (!user) {
        cachedAuthProfile = null;
        return null;
      }

      const supabase = createClient();
      const normalizedEmail = (user.email ?? '').trim().toLowerCase();
      const { data: candidates, error } = await supabase
        .from('users')
        .select(
          'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
        )
        .or(
          normalizedEmail
            ? `auth_user_id.eq.${user.id},email.eq.${normalizedEmail}`
            : `auth_user_id.eq.${user.id}`
        )
        .limit(2);

      if (error || !candidates || candidates.length === 0) {
        cachedAuthProfile = null;
        return null;
      }
      const rows = candidates as DbUserRow[];
      const resolved =
        rows.find((r) => r.auth_user_id === user.id) ??
        rows.find((r) => r.email.toLowerCase() === normalizedEmail) ??
        rows[0] ??
        null;
      cachedAuthProfile = resolved;
      return resolved;
    } catch {
      return cachedAuthProfile ?? null;
    }
  })().finally(() => {
    if (inFlightAuthProfilePromise === req) {
      inFlightAuthProfilePromise = null;
    }
  });

  inFlightAuthProfilePromise = req;
  return req;
}

export async function fetchAdminUsersRosterFromServer(): Promise<DbUserRow[]> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return [];
  try {
    const res = await fetch('/api/admin/users', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      ok?: boolean;
      users?: DbUserRow[];
    };
    if (!payload.ok || !Array.isArray(payload.users)) return [];
    return payload.users;
  } catch {
    return [];
  }
}

export async function fetchPeriodsOverviewFromServerWithAutoRollover(): Promise<{
  periods: DbMonthlyPeriodRow[];
  renstraEarlyOpenPeriodKey: string | null;
} | null> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return null;
  try {
    const res = await fetch('/api/periods', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      ok?: boolean;
      periods?: DbMonthlyPeriodRow[];
      renstraEarlyOpenPeriodKey?: string | null;
    };
    if (!payload.ok || !Array.isArray(payload.periods)) return null;
    return {
      periods: payload.periods.map((p) => ({
        ...p,
        fx_rate: Number(p.fx_rate) || DEFAULT_FX_RATE,
      })),
      renstraEarlyOpenPeriodKey:
        typeof payload.renstraEarlyOpenPeriodKey === 'string' &&
        payload.renstraEarlyOpenPeriodKey.trim()
          ? payload.renstraEarlyOpenPeriodKey.trim()
          : null,
    };
  } catch {
    return null;
  }
}

export async function fetchPeriodsFromServerWithAutoRollover(): Promise<
  DbMonthlyPeriodRow[] | null
> {
  const overview = await fetchPeriodsOverviewFromServerWithAutoRollover();
  return overview?.periods ?? null;
}

export async function createOrOpenPeriodOnServer(params: {
  periodKey: string;
  label?: string;
  fxRate?: number;
  status?: 'OPEN' | 'LOCKED';
}): Promise<{ period: DbMonthlyPeriodRow; periods: DbMonthlyPeriodRow[] }> {
  const res = await fetch('/api/periods', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      period_key: params.periodKey,
      label: params.label,
      fx_rate: params.fxRate ?? DEFAULT_FX_RATE,
      status: params.status ?? 'OPEN',
    }),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    period?: DbMonthlyPeriodRow;
    periods?: DbMonthlyPeriodRow[];
  };
  if (!res.ok || !payload.ok || !payload.period) {
    throw new Error(payload.error || 'Gagal membuka periode bulanan baru.');
  }
  return {
    period: payload.period,
    periods: payload.periods ?? [payload.period],
  };
}

export async function fetchModuleVisibilityFromServer(): Promise<{
  visibility: ModuleVisibilityConfig;
  persisted: boolean;
  migrationPending: boolean;
}> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) {
    return {
      visibility: { ...DEFAULT_MODULE_VISIBILITY },
      persisted: false,
      migrationPending: false,
    };
  }
  try {
    const res = await fetch('/api/admin/module-visibility', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      return {
        visibility: { ...DEFAULT_MODULE_VISIBILITY },
        persisted: false,
        migrationPending: false,
      };
    }
    const payload = (await res.json()) as {
      ok?: boolean;
      visibility?: unknown;
      persisted?: boolean;
      migrationPending?: boolean;
    };
    return {
      visibility: normalizeModuleVisibility(payload.visibility),
      persisted: Boolean(payload.persisted),
      migrationPending: Boolean(payload.migrationPending),
    };
  } catch {
    return {
      visibility: { ...DEFAULT_MODULE_VISIBILITY },
      persisted: false,
      migrationPending: false,
    };
  }
}

export async function patchModuleVisibilityOnServer(
  patch: Partial<ModuleVisibilityConfig>
): Promise<{
  visibility: ModuleVisibilityConfig;
  persisted: boolean;
  migrationPending: boolean;
}> {
  const res = await fetch('/api/admin/module-visibility', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visibility: patch }),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    visibility?: unknown;
    persisted?: boolean;
    migrationPending?: boolean;
  };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || 'Gagal memperbarui visibilitas modul.');
  }
  return {
    visibility: normalizeModuleVisibility(payload.visibility),
    persisted: Boolean(payload.persisted),
    migrationPending: Boolean(payload.migrationPending),
  };
}

export async function fetchMaintenanceModeFromServer(): Promise<{
  maintenance: MaintenanceModeConfig;
  persisted: boolean;
}> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) {
    return {
      maintenance: { ...DEFAULT_MAINTENANCE_MODE },
      persisted: false,
    };
  }
  try {
    const res = await fetch('/api/admin/maintenance', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      return {
        maintenance: { ...DEFAULT_MAINTENANCE_MODE },
        persisted: false,
      };
    }
    const payload = (await res.json()) as {
      ok?: boolean;
      maintenance?: unknown;
      persisted?: boolean;
    };
    return {
      maintenance: normalizeMaintenanceMode(payload.maintenance),
      persisted: Boolean(payload.persisted),
    };
  } catch {
    return {
      maintenance: { ...DEFAULT_MAINTENANCE_MODE },
      persisted: false,
    };
  }
}

export async function patchMaintenanceModeOnServer(patch: {
  enabled?: boolean;
  title?: string;
  message?: string;
  estimatedEnd?: string;
  backgroundGifUrl?: string;
  backgroundBlurPx?: number;
}): Promise<{
  maintenance: MaintenanceModeConfig;
  persisted: boolean;
}> {
  const res = await fetch('/api/admin/maintenance', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    maintenance?: unknown;
    persisted?: boolean;
  };
  if (!res.ok || !payload.ok) {
    throw new Error(
      payload.error || 'Gagal memperbarui pengaturan Maintenance Mode.'
    );
  }
  return {
    maintenance: normalizeMaintenanceMode(payload.maintenance),
    persisted: Boolean(payload.persisted),
  };
}

export async function patchPeriodStatusOnServer(params: {
  periodKey: string;
  status: 'OPEN' | 'LOCKED';
  fxRate?: number;
}): Promise<{ period: DbMonthlyPeriodRow; periods: DbMonthlyPeriodRow[] }> {
  const res = await fetch('/api/periods', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      period_key: params.periodKey,
      status: params.status,
      ...(params.fxRate && params.fxRate > 0 ? { fx_rate: params.fxRate } : {}),
    }),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    period?: DbMonthlyPeriodRow;
    periods?: DbMonthlyPeriodRow[];
  };
  if (!res.ok || !payload.ok || !payload.period) {
    throw new Error(payload.error || 'Gagal mengubah status periode bulanan.');
  }
  return {
    period: {
      ...payload.period,
      fx_rate: Number(payload.period.fx_rate) || DEFAULT_FX_RATE,
    },
    periods: (payload.periods ?? [payload.period]).map((p) => ({
      ...p,
      fx_rate: Number(p.fx_rate) || DEFAULT_FX_RATE,
    })),
  };
}

export type DeletePeriodServerResult =
  | {
      ok: true;
      deletedPeriodKey: string;
      deletedRowsCount: number;
      periods: DbMonthlyPeriodRow[];
    }
  | {
      ok: false;
      requiresForce: true;
      periodKey: string;
      totalRows: number;
      breakdown: Record<string, number>;
      error: string;
    };

export async function deleteMonthlyPeriodOnServer(
  periodKey: string,
  options?: { force?: boolean }
): Promise<DeletePeriodServerResult> {
  const query = new URLSearchParams({ periodKey });
  if (options?.force) {
    query.set('force', 'true');
  }
  const res = await fetch(`/api/periods?${query.toString()}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      periodKey,
      force: Boolean(options?.force),
    }),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    requiresForce?: boolean;
    periodKey?: string;
    deletedPeriodKey?: string;
    deletedRowsCount?: number;
    totalRows?: number;
    breakdown?: Record<string, number>;
    periods?: DbMonthlyPeriodRow[];
    error?: string;
  };
  if (res.status === 409 && payload.requiresForce) {
    return {
      ok: false,
      requiresForce: true,
      periodKey: payload.periodKey ?? periodKey,
      totalRows: Number(payload.totalRows ?? 0),
      breakdown: payload.breakdown ?? {},
      error:
        payload.error ||
        `Periode ${periodKey} masih memiliki data. Konfirmasi hapus permanen diperlukan.`,
    };
  }
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || 'Gagal menghapus periode bulanan.');
  }
  return {
    ok: true,
    deletedPeriodKey: payload.deletedPeriodKey ?? periodKey,
    deletedRowsCount: Number(payload.deletedRowsCount ?? 0),
    periods: (payload.periods ?? []).map((p) => ({
      ...p,
      fx_rate: Number(p.fx_rate) || DEFAULT_FX_RATE,
    })),
  };
}

const NON_CRITICAL_BOOT_TIMEOUT_MS = 8000;

function withTimeoutStatus<T, F = T>(
  promise: PromiseLike<T>,
  timeoutMs: number,
  fallback: F
): Promise<{ value: T | F; timedOut: boolean }> {
  return new Promise<{ value: T | F; timedOut: boolean }>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ value: fallback, timedOut: true });
      }
    }, timeoutMs);
    Promise.resolve(promise)
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ value: val, timedOut: false });
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ value: fallback, timedOut: false });
        }
      });
  });
}

function withTimeoutFallback<T, F = T>(
  promise: PromiseLike<T>,
  timeoutMs: number,
  fallback: F
): Promise<T | F> {
  return withTimeoutStatus(promise, timeoutMs, fallback).then((res) => res.value);
}

export async function fetchMasterDataFromSupabase(options?: {
  includeUsers?: boolean;
}): Promise<LiveMasterSnapshot> {
  if (!isSupabaseConfigured()) {
    return {
      currentUser: null,
      studios: [],
      accounts: [],
      users: [],
      monthlyPeriods: DEFAULT_MONTHLY_PERIODS,
    };
  }

  const supabase = createClient();

  const currentUserRaw = fetchAuthenticatedUserProfile();
  const studiosRaw = supabase
    .from('studios')
    .select(
      'id, name, unit_type, rumah_usaha, niche, markets, coordinator_name, logo_url'
    )
    .order('name', { ascending: true });
  const studioStatusesRaw = supabase
    .from('app_settings')
    .select('value')
    .eq('key', STUDIO_STATUSES_SETTINGS_KEY)
    .maybeSingle();
  const accountsRaw = supabase
    .from('accounts')
    .select('id, studio_id, name, platform, status, monthly_target_usd, notes')
    .order('name', { ascending: true });
  const usersRaw = supabase
    .from('users')
    .select(
      'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
    )
    .order('tier', { ascending: true })
    .order('full_name', { ascending: true });
  const apiPeriodsRaw = fetchPeriodsOverviewFromServerWithAutoRollover();
  const periodsRaw = supabase
    .from('monthly_periods')
    .select('period_key, label, status, fx_rate, locked_at, locked_by')
    .order('period_key', { ascending: false });

  // Run ALL master queries in ONE concurrent Promise.allSettled with 8s fail-safe timeouts
  // while keeping references to raw promises so late Supabase responses still hydrate cleanly.
  const [
    currentUserRes,
    studiosRes,
    studioStatusesRes,
    accountsRes,
    usersRes,
    apiPeriodsRes,
    periodsRes,
  ] = await Promise.allSettled([
    currentUserRaw,
    withTimeoutStatus(studiosRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, {
      data: [] as unknown[],
      error: null,
    }),
    withTimeoutStatus(studioStatusesRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, {
      data: null as { value?: unknown } | null,
      error: null,
    }),
    withTimeoutStatus(accountsRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, {
      data: [] as unknown[],
      error: null,
    }),
    withTimeoutStatus(usersRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, {
      data: [] as unknown[],
      error: null,
    }),
    withTimeoutStatus(apiPeriodsRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, null),
    withTimeoutStatus(periodsRaw, NON_CRITICAL_BOOT_TIMEOUT_MS, {
      data: [] as unknown[],
      error: null,
    }),
  ]);

  const currentUser =
    currentUserRes.status === 'fulfilled' ? currentUserRes.value : null;
  const studiosWrap =
    studiosRes.status === 'fulfilled'
      ? studiosRes.value
      : { value: { data: [] as unknown[], error: null }, timedOut: false };
  const studioStatusesWrap =
    studioStatusesRes.status === 'fulfilled'
      ? studioStatusesRes.value
      : { value: { data: null as { value?: unknown } | null, error: null }, timedOut: false };
  const accountsWrap =
    accountsRes.status === 'fulfilled'
      ? accountsRes.value
      : { value: { data: [] as unknown[], error: null }, timedOut: false };
  const usersWrap =
    usersRes.status === 'fulfilled'
      ? usersRes.value
      : { value: { data: [] as unknown[], error: null }, timedOut: false };
  const apiPeriodsWrap =
    apiPeriodsRes.status === 'fulfilled'
      ? apiPeriodsRes.value
      : { value: null, timedOut: false };
  const periodsWrap =
    periodsRes.status === 'fulfilled'
      ? periodsRes.value
      : { value: { data: [] as unknown[], error: null }, timedOut: false };

  const assembleSnapshot = async (vals: {
    curUser: DbUserRow | null;
    studiosData: unknown[] | null | undefined;
    studioStatusesValue?: unknown;
    accountsData: unknown[] | null | undefined;
    rawUsersData: unknown[] | null | undefined;
    apiPeriodsOverview: {
      periods: DbMonthlyPeriodRow[];
      renstraEarlyOpenPeriodKey: string | null;
    } | null;
    periodsData: unknown[] | null | undefined;
  }): Promise<LiveMasterSnapshot> => {
    let users: DbUserRow[] = [...((vals.rawUsersData ?? []) as DbUserRow[])];
    if (
      options?.includeUsers &&
      users.length === 0 &&
      vals.curUser &&
      Number(vals.curUser.tier) === 1
    ) {
      users = await withTimeoutFallback(
        fetchAdminUsersRosterFromServer(),
        NON_CRITICAL_BOOT_TIMEOUT_MS,
        []
      );
    }
    if (
      vals.curUser &&
      !users.some((u) => u.id === vals.curUser!.id)
    ) {
      users = [vals.curUser, ...users];
    }

    const apiPeriods = vals.apiPeriodsOverview?.periods ?? null;
    const periods =
      apiPeriods && apiPeriods.length > 0
        ? apiPeriods
        : vals.periodsData && vals.periodsData.length > 0
          ? (vals.periodsData as DbMonthlyPeriodRow[]).map((p) => ({
              ...p,
              fx_rate: Number(p.fx_rate) || DEFAULT_FX_RATE,
            }))
          : DEFAULT_MONTHLY_PERIODS;

    const studioStatusMap = normalizeStudioStatusMap(
      vals.studioStatusesValue as Record<string, StudioArchiveStatus> | null | undefined
    );
    const hydratedStudios = ((vals.studiosData ?? []) as DbStudioRow[]).map((st) => {
      const key = resolveStudioArchiveKey(st.id);
      const mappedStatus =
        key && studioStatusMap[key] !== undefined
          ? studioStatusMap[key]
          : normalizeStudioStatus(st.status);
      return {
        ...st,
        status: mappedStatus,
      };
    });

    return {
      currentUser: vals.curUser,
      studios: hydratedStudios,
      studioStatusMap,
      accounts: (vals.accountsData ?? []) as DbAccountRow[],
      users,
      monthlyPeriods: periods,
      renstraEarlyOpenPeriodKey:
        vals.apiPeriodsOverview?.renstraEarlyOpenPeriodKey ?? undefined,
    };
  };

  const hadTimeout =
    studiosWrap.timedOut ||
    studioStatusesWrap.timedOut ||
    accountsWrap.timedOut ||
    (apiPeriodsWrap.timedOut && periodsWrap.timedOut);

  const initialSnapshot = await assembleSnapshot({
    curUser: currentUser,
    studiosData: studiosWrap.value?.data,
    studioStatusesValue: (studioStatusesWrap.value?.data as { value?: unknown } | null)?.value,
    accountsData: accountsWrap.value?.data,
    rawUsersData: usersWrap.value?.data,
    apiPeriodsOverview: apiPeriodsWrap.value,
    periodsData: periodsWrap.value?.data,
  });

  if (!hadTimeout) {
    return { ...initialSnapshot, hadTimeout: false };
  }

  const lateMasterPromise: Promise<LiveMasterSnapshot | null> = Promise.allSettled([
    currentUserRaw,
    studiosRaw,
    studioStatusesRaw,
    accountsRaw,
    usersRaw,
    apiPeriodsRaw,
    periodsRaw,
  ])
    .then(async ([cuR, stR, ssR, acR, usR, apR, prR]) => {
      const resolved = await assembleSnapshot({
        curUser: cuR.status === 'fulfilled' ? cuR.value : currentUser,
        studiosData: stR.status === 'fulfilled' ? stR.value?.data : [],
        studioStatusesValue:
          ssR.status === 'fulfilled'
            ? (ssR.value?.data as { value?: unknown } | null)?.value
            : undefined,
        accountsData: acR.status === 'fulfilled' ? acR.value?.data : [],
        rawUsersData: usR.status === 'fulfilled' ? usR.value?.data : [],
        apiPeriodsOverview: apR.status === 'fulfilled' ? apR.value : null,
        periodsData: prR.status === 'fulfilled' ? prR.value?.data : [],
      });
      return { ...resolved, hadTimeout: false };
    })
    .catch(() => null);

  return {
    ...initialSnapshot,
    hadTimeout: true,
    lateMasterPromise,
  };
}

async function signProofPaths(paths: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = Array.from(
    new Set(
      paths
        .map((p) => (p ?? '').trim())
        .filter((p) => isStorageProofObjectPath(p))
    )
  );
  if (unique.length === 0 || !isSupabaseConfigured()) return result;

  // 1. Primary path: RBAC-enforced server endpoint `/api/storage/sign-proofs`
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/storage/sign-proofs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: unique, expiresIn: 7200 }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          signedUrls?: Record<string, string>;
        };
        if (json.ok && json.signedUrls) {
          for (const [p, signed] of Object.entries(json.signedUrls)) {
            if (p && signed) {
              result.set(p, signed);
            }
          }
        }
      }
    } catch {
      // Fall through to direct browser client signing below.
    }
  }

  const remaining = unique.filter((p) => !result.has(p));
  if (remaining.length === 0) return result;

  // 2. Fallback: direct Supabase Storage client batch + per-path signing
  try {
    const supabase = createClient();
    const { data } = await supabase.storage
      .from('proofs')
      .createSignedUrls(remaining, 7200);
    if (Array.isArray(data)) {
      for (const item of data) {
        if (item.path && item.signedUrl) {
          result.set(item.path, item.signedUrl);
        }
      }
    }
  } catch {
    // Non-fatal: UI auto-resign handles any remaining raw paths cleanly.
  }
  return result;
}

export type LazyPeriodModule =
  | 'daily'
  | 'manifests'
  | 'renstra'
  | 'sop'
  | 'payslips';

export interface LiveCorePeriodPayload {
  periodKey: string;
  snapshots: DbMonthlySnapshotRow[];
  weeklyReports: DbWeeklyReportRow[];
  ffItems: DbFFItemRow[];
  equityRecords: DbEquityRecordRow[];
  /** Populated on OPEN periods so Leaderboard/Overview/Monthly/Weekly reconcile strictly from live orders & inboxes (never stale weekly_reports). */
  orderEntries?: DbOrderEntryRow[];
  inboxEntries?: DbInboxEntryRow[];
  hadPartialError?: boolean;
  hadLiveOrdersError?: boolean;
}

export interface LiveLazyModulePayload {
  periodKey: string;
  module: LazyPeriodModule;
  inboxEntries?: DbInboxEntryRow[];
  orderEntries?: DbOrderEntryRow[];
  outsourceProjects?: DbOutsourceProjectRow[];
  manifests?: DbManifestRow[];
  renstraItems?: DbRenstraItemRow[];
  sopDocs?: DbSopDocRow[];
  payslips?: DbPayslipRow[];
  hadError?: boolean;
}

async function fetchAllPagedRows<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }>
): Promise<{ rows: T[]; hadError: boolean }> {
  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let hadError = false;
  for (let page = 0; page < 25; page += 1) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    try {
      const { data, error } = await fetchPage(from, to);
      if (error) {
        hadError = true;
        break;
      }
      if (!Array.isArray(data) || data.length === 0) break;
      all.push(...(data as T[]));
      if (data.length < PAGE_SIZE) break;
    } catch {
      hadError = true;
      break;
    }
  }
  return { rows: all, hadError };
}

/**
 * Lightweight period payload fetched during Core Bootstrap / Period Switch:
 * loads ONLY snapshots, weekly_reports, ff_items, and equity_records.
 */
export async function fetchCorePeriodDataFromSupabase(
  periodKey: string,
  options?: { isOpenPeriod?: boolean }
): Promise<LiveCorePeriodPayload | null> {
  if (!isSupabaseConfigured()) return null;

  const supabase = createClient();
  const shouldFetchLiveOrders =
    Boolean(options?.isOpenPeriod) && periodKey !== '2026-10';

  const [
    snapshotsSettled,
    weeklySettled,
    ffSettled,
    equitySettled,
    openOrdersSettled,
    openInboxSettled,
  ] = await Promise.allSettled([
    supabase
      .from('monthly_snapshots')
      .select('id, period_key, studio_id, snapshot_data, created_at')
      .eq('period_key', periodKey),
    supabase
      .from('weekly_reports')
      .select(
        'id, period_key, studio_id, account_id, week_1_usd, week_2_usd, week_3_usd, week_4_usd, notes, meta'
      )
      .eq('period_key', periodKey)
      .range(0, 1999),
    supabase
      .from('ff_items')
      .select(
        'id, period_key, studio_id, item_type, category, person_name, label, usd_amount, idr_amount, is_paid, sort_order, subgroup_order'
      )
      .eq('period_key', periodKey)
      .order('subgroup_order', { ascending: true })
      .order('sort_order', { ascending: true })
      .range(0, 1999),
    supabase
      .from('equity_records')
      .select(
        'id, period_key, studio_id, record_type, platform_or_bank, account_number, amount_idr, amount_usd, proof_url, proof_urls, sort_order, category_code, is_verified, notes, updated_at'
      )
      .eq('period_key', periodKey)
      .order('sort_order', { ascending: true }),
    shouldFetchLiveOrders
      ? supabase
          .from('order_entries')
          .select(
            'id, period_key, studio_id, account_id, week_number, client_name, item_title, platform, payment_method, status, agreed_usd, net_real_usd, boost_tip_usd, order_date, done_date, notes'
          )
          .eq('period_key', periodKey)
          .range(0, 1999)
      : Promise.resolve({ data: null, error: null }),
    shouldFetchLiveOrders
      ? supabase
          .from('inbox_entries')
          .select(
            'id, period_key, studio_id, account_id, week_number, entry_date, client_name, platform, inquiry_status, agreed_usd, notes, created_at'
          )
          .eq('period_key', periodKey)
          .range(0, 1999)
      : Promise.resolve({ data: null, error: null }),
  ]);

  const snapshotsRes =
    snapshotsSettled.status === 'fulfilled'
      ? snapshotsSettled.value
      : { data: [], error: { message: 'snapshots request failed' } };
  const weeklyRes =
    weeklySettled.status === 'fulfilled'
      ? weeklySettled.value
      : { data: [], error: { message: 'weekly_reports request failed' } };
  const ffRes =
    ffSettled.status === 'fulfilled'
      ? ffSettled.value
      : { data: [], error: { message: 'ff_items request failed' } };
  const equityRes =
    equitySettled.status === 'fulfilled'
      ? equitySettled.value
      : { data: [], error: { message: 'equity_records request failed' } };
  const openOrdersRes =
    openOrdersSettled.status === 'fulfilled'
      ? openOrdersSettled.value
      : { data: null, error: { message: 'order_entries request failed' } };
  const openInboxRes =
    openInboxSettled.status === 'fulfilled'
      ? openInboxSettled.value
      : { data: null, error: { message: 'inbox_entries request failed' } };

  let weeklyErrored =
    weeklySettled.status === 'rejected' || Boolean(weeklyRes.error);
  let weeklyDataRows = weeklyRes.data as unknown[] | null;
  if (
    weeklyRes.error &&
    ((weeklyRes.error.message ?? '').includes('meta') ||
      (weeklyRes.error.message ?? '').includes('42703'))
  ) {
    const fallbackWk = await supabase
      .from('weekly_reports')
      .select(
        'id, period_key, studio_id, account_id, week_1_usd, week_2_usd, week_3_usd, week_4_usd, notes'
      )
      .eq('period_key', periodKey)
      .range(0, 1999);
    weeklyDataRows = fallbackWk.data as unknown[] | null;
    weeklyErrored = Boolean(fallbackWk.error);
  }

  let inboxErrored =
    shouldFetchLiveOrders &&
    (openInboxSettled.status === 'rejected' || Boolean(openInboxRes.error));
  let openInboxDataRows = openInboxRes.data as unknown[] | null;
  if (
    shouldFetchLiveOrders &&
    openInboxRes.error &&
    ((openInboxRes.error.message ?? '').includes('week_number') ||
      (openInboxRes.error.message ?? '').includes('entry_date') ||
      (openInboxRes.error.message ?? '').includes('42703'))
  ) {
    const fallbackInb = await supabase
      .from('inbox_entries')
      .select(
        'id, period_key, studio_id, account_id, client_name, platform, inquiry_status, agreed_usd, notes, created_at'
      )
      .eq('period_key', periodKey)
      .range(0, 1999);
    openInboxDataRows = fallbackInb.data as unknown[] | null;
    inboxErrored = Boolean(fallbackInb.error);
  }

  let ffErrored = ffSettled.status === 'rejected' || Boolean(ffRes.error);
  let ffDataRows = ffRes.data as unknown[] | null;
  if (ffRes.error && (ffRes.error.message ?? '').includes('subgroup_order')) {
    const fallbackFf = await supabase
      .from('ff_items')
      .select(
        'id, period_key, studio_id, item_type, category, person_name, label, usd_amount, idr_amount, is_paid, sort_order'
      )
      .eq('period_key', periodKey)
      .order('sort_order', { ascending: true })
      .range(0, 1999);
    ffDataRows = fallbackFf.data as unknown[] | null;
    ffErrored = Boolean(fallbackFf.error);
  }

  let equityErrored =
    equitySettled.status === 'rejected' || Boolean(equityRes.error);
  let equityDataRows = equityRes.data as unknown[] | null;
  if (
    equityRes.error &&
    (equityRes.error.message.includes('proof_urls') ||
      equityRes.error.message.includes('sort_order') ||
      equityRes.error.message.includes('category_code'))
  ) {
    const fallbackEq = await supabase
      .from('equity_records')
      .select(
        'id, period_key, studio_id, record_type, platform_or_bank, account_number, amount_idr, amount_usd, proof_url, is_verified, notes, updated_at'
      )
      .eq('period_key', periodKey);
    equityDataRows = fallbackEq.data as unknown[] | null;
    equityErrored = Boolean(fallbackEq.error);
  }

  const ordersErrored =
    shouldFetchLiveOrders &&
    (openOrdersSettled.status === 'rejected' || Boolean(openOrdersRes.error));
  const hadLiveOrdersError = Boolean(ordersErrored || inboxErrored);
  const hadPartialError = Boolean(
    snapshotsSettled.status === 'rejected' ||
      snapshotsRes.error ||
      weeklyErrored ||
      ffErrored ||
      equityErrored ||
      hadLiveOrdersError
  );

  const equityRaw = (equityDataRows ?? []) as DbEquityRecordRow[];
  const allProofCandidatePaths: string[] = [
    ...equityRaw.map((e) => e.proof_url ?? ''),
    ...equityRaw.flatMap((e) =>
      Array.isArray(e.proof_urls)
        ? e.proof_urls.map((p) => p?.path || p?.url || '')
        : []
    ),
  ];
  const signedMap = await withTimeoutFallback(
    signProofPaths(allProofCandidatePaths),
    NON_CRITICAL_BOOT_TIMEOUT_MS,
    new Map<string, string>()
  );

  const equityRecords = equityRaw.map((e) => {
    const rawList = Array.isArray(e.proof_urls) ? e.proof_urls : [];
    const normalizedProofUrls: DbEquityProofShot[] =
      rawList.length > 0
        ? rawList
            .map((shot) => {
              const rawRef = (shot?.path || shot?.url || '').trim();
              if (!rawRef) return null;
              const resolvedUrl = signedMap.get(rawRef) ?? shot.url ?? rawRef;
              return {
                url: resolvedUrl,
                path: shot.path ?? (!rawRef.startsWith('http') ? rawRef : undefined),
                caption: shot.caption,
              };
            })
            .filter((s): s is NonNullable<typeof s> => Boolean(s))
        : e.proof_url && e.proof_url.trim()
          ? [
              {
                url: signedMap.get(e.proof_url) ?? e.proof_url,
                path: !e.proof_url.startsWith('http') ? e.proof_url : undefined,
              },
            ]
          : [];

    const resolvedLegacyUrl =
      e.proof_url && signedMap.has(e.proof_url)
        ? signedMap.get(e.proof_url)!
        : normalizedProofUrls[0]?.url ?? e.proof_url;

    return {
      ...e,
      proof_url: resolvedLegacyUrl,
      proof_urls: normalizedProofUrls,
    };
  });

  if (
    weeklyErrored &&
    ffErrored &&
    equityErrored &&
    (!shouldFetchLiveOrders || (ordersErrored && inboxErrored))
  ) {
    return null;
  }

  return {
    periodKey,
    snapshots: (snapshotsRes.data ?? []) as DbMonthlySnapshotRow[],
    weeklyReports: (weeklyDataRows ?? []) as DbWeeklyReportRow[],
    ffItems: (ffDataRows ?? []) as DbFFItemRow[],
    equityRecords,
    ...(shouldFetchLiveOrders && !ordersErrored
      ? {
          orderEntries: (openOrdersRes.data ?? []) as DbOrderEntryRow[],
        }
      : {}),
    ...(shouldFetchLiveOrders && !inboxErrored
      ? {
          inboxEntries: (openInboxDataRows ?? []) as DbInboxEntryRow[],
        }
      : {}),
    hadPartialError,
    hadLiveOrdersError,
  };
}

/**
 * Lazy on-demand module loader with 1,000+ row pagination for large tables.
 */
export async function fetchLazyModuleDataFromSupabase(
  periodKey: string,
  moduleName: LazyPeriodModule
): Promise<LiveLazyModulePayload | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();

  if (moduleName === 'daily') {
    let inboxColumnSelect =
      'id, period_key, studio_id, account_id, week_number, entry_date, client_name, platform, inquiry_status, agreed_usd, notes, created_at';
    const [inboxRes, orderRes, outsourceRes] = await Promise.all([
      fetchAllPagedRows<DbInboxEntryRow>(async (from, to) => {
        const res = await supabase
          .from('inbox_entries')
          .select(inboxColumnSelect)
          .eq('period_key', periodKey)
          .range(from, to);
        if (
          res.error &&
          ((res.error.message ?? '').includes('week_number') ||
            (res.error.message ?? '').includes('entry_date') ||
            (res.error.message ?? '').includes('42703'))
        ) {
          inboxColumnSelect =
            'id, period_key, studio_id, account_id, client_name, platform, inquiry_status, agreed_usd, notes, created_at';
          return supabase
            .from('inbox_entries')
            .select(inboxColumnSelect)
            .eq('period_key', periodKey)
            .range(from, to);
        }
        return res;
      }),
      fetchAllPagedRows<DbOrderEntryRow>((from, to) =>
        supabase
          .from('order_entries')
          .select(
            'id, period_key, studio_id, account_id, week_number, client_name, item_title, platform, payment_method, status, agreed_usd, net_real_usd, boost_tip_usd, order_date, done_date, notes'
          )
          .eq('period_key', periodKey)
          .range(from, to)
      ),
      fetchAllPagedRows<DbOutsourceProjectRow>((from, to) =>
        supabase
          .from('outsource_projects')
          .select(
            'id, period_key, studio_id, order_id, project_title, real_value_usd, max_budget_usd, freelancers, total_deal_usd, guardrail_status, created_by'
          )
          .eq('period_key', periodKey)
          .range(from, to)
      ),
    ]);

    if (inboxRes.hadError && orderRes.hadError && outsourceRes.hadError) {
      return null;
    }

    return {
      periodKey,
      module: 'daily',
      inboxEntries: inboxRes.rows,
      orderEntries: orderRes.rows,
      outsourceProjects: outsourceRes.rows,
      hadError: inboxRes.hadError || orderRes.hadError || outsourceRes.hadError,
    };
  }

  if (moduleName === 'manifests') {
    const res = await supabase
      .from('manifests')
      .select('id, period_key, studio_id, content, submitted_by, submitted_at')
      .eq('period_key', periodKey);
    if (res.error) return null;
    return {
      periodKey,
      module: 'manifests',
      manifests: (res.data ?? []) as DbManifestRow[],
    };
  }

  if (moduleName === 'renstra') {
    const res = await supabase
      .from('renstra_items')
      .select(
        'id, period_key, studio_id, title, target_usd, action_plan, monthly_notes, status, updated_at'
      )
      .eq('period_key', periodKey)
      .order('updated_at', { ascending: true });
    if (res.error) return null;
    let strictItems = ((res.data ?? []) as DbRenstraItemRow[]).filter(
      (row) => !row.period_key || row.period_key === periodKey
    );
    if (strictItems.length === 0 && typeof window !== 'undefined') {
      try {
        const earlyRes = await fetch(
          `/api/ops/renstra-early?periodKey=${encodeURIComponent(periodKey)}`,
          { method: 'GET', cache: 'no-store' }
        );
        if (earlyRes.ok) {
          const earlyJson = (await earlyRes.json().catch(() => null)) as {
            ok?: boolean;
            items?: DbRenstraItemRow[];
          } | null;
          if (earlyJson?.ok && Array.isArray(earlyJson.items)) {
            strictItems = earlyJson.items.filter(
              (row) => !row.period_key || row.period_key === periodKey
            );
          }
        }
      } catch {
        // Non-fatal early-open read fallback
      }
    }
    return {
      periodKey,
      module: 'renstra',
      renstraItems: strictItems,
    };
  }

  if (moduleName === 'sop') {
    const res = await supabase
      .from('sop_docs')
      .select('id, studio_id, title, category, content, updated_at');
    if (res.error) return null;
    return {
      periodKey,
      module: 'sop',
      sopDocs: (res.data ?? []) as DbSopDocRow[],
    };
  }

  const res = await supabase
    .from('payslips')
    .select(
      'id, period_key, studio_id, recipient_name, recipient_role, slip_code, items, total_idr, status'
    )
    .eq('period_key', periodKey);
  if (res.error) return null;
  return {
    periodKey,
    module: 'payslips',
    payslips: (res.data ?? []) as DbPayslipRow[],
  };
}

export async function fetchPeriodDataFromSupabase(
  periodKey: string
): Promise<LivePeriodPayload | null> {
  if (!isSupabaseConfigured()) return null;

  const [core, daily, manifests, renstra, sop, payslips] = await Promise.all([
    fetchCorePeriodDataFromSupabase(periodKey),
    fetchLazyModuleDataFromSupabase(periodKey, 'daily'),
    fetchLazyModuleDataFromSupabase(periodKey, 'manifests'),
    fetchLazyModuleDataFromSupabase(periodKey, 'renstra'),
    fetchLazyModuleDataFromSupabase(periodKey, 'sop'),
    fetchLazyModuleDataFromSupabase(periodKey, 'payslips'),
  ]);

  if (!core) return null;

  return {
    periodKey,
    snapshots: core.snapshots,
    inboxEntries: daily?.inboxEntries ?? [],
    orderEntries: daily?.orderEntries ?? [],
    outsourceProjects: daily?.outsourceProjects ?? [],
    weeklyReports: core.weeklyReports,
    ffItems: core.ffItems,
    equityRecords: core.equityRecords,
    householdJournals: [],
    manifests: manifests?.manifests ?? [],
    renstraItems: renstra?.renstraItems ?? [],
    sopDocs: sop?.sopDocs ?? [],
    payslips: payslips?.payslips ?? [],
  };
}

export async function fetchAuditLogsFromSupabase(filters?: {
  periodKey?: string;
  tableName?: string;
  userEmail?: string;
  limit?: number;
}): Promise<DbAuditLogRow[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = createClient();
  let query = supabase
    .from('audit_logs')
    .select(
      'id, user_id, user_email, action, table_name, record_id, period_key, studio_id, old_data, new_data, created_at, created_at_wib'
    )
    .order('created_at', { ascending: false })
    .limit(filters?.limit ?? 150);

  if (filters?.periodKey && filters.periodKey !== 'ALL') {
    query = query.eq('period_key', filters.periodKey);
  }
  if (filters?.tableName && filters.tableName !== 'ALL') {
    query = query.eq('table_name', filters.tableName);
  }
  if (filters?.userEmail && filters.userEmail.trim()) {
    query = query.ilike('user_email', `%${filters.userEmail.trim().toLowerCase()}%`);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(formatSupabaseErrorMessage(error));
  }
  return (data ?? []) as DbAuditLogRow[];
}

export async function upsertManagedUserInSupabase(payload: {
  id?: string;
  email: string;
  full_name: string;
  role_label: string;
  division?: string;
  tier: 1 | 2 | 3 | 4;
  studio_ids: string[];
  finance_studio_ids: string[];
  assigned_account_ids: string[];
  household_access?: string[];
  avatar_url?: string | null;
  is_active: boolean;
}): Promise<DbUserRow | null> {
  if (!isSupabaseConfigured()) return null;

  // Prefer Tier-1-gated server endpoint (/api/admin/users) so RLS never blocks Super Admin edits
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        email: payload.email.trim().toLowerCase(),
        avatar_url:
          payload.avatar_url !== undefined
            ? sanitizePersistableUrl(payload.avatar_url)
            : undefined,
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      user?: DbUserRow;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal menyimpan data user ke database.');
    }
    return data.user ?? null;
  }

  const supabase = createClient();
  const normalizedEmail = payload.email.trim().toLowerCase();

  const row: Record<string, unknown> = {
    email: normalizedEmail,
    full_name: payload.full_name.trim() || normalizedEmail,
    role_label: payload.role_label.trim() || 'Admin',
    division: (payload.division ?? '').trim(),
    tier: payload.tier,
    studio_ids: payload.studio_ids,
    finance_studio_ids: payload.finance_studio_ids,
    assigned_account_ids: payload.assigned_account_ids,
    household_access: payload.household_access ?? [],
    is_active: payload.is_active,
  };

  if (payload.avatar_url !== undefined) {
    row.avatar_url = sanitizePersistableUrl(payload.avatar_url);
  }

  if (payload.id && isUuidString(payload.id)) {
    const { data, error } = await supabase
      .from('users')
      .update(row)
      .eq('id', payload.id)
      .select(
        'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
      )
      .single();
    if (error) throw new Error(formatSupabaseErrorMessage(error));
    return data as DbUserRow;
  }

  const dedupedUserRows = dedupeRowsByConflictKey([row], ['email']);
  const { data, error } = await supabase
    .from('users')
    .upsert(dedupedUserRows[0] ?? row, { onConflict: 'email' })
    .select(
      'id, auth_user_id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, household_access, avatar_url, is_active, session_revoked_at'
    )
    .single();
  if (error) throw new Error(formatSupabaseErrorMessage(error));
  return data as DbUserRow;
}

export async function updateUserAvatarInSupabase(params: {
  userId?: string;
  email?: string;
  avatarUrl: string | null;
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const cleanUrl = sanitizePersistableUrl(params.avatarUrl);
  // Reject Base64 data URLs from ever being written to DB
  if (params.avatarUrl && !cleanUrl) return;

  const supabase = createClient();
  if (params.userId && isUuidString(params.userId)) {
    const { error } = await supabase
      .from('users')
      .update({ avatar_url: cleanUrl })
      .eq('id', params.userId);
    if (error) throw new Error(formatSupabaseErrorMessage(error));
    return;
  }
  if (params.email && params.email.trim()) {
    const { error } = await supabase
      .from('users')
      .update({ avatar_url: cleanUrl })
      .eq('email', params.email.trim().toLowerCase());
    if (error) throw new Error(formatSupabaseErrorMessage(error));
  }
}

export async function upsertStudioInSupabase(
  profile: {
    id: string;
    slug: string;
    name: string;
    unitType: 'studio' | 'project';
    coordinator: string;
    niche: string;
    activeMarkets: string[];
    status?: StudioArchiveStatus;
    logoUrl?: string;
  },
  knownDbStudioIds?: Set<string>
): Promise<DbStudioRow | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const dbId = normalizeSlugToDbStudioId(profile.slug, knownDbStudioIds);
  const cleanCoordinator =
    sanitizeCoordinatorDisplayName(profile.coordinator) || '-';
  const cleanName = profile.name.trim() || profile.id;
  const normalizedStatus = normalizeStudioStatus(profile.status);
  const studioRows = dedupeRowsByConflictKey(
    [
      {
        id: dbId,
        name: cleanName,
        unit_type: profile.unitType === 'project' ? 'Project' : 'Studio',
        niche: profile.niche.trim(),
        markets: profile.activeMarkets,
        coordinator_name: cleanCoordinator,
        logo_url: sanitizePersistableUrl(profile.logoUrl),
      },
    ],
    ['id']
  );
  const { data, error } = await supabase
    .from('studios')
    .upsert(studioRows[0], { onConflict: 'id' })
    .select(
      'id, name, unit_type, rumah_usaha, niche, markets, coordinator_name, logo_url'
    )
    .single();
  if (error) throw new Error(formatSupabaseErrorMessage(error));
  if (knownDbStudioIds && data?.id) {
    knownDbStudioIds.add(data.id);
  }

  // Persist Studio archive status cleanly in existing public.app_settings table (0 unmigrated SQL columns)
  const statusKey = resolveStudioArchiveKey(profile.slug || dbId || profile.id);
  if (statusKey) {
    const { data: existingSettings, error: readStatusErr } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', STUDIO_STATUSES_SETTINGS_KEY)
      .maybeSingle();

    if (readStatusErr) {
      throw new Error(formatSupabaseErrorMessage(readStatusErr));
    }

    const nextStatusMap: StudioStatusMap = {
      ...normalizeStudioStatusMap(
        (existingSettings as { value?: unknown } | null)?.value as
          | StudioStatusMap
          | undefined
      ),
      [statusKey]: normalizedStatus,
    };

    const { error: writeStatusErr } = await supabase
      .from('app_settings')
      .upsert(
        {
          key: STUDIO_STATUSES_SETTINGS_KEY,
          value: nextStatusMap,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    if (writeStatusErr) {
      throw new Error(formatSupabaseErrorMessage(writeStatusErr));
    }
  }

  return data ? { ...(data as DbStudioRow), status: normalizedStatus } : null;
}

export async function fetchHouseholdUnitDataFromSupabase(
  periodKey: string,
  rumahUsahaId: 'santer' = 'santer'
): Promise<{
  journals: DbHouseholdJournalRow[];
  ffState: Record<string, unknown> | null;
}> {
  if (!isSupabaseConfigured()) {
    return { journals: [], ffState: null };
  }
  const supabase = createClient();
  const [journalsRes, ffRes] = await Promise.all([
    supabase
      .from('household_journals')
      .select(
        'id, period_key, rumah_usaha_id, entry_date, pos_category, description, debet_idr, kredit_idr, proof_url, created_by, created_at'
      )
      .eq('period_key', periodKey)
      .eq('rumah_usaha_id', rumahUsahaId)
      .order('entry_date', { ascending: true }),
    supabase
      .from('household_ff_items')
      .select('section_type, payload')
      .eq('period_key', periodKey)
      .eq('rumah_usaha_id', rumahUsahaId),
  ]);

  const rawJournals = (journalsRes.data ?? []) as DbHouseholdJournalRow[];
  const signedMap = await signProofPaths(
    rawJournals.map((j) => j.proof_url ?? '')
  );
  const journals = rawJournals.map((j) => ({
    ...j,
    proof_url:
      j.proof_url && signedMap.has(j.proof_url)
        ? signedMap.get(j.proof_url)!
        : j.proof_url,
  }));

  const stateRow = (ffRes.data ?? []).find((r) => r.section_type === 'state');
  return {
    journals,
    ffState:
      stateRow && typeof stateRow.payload === 'object' && stateRow.payload
        ? (stateRow.payload as Record<string, unknown>)
        : null,
  };
}

export async function upsertHouseholdFFStateInSupabase(
  periodKey: string,
  rumahUsahaId: 'santer',
  payload: Record<string, unknown>
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = createClient();
  const hhStateRows = dedupeRowsByConflictKey(
    [
      {
        period_key: periodKey,
        rumah_usaha_id: rumahUsahaId,
        section_type: 'state',
        payload,
      },
    ],
    ['period_key', 'rumah_usaha_id', 'section_type']
  );
  const { error } = await supabase.from('household_ff_items').upsert(
    hhStateRows[0],
    { onConflict: 'period_key,rumah_usaha_id,section_type' }
  );
  if (error) throw new Error(formatSupabaseErrorMessage(error));
}

export async function upsertHouseholdJournalRowsInSupabase(
  periodKey: string,
  rows: Array<{
    id: string;
    tgl: string;
    uraian: string;
    posting: string;
    akun: string;
    debet: number;
    kredit: number;
    verified?: boolean;
    proofUrl?: string | null;
  }>,
  rumahUsahaId: 'santer' = 'santer'
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = createClient();

  const [yrStr, moStr] = periodKey.split('-');
  const yr = yrStr || '2026';
  const mo = moStr || '10';

  const upsertPayload = rows.map((r) => {
    const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(r.tgl);
    const dayNum = parseInt(r.tgl, 10);
    const hasValidDay = Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31;
    if (!isIsoDate && !hasValidDay) {
      console.warn(
        '[upsertHouseholdJournalRowsInSupabase] Malformed journal date coerced to day 01',
        { rowId: r.id, rawDate: r.tgl, periodKey }
      );
    }
    const clampedDay = hasValidDay ? String(dayNum).padStart(2, '0') : '01';
    const entryDate = isIsoDate ? r.tgl : `${yr}-${mo}-${clampedDay}`;
    return {
      id: resolveDbRowUuid(r.id, `hh-${periodKey}-${rumahUsahaId}-${r.id}`),
      period_key: periodKey,
      rumah_usaha_id: rumahUsahaId,
      entry_date: entryDate,
      pos_category: r.posting,
      description: r.uraian,
      debet_idr: roundIdr(r.debet),
      kredit_idr: roundIdr(r.kredit),
      proof_url: sanitizePersistableUrl(r.proofUrl),
    };
  });

  const dedupedUpsertPayload = dedupeRowsByConflictKey(upsertPayload, ['id']);
  if (dedupedUpsertPayload.length > 0) {
    const { error } = await supabase
      .from('household_journals')
      .upsert(dedupedUpsertPayload, { onConflict: 'id' });
    if (error) throw new Error(formatSupabaseErrorMessage(error));
  }
}

export async function deleteHouseholdJournalRowInSupabase(
  periodKey: string,
  rowId: string,
  rumahUsahaId: 'santer' = 'santer'
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = createClient();
  const dbId = resolveDbRowUuid(rowId, `hh-${periodKey}-${rumahUsahaId}-${rowId}`);
  const deleteQuery = supabase
    .from('household_journals')
    .delete()
    .eq('id', dbId)
    .eq('period_key', periodKey);
  const { error } = await deleteQuery;
  if (error) throw new Error(formatSupabaseErrorMessage(error));
}

export interface MonthlySnapshotAccountInput {
  id: string;
  name: string;
  platform: string;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  nominalIdrOverride?: number | null;
}

export interface MonthlySnapshotStudioInput {
  studioSlug: string;
  studioName: string;
  accounts: MonthlySnapshotAccountInput[];
  expenseGroups: Array<{
    id: string;
    title: string;
    items: Array<{ id: string; name: string; amount: number; is_paid: boolean }>;
  }>;
  verifiedNetEquityIDR: number;
  cpm: number;
}

/**
 * Builds canonical studio snapshot JSON stored in `public.monthly_snapshots.snapshot_data`.
 * Emits BOTH `totalOmzetUsd` and `totalUsd` (identical canonical values) plus frozen `accounts`
 * so every MRG chart & PDF snapshot reader agrees across locked months.
 */
export function buildMonthlyStudioSnapshotPayload(params: {
  periodKey: string;
  dbStudioId: string;
  studioInput: MonthlySnapshotStudioInput;
  fxRate: number;
  lockedAt?: string;
}): {
  payload: Record<string, unknown>;
  totalUsd: number;
  totalIdr: number;
  totalExpensesIdr: number;
  netProfitIdr: number;
} {
  const effectiveFx = Math.max(1, roundIdr(params.fxRate || DEFAULT_FX_RATE));
  const st = params.studioInput;
  const monthly = summarizeStudioMonthly(st.accounts, effectiveFx);
  const flatExpenseItems = st.expenseGroups.flatMap((g) => g.items);
  const ff = calculateStudioFFSummary(flatExpenseItems, [
    { amount: monthly.totalIdr },
  ]);

  const canonicalUsd = roundUsd(monthly.totalUsd);
  const canonicalIdr = roundIdr(monthly.totalIdr);

  const payload: Record<string, unknown> = {
    periodKey: params.periodKey,
    studioId: params.dbStudioId,
    studioName: st.studioName,
    fxRate: effectiveFx,
    totalOmzetUsd: canonicalUsd,
    totalUsd: canonicalUsd,
    totalOmzetIdr: canonicalIdr,
    totalExpensesIdr: roundIdr(ff.totalCpmIdr),
    paidExpensesIdr: roundIdr(ff.totalPaidCpmIdr),
    unpaidExpensesIdr: roundIdr(ff.totalUnpaidCpmIdr),
    netProfitIdr: roundIdr(ff.netProfitIdr),
    verifiedEquityIdr: roundIdr(st.verifiedNetEquityIDR),
    cpm: roundUsd(st.cpm),
    accountCount: st.accounts.length,
    accounts: st.accounts.map((acc) => ({
      id: acc.id,
      name: acc.name,
      platform: acc.platform,
      w1: roundUsd(acc.w1),
      w2: roundUsd(acc.w2),
      w3: roundUsd(acc.w3),
      w4: roundUsd(acc.w4),
      ...(acc.nominalIdrOverride !== undefined && acc.nominalIdrOverride !== null
        ? { nominalIdrOverride: roundIdr(acc.nominalIdrOverride) }
        : {}),
    })),
    lockedAt: params.lockedAt ?? new Date().toISOString(),
  };

  return {
    payload,
    totalUsd: canonicalUsd,
    totalIdr: canonicalIdr,
    totalExpensesIdr: roundIdr(ff.totalCpmIdr),
    netProfitIdr: roundIdr(ff.netProfitIdr),
  };
}

/**
 * Computes final frozen studio + global figures strictly via `lib/finance-engine.ts`
 * using the period's `fx_rate`, upserts into `public.monthly_snapshots`, and sets
 * `public.monthly_periods.status` to `'LOCKED'` (or re-opens to `'OPEN'`).
 */
export async function setPeriodLockStatusInSupabase(params: {
  periodKey: string;
  label: string;
  targetStatus: 'OPEN' | 'LOCKED';
  fxRate: number;
  actorUserId?: string | null;
  knownDbStudioIds?: Set<string>;
  studioInputs: MonthlySnapshotStudioInput[];
}): Promise<DbMonthlyPeriodRow> {
  const effectiveFx = Math.max(1, roundIdr(params.fxRate || DEFAULT_FX_RATE));

  if (!isSupabaseConfigured()) {
    return {
      period_key: params.periodKey,
      label: params.label,
      status: params.targetStatus,
      fx_rate: effectiveFx,
      locked_at: params.targetStatus === 'LOCKED' ? new Date().toISOString() : null,
      locked_by: params.targetStatus === 'LOCKED' ? (params.actorUserId ?? null) : null,
    };
  }

  const supabase = createClient();

  // Ensure the monthly_periods row exists first
  const periodUpsertRows = dedupeRowsByConflictKey(
    [
      {
        period_key: params.periodKey,
        label: params.label,
        fx_rate: effectiveFx,
      },
    ],
    ['period_key']
  );
  const { error: ensurePeriodErr } = await supabase
    .from('monthly_periods')
    .upsert(periodUpsertRows[0], { onConflict: 'period_key' });
  if (ensurePeriodErr) {
    throw new Error(formatSupabaseErrorMessage(ensurePeriodErr));
  }

  if (params.targetStatus === 'LOCKED') {
    let globalOmzetUsd = 0;
    let globalOmzetIdr = 0;
    let globalExpensesIdr = 0;
    let globalNetProfitIdr = 0;
    let globalEquityIdr = 0;
    let globalCpm = 0;

    const lockedAtIso = new Date().toISOString();
    const studioBreakdown: Array<Record<string, unknown>> = [];
    const studioSnapshotRows: Array<{
      period_key: string;
      studio_id: string;
      snapshot_data: Record<string, unknown>;
    }> = [];

    for (const st of params.studioInputs) {
      const dbStudioId = normalizeSlugToDbStudioId(
        st.studioSlug,
        params.knownDbStudioIds
      );

      const built = buildMonthlyStudioSnapshotPayload({
        periodKey: params.periodKey,
        dbStudioId,
        studioInput: st,
        fxRate: effectiveFx,
        lockedAt: lockedAtIso,
      });

      studioBreakdown.push(built.payload);
      globalOmzetUsd = roundUsd(globalOmzetUsd + built.totalUsd);
      globalOmzetIdr = roundIdr(globalOmzetIdr + built.totalIdr);
      globalExpensesIdr = roundIdr(globalExpensesIdr + built.totalExpensesIdr);
      globalNetProfitIdr = roundIdr(globalNetProfitIdr + built.netProfitIdr);
      globalEquityIdr = roundIdr(globalEquityIdr + st.verifiedNetEquityIDR);
      globalCpm = roundUsd(globalCpm + st.cpm);

      studioSnapshotRows.push({
        period_key: params.periodKey,
        studio_id: dbStudioId,
        snapshot_data: built.payload,
      });
    }

    const dedupedStudioSnapshots = dedupeRowsByConflictKey(
      studioSnapshotRows,
      ['period_key', 'studio_id']
    );
    if (dedupedStudioSnapshots.length > 0) {
      const { error: snapErr } = await supabase
        .from('monthly_snapshots')
        .upsert(dedupedStudioSnapshots, { onConflict: 'period_key,studio_id' });
      if (snapErr) {
        throw new Error(formatSupabaseErrorMessage(snapErr));
      }
    }

    // Upsert global snapshot (studio_id IS NULL) safely via select -> update/insert
    const globalSnapshotData = {
      periodKey: params.periodKey,
      fxRate: effectiveFx,
      totalOmzetUsd: globalOmzetUsd,
      totalUsd: globalOmzetUsd,
      totalOmzetIdr: globalOmzetIdr,
      totalOmzetIdrAtFx: usdToIdr(globalOmzetUsd, effectiveFx),
      totalExpensesIdr: globalExpensesIdr,
      netProfitIdr: globalNetProfitIdr,
      totalVerifiedEquityIdr: globalEquityIdr,
      totalCpm: globalCpm,
      studioCount: params.studioInputs.length,
      studios: studioBreakdown,
      lockedAt: lockedAtIso,
    };

    const { data: existingGlobal } = await supabase
      .from('monthly_snapshots')
      .select('id')
      .eq('period_key', params.periodKey)
      .is('studio_id', null)
      .maybeSingle();

    if (existingGlobal?.id) {
      const { error: gUpdErr } = await supabase
        .from('monthly_snapshots')
        .update({ snapshot_data: globalSnapshotData })
        .eq('id', existingGlobal.id);
      if (gUpdErr) throw new Error(formatSupabaseErrorMessage(gUpdErr));
    } else {
      const { error: gInsErr } = await supabase
        .from('monthly_snapshots')
        .insert({
          period_key: params.periodKey,
          studio_id: null,
          snapshot_data: globalSnapshotData,
        });
      if (gInsErr) throw new Error(formatSupabaseErrorMessage(gInsErr));
    }
  }

  if (typeof window !== 'undefined') {
    const serverRes = await patchPeriodStatusOnServer({
      periodKey: params.periodKey,
      status: params.targetStatus,
      fxRate: effectiveFx,
    });
    return serverRes.period;
  }

  const nowIso = new Date().toISOString();
  const { data: updatedPeriod, error: lockErr } = await supabase
    .from('monthly_periods')
    .update({
      status: params.targetStatus,
      fx_rate: effectiveFx,
      locked_at: params.targetStatus === 'LOCKED' ? nowIso : null,
      locked_by:
        params.targetStatus === 'LOCKED' &&
        params.actorUserId &&
        isUuidString(params.actorUserId)
          ? params.actorUserId
          : null,
    })
    .eq('period_key', params.periodKey)
    .select('period_key, label, status, fx_rate, locked_at, locked_by')
    .single();

  if (lockErr) {
    throw new Error(formatSupabaseErrorMessage(lockErr));
  }

  return {
    ...(updatedPeriod as DbMonthlyPeriodRow),
    fx_rate: Number((updatedPeriod as DbMonthlyPeriodRow).fx_rate) || effectiveFx,
  };
}

/**
 * Helper to build clean normalized DB mutation rows for a studio's operational & finance tables.
 */
export interface BuildOrderRowsParams {
  periodKey: string;
  dbStudioId: string;
  orders: Array<{
    id: string;
    accountId: string;
    week?: number;
    clientName: string;
    product: string;
    executorType?: string;
    talent1?: string;
    talent2?: string;
    talent3?: string;
    orderInDate: string;
    deadlineDate: string;
    agreedValueUSD?: number;
    realValueUSD: number;
    partialUSD?: number;
    realIdr?: number;
    partialIdr?: number;
    isTransferred?: boolean;
    carriedPaid?: boolean;
    status: string;
    boostTipUSD: number;
    paymentMethod: string;
    notes?: string;
  }>;
  accountPlatforms: Map<string, string>;
  knownDbAccountIds: Set<string>;
}

export interface BuildInboxRowsParams {
  periodKey: string;
  dbStudioId: string;
  inbox: Array<{
    id: string;
    accountId: string;
    week?: number;
    date?: string;
    clientName: string;
    product: string;
    agreedValueUSD: number;
    feePct?: number;
    agreedIdr?: number;
    isTransferred?: boolean;
    status: string;
    paymentMethod: string;
  }>;
  accountPlatforms: Map<string, string>;
  knownDbAccountIds: Set<string>;
}

function buildOrderRowsImpl(params: BuildOrderRowsParams) {
  const orderRows = params.orders.map((ord) => {
    const platform = params.accountPlatforms.get(ord.accountId) ?? 'VGen';
    const weekNumber = resolveEntryWeekNumber({
      week: ord.week,
      orderInDate: ord.orderInDate,
    });
    const hasExplicitAgreed =
      ord.agreedValueUSD !== undefined &&
      ord.agreedValueUSD !== null &&
      Number.isFinite(Number(ord.agreedValueUSD));
    const fin = hasExplicitAgreed
      ? calculateOrderFinancials({
          platform,
          agreedUsd: Number(ord.agreedValueUSD),
          boostTipUsd: ord.boostTipUSD,
          paymentMethod: ord.paymentMethod,
        })
      : null;
    const netRealUsd =
      ord.realValueUSD > 0
        ? roundUsd(ord.realValueUSD)
        : fin
          ? fin.netRealUsd
          : 0;
    const agreedUsd = fin ? fin.agreedUsd : netRealUsd;
    const validOrderDate = /^\d{4}-\d{2}-\d{2}$/.test(ord.orderInDate)
      ? ord.orderInDate
      : null;
    const validDoneDate =
      ord.status === 'Done' && /^\d{4}-\d{2}-\d{2}$/.test(ord.deadlineDate)
        ? ord.deadlineDate
        : null;
    const isLtkPlatform = normalizePlatformDisplay(platform) === 'LTK';
    const effectiveOrderPaymentMethod =
      isLtkPlatform && typeof ord.isTransferred === 'boolean'
        ? ord.isTransferred
          ? 'Sudah Bayar'
          : 'Belum Bayar'
        : ord.paymentMethod || (isLtkPlatform ? 'Belum Bayar' : 'VGen Payments');
    return {
      id: resolveDbRowUuid(
        ord.id,
        `ord-${params.periodKey}-${params.dbStudioId}-${ord.id}`
      ),
      period_key: params.periodKey,
      studio_id: params.dbStudioId,
      account_id: resolvePersistableAccountId(
        ord.accountId,
        params.knownDbAccountIds
      ),
      week_number: weekNumber,
      client_name: ord.clientName,
      item_title: ord.product,
      platform,
      payment_method: effectiveOrderPaymentMethod,
      status: ord.status || 'Queue',
      agreed_usd: agreedUsd,
      net_real_usd: netRealUsd,
      boost_tip_usd: roundUsd(ord.boostTipUSD),
      order_date: validOrderDate,
      done_date: validDoneDate,
      notes: encodeOrderNotesWithMeta(ord.notes, {
        partialUSD: ord.partialUSD,
        deadlineDate: ord.deadlineDate,
        talent1: ord.talent1,
        talent2: ord.talent2,
        talent3: ord.talent3,
        executorType: ord.executorType,
        realIdr: ord.realIdr,
        partialIdr: ord.partialIdr,
        isTransferred: ord.isTransferred,
        carriedPaid: ord.carriedPaid,
      }),
    };
  });
  return dedupeRowsByConflictKey(orderRows, ['id']);
}

function buildInboxRowsImpl(params: BuildInboxRowsParams) {
  const inboxRows = params.inbox.map((row) => {
    const explicitWeek = resolveEntryWeekNumber({
      week: row.week,
      date: row.date,
    });
    const validDate =
      row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date.trim())
        ? row.date.trim()
        : undefined;
    const platform = params.accountPlatforms.get(row.accountId) ?? 'VGen';
    const isLtkPlatform = normalizePlatformDisplay(platform) === 'LTK';
    const effectivePaymentMethod =
      isLtkPlatform && typeof row.isTransferred === 'boolean'
        ? row.isTransferred
          ? 'Sudah Bayar'
          : 'Belum Bayar'
        : row.paymentMethod;
    return {
      id: resolveDbRowUuid(
        row.id,
        `inb-${params.periodKey}-${params.dbStudioId}-${row.id}`
      ),
      period_key: params.periodKey,
      studio_id: params.dbStudioId,
      account_id: resolvePersistableAccountId(
        row.accountId,
        params.knownDbAccountIds
      ),
      week_number: explicitWeek,
      ...(validDate ? { entry_date: validDate } : {}),
      client_name: row.clientName,
      platform,
      inquiry_status: row.status || 'Ongoing',
      agreed_usd: roundUsd(row.agreedValueUSD),
      notes: encodeInboxNotesWithMeta(row.product, effectivePaymentMethod, {
        week: explicitWeek,
        date: validDate,
        feePct: row.feePct,
        agreedIdr: row.agreedIdr,
        isTransferred: row.isTransferred,
        status: row.status,
      }),
    };
  });
  return dedupeRowsByConflictKey(inboxRows, ['id']);
}

export const liveDbRowBuilders = {
  buildWeeklyReportRows(params: {
    periodKey: string;
    dbStudioId: string;
    accounts: Array<{
      id: string;
      name: string;
      platform?: string;
      w1: number;
      w2: number;
      w3: number;
      w4: number;
      ordersDetail?: WeeklyAccountMetaPayload['ordersDetail'];
      last7Days?: WeeklyAccountMetaPayload['last7Days'];
      kpiChecklist?: WeeklyAccountMetaPayload['kpiChecklist'];
      kpiPillars?: WeeklyAccountMetaPayload['kpiPillars'];
    }>;
    knownDbAccountIds: Set<string>;
    hydratedRowIdByKey?: ReadonlyMap<string, string>;
  }) {
    const claimedIds = new Set<string>();
    const rows: Array<Record<string, unknown>> = [];

    for (const acc of params.accounts) {
      const normalizedPlatform = normalizePlatformDisplay(acc.platform ?? 'VGen')
        .trim()
        .toLowerCase();
      const canonicalMapKey = buildWeeklyReportMapKey(
        params.periodKey,
        params.dbStudioId,
        acc.id,
        acc.platform
      );
      const legacyMapKey = `${params.periodKey}::${params.dbStudioId}::${acc.id}`;
      const hydratedCandidate =
        params.hydratedRowIdByKey?.get(canonicalMapKey) ??
        params.hydratedRowIdByKey?.get(legacyMapKey);

      const deterministicId = toDeterministicUuid(
        `wk-${params.periodKey}-${params.dbStudioId}-${acc.id}-${normalizedPlatform}`
      );
      const weeklyRowId =
        hydratedCandidate && !claimedIds.has(hydratedCandidate)
          ? hydratedCandidate
          : !claimedIds.has(deterministicId)
            ? deterministicId
            : toDeterministicUuid(
                `wk-${params.periodKey}-${params.dbStudioId}-${acc.id}-${normalizedPlatform}-${rows.length}`
              );
      claimedIds.add(weeklyRowId);

      const weeklyMeta = buildWeeklyAccountMetaPayload({
        ordersDetail: acc.ordersDetail,
        last7Days: acc.last7Days,
        kpiChecklist: acc.kpiChecklist,
        kpiPillars: acc.kpiPillars,
      });

      rows.push({
        id: weeklyRowId,
        period_key: params.periodKey,
        studio_id: params.dbStudioId,
        account_id: resolvePersistableAccountId(
          acc.id,
          params.knownDbAccountIds
        ),
        week_1_usd: roundUsd(acc.w1),
        week_2_usd: roundUsd(acc.w2),
        week_3_usd: roundUsd(acc.w3),
        week_4_usd: roundUsd(acc.w4),
        notes: acc.name,
        ...(Object.keys(weeklyMeta).length > 0 ? { meta: weeklyMeta } : {}),
      });
    }

    return dedupeWeeklyReportRows(rows);
  },

  buildEquityRows(params: {
    periodKey: string;
    dbStudioId: string;
    fxRate: number;
    items: Array<{
      id: string;
      category: string;
      institutionName: string;
      accountHolder?: string;
      notes?: string;
      amountIDR: number;
      amountUSD?: number;
      proofImageUrl: string | null;
      proofUrls?: DbEquityProofShot[];
      isVerified?: boolean;
      sortOrder?: number;
    }>;
  }) {
    const mapCategoryToDb = (
      cat: string
    ): 'bank' | 'held_fund' | 'asset' | 'receivable' => {
      if (cat === 'bank') return 'bank';
      if (cat === 'market_hold') return 'held_fund';
      if (cat === 'receivable') return 'receivable';
      return 'asset';
    };

    const equityRows = params.items.map((it, idx) => {
      const cleanShotList: DbEquityProofShot[] = [];
      for (const shot of it.proofUrls ?? []) {
        const canonicalPath = extractProofStoragePath(shot.url, shot.path);
        const persistable = sanitizePersistableUrl(
          canonicalPath || shot.path || shot.url
        );
        if (persistable) {
          cleanShotList.push({
            url: persistable,
            ...(shot.caption?.trim() ? { caption: shot.caption.trim() } : {}),
          });
        }
      }

      const legacyCanonical = extractProofStoragePath(it.proofImageUrl);
      const legacyClean = sanitizePersistableUrl(
        legacyCanonical || it.proofImageUrl
      );
      if (cleanShotList.length === 0 && legacyClean) {
        cleanShotList.push({ url: legacyClean });
      }

      const primaryProof = cleanShotList[0]?.url ?? legacyClean;
      const amountIdr = roundIdr(it.amountIDR);
      const amountUsd =
        it.amountUSD !== undefined
          ? roundUsd(it.amountUSD)
          : roundUsd(amountIdr / (params.fxRate || DEFAULT_FX_RATE));

      return {
        id: resolveDbRowUuid(
          it.id,
          `eq-${params.periodKey}-${params.dbStudioId}-${it.id}`
        ),
        period_key: params.periodKey,
        studio_id: params.dbStudioId,
        record_type: mapCategoryToDb(it.category),
        platform_or_bank: it.institutionName,
        account_number: it.accountHolder ?? null,
        amount_idr: amountIdr,
        amount_usd: amountUsd,
        proof_url: primaryProof,
        proof_urls: cleanShotList,
        sort_order: typeof it.sortOrder === 'number' ? it.sortOrder : idx,
        category_code: it.category,
        is_verified: Boolean(cleanShotList.length > 0 || primaryProof || it.isVerified),
        notes: it.notes?.trim() ? it.notes.trim() : it.category,
      };
    });
    return dedupeRowsByConflictKey(equityRows, ['id']);
  },

  buildFFExpenseRows(params: {
    periodKey: string;
    dbStudioId: string;
    fxRate: number;
    expenseGroups: Array<{
      id: string;
      title: string;
      items: Array<{
        id: string;
        name: string;
        amount: number;
        is_paid: boolean;
        subGroup?: string;
        subgroupOrder?: number;
        sortOrder?: number;
      }>;
    }>;
  }) {
    const rows: Array<Record<string, unknown>> = [];
    const seenIds = new Set<string>();
    let sortOrder = 0;

    params.expenseGroups.forEach((grp, catIdx) => {
      const persistedCategory = formatFFCategoryTitle(grp.title, catIdx);
      const canonicalGroupSlug = slugifyFFCategoryId(
        stripFFCategoryPrefix(grp.title) || grp.title
      );
      const { subGroups, ungrouped } = getVisualSubgroups(grp.items);

      const orderedEntries: Array<{
        item: (typeof grp.items)[number];
        subgroupOrder: number;
        personName: string | null;
      }> = [];

      subGroups.forEach((sg, sgIdx) => {
        for (const item of sg.items) {
          orderedEntries.push({
            item,
            subgroupOrder: sgIdx,
            personName: sg.name,
          });
        }
      });

      for (const item of ungrouped) {
        orderedEntries.push({
          item,
          subgroupOrder: 9999,
          personName: null,
        });
      }

      for (const entry of orderedEntries) {
        const resolvedId = resolveDbRowUuid(
          entry.item.id,
          `ff-${params.periodKey}-${params.dbStudioId}-${canonicalGroupSlug}-${entry.item.id}`
        );
        if (seenIds.has(resolvedId)) continue;
        seenIds.add(resolvedId);

        sortOrder += 1;
        const idrAmount = roundIdr(entry.item.amount);
        rows.push({
          id: resolvedId,
          period_key: params.periodKey,
          studio_id: params.dbStudioId,
          item_type: 'expense',
          category: persistedCategory,
          person_name: entry.personName,
          label: entry.item.name,
          usd_amount: roundUsd(idrAmount / (params.fxRate || DEFAULT_FX_RATE)),
          idr_amount: idrAmount,
          is_paid: Boolean(entry.item.is_paid),
          subgroup_order: entry.subgroupOrder,
          sort_order: sortOrder,
        });
      }
    });
    return dedupeRowsByConflictKey(rows, ['id']);
  },

  buildOrderRows: buildOrderRowsImpl,

  buildOrderEntryRows: buildOrderRowsImpl,

  buildInboxRows: buildInboxRowsImpl,

  buildInboxEntryRows: buildInboxRowsImpl,

  buildOutsourceRows(params: {
    periodKey: string;
    dbStudioId: string;
    fxRate: number;
    actorUserId?: string | null;
    knownDbAccountIds?: Set<string>;
    accountIdByName?: ReadonlyMap<string, string>;
    entries: Array<{
      id: string;
      orderId?: string | null;
      accountId?: string | null;
      createdBy?: string | null;
      product: string;
      clientName: string;
      briefDate?: string;
      platform?: string;
      accountName?: string;
      freelancerName?: string;
      details?: string;
      executorType?: string;
      deadline?: string;
      focusAreas?: string[];
      isDone?: boolean;
      isPaid?: boolean;
      notes?: string;
      realValueUSD: number;
      dealFeeIDR: number;
      freelancers?: Array<{
        id: string;
        freelancerName: string;
        roleTag: string;
        progress: string;
        isDone?: boolean;
        isPaid?: boolean;
        dealFeeUSD: number;
        dealFeeIDR: number;
        executorType?: string;
      }>;
    }>;
  }) {
    const validActorUserId =
      params.actorUserId && isUuidString(params.actorUserId)
        ? params.actorUserId
        : null;

    const outsourceRows = params.entries.map((entry) => {
      const explicitAccountId = (entry.accountId ?? '').trim();
      const lookupAccountId =
        !explicitAccountId && entry.accountName
          ? params.accountIdByName?.get(entry.accountName.trim().toLowerCase()) ??
            ''
          : '';
      const resolvedExplicit = explicitAccountId
        ? resolvePersistableAccountId(
            explicitAccountId,
            params.knownDbAccountIds
          )
        : null;
      const resolvedLookup = lookupAccountId
        ? resolvePersistableAccountId(lookupAccountId, params.knownDbAccountIds)
        : null;
      const resolvedAccountId =
        resolvedExplicit ||
        resolvedLookup ||
        (explicitAccountId && explicitAccountId !== UNMATCHED_ACCOUNT_ID
          ? explicitAccountId
          : lookupAccountId || null);

      const resolvedCreatedBy =
        entry.createdBy && isUuidString(entry.createdBy)
          ? entry.createdBy
          : validActorUserId;

      const rawSlots = (entry.freelancers ?? []).slice(0, 3);
      const hasExplicitSlotPaid = rawSlots.some(
        (s) => typeof s.isPaid === 'boolean'
      );
      const baseSlots =
        rawSlots.length > 0
          ? rawSlots.map((s) => ({
              ...s,
              isDone: resolveOutsourceSlotIsDone(s),
              isPaid: resolveOutsourceSlotIsPaid(
                s,
                hasExplicitSlotPaid ? false : Boolean(entry.isPaid)
              ),
            }))
          : [
              {
                id: `${entry.id}-fl-1`,
                freelancerName: entry.freelancerName ?? '',
                roleTag: entry.focusAreas?.[0] ?? 'Full',
                progress: entry.isDone ? 'Done' : 'WIP',
                isDone: Boolean(entry.isDone),
                isPaid: Boolean(entry.isPaid),
                dealFeeUSD: roundUsd(
                  entry.dealFeeIDR / (params.fxRate || DEFAULT_FX_RATE)
                ),
                dealFeeIDR: entry.dealFeeIDR,
                executorType: entry.executorType,
              },
            ];
      const derivedFlags = deriveOutsourceProjectFlags(baseSlots, {
        isDone: entry.isDone,
        isPaid: entry.isPaid,
      });
      const cleanBriefDate = (entry.briefDate ?? '').trim();
      const enrichedSlots = baseSlots.slice(0, 3).map((s, idx) => {
        const slotIsDone = resolveOutsourceSlotIsDone(s);
        const slotIsPaid = resolveOutsourceSlotIsPaid(s, false);
        return idx === 0
          ? {
              ...s,
              isDone: slotIsDone,
              isPaid: slotIsPaid,
              projectIsDone: derivedFlags.isDone,
              projectIsPaid: derivedFlags.isPaid,
              ...(resolvedAccountId ? { accountId: resolvedAccountId } : {}),
              ...(entry.accountName ? { accountName: entry.accountName } : {}),
              ...(entry.platform ? { platform: entry.platform } : {}),
              ...(cleanBriefDate ? { briefDate: cleanBriefDate } : {}),
              ...(entry.deadline && entry.deadline.trim()
                ? { deadline: entry.deadline.trim() }
                : {}),
              ...(entry.details ? { details: entry.details } : {}),
              ...(entry.focusAreas && entry.focusAreas.length > 0
                ? { focusAreas: entry.focusAreas }
                : {}),
              ...(entry.notes ? { notes: entry.notes } : {}),
            }
          : {
              ...s,
              isDone: slotIsDone,
              isPaid: slotIsPaid,
            };
      });
      const guardrail = calculateOutsourceGuardrail({
        realValueUsd: entry.realValueUSD,
        fxRate: params.fxRate,
        freelancers:
          enrichedSlots.length > 0
            ? enrichedSlots.map((s) => ({
                id: s.id,
                freelancerName: s.freelancerName,
                roleTag: s.roleTag,
                progress: s.progress,
                dealFeeIDR: s.dealFeeIDR,
                dealFeeUSD: s.dealFeeUSD,
              }))
            : [{ dealFeeIDR: entry.dealFeeIDR }],
      });
      return {
        id: resolveDbRowUuid(
          entry.id,
          `out-${params.periodKey}-${params.dbStudioId}-${entry.id}`
        ),
        period_key: params.periodKey,
        studio_id: params.dbStudioId,
        ...(entry.orderId && isUuidString(entry.orderId)
          ? { order_id: entry.orderId }
          : {}),
        project_title: `${entry.product} — ${entry.clientName}`.trim(),
        real_value_usd: roundUsd(entry.realValueUSD),
        max_budget_usd: guardrail.maxBudgetUsd,
        freelancers: enrichedSlots,
        total_deal_usd: guardrail.totalDealUsd,
        guardrail_status: guardrail.isOverBudget ? 'OVER_BUDGET' : 'AMAN',
        ...(resolvedCreatedBy ? { created_by: resolvedCreatedBy } : {}),
      };
    });
    return dedupeRowsByConflictKey(outsourceRows, ['id']);
  },
};
