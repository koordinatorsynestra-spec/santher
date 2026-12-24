'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  canAccessInventoryRoute,
  isRouteAllowedForUser,
  normalizeHouseholdAccess,
  type RumahUsahaUnitId,
} from '@/lib/auth/session-guard';
import {
  buildOrderedExpenseGroupsFromDb,
  cloneExpenseGroupsFromPreviousPeriod,
  getPreviousPeriodKey,
  slugifyFFCategoryId,
  type DbFFItemLike,
} from './ff-utils';
import {
  canEditRenstraForPeriod,
  getRenstraEarlyOpenPeriodKey,
  resolveDefaultOpenPeriodKey,
  sortPeriodsDescending,
} from './period-utils';
import { decodeOrderNotesMeta } from './daily-carryover';
import { invalidateClientFetchCache } from './client-fetch-cache';
import {
  buildNormalizedAssignedAccountMatcher,
  cleanOutsourceAccountDisplayName,
  computeOutsourceTransferSplitPerArtist,
  deriveOutsourceProjectFlags,
  filterOutsourceEntriesForTier4Sync,
  matchesAccountIdentity,
  resolveOutsourceSlotIsDone,
  resolveOutsourceSlotIsPaid,
} from './outsource-utils';
import {
  isValidEquityProofRef,
  normalizeEquityProofShots,
} from './equity-proof-utils';
import {
  decodeRenstraBoardColumns,
  encodeRenstraBoardColumns,
  isRenstraBoardDbRow,
  RENSTRA_BOARD_ROW_STATUS,
  RENSTRA_BOARD_ROW_TITLE,
  type RenstraBoardColumn,
} from './renstra-board-utils';
import {
  decodeInboxNotesMeta,
  decodeWeeklyNotesMeta,
  flattenWeeklyKpiPillarsToChecklist,
  normalizeWeeklyKpiPillars,
  resolveExplicitInboxWeek,
  type WeeklyKpiCard,
  type WeeklyKpiPillar,
} from './persistence-meta';
import {
  DEFAULT_MODULE_VISIBILITY,
  isRouteVisibleByModuleConfig,
  type ModuleVisibilityConfig,
} from './module-visibility';
import {
  formatIdrCurrency,
  formatUsdCurrency,
} from './format-currency';
import {
  DEFAULT_MAINTENANCE_MODE,
  type MaintenanceModeConfig,
} from './maintenance-mode';
import {
  resolveStudioDisplayProfile,
  sanitizeCoordinatorDisplayName,
} from './overview-sync-utils';
import {
  normalizeCanonicalStudioSlug,
  normalizeStudioSlug,
  UNMATCHED_ACCOUNT_ID,
  UNMATCHED_ACCOUNT_LABEL,
} from './rbac-scope';
import {
  filterActiveStudios,
  getArchivedStudioSlugs,
  isStudioArchived,
  normalizeStudioStatus,
  normalizeStudioStatusMap,
  resolveStudioArchiveKey,
  type StudioStatusMap,
  type StudioStatusSource,
} from './studio-archive-guard';

export { UNMATCHED_ACCOUNT_ID, UNMATCHED_ACCOUNT_LABEL };
import {
  PENDING_LTK_INVOICE_DRAFT_KEY,
  type LtkInvoiceDraftPayload,
} from './ltk-invoice-utils';
import {
  buildWeeklyReportMapKey,
  clearQueuedDeletedRowIds,
  createOrOpenPeriodOnServer,
  dedupeRowsByConflictKey,
  DEFAULT_MONTHLY_PERIODS,
  deleteMonthlyPeriodOnServer,
  executeQueuedDeletesInSupabase,
  fetchAdminUsersRosterFromServer,
  fetchCorePeriodDataFromSupabase,
  fetchLazyModuleDataFromSupabase,
  fetchMaintenanceModeFromServer,
  fetchMasterDataFromSupabase,
  fetchModuleVisibilityFromServer,
  formatNowWibHHmm,
  formatSupabaseErrorMessage,
  isSupabaseConfigured,
  isUuidString,
  liveDbRowBuilders,
  monthLabelToPeriodKey,
  normalizeDbStudioIdToSlug,
  normalizeSlugToDbStudioId,
  patchMaintenanceModeOnServer,
  patchModuleVisibilityOnServer,
  periodKeyToMonthLabel,
  queueDeletedRowIds,
  resetDeletedRowQueues,
  resolveDbRowUuid,
  resolveEntryWeekNumber,
  setPeriodLockStatusInSupabase,
  syncStudioPeriodToSupabase,
  toDeterministicUuid,
  updateUserAvatarInSupabase,
  upsertManagedUserInSupabase,
  upsertStudioInSupabase,
  type DbAccountRow,
  type DbMonthlyPeriodRow,
  type DbMonthlySnapshotRow,
  type DbStudioRow,
  type DbUserRow,
  type DeletableSyncTable,
  type DeletePeriodServerResult,
  type LazyPeriodModule,
  type LiveCorePeriodPayload,
  type LiveLazyModulePayload,
  type LiveMasterSnapshot,
  type MonthlySnapshotStudioInput,
  type SupabaseClientLike,
  type SyncStatus,
} from '@/lib/supabase/live-sync';
import {
  calculateAdminPerformance,
  calculateOrderFinancials,
  calculateOutsourceGuardrail,
  calculateRunwayRatio,
  calculateStudioFFSummary,
  convertIdrToUsdExact,
  DEFAULT_FX_RATE as ENGINE_DEFAULT_FX_RATE,
  getPlatformRecognitionMode as engineGetPlatformRecognitionMode,
  isFiverrPlatform as engineIsFiverrPlatform,
  normalizePlatformDisplay,
  resolveFxRate,
  roundIdr,
  roundUsd,
  summarizeAccountMonthly,
  summarizeAccountOrders,
  resolveReportRevenueUsd,
  isGravioraLtkEarningScope,
  summarizeStudioLedgerWeek,
  summarizeStudioMonthly,
  usdToIdr,
} from './finance-engine';
export interface PayoutStreamReconciliation {
  id: string;
  paymentMethod: 'Paypal' | 'VGen Payments' | 'Stripe';
  payoutSourceAccount: string;
  idrNominal: number;
  usdNominal?: number;
  fxChannelRate?: number;
}

export type StudioId =
  | 'Synestra'
  | 'Imajiro'
  | 'Clove'
  | 'Graviora';

export type StudioSlug =
  | 'synestra'
  | 'imajiro'
  | 'clove'
  | 'graviora';

export type StudioUnitType = 'studio' | 'project';

/** Canonical Santher unit scope slug (3 Studios + 1 Project Graviora). */
export type StudioScopeSlug = StudioSlug;

export type ViewerTier = 1 | 2 | 3 | 4;

export type ViewerRole =
  | 'Super Admin'
  | 'Owner'
  | 'Manajemen'
  | 'Finance'
  | 'Kepala Unit'
  | 'Koordinator'
  | 'Admin'
  | 'Secondline'
  | 'Talent';

export interface ViewerProfile {
  id: string;
  /** Real UUID in public.users when hydrated from Supabase. */
  dbUserId?: string;
  label: string;
  /** Multi-role permissions array (source of truth for RBAC checks). */
  roles: ViewerRole[];
  /** Primary role alias preserved for UI labels and legacy consumers. */
  role: ViewerRole;
  /** Decoupled human-facing Role / Jabatan label (independent of Access Tier). */
  displayRole?: string;
  name: string;
  title?: string;
  division?: string;
  email?: string;
  allowedStudios: StudioScopeSlug[];
  /** PIC Keuangan dual-role studio scope hydrated from public.users.finance_studio_ids. */
  financeStudios?: StudioScopeSlug[];
  /** Rumah Usaha access scopes hydrated from public.users.household_access. */
  householdAccess?: RumahUsahaUnitId[];
  /** Active / Inactive status controlled by Super Admin. */
  status?: 'Active' | 'Inactive';
  /** Explicit Tier override for instant promotion / demotion in Super Admin. */
  isCustomTier?: ViewerTier;
  /** Assigned marketplace account IDs/names for Tier 4 Admin strict isolation. */
  assignedAccounts?: string[];
  /** Optional granular module route whitelist override. */
  allowedRoutesOverride?: string[];
  /** Unified synced profile photo URL (stored in Supabase Storage `avatars` bucket). */
  avatarUrl?: string;
}

export function getViewerDisplayRole(
  viewer?: Pick<ViewerProfile, 'role' | 'roles' | 'title' | 'displayRole'> | null
): string {
  if (!viewer) return 'Member';
  if (viewer.displayRole && viewer.displayRole.trim()) {
    return viewer.displayRole.trim();
  }
  if (viewer.title && viewer.title.trim()) {
    return viewer.title.trim();
  }
  if (Array.isArray(viewer.roles) && viewer.roles.length > 0) {
    return viewer.roles.join(' · ');
  }
  return viewer.role;
}

export interface PersonAvatarIdentifier {
  id?: string;
  email?: string;
  name?: string;
}

export interface StudioAdminProfile {
  id: string;
  slug: string;
  name: string;
  unitType: StudioUnitType;
  coordinator: string;
  niche: string;
  activeMarkets: string[];
  status: 'Aktif' | 'Arsip';
  logoUrl?: string;
  isCustom?: boolean;
}

export interface UpdateStudioProfilePayload {
  name?: string;
  unitType?: StudioUnitType;
  coordinator?: string;
  niche?: string;
  activeMarkets?: string[];
  status?: 'Aktif' | 'Arsip';
  logoUrl?: string;
}

export interface UpdateUserRoleAndAccessPayload {
  name?: string;
  email?: string;
  title?: string;
  division?: string;
  displayRole?: string;
  status?: 'Active' | 'Inactive';
  role?: ViewerRole;
  roles?: ViewerRole[];
  isCustomTier?: ViewerTier;
  allowedStudios?: StudioScopeSlug[];
  financeStudios?: StudioScopeSlug[];
  householdAccess?: RumahUsahaUnitId[];
  assignedAccounts?: string[];
  allowedRoutesOverride?: string[];
  avatarUrl?: string;
}

export interface StudioAdminUser {
  id: string;
  studioId: StudioId;
  name: string;
  email: string;
  assignedAccounts: string[];
  createdAt: string;
}

export type MonthKey =
  | 'Oktober 2026'
  | 'September 2026'
  | 'Agustus 2026'
  | 'Juli 2026'
  | 'November 2026'
  | (string & {});

export type WeekKey = 'w1' | 'w2' | 'w3' | 'w4';

export type MarketPlatform =
  | 'VGen'
  | 'Website'
  | 'Fiverr'
  | 'Etsy'
  | 'Ko-fi'
  | 'LTK'
  | 'Lain-lain'
  | 'Paypal'
  | 'PayPal'
  | 'Stripe'
  | 'Direct'
  | string;

export const DEFAULT_MARKET_PLATFORMS: readonly string[] = [
  'VGen',
  'Website',
  'Fiverr',
  'Etsy',
  'Ko-fi',
  'LTK',
  'Lain-lain',
] as const;

export type KpiCategory = 'Produksi' | 'Marketing' | 'Finance' | 'SDM';

export interface ActiveOrderSlotItem {
  id: string;
  count: number;
  label: string;
}

export interface OrderPipelineDetail {
  inProgress: number;
  inRevision: number;
  delivered: number;
  activeOrderItems: ActiveOrderSlotItem[];
  realEarnUsdOverride: number | null;
  queueCount: number;
  potentialEarnUsd: number;
}

export interface Last7DaysActivity {
  newChatCount: number;
  newChatNotes: string;
  newOrderCount: number;
  newOrderItems: string[];
  newPaymentCount: number;
  newPaymentItems: string[];
  completedCount: number;
  completedEarnUsd: number;
  completedTipUsd: number;
  adminNotes: string[];
  adminNotesByWeek?: Partial<Record<WeekKey, string[]>>;
}

const WEEKLY_NOTE_TAG_REGEX = /^\[(W[1-4])\]\s*(.*)$/i;
const WEEKLY_NOTE_KEYS: readonly WeekKey[] = ['w1', 'w2', 'w3', 'w4'];

/**
 * Decodes per-week admin notes (`w1`..`w4`) from `adminNotesByWeek` and/or
 * `[W1]`..`[W4]` tagged entries inside flat `adminNotes: string[]`.
 * Legacy untagged lines default to `'w4'` so existing notes are preserved
 * without bleeding into W1–W3.
 */
export function parseWeeklyAdminNotesMap(
  last7Days?: Pick<Last7DaysActivity, 'adminNotes' | 'adminNotesByWeek'> | null
): Record<WeekKey, string[]> {
  const result: Record<WeekKey, string[]> = {
    w1: [],
    w2: [],
    w3: [],
    w4: [],
  };
  if (!last7Days) return result;

  const explicit = last7Days.adminNotesByWeek;
  let hasExplicit = false;
  if (explicit && typeof explicit === 'object') {
    for (const wk of WEEKLY_NOTE_KEYS) {
      const arr = explicit[wk];
      if (Array.isArray(arr)) {
        result[wk] = arr.map((s) => String(s ?? ''));
        hasExplicit = true;
      }
    }
  }
  if (hasExplicit) return result;

  const rawFlat = Array.isArray(last7Days.adminNotes) ? last7Days.adminNotes : [];
  for (const rawLine of rawFlat) {
    const str = String(rawLine ?? '');
    const m = str.match(WEEKLY_NOTE_TAG_REGEX);
    if (m) {
      const wkKey = m[1].toLowerCase() as WeekKey;
      result[wkKey].push(m[2] ?? '');
    } else if (str.trim().length > 0) {
      result.w4.push(str);
    }
  }
  return result;
}

export function getWeeklyAdminNotesForWeek(
  last7Days: Pick<Last7DaysActivity, 'adminNotes' | 'adminNotesByWeek'> | null | undefined,
  week: WeekKey
): string[] {
  return parseWeeklyAdminNotesMap(last7Days)[week] ?? [];
}

export function encodeWeeklyAdminNotesToFlat(
  byWeek: Partial<Record<WeekKey, readonly string[]>>
): string[] {
  const flat: string[] = [];
  for (const wk of WEEKLY_NOTE_KEYS) {
    const tag = wk.toUpperCase();
    const lines = Array.isArray(byWeek[wk]) ? byWeek[wk]! : [];
    for (const line of lines) {
      flat.push(`[${tag}] ${String(line ?? '')}`);
    }
  }
  return flat;
}

export function setWeeklyAdminNotesForWeek(
  last7Days: Last7DaysActivity,
  week: WeekKey,
  nextWeekNotes: string[]
): Last7DaysActivity {
  const currentMap = parseWeeklyAdminNotesMap(last7Days);
  const nextMap: Record<WeekKey, string[]> = {
    ...currentMap,
    [week]: [...nextWeekNotes],
  };
  return {
    ...last7Days,
    adminNotesByWeek: nextMap,
    adminNotes: encodeWeeklyAdminNotesToFlat(nextMap),
  };
}

export interface AccountKpiItem {
  id: string;
  category: KpiCategory | (string & {});
  title: string;
  targetMetric: string;
  completed: boolean;
}

export type { WeeklyKpiCard, WeeklyKpiPillar };

export interface StudioAccount {
  id: string;
  name: string;
  adminName: string;
  picUserId?: string | null;
  status?: 'Active' | 'Development' | 'Suspended' | 'Migrated';
  platform: MarketPlatform;
  handle: string;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  /** Optional exact IDR nominal payout override (e.g. settled Paypal/Stripe/LTK IDR). */
  nominalIdrOverride?: number | null;
  /** Optional payment-rail reconciliation streams (PayPal vs VGen Payments vs Stripe) for FF. */
  payoutStreams?: PayoutStreamReconciliation[];
  ordersDetail: OrderPipelineDetail;
  last7Days: Last7DaysActivity;
  kpiChecklist: AccountKpiItem[];
  /** Editable & reorderable per-account Renstra / KPI pillars (persisted in weekly_reports.meta). */
  kpiPillars?: WeeklyKpiPillar[];
}

export interface EquityState {
  aset_tertahan: number;
  kas_bank: number;
  dana_pengaman: number;
  piutang: number;
  hutang: number;
}

export type EquityItemCategory =
  | 'bank'
  | 'market_hold'
  | 'safety_fund'
  | 'receivable'
  | 'payable';

export interface EquityProofShot {
  url: string;
  path?: string;
  caption?: string;
  isUploading?: boolean;
}

export interface StudioEquityItem {
  id: string;
  category: EquityItemCategory;
  institutionName: string;
  accountHolder?: string;
  notes?: string;
  amountIDR: number;
  amountUSD?: number;
  proofImageUrl: string | null;
  proofUrls?: EquityProofShot[];
  isVerified?: boolean;
  sortOrder?: number;
  updatedAt: string;
}

export interface VerifiedEquitySummary {
  verifiedNetIDR: number;
  verifiedAssetsIDR: number;
  verifiedPayableIDR: number;
  unverifiedAmountIDR: number;
  unverifiedPayableIDR: number;
  totalDeclaredNetIDR: number;
  verifiedCount: number;
  unverifiedCount: number;
  totalCount: number;
  byCategoryVerifiedIDR: Record<EquityItemCategory, number>;
  byCategoryUnverifiedIDR: Record<EquityItemCategory, number>;
}

export interface DailySheetEntry {
  id: string;
  studioId: StudioId;
  month: MonthKey;
  week: WeekKey;
  date: string;
  accountId: string;
  accountName: string;
  adminName: string;
  newChat: number;
  newOrder: number;
  newPaymentUSD: number;
  completedOrder: number;
  earnUSD: number;
  tipUSD: number;
  notes: string;
}

export type InboxEntryStatus =
  | 'Place Order'
  | 'Partial'
  | 'Ongoing'
  | 'Ghosting'
  | 'Cancelled';

export type DailyPaymentMethod =
  | 'Paypal'
  | 'PayPal'
  | 'VGen Payments'
  | 'Stripe'
  | 'Etsy Payments'
  | 'Fiverr Balance'
  | 'Payoneer'
  | 'Ko-fi Balance'
  | 'Wise'
  | 'Bank Transfer'
  | 'LTK (Invoice)'
  | (string & {});

export interface InboxProgressEntry {
  id: string;
  studioId: StudioId;
  accountId: string;
  week: 1 | 2 | 3 | 4;
  date: string;
  clientName: string;
  product: string;
  agreedValueUSD: number;
  realValueUSD: number;
  agreedIdr?: number;
  feePct?: number;
  isTransferred?: boolean;
  status: InboxEntryStatus;
  paymentMethod: DailyPaymentMethod;
}

export type OrderExecutorType =
  | 'Team'
  | 'Freelance Dalam'
  | 'Freelance Luar';

export type OrderEntryStatus = 'WIP' | 'Revision' | 'Waitlist' | 'Done';

export interface OrderProgressEntry {
  id: string;
  studioId: StudioId;
  accountId: string;
  week?: 1 | 2 | 3 | 4;
  clientName: string;
  product: string;
  executorType: OrderExecutorType;
  talent1: string;
  talent2: string;
  talent3?: string;
  orderInDate: string;
  deadlineDate: string;
  agreedValueUSD?: number;
  realValueUSD: number;
  realIdr?: number;
  partialIdr?: number;
  isTransferred?: boolean;
  /** LTK carry-over row that was already paid when carried (no second Omzet). */
  carriedPaid?: boolean;
  status: OrderEntryStatus;
  isDone: boolean;
  partialUSD: number;
  boostTipUSD: number;
  paymentMethod: DailyPaymentMethod;
  notes?: string;
}

export const OUTSOURCE_FOCUS_AREAS = [
  'Sketch',
  'Line Art',
  'Base Color',
  'Finishing',
  'Rigging',
  'VBridger',
  'Cutting',
  'Animation',
  'Full',
] as const;

export type OutsourceSlotProgress =
  | 'Queue'
  | 'Sketch/Draft'
  | 'WIP'
  | 'Revision'
  | 'Done';

export const OUTSOURCE_PROGRESS_STATUSES: readonly OutsourceSlotProgress[] = [
  'Queue',
  'Sketch/Draft',
  'WIP',
  'Revision',
  'Done',
] as const;

export interface OutsourceFreelancerSlot {
  id: string;
  freelancerName: string;
  roleTag: string;
  progress: OutsourceSlotProgress;
  isDone?: boolean;
  isPaid?: boolean;
  dealFeeUSD: number;
  dealFeeIDR: number;
  executorType?: 'Freelance Dalam' | 'Freelance Luar';
}

export interface OutsourceEntry {
  id: string;
  studioId: StudioId;
  accountId?: string;
  orderId?: string | null;
  createdBy?: string | null;
  briefDate: string;
  clientName: string;
  platform: MarketPlatform;
  accountName: string;
  freelancerName: string;
  product: string;
  details: string;
  executorType: 'Freelance Dalam' | 'Freelance Luar';
  deadline: string;
  realValueUSD: number;
  budgetFeeIDR: number;
  dealFeeIDR: number;
  focusAreas: string[];
  /** Multi-freelancer allocation slots (min 1, max 3 per project). */
  freelancers?: OutsourceFreelancerSlot[];
  isDone: boolean;
  isPaid: boolean;
  notes?: string;
}

export type FreelanceCategory = 'Dalam (Studio)' | 'Luar (Personal)';

export interface FreelancerRecord {
  id: string;
  studioId?: string;
  accountId?: string;
  groupName: string;
  name: string;
  category: FreelanceCategory;
  whatsappUrl: string;
  products: string[];
  focusTags: string[];
  rating: 1 | 2 | 3 | 4 | 5;
  notes?: string | null;
}

export interface AdminPerformanceTarget {
  id: string;
  studioId: StudioId;
  personKey?: string;
  adminUserId?: string | null;
  adminName: string;
  accountId: string;
  accountName: string;
  accountIds?: string[];
  accountNames?: string[];
  targetUSD: number;
  bonusPoolIDR: number;
  /** Editable percentage share (Kolom G, e.g., 25 for 25%). */
  sharePct?: number;
  notes?: string;
  rating?: number;
}

export interface ArtistPerformanceTarget {
  id: string;
  studioId: StudioId;
  artistName: string;
  role: string;
  targetUSD: number;
  bonusPoolIDR: number;
  /** Editable percentage share (Kolom G, e.g., 25 for 25%). */
  sharePct?: number;
  notes?: string;
  rating?: number;
}

export interface OvertimeEntry {
  id: string;
  studioId: StudioId;
  memberName: string;
  role: 'Admin' | 'Artist' | 'Koordinator';
  date: string;
  hours: number;
  projectNote: string;
  ratePerHourIDR: number;
  totalOvertimeIDR: number;
  isApproved: boolean;
}

export const HOUSEHOLD_CATEGORY_GROUPS = [
  {
    id: 'sewa_utilitas',
    category: '1. Sewa, Utilitas & Internet Basecamp' as const,
    subtitle:
      'Listrik PLN Token, Internet Biznet Dedicated, Air PDAM, Iuran Sampah & Keamanan',
  },
  {
    id: 'konsumsi_dapur',
    category: '2. Konsumsi, Dapur & Logistik Tim' as const,
    subtitle:
      'Beras & Lauk Harian, Galon Air Minum, Kopi & Snack Lembur Studio, Gas LPG',
  },
  {
    id: 'perawatan_inventaris',
    category: '3. Perawatan, Kebersihan & Inventaris Rumah' as const,
    subtitle:
      'Servis AC Studio, Alat Kebersihan, Perbaikan Meja/Kursi Kerja',
  },
  {
    id: 'darurat_domestik',
    category: '4. Dana Darurat & Operasional Domestik Lainnya' as const,
    subtitle:
      'Obat-obatan P3K, Petty Cash Rumah Usaha & Kebutuhan Mendadak',
  },
] as const;

export type HouseholdExpenseCategory =
  | '1. Sewa, Utilitas & Internet Basecamp'
  | '2. Konsumsi, Dapur & Logistik Tim'
  | '3. Perawatan, Kebersihan & Inventaris Rumah'
  | '4. Dana Darurat & Operasional Domestik Lainnya'
  | 'Listrik & Air'
  | 'Internet & WiFi'
  | 'Konsumsi & Dapur'
  | 'Kebersihan & Maintenance'
  | 'Sewa & Keamanan'
  | 'Perlengkapan Rumah';

export interface HouseholdExpenseItem {
  id: string;
  studioId: StudioId;
  clusterName: string;
  month?: MonthKey;
  date: string;
  category: HouseholdExpenseCategory;
  description: string;
  amountIDR: number;
  picName: string;
  isPaid: boolean;
  proofImageUrl: string | null;
}

export const HR_ROLE_CATEGORIES = [
  'Super Admin',
  'Owner',
  'Manajemen',
  'Finance',
  'Kepala Unit',
  'Koordinator',
  'Secondline',
  'ArtDirector',
  'Artist',
  'Admin',
  'Pendamping',
] as const;

export type HrRoleCategory = (typeof HR_ROLE_CATEGORIES)[number];

export interface HrDocumentPreview {
  fileName: string;
  fileSize?: number;
  fileType?: string;
  dataUrl: string;
  uploadedAt: string;
}

export interface HrMemberDocuments {
  ktp: boolean;
  nda: boolean;
  skbb: boolean;
  bankBook: boolean;
}

export type HrMemberStatus = 'ACTIVE' | 'IDLE';

export interface HrMemberRecord {
  id: string;
  name: string;
  role: string;
  roleCategory?: HrRoleCategory;
  division?: string;
  studioId: StudioId;
  email: string;
  joinDate?: string;
  bankAccountNumber?: string;
  photoUrl?: string;
  /** Unified synced profile photo URL / DataURL (256x256 compressed). */
  avatarUrl?: string;
  documents: HrMemberDocuments;
  documentFiles?: Partial<
    Record<keyof HrMemberDocuments, HrDocumentPreview | null>
  >;
  contractStart: string;
  contractEnd: string;
  status: HrMemberStatus;
}

export interface HouseholdAttachmentPair {
  mutasiRekening: HrDocumentPreview | null;
  strukBelanja: HrDocumentPreview | null;
}

export interface AttachmentMeta {
  fileName: string;
  fileSize: number;
  fileType: string;
  lastModified: number;
}

export type EquityAttachmentKey =
  | 'kas_bank'
  | 'aset_tertahan'
  | 'pengamanan_aset';

export interface ExpenseItem {
  id: string;
  name: string;
  amount: number;
  is_paid: boolean;
  /** Optional person/sub-category label for collapsible member accordions in FF. */
  subGroup?: string;
  /** Explicit visual subgroup order persisted to public.ff_items.subgroup_order. */
  subgroupOrder?: number;
  /** Explicit visual item sort order persisted to public.ff_items.sort_order. */
  sortOrder?: number;
  /** Tracks whether a row was populated by Payroll Database Sync or created manually. */
  syncSource?: 'payroll_db' | 'manual';
  /** Canonical deterministic sync identity key for idempotent Payroll DB re-sync. */
  syncKey?: string;
  /** Last synced amount from Payroll DB to detect user manual overrides cleanly. */
  syncBaselineAmount?: number;
  /** Last synced label from Payroll DB to detect user manual overrides cleanly. */
  syncBaselineName?: string;
  /** True when user explicitly customized a synced row's label or amount. */
  isManualOverride?: boolean;
}

export interface ExpenseGroup {
  id: string;
  title: string;
  isOpen: boolean;
  items: ExpenseItem[];
}

export interface NoteEntry {
  id: string;
  text: string;
}

export interface StudioMonthlyRecord {
  studioId: StudioId;
  coordinator: string;
  month: MonthKey;
  fxRate: number;
  equity: EquityState;
  equityItems?: StudioEquityItem[];
  attachments: Record<EquityAttachmentKey, AttachmentMeta | null>;
  expenseGroups: ExpenseGroup[];
  accounts: StudioAccount[];
  notes: NoteEntry[];
  updatedAt: string | null;
}

export interface StudioRosterProfile {
  studioId: StudioId;
  niche: string;
  activeMarkets: MarketPlatform[];
  koordinator: string[];
  secondline?: string[];
  adminMarketing: string[];
  talentProduksi: string[];
  logoUrl?: string;
}

export interface StudioRenstraProfile {
  monthlyGoal: string;
  actionPlan: string[];
  strategicNotes: string[];
  /** Persisted Execution Board pillars & cards (synced to public.renstra_items Board row). */
  boardColumns?: RenstraBoardColumn[];
}

export interface ManifestSubmissionRecord {
  studioId: StudioId;
  periodKey: string;
  submittedAt: string;
  submittedBy: string;
  /** Single natural free-text monthly manifestation for the studio */
  content: string;
}

export function buildSeedManifestSubmissions(): Record<
  string,
  ManifestSubmissionRecord
> {
  return {};
}

export type SopSectionId =
  | 'admin_koordinator'
  | 'menjalankan_akun'
  | 'aturan_studio';

export interface SopDocumentBlock {
  id: string;
  section: SopSectionId;
  title: string;
  tag: string;
  content: string;
  bullets: string[];
  updatedAt: string;
  updatedBy: string;
}

export function getManifestSubmissionKey(
  studioId: StudioId,
  periodKey: string
): string {
  return `${STUDIO_ID_TO_SLUG[studioId]}::${periodKey}`;
}

export function buildSeedSopBlocks(): SopDocumentBlock[] {
  return [];
}

export interface WorkspaceStoreState {
  version: number;
  activeStudioId: StudioSlug;
  activeStudio: StudioId;
  currentViewer: ViewerProfile;
  povPreviewReturnViewerId: string | null;
  activeMonth: MonthKey;
  activeWeek: WeekKey;
  fxRate: number;
  fxChannels: {
    bca: number;
    paypal: number;
    stripe: number;
  };
  records: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>>;
  equityItemsByStudio: Record<StudioId, StudioEquityItem[]>;
  dailySheetEntries: Record<StudioId, DailySheetEntry[]>;
  inboxEntries: Record<StudioId, InboxProgressEntry[]>;
  orderEntries: Record<StudioId, OrderProgressEntry[]>;
  outsourceEntries: Record<StudioId, OutsourceEntry[]>;
  freelancers: FreelancerRecord[];
  freelanceGroups: string[];
  adminPerformance: Record<StudioId, AdminPerformanceTarget[]>;
  artistPerformance: Record<StudioId, ArtistPerformanceTarget[]>;
  overtimeEntries: Record<StudioId, OvertimeEntry[]>;
  householdExpenses: Record<StudioId, HouseholdExpenseItem[]>;
  householdBudgetsIDR: Record<MonthKey, Record<StudioId, number>>;
  householdAttachments: Record<
    MonthKey,
    Record<StudioId, HouseholdAttachmentPair>
  >;
  householdNotes: Record<MonthKey, Record<StudioId, NoteEntry[]>>;
  hrMembers: HrMemberRecord[];
  cpmByStudio: Record<StudioId, number>;
  monthlyTargetUSDByStudio: Record<StudioId, number>;
  studioTargetUSDByStudio?: Partial<Record<StudioId, number>>;
  customMarketsByStudio: Record<StudioId, string[]>;
  renstraByStudio: Record<StudioId, StudioRenstraProfile>;
  /** Strictly period-keyed Renstra profiles (`YYYY-MM` -> StudioId -> profile) to prevent cross-month bleed. */
  renstraByPeriod?: Record<string, Record<StudioId, StudioRenstraProfile>>;
  manifestSubmissions: Record<string, ManifestSubmissionRecord>;
  simulateDate1ManifestLock: boolean;
  sopBlocks: SopDocumentBlock[];
  studioProfiles: Record<string, StudioAdminProfile>;
  userAccessOverrides: Record<string, Partial<ViewerProfile>>;
  customUsers: ViewerProfile[];
  personAvatarsByKey: Record<string, string>;
  studioAdmins: StudioAdminUser[];
  lastLedgerSyncAt: string;
}

/** 3 Official Studios + 1 Project (Graviora) = 4 Active Santher Units */
export const STUDIO_LIST: readonly StudioId[] = [
  'Synestra',
  'Imajiro',
  'Clove',
  'Graviora',
] as const;

export const STUDIO_SLUG_LIST: readonly StudioSlug[] = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

export const ALL_STUDIO_SLUGS: StudioSlug[] = [...STUDIO_SLUG_LIST];

export const STUDIO_UNIT_TYPES: Record<StudioId, StudioUnitType> = {
  Synestra: 'studio',
  Imajiro: 'studio',
  Clove: 'studio',
  Graviora: 'project',
};

export function countEcosystemUnits(studioIds: readonly StudioId[]): {
  studios: number;
  projects: number;
  total: number;
} {
  let studios = 0;
  let projects = 0;
  for (const id of studioIds) {
    if (STUDIO_UNIT_TYPES[id] === 'project') {
      projects += 1;
    } else {
      studios += 1;
    }
  }
  return { studios, projects, total: studios + projects };
}

export function formatEcosystemUnitSummary(
  studioIds: readonly StudioId[],
  separator = ' • '
): string {
  const { studios, projects } = countEcosystemUnits(studioIds);
  if (studios > 0 && projects > 0) {
    return `${studios} Studio${separator}${projects} Project`;
  }
  if (projects > 0) {
    return `${projects} Project`;
  }
  return `${studios} Studio`;
}

export const STUDIO_SLUG_TO_ID: Record<StudioSlug, StudioId> = {
  synestra: 'Synestra',
  imajiro: 'Imajiro',
  clove: 'Clove',
  graviora: 'Graviora',
};

export const STUDIO_ID_TO_SLUG: Record<StudioId, StudioSlug> = {
  Synestra: 'synestra',
  Imajiro: 'imajiro',
  Clove: 'clove',
  Graviora: 'graviora',
};

export const STUDIO_SHORT_NAMES: Record<StudioId, string> = {
  Synestra: 'Synestra',
  Imajiro: 'Imajiro',
  Clove: 'Clove',
  Graviora: 'Graviora',
};

export const EXTRA_STUDIO_SCOPE_META: Record<
  'graviora',
  { label: string; shortName: string; hostSlug: StudioSlug; clusterLabel: string }
> = {
  graviora: {
    label: 'Graviora',
    shortName: 'Graviora',
    hostSlug: 'graviora',
    clusterLabel: 'Project Ilustrasi - GFS (Fendi Ardha)',
  },
};

export const STUDIO_CLUSTERS: Record<StudioId, string> = {
  Synestra: 'Santher',
  Imajiro: 'Santher',
  Clove: 'Santher',
  Graviora: 'Santher (Project — Ilustrasi GFS)',
};

export const VIEWER_ROLE_LIST: readonly ViewerRole[] = [
  'Super Admin',
  'Owner',
  'Manajemen',
  'Finance',
  'Kepala Unit',
  'Koordinator',
  'Admin',
  'Secondline',
  'Talent',
] as const;

export const STUDIO_LOGO_URLS: Partial<Record<StudioId, string>> = {
  Synestra: '/logos/synestra.png',
  Imajiro: '/logos/imajiro.png',
  Clove: '/logos/clove.png',
  Graviora: '/logos/graviora.png',
};

const DARK_SURFACE_LOGO_IDS = new Set<string>([
  'synestra',
  'imajiro',
  'graviora',
]);

/**
 * Returns the optimal framed container surface for a studio logo so light-ink
 * wordmarks (Synestra, Imajiro, Graviora) stay crisp on dark frames while
 * dark-ink/light-canvas logos (Clove) stay crisp on light frames.
 */
export function getStudioLogoSurface(studioId: string): 'dark' | 'light' {
  const normalized = studioId.trim().toLowerCase();
  if (DARK_SURFACE_LOGO_IDS.has(normalized)) return 'dark';
  const mapped = STUDIO_SLUG_TO_ID[normalized as StudioScopeSlug];
  if (mapped && DARK_SURFACE_LOGO_IDS.has(mapped.toLowerCase())) {
    return 'dark';
  }
  return 'light';
}

export const DEFAULT_PERSON_AVATARS: Record<string, string> = {};

export function getStudioLogoUrl(
  studioId: string,
  studioProfiles?: Record<string, StudioAdminProfile>
): string | undefined {
  const profile = studioProfiles?.[studioId];
  if (profile && typeof profile.logoUrl === 'string') {
    const trimmed = profile.logoUrl.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const bySlug = studioProfiles
    ? Object.values(studioProfiles).find(
        (p) =>
          p.slug.toLowerCase() === studioId.toLowerCase() ||
          p.name.toLowerCase() === studioId.toLowerCase()
      )
    : undefined;
  if (bySlug && typeof bySlug.logoUrl === 'string') {
    const trimmed = bySlug.logoUrl.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const direct = STUDIO_LOGO_URLS[studioId as StudioId];
  if (direct) return direct;
  const lower = studioId.toLowerCase();
  const fromSlug = STUDIO_SLUG_TO_ID[lower as StudioScopeSlug];
  return fromSlug ? STUDIO_LOGO_URLS[fromSlug] : undefined;
}

/**
 * Returns true when a URL points to an obsolete hardcoded local avatar asset
 * (e.g. `/avatars/...`, `/images/avatars/...`, `/team/...`, `/profiles/...`)
 * that must never override or flash ahead of live Supabase Storage photos.
 */
export function isStaleLocalAvatarPath(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('/avatars/') ||
    trimmed.startsWith('/images/avatars/') ||
    trimmed.startsWith('/team/') ||
    trimmed.startsWith('/profiles/')
  );
}

/**
 * Returns true when a stored photo/avatar URL is an actual user-uploaded or real image
 * (ignoring auto-generated SVG monogram placeholders and stale local seed paths).
 */
export function isRealAvatarPhotoUrl(url?: string | null): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/svg+xml')) return false;
  if (isStaleLocalAvatarPath(trimmed)) return false;
  return true;
}

function normalizePersonKey(val?: string | null): string {
  return (val ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchesPersonIdentifier(
  candidate: { id?: string; email?: string; name?: string },
  identifier: PersonAvatarIdentifier
): boolean {
  const idTarget = (identifier.id ?? '').trim().toLowerCase();
  const emailTarget = normalizePersonKey(identifier.email);
  const nameTarget = normalizePersonKey(identifier.name);

  if (idTarget && candidate.id && candidate.id.trim().toLowerCase() === idTarget) {
    return true;
  }
  if (
    emailTarget &&
    candidate.email &&
    normalizePersonKey(candidate.email) === emailTarget
  ) {
    return true;
  }
  if (
    nameTarget &&
    candidate.name &&
    normalizePersonKey(candidate.name) === nameTarget
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves a person's profile avatar URL with strict live Supabase precedence:
 *   1. Live DB profiles (`/api/hr/members`, `/api/admin/users`, `/api/auth/me`)
 *      — once a user exists in live DB, never fall back to seed `hrMembers` or `VIEWER_PRESETS`.
 *   2. Active authenticated `store.currentViewer`
 *   3. Session-cached `personAvatarsByKey` (non-stale live URLs only)
 *   4. Store `hrMembers` & local RBAC profiles (non-stale real photos only)
 */
export function resolvePersonAvatarUrl(
  store: Pick<
    WorkspaceStoreState,
    | 'hrMembers'
    | 'studioAdmins'
    | 'userAccessOverrides'
    | 'customUsers'
    | 'currentViewer'
    | 'personAvatarsByKey'
  >,
  identifier: PersonAvatarIdentifier,
  liveProfiles?: readonly ViewerProfile[]
): string | undefined {
  // 1. Live DB user profiles (/api/hr/members, /api/admin/users, /api/auth/me) ALWAYS win.
  //    Once a user exists in live DB, never fall back to seed hrMembers / VIEWER_PRESETS.
  if (Array.isArray(liveProfiles) && liveProfiles.length > 0) {
    const liveMatch = liveProfiles.find((u) =>
      matchesPersonIdentifier(u, identifier)
    );
    if (liveMatch) {
      if (isRealAvatarPhotoUrl(liveMatch.avatarUrl)) {
        return liveMatch.avatarUrl;
      }
      if (
        store.currentViewer &&
        matchesPersonIdentifier(store.currentViewer, identifier) &&
        isRealAvatarPhotoUrl(store.currentViewer.avatarUrl)
      ) {
        return store.currentViewer.avatarUrl;
      }
      return undefined;
    }
  }

  // 2. Check currentViewer directly (/api/auth/me live session user)
  if (
    store.currentViewer &&
    matchesPersonIdentifier(store.currentViewer, identifier) &&
    isRealAvatarPhotoUrl(store.currentViewer.avatarUrl)
  ) {
    return store.currentViewer.avatarUrl;
  }

  // 3. Check normalized personAvatarsByKey map (session-cached live https:// URLs)
  const map = store.personAvatarsByKey ?? {};
  const emailKey = normalizePersonKey(identifier.email);
  if (emailKey && isRealAvatarPhotoUrl(map[`email:${emailKey}`])) {
    return map[`email:${emailKey}`];
  }
  const nameKey = normalizePersonKey(identifier.name);
  if (nameKey && isRealAvatarPhotoUrl(map[`name:${nameKey}`])) {
    return map[`name:${nameKey}`];
  }

  // 4. Fallback to HR members (non-stale real photos only)
  const hrMatch = (store.hrMembers ?? []).find((m) =>
    matchesPersonIdentifier(m, identifier)
  );
  if (hrMatch) {
    if (isRealAvatarPhotoUrl(hrMatch.avatarUrl)) return hrMatch.avatarUrl;
    if (isRealAvatarPhotoUrl(hrMatch.photoUrl)) return hrMatch.photoUrl;
  }

  // 5. Fallback to local RBAC profiles (non-stale real photos only)
  const allUsers = getAllViewerProfiles(
    store.studioAdmins ?? [],
    store.userAccessOverrides ?? {},
    store.customUsers ?? []
  );
  const userMatch = allUsers.find((u) => matchesPersonIdentifier(u, identifier));
  if (userMatch && isRealAvatarPhotoUrl(userMatch.avatarUrl)) {
    return userMatch.avatarUrl;
  }

  return undefined;
}

export type AvatarVerticalFocus = 'top' | 'center' | 'bottom';

export interface AvatarCropOptions {
  targetSize?: number;
  quality?: number;
  /** Zoom multiplier between 1.0 and 2.2 (default 1). */
  zoom?: number;
  /** Vertical crop anchor: 'top' (upper-center face area), 'center', or 'bottom'. */
  verticalFocus?: AvatarVerticalFocus;
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('File gambar kosong.'));
        return;
      }
      resolve(rawDataUrl);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Client-side HTML5 <canvas> helper: crops any uploaded profile photo
 * anchored toward the upper-center face area (configurable via zoom & verticalFocus)
 * to a sharp 512x512 square and compresses to WebP/JPEG (quality: 0.92) DataURL.
 */
export function compressProfileImageToDataUrl(
  source: File | string,
  sizeOrOptions: number | AvatarCropOptions = 512,
  qualityArg = 0.92
): Promise<string> {
  const opts: Required<AvatarCropOptions> =
    typeof sizeOrOptions === 'number'
      ? {
          targetSize: sizeOrOptions,
          quality: qualityArg,
          zoom: 1,
          verticalFocus: 'top',
        }
      : {
          targetSize: sizeOrOptions.targetSize ?? 512,
          quality: sizeOrOptions.quality ?? 0.92,
          zoom: sizeOrOptions.zoom ?? 1,
          verticalFocus: sizeOrOptions.verticalFocus ?? 'top',
        };

  const renderDataUrl = (rawDataUrl: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = opts.targetSize;
          canvas.height = opts.targetSize;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          const srcW = img.naturalWidth || img.width;
          const srcH = img.naturalHeight || img.height;
          const clampedZoom = Math.min(2.2, Math.max(1, opts.zoom || 1));
          const baseSide = Math.min(srcW, srcH);
          const cropSize = baseSide / clampedZoom;

          const focusY =
            opts.verticalFocus === 'top'
              ? 0.2
              : opts.verticalFocus === 'bottom'
                ? 0.8
                : 0.5;

          const maxSx = Math.max(0, srcW - cropSize);
          const maxSy = Math.max(0, srcH - cropSize);
          const sx = Math.min(maxSx, Math.max(0, (srcW - cropSize) * 0.5));
          const sy = Math.min(maxSy, Math.max(0, (srcH - cropSize) * focusY));

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#18161B';
          ctx.fillRect(0, 0, opts.targetSize, opts.targetSize);
          ctx.drawImage(
            img,
            sx,
            sy,
            cropSize,
            cropSize,
            0,
            0,
            opts.targetSize,
            opts.targetSize
          );

          let compressed = canvas.toDataURL('image/webp', opts.quality);
          if (!compressed.startsWith('data:image/webp')) {
            compressed = canvas.toDataURL('image/jpeg', opts.quality);
          }
          resolve(compressed);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    });

  if (typeof source === 'string') {
    return renderDataUrl(source);
  }
  return readImageFileAsDataUrl(source).then(renderDataUrl);
}

export interface DashboardModuleRouteSpec {
  href: string;
  label: string;
  group: 'Executive' | 'Operations' | 'Finance' | 'Rumah Usaha' | 'System';
}

export const DASHBOARD_MODULE_ROUTES: readonly DashboardModuleRouteSpec[] = [
  { href: '/dashboard/leaderboard', label: 'Leaderboard', group: 'Executive' },
  { href: '/dashboard/overview', label: 'Overview', group: 'Executive' },
  { href: '/dashboard/ops/hub', label: 'Info & Dokumen', group: 'Operations' },
  { href: '/dashboard/ops/daily', label: 'Daily Sheet', group: 'Operations' },
  { href: '/dashboard/finance/weekly', label: 'Weekly Report', group: 'Operations' },
  { href: '/dashboard/finance/monthly', label: 'Monthly Report', group: 'Operations' },
  { href: '/dashboard/ops/renstra', label: 'Renstra', group: 'Operations' },
  { href: '/dashboard/ops/manifest', label: 'Manifest', group: 'Operations' },
  { href: '/dashboard/ops/sop', label: 'SOP & Aturan Studio', group: 'Operations' },
  { href: '/dashboard/hr', label: 'HR & Database', group: 'Operations' },
  { href: '/dashboard/finance/equity', label: 'Posisi Kas & Ekuitas', group: 'Finance' },
  { href: '/dashboard/finance', label: 'Financial Forecasting', group: 'Finance' },
  { href: '/dashboard/finance/calendar', label: 'Kalender Pembayaran', group: 'Finance' },
  { href: '/dashboard/finance/payslip', label: 'Mutasi Gaji & Invoice', group: 'Finance' },
  { href: '/dashboard/finance/inventory', label: 'Inventaris Studio', group: 'Finance' },
  { href: '/dashboard/rumah-usaha/santer', label: 'Financial Rumah Tangga', group: 'Rumah Usaha' },
  { href: '/dashboard/reports', label: 'General Report Download', group: 'System' },
  { href: '/dashboard/admin', label: 'Super Admin', group: 'System' },
] as const;

export function getDefaultRoutesForTier(tier: ViewerTier): string[] {
  if (tier === 1) {
    return DASHBOARD_MODULE_ROUTES.map((r) => r.href);
  }
  if (tier === 2 || tier === 3) {
    return [
      '/dashboard/ops/hub',
      '/dashboard/ops/daily',
      '/dashboard/finance/weekly',
      '/dashboard/finance/monthly',
      '/dashboard/ops/renstra',
      '/dashboard/ops/manifest',
      '/dashboard/ops/sop',
      '/dashboard/hr',
      '/dashboard/finance/equity',
      '/dashboard/finance',
      '/dashboard/finance/calendar',
      '/dashboard/finance/payslip',
      '/dashboard/finance/inventory',
    ];
  }
  return [
    '/dashboard/ops/hub',
    '/dashboard/ops/daily',
    '/dashboard/finance/weekly',
    '/dashboard/ops/renstra',
    '/dashboard/ops/manifest',
    '/dashboard/ops/sop',
  ];
}

export const VIEWER_PRESETS: readonly ViewerProfile[] = [
  {
    id: 'fendi-super-admin',
    label: '01. Fendi Ardha — Super Admin · Owner',
    roles: ['Super Admin', 'Owner', 'Koordinator'],
    role: 'Super Admin',
    displayRole: 'Super Admin',
    isCustomTier: 1,
    name: 'Fendi Ardha',
    title: 'Super Admin · Owner · Koordinator Graviora',
    email: 'tanyafendiardha@gmail.com',
    allowedStudios: [...STUDIO_SLUG_LIST],
    householdAccess: ['santer'],
  },
  {
    id: 'nofal-super-admin',
    label: '02. Aqila Nofal Aflakhi — Super Admin · Koordinator Synestra',
    roles: ['Super Admin', 'Koordinator'],
    role: 'Super Admin',
    displayRole: 'Super Admin',
    isCustomTier: 1,
    name: 'Aqila Nofal Aflakhi',
    title: 'Super Admin · Koordinator Synestra',
    email: 'aqilanaufal45@gmail.com',
    allowedStudios: [...STUDIO_SLUG_LIST],
    householdAccess: ['santer'],
  },
] as const;

export function studioAdminToViewerProfile(admin: StudioAdminUser): ViewerProfile {
  return {
    id: admin.id,
    label: `Admin (${admin.studioId}): ${admin.name}`,
    roles: ['Admin'],
    role: 'Admin',
    name: admin.name,
    title: `Admin (${admin.studioId})`,
    email: admin.email,
    allowedStudios: [STUDIO_ID_TO_SLUG[admin.studioId]],
  };
}

export function getAllViewerProfiles(
  studioAdmins: StudioAdminUser[] = [],
  userAccessOverrides: Record<string, Partial<ViewerProfile>> = {},
  customUsers: ViewerProfile[] = []
): ViewerProfile[] {
  const baseList: ViewerProfile[] = [
    ...VIEWER_PRESETS,
    ...studioAdmins.map(studioAdminToViewerProfile),
    ...customUsers,
  ];
  return baseList.map((profile) => {
    const ov = userAccessOverrides?.[profile.id];
    if (!ov) return profile;
    const mergedRoles =
      Array.isArray(ov.roles) && ov.roles.length > 0
        ? ov.roles
        : ov.role
          ? [ov.role]
          : profile.roles;
    const mergedRole = ov.role ?? mergedRoles[0] ?? profile.role;
    const mergedName = ov.name ?? profile.name;
    const mergedTitle = ov.title !== undefined ? ov.title : profile.title;
    return {
      ...profile,
      ...ov,
      name: mergedName,
      title: mergedTitle,
      role: mergedRole,
      roles: mergedRoles,
      label: mergedTitle ? `${mergedName} — ${mergedTitle}` : `${mergedName} (${mergedRole})`,
      allowedStudios:
        Array.isArray(ov.allowedStudios) && ov.allowedStudios.length > 0
          ? ov.allowedStudios
          : profile.allowedStudios,
    };
  });
}

export function normalizeViewerRoles(
  roleOrRoles: ViewerRole | readonly ViewerRole[]
): ViewerRole[] {
  if (Array.isArray(roleOrRoles)) {
    return Array.from(new Set(roleOrRoles));
  }
  return [roleOrRoles as ViewerRole];
}

export function getViewerRoles(
  viewer: Pick<ViewerProfile, 'roles'> & { role?: ViewerRole }
): ViewerRole[] {
  if (Array.isArray(viewer.roles) && viewer.roles.length > 0) {
    return viewer.roles;
  }
  return viewer.role ? [viewer.role] : ['Admin'];
}

export function userHasRole(
  viewerOrRoles:
    | (Pick<ViewerProfile, 'roles'> & { role?: ViewerRole })
    | ViewerRole
    | readonly ViewerRole[],
  targetRole: ViewerRole
): boolean {
  if (typeof viewerOrRoles === 'string') {
    return viewerOrRoles === targetRole;
  }
  if (Array.isArray(viewerOrRoles)) {
    return viewerOrRoles.includes(targetRole);
  }
  return getViewerRoles(
    viewerOrRoles as Pick<ViewerProfile, 'roles'> & { role?: ViewerRole }
  ).includes(targetRole);
}

/**
 * Official Santher cluster grouping (Synestra, Imajiro, Clove, Graviora).
 */
export const STUDIO_CLUSTER_MEMBERS: Record<string, readonly StudioSlug[]> = {
  santer: ['synestra', 'imajiro', 'clove', 'graviora'],
  synestra: ['synestra', 'imajiro', 'clove', 'graviora'],
};

export const KRU_STUDIO_SCOPE_MEMBERS: Record<string, readonly StudioScopeSlug[]> = {
  santer: ['synestra', 'imajiro', 'clove', 'graviora'],
  synestra: ['synestra', 'imajiro', 'clove', 'graviora'],
};

const INITIAL_LOADING_VIEWER: ViewerProfile = {
  id: 'session-hydrating',
  label: 'Memuat sesi...',
  roles: ['Admin'],
  role: 'Admin',
  displayRole: 'Memuat profil...',
  name: 'Memuat...',
  title: 'Memuat profil...',
  email: '',
  allowedStudios: [...STUDIO_SLUG_LIST],
  financeStudios: [],
  assignedAccounts: [],
  isCustomTier: 4,
  status: 'Active',
};

/**
 * Tier 1 — Pure DB-driven Super Admin access (from public.users.tier === 1).
 */
export function isTier1SuperUser(
  viewer?:
    | (Pick<ViewerProfile, 'id' | 'name' | 'email' | 'roles'> & {
        role?: ViewerRole;
        isCustomTier?: ViewerTier;
      })
    | null
): boolean {
  if (!viewer) return false;
  if (viewer.isCustomTier === 1) return true;
  if (viewer.isCustomTier !== undefined) return false;
  const roles = getViewerRoles(viewer);
  return roles.includes('Super Admin') || roles.includes('Owner');
}

/**
 * Canonical 4-tier RBAC hierarchy (strictly driven by public.users.tier):
 * - Tier 1: Super Admin (Full access across all 4 Santer units & all tabs)
 * - Tier 2: Kepala Unit / Manajemen (Multi-unit scope, Ops + Finance non-RT)
 * - Tier 3: Koordinator / Secondline / Finance (Unit-scoped Ops + Finance non-RT)
 * - Tier 4: Admin + optional PIC Keuangan via finance_studio_ids
 */
export function getViewerTier(
  viewer?:
    | (Pick<ViewerProfile, 'id' | 'name' | 'email' | 'roles'> & {
        role?: ViewerRole;
        isCustomTier?: ViewerTier;
      })
    | null
): ViewerTier {
  if (!viewer) return 4;
  if (viewer.isCustomTier) return viewer.isCustomTier;

  const roles = getViewerRoles(viewer);
  if (roles.includes('Super Admin') || roles.includes('Owner')) {
    return 1;
  }
  if (roles.includes('Kepala Unit')) {
    return 2;
  }
  if (
    roles.includes('Koordinator') ||
    roles.includes('Secondline') ||
    roles.includes('Manajemen') ||
    roles.includes('Finance')
  ) {
    return 3;
  }
  return 4;
}

export function isTier4AdminViewer(
  viewer?:
    | (Pick<ViewerProfile, 'id' | 'name' | 'email' | 'roles'> & {
        role?: ViewerRole;
      })
    | null
): boolean {
  return getViewerTier(viewer) === 4;
}

/**
 * Resolve exact studio scopes visible in Switcher / Santer Control Hub for a viewer.
 * - Tier 1: all 4 canonical units
 * - Tier 2 / 3 / 4: DB-assigned operational + finance units
 */
export function getViewerAllowedStudioScopes(
  viewer: ViewerProfile
): StudioScopeSlug[] {
  const tier = getViewerTier(viewer);
  if (tier === 1) {
    return [...STUDIO_SLUG_LIST];
  }
  const normalizeScopes = (arr?: readonly string[]): StudioScopeSlug[] =>
    Array.from(
      new Set(
        (arr ?? [])
          .map((s) => normalizeCanonicalStudioSlug(s))
          .filter((s): s is StudioScopeSlug => Boolean(s))
      )
    );
  const financeScopes = normalizeScopes(viewer.financeStudios);
  const assigned = normalizeScopes(viewer.allowedStudios);

  if (tier === 2) {
    const merged = Array.from(new Set([...assigned, ...financeScopes]));
    return merged.length > 0 ? merged : ['synestra'];
  }

  const merged = Array.from(new Set([...assigned, ...financeScopes]));
  return merged.length > 0 ? merged : ['synestra'];
}

export function isViewerStudioLocked(viewer: ViewerProfile): boolean {
  const tier = getViewerTier(viewer);
  if (tier === 1 || tier === 2) return false;
  return getViewerAllowedStudioScopes(viewer).length <= 1;
}

export function canViewerAccessStudio(
  viewer: ViewerProfile,
  targetStudioId: StudioScopeSlug | StudioId
): boolean {
  const tier = getViewerTier(viewer);
  if (tier === 1) return true;

  const allowedScopes = getViewerAllowedStudioScopes(viewer);
  const targetSlug = resolveStudioSlug(targetStudioId);
  return targetSlug !== null && allowedScopes.includes(targetSlug);
}

/**
 * Single source of truth for per-studio data isolation.
 */
export function canUserAccessStudio(
  userRolesInput: ViewerRole | readonly ViewerRole[],
  userAssignedStudios: readonly (StudioScopeSlug | 'all')[],
  targetStudioId: StudioScopeSlug | StudioId
): boolean {
  const roles = normalizeViewerRoles(userRolesInput);
  const assigned = userAssignedStudios ?? [];

  if (roles.includes('Super Admin') || roles.includes('Owner')) {
    return true;
  }

  if (assigned.includes('all')) {
    return true;
  }

  const targetSlug = resolveStudioSlug(targetStudioId);
  if (!targetSlug) {
    return false;
  }

  if (roles.includes('Kepala Unit')) {
    if (assigned.includes(targetSlug)) {
      return true;
    }
    const clusters = assigned
      .filter((slug): slug is StudioScopeSlug => slug !== 'all')
      .map((slug) => KRU_STUDIO_SCOPE_MEMBERS[slug])
      .filter(
        (members): members is readonly StudioScopeSlug[] => Boolean(members)
      );

    if (clusters.length > 0) {
      return clusters.some((members) => members.includes(targetSlug));
    }
    return false;
  }

  if (roles.includes('Manajemen') || roles.includes('Finance')) {
    return assigned.length === 0 ? true : assigned.includes(targetSlug);
  }

  if (assigned.length > 1) {
    return assigned.includes(targetSlug);
  }

  const lockedStudio = assigned[0];
  const lockedSlug =
    lockedStudio !== undefined ? resolveStudioSlug(lockedStudio) : null;
  return lockedSlug !== null && lockedSlug === targetSlug;
}

/** True when the user is locked to a single studio. */
export function isSingleStudioRole(
  userRolesInput: ViewerRole | readonly ViewerRole[],
  userAssignedStudios: readonly (StudioScopeSlug | 'all')[]
): boolean {
  const roles = normalizeViewerRoles(userRolesInput);
  if (
    roles.includes('Super Admin') ||
    roles.includes('Owner') ||
    roles.includes('Kepala Unit')
  ) {
    return false;
  }
  if (roles.includes('Manajemen') || roles.includes('Finance')) {
    return (userAssignedStudios ?? []).length <= 1;
  }
  return true;
}

function isTier1OnlyRoute(cleanHref: string): boolean {
  return (
    cleanHref === '/dashboard' ||
    cleanHref === '/dashboard/leaderboard' ||
    cleanHref.startsWith('/dashboard/leaderboard/') ||
    cleanHref === '/dashboard/overview' ||
    cleanHref.startsWith('/dashboard/overview/') ||
    cleanHref === '/dashboard/finance/household' ||
    cleanHref.startsWith('/dashboard/finance/household/') ||
    cleanHref === '/dashboard/reports' ||
    cleanHref.startsWith('/dashboard/reports/') ||
    cleanHref === '/dashboard/admin' ||
    cleanHref.startsWith('/dashboard/admin/')
  );
}

function isTier4AllowedRoute(cleanHref: string): boolean {
  return (
    cleanHref === '/dashboard/ops/daily' ||
    cleanHref.startsWith('/dashboard/ops/daily/') ||
    cleanHref === '/dashboard/finance/weekly' ||
    cleanHref.startsWith('/dashboard/finance/weekly/') ||
    cleanHref === '/dashboard/ops/weekly' ||
    cleanHref.startsWith('/dashboard/ops/weekly/') ||
    cleanHref === '/dashboard/manifest' ||
    cleanHref.startsWith('/dashboard/manifest/') ||
    cleanHref === '/dashboard/ops/manifest' ||
    cleanHref.startsWith('/dashboard/ops/manifest/') ||
    cleanHref === '/dashboard/ops/sop' ||
    cleanHref.startsWith('/dashboard/ops/sop/')
  );
}

function isTier2Or3AllowedRoute(cleanHref: string): boolean {
  if (isTier1OnlyRoute(cleanHref)) return false;
  if (isTier4AllowedRoute(cleanHref)) return true;
  return (
    cleanHref === '/dashboard/ops/hub' ||
    cleanHref.startsWith('/dashboard/ops/hub/') ||
    cleanHref === '/dashboard/rnd' ||
    cleanHref.startsWith('/dashboard/rnd/') ||
    cleanHref === '/dashboard/ops/renstra' ||
    cleanHref.startsWith('/dashboard/ops/renstra/') ||
    cleanHref === '/dashboard/finance/monthly' ||
    cleanHref.startsWith('/dashboard/finance/monthly/') ||
    cleanHref === '/dashboard/hr' ||
    cleanHref.startsWith('/dashboard/hr/') ||
    cleanHref === '/dashboard/ops/hr' ||
    cleanHref.startsWith('/dashboard/ops/hr/') ||
    cleanHref === '/dashboard/finance/equity' ||
    cleanHref.startsWith('/dashboard/finance/equity/') ||
    cleanHref === '/dashboard/finance' ||
    cleanHref.startsWith('/dashboard/finance/forecasting') ||
    cleanHref === '/dashboard/finance/calendar' ||
    cleanHref.startsWith('/dashboard/finance/calendar/') ||
    cleanHref === '/dashboard/finance/payslip' ||
    cleanHref.startsWith('/dashboard/finance/payslip/')
  );
}

export function canViewerAccessRoute(
  viewer: Pick<ViewerProfile, 'id' | 'name' | 'email' | 'roles'> & {
    role?: ViewerRole;
    isCustomTier?: ViewerTier;
    allowedStudios?: StudioScopeSlug[];
    financeStudios?: StudioScopeSlug[];
    householdAccess?: RumahUsahaUnitId[];
    allowedRoutesOverride?: string[];
  },
  href: string
): boolean {
  const cleanHref = href.split('?')[0].replace(/\/+$/, '') || '/dashboard';
  if (cleanHref.startsWith('/dashboard/login')) return true;

  const tier = getViewerTier(viewer);
  if (tier === 1) return true;

  const effectiveHouseholdAccess: RumahUsahaUnitId[] = Array.isArray(
    viewer.householdAccess
  )
    ? normalizeHouseholdAccess(viewer.householdAccess)
    : [];

  if (
    cleanHref === '/dashboard/ops/hub' ||
    cleanHref.startsWith('/dashboard/ops/hub/') ||
    cleanHref === '/dashboard/ops/renstra' ||
    cleanHref.startsWith('/dashboard/ops/renstra/') ||
    cleanHref === '/dashboard/rnd' ||
    cleanHref.startsWith('/dashboard/rnd/')
  ) {
    return tier >= 1 && tier <= 3;
  }

  if (
    cleanHref === '/dashboard/rumah-usaha' ||
    cleanHref.startsWith('/dashboard/rumah-usaha/')
  ) {
    return isRouteAllowedForUser(
      cleanHref,
      tier,
      viewer.financeStudios,
      viewer.allowedStudios,
      effectiveHouseholdAccess
    );
  }

  if (
    cleanHref === '/dashboard/finance/inventory' ||
    cleanHref.startsWith('/dashboard/finance/inventory/')
  ) {
    return canAccessInventoryRoute(
      tier,
      viewer.allowedStudios,
      effectiveHouseholdAccess
    );
  }

  if (
    Array.isArray(viewer.allowedRoutesOverride) &&
    viewer.allowedRoutesOverride.length > 0
  ) {
    return viewer.allowedRoutesOverride.some((allowed) => {
      const cleanAllowed = allowed.split('?')[0].replace(/\/+$/, '');
      if (cleanHref === cleanAllowed || cleanHref.startsWith(`${cleanAllowed}/`)) {
        return true;
      }
      if (
        (cleanAllowed === '/dashboard/rnd' ||
          cleanAllowed === '/dashboard/ops/renstra') &&
        (cleanHref === '/dashboard/rnd' ||
          cleanHref.startsWith('/dashboard/rnd/') ||
          cleanHref === '/dashboard/ops/renstra' ||
          cleanHref.startsWith('/dashboard/ops/renstra/'))
      ) {
        return true;
      }
      if (
        (cleanAllowed === '/dashboard/manifest' ||
          cleanAllowed === '/dashboard/ops/manifest') &&
        (cleanHref === '/dashboard/manifest' ||
          cleanHref.startsWith('/dashboard/manifest/') ||
          cleanHref === '/dashboard/ops/manifest' ||
          cleanHref.startsWith('/dashboard/ops/manifest/'))
      ) {
        return true;
      }
      return false;
    });
  }

  if (tier === 2 || tier === 3) return isTier2Or3AllowedRoute(cleanHref);
  return isRouteAllowedForUser(
    cleanHref,
    tier,
    viewer.financeStudios,
    viewer.allowedStudios,
    effectiveHouseholdAccess
  );
}

export function getDefaultRouteForViewer(
  viewer: Pick<ViewerProfile, 'id' | 'name' | 'email' | 'roles'> & {
    role?: ViewerRole;
  }
): string {
  return getViewerTier(viewer) === 1
    ? '/dashboard/leaderboard'
    : '/dashboard/ops/daily';
}

function canSingleRoleAccessRoute(role: ViewerRole, cleanHref: string): boolean {
  if (role === 'Super Admin' || role === 'Owner') {
    return true;
  }
  if (isTier1OnlyRoute(cleanHref)) {
    return false;
  }
  if (
    role === 'Kepala Unit' ||
    role === 'Koordinator' ||
    role === 'Secondline' ||
    role === 'Manajemen' ||
    role === 'Finance'
  ) {
    return isTier2Or3AllowedRoute(cleanHref);
  }
  if (role === 'Admin') {
    return isTier4AllowedRoute(cleanHref);
  }
  return false;
}

export function canRoleAccessRoute(
  roleOrRoles: ViewerRole | readonly ViewerRole[],
  href: string
): boolean {
  const cleanHref = href.split('?')[0].replace(/\/+$/, '') || '/dashboard';
  const roles = normalizeViewerRoles(roleOrRoles);
  return roles.some((role) => canSingleRoleAccessRoute(role, cleanHref));
}

/**
 * Strict account & market isolation for Tier 4 Admins in Daily Sheet Admin & Weekly Report.
 * - Tier 1 / 2 / 3: sees all studio accounts.
 * - Tier 4 (Admin): sees ONLY accounts explicitly assigned to them or whose PIC/adminName matches their identity.
 */
export function filterAccountsForViewer(
  viewer: ViewerProfile,
  studioId: StudioId,
  accounts: readonly StudioAccount[],
  studioAdmins: readonly StudioAdminUser[] = []
): StudioAccount[] {
  if (getViewerTier(viewer) !== 4) {
    return [...accounts];
  }

  const normalizeSpace = (s: string) =>
    s.trim().toLowerCase().replace(/\s+/g, ' ');
  const viewerNameNorm = normalizeSpace(viewer.name ?? '');
  const viewerEmailLower = (viewer.email ?? '').trim().toLowerCase();
  const viewerIdsLower = new Set(
    [viewer.dbUserId, viewer.id]
      .map((v) => String(v ?? '').trim().toLowerCase())
      .filter(Boolean)
  );

  const matchedAdminRecord = studioAdmins.find(
    (adm) =>
      adm.studioId === studioId &&
      (adm.id === viewer.id ||
        (viewerEmailLower && adm.email.trim().toLowerCase() === viewerEmailLower) ||
        (viewerNameNorm && normalizeSpace(adm.name) === viewerNameNorm))
  );

  const assignedKeys = Array.from(
    new Set([
      ...(viewer.assignedAccounts ?? []),
      ...(matchedAdminRecord?.assignedAccounts ?? []),
    ])
  )
    .map((s) => s.trim())
    .filter(Boolean);

  if (assignedKeys.length > 0) {
    const matcher = buildNormalizedAssignedAccountMatcher(assignedKeys, accounts);
    return accounts.filter((acc) => matcher.matchesAccount(acc));
  }

  return accounts.filter((acc) => {
    const picUserIdLow = (acc.picUserId ?? '').trim().toLowerCase();
    if (picUserIdLow && viewerIdsLower.has(picUserIdLow)) {
      return true;
    }

    const accAdminNorm = normalizeSpace(acc.adminName ?? '');
    if (accAdminNorm) {
      if (viewerNameNorm && accAdminNorm === viewerNameNorm) return true;
      if (viewerEmailLower && accAdminNorm === viewerEmailLower) return true;
    }

    const slashParts = (acc.name ?? '')
      .split('/')
      .slice(1)
      .map((part) => normalizeSpace(part.replace(/\([^)]*\)/g, '')));
    if (viewerNameNorm && slashParts.some((part) => part === viewerNameNorm)) {
      return true;
    }

    return false;
  });
}

export function resolveStudioSlug(input: string): StudioSlug | null {
  return normalizeCanonicalStudioSlug(input);
}

export function resolveStudioId(input: string): StudioId {
  const canonical = normalizeCanonicalStudioSlug(input);
  if (canonical) {
    return STUDIO_SLUG_TO_ID[canonical];
  }
  const trimmed = (input ?? '').trim();
  if (trimmed in STUDIO_ID_TO_SLUG) {
    return trimmed as StudioId;
  }
  return 'Synestra';
}

export const MONTH_LIST: readonly MonthKey[] = [
  'November 2026',
  'Oktober 2026',
  'September 2026',
  'Agustus 2026',
  'Juli 2026',
] as const;

export const TREND_MONTH_LIST: ReadonlyArray<{
  key: MonthKey;
  shortLabel: string;
}> = [
  { key: 'Juli 2026', shortLabel: 'Juli' },
  { key: 'Agustus 2026', shortLabel: 'Agustus' },
  { key: 'September 2026', shortLabel: 'September' },
  { key: 'Oktober 2026', shortLabel: 'Oktober' },
];

export const WEEK_LIST: ReadonlyArray<{
  key: WeekKey;
  label: string;
  shortLabel: string;
}> = [
  { key: 'w1', label: 'Week 1', shortLabel: 'W1' },
  { key: 'w2', label: 'Week 2', shortLabel: 'W2' },
  { key: 'w3', label: 'Week 3', shortLabel: 'W3' },
  { key: 'w4', label: 'Week 4', shortLabel: 'W4' },
];

export const STUDIO_COORDINATORS: Record<StudioId, string> = {
  Synestra: 'Aqila Nofal Aflakhi',
  Imajiro: 'Dewansyah Putra',
  Clove: 'Ibnu Maulana',
  Graviora: 'Fendi Ardha',
};

export const STUDIO_ROSTERS: Record<StudioId, StudioRosterProfile> = {
  Synestra: {
    studioId: 'Synestra',
    niche: 'Motion Graphics, PV & Live2D Production',
    activeMarkets: ['VGen', 'Fiverr'],
    koordinator: ['Aqila Nofal Aflakhi'],
    secondline: [],
    adminMarketing: [],
    talentProduksi: [],
    logoUrl: '/logos/synestra.png',
  },
  Imajiro: {
    studioId: 'Imajiro',
    niche: 'Character Illustration & Key Visual',
    activeMarkets: ['VGen', 'Fiverr'],
    koordinator: ['Dewansyah Putra'],
    secondline: [],
    adminMarketing: [],
    talentProduksi: [],
    logoUrl: '/logos/imajiro.png',
  },
  Clove: {
    studioId: 'Clove',
    niche: 'Anime Illustration & VTuber Art',
    activeMarkets: ['VGen', 'Fiverr'],
    koordinator: ['Ibnu Maulana'],
    secondline: [],
    adminMarketing: [],
    talentProduksi: [],
    logoUrl: '/logos/clove.png',
  },
  Graviora: {
    studioId: 'Graviora',
    niche: 'Ilustrasi - GFS',
    activeMarkets: ['LTK', 'VGen'],
    koordinator: ['Fendi Ardha'],
    secondline: ['Bahar Sukoco'],
    adminMarketing: [],
    talentProduksi: [],
    logoUrl: '/logos/graviora.png',
  },
};

/**
 * Computes deduplicated count of active team members across Santher (HR + active unit rosters).
 */
export function getTotalActiveTeamMembers(
  hrMembers: readonly HrMemberRecord[] = [],
  studioProfiles?: StudioStatusSource
): number {
  const names = new Set<string>();
  for (const m of hrMembers) {
    const statusLow = String(m.status ?? '')
      .trim()
      .toLowerCase();
    if (
      statusLow === 'inactive' ||
      statusLow === 'nonaktif' ||
      statusLow === 'arsip'
    ) {
      continue;
    }
    if (
      studioProfiles &&
      m.studioId &&
      isStudioArchived(m.studioId, studioProfiles)
    ) {
      continue;
    }
    const clean = (m.name ?? '').trim().toLowerCase();
    if (clean) names.add(clean);
  }
  const activeStudios = studioProfiles
    ? filterActiveStudios(STUDIO_LIST, studioProfiles)
    : STUDIO_LIST;
  for (const stId of activeStudios) {
    const r = STUDIO_ROSTERS[stId];
    if (!r) continue;
    for (const n of [
      ...r.koordinator,
      ...(r.secondline ?? []),
      ...r.adminMarketing,
      ...r.talentProduksi,
    ]) {
      const clean = n.trim().toLowerCase();
      if (clean) names.add(clean);
    }
  }
  return names.size;
}

export const DEFAULT_FX_RATE = ENGINE_DEFAULT_FX_RATE;
const STORAGE_KEY = 'santer_workspace_store_v1';
const SYNC_EVENT_NAME = 'santer-workspace-store-sync';
const STORE_VERSION = 14;

// ============================================================================
// A. STRICT PRECISION MATH UTILITIES (Delegated to lib/finance-engine.ts)
// ============================================================================
export function safeUSD(n: unknown): number {
  return roundUsd(n);
}

export function safeIDR(n: unknown): number {
  return roundIdr(n);
}

export function safeNum(val: unknown): number {
  return roundUsd(val);
}

export function safeNonNegNum(val: unknown): number {
  const n = roundUsd(val);
  return n < 0 ? 0 : n;
}

export function getAccountMonthlyUsd(
  account: Pick<StudioAccount, 'w1' | 'w2' | 'w3' | 'w4'>
): number {
  return summarizeAccountMonthly(account).monthlyUsd;
}

export function getAccountMonthlyIdr(
  account: Pick<StudioAccount, 'w1' | 'w2' | 'w3' | 'w4' | 'nominalIdrOverride'>,
  fxRate: number
): number {
  return summarizeAccountMonthly(account, fxRate).monthlyIdr;
}

export function getStudioMonthlyIdr(
  record: StudioMonthlyRecord,
  fxRate?: number
): number {
  const rate = resolveFxRate(fxRate && fxRate > 0 ? fxRate : record.fxRate);
  return summarizeStudioMonthly(record.accounts, rate).totalIdr;
}

export function getStudioWeeklyUsd(
  record: StudioMonthlyRecord,
  week: WeekKey
): number {
  return summarizeStudioLedgerWeek(record.accounts, week);
}

export function getStudioMonthlyUsd(record: StudioMonthlyRecord): number {
  return summarizeStudioMonthly(record.accounts, resolveFxRate(record.fxRate)).totalUsd;
}

/**
 * Studio headline figure for the Studio Switcher.
 * Graviora (>= 2026-12): LTK shown as Earning (all LTK orders, paid + unpaid),
 * matching the Daily Sheet "Semua Akun" Earning card and the weekly ledger.
 * Other studios: unchanged (`getStudioMonthlyUsd`).
 */
export function getStudioSwitcherUsd(
  record: StudioMonthlyRecord,
  orderEntries?: readonly OrderProgressEntry[] | null,
  inboxEntries?: readonly InboxProgressEntry[] | null
): number {
  const monthlyUsd = getStudioMonthlyUsd(record);
  if (
    !isGravioraLtkEarningScope(record.studioId, record.month) ||
    !orderEntries ||
    orderEntries.length === 0
  ) {
    return monthlyUsd;
  }
  // Live Daily figure (same as the Daily "Semua Akun" Earning card); never below the
  // stored ledger, which already reports Graviora LTK as Earning after sync.
  const counter = computeAccountOrderCounter([...orderEntries], 'ALL', {
    accounts: record.accounts,
    inboxEntries: inboxEntries ? [...inboxEntries] : [],
    validAccountIds: record.accounts.map((a) => a.id),
  });
  return roundUsd(Math.max(monthlyUsd, counter.targetEarnUSD));
}

export function getStudioProjectTotals(record: StudioMonthlyRecord): {
  inProgress: number;
  inRevision: number;
  delivered: number;
  total: number;
} {
  let inProgress = 0;
  let inRevision = 0;
  let delivered = 0;
  for (const acc of record.accounts) {
    inProgress = safeIDR(inProgress + safeIDR(acc.ordersDetail?.inProgress));
    inRevision = safeIDR(inRevision + safeIDR(acc.ordersDetail?.inRevision));
    delivered = safeIDR(delivered + safeIDR(acc.ordersDetail?.delivered));
  }
  return {
    inProgress,
    inRevision,
    delivered,
    total: safeIDR(inProgress + inRevision + delivered),
  };
}

export function getStudioTotalEquityIdr(equity: EquityState): number {
  return safeIDR(
    safeIDR(equity.kas_bank) +
      safeIDR(equity.aset_tertahan) +
      safeIDR(equity.dana_pengaman) +
      safeIDR(equity.piutang) -
      safeIDR(equity.hutang)
  );
}

/**
 * Returns true only for genuine raster screenshot URLs, optimistic `blob:` previews,
 * or canonical Supabase Storage object paths (`<studio>/<period>/<file>.<ext>`),
 * explicitly excluding generated SVG placeholder data URIs (`data:image/svg+xml`).
 */
export function isRealProofImageUrl(url?: string | null): url is string {
  return isValidEquityProofRef(url);
}

/**
 * Resolves the normalized multi-screenshot proof list for an equity item.
 * Backward compatible: falls back to `[ { url: item.proofImageUrl } ]` if `proofUrls`
 * is empty and `proofImageUrl` is a real screenshot URL or Storage path.
 */
export function getEquityItemProofList(item: StudioEquityItem): EquityProofShot[] {
  return normalizeEquityProofShots(item.proofUrls, item.proofImageUrl);
}

/**
 * Determines whether an equity record is counted as valid/verified in studio totals
 * (either has >=1 real screenshot, a legacy proofImageUrl, or explicit `isVerified` flag
 * such as Money in Transit / audited October 2026 baseline records).
 */
export function isEquityItemCountedValid(item: StudioEquityItem): boolean {
  if (getEquityItemProofList(item).length > 0) return true;
  if (Boolean(item.proofImageUrl && item.proofImageUrl.trim())) return true;
  return Boolean(item.isVerified);
}

/**
 * Strict Rule Selector: Sums items that are verified (real screenshots attached or audited `isVerified`).
 * Unverified items are totaled separately as unverifiedAmountIDR.
 */
export function getStudioVerifiedEquity(
  items: StudioEquityItem[]
): VerifiedEquitySummary {
  const byCategoryVerifiedIDR: Record<EquityItemCategory, number> = {
    bank: 0,
    market_hold: 0,
    safety_fund: 0,
    receivable: 0,
    payable: 0,
  };
  const byCategoryUnverifiedIDR: Record<EquityItemCategory, number> = {
    bank: 0,
    market_hold: 0,
    safety_fund: 0,
    receivable: 0,
    payable: 0,
  };

  let verifiedAssetsIDR = 0;
  let verifiedPayableIDR = 0;
  let unverifiedAmountIDR = 0;
  let unverifiedPayableIDR = 0;
  let verifiedCount = 0;
  let unverifiedCount = 0;

  for (const item of items) {
    const amt = Math.max(0, safeIDR(item.amountIDR));
    const hasProof = isEquityItemCountedValid(item);

    if (hasProof) {
      verifiedCount += 1;
      byCategoryVerifiedIDR[item.category] = safeIDR(
        byCategoryVerifiedIDR[item.category] + amt
      );
      if (item.category === 'payable') {
        verifiedPayableIDR = safeIDR(verifiedPayableIDR + amt);
      } else {
        verifiedAssetsIDR = safeIDR(verifiedAssetsIDR + amt);
      }
    } else {
      unverifiedCount += 1;
      byCategoryUnverifiedIDR[item.category] = safeIDR(
        byCategoryUnverifiedIDR[item.category] + amt
      );
      if (item.category === 'payable') {
        unverifiedPayableIDR = safeIDR(unverifiedPayableIDR + amt);
      } else {
        unverifiedAmountIDR = safeIDR(unverifiedAmountIDR + amt);
      }
    }
  }

  const verifiedNetIDR = safeIDR(verifiedAssetsIDR - verifiedPayableIDR);
  const totalDeclaredNetIDR = safeIDR(
    verifiedNetIDR + unverifiedAmountIDR - unverifiedPayableIDR
  );

  return {
    verifiedNetIDR,
    verifiedAssetsIDR,
    verifiedPayableIDR,
    unverifiedAmountIDR,
    unverifiedPayableIDR,
    totalDeclaredNetIDR,
    verifiedCount,
    unverifiedCount,
    totalCount: items.length,
    byCategoryVerifiedIDR,
    byCategoryUnverifiedIDR,
  };
}

export function computeHrMemberStatus(
  docs: HrMemberDocuments
): HrMemberStatus {
  return Boolean(docs.ktp && docs.nda && docs.skbb && docs.bankBook)
    ? 'ACTIVE'
    : 'IDLE';
}

export function inferHrRoleCategory(roleText: string): HrRoleCategory {
  const lower = (roleText || '').toLowerCase();
  if (lower.includes('pendamping') || lower.includes('manajemen')) {
    return 'Pendamping';
  }
  if (lower.includes('koordinator') || lower.includes('kepala unit')) {
    return 'Koordinator';
  }
  if (lower.includes('secondline')) {
    return 'Secondline';
  }
  if (lower.includes('art director') || lower.includes('artdirector')) {
    return 'ArtDirector';
  }
  if (lower.includes('admin') || lower.includes('marketing')) {
    return 'Admin';
  }
  if (lower.includes('finance') || lower.includes('keuangan')) {
    return 'Finance';
  }
  return 'Artist';
}

export function computeContractReminder(contractEnd: string): {
  state: 'EXPIRED' | 'EXPIRING_SOON' | 'ACTIVE';
  daysRemaining: number;
  monthsRemaining: number;
  label: string;
} {
  const now = new Date();
  const todayMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();

  const parsedEnd = contractEnd ? new Date(`${contractEnd}T00:00:00`) : null;
  if (!parsedEnd || Number.isNaN(parsedEnd.getTime())) {
    return {
      state: 'ACTIVE',
      daysRemaining: 180,
      monthsRemaining: 6,
      label: 'Kontrak Aktif (6 bln tersisa)',
    };
  }

  const diffMs = parsedEnd.getTime() - todayMidnight;
  const daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (daysRemaining <= 0) {
    return {
      state: 'EXPIRED',
      daysRemaining,
      monthsRemaining: 0,
      label: 'EXPIRED',
    };
  }

  if (daysRemaining <= 30) {
    return {
      state: 'EXPIRING_SOON',
      daysRemaining,
      monthsRemaining: 1,
      label: `REMINDER: H-${daysRemaining} Hari`,
    };
  }

  const monthsRemaining = Math.max(1, Math.round(daysRemaining / 30));
  return {
    state: 'ACTIVE',
    daysRemaining,
    monthsRemaining,
    label: `Kontrak Aktif (${monthsRemaining} bln tersisa)`,
  };
}

export function makePortraitSvgDataUri(
  name: string,
  role: string,
  studioId: string,
  seedIndex = 0
): string {
  const palettes = [
    { bg: '#ECEAE3', accent: '#3843D0', coat: '#18181B', hair: '#1E293B' },
    { bg: '#E6E9F4', accent: '#2932B5', coat: '#1E1B4B', hair: '#0F172A' },
    { bg: '#EAE6DF', accent: '#111111', coat: '#27272A', hair: '#3F3F46' },
    { bg: '#E5ECE9', accent: '#047857', coat: '#111827', hair: '#1F2937' },
    { bg: '#F1EAE4', accent: '#B45309', coat: '#1C1917', hair: '#292524' },
  ];
  const p = palettes[seedIndex % palettes.length];
  const initials = name
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, '')[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
    <rect width="480" height="360" fill="${p.bg}"/>
    <line x1="0" y1="60" x2="480" y2="60" stroke="#111111" stroke-opacity="0.08"/>
    <line x1="0" y1="300" x2="480" y2="300" stroke="#111111" stroke-opacity="0.08"/>
    <line x1="80" y1="0" x2="80" y2="360" stroke="#111111" stroke-opacity="0.08"/>
    <line x1="400" y1="0" x2="400" y2="360" stroke="#111111" stroke-opacity="0.08"/>
    <circle cx="240" cy="175" r="118" fill="#FFFFFF" stroke="#111111" stroke-width="2"/>
    <path d="M132 340 C142 252, 338 252, 348 340 Z" fill="${p.coat}" stroke="#111111" stroke-width="2"/>
    <path d="M208 262 L240 315 L272 262 Z" fill="${p.accent}"/>
    <circle cx="240" cy="148" r="52" fill="#F6E7D8" stroke="#111111" stroke-width="2"/>
    <path d="M188 142 C188 96, 292 96, 292 142 C276 122, 204 122, 188 142 Z" fill="${p.hair}"/>
    <circle cx="222" cy="150" r="4" fill="#111111"/>
    <circle cx="258" cy="150" r="4" fill="#111111"/>
    <path d="M228 170 Q240 178 252 170" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round"/>
    <rect x="20" y="312" width="68" height="28" fill="#FFFFFF" stroke="#111111" stroke-width="1.5"/>
    <text x="54" y="330" text-anchor="middle" fill="#111111" font-family="ui-monospace, monospace" font-size="12" font-weight="700">${initials}</text>
    <text x="456" y="332" text-anchor="end" fill="#52525B" font-family="ui-monospace, monospace" font-size="10">✳ ${studioId.toUpperCase()}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function makeHrDocPreviewSvgDataUri(
  docTitle: string,
  memberName: string,
  studioId: string,
  docCode: string
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <rect width="640" height="400" fill="#F8F8F6"/>
    <rect x="20" y="20" width="600" height="360" fill="#FFFFFF" stroke="#111111" stroke-width="2"/>
    <rect x="20" y="20" width="600" height="48" fill="#3843D0"/>
    <text x="44" y="49" fill="#FFFFFF" font-family="ui-monospace, monospace" font-size="13" font-weight="700">✳ SANTHER PERSONNEL VAULT // ${docCode}</text>
    <text x="596" y="49" text-anchor="end" fill="#FFFFFF" font-family="ui-monospace, monospace" font-size="12">[✓] VERIFIED</text>
    <text x="44" y="112" fill="#111111" font-family="Georgia, serif" font-size="26">${docTitle}</text>
    <text x="44" y="148" fill="#52525B" font-family="ui-monospace, monospace" font-size="14">Nama Personel: ${memberName}</text>
    <text x="44" y="176" fill="#52525B" font-family="ui-monospace, monospace" font-size="14">Unit Studio: ${studioId}</text>
    <line x1="44" y1="204" x2="596" y2="204" stroke="#111111" stroke-opacity="0.2"/>
    <rect x="44" y="226" width="552" height="90" fill="#EFECE6" stroke="#111111" stroke-width="1"/>
    <text x="64" y="258" fill="#111111" font-family="ui-monospace, monospace" font-size="12" font-weight="700">ARCHIVE CHECKSUM: SW-HR-${docCode}-2026-OK</text>
    <text x="64" y="284" fill="#52525B" font-family="ui-monospace, monospace" font-size="12">Dokumen resmi telah diverifikasi oleh HR &amp; Compliance Santher.</text>
    <text x="44" y="352" fill="#3843D0" font-family="ui-monospace, monospace" font-size="12" font-weight="700">STATUS: [✓] DOKUMEN LENGKAP &amp; AKTIF</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function getStudioExpenseTotalsIdr(groups: ExpenseGroup[]): {
  total: number;
  paid: number;
  unpaid: number;
} {
  const flatItems = groups.flatMap((grp) => grp.items);
  const ff = calculateStudioFFSummary(flatItems, []);
  return {
    total: ff.totalCpmIdr,
    paid: ff.totalPaidCpmIdr,
    unpaid: ff.totalUnpaidCpmIdr,
  };
}

/** Auto-calculates Cost Per Month (CPM) from a studio's live Financial Forecasting (FF) expense groups. */
export function getStudioCpmIdr(record: StudioMonthlyRecord): number {
  return getStudioExpenseTotalsIdr(record.expenseGroups).total;
}

/** Calculates Runway / Cash-to-CPM multiplier (e.g. 2.9x months of operational coverage). */
export function getStudioCpmRatio(cashOrEquityIdr: number, cpmIdr: number): number {
  return calculateRunwayRatio(cashOrEquityIdr, cpmIdr);
}

/** Net Surplus / Deficit = Studio Monthly Revenue (IDR) minus FF Cost Per Month (CPM). */
export function getStudioNetSurplusIdr(
  record: StudioMonthlyRecord,
  fxRate?: number
): number {
  const rate = fxRate && fxRate > 0 ? fxRate : record.fxRate || DEFAULT_FX_RATE;
  const flatExpenses = record.expenseGroups.flatMap((grp) => grp.items);
  const revenueItems = record.accounts.map((acc) => ({
    nominal: getAccountMonthlyIdr(acc, rate),
  }));
  return calculateStudioFFSummary(flatExpenses, revenueItems).netProfitIdr;
}

export function applyMonthlyOverrideToWeeks(
  account: Pick<StudioAccount, 'w1' | 'w2' | 'w3' | 'w4'>,
  targetMonthlyUsd: unknown
): Pick<StudioAccount, 'w1' | 'w2' | 'w3' | 'w4'> {
  const target = safeNonNegNum(targetMonthlyUsd);
  const w1 = safeNonNegNum(account.w1);
  const w2 = safeNonNegNum(account.w2);
  const w3 = safeNonNegNum(account.w3);
  const firstThree = safeUSD(w1 + w2 + w3);

  if (target >= firstThree) {
    return {
      w1,
      w2,
      w3,
      w4: safeUSD(target - firstThree),
    };
  }

  const nextW1 = Math.min(w1, target);
  const rem1 = safeUSD(target - nextW1);
  const nextW2 = Math.min(w2, rem1);
  const rem2 = safeUSD(rem1 - nextW2);
  const nextW3 = Math.min(w3, rem2);

  return {
    w1: nextW1,
    w2: nextW2,
    w3: nextW3,
    w4: 0,
  };
}

export function formatIDR(value: unknown): string {
  return formatIdrCurrency(safeIDR(value));
}

export function formatUSD(value: unknown): string {
  return formatUsdCurrency(safeUSD(value));
}

export function makeProofSvgDataUri(
  institution: string,
  studioId: string,
  amountFormatted: string
): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="280" viewBox="0 0 560 280">
    <rect width="560" height="280" fill="#F8F8F6"/>
    <rect x="16" y="16" width="528" height="248" fill="#FFFFFF" stroke="#111111" stroke-width="2"/>
    <text x="36" y="56" fill="#3843D0" font-family="ui-monospace, monospace" font-size="12" font-weight="700">✳ SANTHER TREASURY // VERIFIED PROOF SNAPSHOT</text>
    <text x="36" y="96" fill="#111111" font-family="Georgia, serif" font-size="22">${institution} — ${studioId}</text>
    <text x="36" y="138" fill="#3843D0" font-family="ui-monospace, monospace" font-size="24" font-weight="700">${amountFormatted}</text>
    <line x1="36" y1="168" x2="524" y2="168" stroke="#111111" stroke-opacity="0.25"/>
    <text x="36" y="204" fill="#52525B" font-family="ui-monospace, monospace" font-size="12">Timestamp: 2026-10-31 13:45 WIB · Checksum: SW-VERIFIED-OK</text>
    <text x="36" y="232" fill="#111111" font-family="ui-monospace, monospace" font-size="12" font-weight="700">STATUS: [✓] SCREENSHOT ATTACHED &amp; AUDITED</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function buildSeedHouseholdExpenses(): Record<StudioId, HouseholdExpenseItem[]> {
  return createEmptyStudioArrayMap<HouseholdExpenseItem>();
}

function buildSeedHouseholdBudgets(): Record<MonthKey, Record<StudioId, number>> {
  const out = {} as Record<MonthKey, Record<StudioId, number>>;
  for (const month of MONTH_LIST) {
    const perStudio = {} as Record<StudioId, number>;
    for (const studioId of STUDIO_LIST) {
      perStudio[studioId] = 0;
    }
    out[month] = perStudio;
  }
  return out;
}

function buildSeedHouseholdAttachments(): Record<
  MonthKey,
  Record<StudioId, HouseholdAttachmentPair>
> {
  const out = {} as Record<MonthKey, Record<StudioId, HouseholdAttachmentPair>>;
  for (const month of MONTH_LIST) {
    const perStudio = {} as Record<StudioId, HouseholdAttachmentPair>;
    for (const studioId of STUDIO_LIST) {
      perStudio[studioId] = { mutasiRekening: null, strukBelanja: null };
    }
    out[month] = perStudio;
  }
  return out;
}

function buildSeedHouseholdNotes(): Record<MonthKey, Record<StudioId, NoteEntry[]>> {
  const out = {} as Record<MonthKey, Record<StudioId, NoteEntry[]>>;
  for (const month of MONTH_LIST) {
    const perStudio = {} as Record<StudioId, NoteEntry[]>;
    for (const studioId of STUDIO_LIST) {
      perStudio[studioId] = [];
    }
    out[month] = perStudio;
  }
  return out;
}

function buildSeedHrMembers(): HrMemberRecord[] {
  return [];
}

function buildSeedFreelancers(): FreelancerRecord[] {
  return [];
}

function buildSeedAdminPerformance(): Record<StudioId, AdminPerformanceTarget[]> {
  return createEmptyStudioArrayMap<AdminPerformanceTarget>();
}

function buildSeedArtistPerformance(): Record<StudioId, ArtistPerformanceTarget[]> {
  return createEmptyStudioArrayMap<ArtistPerformanceTarget>();
}

function buildSeedOvertimeEntries(): Record<StudioId, OvertimeEntry[]> {
  return createEmptyStudioArrayMap<OvertimeEntry>();
}

export function isFiverrPlatform(platform?: string | null): boolean {
  return engineIsFiverrPlatform(platform);
}

export function getPlatformRecognitionMode(
  platform?: string | null
): 'on_done' | 'upfront' {
  return engineGetPlatformRecognitionMode(platform);
}

/**
 * Normalizes an OutsourceEntry's freelancer slots (min 1, max 3).
 * Delegates strictly to lib/finance-engine.ts calculateOutsourceGuardrail.
 */
export function getNormalizedOutsourceFreelancers(
  entry: OutsourceEntry,
  fxRate: number = DEFAULT_FX_RATE
): OutsourceFreelancerSlot[] {
  const hasExplicitSlotPaid =
    Array.isArray(entry.freelancers) &&
    entry.freelancers.some((slot) => typeof slot.isPaid === 'boolean');
  const legacyPaidFallback = hasExplicitSlotPaid ? false : Boolean(entry.isPaid);

  const rawSlots =
    Array.isArray(entry.freelancers) && entry.freelancers.length > 0
      ? entry.freelancers.map((slot, idx) => ({
          id: slot.id || `${entry.id}-fl-${idx + 1}`,
          freelancerName: slot.freelancerName ?? '',
          roleTag: slot.roleTag ?? '',
          progress: slot.progress ?? (entry.isDone ? 'Done' : 'WIP'),
          isDone:
            slot.isDone !== undefined
              ? Boolean(slot.isDone)
              : (slot.progress ?? (entry.isDone ? 'Done' : 'WIP')) === 'Done',
          isPaid: resolveOutsourceSlotIsPaid(slot, legacyPaidFallback),
          dealFeeUSD: slot.dealFeeUSD,
          dealFeeIDR: slot.dealFeeIDR,
          executorType: slot.executorType ?? entry.executorType,
        }))
      : [
          {
            id: `${entry.id}-fl-1`,
            freelancerName: entry.freelancerName || '',
            roleTag: entry.focusAreas?.[0] ?? 'Full',
            progress: entry.isDone ? 'Done' : 'WIP',
            isDone: Boolean(entry.isDone),
            isPaid: Boolean(entry.isPaid),
            dealFeeIDR: Math.max(0, safeIDR(entry.dealFeeIDR)),
            executorType: entry.executorType,
          },
        ];

  const guardrail = calculateOutsourceGuardrail({
    realValueUsd: entry.realValueUSD,
    freelancers: rawSlots,
    fxRate,
  });

  return guardrail.freelancers.map((fl, idx) => {
    const srcSlot = rawSlots[idx];
    const progress = (fl.progress as OutsourceFreelancerSlot['progress']) || 'WIP';
    const isDone =
      srcSlot?.isDone !== undefined
        ? Boolean(srcSlot.isDone)
        : progress === 'Done';
    const isPaid =
      srcSlot?.isPaid !== undefined
        ? Boolean(srcSlot.isPaid)
        : legacyPaidFallback;
    return {
      id: fl.id,
      freelancerName: fl.freelancerName,
      roleTag: fl.roleTag,
      progress,
      isDone,
      isPaid,
      dealFeeUSD: fl.dealFeeUsd,
      dealFeeIDR: fl.dealFeeIdr,
      executorType: fl.executorType ?? entry.executorType,
    };
  });
}

/**
 * Computes the 30% Budget Fee guardrail metrics for an outsourced project
 * via lib/finance-engine.ts calculateOutsourceGuardrail.
 */
export function computeOutsourceBudgetMetrics(
  entry: OutsourceEntry,
  fxRate: number = DEFAULT_FX_RATE
): {
  realValueUSD: number;
  budgetFeeUSD: number;
  budgetFeeIDR: number;
  totalDealUSD: number;
  totalDealIDR: number;
  diffUSD: number;
  diffIDR: number;
  isOverBudget: boolean;
  status: 'AMAN' | 'OVER_BUDGET';
  utilizationPct: number;
  rawUtilizationPct: number;
  slots: OutsourceFreelancerSlot[];
} {
  const slots = getNormalizedOutsourceFreelancers(entry, fxRate);
  const g = calculateOutsourceGuardrail({
    realValueUsd: entry.realValueUSD,
    freelancers: slots,
    fxRate,
  });

  return {
    realValueUSD: g.realValueUsd,
    budgetFeeUSD: g.maxBudgetUsd,
    budgetFeeIDR: g.maxBudgetIdr,
    totalDealUSD: g.totalDealUsd,
    totalDealIDR: g.totalDealIdr,
    diffUSD: g.remainingBudgetUsd,
    diffIDR: g.remainingBudgetIdr,
    isOverBudget: g.isOverBudget,
    status: g.status,
    utilizationPct: g.utilizationPct,
    rawUtilizationPct: g.rawUtilizationPct,
    slots,
  };
}

/**
 * Computes auto-counter metrics from OrderProgressEntry[] (+ optional InboxProgressEntry[])
 * by delegating directly to lib/finance-engine.ts summarizeAccountOrders.
 */
export function computeAccountOrderCounter(
  orderEntries: OrderProgressEntry[],
  accountId?: string,
  options?: {
    accounts?: readonly Pick<StudioAccount, 'id' | 'platform'>[];
    inboxEntries?: readonly InboxProgressEntry[];
    validAccountIds?: readonly string[];
  }
): {
  earnUSD: number;
  earnCount: number;
  boostUSD: number;
  boostCount: number;
  partialUSD: number;
  partialCount: number;
  milestoneUSD: number;
  milestoneCount: number;
  queueCount: number;
  queueValueUSD: number;
  wipCount: number;
  revisionCount: number;
  waitlistCount: number;
  doneCount: number;
  doneValueUSD: number;
  potentialQueueUSD: number;
  paypalUSD: number;
  vgenPaymentsUSD: number;
  pendingFiverrUSD: number;
  pendingFiverrCount: number;
  upfrontInboxUSD: number;
  upfrontInboxCount: number;
  ltkOrderEarnUSD: number;
  ltkOrderEarnCount: number;
  ltkOrderPaidUSD: number;
  ltkOrderPaidCount: number;
  targetEarnUSD: number;
  paymentRailSplit: ReturnType<typeof summarizeAccountOrders>['paymentRailSplit'];
} {
  const canonicalIdByLow = new Map<string, string>();
  for (const acc of options?.accounts ?? []) {
    const low = acc.id.trim().toLowerCase();
    if (low) canonicalIdByLow.set(low, acc.id);
  }
  const canonicalFilterId =
    accountId && accountId !== 'ALL'
      ? (canonicalIdByLow.get(accountId.trim().toLowerCase()) ?? accountId)
      : accountId;

  const validIdSet = Array.isArray(options?.validAccountIds)
    ? new Set(
        options.validAccountIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
      )
    : null;

  const canonicalizeAccountId = (rawId: string | undefined): string => {
    const clean = (rawId ?? '').trim();
    if (!clean) return '';
    return canonicalIdByLow.get(clean.toLowerCase()) ?? clean;
  };

  const normalizedOrders = (validIdSet && (!canonicalFilterId || canonicalFilterId === 'ALL')
    ? orderEntries.filter((o) =>
        validIdSet.has((o.accountId ?? '').trim().toLowerCase())
      )
    : orderEntries
  ).map((o) => {
    const mapped = canonicalizeAccountId(o.accountId);
    return mapped === o.accountId ? o : { ...o, accountId: mapped };
  });

  const normalizedInboxes = options?.inboxEntries
    ? (validIdSet && (!canonicalFilterId || canonicalFilterId === 'ALL')
        ? options.inboxEntries.filter((i) =>
            validIdSet.has((i.accountId ?? '').trim().toLowerCase())
          )
        : options.inboxEntries
      ).map((i) => {
        const mapped = canonicalizeAccountId(i.accountId);
        return mapped === i.accountId ? i : { ...i, accountId: mapped };
      })
    : undefined;

  const summary = summarizeAccountOrders(normalizedOrders, DEFAULT_FX_RATE, {
    accountId: canonicalFilterId,
    accounts: options?.accounts,
    inboxEntries: normalizedInboxes,
  });

  return {
    earnUSD: summary.realizedEarnUsd,
    earnCount: summary.realizedEarnCount,
    boostUSD: summary.boostUsd,
    boostCount: summary.boostCount,
    partialUSD: summary.partialUsd,
    partialCount: summary.partialCount,
    milestoneUSD: summary.milestoneUsd,
    milestoneCount: summary.milestoneCount,
    queueCount: summary.statusCounts.queueCount,
    queueValueUSD: summary.queueValueUsd,
    wipCount: summary.statusCounts.wipCount,
    revisionCount: summary.statusCounts.revisionCount,
    waitlistCount: summary.statusCounts.waitlistCount,
    doneCount: summary.statusCounts.doneCount,
    doneValueUSD: summary.doneValueUsd,
    potentialQueueUSD: summary.potentialQueueUsd,
    paypalUSD: summary.paymentRailSplit.paypalUsd,
    vgenPaymentsUSD: safeUSD(
      summary.paymentRailSplit.vgenPaymentsUsd +
        summary.paymentRailSplit.stripeUsd
    ),
    pendingFiverrUSD: summary.pendingFiverrUsd,
    pendingFiverrCount: summary.pendingFiverrCount,
    upfrontInboxUSD: summary.upfrontInboxUsd,
    upfrontInboxCount: summary.upfrontInboxCount,
    ltkOrderEarnUSD: summary.ltkOrderEarnUsd,
    ltkOrderEarnCount: summary.ltkOrderEarnCount,
    ltkOrderPaidUSD: summary.ltkOrderPaidUsd,
    ltkOrderPaidCount: summary.ltkOrderPaidCount,
    targetEarnUSD: summary.targetEarnUsd,
    paymentRailSplit: summary.paymentRailSplit,
  };
}

/**
 * Auto-computes the 4 Lempar Kerjaan summary blocks across all multi-freelancer slots (up to 3 per project):
 * 1. Total Lemparan per Account
 * 2. Belum Transfer vs Transferred (based on isPaid)
 * 3. Dalam vs Luar split
 * 4. Total Project per Freelancer
 */
export function computeOutsourceSummary(
  entries: OutsourceEntry[],
  fxRate: number = DEFAULT_FX_RATE
) {
  const accountMap = new Map<
    string,
    {
      accountName: string;
      projectCount: number;
      totalRealUSD: number;
      totalBudgetIDR: number;
      totalDealIDR: number;
    }
  >();

  let totalDealSumIDR = 0;
  let overBudgetCount = 0;

  let dalamCount = 0;
  let dalamIDR = 0;
  let luarCount = 0;
  let luarIDR = 0;

  const entriesForTransfer: Array<{
    isPaid: boolean;
    dealFeeIDR: number;
    freelancers: OutsourceFreelancerSlot[];
  }> = [];

  const freelancerMap = new Map<
    string,
    {
      freelancerName: string;
      executorType: 'Freelance Dalam' | 'Freelance Luar';
      projectCount: number;
      doneCount: number;
      totalDealIDR: number;
      paidIDR: number;
      unpaidIDR: number;
    }
  >();

  for (const row of entries) {
    const metrics = computeOutsourceBudgetMetrics(row, fxRate);
    const dealIDR = metrics.totalDealIDR;
    const budgetIDR = metrics.budgetFeeIDR;
    const realUSD = metrics.realValueUSD;
    const accKey = row.accountName || 'Default Account';

    totalDealSumIDR = safeIDR(totalDealSumIDR + dealIDR);

    if (metrics.isOverBudget) {
      overBudgetCount += 1;
    }

    const existingAcc = accountMap.get(accKey) ?? {
      accountName: accKey,
      projectCount: 0,
      totalRealUSD: 0,
      totalBudgetIDR: 0,
      totalDealIDR: 0,
    };
    existingAcc.projectCount += 1;
    existingAcc.totalRealUSD = safeUSD(existingAcc.totalRealUSD + realUSD);
    existingAcc.totalBudgetIDR = safeIDR(existingAcc.totalBudgetIDR + budgetIDR);
    existingAcc.totalDealIDR = safeIDR(existingAcc.totalDealIDR + dealIDR);
    accountMap.set(accKey, existingAcc);

    entriesForTransfer.push({
      isPaid: Boolean(row.isPaid),
      dealFeeIDR: dealIDR,
      freelancers: metrics.slots,
    });

    const hasExplicitSlotPaid = metrics.slots.some(
      (s) => typeof s.isPaid === 'boolean'
    );
    const legacyPaidFallback = hasExplicitSlotPaid ? false : Boolean(row.isPaid);

    for (const slot of metrics.slots) {
      const slotDealIDR = Math.max(0, safeIDR(slot.dealFeeIDR));
      const execType = slot.executorType ?? row.executorType;
      if (execType === 'Freelance Dalam') {
        dalamCount += 1;
        dalamIDR = safeIDR(dalamIDR + slotDealIDR);
      } else {
        luarCount += 1;
        luarIDR = safeIDR(luarIDR + slotDealIDR);
      }

      const flName = slot.freelancerName.trim() || 'Unassigned';
      const existingFl = freelancerMap.get(flName) ?? {
        freelancerName: flName,
        executorType: execType,
        projectCount: 0,
        doneCount: 0,
        totalDealIDR: 0,
        paidIDR: 0,
        unpaidIDR: 0,
      };
      existingFl.projectCount += 1;
      if (resolveOutsourceSlotIsDone(slot)) existingFl.doneCount += 1;
      existingFl.totalDealIDR = safeIDR(existingFl.totalDealIDR + slotDealIDR);
      if (resolveOutsourceSlotIsPaid(slot, legacyPaidFallback)) {
        existingFl.paidIDR = safeIDR(existingFl.paidIDR + slotDealIDR);
      } else {
        existingFl.unpaidIDR = safeIDR(existingFl.unpaidIDR + slotDealIDR);
      }
      freelancerMap.set(flName, existingFl);
    }
  }

  const transferSplit = computeOutsourceTransferSplitPerArtist(entriesForTransfer);
  const totalCount = entries.length;
  const totalSlots = dalamCount + luarCount;
  const totalDealIDR = totalDealSumIDR;
  const dalamPct =
    totalSlots > 0 ? safeUSD((dalamCount / totalSlots) * 100) : 0;
  const luarPct = totalSlots > 0 ? safeUSD((luarCount / totalSlots) * 100) : 0;

  return {
    totalCount,
    totalDealIDR,
    overBudgetCount,
    byAccount: Array.from(accountMap.values()),
    transferSplit,
    dalamVsLuar: {
      dalamCount,
      dalamIDR,
      dalamPct,
      luarCount,
      luarIDR,
      luarPct,
    },
    byFreelancer: Array.from(freelancerMap.values()).sort(
      (a, b) => b.projectCount - a.projectCount || b.totalDealIDR - a.totalDealIDR
    ),
  };
}

export interface FFBottomSummaryLineItem {
  id: string;
  label: string;
  category: EquityItemCategory;
  amountUsd: number;
  amountIdr: number;
  isLiability?: boolean;
}

export interface FFBottomSummaryInput {
  expenseGroups: ReadonlyArray<{
    items: ReadonlyArray<{ amount: number; is_paid: boolean }>;
  }>;
  totalRevenueIdr: number;
  equityItems?: readonly StudioEquityItem[];
  fallbackEquity?: EquityState;
  /** Optional explicit Level 2 (Target ADMIN) threshold in IDR; defaults to 125% of CPM. */
  level2TargetIdr?: number;
  /** Optional explicit Level 3 (Target USAHA) threshold in IDR; defaults to 150% of CPM. */
  level3TargetIdr?: number;
}

export interface FFBottomSummaryResult {
  totalPengeluaranIdr: number;
  totalPendapatanIdr: number;
  estimasiLabaIdr: number;
  transferredIdr: number;
  unpaidPengeluaranIdr: number;
  targetMinimalThresholdIdr: number;
  targetMinimalGapIdr: number;
  targetAdminThresholdIdr: number;
  targetAdminGapIdr: number;
  targetUsahaThresholdIdr: number;
  targetUsahaGapIdr: number;
  labaDitahanItems: FFBottomSummaryLineItem[];
  totalAssetIdr: number;
  kasTabunganItems: FFBottomSummaryLineItem[];
  totalKasAwalTabunganIdr: number;
  totalKekayaanIdr: number;
  estimasiKasAkhirBulanIdr: number;
}

/**
 * Computes the official Santher Financial Forecasting (FF) bottom summary:
 * - Estimasi Laba = Estimasi Pendapatan - Estimasi Pengeluaran (CPM)
 * - Notes Koordinator: Transferred (exact sum of paid FF items) & Level 1/2/3 target gaps
 * - Total Kas Studio:
 *   - Sub-section A (Laba Ditahan Per Awal Bulan): non-bank held-funds, assets & receivables -> Total Asset
 *   - Sub-section B (Kas Tabungan Per Awal Bulan): liquid bank & safety-fund savings -> Total Kas Awal Tabungan
 *   - Total Kekayaan (Laba + Tabungan) = Total Asset + Total Kas Awal Tabungan
 *   - Estimasi Kas Akhir Bulan (Laba + Tabungan) = Total Kekayaan + Estimasi Laba
 */
export function computeFFBottomSummary(
  input: FFBottomSummaryInput
): FFBottomSummaryResult {
  const flatItems = (input.expenseGroups ?? []).flatMap((g) => g.items ?? []);
  const ffSummary = calculateStudioFFSummary(flatItems, [
    { nominal: Math.max(0, roundIdr(input.totalRevenueIdr)) },
  ]);

  const totalPengeluaranIdr = ffSummary.totalCpmIdr;
  const totalPendapatanIdr = ffSummary.totalEstRevenueIdr;
  const estimasiLabaIdr = ffSummary.netProfitIdr;
  const transferredIdr = ffSummary.totalPaidCpmIdr;
  const unpaidPengeluaranIdr = ffSummary.totalUnpaidCpmIdr;

  // Target Ladder (Level 1 Minimal = 100% CPM, Level 2 Admin = 125% CPM, Level 3 Usaha = 150% CPM)
  const targetMinimalThresholdIdr = totalPengeluaranIdr;
  const targetMinimalGapIdr = roundIdr(
    totalPendapatanIdr - targetMinimalThresholdIdr
  );
  const targetAdminThresholdIdr =
    input.level2TargetIdr !== undefined && Number.isFinite(input.level2TargetIdr)
      ? Math.max(0, roundIdr(input.level2TargetIdr))
      : roundIdr(totalPengeluaranIdr * 1.25);
  const targetAdminGapIdr = roundIdr(
    totalPendapatanIdr - targetAdminThresholdIdr
  );
  const targetUsahaThresholdIdr =
    input.level3TargetIdr !== undefined && Number.isFinite(input.level3TargetIdr)
      ? Math.max(0, roundIdr(input.level3TargetIdr))
      : roundIdr(totalPengeluaranIdr * 1.5);
  const targetUsahaGapIdr = roundIdr(
    totalPendapatanIdr - targetUsahaThresholdIdr
  );

  const labaDitahanItems: FFBottomSummaryLineItem[] = [];
  const kasTabunganItems: FFBottomSummaryLineItem[] = [];

  const liveEquityItems = [...(input.equityItems ?? [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );

  if (liveEquityItems.length > 0) {
    for (const item of liveEquityItems) {
      const cleanAmt = Math.max(0, roundIdr(item.amountIDR));
      const cleanUsd = Math.max(0, roundUsd(item.amountUSD ?? 0));
      const label =
        (item.institutionName ?? '').trim() ||
        (item.accountHolder ?? '').trim() ||
        'Pos Kas / Ekuitas';

      if (item.category === 'bank' || item.category === 'safety_fund') {
        kasTabunganItems.push({
          id: item.id,
          label,
          category: item.category,
          amountUsd: cleanUsd,
          amountIdr: cleanAmt,
        });
      } else {
        const isLiability = item.category === 'payable';
        labaDitahanItems.push({
          id: item.id,
          label,
          category: item.category,
          amountUsd: cleanUsd,
          amountIdr: isLiability ? -cleanAmt : cleanAmt,
          isLiability,
        });
      }
    }
  } else if (input.fallbackEquity) {
    const eq = input.fallbackEquity;
    if (roundIdr(eq.aset_tertahan) > 0) {
      labaDitahanItems.push({
        id: 'fallback-aset-tertahan',
        label: 'Aset Tertahan (VGen / PayPal / Stripe)',
        category: 'market_hold',
        amountUsd: 0,
        amountIdr: roundIdr(eq.aset_tertahan),
      });
    }
    if (roundIdr(eq.piutang) > 0) {
      labaDitahanItems.push({
        id: 'fallback-piutang',
        label: 'Piutang Client',
        category: 'receivable',
        amountUsd: 0,
        amountIdr: roundIdr(eq.piutang),
      });
    }
    if (roundIdr(eq.hutang) > 0) {
      labaDitahanItems.push({
        id: 'fallback-hutang',
        label: 'Kewajiban / Hutang',
        category: 'payable',
        amountUsd: 0,
        amountIdr: -roundIdr(eq.hutang),
        isLiability: true,
      });
    }
    if (roundIdr(eq.kas_bank) > 0) {
      kasTabunganItems.push({
        id: 'fallback-kas-bank',
        label: 'Kas Bank Operasional',
        category: 'bank',
        amountUsd: 0,
        amountIdr: roundIdr(eq.kas_bank),
      });
    }
    if (roundIdr(eq.dana_pengaman) > 0) {
      kasTabunganItems.push({
        id: 'fallback-dana-pengaman',
        label: 'Dana Pengaman / Penjagaan Aset',
        category: 'safety_fund',
        amountUsd: 0,
        amountIdr: roundIdr(eq.dana_pengaman),
      });
    }
  }

  const totalAssetIdr = roundIdr(
    labaDitahanItems.reduce((sum, row) => roundIdr(sum + row.amountIdr), 0)
  );
  const totalKasAwalTabunganIdr = roundIdr(
    kasTabunganItems.reduce((sum, row) => roundIdr(sum + row.amountIdr), 0)
  );
  const totalKekayaanIdr = roundIdr(totalAssetIdr + totalKasAwalTabunganIdr);
  const estimasiKasAkhirBulanIdr = roundIdr(totalKekayaanIdr + estimasiLabaIdr);

  return {
    totalPengeluaranIdr,
    totalPendapatanIdr,
    estimasiLabaIdr,
    transferredIdr,
    unpaidPengeluaranIdr,
    targetMinimalThresholdIdr,
    targetMinimalGapIdr,
    targetAdminThresholdIdr,
    targetAdminGapIdr,
    targetUsahaThresholdIdr,
    targetUsahaGapIdr,
    labaDitahanItems,
    totalAssetIdr,
    kasTabunganItems,
    totalKasAwalTabunganIdr,
    totalKekayaanIdr,
    estimasiKasAkhirBulanIdr,
  };
}

/**
 * Zero #REF! Performance & Bonus Calculator:
 * Automatically computes each Admin's Pendapatan ($) from their managed account's actual revenue
 * (synced with Order Progress & Weekly/Monthly reports), and each Artist's Pendapatan ($) from
 * orderEntries assigned to talent1 / talent2.
 * Never produces NaN, Infinity, or #REF!.
 */
export function computeZeroRefPerformance(params: {
  record: StudioMonthlyRecord;
  orderEntries: OrderProgressEntry[];
  inboxEntries?: InboxProgressEntry[];
  adminTargets: AdminPerformanceTarget[];
  artistTargets: ArtistPerformanceTarget[];
  fxRate: number;
  commissionRatePct?: number;
}) {
  const {
    record,
    orderEntries,
    inboxEntries,
    adminTargets,
    artistTargets,
    fxRate,
    commissionRatePct = 5,
  } = params;
  const safeRate = Math.max(0, safeUSD(commissionRatePct));
  const safeKurs = Math.max(0, safeIDR(fxRate));
  const defaultAdminShare =
    adminTargets.length > 0
      ? Math.round((100 / adminTargets.length) * 10) / 10
      : 0;
  const defaultArtistShare =
    artistTargets.length > 0
      ? Math.round((100 / artistTargets.length) * 10) / 10
      : 0;

  // 1. Compute Admin revenues (summed across ALL accounts managed by the same person), BONUS, and KOMISI
  const adminRows = adminTargets.map((adm) => {
    const explicitIds = Array.isArray(adm.accountIds)
      ? Array.from(
          new Set(
            adm.accountIds.map((id) => String(id ?? '').trim()).filter(Boolean)
          )
        )
      : [];
    const targetIds =
      explicitIds.length > 0
        ? explicitIds
        : adm.accountId
          ? [adm.accountId]
          : [];

    const matchedAccounts: StudioAccount[] = [];
    const seenMatchedIds = new Set<string>();
    if (explicitIds.length > 0) {
      const explicitLower = new Set(explicitIds.map((id) => id.toLowerCase()));
      for (const acc of record.accounts) {
        const accIdLow = acc.id.trim().toLowerCase();
        if (explicitLower.has(accIdLow) && !seenMatchedIds.has(accIdLow)) {
          seenMatchedIds.add(accIdLow);
          matchedAccounts.push(acc);
        }
      }
    }
    if (matchedAccounts.length === 0 && targetIds.length > 0) {
      const singleAcc =
        record.accounts.find(
          (a) => a.id === adm.accountId || a.name === adm.accountName
        ) ?? (targetIds.length === 0 ? record.accounts[0] : undefined);
      if (singleAcc) {
        seenMatchedIds.add(singleAcc.id.trim().toLowerCase());
        matchedAccounts.push(singleAcc);
      }
    } else if (
      matchedAccounts.length === 0 &&
      targetIds.length === 0 &&
      record.accounts[0]
    ) {
      seenMatchedIds.add(record.accounts[0].id.trim().toLowerCase());
      matchedAccounts.push(record.accounts[0]);
    }

    const accountIdsToAggregate =
      matchedAccounts.length > 0
        ? matchedAccounts.map((a) => a.id)
        : targetIds;
    const accountNamesList =
      Array.isArray(adm.accountNames) && adm.accountNames.length > 0
        ? adm.accountNames
        : matchedAccounts.length > 0
          ? matchedAccounts.map((a) => a.name)
          : adm.accountName
            ? [adm.accountName]
            : [];

    let revenueUSD = 0;
    const processedLower = new Set<string>();
    for (const accId of accountIdsToAggregate) {
      const accIdLow = accId.trim().toLowerCase();
      if (!accIdLow || processedLower.has(accIdLow)) continue;
      processedLower.add(accIdLow);
      const orderStats = computeAccountOrderCounter(orderEntries, accId, {
        accounts: record.accounts,
        inboxEntries,
      });
      const accObj = record.accounts.find(
        (a) => a.id.trim().toLowerCase() === accIdLow
      );
      // Bonus & Komisi stay on Omzet: strip unpaid LTK orders that Graviora
      // reports as Earning in the weekly ledger (w1–w4).
      const unpaidLtkUSD = isGravioraLtkEarningScope(record.studioId, record.month)
        ? Math.max(0, safeUSD(orderStats.targetEarnUSD - orderStats.earnUSD))
        : 0;
      const reportMonthlyUSD = accObj
        ? Math.max(0, safeUSD(getAccountMonthlyUsd(accObj) - unpaidLtkUSD))
        : 0;
      revenueUSD = safeUSD(
        revenueUSD + Math.max(reportMonthlyUSD, orderStats.earnUSD)
      );
    }

    const targetUSD = Math.max(0, safeUSD(adm.targetUSD));
    const bonusPoolIDR = Math.max(0, safeIDR(adm.bonusPoolIDR));
    const sharePct =
      typeof adm.sharePct === 'number' && Number.isFinite(adm.sharePct)
        ? Math.max(0, Math.min(100, safeUSD(adm.sharePct)))
        : defaultAdminShare;

    // Delegate Bonus & Komisi strictly to lib/finance-engine.ts calculateAdminPerformance
    const perf = calculateAdminPerformance({
      pendapatanUsd: revenueUSD,
      targetUsd: targetUSD,
      poolIdr: bonusPoolIDR,
      percentageShare: sharePct / 100,
      fxRate: safeKurs,
      commissionRate: safeRate / 100,
    });

    return {
      ...adm,
      accountIds: accountIdsToAggregate,
      accountNames: accountNamesList,
      accountName:
        accountNamesList.length > 0
          ? accountNamesList.join(', ')
          : matchedAccounts[0]?.name ?? adm.accountName,
      revenueUSD: perf.pendapatanUsd,
      revenueIDR: perf.pendapatanIdr,
      targetUSD: perf.targetUsd,
      bonusPoolIDR,
      sharePct,
      qualified: perf.bonus.eligible,
      bonusQualified: perf.bonus.eligible,
      bonusIDR: perf.bonus.amountIdr,
      bonusBadge: perf.bonus.eligible ? null : perf.bonus.label,
      komisiQualified: perf.komisi.eligible,
      komisiIDR: perf.komisi.amountIdr,
      komisiBadge: perf.komisi.eligible ? null : perf.komisi.label,
      totalTakeHomeIDR: perf.totalTakeHomeIdr,
      statusMessage: perf.bonus.eligible ? 'BONUS CAIR' : perf.bonus.label,
    };
  });

  // 2. Compute Artist revenues, BONUS, and KOMISI via lib/finance-engine.ts
  const artistRows = artistTargets.map((art) => {
    const normName = art.artistName.trim().toLowerCase();
    let attributedUSD = 0;
    let orderCount = 0;

    for (const ord of orderEntries) {
      const uniqueTalents = Array.from(
        new Set(
          [ord.talent1, ord.talent2, ord.talent3]
            .map((t) => (t ?? '').trim().toLowerCase())
            .filter(Boolean)
        )
      );
      const matched =
        Boolean(normName) &&
        uniqueTalents.some(
          (t) => t === normName || normName.includes(t) || t.includes(normName)
        );

      if (matched) {
        orderCount += 1;
        const rowVal = safeUSD(
          safeUSD(ord.realValueUSD) + safeUSD(ord.boostTipUSD)
        );
        const credit =
          uniqueTalents.length > 1
            ? safeUSD(rowVal / uniqueTalents.length)
            : rowVal;
        attributedUSD = safeUSD(attributedUSD + credit);
      }
    }

    const targetUSD = Math.max(0, safeUSD(art.targetUSD));
    const bonusPoolIDR = Math.max(0, safeIDR(art.bonusPoolIDR));
    const sharePct =
      typeof art.sharePct === 'number' && Number.isFinite(art.sharePct)
        ? Math.max(0, Math.min(100, safeUSD(art.sharePct)))
        : defaultArtistShare;

    const perf = calculateAdminPerformance({
      pendapatanUsd: attributedUSD,
      targetUsd: targetUSD,
      poolIdr: bonusPoolIDR,
      percentageShare: sharePct / 100,
      fxRate: safeKurs,
      commissionRate: safeRate / 100,
    });

    return {
      ...art,
      orderCount,
      revenueUSD: perf.pendapatanUsd,
      revenueIDR: perf.pendapatanIdr,
      targetUSD: perf.targetUsd,
      bonusPoolIDR,
      sharePct,
      qualified: perf.bonus.eligible,
      bonusQualified: perf.bonus.eligible,
      bonusIDR: perf.bonus.amountIdr,
      bonusBadge: perf.bonus.eligible ? null : perf.bonus.label,
      komisiQualified: perf.komisi.eligible,
      komisiIDR: perf.komisi.amountIdr,
      komisiBadge: perf.komisi.eligible ? null : perf.komisi.label,
      totalTakeHomeIDR: perf.totalTakeHomeIdr,
      statusMessage: perf.bonus.eligible ? 'BONUS CAIR' : perf.bonus.label,
    };
  });

  return {
    adminRows,
    artistRows,
  };
}

/**
 * Syncs OrderProgressEntry[] and InboxProgressEntry[] into StudioMonthlyRecord
 * so Weekly Report, Monthly Report, Overview, and Leaderboard immediately reflect
 * changes in EARN, BOOST, PARTIAL, and QUEUE.
 */
export function syncOrderAndInboxToStudioRecord(
  record: StudioMonthlyRecord,
  orderEntries: OrderProgressEntry[],
  inboxEntries: InboxProgressEntry[]
): StudioMonthlyRecord {
  const fx = resolveFxRate(record.fxRate);
  const ltkAsEarning = isGravioraLtkEarningScope(record.studioId, record.month);
  const nextAccounts = record.accounts.map((acc) => {
    const accIdLow = acc.id.trim().toLowerCase();
    const accOrders = orderEntries
      .filter((o) => (o.accountId ?? '').trim().toLowerCase() === accIdLow)
      .map((o) => (o.accountId === acc.id ? o : { ...o, accountId: acc.id }));
    const accInboxes = inboxEntries
      .filter((i) => (i.accountId ?? '').trim().toLowerCase() === accIdLow)
      .map((i) => (i.accountId === acc.id ? i : { ...i, accountId: acc.id }));

    const calcWeekUsd = (wk: 1 | 2 | 3 | 4): number => {
      const weekOrders = accOrders.filter(
        (o) =>
          resolveEntryWeekNumber({
            week: o.week,
            orderInDate: o.orderInDate,
          }) === wk
      );
      const weekInboxes = accInboxes.filter(
        (i) =>
          resolveEntryWeekNumber({
            week: i.week,
            date: i.date,
          }) === wk
      );
      if (weekOrders.length === 0 && weekInboxes.length === 0) return 0;
      // Graviora (>= 2026-12): LTK reported as Earning (all LTK orders) in Posisi Kas,
      // Weekly & Monthly Report. Other studios / older periods: Omzet.
      return resolveReportRevenueUsd(
        summarizeAccountOrders(weekOrders, fx, {
          accountId: acc.id,
          accounts: record.accounts,
          inboxEntries: weekInboxes,
        }),
        ltkAsEarning
      );
    };

    const w1 = calcWeekUsd(1);
    const w2 = calcWeekUsd(2);
    const w3 = calcWeekUsd(3);
    const w4 = calcWeekUsd(4);

    const counter = computeAccountOrderCounter(orderEntries, acc.id, {
      accounts: record.accounts,
      inboxEntries,
    });
    const placeOrderCount = accInboxes.filter(
      (i) => i.status === 'Place Order'
    ).length;
    const nonPartialChatCount = accInboxes.filter(
      (i) => i.status !== 'Partial'
    ).length;
    const partialPaymentCount = accInboxes.filter(
      (i) => i.status === 'Partial'
    ).length;

    return {
      ...acc,
      w1,
      w2,
      w3,
      w4,
      nominalIdrOverride: undefined,
      ordersDetail: {
        ...acc.ordersDetail,
        inProgress: counter.wipCount,
        inRevision: counter.revisionCount,
        delivered: counter.doneCount,
        queueCount: counter.queueCount,
        potentialEarnUsd: counter.potentialQueueUSD,
        realEarnUsdOverride: counter.earnUSD,
      },
      last7Days: {
        ...acc.last7Days,
        newChatCount: nonPartialChatCount,
        newOrderCount: placeOrderCount,
        newPaymentCount: partialPaymentCount,
        completedCount: counter.doneCount,
        completedEarnUsd: counter.earnUSD,
        completedTipUsd: counter.boostUSD,
      },
    };
  });

  return {
    ...record,
    accounts: nextAccounts,
  };
}

export function buildDefaultEmptyExpenseGroups(): ExpenseGroup[] {
  return [
    { id: 'grp-tim-inti', title: '1. Tim Inti & Talent', isOpen: true, items: [] },
    { id: 'grp-mentor', title: '2. Pendamping / Mentor', isOpen: true, items: [] },
    { id: 'grp-shu', title: '3. SHU Pendamping / Mentor', isOpen: true, items: [] },
    { id: 'grp-support', title: '4. Support System', isOpen: true, items: [] },
    { id: 'grp-subs', title: '5. Subscription / Langganan', isOpen: true, items: [] },
    { id: 'grp-other', title: '6. Lainnya', isOpen: true, items: [] },
  ];
}

export function buildEmptySingleStudioRecord(
  src: StudioMonthlyRecord | undefined,
  studioId: StudioId,
  month: MonthKey,
  fxRate: number
): StudioMonthlyRecord {
  const accounts: StudioAccount[] = (src?.accounts ?? []).map((acc) => ({
    ...acc,
    w1: 0,
    w2: 0,
    w3: 0,
    w4: 0,
    nominalIdrOverride: undefined,
    payoutStreams: [],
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
    kpiPillars: undefined,
  }));

  const baseGroups =
    src?.expenseGroups && src.expenseGroups.length > 0
      ? src.expenseGroups.map((grp) => ({
          ...grp,
          isOpen: true,
          items: [],
        }))
      : buildDefaultEmptyExpenseGroups();

  return {
    studioId,
    coordinator: src?.coordinator ?? STUDIO_COORDINATORS[studioId] ?? '-',
    month,
    fxRate: resolveFxRate(fxRate),
    updatedAt: '',
    equity: {
      aset_tertahan: 0,
      kas_bank: 0,
      dana_pengaman: 0,
      piutang: 0,
      hutang: 0,
    },
    attachments: {
      kas_bank: null,
      aset_tertahan: null,
      pengamanan_aset: null,
    },
    expenseGroups: baseGroups,
    accounts,
    notes: [],
  };
}

export function buildEmptyStudioRecordsForMonth(
  template: Record<StudioId, StudioMonthlyRecord>,
  month: MonthKey
): Record<StudioId, StudioMonthlyRecord> {
  const out = {} as Record<StudioId, StudioMonthlyRecord>;
  for (const studioId of STUDIO_LIST) {
    const src = template[studioId];
    out[studioId] = buildEmptySingleStudioRecord(
      src,
      studioId,
      month,
      src?.fxRate ?? DEFAULT_FX_RATE
    );
  }
  return out;
}

let lastHydratedDbAccounts: DbAccountRow[] = [];
let lastHydratedDbUsers: ViewerProfile[] = [];

function resolveDbAccountPic(
  dbAcc: DbAccountRow,
  usersSource: readonly ViewerProfile[]
): { adminName: string; picUserId: string | null } {
  const accIdLow = (dbAcc.id ?? '').trim().toLowerCase();
  const accNameLow = normalizeAccountLookupKey(dbAcc.name);
  const matchedUser = usersSource.find((u) =>
    (u.assignedAccounts ?? []).some((assigned) => {
      const assignedLow = String(assigned ?? '').trim().toLowerCase();
      if (!assignedLow) return false;
      return (
        (accIdLow && assignedLow === accIdLow) ||
        (accNameLow && normalizeAccountLookupKey(assigned) === accNameLow)
      );
    })
  );
  if (matchedUser) {
    return {
      adminName: matchedUser.name,
      picUserId: matchedUser.dbUserId ?? matchedUser.id,
    };
  }
  return {
    adminName: 'Belum ditugaskan',
    picUserId: null,
  };
}

function hydrateLiveAccountsIntoMonthBucketMap(
  monthRecords: Record<StudioId, StudioMonthlyRecord>,
  dbAccounts: DbAccountRow[] = lastHydratedDbAccounts,
  dbUsers: ViewerProfile[] = lastHydratedDbUsers
): Record<StudioId, StudioMonthlyRecord> {
  if (dbAccounts.length === 0) return monthRecords;
  const usersSource =
    dbUsers.length > 0
      ? dbUsers
      : liveMetaCache.dbUsers;
  let changedAny = false;
  const nextMonthRec = { ...monthRecords };

  for (const stId of STUDIO_LIST) {
    const slug = STUDIO_ID_TO_SLUG[stId];
    const matchingDbAccs = dbAccounts.filter(
      (a) => normalizeDbStudioIdToSlug(a.studio_id) === slug
    );
    if (matchingDbAccs.length === 0) continue;

    const existingRec = nextMonthRec[stId];
    if (!existingRec) continue;

    const existingById = new Map<string, StudioAccount>();
    const existingByCleanName = new Map<string, StudioAccount>();
    for (const acc of existingRec.accounts) {
      existingById.set(acc.id.trim().toLowerCase(), acc);
      const cleanNameKey = normalizeAccountLookupKey(acc.name);
      if (cleanNameKey && !existingByCleanName.has(cleanNameKey)) {
        existingByCleanName.set(cleanNameKey, acc);
      }
    }

    const existingAccountCount = existingRec.accounts.length;
    if (
      existingAccountCount === matchingDbAccs.length &&
      matchingDbAccs.every((dbAcc) => {
        const byId = existingById.get(dbAcc.id.trim().toLowerCase());
        const byName = existingByCleanName.get(
          normalizeAccountLookupKey(dbAcc.name)
        );
        return Boolean(byId || byName);
      })
    ) {
      continue;
    }

    changedAny = true;
    const liveAccounts: StudioAccount[] = matchingDbAccs.map((dbAcc) => {
      const matched =
        existingById.get(dbAcc.id.trim().toLowerCase()) ??
        existingByCleanName.get(normalizeAccountLookupKey(dbAcc.name));
      const pic = resolveDbAccountPic(dbAcc, usersSource);
      const validStatus = (
        ['Active', 'Development', 'Suspended', 'Migrated'].includes(
          dbAcc.status
        )
          ? dbAcc.status
          : 'Active'
      ) as StudioAccount['status'];
      if (matched) {
        return {
          ...matched,
          id: dbAcc.id,
          name: dbAcc.name,
          platform: dbAcc.platform,
          adminName: pic.adminName,
          picUserId: pic.picUserId,
          status: validStatus,
        };
      }
      return buildBlankStudioAccount({
        id: dbAcc.id,
        name: dbAcc.name,
        platform: dbAcc.platform,
        adminName: pic.adminName,
        picUserId: pic.picUserId,
        status: validStatus,
      });
    });

    nextMonthRec[stId] = {
      ...existingRec,
      accounts: liveAccounts,
    };
  }

  return changedAny ? nextMonthRec : monthRecords;
}

export function ensureMonthRecordsBucket(
  records: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>>,
  month: MonthKey,
  fxRate: number = DEFAULT_FX_RATE
): Record<StudioId, StudioMonthlyRecord> {
  const existing = records?.[month];
  const fallbackTemplate = records?.['Oktober 2026'];
  let needsFill = !existing;
  if (!needsFill && existing) {
    for (const studioId of STUDIO_LIST) {
      if (!existing[studioId]) {
        needsFill = true;
        break;
      }
    }
  }
  if (!needsFill && existing) {
    return lastHydratedDbAccounts.length > 0 && month !== 'Oktober 2026'
      ? hydrateLiveAccountsIntoMonthBucketMap(existing)
      : existing;
  }
  const out = { ...(existing ?? {}) } as Record<StudioId, StudioMonthlyRecord>;
  for (const studioId of STUDIO_LIST) {
    if (!out[studioId]) {
      out[studioId] = buildEmptySingleStudioRecord(
        fallbackTemplate?.[studioId],
        studioId,
        month,
        fxRate
      );
    }
  }
  return lastHydratedDbAccounts.length > 0 && month !== 'Oktober 2026'
    ? hydrateLiveAccountsIntoMonthBucketMap(out)
    : out;
}

export function getSafeStudioMonthlyRecord(
  store: Pick<WorkspaceStoreState, 'records' | 'fxRate'>,
  month: MonthKey,
  studioId: StudioId
): StudioMonthlyRecord {
  const exact = store.records?.[month]?.[studioId];
  if (exact) return exact;
  const fallbackTemplate = store.records?.['Oktober 2026']?.[studioId];
  const emptyRec = buildEmptySingleStudioRecord(
    fallbackTemplate,
    studioId,
    month,
    store.fxRate
  );
  if (lastHydratedDbAccounts.length > 0 && month !== 'Oktober 2026') {
    const hydratedMap = hydrateLiveAccountsIntoMonthBucketMap({
      [studioId]: emptyRec,
    } as Record<StudioId, StudioMonthlyRecord>);
    return hydratedMap[studioId] ?? emptyRec;
  }
  return emptyRec;
}

export function buildSeedRenstraProfiles(): Record<StudioId, StudioRenstraProfile> {
  return createEmptyRenstraByStudioMap();
}

export function buildSeedStudioProfiles(): Record<string, StudioAdminProfile> {
  const out: Record<string, StudioAdminProfile> = {};
  for (const studioId of STUDIO_LIST) {
    const roster = STUDIO_ROSTERS[studioId];
    out[studioId] = {
      id: studioId,
      slug: STUDIO_ID_TO_SLUG[studioId],
      name: studioId,
      unitType: STUDIO_UNIT_TYPES[studioId] ?? 'studio',
      coordinator: STUDIO_COORDINATORS[studioId] ?? roster?.koordinator?.[0] ?? '-',
      niche: roster?.niche ?? '',
      activeMarkets: [...(roster?.activeMarkets ?? ['VGen'])],
      status: 'Aktif',
      logoUrl: roster?.logoUrl ?? STUDIO_LOGO_URLS[studioId],
    };
  }
  return out;
}

function buildEmptyMonthBucket(month: MonthKey): Record<StudioId, StudioMonthlyRecord> {
  const out = {} as Record<StudioId, StudioMonthlyRecord>;
  for (const studioId of STUDIO_LIST) {
    out[studioId] = buildEmptySingleStudioRecord(
      undefined,
      studioId,
      month,
      DEFAULT_FX_RATE
    );
  }
  return out;
}

export function buildDefaultWorkspaceStore(): WorkspaceStoreState {
  const equityItemsByStudio = createEmptyStudioArrayMap<StudioEquityItem>();
  const dailySheetEntries = createEmptyStudioArrayMap<DailySheetEntry>();
  const inboxEntries = createEmptyStudioArrayMap<InboxProgressEntry>();
  const orderEntries = createEmptyStudioArrayMap<OrderProgressEntry>();
  const outsourceEntries = createEmptyStudioArrayMap<OutsourceEntry>();

  return {
    version: STORE_VERSION,
    activeStudioId: 'synestra',
    activeStudio: 'Synestra',
    currentViewer: isSupabaseConfigured()
      ? INITIAL_LOADING_VIEWER
      : VIEWER_PRESETS[0],
    povPreviewReturnViewerId: null,
    activeMonth: 'November 2026',
    activeWeek: 'w1',
    fxRate: DEFAULT_FX_RATE,
    fxChannels: {
      bca: 17000,
      paypal: 16680,
      stripe: 16910,
    },
    records: {
      'Oktober 2026': buildEmptyMonthBucket('Oktober 2026'),
      'September 2026': buildEmptyMonthBucket('September 2026'),
      'Agustus 2026': buildEmptyMonthBucket('Agustus 2026'),
      'Juli 2026': buildEmptyMonthBucket('Juli 2026'),
      'November 2026': buildEmptyMonthBucket('November 2026'),
    },
    equityItemsByStudio,
    dailySheetEntries,
    inboxEntries,
    orderEntries,
    outsourceEntries,
    freelancers: buildSeedFreelancers(),
    freelanceGroups: [],
    adminPerformance: buildSeedAdminPerformance(),
    artistPerformance: buildSeedArtistPerformance(),
    overtimeEntries: buildSeedOvertimeEntries(),
    householdExpenses: buildSeedHouseholdExpenses(),
    householdBudgetsIDR: buildSeedHouseholdBudgets(),
    householdAttachments: buildSeedHouseholdAttachments(),
    householdNotes: buildSeedHouseholdNotes(),
    hrMembers: buildSeedHrMembers(),
    cpmByStudio: {
      Synestra: 0,
      Imajiro: 0,
      Clove: 0,
      Graviora: 0,
    },
    monthlyTargetUSDByStudio: {
      Synestra: 0,
      Imajiro: 0,
      Clove: 0,
      Graviora: 0,
    },
    customMarketsByStudio: {
      Synestra: [],
      Imajiro: [],
      Clove: [],
      Graviora: [],
    },
    renstraByStudio: createEmptyRenstraByStudioMap(),
    renstraByPeriod: {},
    manifestSubmissions: buildSeedManifestSubmissions(),
    simulateDate1ManifestLock: false,
    sopBlocks: buildSeedSopBlocks(),
    studioProfiles: buildSeedStudioProfiles(),
    userAccessOverrides: {},
    customUsers: [],
    personAvatarsByKey: { ...DEFAULT_PERSON_AVATARS },
    studioAdmins: [],
    lastLedgerSyncAt: '',
  };
}

export interface SyncStatusState {
  syncStatus: SyncStatus;
  lastSavedWib: string | null;
  syncError: string | null;
}

export interface LiveSyncMetaState {
  monthlyPeriods: DbMonthlyPeriodRow[];
  activePeriodKey: string;
  renstraEarlyOpenPeriodKey: string | null;
  monthlySnapshots: Record<string, DbMonthlySnapshotRow[]>;
  dbCurrentUser: DbUserRow | null;
  dbUsers: ViewerProfile[];
  liveHydrated: boolean;
  liveStudiosLoaded: boolean;
  loadedPeriodKeys: string[];
  isAuthHydrated: boolean;
  moduleVisibility: ModuleVisibilityConfig;
  moduleVisibilityMigrationPending: boolean;
  maintenanceMode: MaintenanceModeConfig;
}

export interface FailClosedInitialAuthState {
  isAuthHydrated: false;
  activeViewer: null;
  activeStudioId: '';
}

/**
 * Canonical fail-closed initial auth state BEFORE `/api/auth/me` resolves.
 * NEVER defaults to Tier 1 or an unauthorized unit.
 */
export function createFailClosedInitialAuthState(): FailClosedInitialAuthState {
  return {
    isAuthHydrated: false,
    activeViewer: null,
    activeStudioId: '',
  };
}

/**
 * Clamps any cached/requested studio slug strictly to the authenticated viewer's allowed studios.
 * Returns `''` when viewer is null or has no allowed studios.
 */
export function resolveClampedStudioForViewer(
  viewer: ViewerProfile | null,
  cachedStudioId?: string | null,
  studioProfiles?: StudioStatusSource
): StudioScopeSlug | '' {
  if (!viewer) return '';
  const rawAllowedScopes = getViewerAllowedStudioScopes(viewer);
  if (rawAllowedScopes.length === 0) return '';
  const activeScopes = studioProfiles
    ? filterActiveStudios(rawAllowedScopes, studioProfiles)
    : rawAllowedScopes;
  const allowedScopes = activeScopes.length > 0 ? activeScopes : rawAllowedScopes;
  if (cachedStudioId && cachedStudioId.trim()) {
    const normalized = resolveStudioSlug(cachedStudioId);
    if (
      normalized &&
      canViewerAccessStudio(viewer, normalized) &&
      (!studioProfiles ||
        !isStudioArchived(normalized, studioProfiles) ||
        activeScopes.length === 0)
    ) {
      return normalized;
    }
  }
  return allowedScopes[0];
}

let defaultStoreSingleton: WorkspaceStoreState | null = null;
let memoryCache: WorkspaceStoreState | null = null;
let persistTimeoutId: ReturnType<typeof setTimeout> | null = null;
let pendingRollbackBaseline: WorkspaceStoreState | null = null;
let pendingSyncPeriodKey: string | null = null;
let activeFlushPromise: Promise<void> | null = null;
let activePeriodSwitchSeq = 0;
let windowFlushListenersRegistered = false;
let hydrationStarted = false;
let adminRosterLoaded = false;
const loadedCorePeriods = new Set<string>();
const loadedPeriodModules = new Set<string>();
const corePeriodLoadedAt = new Map<string, number>();
const moduleLoadedAt = new Map<string, number>();
export const PERIOD_CACHE_TTL_MS = 120_000;

export function isPeriodCacheFresh(
  loadedAtMs: number | undefined,
  nowMs: number = Date.now(),
  ttlMs: number = PERIOD_CACHE_TTL_MS
): boolean {
  if (typeof loadedAtMs !== 'number' || !Number.isFinite(loadedAtMs)) {
    return false;
  }
  return nowMs - loadedAtMs < ttlMs;
}

export function shouldApplyPostAwaitServerPayload(params: {
  seqBefore: number;
  seqAfter: number;
  periodBefore: string;
  periodAfter: string;
  switchSeqBefore: number;
  switchSeqAfter: number;
  hasPendingRollback: boolean;
  hasDirtiedSlice?: boolean;
  ignorePeriodMatch?: boolean;
}): boolean {
  if (params.hasPendingRollback) return false;
  if (params.seqAfter !== params.seqBefore) return false;
  if (params.hasDirtiedSlice) return false;
  if (!params.ignorePeriodMatch) {
    if (params.switchSeqAfter !== params.switchSeqBefore) return false;
    if (params.periodAfter !== params.periodBefore) return false;
  }
  return true;
}

function isCorePeriodCacheValid(periodKey: string): boolean {
  return (
    loadedCorePeriods.has(periodKey) &&
    isPeriodCacheFresh(corePeriodLoadedAt.get(periodKey))
  );
}

function isModuleCacheValid(cacheKey: string): boolean {
  return (
    loadedPeriodModules.has(cacheKey) &&
    isPeriodCacheFresh(moduleLoadedAt.get(cacheKey))
  );
}

function markCorePeriodLoaded(periodKey: string): void {
  loadedCorePeriods.add(periodKey);
  corePeriodLoadedAt.set(periodKey, Date.now());
}

function markModuleLoaded(cacheKey: string): void {
  loadedPeriodModules.add(cacheKey);
  moduleLoadedAt.set(cacheKey, Date.now());
}
let inFlightHydrationPromise: Promise<void> | null = null;
let inFlightPhase1Promise: Promise<void> | null = null;
let legacyStoragePurged = false;
const inFlightCorePeriodLoads = new Map<string, Promise<void>>();
const inFlightModuleLoads = new Map<string, Promise<void>>();
const hydratedStudioExtrasByKey = new Map<
  string,
  { extras?: StudioExtrasPayload | null; customPlatforms?: string[] }
>();
const knownDbStudioIds = new Set<string>();
const knownDbAccountIds = new Set<string>();
const equityByPeriodCache = new Map<
  string,
  Record<StudioId, StudioEquityItem[]>
>();
const dailyByPeriodCache = new Map<
  string,
  {
    inboxEntries: Record<StudioId, InboxProgressEntry[]>;
    orderEntries: Record<StudioId, OrderProgressEntry[]>;
    outsourceEntries: Record<StudioId, OutsourceEntry[]>;
  }
>();
const corePeriodCache = new Map<
  string,
  Record<StudioId, StudioMonthlyRecord>
>();
const renstraByPeriodCache = new Map<
  string,
  Record<StudioId, StudioRenstraProfile>
>();

/**
 * Surfaces external module (e.g. Rumah Usaha) sync/delete failures into the
 * global dashboard sync indicator & toast pill.
 */
export function reportWorkspaceSyncError(err: unknown): void {
  updateSyncMeta({
    syncStatus: 'error',
    syncError: formatSupabaseErrorMessage(err),
  });
}

function getMonthKeyForPeriodKey(
  periodKey: string,
  fallbackMonth: MonthKey
): MonthKey {
  const cleanKey = (periodKey ?? '').trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanKey)) {
    return periodKeyToMonthLabel(cleanKey) as MonthKey;
  }
  const labelForPeriod = periodKeyToMonthLabel(cleanKey) as MonthKey;
  return labelForPeriod || fallbackMonth;
}

/**
 * Diffs baseline -> current state and queues explicit DB UUIDs for removed rows
 * across `inbox_entries`, `order_entries`, `outsource_projects`, `ff_items`, and `equity_records`.
 */
export function collectDeletedRowIdsFromStateDiff(
  baseline: WorkspaceStoreState,
  current: WorkspaceStoreState,
  explicitPeriodKey?: string
): void {
  const periodKey =
    explicitPeriodKey ||
    liveMetaCache.activePeriodKey ||
    monthLabelToPeriodKey(current.activeMonth);
  const monthKey = getMonthKeyForPeriodKey(periodKey, current.activeMonth);

  const isTier4Viewer = getViewerTier(current.currentViewer) === 4;
  const tier4AssignedAccounts = current.currentViewer.assignedAccounts ?? [];
  const actorUserId =
    liveMetaCache.dbCurrentUser?.id ??
    (current.currentViewer.dbUserId &&
    isUuidString(current.currentViewer.dbUserId)
      ? current.currentViewer.dbUserId
      : null);

  for (const studioId of STUDIO_LIST) {
    const slug = STUDIO_ID_TO_SLUG[studioId];
    const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);
    const studioAccountsForDiff =
      current.records[monthKey]?.[studioId]?.accounts ??
      baseline.records[monthKey]?.[studioId]?.accounts ??
      [];
    const tier4Matcher = buildNormalizedAssignedAccountMatcher(
      tier4AssignedAccounts,
      studioAccountsForDiff
    );

    // 1. Inbox entries
    const prevInbox = baseline.inboxEntries[studioId] ?? [];
    const nextInbox = current.inboxEntries[studioId] ?? [];
    if (baseline.inboxEntries[studioId] !== current.inboxEntries[studioId]) {
      const nextInboxIds = new Set(nextInbox.map((r) => r.id));
      const deletedInboxDbIds = prevInbox
        .filter(
          (r) =>
            !nextInboxIds.has(r.id) &&
            (!isTier4Viewer || tier4Matcher.matchesAccountId(r.accountId))
        )
        .map((r) =>
          resolveDbRowUuid(r.id, `inb-${periodKey}-${dbStudioId}-${r.id}`)
        );
      queueDeletedRowIds(periodKey, 'inbox_entries', deletedInboxDbIds);
    }

    // 2. Order entries
    const prevOrders = baseline.orderEntries[studioId] ?? [];
    const nextOrders = current.orderEntries[studioId] ?? [];
    if (baseline.orderEntries[studioId] !== current.orderEntries[studioId]) {
      const nextOrderIds = new Set(nextOrders.map((r) => r.id));
      const deletedOrderDbIds = prevOrders
        .filter(
          (r) =>
            !nextOrderIds.has(r.id) &&
            (!isTier4Viewer || tier4Matcher.matchesAccountId(r.accountId))
        )
        .map((r) =>
          resolveDbRowUuid(r.id, `ord-${periodKey}-${dbStudioId}-${r.id}`)
        );
      queueDeletedRowIds(periodKey, 'order_entries', deletedOrderDbIds);
    }

    // 3. Outsource projects (Tier 4 strictly filtered to owned accounts)
    const prevOut = filterOutsourceEntriesForTier4Sync(
      baseline.outsourceEntries[studioId] ?? [],
      {
        isTier4Admin: isTier4Viewer,
        allowedAccountIds: tier4AssignedAccounts,
        studioAccounts: studioAccountsForDiff,
        actorUserId,
      }
    );
    const nextOut = filterOutsourceEntriesForTier4Sync(
      current.outsourceEntries[studioId] ?? [],
      {
        isTier4Admin: isTier4Viewer,
        allowedAccountIds: tier4AssignedAccounts,
        studioAccounts: studioAccountsForDiff,
        actorUserId,
      }
    );
    if (
      baseline.outsourceEntries[studioId] !== current.outsourceEntries[studioId]
    ) {
      const nextOutIds = new Set(nextOut.map((r) => r.id));
      const deletedOutDbIds = prevOut
        .filter((r) => !nextOutIds.has(r.id))
        .map((r) =>
          resolveDbRowUuid(r.id, `out-${periodKey}-${dbStudioId}-${r.id}`)
        );
      queueDeletedRowIds(periodKey, 'outsource_projects', deletedOutDbIds);
    }

    // 4. Equity records
    const prevEq = baseline.equityItemsByStudio[studioId] ?? [];
    const nextEq = current.equityItemsByStudio[studioId] ?? [];
    if (
      baseline.equityItemsByStudio[studioId] !==
      current.equityItemsByStudio[studioId]
    ) {
      const nextEqIds = new Set(nextEq.map((it) => it.id));
      const deletedEqDbIds = prevEq
        .filter((it) => !nextEqIds.has(it.id))
        .map((it) =>
          resolveDbRowUuid(it.id, `eq-${periodKey}-${dbStudioId}-${it.id}`)
        );
      queueDeletedRowIds(periodKey, 'equity_records', deletedEqDbIds);
    }

    // 5. Financial Forecasting expense items
    const prevRec = baseline.records[monthKey]?.[studioId];
    const nextRec = current.records[monthKey]?.[studioId];
    if (
      prevRec &&
      nextRec &&
      prevRec.expenseGroups !== nextRec.expenseGroups
    ) {
      const nextFfKeys = new Set<string>();
      for (const grp of nextRec.expenseGroups) {
        for (const item of grp.items) {
          nextFfKeys.add(`${grp.id}::${item.id}`);
          nextFfKeys.add(item.id);
        }
      }
      const deletedFfDbIds: string[] = [];
      for (const grp of prevRec.expenseGroups) {
        for (const item of grp.items) {
          if (
            !nextFfKeys.has(`${grp.id}::${item.id}`) &&
            !nextFfKeys.has(item.id)
          ) {
            deletedFfDbIds.push(
              resolveDbRowUuid(
                item.id,
                `ff-${periodKey}-${dbStudioId}-${slugifyFFCategoryId(grp.title)}-${item.id}`
              )
            );
          }
        }
      }
      queueDeletedRowIds(periodKey, 'ff_items', deletedFfDbIds);
    }
  }
}

function createEmptyStudioArrayMap<T>(): Record<StudioId, T[]> {
  const out = {} as Record<StudioId, T[]>;
  for (const stId of STUDIO_LIST) {
    out[stId] = [];
  }
  return out;
}

export function createEmptyRenstraByStudioMap(): Record<
  StudioId,
  StudioRenstraProfile
> {
  const out = {} as Record<StudioId, StudioRenstraProfile>;
  for (const stId of STUDIO_LIST) {
    out[stId] = {
      monthlyGoal: '',
      actionPlan: [],
      strategicNotes: [],
      boardColumns: undefined,
    };
  }
  return out;
}

function registerWindowFlushListeners() {
  if (typeof window === 'undefined' || windowFlushListenersRegistered) return;
  windowFlushListenersRegistered = true;

  const triggerFlush = () => {
    void flushPendingSupabaseSync();
  };
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      triggerFlush();
    }
  };
  window.addEventListener('pagehide', triggerFlush);
  window.addEventListener('beforeunload', triggerFlush);
  document.addEventListener('visibilitychange', handleVisibilityChange);
}

let syncMetaCache: SyncStatusState = {
  syncStatus: 'idle',
  lastSavedWib: null,
  syncError: null,
};

let liveMetaCache: LiveSyncMetaState = {
  monthlyPeriods: DEFAULT_MONTHLY_PERIODS,
  activePeriodKey: '2026-11',
  renstraEarlyOpenPeriodKey: null,
  monthlySnapshots: {},
  dbCurrentUser: null,
  dbUsers: [],
  liveHydrated: false,
  liveStudiosLoaded: false,
  loadedPeriodKeys: [],
  isAuthHydrated: false,
  moduleVisibility: { ...DEFAULT_MODULE_VISIBILITY },
  moduleVisibilityMigrationPending: false,
  maintenanceMode: { ...DEFAULT_MAINTENANCE_MODE },
};

/**
 * Resets in-memory auth hydration & clears any cached studio keys on sign-out / fresh login
 * so the next user session always starts strictly fail-closed.
 */
export function resetWorkspaceAuthForSignOut(): void {
  hydrationStarted = false;
  inFlightHydrationPromise = null;
  inFlightPhase1Promise = null;
  inFlightCorePeriodLoads.clear();
  inFlightModuleLoads.clear();
  hydratedStudioExtrasByKey.clear();
  adminRosterLoaded = false;
  userSelectedPeriodExplicitly = false;
  memoryCache = null;
  loadedCorePeriods.clear();
  loadedPeriodModules.clear();
  corePeriodLoadedAt.clear();
  moduleLoadedAt.clear();
  corePeriodCache.clear();
  equityByPeriodCache.clear();
  dailyByPeriodCache.clear();
  renstraByPeriodCache.clear();
  hydratedWeeklyRowIdByKey.clear();
  hydratedRenstraRowIdByKey.clear();
  hydratedRenstraTargetUsdByKey.clear();
  lastHydratedDbAccounts = [];
  lastHydratedDbUsers = [];
  storeMutationSeq = 0;
  lastMutationSeqBySlice.clear();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem('sw_active_studio');
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors in private browsing
    }
  }
  updateLiveMeta({
    dbCurrentUser: null,
    dbUsers: [],
    renstraEarlyOpenPeriodKey: null,
    liveHydrated: false,
    liveStudiosLoaded: false,
    loadedPeriodKeys: [],
    isAuthHydrated: false,
  });
}

let userSelectedPeriodExplicitly = false;
const hydratedWeeklyRowIdByKey = new Map<string, string>();
const hydratedRenstraRowIdByKey = new Map<string, string>();
const hydratedRenstraTargetUsdByKey = new Map<string, number>();
let storeMutationSeq = 0;
const lastMutationSeqBySlice = new Map<string, number>();

const storeListeners = new Set<(state: WorkspaceStoreState) => void>();
const liveMetaListeners = new Set<(meta: LiveSyncMetaState) => void>();
const syncMetaListeners = new Set<(meta: SyncStatusState) => void>();

function notifyStoreListeners(state: WorkspaceStoreState) {
  for (const listener of Array.from(storeListeners)) {
    listener(state);
  }
}

export function subscribeWorkspaceStore(
  listener: (state: WorkspaceStoreState) => void
): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function updateSyncMeta(
  patch: Partial<SyncStatusState> | ((prev: SyncStatusState) => SyncStatusState)
) {
  syncMetaCache =
    typeof patch === 'function'
      ? patch(syncMetaCache)
      : { ...syncMetaCache, ...patch };
  for (const listener of Array.from(syncMetaListeners)) {
    listener(syncMetaCache);
  }
}

function updateLiveMeta(
  patch:
    | Partial<LiveSyncMetaState>
    | ((prev: LiveSyncMetaState) => LiveSyncMetaState)
) {
  liveMetaCache =
    typeof patch === 'function'
      ? patch(liveMetaCache)
      : { ...liveMetaCache, ...patch };
  for (const listener of Array.from(liveMetaListeners)) {
    listener(liveMetaCache);
  }
}

/**
 * Isolated sync status hook — subscribed ONLY by the topbar indicator pill
 * so Syncing/Saved state changes NEVER trigger full-page table/chart re-renders.
 */
export function useWorkspaceSyncStatus() {
  const [syncMeta, setSyncMeta] = useState<SyncStatusState>(() => syncMetaCache);

  useEffect(() => {
    setSyncMeta(syncMetaCache);
    const onSync = (next: SyncStatusState) => setSyncMeta(next);
    syncMetaListeners.add(onSync);
    return () => {
      syncMetaListeners.delete(onSync);
    };
  }, []);

  const clearSyncError = useCallback(() => {
    updateSyncMeta({
      syncError: null,
      syncStatus: syncMetaCache.lastSavedWib ? 'saved' : 'idle',
    });
  }, []);

  return {
    syncStatus: syncMeta.syncStatus,
    lastSavedWib: syncMeta.lastSavedWib,
    syncError: syncMeta.syncError,
    clearSyncError,
  };
}

function getDefaultWorkspaceStore(): WorkspaceStoreState {
  if (!defaultStoreSingleton) {
    defaultStoreSingleton = buildDefaultWorkspaceStore();
  }
  return defaultStoreSingleton;
}

function dbUserToViewerProfile(row: DbUserRow): ViewerProfile {
  const tier = (
    [1, 2, 3, 4].includes(Number(row.tier)) ? Number(row.tier) : 4
  ) as ViewerTier;

  const mapStudioSlugs = (ids: string[] | null | undefined): StudioScopeSlug[] =>
    Array.from(
      new Set(
        (ids ?? [])
          .map((id) => normalizeDbStudioIdToSlug(id))
          .filter((slug): slug is StudioScopeSlug =>
            STUDIO_SLUG_LIST.includes(slug as StudioSlug)
          )
      )
    );

  const studioSlugs =
    tier === 1 ? [...STUDIO_SLUG_LIST] : mapStudioSlugs(row.studio_ids);
  const financeSlugs = mapStudioSlugs(row.finance_studio_ids);
  const householdAccess: RumahUsahaUnitId[] =
    tier === 1
      ? ['santer']
      : normalizeHouseholdAccess(row.household_access);

  const inferRoleFromLabel = (label: string, t: ViewerTier): ViewerRole => {
    const low = (label ?? '').toLowerCase();
    if (t === 1) {
      if (low.includes('owner')) return 'Owner';
      return 'Super Admin';
    }
    if (t === 2 || low.includes('kepala unit')) return 'Kepala Unit';
    if (low.includes('manajemen')) return 'Manajemen';
    if (low.includes('finance') || low.includes('keuangan')) return 'Finance';
    if (low.includes('secondline')) return 'Secondline';
    if (low.includes('koordinator') || low.includes('pm')) return 'Koordinator';
    if (low.includes('talent')) return 'Talent';
    if (t === 3) return 'Koordinator';
    return 'Admin';
  };

  const baseRole = inferRoleFromLabel(row.role_label, tier);
  const roles: ViewerRole[] =
    financeSlugs.length > 0 && baseRole === 'Admin'
      ? ['Admin', 'Finance']
      : [baseRole];

  return {
    id: row.id,
    dbUserId: row.id,
    name: row.full_name,
    email: row.email.toLowerCase(),
    role: baseRole,
    roles,
    displayRole: row.role_label || baseRole,
    title: row.role_label || baseRole,
    division: row.division || '',
    label: `${row.full_name} — ${row.role_label || baseRole}`,
    // Dedicated Finance PICs (studio_ids = []) retain [] cleanly so zero operational studio badge is shown!
    allowedStudios: studioSlugs,
    financeStudios: financeSlugs,
    householdAccess,
    assignedAccounts: Array.isArray(row.assigned_account_ids)
      ? row.assigned_account_ids
      : [],
    isCustomTier: tier,
    status: row.is_active ? 'Active' : 'Inactive',
    avatarUrl: row.avatar_url ?? undefined,
  };
}

function isBusinessDataMutation(
  prev: WorkspaceStoreState,
  next: WorkspaceStoreState
): boolean {
  return (
    prev.records !== next.records ||
    prev.equityItemsByStudio !== next.equityItemsByStudio ||
    prev.dailySheetEntries !== next.dailySheetEntries ||
    prev.inboxEntries !== next.inboxEntries ||
    prev.orderEntries !== next.orderEntries ||
    prev.outsourceEntries !== next.outsourceEntries ||
    prev.householdExpenses !== next.householdExpenses ||
    prev.manifestSubmissions !== next.manifestSubmissions ||
    prev.renstraByStudio !== next.renstraByStudio ||
    prev.sopBlocks !== next.sopBlocks ||
    prev.studioProfiles !== next.studioProfiles ||
    prev.fxRate !== next.fxRate
  );
}

function getActivePeriodRow(): DbMonthlyPeriodRow | undefined {
  return liveMetaCache.monthlyPeriods.find(
    (p) => p.period_key === liveMetaCache.activePeriodKey
  );
}

export function isRenstraEarlyOnlyPeriod(
  periodKey: string,
  periods: readonly Pick<DbMonthlyPeriodRow, 'period_key' | 'status'>[],
  renstraEarlyOpenPeriodKey: string | null | undefined
): boolean {
  const clean = (periodKey ?? '').trim();
  const early = (renstraEarlyOpenPeriodKey ?? '').trim();
  if (!clean || !early) return false;
  return (
    clean === early &&
    !(periods ?? []).some((p) => (p.period_key ?? '').trim() === clean)
  );
}

export function setRenstraEarlyOpenPeriodKeyForTest(
  periodKey: string | null
): void {
  updateLiveMeta({ renstraEarlyOpenPeriodKey: periodKey });
}

export async function flushDiffToSupabase(
  baseline: WorkspaceStoreState,
  current: WorkspaceStoreState,
  explicitPeriodKey?: string,
  supabaseOverride?: SupabaseClientLike
): Promise<void> {
  if (!supabaseOverride && !isSupabaseConfigured()) {
    updateSyncMeta({
      syncStatus: 'saved',
      lastSavedWib: formatNowWibHHmm(),
      syncError: null,
    });
    return;
  }

  const supabase =
    supabaseOverride ?? (createClient() as unknown as SupabaseClientLike);
  const periodKey = explicitPeriodKey || monthLabelToPeriodKey(current.activeMonth);
  const monthKey: MonthKey = getMonthKeyForPeriodKey(
    periodKey,
    current.activeMonth
  );
  const fxRate = resolveFxRate(current.fxRate);
  const isEarlyRenstraOnly = isRenstraEarlyOnlyPeriod(
    periodKey,
    liveMetaCache.monthlyPeriods,
    liveMetaCache.renstraEarlyOpenPeriodKey
  );

  // Defense-in-depth: capture any deleted row IDs between baseline and current
  if (!isEarlyRenstraOnly) {
    collectDeletedRowIdsFromStateDiff(baseline, current, periodKey);
  }

  const weeklyUpserts: Array<Record<string, unknown>> = [];
  const ffUpserts: Array<Record<string, unknown>> = [];
  const equityUpserts: Array<Record<string, unknown>> = [];
  const inboxUpserts: Array<Record<string, unknown>> = [];
  const orderUpserts: Array<Record<string, unknown>> = [];
  const outsourceUpserts: Array<Record<string, unknown>> = [];
  const renstraUpserts: Array<Record<string, unknown>> = [];

  const isTier4Viewer = getViewerTier(current.currentViewer) === 4;
  const tier4AssignedAccounts = current.currentViewer.assignedAccounts ?? [];
  const actorUserId =
    liveMetaCache.dbCurrentUser?.id ??
    (current.currentViewer.dbUserId &&
    isUuidString(current.currentViewer.dbUserId)
      ? current.currentViewer.dbUserId
      : null);

  for (const studioId of STUDIO_LIST) {
    const slug = STUDIO_ID_TO_SLUG[studioId];
    const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);

    const prevRec = baseline.records[monthKey]?.[studioId];
    const nextRec = current.records[monthKey]?.[studioId];
    const studioAccountsForTier4 = nextRec?.accounts ?? prevRec?.accounts ?? [];
    const tier4Matcher = buildNormalizedAssignedAccountMatcher(
      tier4AssignedAccounts,
      studioAccountsForTier4
    );
    const prevOrders = baseline.orderEntries[studioId];
    const nextOrders = current.orderEntries[studioId];
    const prevInbox = baseline.inboxEntries[studioId];
    const nextInbox = current.inboxEntries[studioId];

    // Early-open period guard: persist STRICTLY renstra_items only (block all Daily/Weekly/FF/Equity/Outsource writes)
    if (!isEarlyRenstraOnly) {
      // 1. Weekly reports (always upsert when accounts or order/inbox entries changed, including explicit 0s)
    if (
      nextRec &&
      ((prevRec && prevRec !== nextRec && prevRec.accounts !== nextRec.accounts) ||
        prevOrders !== nextOrders ||
        prevInbox !== nextInbox)
    ) {
      const scopedWeeklyAccounts = isTier4Viewer
        ? nextRec.accounts.filter((acc) => tier4Matcher.matchesAccount(acc))
        : nextRec.accounts;
      if (scopedWeeklyAccounts.length > 0) {
        weeklyUpserts.push(
          ...liveDbRowBuilders.buildWeeklyReportRows({
            periodKey,
            dbStudioId,
            accounts: scopedWeeklyAccounts,
            knownDbAccountIds,
            hydratedRowIdByKey: hydratedWeeklyRowIdByKey,
          })
        );
      }
    }

    // 2. FF items
    if (prevRec && nextRec && prevRec !== nextRec && prevRec.expenseGroups !== nextRec.expenseGroups) {
      ffUpserts.push(
        ...liveDbRowBuilders.buildFFExpenseRows({
          periodKey,
          dbStudioId,
          fxRate,
          expenseGroups: nextRec.expenseGroups,
        })
      );
    }

    // 3. Equity records (ZERO Base64: liveDbRowBuilders strips any data: URI)
    const prevEq = baseline.equityItemsByStudio[studioId];
    const nextEq = current.equityItemsByStudio[studioId];
    if (prevEq !== nextEq && Array.isArray(nextEq)) {
      equityUpserts.push(
        ...liveDbRowBuilders.buildEquityRows({
          periodKey,
          dbStudioId,
          fxRate,
          items: nextEq,
        })
      );
    }

    // 4. Inbox entries (strictly filtered to owned accounts for Tier 4 Admin)
    if (prevInbox !== nextInbox && Array.isArray(nextInbox)) {
      const accountPlatforms = new Map(
        (nextRec?.accounts ?? []).map((a) => [a.id, String(a.platform)])
      );
      const scopedInbox = isTier4Viewer
        ? nextInbox.filter((row) => tier4Matcher.matchesAccountId(row.accountId))
        : nextInbox;
      inboxUpserts.push(
        ...liveDbRowBuilders.buildInboxRows({
          periodKey,
          dbStudioId,
          inbox: scopedInbox,
          accountPlatforms,
          knownDbAccountIds,
        })
      );
    }

    // 5. Order entries (strictly filtered to owned accounts for Tier 4 Admin)
    if (prevOrders !== nextOrders && Array.isArray(nextOrders)) {
      const accountPlatforms = new Map(
        (nextRec?.accounts ?? []).map((a) => [a.id, String(a.platform)])
      );
      const scopedOrders = isTier4Viewer
        ? nextOrders.filter((ord) => tier4Matcher.matchesAccountId(ord.accountId))
        : nextOrders;
      orderUpserts.push(
        ...liveDbRowBuilders.buildOrderRows({
          periodKey,
          dbStudioId,
          orders: scopedOrders,
          accountPlatforms,
          knownDbAccountIds,
        })
      );
    }

    // 6. Outsource projects (strictly filtered to owned accounts for Tier 4 Admin + sets created_by for RLS)
    const prevOut = baseline.outsourceEntries[studioId];
    const nextOut = current.outsourceEntries[studioId];
    if (prevOut !== nextOut && Array.isArray(nextOut)) {
      const studioAccounts = nextRec?.accounts ?? prevRec?.accounts ?? [];
      const accountIdByName = new Map<string, string>();
      for (const acc of studioAccounts) {
        const fullKey = acc.name.trim().toLowerCase();
        const cleanKey = cleanOutsourceAccountDisplayName(acc.name).toLowerCase();
        if (fullKey) accountIdByName.set(fullKey, acc.id);
        if (cleanKey && !accountIdByName.has(cleanKey)) {
          accountIdByName.set(cleanKey, acc.id);
        }
      }
      const scopedOut = filterOutsourceEntriesForTier4Sync(nextOut, {
        isTier4Admin: isTier4Viewer,
        allowedAccountIds: tier4AssignedAccounts,
        studioAccounts,
        actorUserId,
      });
      outsourceUpserts.push(
        ...liveDbRowBuilders.buildOutsourceRows({
          periodKey,
          dbStudioId,
          fxRate,
          actorUserId,
          knownDbAccountIds,
          accountIdByName,
          entries: scopedOut,
        })
      );
    }
    }

    // 7. Renstra items (Profile row + dedicated Execution Board pillars/cards row)
    const prevRen = baseline.renstraByStudio[studioId];
    const nextRen = current.renstraByStudio[studioId];
    if (prevRen !== nextRen && nextRen) {
      const profileChanged =
        !prevRen ||
        prevRen.monthlyGoal !== nextRen.monthlyGoal ||
        prevRen.actionPlan !== nextRen.actionPlan ||
        prevRen.strategicNotes !== nextRen.strategicNotes;
      if (profileChanged) {
        const profileKey = `${periodKey}::${dbStudioId}::profile`;
        const existingTarget = hydratedRenstraTargetUsdByKey.get(profileKey);
        const computedTarget = roundUsd(
          current.monthlyTargetUSDByStudio[studioId] ?? 0
        );
        renstraUpserts.push({
          id:
            hydratedRenstraRowIdByKey.get(profileKey) ??
            toDeterministicUuid(`renstra-${periodKey}-${dbStudioId}`),
          period_key: periodKey,
          studio_id: dbStudioId,
          title: nextRen.monthlyGoal ?? '',
          target_usd:
            computedTarget > 0
              ? computedTarget
              : (existingTarget ?? 0),
          action_plan: (nextRen.actionPlan ?? []).join('\n'),
          monthly_notes: (nextRen.strategicNotes ?? []).join('\n'),
          status: 'Active',
        });
      }
      if (
        Array.isArray(nextRen.boardColumns) &&
        prevRen?.boardColumns !== nextRen.boardColumns
      ) {
        const boardKey = `${periodKey}::${dbStudioId}::board`;
        renstraUpserts.push({
          id:
            hydratedRenstraRowIdByKey.get(boardKey) ??
            toDeterministicUuid(`renstra-board-${periodKey}-${dbStudioId}`),
          period_key: periodKey,
          studio_id: dbStudioId,
          title: RENSTRA_BOARD_ROW_TITLE,
          target_usd: 0,
          action_plan: encodeRenstraBoardColumns(nextRen.boardColumns),
          monthly_notes: null,
          status: RENSTRA_BOARD_ROW_STATUS,
        });
      }
    }
  }

  // Execute explicit SQL DELETEs FIRST, then `.upsert(...)` on remaining rows
  if (isEarlyRenstraOnly) {
    if (renstraUpserts.length > 0) {
      await syncStudioPeriodToSupabase({
        periodKey,
        supabase,
        upserts: { renstra_items: renstraUpserts },
      });
    }
    return;
  }

  await syncStudioPeriodToSupabase({
    periodKey,
    supabase,
    upserts: {
      weekly_reports: weeklyUpserts,
      ff_items: ffUpserts,
      equity_records: equityUpserts,
      inbox_entries: inboxUpserts,
      order_entries: orderUpserts,
      outsource_projects: outsourceUpserts,
      renstra_items: renstraUpserts,
    },
  });

  // 8. Manifests
  if (baseline.manifestSubmissions !== current.manifestSubmissions) {
    const manifestRows: Array<Record<string, unknown>> = [];
    for (const [mKey, sub] of Object.entries(current.manifestSubmissions)) {
      if (baseline.manifestSubmissions[mKey] === sub) continue;
      const dbStudioId = normalizeSlugToDbStudioId(
        STUDIO_ID_TO_SLUG[sub.studioId],
        knownDbStudioIds
      );
      const subPeriodKey = monthLabelToPeriodKey(sub.periodKey);
      // Early Manifestasi for a period that does not exist yet is saved via
      // /api/ops/manifest (app_settings) and promoted later; a direct insert would fail the FK.
      if (
        liveMetaCache.monthlyPeriods.length > 0 &&
        !liveMetaCache.monthlyPeriods.some((p) => p.period_key === subPeriodKey)
      ) {
        continue;
      }
      manifestRows.push({
        period_key: subPeriodKey,
        studio_id: dbStudioId,
        content: sub.content,
        submitted_by: liveMetaCache.dbCurrentUser?.id ?? null,
        submitted_at: sub.submittedAt,
      });
    }
    const dedupedManifestRows = dedupeRowsByConflictKey(manifestRows, [
      'period_key',
      'studio_id',
    ]);
    for (const row of dedupedManifestRows) {
      const { error } = await supabase
        .from('manifests')
        .upsert(row, { onConflict: 'period_key,studio_id' });
      if (error) throw error;
    }
  }

  // 9. SOP Docs
  if (baseline.sopBlocks !== current.sopBlocks) {
    const sopRows = dedupeRowsByConflictKey(
      current.sopBlocks.map((blk) => ({
        id: toDeterministicUuid(`sop-${blk.id}`),
        studio_id: null,
        title: blk.title,
        category: blk.section,
        content: JSON.stringify({
          tag: blk.tag,
          content: blk.content,
          bullets: blk.bullets,
          updatedBy: blk.updatedBy,
        }),
      })),
      ['id']
    );
    if (sopRows.length > 0) {
      const { error } = await supabase
        .from('sop_docs')
        .upsert(sopRows, { onConflict: 'id' });
      if (error) throw error;
    }
  }

  // 10. FX Rate change on active period (Tier 1)
  if (baseline.fxRate !== current.fxRate && supabase.from('monthly_periods').update) {
    const { error } = await supabase
      .from('monthly_periods')
      .update!({ fx_rate: roundIdr(current.fxRate) })
      .eq('period_key', periodKey);
    if (error) throw error;
  }
}

export async function flushPendingSupabaseSync(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (typeof window === 'undefined') return { ok: true };
  if (persistTimeoutId !== null) {
    clearTimeout(persistTimeoutId);
    persistTimeoutId = null;
  }

  const snapshotBaseline = pendingRollbackBaseline;
  const latestState = memoryCache;
  if (!snapshotBaseline || !latestState) {
    if (activeFlushPromise) {
      await activeFlushPromise;
    }
    return syncMetaCache.syncError
      ? { ok: false, error: syncMetaCache.syncError }
      : { ok: true };
  }

  const targetPeriodKey =
    pendingSyncPeriodKey ??
    liveMetaCache.activePeriodKey ??
    monthLabelToPeriodKey(snapshotBaseline.activeMonth);

  pendingRollbackBaseline = null;
  pendingSyncPeriodKey = null;

  let flushOutcome: { ok: boolean; error?: string } = { ok: true };
  const prevFlush = activeFlushPromise;
  const runFlush = (async () => {
    if (prevFlush) {
      await prevFlush.catch(() => {});
    }
    try {
      await flushDiffToSupabase(snapshotBaseline, latestState, targetPeriodKey);
      const wibNow = formatNowWibHHmm();
      if (memoryCache) {
        // Update timestamp silently without triggering full-tree store re-render
        memoryCache = {
          ...memoryCache,
          lastLedgerSyncAt: wibNow,
        };
      }
      updateSyncMeta({
        syncStatus: 'saved',
        lastSavedWib: wibNow,
        syncError: null,
      });
      flushOutcome = { ok: true };
    } catch (err) {
      const rollbackMonth = getMonthKeyForPeriodKey(
        targetPeriodKey,
        snapshotBaseline.activeMonth
      );
      if (snapshotBaseline.records[rollbackMonth]) {
        corePeriodCache.set(targetPeriodKey, snapshotBaseline.records[rollbackMonth]);
      }
      equityByPeriodCache.set(
        targetPeriodKey,
        snapshotBaseline.equityItemsByStudio
      );
      dailyByPeriodCache.set(targetPeriodKey, {
        inboxEntries: snapshotBaseline.inboxEntries,
        orderEntries: snapshotBaseline.orderEntries,
        outsourceEntries: snapshotBaseline.outsourceEntries,
      });
      // Only rollback active UI state if we are still on the same period
      if (
        (liveMetaCache.activePeriodKey || '2026-10') === targetPeriodKey
      ) {
        memoryCache = snapshotBaseline;
        notifyStoreListeners(snapshotBaseline);
      }
      const errMsg = formatSupabaseErrorMessage(err);
      updateSyncMeta({
        syncStatus: 'error',
        syncError: errMsg,
      });
      flushOutcome = { ok: false, error: errMsg };
    }
  })();

  activeFlushPromise = runFlush;
  try {
    await runFlush;
  } finally {
    if (activeFlushPromise === runFlush) {
      activeFlushPromise = null;
    }
  }
  return flushOutcome;
}

function scheduleDebouncedSupabaseSync(
  rollbackBaseline: WorkspaceStoreState,
  nextState: WorkspaceStoreState
) {
  if (typeof window === 'undefined') return;
  if (!isBusinessDataMutation(rollbackBaseline, nextState)) {
    return;
  }

  registerWindowFlushListeners();

  const nextPeriodKey =
    liveMetaCache.activePeriodKey || monthLabelToPeriodKey(nextState.activeMonth);
  if (!pendingRollbackBaseline) {
    pendingRollbackBaseline = rollbackBaseline;
    pendingSyncPeriodKey = nextPeriodKey;
  }

  updateSyncMeta({ syncStatus: 'syncing', syncError: null });

  if (persistTimeoutId !== null) {
    clearTimeout(persistTimeoutId);
  }

  persistTimeoutId = setTimeout(() => {
    persistTimeoutId = null;
    void flushPendingSupabaseSync();
  }, 250);
}

function normalizeAccountLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:acc|account)[-_:\s]+/, '')
    .replace(/[^a-z0-9]+/g, '');
}

function extractCleanAccountBaseName(accountName: string): string {
  return (accountName ?? '')
    .split('/')[0]
    .split('·')[0]
    .trim();
}

/**
 * Resolves a DB `account_id` against hydrated studio accounts:
 * 1. Exact case-insensitive `acc.id` match
 * 2. Normalized slug / account name / handle match (`acc-` stripped, with platform disambiguation)
 * 3. Structured API slug match (`acc-<studio>-<account>-<4char>`, skipping studio prefix)
 * 4. Optional `accountNameHint` match (when explicitly provided)
 * NEVER falls back to `accounts[0]` via generic platform or studio fallback:
 * null/empty or unrecognized foreign IDs always isolate under `UNMATCHED_ACCOUNT_ID`.
 */
export function resolveHydratedAccountId(
  rawAccountId: string | null | undefined,
  studioAccounts: readonly StudioAccount[],
  hints?: {
    platform?: string | null;
    accountNameHint?: string | null;
    notes?: string | null;
  }
): { accountId: string; matchedAcc: StudioAccount | undefined } {
  const raw = String(rawAccountId ?? '').trim();
  if (raw === UNMATCHED_ACCOUNT_ID) {
    return { accountId: UNMATCHED_ACCOUNT_ID, matchedAcc: undefined };
  }
  if (studioAccounts.length === 0) {
    return raw
      ? { accountId: raw, matchedAcc: undefined }
      : { accountId: UNMATCHED_ACCOUNT_ID, matchedAcc: undefined };
  }

  const rawLow = raw.toLowerCase();
  const targetPlatformNorm = hints?.platform
    ? normalizePlatformDisplay(hints.platform)
    : null;

  const pickMatch = (
    matches: readonly StudioAccount[]
  ): { accountId: string; matchedAcc: StudioAccount } | null => {
    if (matches.length === 1) {
      return { accountId: matches[0].id, matchedAcc: matches[0] };
    }
    if (matches.length > 1 && targetPlatformNorm) {
      const platFiltered = matches.filter(
        (a) => normalizePlatformDisplay(a.platform) === targetPlatformNorm
      );
      if (platFiltered.length === 1) {
        return { accountId: platFiltered[0].id, matchedAcc: platFiltered[0] };
      }
    }
    return null;
  };

  if (raw) {
    const exactMatch = studioAccounts.find(
      (a) => a.id.trim().toLowerCase() === rawLow
    );
    if (exactMatch) {
      return { accountId: exactMatch.id, matchedAcc: exactMatch };
    }

    const rawNorm = normalizeAccountLookupKey(raw);
    if (rawNorm) {
      // Exact normalized match on id / full name / handle
      const normExactMatches = studioAccounts.filter((a) => {
        const idNorm = normalizeAccountLookupKey(a.id);
        const nameNorm = normalizeAccountLookupKey(a.name);
        const baseNorm = normalizeAccountLookupKey(extractCleanAccountBaseName(a.name));
        const handleNorm = normalizeAccountLookupKey(a.handle ?? '');
        return (
          idNorm === rawNorm ||
          nameNorm === rawNorm ||
          (baseNorm.length >= 3 && baseNorm === rawNorm) ||
          (handleNorm.length >= 4 && handleNorm === rawNorm)
        );
      });
      const pickedExact = pickMatch(normExactMatches);
      if (pickedExact) return pickedExact;
    }

    // Structured slug match (e.g. `acc-synestra-demo-ab12` or `acc-demo`) without loose substrings
    if (
      rawLow.startsWith('acc-') ||
      rawLow.startsWith('account-') ||
      rawLow.includes('-') ||
      rawLow.includes('_')
    ) {
      const strippedPrefix = rawLow.replace(/^(?:acc|account)[-_:\s]+/, '').trim();
      const withoutSuffix = strippedPrefix.replace(/[-_][a-z0-9]{4}$/, '');
      const slugCandidates = new Set<string>();
      for (const baseStr of [withoutSuffix, strippedPrefix]) {
        if (!baseStr) continue;
        const cleanFull = baseStr.replace(/[^a-z0-9]+/g, '');
        if (cleanFull.length >= 3) slugCandidates.add(cleanFull);
        const parts = baseStr.split(/[-_]+/).filter(Boolean);
        if (parts.length >= 2) {
          const skipOne = parts.slice(1).join('').replace(/[^a-z0-9]+/g, '');
          if (skipOne.length >= 3) slugCandidates.add(skipOne);
        }
        if (parts.length >= 3) {
          const skipTwo = parts.slice(2).join('').replace(/[^a-z0-9]+/g, '');
          if (skipTwo.length >= 3) slugCandidates.add(skipTwo);
        }
      }

      if (slugCandidates.size > 0) {
        const structuredMatches = studioAccounts.filter((a) => {
          const idNorm = normalizeAccountLookupKey(a.id);
          const nameNorm = normalizeAccountLookupKey(a.name);
          const baseNorm = normalizeAccountLookupKey(extractCleanAccountBaseName(a.name));
          return (
            slugCandidates.has(idNorm) ||
            slugCandidates.has(nameNorm) ||
            (baseNorm.length >= 3 && slugCandidates.has(baseNorm))
          );
        });
        const pickedStructured = pickMatch(structuredMatches);
        if (pickedStructured) return pickedStructured;
      }
    }
  }

  const hintName = String(hints?.accountNameHint ?? '').trim();
  if (hintName) {
    const hintNorm = normalizeAccountLookupKey(hintName);
    if (hintNorm) {
      const hintMatches = studioAccounts.filter((a) => {
        const nameNorm = normalizeAccountLookupKey(a.name);
        const baseNorm = normalizeAccountLookupKey(extractCleanAccountBaseName(a.name));
        return nameNorm === hintNorm || (baseNorm.length >= 3 && baseNorm === hintNorm);
      });
      const pickedHint = pickMatch(hintMatches);
      if (pickedHint) return pickedHint;
    }
  }

  return { accountId: UNMATCHED_ACCOUNT_ID, matchedAcc: undefined };
}

function recordSeenDbStudioIdsFromRows(
  rows: ReadonlyArray<{ studio_id?: string | null }> | null | undefined
): void {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    const clean = (row?.studio_id ?? '').trim();
    if (clean) knownDbStudioIds.add(clean);
  }
}

export function applyCorePeriodPayloadToStore(
  base: WorkspaceStoreState,
  payload: LiveCorePeriodPayload,
  periodRow?: DbMonthlyPeriodRow
): WorkspaceStoreState {
  const effectiveMonth: MonthKey = getMonthKeyForPeriodKey(
    payload.periodKey,
    base.activeMonth
  );
  const effectiveFx = resolveFxRate(periodRow?.fx_rate ?? base.fxRate);
  const isNonBaselinePeriod = payload.periodKey !== '2026-10';
  const isOpenPeriod = periodRow?.status === 'OPEN';

  recordSeenDbStudioIdsFromRows(payload.weeklyReports);
  recordSeenDbStudioIdsFromRows(payload.ffItems);
  recordSeenDbStudioIdsFromRows(payload.equityRecords);
  recordSeenDbStudioIdsFromRows(payload.inboxEntries);
  recordSeenDbStudioIdsFromRows(payload.orderEntries);
  recordSeenDbStudioIdsFromRows(payload.snapshots);

  const nextRecords = { ...base.records };
  const monthRecords: Record<StudioId, StudioMonthlyRecord> = {
    ...ensureMonthRecordsBucket(nextRecords, effectiveMonth, effectiveFx),
  };
  nextRecords[effectiveMonth] = monthRecords;
  const nextEquityByStudio: Record<StudioId, StudioEquityItem[]> = isNonBaselinePeriod
    ? createEmptyStudioArrayMap<StudioEquityItem>()
    : { ...base.equityItemsByStudio };

  const resolveStudioIdFromDb = (dbStudioId: string): StudioId | null => {
    const slug = normalizeDbStudioIdToSlug(dbStudioId) as StudioSlug;
    return STUDIO_SLUG_TO_ID[slug] ?? null;
  };

  // Merge Weekly Reports per studio (track exact hydrated DB row IDs & queue duplicate sibling rows for SQL DELETE)
  const duplicateWeeklyRowIds: string[] = [];
  for (const stId of STUDIO_LIST) {
    const slug = STUDIO_ID_TO_SLUG[stId];
    const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);
    const rec =
      monthRecords[stId] ??
      getSafeStudioMonthlyRecord(
        { records: nextRecords, fxRate: effectiveFx },
        effectiveMonth,
        stId
      );
    const stWeeks = payload.weeklyReports.filter(
      (w) => resolveStudioIdFromDb(w.studio_id) === stId
    );
    if (stWeeks.length > 0) {
      // Strictly match by canonical account_id FIRST so two same-name accounts on different
      // platforms (e.g. `Synestra Studio · VGen` vs `Synestra Studio · Fiverr`) NEVER claim
      // the same weekly_reports.id or queue each other's row for deletion.
      const claimedWeeklyRowIds = new Set<string>();
      const matchedRowByAccountKey = new Map<string, (typeof stWeeks)[number]>();

      // Pass 1: exact case-insensitive canonical account_id matches only
      for (const acc of rec.accounts) {
        const accKey = buildWeeklyReportMapKey(
          payload.periodKey,
          dbStudioId,
          acc.id,
          acc.platform
        );
        const accIdLow = acc.id.trim().toLowerCase();
        const exactMatches = stWeeks.filter(
          (w) =>
            Boolean(w.account_id) &&
            w.account_id!.trim().toLowerCase() === accIdLow &&
            !claimedWeeklyRowIds.has(w.id)
        );
        const exactMatch = exactMatches[0];
        if (exactMatch) {
          claimedWeeklyRowIds.add(exactMatch.id);
          matchedRowByAccountKey.set(accKey, exactMatch);
          hydratedWeeklyRowIdByKey.set(accKey, exactMatch.id);
          for (const dup of exactMatches.slice(1)) {
            if (dup.id && dup.id !== exactMatch.id) {
              claimedWeeklyRowIds.add(dup.id);
              duplicateWeeklyRowIds.push(dup.id);
            }
          }
        }
      }

      // Pass 2: legacy fallback ONLY for unlinked DB rows (account_id IS NULL)
      for (const acc of rec.accounts) {
        const accKey = buildWeeklyReportMapKey(
          payload.periodKey,
          dbStudioId,
          acc.id,
          acc.platform
        );
        if (matchedRowByAccountKey.has(accKey)) continue;
        const normalizedName = acc.name.trim().toLowerCase();
        const legacyMatch = stWeeks.find(
          (w) =>
            !w.account_id &&
            !claimedWeeklyRowIds.has(w.id) &&
            Boolean(w.notes) &&
            w.notes!.trim().toLowerCase() === normalizedName
        );
        if (legacyMatch) {
          claimedWeeklyRowIds.add(legacyMatch.id);
          matchedRowByAccountKey.set(accKey, legacyMatch);
          hydratedWeeklyRowIdByKey.set(accKey, legacyMatch.id);
        }
      }

      monthRecords[stId] = {
        ...rec,
        fxRate: effectiveFx,
        accounts: rec.accounts.map((acc) => {
          const accKey = buildWeeklyReportMapKey(
            payload.periodKey,
            dbStudioId,
            acc.id,
            acc.platform
          );
          const match = matchedRowByAccountKey.get(accKey);
          if (!match) {
            return isNonBaselinePeriod
              ? {
                  ...acc,
                  w1: 0,
                  w2: 0,
                  w3: 0,
                  w4: 0,
                  nominalIdrOverride: undefined,
                  payoutStreams: [],
                  kpiChecklist: [],
                  kpiPillars: undefined,
                }
              : acc;
          }
          const decodedWeekly = decodeWeeklyNotesMeta(match.notes, match.meta);
          const metaObj = decodedWeekly.meta;
          return {
            ...acc,
            w1: roundUsd(Number(match.week_1_usd) || 0),
            w2: roundUsd(Number(match.week_2_usd) || 0),
            w3: roundUsd(Number(match.week_3_usd) || 0),
            w4: roundUsd(Number(match.week_4_usd) || 0),
            nominalIdrOverride: undefined,
            ...(metaObj?.ordersDetail
              ? {
                  ordersDetail: {
                    ...acc.ordersDetail,
                    ...metaObj.ordersDetail,
                    activeOrderItems: Array.isArray(
                      metaObj.ordersDetail.activeOrderItems
                    )
                      ? metaObj.ordersDetail.activeOrderItems
                      : acc.ordersDetail.activeOrderItems,
                  },
                }
              : isNonBaselinePeriod
                ? {
                    ordersDetail: {
                      inProgress: 0,
                      inRevision: 0,
                      delivered: 0,
                      activeOrderItems: [],
                      realEarnUsdOverride: null,
                      queueCount: 0,
                      potentialEarnUsd: 0,
                    },
                  }
                : {}),
            ...(metaObj?.last7Days
              ? (() => {
                  const hydratedLast7 = metaObj.last7Days as Partial<Last7DaysActivity>;
                  const hydratedAdminNotes = Array.isArray(hydratedLast7.adminNotes)
                    ? hydratedLast7.adminNotes
                    : acc.last7Days.adminNotes;
                  return {
                    last7Days: {
                      ...acc.last7Days,
                      ...hydratedLast7,
                      newOrderItems: Array.isArray(hydratedLast7.newOrderItems)
                        ? hydratedLast7.newOrderItems
                        : acc.last7Days.newOrderItems,
                      newPaymentItems: Array.isArray(hydratedLast7.newPaymentItems)
                        ? hydratedLast7.newPaymentItems
                        : acc.last7Days.newPaymentItems,
                      adminNotes: hydratedAdminNotes,
                      adminNotesByWeek: parseWeeklyAdminNotesMap({
                        adminNotes: hydratedAdminNotes,
                        adminNotesByWeek: hydratedLast7.adminNotesByWeek,
                      }),
                    },
                  };
                })()
              : isNonBaselinePeriod
                ? {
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
                      adminNotesByWeek: { w1: [], w2: [], w3: [], w4: [] },
                    },
                  }
                : {}),
            ...(Array.isArray(metaObj?.kpiPillars)
              ? (() => {
                  const normalizedPillars = normalizeWeeklyKpiPillars(
                    metaObj.kpiPillars
                  );
                  return {
                    kpiPillars: normalizedPillars,
                    kpiChecklist:
                      flattenWeeklyKpiPillarsToChecklist(normalizedPillars),
                  };
                })()
              : Array.isArray(metaObj?.kpiChecklist)
                ? {
                    kpiChecklist: metaObj.kpiChecklist,
                    kpiPillars: normalizeWeeklyKpiPillars(
                      undefined,
                      metaObj.kpiChecklist
                    ),
                  }
                : isNonBaselinePeriod
                  ? {
                      kpiChecklist: [],
                      kpiPillars: undefined,
                    }
                  : {}),
          };
        }),
      };
    } else if (isNonBaselinePeriod) {
      monthRecords[stId] = {
        ...rec,
        fxRate: effectiveFx,
        accounts: rec.accounts.map((acc) => ({
          ...acc,
          w1: 0,
          w2: 0,
          w3: 0,
          w4: 0,
          nominalIdrOverride: undefined,
          payoutStreams: [],
          kpiChecklist: [],
          kpiPillars: undefined,
        })),
      };
    } else {
      monthRecords[stId] = rec;
    }
  }
  if (duplicateWeeklyRowIds.length > 0) {
    queueDeletedRowIds(
      payload.periodKey,
      'weekly_reports',
      duplicateWeeklyRowIds
    );
  }

  // FIX 5 & FIX 9: Strict replace-only FF hydration with deduplication & (subgroup_order, sort_order) sorting
  for (const stId of STUDIO_LIST) {
    const rec = monthRecords[stId];
    const stItems = payload.ffItems.filter(
      (f) =>
        f.item_type === 'expense' &&
        resolveStudioIdFromDb(f.studio_id) === stId
    );
    if (stItems.length > 0) {
      const { groups, duplicateIdsToDelete } =
        buildOrderedExpenseGroupsFromDb(stItems);
      if (duplicateIdsToDelete.length > 0) {
        queueDeletedRowIds(
          payload.periodKey,
          'ff_items',
          duplicateIdsToDelete
        );
      }
      monthRecords[stId] = {
        ...rec,
        fxRate: effectiveFx,
        expenseGroups: groups,
      };
    } else if (isNonBaselinePeriod) {
      monthRecords[stId] = {
        ...rec,
        fxRate: effectiveFx,
        expenseGroups: (rec.expenseGroups ?? []).map((grp) => ({
          ...grp,
          isOpen: true,
          items: [],
        })),
      };
    }
  }

  // Merge Equity records per studio (clear to [] on empty non-baseline months)
  const VALID_CATS = new Set<string>([
    'bank',
    'market_hold',
    'safety_fund',
    'receivable',
    'payable',
  ]);
  const dbTypeToCat = (
    t: string,
    categoryCode?: string | null,
    notes?: string | null
  ): EquityItemCategory => {
    if (categoryCode && VALID_CATS.has(categoryCode)) {
      return categoryCode as EquityItemCategory;
    }
    if (notes && VALID_CATS.has(notes)) {
      return notes as EquityItemCategory;
    }
    if (t === 'bank') return 'bank';
    if (t === 'held_fund') return 'market_hold';
    if (t === 'receivable') return 'receivable';
    return 'safety_fund';
  };

  for (const stId of STUDIO_LIST) {
    const stEq = payload.equityRecords
      .filter((e) => resolveStudioIdFromDb(e.studio_id) === stId)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    if (stEq.length > 0) {
      const mapped: StudioEquityItem[] = stEq.map((e, idx) => {
        const shots: EquityProofShot[] = normalizeEquityProofShots(
          e.proof_urls,
          e.proof_url
        );
        const freeNotes =
          e.notes && !VALID_CATS.has(e.notes.trim()) ? e.notes : undefined;

        return {
          id: e.id,
          category: dbTypeToCat(e.record_type, e.category_code, e.notes),
          institutionName: e.platform_or_bank,
          accountHolder: e.account_number ?? undefined,
          notes: freeNotes,
          amountIDR: roundIdr(Number(e.amount_idr) || 0),
          amountUSD: roundUsd(Number(e.amount_usd) || 0),
          proofImageUrl: shots[0]?.url ?? e.proof_url ?? null,
          proofUrls: shots,
          isVerified: Boolean(e.is_verified || shots.length > 0 || e.proof_url),
          sortOrder: typeof e.sort_order === 'number' ? e.sort_order : idx,
          updatedAt:
            e.updated_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
        };
      });
      nextEquityByStudio[stId] = mapped;
      monthRecords[stId] = {
        ...monthRecords[stId],
        equity: syncVerifiedEquityItemsToRecordEquity(mapped),
      };
    } else if (isNonBaselinePeriod) {
      nextEquityByStudio[stId] = [];
      monthRecords[stId] = {
        ...monthRecords[stId],
        equity: syncVerifiedEquityItemsToRecordEquity([]),
      };
    }
  }

  equityByPeriodCache.set(payload.periodKey, nextEquityByStudio);

  // Apply frozen monthly_snapshots values if period is LOCKED (including weekly fallback if needed)
  if (periodRow?.status === 'LOCKED' && payload.snapshots.length > 0) {
    for (const snap of payload.snapshots) {
      if (!snap.studio_id) continue;
      const stId = resolveStudioIdFromDb(snap.studio_id);
      if (!stId) continue;
      const sd = snap.snapshot_data as {
        fxRate?: number;
        verifiedEquityIdr?: number;
        accounts?: Array<{
          id?: string;
          name?: string;
          w1?: number;
          w2?: number;
          w3?: number;
          w4?: number;
        }>;
      };
      const stWeeksPresent = payload.weeklyReports.some(
        (w) => resolveStudioIdFromDb(w.studio_id) === stId
      );
      // NEVER let stale monthly_snapshots overwrite an OPEN period!
      if (
        !isOpenPeriod &&
        !stWeeksPresent &&
        Array.isArray(sd.accounts) &&
        sd.accounts.length > 0
      ) {
        const claimedSnapIdx = new Set<number>();
        monthRecords[stId] = {
          ...monthRecords[stId],
          accounts: monthRecords[stId].accounts.map((acc) => {
            let matchIdx = sd.accounts!.findIndex(
              (a, idx) => !claimedSnapIdx.has(idx) && Boolean(a.id) && a.id === acc.id
            );
            if (matchIdx === -1) {
              matchIdx = sd.accounts!.findIndex(
                (a, idx) =>
                  !claimedSnapIdx.has(idx) &&
                  !a.id &&
                  Boolean(a.name) &&
                  a.name!.toLowerCase() === acc.name.toLowerCase()
              );
            }
            if (matchIdx === -1) return acc;
            claimedSnapIdx.add(matchIdx);
            const snapAcc = sd.accounts![matchIdx];
            return {
              ...acc,
              w1: roundUsd(snapAcc.w1 ?? acc.w1),
              w2: roundUsd(snapAcc.w2 ?? acc.w2),
              w3: roundUsd(snapAcc.w3 ?? acc.w3),
              w4: roundUsd(snapAcc.w4 ?? acc.w4),
            };
          }),
        };
      }
      if (typeof sd.fxRate === 'number' && sd.fxRate > 0) {
        monthRecords[stId] = {
          ...monthRecords[stId],
          fxRate: sd.fxRate,
        };
      }
    }
  }

  // Authoritative OPEN-month reconciliation:
  // When period is OPEN and live order_entries were fetched, derive EVERY studio's W1..W4
  // strictly from live order_entries + inbox_entries via lib/finance-engine.ts so stale
  // weekly_reports (e.g. leftover $110.7) NEVER bleed onto Leaderboard/Overview/Monthly/Weekly!
  let nextInboxForOpen: Record<StudioId, InboxProgressEntry[]> | null = null;
  let nextOrdersForOpen: Record<StudioId, OrderProgressEntry[]> | null = null;
  if (
    isOpenPeriod &&
    isNonBaselinePeriod &&
    Array.isArray(payload.orderEntries) &&
    !payload.hadLiveOrdersError
  ) {
    nextInboxForOpen = createEmptyStudioArrayMap<InboxProgressEntry>();
    nextOrdersForOpen = createEmptyStudioArrayMap<OrderProgressEntry>();

    for (const stId of STUDIO_LIST) {
      const studioRec = monthRecords[stId];
      const stInbox = (payload.inboxEntries ?? []).filter(
        (r) => resolveStudioIdFromDb(r.studio_id) === stId
      );
      if (stInbox.length > 0) {
        nextInboxForOpen[stId] = stInbox.map((r) => {
          const decodedInbox = decodeInboxNotesMeta(r.notes);
          const { accountId: accId, matchedAcc } = resolveHydratedAccountId(
            r.account_id,
            studioRec.accounts,
            {
              platform: r.platform,
              notes: r.notes,
            }
          );
          const isLtkAcc = Boolean(
            (matchedAcc && normalizePlatformDisplay(matchedAcc.platform) === 'LTK') ||
              normalizePlatformDisplay(r.platform) === 'LTK'
          );
          const agreedIdr = decodedInbox.agreedIdr;
          const agreedUsd =
            roundUsd(Number(r.agreed_usd) || 0) ||
            (agreedIdr && agreedIdr > 0
              ? convertIdrToUsdExact(agreedIdr, effectiveFx)
              : 0);
          const resolvedTransferred =
            decodedInbox.isTransferred !== undefined
              ? decodedInbox.isTransferred
              : isLtkAcc
                ? decodedInbox.paymentMethod.trim().toLowerCase() === 'sudah bayar'
                : undefined;
          const resolvedPaymentMethod =
            isLtkAcc && resolvedTransferred !== undefined
              ? resolvedTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar'
              : decodedInbox.paymentMethod;
          const entryDate =
            r.entry_date?.slice(0, 10) ??
            decodedInbox.date ??
            r.created_at?.slice(0, 10) ??
            `${payload.periodKey}-01`;
          const explicitWeek = resolveExplicitInboxWeek({
            weekNumber: r.week_number,
            metaWeek: decodedInbox.week,
            entryDate: r.entry_date?.slice(0, 10) ?? decodedInbox.date,
            createdAt: r.created_at,
          });
          return {
            id: r.id,
            studioId: stId,
            accountId: accId,
            week: explicitWeek,
            date: entryDate,
            clientName: r.client_name,
            product: decodedInbox.product || (r.notes ?? ''),
            agreedValueUSD: agreedUsd,
            realValueUSD: isLtkAcc
              ? agreedUsd
              : calculateOrderFinancials({
                  platform: matchedAcc?.platform,
                  agreedUsd,
                  paymentMethod: resolvedPaymentMethod,
                  feePct: decodedInbox.feePct,
                  fxRate: effectiveFx,
                }).netRealUsd,
            ...(agreedIdr !== undefined ? { agreedIdr } : {}),
            ...(decodedInbox.feePct !== undefined
              ? { feePct: decodedInbox.feePct }
              : {}),
            ...(resolvedTransferred !== undefined
              ? { isTransferred: resolvedTransferred }
              : {}),
            status:
              decodedInbox.status === 'Partial'
                ? 'Partial'
                : ((r.inquiry_status as InboxEntryStatus) || 'Ongoing'),
            paymentMethod: resolvedPaymentMethod,
          };
        });
      }

      const stOrders = payload.orderEntries.filter(
        (r) => resolveStudioIdFromDb(r.studio_id) === stId
      );
      if (stOrders.length > 0) {
        nextOrdersForOpen[stId] = stOrders.map((r) => {
          const decoded = decodeOrderNotesMeta(r.notes);
          const { accountId: accId, matchedAcc } = resolveHydratedAccountId(
            r.account_id,
            studioRec.accounts,
            {
              platform: r.platform,
              notes: r.notes,
            }
          );
          const isLtkOrd = Boolean(
            (matchedAcc && normalizePlatformDisplay(matchedAcc.platform) === 'LTK') ||
              normalizePlatformDisplay(r.platform) === 'LTK'
          );
          const resolvedTransferred =
            decoded.meta.isTransferred !== undefined
              ? decoded.meta.isTransferred
              : isLtkOrd
                ? (r.payment_method ?? '').trim().toLowerCase() === 'sudah bayar'
                : undefined;
          const resolvedPaymentMethod =
            isLtkOrd && resolvedTransferred !== undefined
              ? resolvedTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar'
              : (r.payment_method as DailyPaymentMethod) || 'VGen Payments';
          return {
            id: r.id,
            studioId: stId,
            accountId: accId,
            week: resolveEntryWeekNumber({
              week: r.week_number,
              orderInDate: r.order_date,
            }),
            clientName: r.client_name,
            product: r.item_title,
            executorType:
              (decoded.meta.executorType as OrderExecutorType) || 'Team',
            talent1: decoded.meta.talent1 ?? '',
            talent2: decoded.meta.talent2 ?? '',
            talent3: decoded.meta.talent3 ?? '',
            orderInDate: r.order_date ?? `${payload.periodKey}-01`,
            deadlineDate:
              decoded.meta.deadlineDate ??
              r.done_date ??
              r.order_date ??
              `${payload.periodKey}-15`,
            agreedValueUSD: roundUsd(Number(r.agreed_usd) || 0) || undefined,
            realValueUSD: roundUsd(
              Number(r.net_real_usd) || Number(r.agreed_usd) || 0
            ),
            ...(decoded.meta.realIdr !== undefined
              ? { realIdr: decoded.meta.realIdr }
              : {}),
            ...(decoded.meta.partialIdr !== undefined
              ? { partialIdr: decoded.meta.partialIdr }
              : {}),
            ...(resolvedTransferred !== undefined
              ? { isTransferred: resolvedTransferred }
              : {}),
            ...(decoded.meta.carriedPaid ? { carriedPaid: true } : {}),
            status: (r.status as OrderEntryStatus) || 'WIP',
            isDone: r.status === 'Done',
            partialUSD: roundUsd(Number(decoded.meta.partialUSD) || 0),
            boostTipUSD: roundUsd(Number(r.boost_tip_usd) || 0),
            paymentMethod: resolvedPaymentMethod,
            notes: decoded.notes || undefined,
          };
        });
      }

      const stSynced = syncOrderAndInboxToStudioRecord(
        studioRec,
        nextOrdersForOpen[stId],
        nextInboxForOpen[stId]
      );
      // Preserve manual Weekly Report counters for accounts with 0 Daily entries
      const prevAccById = new Map(studioRec.accounts.map((a) => [a.id, a]));
      monthRecords[stId] = {
        ...stSynced,
        accounts: stSynced.accounts.map((acc) => {
          const prevAcc = prevAccById.get(acc.id);
          if (!prevAcc) return acc;
          const accIdLow = acc.id.trim().toLowerCase();
          const hasDailyOrders = nextOrdersForOpen![stId].some(
            (o) => (o.accountId ?? '').trim().toLowerCase() === accIdLow
          );
          const hasDailyInboxes = nextInboxForOpen![stId].some(
            (i) => (i.accountId ?? '').trim().toLowerCase() === accIdLow
          );
          if (hasDailyOrders || hasDailyInboxes) return acc;
          return {
            ...acc,
            ordersDetail: prevAcc.ordersDetail,
            last7Days: prevAcc.last7Days,
          };
        }),
      };
    }

    const prevDailyCache = dailyByPeriodCache.get(payload.periodKey);
    dailyByPeriodCache.set(payload.periodKey, {
      inboxEntries: nextInboxForOpen,
      orderEntries: nextOrdersForOpen,
      outsourceEntries:
        prevDailyCache?.outsourceEntries ??
        createEmptyStudioArrayMap<OutsourceEntry>(),
    });
  }

  // Authoritative coordinator harmonization from public.studios (Administrasi Studio #1 Truth)
  for (const stId of STUDIO_LIST) {
    const rec = monthRecords[stId];
    if (!rec) continue;
    const liveProfile = resolveStudioDisplayProfile(base.studioProfiles, stId);
    const liveCoord = sanitizeCoordinatorDisplayName(liveProfile?.coordinator);
    const sanitizedExisting = sanitizeCoordinatorDisplayName(rec.coordinator);
    const effectiveCoord = liveCoord || sanitizedExisting || rec.coordinator;
    if (effectiveCoord && rec.coordinator !== effectiveCoord) {
      monthRecords[stId] = {
        ...rec,
        coordinator: effectiveCoord,
      };
    }
  }

  // Re-apply any Studio Extras cached concurrently while core period hydration was in-flight
  for (const stId of STUDIO_LIST) {
    const cachedExtra = hydratedStudioExtrasByKey.get(`${payload.periodKey}::${stId}`);
    if (!cachedExtra) continue;
    const rec = monthRecords[stId];
    if (!rec) continue;
    const extras = cachedExtra.extras;
    if (!extras) continue;
    const nextNotes =
      Array.isArray(extras.ffAdditionalNotes) && extras.ffAdditionalNotes.length > 0
        ? extras.ffAdditionalNotes
        : rec.notes;
    const overrides = extras.nominalIdrOverrides;
    const nextAccounts = overrides
      ? rec.accounts.map((acc) => {
          const rawVal = overrides[acc.id];
          if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0) {
            return { ...acc, nominalIdrOverride: Math.round(rawVal) };
          }
          return acc;
        })
      : rec.accounts;
    if (nextNotes !== rec.notes || nextAccounts !== rec.accounts) {
      monthRecords[stId] = {
        ...rec,
        notes: nextNotes,
        accounts: nextAccounts,
      };
    }
  }

  nextRecords[effectiveMonth] = monthRecords;
  if (!payload.hadPartialError) {
    corePeriodCache.set(payload.periodKey, monthRecords);
  }

  return {
    ...base,
    activeMonth: effectiveMonth,
    fxRate: effectiveFx,
    records: nextRecords,
    equityItemsByStudio: nextEquityByStudio,
    ...(nextInboxForOpen ? { inboxEntries: nextInboxForOpen } : {}),
    ...(nextOrdersForOpen ? { orderEntries: nextOrdersForOpen } : {}),
  };
}

export function isResetToBaselineAllowed(
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  return nodeEnv !== 'production';
}

export function runGuardedResetToBaseline(
  onReset: () => void,
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  if (!isResetToBaselineAllowed(nodeEnv)) {
    return false;
  }
  onReset();
  return true;
}

/**
 * Resolves exact per-studio revenue, expenses, and verified equity strictly for
 * `params.periodKey` when locking/unlocking a period. When locking a different period
 * than `params.activePeriodKey`, fetches/reads `params.periodKey`'s own core & equity data
 * rather than snapshotting the currently viewed month's equity or revenue.
 */
export async function resolveTargetPeriodLockInputs(params: {
  periodKey: string;
  targetStatus: 'OPEN' | 'LOCKED';
  currentState: WorkspaceStoreState;
  activePeriodKey: string;
  targetPeriodRow?: DbMonthlyPeriodRow | null;
  coreCache?: Map<string, Record<StudioId, StudioMonthlyRecord>>;
  equityCache?: Map<string, Record<StudioId, StudioEquityItem[]>>;
  isCoreCacheValid?: (pk: string) => boolean;
  fetchCorePeriod?: (
    pk: string,
    opts?: { isOpenPeriod?: boolean }
  ) => Promise<LiveCorePeriodPayload | null>;
  onCachePopulated?: (
    pk: string,
    recs: Record<StudioId, StudioMonthlyRecord>,
    eq: Record<StudioId, StudioEquityItem[]>
  ) => void;
}): Promise<{ studioInputs: MonthlySnapshotStudioInput[] }> {
  const { periodKey, targetStatus, currentState, activePeriodKey, targetPeriodRow } =
    params;
  const monthKey = getMonthKeyForPeriodKey(periodKey, currentState.activeMonth);
  const isSameAsActive = periodKey === activePeriodKey;

  let targetRecordsForMonth: Record<StudioId, StudioMonthlyRecord> | undefined =
    isSameAsActive
      ? currentState.records[monthKey]
      : params.coreCache?.get(periodKey) ?? currentState.records[monthKey];

  let targetEquityByStudio: Record<StudioId, StudioEquityItem[]> | undefined =
    isSameAsActive
      ? currentState.equityItemsByStudio
      : params.equityCache?.get(periodKey);

  if (targetStatus === 'LOCKED' && !isSameAsActive) {
    const hasFreshCachedTarget =
      Boolean(params.coreCache?.has(periodKey)) &&
      Boolean(params.equityCache?.has(periodKey)) &&
      (params.isCoreCacheValid ? params.isCoreCacheValid(periodKey) : true);

    if (!hasFreshCachedTarget && params.fetchCorePeriod) {
      const targetPayload = await params.fetchCorePeriod(periodKey, {
        isOpenPeriod: targetPeriodRow?.status === 'OPEN',
      });
      if (targetPayload) {
        const appliedTargetState = applyCorePeriodPayloadToStore(
          currentState,
          targetPayload,
          targetPeriodRow ?? undefined
        );
        const appliedMonthKey = getMonthKeyForPeriodKey(
          periodKey,
          appliedTargetState.activeMonth
        );
        const appliedMonthRecords =
          appliedTargetState.records[appliedMonthKey] ??
          appliedTargetState.records[monthKey];

        // When locking an OPEN non-active target period, OPEN-month reconciliation zeroes out
        // accounts with empty order_entries/inbox_entries. Preserve real non-zero weekly_reports
        // values for accounts that have no live daily entries so manual Weekly Report revenue
        // is never wiped to $0 in the frozen lock snapshot.
        if (appliedMonthRecords && (targetPayload.weeklyReports?.length ?? 0) > 0) {
          const resolveStudioFromDb = (dbStudioId: string): StudioId | null => {
            const slug = normalizeDbStudioIdToSlug(dbStudioId) as StudioSlug;
            return STUDIO_SLUG_TO_ID[slug] ?? null;
          };
          const preservedMonthRecords = {
            ...appliedMonthRecords,
          } as Record<StudioId, StudioMonthlyRecord>;

          for (const stId of STUDIO_LIST) {
            const stRec = preservedMonthRecords[stId];
            if (!stRec) continue;
            const stWeeklyRows = targetPayload.weeklyReports.filter(
              (w) => resolveStudioFromDb(w.studio_id) === stId
            );
            if (stWeeklyRows.length === 0) continue;

            const accountsWithDaily = new Set<string>();
            for (const ord of targetPayload.orderEntries ?? []) {
              if (resolveStudioFromDb(ord.studio_id) !== stId) continue;
              const { accountId } = resolveHydratedAccountId(
                ord.account_id,
                stRec.accounts
              );
              if (accountId && accountId !== UNMATCHED_ACCOUNT_ID) {
                accountsWithDaily.add(accountId.trim().toLowerCase());
              }
            }
            for (const inb of targetPayload.inboxEntries ?? []) {
              if (resolveStudioFromDb(inb.studio_id) !== stId) continue;
              const { accountId } = resolveHydratedAccountId(
                inb.account_id,
                stRec.accounts
              );
              if (accountId && accountId !== UNMATCHED_ACCOUNT_ID) {
                accountsWithDaily.add(accountId.trim().toLowerCase());
              }
            }

            let studioChanged = false;
            const nextAccounts = stRec.accounts.map((acc) => {
              if (acc.w1 > 0 || acc.w2 > 0 || acc.w3 > 0 || acc.w4 > 0) {
                return acc;
              }
              const accIdLow = acc.id.trim().toLowerCase();
              if (accountsWithDaily.has(accIdLow)) {
                return acc;
              }
              const accNameLow = acc.name.trim().toLowerCase();
              const weeklyMatch =
                stWeeklyRows.find(
                  (w) =>
                    Boolean(w.account_id) &&
                    w.account_id!.trim().toLowerCase() === accIdLow
                ) ??
                stWeeklyRows.find(
                  (w) =>
                    !w.account_id &&
                    Boolean(w.notes) &&
                    w.notes!.trim().toLowerCase() === accNameLow
                );
              if (!weeklyMatch) return acc;
              const w1 = roundUsd(Number(weeklyMatch.week_1_usd) || 0);
              const w2 = roundUsd(Number(weeklyMatch.week_2_usd) || 0);
              const w3 = roundUsd(Number(weeklyMatch.week_3_usd) || 0);
              const w4 = roundUsd(Number(weeklyMatch.week_4_usd) || 0);
              if (w1 <= 0 && w2 <= 0 && w3 <= 0 && w4 <= 0) {
                return acc;
              }
              studioChanged = true;
              return { ...acc, w1, w2, w3, w4 };
            });

            if (studioChanged) {
              preservedMonthRecords[stId] = {
                ...stRec,
                accounts: nextAccounts,
              };
            }
          }

          targetRecordsForMonth = preservedMonthRecords;
        } else {
          targetRecordsForMonth = appliedMonthRecords;
        }

        targetEquityByStudio = appliedTargetState.equityItemsByStudio;
        if (targetRecordsForMonth) {
          params.onCachePopulated?.(
            periodKey,
            targetRecordsForMonth,
            targetEquityByStudio
          );
        }
      }
    }
  }

  const studioInputs: MonthlySnapshotStudioInput[] = STUDIO_LIST.map((stId) => {
    const rec = targetRecordsForMonth?.[stId];
    const eqItems = targetEquityByStudio?.[stId];
    const verifiedNetEquityIDR = eqItems
      ? getStudioVerifiedEquity(eqItems).verifiedNetIDR
      : rec?.equity
        ? getStudioTotalEquityIdr(rec.equity)
        : 0;
    return {
      studioSlug: STUDIO_ID_TO_SLUG[stId],
      studioName: stId,
      accounts: (rec?.accounts ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        platform: String(a.platform),
        w1: a.w1,
        w2: a.w2,
        w3: a.w3,
        w4: a.w4,
        nominalIdrOverride: a.nominalIdrOverride,
      })),
      expenseGroups: rec?.expenseGroups ?? [],
      verifiedNetEquityIDR,
      cpm: currentState.cpmByStudio[stId] ?? 0,
    };
  });

  return { studioInputs };
}

export function applyLazyModulePayloadToStore(
  base: WorkspaceStoreState,
  payload: LiveLazyModulePayload,
  fxRate: number
): WorkspaceStoreState {
  const resolveStudioIdFromDb = (dbStudioId: string): StudioId | null => {
    const slug = normalizeDbStudioIdToSlug(dbStudioId) as StudioSlug;
    return STUDIO_SLUG_TO_ID[slug] ?? null;
  };
  const effectiveMonth: MonthKey = getMonthKeyForPeriodKey(
    payload.periodKey,
    base.activeMonth
  );
  const fx = resolveFxRate(fxRate);
  const isNonBaselinePeriod = payload.periodKey !== '2026-10';

  if (payload.module === 'daily') {
    recordSeenDbStudioIdsFromRows(payload.inboxEntries);
    recordSeenDbStudioIdsFromRows(payload.orderEntries);
    recordSeenDbStudioIdsFromRows(payload.outsourceProjects);

    const effectiveMonthBucket = ensureMonthRecordsBucket(
      base.records,
      effectiveMonth,
      fx
    );
    const nextInboxByStudio: Record<StudioId, InboxProgressEntry[]> =
      isNonBaselinePeriod
        ? createEmptyStudioArrayMap<InboxProgressEntry>()
        : { ...base.inboxEntries };
    const nextOrdersByStudio: Record<StudioId, OrderProgressEntry[]> =
      isNonBaselinePeriod
        ? createEmptyStudioArrayMap<OrderProgressEntry>()
        : { ...base.orderEntries };
    const nextOutsourceByStudio: Record<StudioId, OutsourceEntry[]> =
      isNonBaselinePeriod
        ? createEmptyStudioArrayMap<OutsourceEntry>()
        : { ...base.outsourceEntries };

    for (const stId of STUDIO_LIST) {
      const studioRec =
        effectiveMonthBucket[stId] ??
        getSafeStudioMonthlyRecord(base, effectiveMonth, stId);
      const stInbox = (payload.inboxEntries ?? []).filter(
        (r) => resolveStudioIdFromDb(r.studio_id) === stId
      );
      if (stInbox.length > 0) {
        nextInboxByStudio[stId] = stInbox.map((r) => {
          const decodedInbox = decodeInboxNotesMeta(r.notes);
          const { accountId: accId, matchedAcc } = resolveHydratedAccountId(
            r.account_id,
            studioRec.accounts,
            {
              platform: r.platform,
              notes: r.notes,
            }
          );
          const isLtkAcc = Boolean(
            (matchedAcc && normalizePlatformDisplay(matchedAcc.platform) === 'LTK') ||
              normalizePlatformDisplay(r.platform) === 'LTK'
          );
          const agreedIdr = decodedInbox.agreedIdr;
          const agreedUsd =
            roundUsd(Number(r.agreed_usd) || 0) ||
            (agreedIdr && agreedIdr > 0
              ? convertIdrToUsdExact(agreedIdr, fx)
              : 0);
          const resolvedTransferred =
            decodedInbox.isTransferred !== undefined
              ? decodedInbox.isTransferred
              : isLtkAcc
                ? decodedInbox.paymentMethod.trim().toLowerCase() === 'sudah bayar'
                : undefined;
          const resolvedPaymentMethod =
            isLtkAcc && resolvedTransferred !== undefined
              ? resolvedTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar'
              : decodedInbox.paymentMethod;
          const entryDate =
            r.entry_date?.slice(0, 10) ??
            decodedInbox.date ??
            r.created_at?.slice(0, 10) ??
            `${payload.periodKey}-01`;
          const explicitWeek = resolveExplicitInboxWeek({
            weekNumber: r.week_number,
            metaWeek: decodedInbox.week,
            entryDate: r.entry_date?.slice(0, 10) ?? decodedInbox.date,
            createdAt: r.created_at,
          });
          return {
            id: r.id,
            studioId: stId,
            accountId: accId,
            week: explicitWeek,
            date: entryDate,
            clientName: r.client_name,
            product: decodedInbox.product || (r.notes ?? ''),
            agreedValueUSD: agreedUsd,
            realValueUSD: isLtkAcc
              ? agreedUsd
              : calculateOrderFinancials({
                  platform: matchedAcc?.platform,
                  agreedUsd,
                  paymentMethod: resolvedPaymentMethod,
                  feePct: decodedInbox.feePct,
                  fxRate: fx,
                }).netRealUsd,
            ...(agreedIdr !== undefined ? { agreedIdr } : {}),
            ...(decodedInbox.feePct !== undefined
              ? { feePct: decodedInbox.feePct }
              : {}),
            ...(resolvedTransferred !== undefined
              ? { isTransferred: resolvedTransferred }
              : {}),
            status:
              decodedInbox.status === 'Partial'
                ? 'Partial'
                : ((r.inquiry_status as InboxEntryStatus) || 'Ongoing'),
            paymentMethod: resolvedPaymentMethod,
          };
        });
      }

      const stOrders = (payload.orderEntries ?? []).filter(
        (r) => resolveStudioIdFromDb(r.studio_id) === stId
      );
      if (stOrders.length > 0) {
        nextOrdersByStudio[stId] = stOrders.map((r) => {
          const decoded = decodeOrderNotesMeta(r.notes);
          const { accountId: accId, matchedAcc } = resolveHydratedAccountId(
            r.account_id,
            studioRec.accounts,
            {
              platform: r.platform,
              notes: r.notes,
            }
          );
          const isLtkOrd = Boolean(
            (matchedAcc && normalizePlatformDisplay(matchedAcc.platform) === 'LTK') ||
              normalizePlatformDisplay(r.platform) === 'LTK'
          );
          const resolvedTransferred =
            decoded.meta.isTransferred !== undefined
              ? decoded.meta.isTransferred
              : isLtkOrd
                ? (r.payment_method ?? '').trim().toLowerCase() === 'sudah bayar'
                : undefined;
          const resolvedPaymentMethod =
            isLtkOrd && resolvedTransferred !== undefined
              ? resolvedTransferred
                ? 'Sudah Bayar'
                : 'Belum Bayar'
              : (r.payment_method as DailyPaymentMethod) || 'VGen Payments';
          return {
            id: r.id,
            studioId: stId,
            accountId: accId,
            week: resolveEntryWeekNumber({
              week: r.week_number,
              orderInDate: r.order_date,
            }),
            clientName: r.client_name,
            product: r.item_title,
            executorType:
              (decoded.meta.executorType as OrderExecutorType) || 'Team',
            talent1: decoded.meta.talent1 ?? '',
            talent2: decoded.meta.talent2 ?? '',
            talent3: decoded.meta.talent3 ?? '',
            orderInDate: r.order_date ?? `${payload.periodKey}-01`,
            deadlineDate:
              decoded.meta.deadlineDate ??
              r.done_date ??
              r.order_date ??
              `${payload.periodKey}-15`,
            agreedValueUSD: roundUsd(Number(r.agreed_usd) || 0) || undefined,
            realValueUSD: roundUsd(
              Number(r.net_real_usd) || Number(r.agreed_usd) || 0
            ),
            ...(decoded.meta.realIdr !== undefined
              ? { realIdr: decoded.meta.realIdr }
              : {}),
            ...(decoded.meta.partialIdr !== undefined
              ? { partialIdr: decoded.meta.partialIdr }
              : {}),
            ...(resolvedTransferred !== undefined
              ? { isTransferred: resolvedTransferred }
              : {}),
            ...(decoded.meta.carriedPaid ? { carriedPaid: true } : {}),
            status: (r.status as OrderEntryStatus) || 'WIP',
            isDone: r.status === 'Done',
            partialUSD: roundUsd(Number(decoded.meta.partialUSD) || 0),
            boostTipUSD: roundUsd(Number(r.boost_tip_usd) || 0),
            paymentMethod: resolvedPaymentMethod,
            notes: decoded.notes || undefined,
          };
        });
      }

      const stOutsource = (payload.outsourceProjects ?? []).filter(
        (r) => resolveStudioIdFromDb(r.studio_id) === stId
      );
      if (stOutsource.length > 0) {
        nextOutsourceByStudio[stId] = stOutsource.map((r) => {
          const rawSlots = Array.isArray(r.freelancers)
            ? (r.freelancers as Array<
                OutsourceFreelancerSlot & {
                  isDone?: boolean;
                  projectIsDone?: boolean;
                  isPaid?: boolean;
                  projectIsPaid?: boolean;
                  accountId?: string;
                  accountName?: string;
                  platform?: string;
                  briefDate?: string;
                  deadline?: string;
                  details?: string;
                  focusAreas?: string[];
                  notes?: string;
                }
              >)
            : [];
          const primarySlot = rawSlots[0];
          const hasPerArtistPaid =
            primarySlot?.projectIsPaid !== undefined ||
            rawSlots.some((s, idx) => idx > 0 && typeof s.isPaid === 'boolean');
          const legacyProjectPaid = Boolean(primarySlot?.isPaid);

          const normalizedHydratedSlots: OutsourceFreelancerSlot[] = rawSlots.map(
            (s, idx) => {
              const slotIsDone = resolveOutsourceSlotIsDone(s);
              const slotIsPaid = hasPerArtistPaid
                ? Boolean(s.isPaid)
                : legacyProjectPaid;
              return {
                id: s.id || `${r.id}-fl-${idx + 1}`,
                freelancerName: s.freelancerName ? String(s.freelancerName) : '',
                roleTag: s.roleTag ? String(s.roleTag) : '',
                progress:
                  (s.progress as OutsourceSlotProgress) ||
                  (slotIsDone ? 'Done' : 'WIP'),
                isDone: slotIsDone,
                isPaid: slotIsPaid,
                dealFeeUSD: roundUsd(Number(s.dealFeeUSD) || 0),
                dealFeeIDR: Math.max(0, safeIDR(Number(s.dealFeeIDR) || 0)),
                executorType: s.executorType,
              };
            }
          );
          const derivedFlags = deriveOutsourceProjectFlags(
            normalizedHydratedSlots,
            {
              isDone:
                primarySlot?.projectIsDone !== undefined
                  ? Boolean(primarySlot.projectIsDone)
                  : false,
              isPaid:
                primarySlot?.projectIsPaid !== undefined
                  ? Boolean(primarySlot.projectIsPaid)
                  : legacyProjectPaid,
            }
          );
          const resolvedProjectDone =
            normalizedHydratedSlots.length > 0
              ? derivedFlags.isDone
              : Boolean(primarySlot?.projectIsDone);
          const resolvedProjectPaid =
            normalizedHydratedSlots.length > 0
              ? derivedFlags.isPaid
              : primarySlot?.projectIsPaid !== undefined
                ? Boolean(primarySlot.projectIsPaid)
                : legacyProjectPaid;
          const slotAccId = (primarySlot?.accountId ?? '').trim();
          const slotAccName = (primarySlot?.accountName ?? '').trim();
          const matchedAcc =
            studioRec.accounts.find((a) =>
              matchesAccountIdentity(
                { accountId: slotAccId, accountName: slotAccName },
                a,
                studioRec.accounts
              )
            ) ??
            resolveHydratedAccountId(slotAccId, studioRec.accounts, {
              platform: primarySlot?.platform,
              accountNameHint: slotAccName,
            }).matchedAcc ??
            (slotAccName
              ? studioRec.accounts.find(
                  (a) =>
                    a.name.trim().toLowerCase() === slotAccName.toLowerCase() ||
                    cleanOutsourceAccountDisplayName(a.name).toLowerCase() ===
                      cleanOutsourceAccountDisplayName(slotAccName).toLowerCase()
                )
              : undefined);
          const dbBriefDate = (
            r as { brief_date?: string | null }
          ).brief_date?.trim();
          const resolvedBriefDate =
            (primarySlot?.briefDate ?? '').trim() ||
            dbBriefDate ||
            `${payload.periodKey}-01`;
          return {
            id: r.id,
            studioId: stId,
            accountId: matchedAcc?.id ?? (slotAccId || undefined),
            orderId: r.order_id ?? null,
            createdBy: r.created_by ?? null,
            briefDate: resolvedBriefDate,
            clientName: r.project_title.split('—')[1]?.trim() ?? '',
            platform:
              (primarySlot?.platform as MarketPlatform) ||
              matchedAcc?.platform ||
              'VGen',
            accountName: slotAccName || matchedAcc?.name || '',
            freelancerName: primarySlot?.freelancerName
              ? String(primarySlot.freelancerName)
              : '',
            product: r.project_title.split('—')[0]?.trim() ?? r.project_title,
            details: primarySlot?.details ?? '',
            executorType:
              (primarySlot?.executorType as
                | 'Freelance Dalam'
                | 'Freelance Luar') || 'Freelance Luar',
            deadline: primarySlot?.deadline ?? '',
            realValueUSD: roundUsd(Number(r.real_value_usd) || 0),
            budgetFeeIDR: usdToIdr(Number(r.max_budget_usd) || 0, fx),
            dealFeeIDR: usdToIdr(Number(r.total_deal_usd) || 0, fx),
            focusAreas: Array.isArray(primarySlot?.focusAreas)
              ? primarySlot.focusAreas
              : [],
            freelancers:
              normalizedHydratedSlots.length > 0
                ? normalizedHydratedSlots
                : undefined,
            isDone: resolvedProjectDone,
            isPaid: resolvedProjectPaid,
            notes: primarySlot?.notes || undefined,
          };
        });
      }
    }

    dailyByPeriodCache.set(payload.periodKey, {
      inboxEntries: nextInboxByStudio,
      orderEntries: nextOrdersByStudio,
      outsourceEntries: nextOutsourceByStudio,
    });

    // For non-baseline OPEN months, also reconcile studio weekly totals strictly from live orders/inboxes
    const activePeriodStatusForLazy = liveMetaCache.monthlyPeriods.find(
      (p) => p.period_key === payload.periodKey
    )?.status;
    if (isNonBaselinePeriod && activePeriodStatusForLazy === 'OPEN') {
      const nextMonthRecords: Record<StudioId, StudioMonthlyRecord> = {
        ...effectiveMonthBucket,
      };
      for (const stId of STUDIO_LIST) {
        const curRec =
          effectiveMonthBucket[stId] ??
          getSafeStudioMonthlyRecord(base, effectiveMonth, stId);
        const stSynced = syncOrderAndInboxToStudioRecord(
          curRec,
          nextOrdersByStudio[stId] ?? [],
          nextInboxByStudio[stId] ?? []
        );
        const prevAccById = new Map(curRec.accounts.map((a) => [a.id, a]));
        nextMonthRecords[stId] = {
          ...stSynced,
          accounts: stSynced.accounts.map((acc) => {
            const prevAcc = prevAccById.get(acc.id);
            if (!prevAcc) return acc;
            const accIdLow = acc.id.trim().toLowerCase();
            const hasDailyOrders = (nextOrdersByStudio[stId] ?? []).some(
              (o) => (o.accountId ?? '').trim().toLowerCase() === accIdLow
            );
            const hasDailyInboxes = (nextInboxByStudio[stId] ?? []).some(
              (i) => (i.accountId ?? '').trim().toLowerCase() === accIdLow
            );
            if (hasDailyOrders || hasDailyInboxes) return acc;
            return {
              ...acc,
              ordersDetail: prevAcc.ordersDetail,
              last7Days: prevAcc.last7Days,
            };
          }),
        };
      }
      // Re-apply any Studio Extras cached concurrently while daily lazy hydration was in-flight
      for (const stId of STUDIO_LIST) {
        const cachedExtra = hydratedStudioExtrasByKey.get(`${payload.periodKey}::${stId}`);
        if (!cachedExtra) continue;
        const rec = nextMonthRecords[stId];
        if (!rec) continue;
        const extras = cachedExtra.extras;
        if (!extras) continue;
        const nextNotes =
          Array.isArray(extras.ffAdditionalNotes) && extras.ffAdditionalNotes.length > 0
            ? extras.ffAdditionalNotes
            : rec.notes;
        const overrides = extras.nominalIdrOverrides;
        const nextAccounts = overrides
          ? rec.accounts.map((acc) => {
              const rawVal = overrides[acc.id];
              if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0) {
                return { ...acc, nominalIdrOverride: Math.round(rawVal) };
              }
              return acc;
            })
          : rec.accounts;
        if (nextNotes !== rec.notes || nextAccounts !== rec.accounts) {
          nextMonthRecords[stId] = {
            ...rec,
            notes: nextNotes,
            accounts: nextAccounts,
          };
        }
      }
      if (!payload.hadError && corePeriodCache.has(payload.periodKey)) {
        corePeriodCache.set(payload.periodKey, nextMonthRecords);
      }
      return {
        ...base,
        records: {
          ...base.records,
          [effectiveMonth]: nextMonthRecords,
        },
        inboxEntries: nextInboxByStudio,
        orderEntries: nextOrdersByStudio,
        outsourceEntries: nextOutsourceByStudio,
      };
    }

    return {
      ...base,
      inboxEntries: nextInboxByStudio,
      orderEntries: nextOrdersByStudio,
      outsourceEntries: nextOutsourceByStudio,
    };
  }

  if (payload.module === 'manifests') {
    recordSeenDbStudioIdsFromRows(payload.manifests);
    const nextManifests = { ...base.manifestSubmissions };
    for (const mf of payload.manifests ?? []) {
      const stId = resolveStudioIdFromDb(mf.studio_id);
      if (!stId) continue;
      const key = getManifestSubmissionKey(stId, effectiveMonth);
      nextManifests[key] = {
        studioId: stId,
        periodKey: effectiveMonth,
        submittedAt: mf.submitted_at,
        submittedBy: mf.submitted_by ?? 'Koordinator',
        content: mf.content,
      };
    }
    return { ...base, manifestSubmissions: nextManifests };
  }

  if (payload.module === 'renstra') {
    recordSeenDbStudioIdsFromRows(payload.renstraItems);
    const items = (payload.renstraItems ?? []).filter(
      (ren) => !ren.period_key || ren.period_key === payload.periodKey
    );
    // Strict per-month isolation: NEVER carry over another month's monthlyGoal,
    // actionPlan, strategicNotes, or boardColumns into an empty/new month.
    // Only October 2026 baseline preserves seed data when DB has 0 rows.
    const nextRenstraByStudio: Record<StudioId, StudioRenstraProfile> =
      payload.periodKey === '2026-10' && items.length === 0
        ? (base.renstraByPeriod?.['2026-10'] ?? { ...base.renstraByStudio })
        : createEmptyRenstraByStudioMap();

    const periodPrefix = `${payload.periodKey}::`;
    for (const key of Array.from(hydratedRenstraRowIdByKey.keys())) {
      if (key.startsWith(periodPrefix)) {
        hydratedRenstraRowIdByKey.delete(key);
      }
    }
    for (const key of Array.from(hydratedRenstraTargetUsdByKey.keys())) {
      if (key.startsWith(periodPrefix)) {
        hydratedRenstraTargetUsdByKey.delete(key);
      }
    }

    // Pass 1: profile rows (monthlyGoal, actionPlan, strategicNotes)
    for (const ren of items) {
      if (isRenstraBoardDbRow(ren)) continue;
      const stId = resolveStudioIdFromDb(ren.studio_id);
      if (!stId) continue;
      const slug = STUDIO_ID_TO_SLUG[stId];
      const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);
      const profileKey = `${payload.periodKey}::${dbStudioId}::profile`;
      if (ren.id) hydratedRenstraRowIdByKey.set(profileKey, ren.id);
      hydratedRenstraTargetUsdByKey.set(
        profileKey,
        roundUsd(Number(ren.target_usd) || 0)
      );
      nextRenstraByStudio[stId] = {
        ...nextRenstraByStudio[stId],
        monthlyGoal: ren.title ?? '',
        actionPlan: (ren.action_plan ?? '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        strategicNotes: (ren.monthly_notes ?? '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      };
    }
    // Pass 2: dedicated Execution Board rows (`status = 'Board'` / `title = '__RENSTRA_BOARD_V1__'`)
    for (const ren of items) {
      if (!isRenstraBoardDbRow(ren)) continue;
      const stId = resolveStudioIdFromDb(ren.studio_id);
      if (!stId) continue;
      const slug = STUDIO_ID_TO_SLUG[stId];
      const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);
      const boardKey = `${payload.periodKey}::${dbStudioId}::board`;
      if (ren.id) hydratedRenstraRowIdByKey.set(boardKey, ren.id);
      const decodedCols = decodeRenstraBoardColumns(ren.action_plan);
      if (decodedCols !== null) {
        const cur = nextRenstraByStudio[stId] ?? {
          monthlyGoal: '',
          actionPlan: [],
          strategicNotes: [],
        };
        nextRenstraByStudio[stId] = {
          ...cur,
          boardColumns: decodedCols,
        };
      }
    }
    renstraByPeriodCache.set(payload.periodKey, nextRenstraByStudio);
    return {
      ...base,
      renstraByStudio: nextRenstraByStudio,
      renstraByPeriod: {
        ...(base.renstraByPeriod ?? {}),
        [payload.periodKey]: nextRenstraByStudio,
      },
    };
  }

  if (payload.module === 'sop' && (payload.sopDocs ?? []).length > 0) {
    const nextSopBlocks = payload.sopDocs!.map((doc) => {
      let parsed: {
        tag?: string;
        content?: string;
        bullets?: string[];
        updatedBy?: string;
      } = {};
      try {
        parsed = JSON.parse(doc.content) as typeof parsed;
      } catch {
        parsed = { content: doc.content };
      }
      const section: SopSectionId =
        doc.category === 'admin_koordinator' ||
        doc.category === 'menjalankan_akun' ||
        doc.category === 'aturan_studio'
          ? doc.category
          : 'aturan_studio';
      return {
        id: doc.id,
        section,
        title: doc.title,
        tag: parsed.tag ?? 'SOP',
        content: parsed.content ?? doc.content,
        bullets: Array.isArray(parsed.bullets) ? parsed.bullets : [],
        updatedAt: doc.updated_at?.slice(0, 10) ?? '2026-10-01',
        updatedBy: parsed.updatedBy ?? 'Tim Manajemen Santher',
      };
    });
    return { ...base, sopBlocks: nextSopBlocks };
  }

  return base;
}

export async function ensureAdminUsersRosterLoaded(
  force = false
): Promise<void> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return;
  if (adminRosterLoaded && !force && liveMetaCache.dbUsers.length > 1) return;

  const masterUsers = await fetchAdminUsersRosterFromServer();
  if (masterUsers.length === 0) return;
  adminRosterLoaded = true;

  const dbProfiles: ViewerProfile[] = masterUsers
    .map(dbUserToViewerProfile);

  const curState = readWorkspaceStore();
  const nextAvatars: Record<string, string> = {};
  for (const [key, val] of Object.entries(curState.personAvatarsByKey ?? {})) {
    if (isRealAvatarPhotoUrl(val)) {
      nextAvatars[key] = val;
    }
  }
  for (const dbProf of dbProfiles) {
    const emailLow = normalizePersonKey(dbProf.email);
    const nameLow = normalizePersonKey(dbProf.name);
    if (isRealAvatarPhotoUrl(dbProf.avatarUrl)) {
      if (emailLow) nextAvatars[`email:${emailLow}`] = dbProf.avatarUrl;
      if (nameLow) nextAvatars[`name:${nameLow}`] = dbProf.avatarUrl;
    } else {
      if (emailLow) delete nextAvatars[`email:${emailLow}`];
      if (nameLow) delete nextAvatars[`name:${nameLow}`];
    }
  }
  memoryCache = { ...curState, personAvatarsByKey: nextAvatars };
  notifyStoreListeners(memoryCache);
  updateLiveMeta({ dbUsers: dbProfiles });
}

export async function ensureWorkspaceModuleLoaded(
  moduleName: LazyPeriodModule,
  force = false
): Promise<void> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return;

  // Wait for in-flight Phase 1 period & auth resolution so mount calls NEVER fetch
  // against the pre-boot fallback period ('2026-11') when the real open period is newer (e.g. '2026-12').
  if (inFlightPhase1Promise) {
    await inFlightPhase1Promise.catch(() => {});
  }

  const requestedPeriodKey = liveMetaCache.activePeriodKey || '2026-10';
  const reqSeq = activePeriodSwitchSeq;
  const cacheKey =
    moduleName === 'sop' ? 'global:sop' : `${requestedPeriodKey}:${moduleName}`;
  if (!force && isModuleCacheValid(cacheKey)) return;

  if (force && moduleName === 'daily') {
    dailyByPeriodCache.delete(requestedPeriodKey);
    loadedPeriodModules.delete(cacheKey);
    moduleLoadedAt.delete(cacheKey);
    inFlightModuleLoads.delete(cacheKey);
  }

  const existingPromise = inFlightModuleLoads.get(cacheKey);
  if (existingPromise) {
    await existingPromise;
    return;
  }

  let job!: Promise<void>;
  job = (async () => {
    const seqBefore = storeMutationSeq;
    const periodBefore = requestedPeriodKey;
    const switchSeqBefore = reqSeq;
    const isSliceDirtiedAfterFetch = (slice: string) =>
      (lastMutationSeqBySlice.get(slice) ?? 0) > seqBefore;
    const hasDirtiedModuleSlices = (): boolean =>
      moduleName === 'daily'
        ? isSliceDirtiedAfterFetch('inboxEntries') ||
          isSliceDirtiedAfterFetch('orderEntries') ||
          isSliceDirtiedAfterFetch('outsourceEntries') ||
          isSliceDirtiedAfterFetch('records')
        : moduleName === 'renstra'
          ? isSliceDirtiedAfterFetch('renstraByStudio')
          : moduleName === 'sop'
            ? isSliceDirtiedAfterFetch('sopBlocks')
            : moduleName === 'manifests'
              ? isSliceDirtiedAfterFetch('manifestSubmissions')
              : false;
    try {
      const payload = await fetchLazyModuleDataFromSupabase(
        periodBefore,
        moduleName
      );
      if (!payload) {
        return;
      }

      const periodAfter = liveMetaCache.activePeriodKey || '2026-10';
      const periodSwitched =
        moduleName !== 'sop' &&
        (switchSeqBefore !== activePeriodSwitchSeq ||
          periodAfter !== periodBefore);

      if (periodSwitched) {
        // Stale period response ignored for active UI; only warm period cache if no concurrent mutation occurred and fetch had no error
        if (storeMutationSeq === seqBefore && !pendingRollbackBaseline) {
          if (payload.module === 'daily') {
            const staleCur = readWorkspaceStore();
            const parsed = applyLazyModulePayloadToStore(
              staleCur,
              payload,
              resolveFxRate(staleCur.fxRate)
            );
            dailyByPeriodCache.set(periodBefore, {
              inboxEntries: parsed.inboxEntries,
              orderEntries: parsed.orderEntries,
              outsourceEntries: parsed.outsourceEntries,
            });
            if (!payload.hadError) {
              markModuleLoaded(cacheKey);
            }
          } else if (payload.module === 'renstra') {
            const staleCur = readWorkspaceStore();
            const parsed = applyLazyModulePayloadToStore(
              staleCur,
              payload,
              resolveFxRate(staleCur.fxRate)
            );
            renstraByPeriodCache.set(periodBefore, parsed.renstraByStudio);
            if (!payload.hadError) {
              markModuleLoaded(cacheKey);
            }
          }
        }
        return;
      }

      // Re-evaluate mutation sequence & dirty slices STRICTLY AFTER await resolves
      const canApply = shouldApplyPostAwaitServerPayload({
        seqBefore,
        seqAfter: storeMutationSeq,
        periodBefore,
        periodAfter,
        switchSeqBefore,
        switchSeqAfter: activePeriodSwitchSeq,
        hasPendingRollback: Boolean(pendingRollbackBaseline),
        hasDirtiedSlice: hasDirtiedModuleSlices(),
        ignorePeriodMatch: moduleName === 'sop',
      });
      if (!canApply) {
        return;
      }

      const cur = readWorkspaceStore();
      const merged = applyLazyModulePayloadToStore(
        cur,
        payload,
        resolveFxRate(cur.fxRate)
      );
      memoryCache = merged;
      notifyStoreListeners(merged);
      if (!payload.hadError) {
        markModuleLoaded(cacheKey);
      }
    } finally {
      if (inFlightModuleLoads.get(cacheKey) === job) {
        inFlightModuleLoads.delete(cacheKey);
      }
    }
  })();

  inFlightModuleLoads.set(cacheKey, job);
  await job;
}

/**
 * Forces a clean cache invalidation + live Supabase reload of the Daily Sheet slice
 * (`inbox_entries`, `order_entries`, `outsource_projects`) for `explicitPeriodKey`
 * (or the currently active period) so newly carried-over rows appear immediately.
 */
export async function refreshWorkspaceDailyPeriod(
  explicitPeriodKey?: string
): Promise<void> {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return;
  await flushPendingSupabaseSync();

  const targetKey = explicitPeriodKey || liveMetaCache.activePeriodKey || '2026-10';
  const cacheKey = `${targetKey}:daily`;
  dailyByPeriodCache.delete(targetKey);
  loadedPeriodModules.delete(cacheKey);
  moduleLoadedAt.delete(cacheKey);
  loadedCorePeriods.delete(targetKey);
  corePeriodLoadedAt.delete(targetKey);
  inFlightModuleLoads.delete(cacheKey);

  const seqBefore = storeMutationSeq;
  const switchSeqBefore = activePeriodSwitchSeq;
  const periodBefore = targetKey;

  const payload = await fetchLazyModuleDataFromSupabase(periodBefore, 'daily');
  if (!payload) return;

  const periodAfter = liveMetaCache.activePeriodKey || '2026-10';
  const isSliceDirtiedAfterFetch =
    (lastMutationSeqBySlice.get('inboxEntries') ?? 0) > seqBefore ||
    (lastMutationSeqBySlice.get('orderEntries') ?? 0) > seqBefore ||
    (lastMutationSeqBySlice.get('outsourceEntries') ?? 0) > seqBefore ||
    (lastMutationSeqBySlice.get('records') ?? 0) > seqBefore;

  if (
    !shouldApplyPostAwaitServerPayload({
      seqBefore,
      seqAfter: storeMutationSeq,
      periodBefore,
      periodAfter,
      switchSeqBefore,
      switchSeqAfter: activePeriodSwitchSeq,
      hasPendingRollback: Boolean(pendingRollbackBaseline),
      hasDirtiedSlice: isSliceDirtiedAfterFetch,
    })
  ) {
    return;
  }

  const cur = readWorkspaceStore();
  const merged = applyLazyModulePayloadToStore(
    cur,
    payload,
    resolveFxRate(cur.fxRate)
  );
  dailyByPeriodCache.set(targetKey, {
    inboxEntries: merged.inboxEntries,
    orderEntries: merged.orderEntries,
    outsourceEntries: merged.outsourceEntries,
  });
  markModuleLoaded(cacheKey);

  if ((liveMetaCache.activePeriodKey || '2026-10') === targetKey) {
    memoryCache = merged;
    notifyStoreListeners(merged);
  }
}

function buildBlankStudioAccount(params: {
  id: string;
  name: string;
  platform: MarketPlatform;
  adminName?: string;
  picUserId?: string | null;
  status?: StudioAccount['status'];
}): StudioAccount {
  const cleanName = params.name.trim() || 'Akun';
  const cleanPlatform = (params.platform || 'VGen').trim() || 'VGen';
  const cleanHandle = `${cleanPlatform
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}.com/${cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`;
  return {
    id: params.id,
    name: cleanName,
    adminName: params.adminName?.trim() || 'Belum ditugaskan',
    picUserId: params.picUserId ?? null,
    status: params.status ?? 'Active',
    platform: cleanPlatform,
    handle: cleanHandle,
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
      newChatNotes: `Akun ${cleanName} (${cleanPlatform})`,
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

function hydrateLiveAccountsIntoRecords(
  base: WorkspaceStoreState,
  dbAccounts: DbAccountRow[],
  dbUsers: ViewerProfile[]
): WorkspaceStoreState {
  if (!dbAccounts || dbAccounts.length === 0) return base;

  const nextRecords = { ...base.records };
  let anyChanged = false;
  for (const m of Object.keys(nextRecords) as MonthKey[]) {
    const monthRec = nextRecords[m];
    if (!monthRec) continue;
    const updatedMonthRec = hydrateLiveAccountsIntoMonthBucketMap(
      monthRec,
      dbAccounts,
      dbUsers
    );
    if (updatedMonthRec !== monthRec) {
      nextRecords[m] = updatedMonthRec;
      anyChanged = true;
    }
  }

  return anyChanged
    ? {
        ...base,
        records: nextRecords,
      }
    : base;
}

/**
 * Pure helper: hydrates `studioProfiles` directly from `public.studios` AND synchronizes
 * `records[month][canonicalId].coordinator` across all loaded months so stale seed names
 * (`INITIAL_STUDIOS` / `STUDIO_COORDINATORS`) NEVER override live Administrasi Studio data.
 */
export function mergeDbStudiosIntoState(
  state: WorkspaceStoreState,
  dbStudios: readonly DbStudioRow[],
  studioStatusMap?: StudioStatusMap
): WorkspaceStoreState {
  const statusMap = normalizeStudioStatusMap(studioStatusMap);
  const hasStatusOverrides = Object.keys(statusMap).length > 0;
  if ((!Array.isArray(dbStudios) || dbStudios.length === 0) && !hasStatusOverrides) {
    return state;
  }

  const mergedProfiles: Record<string, StudioAdminProfile> = {
    ...(state.studioProfiles ?? buildSeedStudioProfiles()),
  };
  const updatedCoordByStudio = new Map<StudioId, string>();

  for (const dbSt of dbStudios ?? []) {
    const slug = normalizeDbStudioIdToSlug(dbSt.id) as StudioSlug;
    const canonicalId = STUDIO_SLUG_TO_ID[slug] ?? dbSt.name;
    const existing = mergedProfiles[canonicalId];
    const cleanCoord =
      sanitizeCoordinatorDisplayName(dbSt.coordinator_name) ||
      sanitizeCoordinatorDisplayName(existing?.coordinator) ||
      '-';
    const cleanLogo =
      typeof dbSt.logo_url === 'string' && dbSt.logo_url.trim().length > 0
        ? dbSt.logo_url.trim()
        : existing?.logoUrl;

    const statusKey = resolveStudioArchiveKey(slug || dbSt.id);
    const resolvedStatus =
      statusKey && statusMap[statusKey] !== undefined
        ? statusMap[statusKey]
        : dbSt.status !== undefined
          ? normalizeStudioStatus(dbSt.status)
          : (existing?.status ?? 'Aktif');

    mergedProfiles[canonicalId] = {
      id: canonicalId,
      slug: slug || dbSt.id,
      name: (dbSt.name ?? '').trim() || existing?.name || canonicalId,
      unitType: dbSt.unit_type === 'Project' ? 'project' : 'studio',
      coordinator: cleanCoord,
      niche: (dbSt.niche ?? '').trim() || existing?.niche || '',
      activeMarkets:
        Array.isArray(dbSt.markets) && dbSt.markets.length > 0
          ? dbSt.markets
          : (existing?.activeMarkets ?? ['VGen']),
      status: resolvedStatus,
      logoUrl: cleanLogo,
    };

    if (STUDIO_LIST.includes(canonicalId as StudioId) && cleanCoord !== '-') {
      updatedCoordByStudio.set(canonicalId as StudioId, cleanCoord);
    }
  }

  if (hasStatusOverrides) {
    for (const [profKey, prof] of Object.entries(mergedProfiles)) {
      const archiveKey = resolveStudioArchiveKey(prof.slug || prof.id);
      if (archiveKey && statusMap[archiveKey] !== undefined) {
        mergedProfiles[profKey] = {
          ...prof,
          status: statusMap[archiveKey],
        };
      }
    }
  }

  let nextRecords = state.records;
  if (updatedCoordByStudio.size > 0) {
    let anyRecordChanged = false;
    const mappedRecords = { ...state.records };
    for (const month of Object.keys(mappedRecords) as MonthKey[]) {
      const monthRec = mappedRecords[month];
      if (!monthRec) continue;
      let monthChanged = false;
      const nextMonthRec = { ...monthRec };
      for (const [stId, coord] of Array.from(updatedCoordByStudio.entries())) {
        const curSt = monthRec[stId];
        if (curSt && curSt.coordinator !== coord) {
          nextMonthRec[stId] = { ...curSt, coordinator: coord };
          monthChanged = true;
        }
      }
      if (monthChanged) {
        mappedRecords[month] = nextMonthRec;
        anyRecordChanged = true;
      }
    }
    if (anyRecordChanged) {
      nextRecords = mappedRecords;
    }
  }

  return {
    ...state,
    records: nextRecords,
    studioProfiles: mergedProfiles,
  };
}

async function loadAndApplyCorePeriodFromSupabase(params: {
  periodKey: string;
  periodRow?: DbMonthlyPeriodRow;
  force?: boolean;
  switchSeqBefore: number;
}): Promise<void> {
  const { periodKey, periodRow, force = false, switchSeqBefore } = params;
  if (!force && isCorePeriodCacheValid(periodKey)) {
    updateLiveMeta({
      loadedPeriodKeys: Array.from(loadedCorePeriods),
    });
    return;
  }

  const existing = inFlightCorePeriodLoads.get(periodKey);
  if (existing) {
    if (!force) {
      await existing;
      return;
    }
    await existing.catch(() => {});
  }

  const job = (async () => {
    const coreFetchSeq = storeMutationSeq;
    const corePeriodBefore = periodKey;
    const coreSwitchSeqBefore = switchSeqBefore;
    const corePayload = await fetchCorePeriodDataFromSupabase(corePeriodBefore, {
      isOpenPeriod: periodRow?.status === 'OPEN',
    });

    const periodAfterCore = liveMetaCache.activePeriodKey || '2026-10';
    if (
      coreSwitchSeqBefore !== activePeriodSwitchSeq ||
      periodAfterCore !== corePeriodBefore
    ) {
      return;
    }

    const latestState = readWorkspaceStore();
    const canApplyCore =
      Boolean(corePayload) &&
      shouldApplyPostAwaitServerPayload({
        seqBefore: coreFetchSeq,
        seqAfter: storeMutationSeq,
        periodBefore: corePeriodBefore,
        periodAfter: periodAfterCore,
        switchSeqBefore: coreSwitchSeqBefore,
        switchSeqAfter: activePeriodSwitchSeq,
        hasPendingRollback: Boolean(pendingRollbackBaseline),
      });

    if (canApplyCore && corePayload) {
      const mergedState = applyCorePeriodPayloadToStore(
        latestState,
        corePayload,
        periodRow
      );
      if (!corePayload.hadPartialError) {
        markCorePeriodLoaded(corePeriodBefore);
      }
      memoryCache = mergedState;
      notifyStoreListeners(mergedState);
      updateLiveMeta((prev) => ({
        ...prev,
        loadedPeriodKeys: Array.from(loadedCorePeriods),
        monthlySnapshots: {
          ...prev.monthlySnapshots,
          [corePeriodBefore]: corePayload.snapshots,
        },
      }));
    } else {
      updateLiveMeta({
        loadedPeriodKeys: Array.from(loadedCorePeriods),
      });
    }
  })().finally(() => {
    if (inFlightCorePeriodLoads.get(periodKey) === job) {
      inFlightCorePeriodLoads.delete(periodKey);
    }
  });

  inFlightCorePeriodLoads.set(periodKey, job);
  await job;
}

export async function hydrateWorkspaceFromSupabase(
  force = false
): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!legacyStoragePurged) {
    legacyStoragePurged = true;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }

  if (!force && inFlightHydrationPromise) {
    await inFlightHydrationPromise;
    return;
  }
  if (
    hydrationStarted &&
    !force &&
    isCorePeriodCacheValid(liveMetaCache.activePeriodKey || '2026-11')
  ) {
    return;
  }

  if (force && inFlightHydrationPromise) {
    await inFlightHydrationPromise.catch(() => {});
  }

  hydrationStarted = true;
  registerWindowFlushListeners();

  let resolvePhase1!: () => void;
  const phase1Promise = new Promise<void>((resolve) => {
    resolvePhase1 = resolve;
  });
  const markPhase1Settled = () => {
    if (inFlightPhase1Promise === phase1Promise) {
      inFlightPhase1Promise = null;
    }
    resolvePhase1();
  };
  inFlightPhase1Promise = phase1Promise;

  const runHydration = (async () => {
    if (force) {
      await flushPendingSupabaseSync();
    }

    if (!isSupabaseConfigured()) {
      const offlineKey = liveMetaCache.activePeriodKey || '2026-11';
      markCorePeriodLoaded(offlineKey);
      updateLiveMeta({
        liveHydrated: true,
        liveStudiosLoaded: true,
        loadedPeriodKeys: Array.from(loadedCorePeriods),
        isAuthHydrated: true,
      });
      updateSyncMeta({ syncStatus: 'idle' });
      markPhase1Settled();
      return;
    }

    const phase1SeqBefore = storeMutationSeq;
    const phase1PeriodBefore = liveMetaCache.activePeriodKey;
    const phase1SwitchSeqBefore = activePeriodSwitchSeq;
    updateSyncMeta({ syncStatus: 'syncing', syncError: null });
    try {
      // PHASE 1 — Fast Parallel Auth + Master Bootstrap.
      // Unblocks `isAuthHydrated: true` and resolves activePeriodKey cleanly before any lazy modules fetch!
      const visibilityPromise = new Promise<
        Awaited<ReturnType<typeof fetchModuleVisibilityFromServer>>
      >((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (!done) {
            done = true;
            resolve({
              visibility: { ...DEFAULT_MODULE_VISIBILITY },
              persisted: false,
              migrationPending: false,
            });
          }
        }, 4000);
        void fetchModuleVisibilityFromServer()
          .then((res) => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(res);
            }
          })
          .catch(() => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve({
                visibility: { ...DEFAULT_MODULE_VISIBILITY },
                persisted: false,
                migrationPending: false,
              });
            }
          });
      });

      const maintenancePromise = new Promise<
        Awaited<ReturnType<typeof fetchMaintenanceModeFromServer>>
      >((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (!done) {
            done = true;
            resolve({
              maintenance: liveMetaCache.maintenanceMode,
              persisted: false,
            });
          }
        }, 4000);
        void fetchMaintenanceModeFromServer()
          .then((res) => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(res);
            }
          })
          .catch(() => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve({
                maintenance: liveMetaCache.maintenanceMode,
                persisted: false,
              });
            }
          });
      });

      const [masterSettled, visibilitySettled, maintenanceSettled] =
        await Promise.allSettled([
          fetchMasterDataFromSupabase({ includeUsers: force }),
          visibilityPromise,
          maintenancePromise,
        ]);

      const master: LiveMasterSnapshot =
        masterSettled.status === 'fulfilled'
          ? masterSettled.value
          : {
              currentUser: liveMetaCache.dbCurrentUser,
              studios: [],
              accounts: [],
              users: [],
              monthlyPeriods: liveMetaCache.monthlyPeriods,
              hadTimeout: false,
            };
      const visibilityRes =
        visibilitySettled.status === 'fulfilled'
          ? visibilitySettled.value
          : {
              visibility: liveMetaCache.moduleVisibility,
              migrationPending: liveMetaCache.moduleVisibilityMigrationPending,
            };
      const maintenanceRes =
        maintenanceSettled.status === 'fulfilled'
          ? maintenanceSettled.value
          : {
              maintenance: liveMetaCache.maintenanceMode,
            };

      const applyMasterSnapshotToStore = (
        snap: LiveMasterSnapshot,
        allowPeriodResolve: boolean
      ): {
        activePeriodKey: string;
        periodRow: DbMonthlyPeriodRow | undefined;
      } => {
        if (snap.studios.length > 0) {
          knownDbStudioIds.clear();
          for (const s of snap.studios) {
            if (s.id) knownDbStudioIds.add(s.id);
          }
        }
        if (snap.accounts.length > 0) {
          knownDbAccountIds.clear();
          for (const a of snap.accounts) {
            if (a.id) knownDbAccountIds.add(a.id);
            if (a.studio_id) knownDbStudioIds.add(a.studio_id);
          }
        }

        const sortedPeriods = sortPeriodsDescending(
          snap.monthlyPeriods.length > 0
            ? snap.monthlyPeriods
            : liveMetaCache.monthlyPeriods
        );
        const userSwitchedDuringPhase1 =
          activePeriodSwitchSeq !== phase1SwitchSeqBefore;
        const resolvedPeriodKey = !allowPeriodResolve
          ? liveMetaCache.activePeriodKey || '2026-11'
          : (userSwitchedDuringPhase1 || userSelectedPeriodExplicitly) &&
              sortedPeriods.some(
                (p) => p.period_key === liveMetaCache.activePeriodKey
              )
            ? liveMetaCache.activePeriodKey
            : userSwitchedDuringPhase1 && liveMetaCache.activePeriodKey
              ? liveMetaCache.activePeriodKey
              : resolveDefaultOpenPeriodKey(sortedPeriods);

        const resolvedPeriodRow = sortedPeriods.find(
          (p) => p.period_key === resolvedPeriodKey
        );

        let nextState = readWorkspaceStore();
        const resolvedMonthLabel = getMonthKeyForPeriodKey(
          resolvedPeriodKey,
          nextState.activeMonth
        );
        const resolvedFx = resolveFxRate(
          resolvedPeriodRow?.fx_rate ?? nextState.fxRate
        );
        const ensuredMonthRecords = ensureMonthRecordsBucket(
          nextState.records,
          resolvedMonthLabel,
          resolvedFx
        );
        const isolatedRenstra =
          renstraByPeriodCache.get(resolvedPeriodKey) ??
          nextState.renstraByPeriod?.[resolvedPeriodKey] ??
          (resolvedPeriodKey === '2026-10'
            ? (getDefaultWorkspaceStore().renstraByPeriod?.['2026-10'] ??
              createEmptyRenstraByStudioMap())
            : createEmptyRenstraByStudioMap());
        const phase1Daily =
          resolvedPeriodKey === '2026-10'
            ? (dailyByPeriodCache.get('2026-10') ?? {
                inboxEntries: nextState.inboxEntries,
                orderEntries: nextState.orderEntries,
                outsourceEntries: nextState.outsourceEntries,
              })
            : (dailyByPeriodCache.get(resolvedPeriodKey) ?? {
                inboxEntries: createEmptyStudioArrayMap<InboxProgressEntry>(),
                orderEntries: createEmptyStudioArrayMap<OrderProgressEntry>(),
                outsourceEntries: createEmptyStudioArrayMap<OutsourceEntry>(),
              });
        const phase1Equity =
          resolvedPeriodKey === '2026-10'
            ? (equityByPeriodCache.get('2026-10') ?? nextState.equityItemsByStudio)
            : (equityByPeriodCache.get(resolvedPeriodKey) ??
                createEmptyStudioArrayMap<StudioEquityItem>());

        if (allowPeriodResolve) {
          nextState = {
            ...nextState,
            activeMonth: resolvedMonthLabel,
            fxRate: resolvedFx,
            equityItemsByStudio: phase1Equity,
            inboxEntries: phase1Daily.inboxEntries,
            orderEntries: phase1Daily.orderEntries,
            outsourceEntries: phase1Daily.outsourceEntries,
            renstraByStudio: isolatedRenstra,
            renstraByPeriod: {
              ...(nextState.renstraByPeriod ?? {}),
              [resolvedPeriodKey]: isolatedRenstra,
            },
            records: {
              ...nextState.records,
              [resolvedMonthLabel]: ensuredMonthRecords,
            },
          };
        }

        if (
          snap.studios.length > 0 ||
          (snap.studioStatusMap && Object.keys(snap.studioStatusMap).length > 0)
        ) {
          nextState = mergeDbStudiosIntoState(
            nextState,
            snap.studios,
            snap.studioStatusMap
          );
          for (const [cachedPk, cachedMonthMap] of Array.from(
            corePeriodCache.entries()
          )) {
            if (!cachedMonthMap) continue;
            const syncedMonthMap = { ...cachedMonthMap };
            let changedCached = false;
            for (const stId of STUDIO_LIST) {
              const curRec = syncedMonthMap[stId];
              const liveProf = resolveStudioDisplayProfile(
                nextState.studioProfiles,
                stId
              );
              const cleanCoord = sanitizeCoordinatorDisplayName(
                liveProf?.coordinator
              );
              if (curRec && cleanCoord && curRec.coordinator !== cleanCoord) {
                syncedMonthMap[stId] = { ...curRec, coordinator: cleanCoord };
                changedCached = true;
              }
            }
            if (changedCached) {
              corePeriodCache.set(cachedPk, syncedMonthMap);
            }
          }
        }

        const dbProfiles: ViewerProfile[] = snap.users
                .map(dbUserToViewerProfile);

        const nextAvatarsFromDb: Record<string, string> = {};
        for (const [key, val] of Object.entries(
          nextState.personAvatarsByKey ?? {}
        )) {
          if (isRealAvatarPhotoUrl(val)) {
            nextAvatarsFromDb[key] = val;
          }
        }
        const syncProfileAvatarIntoMap = (prof: ViewerProfile) => {
          const emailLow = normalizePersonKey(prof.email);
          const nameLow = normalizePersonKey(prof.name);
          if (isRealAvatarPhotoUrl(prof.avatarUrl)) {
            if (emailLow) nextAvatarsFromDb[`email:${emailLow}`] = prof.avatarUrl;
            if (nameLow) nextAvatarsFromDb[`name:${nameLow}`] = prof.avatarUrl;
          } else {
            if (emailLow) delete nextAvatarsFromDb[`email:${emailLow}`];
            if (nameLow) delete nextAvatarsFromDb[`name:${nameLow}`];
          }
        };
        for (const dbProf of dbProfiles) {
          syncProfileAvatarIntoMap(dbProf);
        }

        if (snap.currentUser) {
          const realViewer = dbUserToViewerProfile(snap.currentUser);
          syncProfileAvatarIntoMap(realViewer);
          if (
            !dbProfiles.some(
              (p) =>
                p.id === realViewer.id ||
                (p.email &&
                  realViewer.email &&
                  p.email.toLowerCase() === realViewer.email.toLowerCase())
            )
          ) {
            dbProfiles.unshift(realViewer);
          }

          const keepActivePov = Boolean(nextState.povPreviewReturnViewerId);
          if (!keepActivePov) {
            const clamped = resolveClampedStudioForViewer(
              realViewer,
              nextState.activeStudioId,
              nextState.studioProfiles
            );
            const fallbackActiveSlug =
              filterActiveStudios(STUDIO_SLUG_LIST, nextState.studioProfiles)[0] ??
              'synestra';
            const nextSlug: StudioSlug = clamped || fallbackActiveSlug;

            if (typeof window !== 'undefined' && nextSlug) {
              try {
                window.localStorage.setItem('sw_active_studio', nextSlug);
              } catch {
                // Ignore storage errors
              }
            }

            nextState = {
              ...nextState,
              currentViewer: realViewer,
              activeStudioId: nextSlug,
              activeStudio: STUDIO_SLUG_TO_ID[nextSlug],
            };
          } else if (
            isStudioArchived(nextState.activeStudioId, nextState.studioProfiles)
          ) {
            const clampedPov = resolveClampedStudioForViewer(
              nextState.currentViewer,
              null,
              nextState.studioProfiles
            );
            const fallbackSlug =
              clampedPov ||
              filterActiveStudios(STUDIO_SLUG_LIST, nextState.studioProfiles)[0] ||
              nextState.activeStudioId;
            if (typeof window !== 'undefined' && fallbackSlug) {
              try {
                window.localStorage.setItem(
                  'sw_active_studio',
                  fallbackSlug
                );
              } catch {
                // Ignore storage errors
              }
            }
            nextState = {
              ...nextState,
              activeStudioId: fallbackSlug,
              activeStudio: STUDIO_SLUG_TO_ID[fallbackSlug],
            };
          }
        } else if (
          isStudioArchived(nextState.activeStudioId, nextState.studioProfiles)
        ) {
          const clamped = resolveClampedStudioForViewer(
            nextState.currentViewer,
            null,
            nextState.studioProfiles
          );
          const fallbackSlug =
            clamped ||
            filterActiveStudios(STUDIO_SLUG_LIST, nextState.studioProfiles)[0] ||
            nextState.activeStudioId;
          if (typeof window !== 'undefined' && fallbackSlug) {
            try {
              window.localStorage.setItem(
                'sw_active_studio',
                fallbackSlug
              );
            } catch {
              // Ignore storage errors
            }
          }
          nextState = {
            ...nextState,
            activeStudioId: fallbackSlug,
            activeStudio: STUDIO_SLUG_TO_ID[fallbackSlug],
          };
        }

        nextState = {
          ...nextState,
          personAvatarsByKey: nextAvatarsFromDb,
        };

        const resolvedUsersForHydration =
          dbProfiles.length > 1
            ? dbProfiles
            : liveMetaCache.dbUsers.length > 1
              ? liveMetaCache.dbUsers
              : dbProfiles;

        if (snap.accounts.length > 0) {
          lastHydratedDbAccounts = [...snap.accounts];
          lastHydratedDbUsers = [...resolvedUsersForHydration];
          nextState = hydrateLiveAccountsIntoRecords(
            nextState,
            snap.accounts,
            resolvedUsersForHydration
          );
        }

        const canApplyPhase1Data = shouldApplyPostAwaitServerPayload({
          seqBefore: phase1SeqBefore,
          seqAfter: storeMutationSeq,
          periodBefore: phase1PeriodBefore,
          periodAfter: liveMetaCache.activePeriodKey,
          switchSeqBefore: phase1SwitchSeqBefore,
          switchSeqAfter: activePeriodSwitchSeq,
          hasPendingRollback: Boolean(pendingRollbackBaseline),
        });

        if (canApplyPhase1Data) {
          memoryCache = nextState;
          notifyStoreListeners(nextState);
        } else {
          const latestDuringPhase1 = readWorkspaceStore();
          const latestActiveArchived = isStudioArchived(
            latestDuringPhase1.activeStudioId,
            nextState.studioProfiles
          );
          let preservedState: WorkspaceStoreState = {
            ...latestDuringPhase1,
            currentViewer: nextState.currentViewer,
            studioProfiles: nextState.studioProfiles,
            activeStudioId: latestActiveArchived
              ? nextState.activeStudioId
              : latestDuringPhase1.activeStudioId,
            activeStudio: latestActiveArchived
              ? nextState.activeStudio
              : latestDuringPhase1.activeStudio,
            personAvatarsByKey: {
              ...(nextState.personAvatarsByKey ?? {}),
              ...(latestDuringPhase1.personAvatarsByKey ?? {}),
            },
            records: {
              ...latestDuringPhase1.records,
              [latestDuringPhase1.activeMonth]: ensureMonthRecordsBucket(
                latestDuringPhase1.records,
                latestDuringPhase1.activeMonth,
                latestDuringPhase1.fxRate
              ),
            },
          };
          if (snap.accounts.length > 0) {
            preservedState = hydrateLiveAccountsIntoRecords(
              preservedState,
              snap.accounts,
              resolvedUsersForHydration
            );
          }
          memoryCache = preservedState;
          notifyStoreListeners(preservedState);
        }

        const resolvedEarlyRenstraKey =
          snap.renstraEarlyOpenPeriodKey !== undefined
            ? snap.renstraEarlyOpenPeriodKey
            : getRenstraEarlyOpenPeriodKey(sortedPeriods);

        updateLiveMeta({
          monthlyPeriods: sortedPeriods,
          activePeriodKey: resolvedPeriodKey,
          renstraEarlyOpenPeriodKey: resolvedEarlyRenstraKey,
          dbCurrentUser: snap.currentUser ?? liveMetaCache.dbCurrentUser,
          dbUsers:
            dbProfiles.length > 1
              ? dbProfiles
              : liveMetaCache.dbUsers.length > 1
                ? liveMetaCache.dbUsers
                : dbProfiles,
          liveHydrated: true,
          liveStudiosLoaded: true,
          isAuthHydrated: true,
          moduleVisibility: visibilityRes.visibility,
          moduleVisibilityMigrationPending: visibilityRes.migrationPending,
          maintenanceMode: maintenanceRes.maintenance,
        });

        return {
          activePeriodKey: resolvedPeriodKey,
          periodRow: resolvedPeriodRow,
        };
      };

      const { activePeriodKey, periodRow } = applyMasterSnapshotToStore(
        master,
        true
      );

      // Unblock waiting ensureWorkspaceModuleLoaded() callers right after Phase 1 resolves activePeriodKey!
      markPhase1Settled();

      // If any Phase 1 master query timed out, keep listening so late-arriving Supabase data still applies cleanly
      if (master.hadTimeout && master.lateMasterPromise) {
        void master.lateMasterPromise.then(async (lateMaster) => {
          if (!lateMaster) return;
          const prevPeriodKey = liveMetaCache.activePeriodKey;
          const {
            activePeriodKey: latePeriodKey,
            periodRow: latePeriodRow,
          } = applyMasterSnapshotToStore(
            lateMaster,
            !userSelectedPeriodExplicitly
          );
          if (
            latePeriodKey !== prevPeriodKey ||
            !isCorePeriodCacheValid(latePeriodKey)
          ) {
            await loadAndApplyCorePeriodFromSupabase({
              periodKey: latePeriodKey,
              periodRow: latePeriodRow,
              force: lateMaster.accounts.length > 0,
              switchSeqBefore: activePeriodSwitchSeq,
            });
          }
        });
      }

      // PHASE 2 — Live Core Period Data Sync
      await loadAndApplyCorePeriodFromSupabase({
        periodKey: activePeriodKey,
        periodRow,
        force,
        switchSeqBefore: activePeriodSwitchSeq,
      });

      if (syncMetaCache.syncStatus !== 'error') {
        updateSyncMeta({
          syncStatus: pendingRollbackBaseline ? 'syncing' : 'idle',
          syncError: null,
        });
      }
    } catch (err) {
      hydrationStarted = false;
      updateLiveMeta({
        liveHydrated: true,
        liveStudiosLoaded: true,
        loadedPeriodKeys: Array.from(loadedCorePeriods),
        isAuthHydrated: true,
      });
      updateSyncMeta({
        syncStatus: 'error',
        syncError: formatSupabaseErrorMessage(err),
      });
    } finally {
      markPhase1Settled();
      if (!liveMetaCache.isAuthHydrated) {
        updateLiveMeta({ liveHydrated: true, isAuthHydrated: true });
      }
    }
  })().finally(() => {
    if (inFlightHydrationPromise === runHydration) {
      inFlightHydrationPromise = null;
    }
  });

  inFlightHydrationPromise = runHydration;
  await runHydration;
}

export async function switchWorkspacePeriod(
  periodKeyOrMonth: string,
  options?: { isSystemHydration?: boolean }
): Promise<void> {
  const requestedPeriodKey = monthLabelToPeriodKey(periodKeyOrMonth);
  const preFlushStore = readWorkspaceStore();
  const preFlushMonthKey = getMonthKeyForPeriodKey(
    requestedPeriodKey,
    preFlushStore.activeMonth
  );
  if (!preFlushStore.records?.[preFlushMonthKey]) {
    const ensuredPreFlushBucket = ensureMonthRecordsBucket(
      preFlushStore.records,
      preFlushMonthKey,
      preFlushStore.fxRate
    );
    memoryCache = {
      ...preFlushStore,
      records: {
        ...preFlushStore.records,
        [preFlushMonthKey]: ensuredPreFlushBucket,
      },
    };
  }

  await flushPendingSupabaseSync();
  if (!options?.isSystemHydration) {
    userSelectedPeriodExplicitly = true;
  }

  const previousPeriodKey = liveMetaCache.activePeriodKey || '2026-11';
  const periodKey = requestedPeriodKey;
  const periodRow = liveMetaCache.monthlyPeriods.find(
    (p) => p.period_key === periodKey
  );
  const reqSeq = ++activePeriodSwitchSeq;

  // Snapshot outgoing period's per-period slices before switching
  const current = readWorkspaceStore();
  const prevMonthKey = getMonthKeyForPeriodKey(
    previousPeriodKey,
    current.activeMonth
  );
  if (current.records[prevMonthKey]) {
    corePeriodCache.set(previousPeriodKey, current.records[prevMonthKey]);
  }
  equityByPeriodCache.set(previousPeriodKey, current.equityItemsByStudio);
  dailyByPeriodCache.set(previousPeriodKey, {
    inboxEntries: current.inboxEntries,
    orderEntries: current.orderEntries,
    outsourceEntries: current.outsourceEntries,
  });
  if (previousPeriodKey !== periodKey) {
    renstraByPeriodCache.set(previousPeriodKey, current.renstraByStudio);
  }

  // Restore target period's cached slices (or clean empty slices for non-baseline periods)
  const fallbackDefault = getDefaultWorkspaceStore();
  const targetMonthKey = getMonthKeyForPeriodKey(periodKey, current.activeMonth);
  const effectiveFxRate = resolveFxRate(periodRow?.fx_rate ?? current.fxRate);
  const cachedCore = corePeriodCache.get(periodKey);
  const mergedTemplateSource: Record<
    MonthKey,
    Record<StudioId, StudioMonthlyRecord>
  > = {
    ...current.records,
    ...(cachedCore ? { [targetMonthKey]: cachedCore } : {}),
    ...(!current.records['Oktober 2026'] && fallbackDefault.records['Oktober 2026']
      ? { 'Oktober 2026': fallbackDefault.records['Oktober 2026'] }
      : {}),
  };
  const ensuredTargetRecords = ensureMonthRecordsBucket(
    mergedTemplateSource,
    targetMonthKey,
    effectiveFxRate
  );
  const nextRecords: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>> = {
    ...current.records,
    [targetMonthKey]: ensuredTargetRecords,
  };
  const cachedEq =
    equityByPeriodCache.get(periodKey) ??
    createEmptyStudioArrayMap<StudioEquityItem>();
  const existingCachedDaily = dailyByPeriodCache.get(periodKey);
  const hasCachedDailyRows = existingCachedDaily
    ? Object.values(existingCachedDaily.orderEntries).some((arr) => arr.length > 0) ||
      Object.values(existingCachedDaily.outsourceEntries).some((arr) => arr.length > 0) ||
      Object.values(existingCachedDaily.inboxEntries).some((arr) => arr.length > 0)
    : false;
  if (periodRow?.status === 'OPEN' && !hasCachedDailyRows) {
    dailyByPeriodCache.delete(periodKey);
    loadedPeriodModules.delete(`${periodKey}:daily`);
    moduleLoadedAt.delete(`${periodKey}:daily`);
  }

  const cachedDaily = dailyByPeriodCache.get(periodKey) ?? {
    inboxEntries: createEmptyStudioArrayMap<InboxProgressEntry>(),
    orderEntries: createEmptyStudioArrayMap<OrderProgressEntry>(),
    outsourceEntries: createEmptyStudioArrayMap<OutsourceEntry>(),
  };
  const cachedRenstra =
    renstraByPeriodCache.get(periodKey) ??
    current.renstraByPeriod?.[periodKey] ??
    (periodKey === '2026-10'
      ? (fallbackDefault.renstraByPeriod?.['2026-10'] ??
        createEmptyRenstraByStudioMap())
      : createEmptyRenstraByStudioMap());

  // Guarantee target period bucket exists in store.records BEFORE flipping activePeriodKey
  const nextImmediate: WorkspaceStoreState = {
    ...current,
    activeMonth: targetMonthKey,
    fxRate: effectiveFxRate,
    records: nextRecords,
    equityItemsByStudio: cachedEq,
    inboxEntries: cachedDaily.inboxEntries,
    orderEntries: cachedDaily.orderEntries,
    outsourceEntries: cachedDaily.outsourceEntries,
    renstraByStudio: cachedRenstra,
    renstraByPeriod: {
      ...(current.renstraByPeriod ?? {}),
      ...(previousPeriodKey !== periodKey
        ? { [previousPeriodKey]: current.renstraByStudio }
        : {}),
      [periodKey]: cachedRenstra,
    },
  };
  memoryCache = nextImmediate;
  notifyStoreListeners(nextImmediate);
  updateLiveMeta({ activePeriodKey: periodKey });

  if (!isSupabaseConfigured()) return;

  // Early-open Renstra period has no monthly_periods row yet: stay in clean zero-state for non-Renstra modules
  if (
    isRenstraEarlyOnlyPeriod(
      periodKey,
      liveMetaCache.monthlyPeriods,
      liveMetaCache.renstraEarlyOpenPeriodKey
    )
  ) {
    if (syncMetaCache.syncStatus !== 'error') {
      updateSyncMeta({
        syncStatus: pendingRollbackBaseline ? 'syncing' : 'idle',
        syncError: null,
      });
    }
    return;
  }

  // Cache hit: switching back and forth across already-loaded periods is instant while TTL is valid
  if (isCorePeriodCacheValid(periodKey)) {
    if (syncMetaCache.syncStatus !== 'error') {
      updateSyncMeta({
        syncStatus: pendingRollbackBaseline ? 'syncing' : 'idle',
        syncError: null,
      });
    }
    return;
  }

  updateSyncMeta({ syncStatus: 'syncing', syncError: null });
  try {
    await loadAndApplyCorePeriodFromSupabase({
      periodKey,
      periodRow,
      switchSeqBefore: reqSeq,
    });
    if (reqSeq !== activePeriodSwitchSeq) return;
    if (syncMetaCache.syncStatus !== 'error') {
      updateSyncMeta({
        syncStatus: pendingRollbackBaseline ? 'syncing' : 'idle',
        syncError: null,
      });
    }
  } catch (err) {
    if (reqSeq !== activePeriodSwitchSeq) return;
    updateLiveMeta({
      loadedPeriodKeys: Array.from(loadedCorePeriods),
    });
    updateSyncMeta({
      syncStatus: 'error',
      syncError: formatSupabaseErrorMessage(err),
    });
  }
}

function normalizeFastStateTransition(
  candidate: WorkspaceStoreState,
  previous: WorkspaceStoreState
): WorkspaceStoreState {
  const dbMatch = liveMetaCache.dbUsers.find(
    (p) => p.id === candidate.currentViewer?.id
  );
  const viewer: ViewerProfile =
    dbMatch ??
    candidate.currentViewer ??
    previous.currentViewer ??
    (liveMetaCache.dbCurrentUser
      ? dbUserToViewerProfile(liveMetaCache.dbCurrentUser)
      : INITIAL_LOADING_VIEWER);

  let requestedSlug: StudioSlug = candidate.activeStudioId || 'synestra';
  if (candidate.activeStudio !== previous.activeStudio) {
    requestedSlug =
      resolveStudioSlug(candidate.activeStudio) ?? requestedSlug;
  } else if (candidate.activeStudioId !== previous.activeStudioId) {
    requestedSlug =
      resolveStudioSlug(candidate.activeStudioId) ?? requestedSlug;
  }

  const allowedScopes = getViewerAllowedStudioScopes(viewer);
  const firstAllowedSlug =
    resolveStudioSlug(allowedScopes[0] ?? 'synestra') ?? 'synestra';
  const effectiveSlug: StudioSlug = canViewerAccessStudio(viewer, requestedSlug)
    ? requestedSlug
    : firstAllowedSlug;
  const effectiveStudioId: StudioId = STUDIO_SLUG_TO_ID[effectiveSlug];

  const needsActiveMonthBucket =
    !candidate.records?.[candidate.activeMonth] ||
    !candidate.records?.[candidate.activeMonth]?.[effectiveStudioId];

  if (
    !needsActiveMonthBucket &&
    candidate.activeStudioId === effectiveSlug &&
    candidate.activeStudio === effectiveStudioId &&
    candidate.currentViewer === viewer
  ) {
    return candidate;
  }

  const nextRecords = needsActiveMonthBucket
    ? {
        ...candidate.records,
        [candidate.activeMonth]: ensureMonthRecordsBucket(
          candidate.records,
          candidate.activeMonth,
          candidate.fxRate
        ),
      }
    : candidate.records;

  return {
    ...candidate,
    records: nextRecords,
    currentViewer: viewer,
    activeStudioId: effectiveSlug,
    activeStudio: effectiveStudioId,
  };
}

function sanitizeLoadedStore(
  raw: unknown,
  previous?: WorkspaceStoreState
): WorkspaceStoreState {
  const fallback = getDefaultWorkspaceStore();
  if (!raw || typeof raw !== 'object') return fallback;
  const candidate = raw as Partial<WorkspaceStoreState>;
  if (candidate.version !== STORE_VERSION || !candidate.records) {
    return fallback;
  }

  for (const month of MONTH_LIST) {
    if (!candidate.records[month]) {
      candidate.records[month] = fallback.records[month];
      continue;
    }
    for (const studioId of STUDIO_LIST) {
      const rec = candidate.records[month][studioId];
      if (!rec || !Array.isArray(rec.accounts)) {
        candidate.records[month][studioId] = fallback.records[month][studioId];
        continue;
      }
      rec.fxRate = safeNonNegNum(rec.fxRate) || DEFAULT_FX_RATE;
      rec.equity = {
        aset_tertahan: safeIDR(rec.equity?.aset_tertahan),
        kas_bank: safeIDR(rec.equity?.kas_bank),
        dana_pengaman: safeIDR(rec.equity?.dana_pengaman),
        piutang: safeIDR(rec.equity?.piutang),
        hutang: safeIDR(rec.equity?.hutang),
      };
      rec.accounts = rec.accounts.map((acc) => ({
        ...acc,
        w1: safeNonNegNum(acc.w1),
        w2: safeNonNegNum(acc.w2),
        w3: safeNonNegNum(acc.w3),
        w4: safeNonNegNum(acc.w4),
      }));
    }
  }

  const studioAdmins: StudioAdminUser[] = Array.isArray(candidate.studioAdmins)
    ? candidate.studioAdmins
    : [];
  const userAccessOverrides: Record<string, Partial<ViewerProfile>> =
    candidate.userAccessOverrides &&
    typeof candidate.userAccessOverrides === 'object'
      ? candidate.userAccessOverrides
      : {};
  const customUsers: ViewerProfile[] = Array.isArray(candidate.customUsers)
    ? candidate.customUsers
    : [];
  const allProfiles = getAllViewerProfiles(
    studioAdmins,
    userAccessOverrides,
    customUsers
  );
  const matchedPreset = allProfiles.find(
    (p) => p.id === candidate.currentViewer?.id
  );
  const viewer: ViewerProfile = matchedPreset ?? VIEWER_PRESETS[0];

  let requestedSlug: StudioSlug = 'synestra';
  if (
    previous &&
    candidate.activeStudio &&
    candidate.activeStudio !== previous.activeStudio
  ) {
    requestedSlug = resolveStudioSlug(candidate.activeStudio) ?? requestedSlug;
  } else if (
    previous &&
    candidate.activeStudioId &&
    candidate.activeStudioId !== previous.activeStudioId
  ) {
    requestedSlug =
      resolveStudioSlug(candidate.activeStudioId) ?? requestedSlug;
  } else if (candidate.activeStudioId) {
    requestedSlug =
      resolveStudioSlug(candidate.activeStudioId) ?? requestedSlug;
  } else if (candidate.activeStudio) {
    requestedSlug = resolveStudioSlug(candidate.activeStudio) ?? requestedSlug;
  }

  const allowedScopes = getViewerAllowedStudioScopes(viewer);
  const firstAllowedSlug =
    resolveStudioSlug(allowedScopes[0] ?? 'synestra') ?? 'synestra';
  const effectiveSlug: StudioSlug = canViewerAccessStudio(viewer, requestedSlug)
    ? requestedSlug
    : firstAllowedSlug;
  const effectiveStudioId: StudioId = STUDIO_SLUG_TO_ID[effectiveSlug];

  return {
    version: STORE_VERSION,
    activeStudioId: effectiveSlug,
    activeStudio: effectiveStudioId,
    currentViewer: viewer,
    povPreviewReturnViewerId:
      typeof candidate.povPreviewReturnViewerId === 'string'
        ? candidate.povPreviewReturnViewerId
        : null,
    activeMonth:
      typeof candidate.activeMonth === 'string' && candidate.activeMonth.trim()
        ? (candidate.activeMonth as MonthKey)
        : fallback.activeMonth,
    activeWeek: ['w1', 'w2', 'w3', 'w4'].includes(
      candidate.activeWeek as string
    )
      ? (candidate.activeWeek as WeekKey)
      : fallback.activeWeek,
    fxRate: safeNonNegNum(candidate.fxRate) || DEFAULT_FX_RATE,
    fxChannels: {
      bca: safeIDR(candidate.fxChannels?.bca) || 17000,
      paypal: safeIDR(candidate.fxChannels?.paypal) || 16680,
      stripe: safeIDR(candidate.fxChannels?.stripe) || 16910,
    },
    records: candidate.records as Record<
      MonthKey,
      Record<StudioId, StudioMonthlyRecord>
    >,
    equityItemsByStudio: {
      ...fallback.equityItemsByStudio,
      ...(candidate.equityItemsByStudio ?? {}),
    },
    dailySheetEntries: {
      ...fallback.dailySheetEntries,
      ...(candidate.dailySheetEntries ?? {}),
    },
    inboxEntries: {
      ...fallback.inboxEntries,
      ...(candidate.inboxEntries ?? {}),
    },
    orderEntries: {
      ...fallback.orderEntries,
      ...(candidate.orderEntries ?? {}),
    },
    outsourceEntries: {
      ...fallback.outsourceEntries,
      ...(candidate.outsourceEntries ?? {}),
    },
    freelancers: Array.isArray(candidate.freelancers)
      ? candidate.freelancers.filter(
          (f) =>
            Boolean(f.studioId && f.accountId) &&
            !(f.whatsappUrl ?? '').includes('wa.me/62812340010')
        )
      : fallback.freelancers,
    freelanceGroups: [],
    adminPerformance: {
      ...fallback.adminPerformance,
      ...(candidate.adminPerformance ?? {}),
    },
    artistPerformance: {
      ...fallback.artistPerformance,
      ...(candidate.artistPerformance ?? {}),
    },
    overtimeEntries: {
      ...fallback.overtimeEntries,
      ...(candidate.overtimeEntries ?? {}),
    },
    householdExpenses: {
      ...fallback.householdExpenses,
      ...(candidate.householdExpenses ?? {}),
    },
    householdBudgetsIDR:
      candidate.householdBudgetsIDR ?? fallback.householdBudgetsIDR,
    householdAttachments:
      candidate.householdAttachments ?? fallback.householdAttachments,
    householdNotes: candidate.householdNotes ?? fallback.householdNotes,
    hrMembers: Array.isArray(candidate.hrMembers)
      ? candidate.hrMembers.map((m, idx) => {
          const resolvedAvatar = isRealAvatarPhotoUrl(m.avatarUrl)
            ? m.avatarUrl
            : isRealAvatarPhotoUrl(m.photoUrl)
              ? m.photoUrl
              : undefined;
          const resolvedPhoto = isRealAvatarPhotoUrl(m.photoUrl)
            ? m.photoUrl
            : isStaleLocalAvatarPath(m.photoUrl) || !m.photoUrl
              ? (resolvedAvatar ??
                makePortraitSvgDataUri(m.name, m.role, m.studioId, idx))
              : m.photoUrl;
          return {
            ...m,
            avatarUrl: resolvedAvatar,
            photoUrl: resolvedPhoto,
            roleCategory: m.roleCategory ?? inferHrRoleCategory(m.role),
            status: computeHrMemberStatus(m.documents),
          };
        })
      : fallback.hrMembers,
    cpmByStudio: {
      ...fallback.cpmByStudio,
      ...(candidate.cpmByStudio ?? {}),
    },
    monthlyTargetUSDByStudio: {
      ...fallback.monthlyTargetUSDByStudio,
      ...(candidate.monthlyTargetUSDByStudio ?? {}),
    },
    customMarketsByStudio: {
      ...fallback.customMarketsByStudio,
      ...(candidate.customMarketsByStudio ?? {}),
    },
    renstraByStudio: {
      ...fallback.renstraByStudio,
      ...(candidate.renstraByStudio ?? {}),
    },
    manifestSubmissions: (() => {
      if (
        !candidate.manifestSubmissions ||
        typeof candidate.manifestSubmissions !== 'object'
      ) {
        return fallback.manifestSubmissions;
      }
      const migrated: Record<string, ManifestSubmissionRecord> = {};
      for (const [key, raw] of Object.entries(
        candidate.manifestSubmissions as Record<string, unknown>
      )) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const studioId = r.studioId as StudioId | undefined;
        const periodKey = typeof r.periodKey === 'string' ? r.periodKey : '';
        if (!studioId || !periodKey) continue;
        const existingContent =
          typeof r.content === 'string' ? r.content.trim() : '';
        const legacyParts = [
          typeof r.doaBaik === 'string' ? r.doaBaik.trim() : '',
          typeof r.rasaSyukur === 'string' ? r.rasaSyukur.trim() : '',
          typeof r.afirmasiTim === 'string' ? r.afirmasiTim.trim() : '',
          typeof r.satuManifestasi === 'string' ? r.satuManifestasi.trim() : '',
        ].filter(Boolean);
        const content = existingContent || legacyParts.join('\n\n');
        if (!content) continue;
        migrated[key] = {
          studioId,
          periodKey,
          submittedAt:
            typeof r.submittedAt === 'string'
              ? r.submittedAt
              : new Date().toISOString(),
          submittedBy:
            typeof r.submittedBy === 'string' && r.submittedBy.trim()
              ? r.submittedBy
              : 'Koordinator',
          content,
        };
      }
      return migrated;
    })(),
    simulateDate1ManifestLock: Boolean(candidate.simulateDate1ManifestLock),
    sopBlocks:
      Array.isArray(candidate.sopBlocks) && candidate.sopBlocks.length > 0
        ? candidate.sopBlocks
        : fallback.sopBlocks,
    studioProfiles: (() => {
      const merged: Record<string, StudioAdminProfile> = {
        ...fallback.studioProfiles,
      };
      if (candidate.studioProfiles && typeof candidate.studioProfiles === 'object') {
        for (const [key, val] of Object.entries(candidate.studioProfiles)) {
          if (!val) continue;
          const seed = merged[key];
          merged[key] = seed
            ? {
                ...seed,
                ...val,
                logoUrl:
                  val.logoUrl && val.logoUrl.trim().length > 0
                    ? val.logoUrl
                    : seed.logoUrl,
              }
            : val;
        }
      }
      return merged;
    })(),
    userAccessOverrides,
    customUsers,
    personAvatarsByKey: (() => {
      const cleaned: Record<string, string> = {};
      const existing =
        candidate.personAvatarsByKey &&
        typeof candidate.personAvatarsByKey === 'object'
          ? candidate.personAvatarsByKey
          : {};
      for (const [k, val] of Object.entries(existing)) {
        if (isRealAvatarPhotoUrl(val)) {
          cleaned[k] = val;
        }
      }
      return cleaned;
    })(),
    studioAdmins,
    lastLedgerSyncAt:
      candidate.lastLedgerSyncAt ?? fallback.lastLedgerSyncAt,
  };
}

export function readWorkspaceStore(
  _forceFromStorage = false
): WorkspaceStoreState {
  if (!memoryCache) {
    memoryCache = buildDefaultWorkspaceStore();
  }
  return memoryCache;
}

export interface WriteWorkspaceStoreOptions {
  isSystemHydration?: boolean;
}

export function writeWorkspaceStore(
  updater:
    | WorkspaceStoreState
    | ((prev: WorkspaceStoreState) => WorkspaceStoreState),
  options?: WriteWorkspaceStoreOptions
): WorkspaceStoreState {
  const isSystemHydration = Boolean(options?.isSystemHydration);
  const prev = readWorkspaceStore();
  const rawNext = typeof updater === 'function' ? updater(prev) : updater;
  if (rawNext === prev) {
    return prev;
  }

  const hasBusinessMutation = isBusinessDataMutation(prev, rawNext);

  const activePeriodKeyGuard =
    liveMetaCache.activePeriodKey || monthLabelToPeriodKey(prev.activeMonth);
  const isEarlyRenstraPeriod = isRenstraEarlyOnlyPeriod(
    activePeriodKeyGuard,
    liveMetaCache.monthlyPeriods,
    liveMetaCache.renstraEarlyOpenPeriodKey
  );

  if (!isSystemHydration && hasBusinessMutation) {
    const isPureRenstraMutation =
      prev.renstraByStudio !== rawNext.renstraByStudio &&
      prev.records === rawNext.records &&
      prev.equityItemsByStudio === rawNext.equityItemsByStudio &&
      prev.dailySheetEntries === rawNext.dailySheetEntries &&
      prev.inboxEntries === rawNext.inboxEntries &&
      prev.orderEntries === rawNext.orderEntries &&
      prev.outsourceEntries === rawNext.outsourceEntries &&
      prev.householdExpenses === rawNext.householdExpenses &&
      prev.manifestSubmissions === rawNext.manifestSubmissions &&
      prev.sopBlocks === rawNext.sopBlocks &&
      prev.studioProfiles === rawNext.studioProfiles &&
      prev.fxRate === rawNext.fxRate;

    if (isEarlyRenstraPeriod) {
      if (!isPureRenstraMutation) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError:
            'Periode ini dibuka lebih awal khusus untuk Renstra. Modul Daily, Weekly, Finance & Manifest tetap terkunci hingga bulan resmi dibuka.',
        });
        return prev;
      }
      const viewerTier = getViewerTier(prev.currentViewer);
      const canEditEarlyRenstra =
        !prev.povPreviewReturnViewerId &&
        canEditRenstraForPeriod(
          activePeriodKeyGuard,
          liveMetaCache.monthlyPeriods,
          viewerTier,
          undefined,
          liveMetaCache.renstraEarlyOpenPeriodKey
            ? [liveMetaCache.renstraEarlyOpenPeriodKey]
            : []
        );
      if (!canEditEarlyRenstra) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError:
            'Akses Renstra periode ini hanya dibuka untuk Tier 1–3.',
        });
        return prev;
      }
    } else {
      // Client-side guard for LOCKED periods (mirrors PostgreSQL fn_enforce_period_lock trigger; also blocks POV preview)
      const activePeriod = getActivePeriodRow();
      const isLockedForWriter =
        activePeriod?.status === 'LOCKED' &&
        (getViewerTier(prev.currentViewer) !== 1 ||
          Boolean(prev.povPreviewReturnViewerId));
      if (isLockedForWriter) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError:
            'Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access (non-POV) yang dapat mengubah data.',
        });
        return prev;
      }
    }
  }

  const next = normalizeFastStateTransition(
    {
      ...rawNext,
      lastLedgerSyncAt: formatNowWibHHmm(),
    },
    prev
  );
  memoryCache = next;

  const activePeriodKey =
    liveMetaCache.activePeriodKey || monthLabelToPeriodKey(next.activeMonth);
  const activeMonthKey = getMonthKeyForPeriodKey(
    activePeriodKey,
    next.activeMonth
  );

  if (!isSystemHydration && prev.activeMonth === next.activeMonth && hasBusinessMutation) {
    storeMutationSeq += 1;
    const seq = storeMutationSeq;
    if (prev.records !== next.records) lastMutationSeqBySlice.set('records', seq);
    if (prev.inboxEntries !== next.inboxEntries) lastMutationSeqBySlice.set('inboxEntries', seq);
    if (prev.orderEntries !== next.orderEntries) lastMutationSeqBySlice.set('orderEntries', seq);
    if (prev.outsourceEntries !== next.outsourceEntries) lastMutationSeqBySlice.set('outsourceEntries', seq);
    if (prev.equityItemsByStudio !== next.equityItemsByStudio) lastMutationSeqBySlice.set('equityItemsByStudio', seq);
    if (prev.renstraByStudio !== next.renstraByStudio) lastMutationSeqBySlice.set('renstraByStudio', seq);
    if (prev.sopBlocks !== next.sopBlocks) lastMutationSeqBySlice.set('sopBlocks', seq);
    if (prev.manifestSubmissions !== next.manifestSubmissions) lastMutationSeqBySlice.set('manifestSubmissions', seq);
    collectDeletedRowIdsFromStateDiff(prev, next, activePeriodKey);
  }

  if (next.records !== prev.records && next.records[activeMonthKey]) {
    if (!isSystemHydration || corePeriodCache.has(activePeriodKey)) {
      corePeriodCache.set(activePeriodKey, next.records[activeMonthKey]);
    }
  }
  if (next.equityItemsByStudio !== prev.equityItemsByStudio) {
    equityByPeriodCache.set(activePeriodKey, next.equityItemsByStudio);
  }
  if (
    next.inboxEntries !== prev.inboxEntries ||
    next.orderEntries !== prev.orderEntries ||
    next.outsourceEntries !== prev.outsourceEntries
  ) {
    dailyByPeriodCache.set(activePeriodKey, {
      inboxEntries: next.inboxEntries,
      orderEntries: next.orderEntries,
      outsourceEntries: next.outsourceEntries,
    });
  }
  let finalState: WorkspaceStoreState = next;
  if (next.renstraByStudio !== prev.renstraByStudio) {
    renstraByPeriodCache.set(activePeriodKey, next.renstraByStudio);
    finalState = {
      ...next,
      renstraByPeriod: {
        ...(next.renstraByPeriod ?? {}),
        [activePeriodKey]: next.renstraByStudio,
      },
    };
    memoryCache = finalState;
  }

  notifyStoreListeners(finalState);

  if (!isSystemHydration && hasBusinessMutation) {
    scheduleDebouncedSupabaseSync(prev, finalState);
  }
  return finalState;
}

/**
 * Navigation / system state setters that NEVER bump user mutation guards or schedule DB sync.
 */
export function setWorkspaceActiveStudio(
  slugOrId: StudioScopeSlug | StudioId
): void {
  const slug = resolveStudioSlug(slugOrId);
  if (!slug) return;
  writeWorkspaceStore(
    (prev) => {
      if (!canViewerAccessStudio(prev.currentViewer, slugOrId)) {
        return prev;
      }
      if (isStudioArchived(slug, prev.studioProfiles)) {
        if (isStudioArchived(prev.activeStudioId, prev.studioProfiles)) {
          const fallbackSlug =
            resolveClampedStudioForViewer(
              prev.currentViewer,
              null,
              prev.studioProfiles
            ) ||
            filterActiveStudios(STUDIO_SLUG_LIST, prev.studioProfiles)[0] ||
            prev.activeStudioId;
          const fallbackStudio = STUDIO_SLUG_TO_ID[fallbackSlug];
          if (
            prev.activeStudioId === fallbackSlug &&
            prev.activeStudio === fallbackStudio
          ) {
            return prev;
          }
          if (typeof window !== 'undefined' && fallbackSlug) {
            try {
              window.localStorage.setItem(
                'sw_active_studio',
                fallbackSlug
              );
            } catch {
              // Ignore storage errors
            }
          }
          return {
            ...prev,
            activeStudioId: fallbackSlug,
            activeStudio: fallbackStudio,
          };
        }
        return prev;
      }
      const nextStudio = STUDIO_SLUG_TO_ID[slug];
      if (prev.activeStudioId === slug && prev.activeStudio === nextStudio) {
        return prev;
      }
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('sw_active_studio', slug);
        } catch {
          // Ignore storage errors
        }
      }
      return {
        ...prev,
        activeStudioId: slug,
        activeStudio: nextStudio,
      };
    },
    { isSystemHydration: true }
  );
}

export function setWorkspaceActiveWeek(week: WeekKey): void {
  writeWorkspaceStore(
    (prev) => {
      if (prev.activeWeek === week) return prev;
      return {
        ...prev,
        activeWeek: week,
      };
    },
    { isSystemHydration: true }
  );
}

export function applyLiveAccountStateInternal(
  updater: (prev: WorkspaceStoreState) => WorkspaceStoreState,
  options?: { isSystemHydration?: boolean }
): void {
  const isSystemHydration = Boolean(options?.isSystemHydration);
  const prev = readWorkspaceStore();
  const next = updater(prev);
  if (next === prev) return;
  if (!isSystemHydration && next.records !== prev.records) {
    storeMutationSeq += 1;
    lastMutationSeqBySlice.set('records', storeMutationSeq);
  }
  memoryCache = {
    ...next,
    lastLedgerSyncAt: formatNowWibHHmm(),
  };
  for (const m of Object.keys(next.records) as MonthKey[]) {
    const pk = monthLabelToPeriodKey(m);
    if (
      next.records[m] &&
      (corePeriodCache.has(pk) ||
        (!isSystemHydration && pk === liveMetaCache.activePeriodKey))
    ) {
      corePeriodCache.set(pk, next.records[m]);
      if (!isSystemHydration) {
        corePeriodLoadedAt.set(pk, Date.now());
      }
    }
  }
  notifyStoreListeners(memoryCache);
  if (!isSystemHydration) {
    updateSyncMeta({
      syncStatus: 'saved',
      lastSavedWib: formatNowWibHHmm(),
      syncError: null,
    });
  }
}

export function syncStudioAccountsFromApiDirect(
  studioId: StudioId,
  dbAccounts: ReadonlyArray<{
    id: string;
    studio_id?: string;
    name: string;
    platform: string;
    status?: string | null;
  }>,
  studioUsers?: ReadonlyArray<{
    id: string;
    full_name?: string | null;
    assigned_account_ids?: string[] | null;
    is_active?: boolean;
  }>
): void {
  if (!Array.isArray(dbAccounts) || dbAccounts.length === 0) return;

  for (const a of dbAccounts) {
    if (a.id) knownDbAccountIds.add(a.id);
    const stRaw = (a.studio_id ?? '').trim();
    if (stRaw) knownDbStudioIds.add(stRaw);
  }
  const fallbackDbStudioId =
    dbAccounts.find((a) => a.studio_id?.trim())?.studio_id?.trim() ||
    STUDIO_ID_TO_SLUG[studioId];
  const incomingDbRows: DbAccountRow[] = dbAccounts.map((a) => ({
    id: a.id.trim(),
    studio_id: a.studio_id?.trim() || fallbackDbStudioId,
    name: a.name,
    platform: a.platform || 'VGen',
    status: a.status ?? 'Active',
    monthly_target_usd: 0,
    notes: null,
  }));
  const incomingById = new Map(incomingDbRows.map((r) => [r.id, r]));
  const targetSlug = STUDIO_ID_TO_SLUG[studioId];
  lastHydratedDbAccounts = [
    ...lastHydratedDbAccounts.filter((old) => {
      if (incomingById.has(old.id)) return false;
      return normalizeStudioSlug(old.studio_id) !== targetSlug;
    }),
    ...incomingDbRows,
  ];

  const picByAccountId = new Map<string, { adminName: string; picUserId: string }>();
  const usersList = Array.isArray(studioUsers) ? studioUsers : [];
  for (const u of usersList) {
    if (u.is_active === false || !u.id) continue;
    const name = (u.full_name ?? '').trim();
    for (const rawAccId of u.assigned_account_ids ?? []) {
      const key = String(rawAccId ?? '').trim().toLowerCase();
      if (key && !picByAccountId.has(key)) {
        picByAccountId.set(key, {
          adminName: name || 'Belum ditugaskan',
          picUserId: u.id,
        });
      }
    }
  }
  const hasRoster = usersList.length > 0;

  applyLiveAccountStateInternal(
    (prev) => {
      let changedAny = false;
      const nextRecords = { ...prev.records };
      const normalizeExact = (s: string) =>
        (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

      for (const m of Object.keys(nextRecords) as MonthKey[]) {
        const rec = nextRecords[m]?.[studioId];
        if (!rec) continue;
        const existingAccounts = rec.accounts ?? [];
        const claimed = new Set<string>();

        const reconciled: StudioAccount[] = dbAccounts.map((dbAcc) => {
          const dbId = dbAcc.id.trim();
          const dbNameNorm = normalizeExact(dbAcc.name);
          const dbPlatNorm = normalizeExact(dbAcc.platform || 'VGen');
          const existingMatch =
            existingAccounts.find((a) => !claimed.has(a.id) && a.id === dbId) ??
            existingAccounts.find(
              (a) =>
                !claimed.has(a.id) &&
                normalizeExact(a.name) === dbNameNorm &&
                normalizeExact(a.platform) === dbPlatNorm
            );
          if (existingMatch) claimed.add(existingMatch.id);

          const pic =
            picByAccountId.get(dbId.toLowerCase()) ??
            picByAccountId.get(dbNameNorm);
          const validStatus = (
            ['Active', 'Development', 'Suspended', 'Migrated'].includes(
              String(dbAcc.status ?? '')
            )
              ? dbAcc.status
              : existingMatch?.status ?? 'Active'
          ) as StudioAccount['status'];

          const resolvedAdminName = pic
            ? pic.adminName
            : hasRoster
              ? 'Belum ditugaskan'
              : existingMatch?.adminName || 'Belum ditugaskan';
          const resolvedPicUserId = pic
            ? pic.picUserId
            : hasRoster
              ? null
              : existingMatch?.picUserId ?? null;

          if (existingMatch) {
            return {
              ...existingMatch,
              id: dbId,
              name: dbAcc.name,
              platform: dbAcc.platform || existingMatch.platform,
              status: validStatus,
              adminName: resolvedAdminName,
              picUserId: resolvedPicUserId,
            };
          }

          return buildBlankStudioAccount({
            id: dbId,
            name: dbAcc.name,
            platform: dbAcc.platform || 'VGen',
            adminName: resolvedAdminName,
            picUserId: resolvedPicUserId,
            status: validStatus,
          });
        });

        const isIdentical =
          reconciled.length === existingAccounts.length &&
          reconciled.every((acc, idx) => {
            const old = existingAccounts[idx];
            return (
              old &&
              old.id === acc.id &&
              old.name === acc.name &&
              old.platform === acc.platform &&
              old.status === acc.status &&
              old.adminName === acc.adminName &&
              (old.picUserId ?? null) === (acc.picUserId ?? null)
            );
          });

        if (!isIdentical) {
          changedAny = true;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: reconciled,
            },
          };
        }
      }

      const matchedViewer = usersList.find((u) => u.id === prev.currentViewer.id);
      let nextViewer = prev.currentViewer;
      if (matchedViewer && Array.isArray(matchedViewer.assigned_account_ids)) {
        const prevAssigned = prev.currentViewer.assignedAccounts ?? [];
        const nextAssigned = matchedViewer.assigned_account_ids;
        const sameAssigned =
          prevAssigned.length === nextAssigned.length &&
          prevAssigned.every((v, i) => v === nextAssigned[i]);
        if (!sameAssigned) {
          changedAny = true;
          nextViewer = {
            ...prev.currentViewer,
            assignedAccounts: nextAssigned,
          };
        }
      }

      if (!changedAny) return prev;
      return { ...prev, currentViewer: nextViewer, records: nextRecords };
    },
    { isSystemHydration: true }
  );
}

export function applyStudioExtrasToStoreDirect(
  studioId: StudioId,
  periodKey: string,
  extras?: StudioExtrasPayload | null,
  customPlatforms?: string[]
): void {
  if (!extras && !Array.isArray(customPlatforms)) return;
  hydratedStudioExtrasByKey.set(`${periodKey}::${studioId}`, {
    extras,
    customPlatforms,
  });

  writeWorkspaceStore(
    (prev) => {
      const targetMonthKey = getMonthKeyForPeriodKey(
        periodKey,
        prev.activeMonth
      );
      let next = prev;
      let changed = false;

      if (extras) {
        if (
          Array.isArray(extras.ffAdditionalNotes) ||
          extras.nominalIdrOverrides !== undefined
        ) {
          const baseRec = getSafeStudioMonthlyRecord(
            next,
            targetMonthKey,
            studioId
          );
          const nextNotes = Array.isArray(extras.ffAdditionalNotes)
            ? extras.ffAdditionalNotes
            : baseRec.notes;
          const overrides = extras.nominalIdrOverrides;
          const nextAccounts = overrides
            ? baseRec.accounts.map((acc) => {
                const rawVal = overrides[acc.id];
                if (
                  typeof rawVal === 'number' &&
                  Number.isFinite(rawVal) &&
                  rawVal >= 0
                ) {
                  return { ...acc, nominalIdrOverride: Math.round(rawVal) };
                }
                return { ...acc, nominalIdrOverride: undefined };
              })
            : baseRec.accounts;

          next = {
            ...next,
            records: {
              ...next.records,
              [targetMonthKey]: {
                ...ensureMonthRecordsBucket(
                  next.records,
                  targetMonthKey,
                  next.fxRate
                ),
                [studioId]: {
                  ...baseRec,
                  notes: nextNotes,
                  accounts: nextAccounts,
                },
              },
            },
          };
          changed = true;
        }

        if (extras.monthlyHistoricalOverrides) {
          let nextRecords = next.records;
          for (const [histPeriodKey, accountUsdMap] of Object.entries(
            extras.monthlyHistoricalOverrides
          )) {
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(histPeriodKey)) continue;
            const histMonthKey = periodKeyToMonthLabel(histPeriodKey) as MonthKey;
            const histRec = getSafeStudioMonthlyRecord(next, histMonthKey, studioId);
            let accChanged = false;
            const updatedAccounts = histRec.accounts.map((acc) => {
              const overrideUsd = accountUsdMap[acc.id];
              if (
                typeof overrideUsd !== 'number' ||
                !Number.isFinite(overrideUsd)
              ) {
                return acc;
              }
              accChanged = true;
              const weeks = applyMonthlyOverrideToWeeks(acc, overrideUsd);
              return { ...acc, ...weeks, nominalIdrOverride: undefined };
            });
            if (accChanged) {
              if (nextRecords === next.records) nextRecords = { ...next.records };
              nextRecords[histMonthKey] = {
                ...ensureMonthRecordsBucket(
                  nextRecords,
                  histMonthKey,
                  next.fxRate
                ),
                [studioId]: {
                  ...histRec,
                  accounts: updatedAccounts,
                },
              };
              changed = true;
            }
          }
          if (nextRecords !== next.records) {
            next = { ...next, records: nextRecords };
          }
        }

        if (Array.isArray(extras.overtimeLogs)) {
          next = {
            ...next,
            overtimeEntries: {
              ...next.overtimeEntries,
              [studioId]: extras.overtimeLogs.map((e) => ({ ...e, studioId })),
            },
          };
          changed = true;
        }

        if (Array.isArray(extras.adminPerformance)) {
          next = {
            ...next,
            adminPerformance: {
              ...next.adminPerformance,
              [studioId]: extras.adminPerformance.map((e) => ({
                ...e,
                studioId,
              })),
            },
          };
          changed = true;
        }

        if (Array.isArray(extras.artistPerformance)) {
          next = {
            ...next,
            artistPerformance: {
              ...next.artistPerformance,
              [studioId]: extras.artistPerformance.map((e) => ({
                ...e,
                studioId,
              })),
            },
          };
          changed = true;
        }

        if (
          typeof extras.dailyParams?.monthlyTargetUsd === 'number' &&
          Number.isFinite(extras.dailyParams.monthlyTargetUsd)
        ) {
          next = {
            ...next,
            monthlyTargetUSDByStudio: {
              ...next.monthlyTargetUSDByStudio,
              [studioId]: Math.max(100, extras.dailyParams.monthlyTargetUsd),
            },
          };
          changed = true;
        }

        if (extras.dailyParams) {
          const hasExplicitStudioTarget =
            typeof extras.dailyParams.studioTargetUsd === 'number' &&
            Number.isFinite(extras.dailyParams.studioTargetUsd);
          const nextExplicitStudioTarget = hasExplicitStudioTarget
            ? Math.max(0, roundUsd(extras.dailyParams.studioTargetUsd!))
            : 0;
          if (
            (next.studioTargetUSDByStudio?.[studioId] ?? 0) !==
            nextExplicitStudioTarget
          ) {
            next = {
              ...next,
              studioTargetUSDByStudio: {
                ...(next.studioTargetUSDByStudio ?? {}),
                [studioId]: nextExplicitStudioTarget,
              },
              ...(nextExplicitStudioTarget > 0
                ? {
                    monthlyTargetUSDByStudio: {
                      ...next.monthlyTargetUSDByStudio,
                      [studioId]: nextExplicitStudioTarget,
                    },
                  }
                : {}),
            };
            changed = true;
          }
        }
      }

      if (Array.isArray(customPlatforms)) {
        const cleanPlatforms = sanitizeCustomPlatformsList(customPlatforms);
        next = {
          ...next,
          customMarketsByStudio: {
            ...(next.customMarketsByStudio ?? {}),
            [studioId]: cleanPlatforms,
          },
        };
        changed = true;
      }

      return changed ? next : prev;
    },
    { isSystemHydration: true }
  );
}

/**
 * Exposes mutation-tracking flags for regression tests verifying UI navigation
 * and system hydration do not dirty server sync guards.
 */
export function getStoreMutationStateForTest() {
  return {
    storeMutationSeq,
    dirtySlices: Array.from(lastMutationSeqBySlice.keys()),
    hasPendingRollback: Boolean(pendingRollbackBaseline),
  };
}

export function getModuleLoadStateForTest() {
  return {
    loadedCorePeriods: Array.from(loadedCorePeriods),
    loadedPeriodModules: Array.from(loadedPeriodModules),
    hydrationStarted,
    activePeriodKey: liveMetaCache.activePeriodKey,
  };
}

/**
 * Resets/seeds store state and caches in lockstep (used by regression tests).
 */
export function resetWorkspaceStoreForTest(options?: {
  periodKey?: string;
  fxRate?: number;
  state?: WorkspaceStoreState;
  monthlyPeriods?: DbMonthlyPeriodRow[];
  renstraEarlyOpenPeriodKey?: string | null;
}): WorkspaceStoreState {
  resetDeletedRowQueues();
  hydrationStarted = false;
  inFlightHydrationPromise = null;
  inFlightPhase1Promise = null;
  inFlightCorePeriodLoads.clear();
  inFlightModuleLoads.clear();
  hydratedStudioExtrasByKey.clear();
  loadedCorePeriods.clear();
  loadedPeriodModules.clear();
  corePeriodLoadedAt.clear();
  moduleLoadedAt.clear();
  corePeriodCache.clear();
  equityByPeriodCache.clear();
  dailyByPeriodCache.clear();
  renstraByPeriodCache.clear();
  hydratedWeeklyRowIdByKey.clear();
  hydratedRenstraRowIdByKey.clear();
  hydratedRenstraTargetUsdByKey.clear();
  lastMutationSeqBySlice.clear();
  storeMutationSeq = 0;
  lastHydratedDbAccounts = [];
  lastHydratedDbUsers = [];
  userSelectedPeriodExplicitly = false;
  pendingRollbackBaseline = null;
  pendingSyncPeriodKey = null;
  if (persistTimeoutId !== null) {
    clearTimeout(persistTimeoutId);
    persistTimeoutId = null;
  }

  const periodKey = options?.periodKey ?? '2026-11';
  const monthLabel = periodKeyToMonthLabel(periodKey) as MonthKey;
  const effectiveMonth: MonthKey = monthLabel || 'November 2026';
  const fxRate = resolveFxRate(options?.fxRate ?? ENGINE_DEFAULT_FX_RATE);
  const seed = options?.state ?? buildDefaultWorkspaceStore();
  const ensuredRecords: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>> = {
    ...seed.records,
    [effectiveMonth]: ensureMonthRecordsBucket(seed.records, effectiveMonth, fxRate),
  };
  const initialRenstra =
    periodKey === '2026-10'
      ? (seed.renstraByPeriod?.['2026-10'] ?? seed.renstraByStudio)
      : options?.state
        ? seed.renstraByStudio
        : createEmptyRenstraByStudioMap();

  const nextState: WorkspaceStoreState = {
    ...seed,
    activeMonth: effectiveMonth,
    fxRate,
    records: ensuredRecords,
    inboxEntries: options?.state
      ? seed.inboxEntries
      : createEmptyStudioArrayMap<InboxProgressEntry>(),
    orderEntries: options?.state
      ? seed.orderEntries
      : createEmptyStudioArrayMap<OrderProgressEntry>(),
    outsourceEntries: options?.state
      ? seed.outsourceEntries
      : createEmptyStudioArrayMap<OutsourceEntry>(),
    equityItemsByStudio: options?.state
      ? seed.equityItemsByStudio
      : createEmptyStudioArrayMap<StudioEquityItem>(),
    renstraByStudio: initialRenstra,
    renstraByPeriod: {
      ...(seed.renstraByPeriod ?? {}),
      [periodKey]: initialRenstra,
    },
  };

  memoryCache = nextState;
  liveMetaCache = {
    ...liveMetaCache,
    activePeriodKey: periodKey,
    monthlyPeriods: options?.monthlyPeriods ?? DEFAULT_MONTHLY_PERIODS,
    renstraEarlyOpenPeriodKey: options?.renstraEarlyOpenPeriodKey ?? null,
    liveStudiosLoaded: false,
    loadedPeriodKeys: [],
  };
  if (nextState.records[effectiveMonth]) {
    corePeriodCache.set(periodKey, nextState.records[effectiveMonth]);
  }
  equityByPeriodCache.set(periodKey, nextState.equityItemsByStudio);
  dailyByPeriodCache.set(periodKey, {
    inboxEntries: nextState.inboxEntries,
    orderEntries: nextState.orderEntries,
    outsourceEntries: nextState.outsourceEntries,
  });
  notifyStoreListeners(nextState);
  return nextState;
}

export function getPeriodCachesForTest(periodKey: string) {
  return {
    core: corePeriodCache.get(periodKey) ?? null,
    equity: equityByPeriodCache.get(periodKey) ?? null,
    daily: dailyByPeriodCache.get(periodKey) ?? null,
  };
}

/**
 * Automatic Roll-up Invariant:
 * Recomputes W1..W4 and last7Days on StudioAccount from DailySheetEntry rows
 * for a given studio and month, resetting to 0 when 0 entries remain.
 */
export function rollupDailyEntriesIntoStudioRecord(
  record: StudioMonthlyRecord,
  entries: DailySheetEntry[]
): StudioMonthlyRecord {
  const monthEntries = entries.filter((e) => e.month === record.month);

  const nextAccounts = record.accounts.map((acc) => {
    const accEntries = monthEntries.filter(
      (e) => e.accountId === acc.id || e.accountName === acc.name
    );

    const sumWeek = (wk: WeekKey) =>
      safeUSD(
        accEntries
          .filter((e) => e.week === wk)
          .reduce(
            (sum, e) => safeUSD(sum + safeUSD(e.earnUSD) + safeUSD(e.tipUSD)),
            0
          )
      );

    const w1 = accEntries.length > 0 ? sumWeek('w1') : 0;
    const w2 = accEntries.length > 0 ? sumWeek('w2') : 0;
    const w3 = accEntries.length > 0 ? sumWeek('w3') : 0;
    const w4 = accEntries.length > 0 ? sumWeek('w4') : 0;

    const totalChats = accEntries.reduce(
      (s, e) => safeIDR(s + safeIDR(e.newChat)),
      0
    );
    const totalNewOrders = accEntries.reduce(
      (s, e) => safeIDR(s + safeIDR(e.newOrder)),
      0
    );
    const totalCompleted = accEntries.reduce(
      (s, e) => safeIDR(s + safeIDR(e.completedOrder)),
      0
    );
    const totalEarn = accEntries.reduce(
      (s, e) => safeUSD(s + safeUSD(e.earnUSD)),
      0
    );
    const totalTip = accEntries.reduce(
      (s, e) => safeUSD(s + safeUSD(e.tipUSD)),
      0
    );

    return {
      ...acc,
      w1,
      w2,
      w3,
      w4,
      nominalIdrOverride: undefined,
      last7Days: {
        ...acc.last7Days,
        newChatCount: totalChats,
        newOrderCount: totalNewOrders,
        completedCount: totalCompleted,
        completedEarnUsd: totalEarn,
        completedTipUsd: totalTip,
      },
    };
  });

  return {
    ...record,
    accounts: nextAccounts,
  };
}

export function syncVerifiedEquityItemsToRecordEquity(
  items: StudioEquityItem[]
): EquityState {
  const summary = getStudioVerifiedEquity(items);
  return {
    kas_bank: summary.byCategoryVerifiedIDR.bank,
    aset_tertahan: summary.byCategoryVerifiedIDR.market_hold,
    dana_pengaman: summary.byCategoryVerifiedIDR.safety_fund,
    piutang: summary.byCategoryVerifiedIDR.receivable,
    hutang: summary.byCategoryVerifiedIDR.payable,
  };
}

export function useWorkspaceStore() {
  const [store, setStore] = useState<WorkspaceStoreState>(() =>
    getDefaultWorkspaceStore()
  );
  const [liveMeta, setLiveMeta] = useState<LiveSyncMetaState>(
    () => liveMetaCache
  );
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    const initial = readWorkspaceStore();
    setStore(initial);
    setLiveMeta(liveMetaCache);
    setHydrated(true);

    const handleMemoryUpdate = (nextState: WorkspaceStoreState) => {
      setStore(nextState);
    };
    const handleLiveMetaUpdate = (nextMeta: LiveSyncMetaState) => {
      setLiveMeta(nextMeta);
    };
    storeListeners.add(handleMemoryUpdate);
    liveMetaListeners.add(handleLiveMetaUpdate);

    void hydrateWorkspaceFromSupabase(false);

    return () => {
      storeListeners.delete(handleMemoryUpdate);
      liveMetaListeners.delete(handleLiveMetaUpdate);
    };
  }, []);

  const clearSyncError = useCallback(() => {
    updateSyncMeta({
      syncError: null,
      syncStatus: syncMetaCache.lastSavedWib ? 'saved' : 'idle',
    });
  }, []);

  const hydrateFromSupabase = useCallback(async (force = true) => {
    await hydrateWorkspaceFromSupabase(force);
  }, []);

  const switchActivePeriod = useCallback(
    async (
      periodKeyOrMonth: string,
      options?: { isSystemHydration?: boolean }
    ) => {
      await switchWorkspacePeriod(periodKeyOrMonth, options);
    },
    []
  );

  const updateStore = useCallback(
    (
      updater:
        | WorkspaceStoreState
        | ((prev: WorkspaceStoreState) => WorkspaceStoreState),
      options?: WriteWorkspaceStoreOptions
    ) => {
      writeWorkspaceStore(updater, options);
    },
    []
  );

  const setActiveStudio = useCallback(
    (slugOrId: StudioScopeSlug | StudioId) => {
      setWorkspaceActiveStudio(slugOrId);
    },
    []
  );

  const setActiveWeek = useCallback((week: WeekKey) => {
    setWorkspaceActiveWeek(week);
  }, []);

  const viewerProfiles: ViewerProfile[] = useMemo(() => {
    if (isSupabaseConfigured()) {
      return liveMeta.dbUsers;
    }
    return getAllViewerProfiles(
      store.studioAdmins ?? [],
      store.userAccessOverrides ?? {},
      store.customUsers ?? []
    );
  }, [
    liveMeta.dbUsers,
    store.studioAdmins,
    store.userAccessOverrides,
    store.customUsers,
  ]);

  const setViewerPreset = useCallback(
    (presetId: string) => {
      updateStore(
        (prev) => {
          const allProfiles = isSupabaseConfigured()
            ? liveMetaCache.dbUsers
            : getAllViewerProfiles(
                prev.studioAdmins ?? [],
                prev.userAccessOverrides ?? {},
                prev.customUsers ?? []
              );
          const preset = allProfiles.find((p) => p.id === presetId);
          if (!preset) return prev;
          const nextSlug =
            resolveClampedStudioForViewer(
              preset,
              prev.activeStudioId,
              prev.studioProfiles
            ) ||
            filterActiveStudios(STUDIO_SLUG_LIST, prev.studioProfiles)[0] ||
            'synestra';
          return {
            ...prev,
            currentViewer: preset,
            povPreviewReturnViewerId: null,
            activeStudioId: nextSlug,
            activeStudio: STUDIO_SLUG_TO_ID[nextSlug],
          };
        },
        { isSystemHydration: true }
      );
    },
    [updateStore]
  );

  const startPovPreview = useCallback(
    (targetUserId: string) => {
      updateStore(
        (prev) => {
          const allProfiles = isSupabaseConfigured()
            ? liveMetaCache.dbUsers
            : getAllViewerProfiles(
                prev.studioAdmins ?? [],
                prev.userAccessOverrides ?? {},
                prev.customUsers ?? []
              );
          const target = allProfiles.find((p) => p.id === targetUserId);
          if (!target) return prev;
          const returnId =
            prev.povPreviewReturnViewerId ??
            liveMetaCache.dbCurrentUser?.id ??
            prev.currentViewer.id;
          const nextSlug =
            resolveClampedStudioForViewer(
              target,
              prev.activeStudioId,
              prev.studioProfiles
            ) ||
            filterActiveStudios(STUDIO_SLUG_LIST, prev.studioProfiles)[0] ||
            'synestra';
          return {
            ...prev,
            povPreviewReturnViewerId: returnId,
            currentViewer: target,
            activeStudioId: nextSlug,
            activeStudio: STUDIO_SLUG_TO_ID[nextSlug],
          };
        },
        { isSystemHydration: true }
      );
    },
    [updateStore]
  );

  const exitPovPreview = useCallback(() => {
    updateStore(
      (prev) => {
        const realAuthProfile = liveMetaCache.dbCurrentUser
          ? dbUserToViewerProfile(liveMetaCache.dbCurrentUser)
          : null;
        const allProfiles = isSupabaseConfigured()
          ? liveMetaCache.dbUsers
          : getAllViewerProfiles(
              prev.studioAdmins ?? [],
              prev.userAccessOverrides ?? {},
              prev.customUsers ?? []
            );
        const returnTarget =
          realAuthProfile ??
          (prev.povPreviewReturnViewerId
            ? allProfiles.find((p) => p.id === prev.povPreviewReturnViewerId)
            : undefined) ??
          prev.currentViewer;
        return {
          ...prev,
          povPreviewReturnViewerId: null,
          currentViewer: returnTarget,
        };
      },
      { isSystemHydration: true }
    );
  }, [updateStore]);

  const isPovPreviewMode = Boolean(store.povPreviewReturnViewerId);

  const viewerTier: ViewerTier = useMemo(
    () => getViewerTier(store.currentViewer),
    [store.currentViewer]
  );

  const isTier1Super = viewerTier === 1;
  const isTier4Admin = viewerTier === 4;

  const allAllowedStudioScopes: StudioScopeSlug[] = useMemo(
    () => getViewerAllowedStudioScopes(store.currentViewer),
    [store.currentViewer]
  );

  const allowedStudioScopes: StudioScopeSlug[] = useMemo(
    () => filterActiveStudios(allAllowedStudioScopes, store.studioProfiles),
    [allAllowedStudioScopes, store.studioProfiles]
  );

  const canAccessStudio = useCallback(
    (slugOrId: StudioScopeSlug | StudioId): boolean => {
      return canViewerAccessStudio(store.currentViewer, slugOrId);
    },
    [store.currentViewer]
  );

  const canAccessRoute = useCallback(
    (href: string): boolean => {
      return canViewerAccessRoute(store.currentViewer, href);
    },
    [store.currentViewer]
  );

  const allAllowedStudioIds: StudioId[] = useMemo(
    () =>
      STUDIO_SLUG_LIST.filter((slug) =>
        canViewerAccessStudio(store.currentViewer, slug)
      ).map((slug) => STUDIO_SLUG_TO_ID[slug]),
    [store.currentViewer]
  );

  const allowedStudioIds: StudioId[] = useMemo(
    () => filterActiveStudios(allAllowedStudioIds, store.studioProfiles),
    [allAllowedStudioIds, store.studioProfiles]
  );

  const archivedStudioSlugs: string[] = useMemo(
    () => getArchivedStudioSlugs(store.studioProfiles),
    [store.studioProfiles]
  );

  const activeAllowedStudioScopes: StudioScopeSlug[] = allowedStudioScopes;
  const activeAllowedStudioIds: StudioId[] = allowedStudioIds;

  const isStudioLocked = useMemo(
    () => isViewerStudioLocked(store.currentViewer),
    [store.currentViewer]
  );

  const updateStudioRecord = useCallback(
    (
      studioId: StudioId,
      month: MonthKey,
      recipe: (record: StudioMonthlyRecord) => StudioMonthlyRecord
    ) => {
      updateStore((prev) => {
        const currentRec = getSafeStudioMonthlyRecord(prev, month, studioId);
        const nextRec = recipe(currentRec);
        return {
          ...prev,
          records: {
            ...prev.records,
            [month]: {
              ...ensureMonthRecordsBucket(prev.records, month, prev.fxRate),
              [studioId]: nextRec,
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioEquityItems = useCallback(
    (
      studioId: StudioId,
      recipe: (items: StudioEquityItem[]) => StudioEquityItem[]
    ) => {
      updateStore((prev) => {
        const currentItems = prev.equityItemsByStudio[studioId] ?? [];
        const nextItems = recipe(currentItems);
        const nextVerifiedEquity =
          syncVerifiedEquityItemsToRecordEquity(nextItems);
        const activeMonth = prev.activeMonth;
        const currentRec = getSafeStudioMonthlyRecord(prev, activeMonth, studioId);

        return {
          ...prev,
          equityItemsByStudio: {
            ...prev.equityItemsByStudio,
            [studioId]: nextItems,
          },
          records: {
            ...prev.records,
            [activeMonth]: {
              ...ensureMonthRecordsBucket(prev.records, activeMonth, prev.fxRate),
              [studioId]: {
                ...currentRec,
                equity: nextVerifiedEquity,
              },
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioDailyEntries = useCallback(
    (
      studioId: StudioId,
      recipe: (entries: DailySheetEntry[]) => DailySheetEntry[]
    ) => {
      updateStore((prev) => {
        const currentEntries = prev.dailySheetEntries[studioId] ?? [];
        const nextEntries = recipe(currentEntries);
        const activeMonth = prev.activeMonth;
        const currentRec = getSafeStudioMonthlyRecord(prev, activeMonth, studioId);
        const rolledUpRecord = rollupDailyEntriesIntoStudioRecord(
          currentRec,
          nextEntries
        );

        return {
          ...prev,
          dailySheetEntries: {
            ...prev.dailySheetEntries,
            [studioId]: nextEntries,
          },
          records: {
            ...prev.records,
            [activeMonth]: {
              ...ensureMonthRecordsBucket(prev.records, activeMonth, prev.fxRate),
              [studioId]: rolledUpRecord,
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioHouseholdExpenses = useCallback(
    (
      studioId: StudioId,
      recipe: (items: HouseholdExpenseItem[]) => HouseholdExpenseItem[]
    ) => {
      updateStore((prev) => {
        const currentItems = prev.householdExpenses[studioId] ?? [];
        const nextItems = recipe(currentItems);
        return {
          ...prev,
          householdExpenses: {
            ...prev.householdExpenses,
            [studioId]: nextItems,
          },
        };
      });
    },
    [updateStore]
  );

  const updateHrMembers = useCallback(
    (recipe: (members: HrMemberRecord[]) => HrMemberRecord[]) => {
      updateStore((prev) => {
        const nextMembers = recipe(prev.hrMembers).map((m) => ({
          ...m,
          roleCategory: m.roleCategory ?? inferHrRoleCategory(m.role),
          status: computeHrMemberStatus(m.documents),
        }));
        return {
          ...prev,
          hrMembers: nextMembers,
        };
      });
    },
    [updateStore]
  );

  /**
   * Upload / replace / remove a single HR vault document.
   * Passing `null` removes the file AND flips the document flag to false,
   * which immediately recomputes ACTIVE vs IDLE across the whole app.
   */
  const setHrMemberDocument = useCallback(
    (
      memberId: string,
      docKey: keyof HrMemberDocuments,
      file: HrDocumentPreview | null
    ) => {
      updateHrMembers((prev) =>
        prev.map((m) => {
          if (m.id !== memberId) return m;
          const nextDocs: HrMemberDocuments = {
            ...m.documents,
            [docKey]: Boolean(file),
          };
          return {
            ...m,
            documents: nextDocs,
            documentFiles: { ...(m.documentFiles ?? {}), [docKey]: file },
          };
        })
      );
    },
    [updateHrMembers]
  );

  const updateHouseholdBudget = useCallback(
    (month: MonthKey, studioId: StudioId, budgetIDR: unknown) => {
      updateStore((prev) => {
        const monthMap =
          prev.householdBudgetsIDR?.[month] ??
          ({} as Record<StudioId, number>);
        return {
          ...prev,
          householdBudgetsIDR: {
            ...prev.householdBudgetsIDR,
            [month]: {
              ...monthMap,
              [studioId]: Math.max(0, safeIDR(budgetIDR)),
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateHouseholdAttachment = useCallback(
    (
      month: MonthKey,
      studioId: StudioId,
      key: keyof HouseholdAttachmentPair,
      file: HrDocumentPreview | null
    ) => {
      updateStore((prev) => {
        const monthMap =
          prev.householdAttachments?.[month] ??
          ({} as Record<StudioId, HouseholdAttachmentPair>);
        const current: HouseholdAttachmentPair = monthMap[studioId] ?? {
          mutasiRekening: null,
          strukBelanja: null,
        };
        return {
          ...prev,
          householdAttachments: {
            ...prev.householdAttachments,
            [month]: {
              ...monthMap,
              [studioId]: { ...current, [key]: file },
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateHouseholdNotes = useCallback(
    (
      month: MonthKey,
      studioId: StudioId,
      recipe: (notes: NoteEntry[]) => NoteEntry[]
    ) => {
      updateStore((prev) => {
        const monthMap =
          prev.householdNotes?.[month] ?? ({} as Record<StudioId, NoteEntry[]>);
        return {
          ...prev,
          householdNotes: {
            ...prev.householdNotes,
            [month]: {
              ...monthMap,
              [studioId]: recipe(monthMap[studioId] ?? []),
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioCpm = useCallback(
    (studioId: StudioId, cpmValue: unknown) => {
      updateStore((prev) => ({
        ...prev,
        cpmByStudio: {
          ...prev.cpmByStudio,
          [studioId]: Math.max(0, safeUSD(cpmValue)),
        },
      }));
    },
    [updateStore]
  );

  const updateStudioMonthlyTarget = useCallback(
    (studioId: StudioId, targetUsd: unknown) => {
      updateStore((prev) => ({
        ...prev,
        monthlyTargetUSDByStudio: {
          ...prev.monthlyTargetUSDByStudio,
          [studioId]: Math.max(0, safeUSD(targetUsd)),
        },
      }));
    },
    [updateStore]
  );

  const updateStudioTargetUsd = useCallback(
    (studioId: StudioId, targetUsd: unknown) => {
      const nextVal = Math.max(0, safeUSD(targetUsd));
      updateStore((prev) => ({
        ...prev,
        studioTargetUSDByStudio: {
          ...(prev.studioTargetUSDByStudio ?? {}),
          [studioId]: nextVal,
        },
        ...(nextVal > 0
          ? {
              monthlyTargetUSDByStudio: {
                ...prev.monthlyTargetUSDByStudio,
                [studioId]: nextVal,
              },
            }
          : {}),
      }));
    },
    [updateStore]
  );

  const addCustomMarketPlatform = useCallback(
    (studioId: StudioId, marketName: string) => {
      const cleanMarket = marketName.trim();
      if (!cleanMarket) return;
      updateStore((prev) => {
        const existing = prev.customMarketsByStudio[studioId] ?? [];
        if (existing.includes(cleanMarket)) return prev;
        return {
          ...prev,
          customMarketsByStudio: {
            ...prev.customMarketsByStudio,
            [studioId]: [...existing, cleanMarket],
          },
        };
      });
    },
    [updateStore]
  );

  const addStudioAccount = useCallback(
    (
      studioId: StudioId,
      meta: {
        accountName: string;
        adminName: string;
        marketPlatform: MarketPlatform;
      }
    ) => {
      const cleanName = meta.accountName.trim();
      if (!cleanName) return;
      const cleanAdmin =
        meta.adminName.trim() || STUDIO_COORDINATORS[studioId] || 'Admin';
      const cleanPlatform = (meta.marketPlatform || 'VGen').trim() || 'VGen';
      const slug = STUDIO_ID_TO_SLUG[studioId];
      const platformSlug = cleanPlatform
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'vgen';
      const entropy =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().slice(0, 8)
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const newId = `${slug}-${platformSlug}-acc-${entropy}`;
      const cleanHandle = `${cleanPlatform
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')}.com/${cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')}`;

      const newAccount: StudioAccount = {
        id: newId,
        name: cleanName,
        adminName: cleanAdmin,
        platform: cleanPlatform,
        handle: cleanHandle,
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
          newChatNotes: `Akun baru ${cleanName} (${cleanPlatform})`,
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

      updateStore((prev) => {
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: [
                ...rec.accounts,
                {
                  ...newAccount,
                  ordersDetail: {
                    ...newAccount.ordersDetail,
                    activeOrderItems: [],
                  },
                  last7Days: {
                    ...newAccount.last7Days,
                    newOrderItems: [],
                    newPaymentItems: [],
                    adminNotes: [],
                  },
                  kpiChecklist: newAccount.kpiChecklist.map((k) => ({ ...k })),
                },
              ],
            },
          };
        }

        const existingCustom = prev.customMarketsByStudio[studioId] ?? [];
        const isPreset = DEFAULT_MARKET_PLATFORMS.includes(cleanPlatform);
        const nextCustom =
          !isPreset && !existingCustom.includes(cleanPlatform)
            ? [...existingCustom, cleanPlatform]
            : existingCustom;

        return {
          ...prev,
          records: nextRecords,
          customMarketsByStudio: {
            ...prev.customMarketsByStudio,
            [studioId]: nextCustom,
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioAccountMeta = useCallback(
    (
      studioId: StudioId,
      accountId: string,
      patch: {
        accountName?: string;
        adminName?: string;
        marketPlatform?: MarketPlatform;
      }
    ) => {
      updateStore((prev) => {
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: rec.accounts.map((acc) => {
                if (acc.id !== accountId) return acc;
                const nextName =
                  patch.accountName !== undefined
                    ? patch.accountName
                    : acc.name;
                const nextAdmin =
                  patch.adminName !== undefined
                    ? patch.adminName
                    : acc.adminName;
                const nextPlatform =
                  patch.marketPlatform !== undefined
                    ? patch.marketPlatform
                    : acc.platform;
                return {
                  ...acc,
                  name: nextName,
                  adminName: nextAdmin,
                  platform: nextPlatform,
                };
              }),
            },
          };
        }

        const currentDaily = prev.dailySheetEntries[studioId] ?? [];
        const nextDaily = currentDaily.map((entry) => {
          if (entry.accountId !== accountId) return entry;
          return {
            ...entry,
            accountName:
              patch.accountName !== undefined
                ? patch.accountName
                : entry.accountName,
            adminName:
              patch.adminName !== undefined ? patch.adminName : entry.adminName,
          };
        });

        let nextCustom = prev.customMarketsByStudio[studioId] ?? [];
        const trimmedPlat = patch.marketPlatform?.trim();
        if (
          trimmedPlat &&
          !DEFAULT_MARKET_PLATFORMS.includes(trimmedPlat) &&
          !nextCustom.includes(trimmedPlat)
        ) {
          nextCustom = [...nextCustom, trimmedPlat];
        }

        return {
          ...prev,
          records: nextRecords,
          dailySheetEntries: {
            ...prev.dailySheetEntries,
            [studioId]: nextDaily,
          },
          customMarketsByStudio: {
            ...prev.customMarketsByStudio,
            [studioId]: nextCustom,
          },
        };
      });
    },
    [updateStore]
  );

  const removeStudioAccount = useCallback(
    (studioId: StudioId, accountId: string) => {
      updateStore((prev) => {
        const activeRec = getSafeStudioMonthlyRecord(
          prev,
          prev.activeMonth,
          studioId
        );
        if ((activeRec?.accounts?.length ?? 0) <= 1) {
          return prev;
        }
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: rec.accounts.filter((acc) => acc.id !== accountId),
            },
          };
        }
        const currentDaily = prev.dailySheetEntries[studioId] ?? [];
        return {
          ...prev,
          records: nextRecords,
          dailySheetEntries: {
            ...prev.dailySheetEntries,
            [studioId]: currentDaily.filter((e) => e.accountId !== accountId),
          },
        };
      });
    },
    [updateStore]
  );

  const applyLiveAccountStateNoLock = useCallback(
    (
      updater: (prev: WorkspaceStoreState) => WorkspaceStoreState,
      options?: { isSystemHydration?: boolean }
    ) => {
      applyLiveAccountStateInternal(updater, options);
    },
    []
  );

  const createStudioAccountLive = useCallback(
    async (
      studioId: StudioId,
      payload: {
        name: string;
        platform: MarketPlatform;
        status?: 'Active' | 'Development' | 'Suspended';
        monthlyTargetUsd?: number;
        picUserId?: string | null;
        picAdminName?: string;
        notes?: string | null;
      }
    ) => {
      const cleanName = payload.name.trim();
      if (!cleanName) throw new Error('Nama akun wajib diisi.');

      if (!isSupabaseConfigured()) {
        addStudioAccount(studioId, {
          accountName: cleanName,
          adminName: payload.picAdminName || 'Belum ditugaskan',
          marketPlatform: payload.platform,
        });
        return;
      }

      const studioSlug = STUDIO_ID_TO_SLUG[studioId];
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioId: studioSlug,
          name: cleanName,
          platform: payload.platform,
          status: payload.status ?? 'Active',
          monthlyTargetUsd: payload.monthlyTargetUsd ?? 1000,
          picUserId: payload.picUserId ?? null,
          notes: payload.notes ?? null,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        account?: DbAccountRow;
        updatedUsers?: Array<{
          id: string;
          assigned_account_ids?: string[] | null;
          full_name?: string;
        }>;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.account) {
        throw new Error(json.error || 'Gagal menambah akun studio.');
      }

      const dbAcc = json.account;
      knownDbAccountIds.add(dbAcc.id);

      const newAcc = buildBlankStudioAccount({
        id: dbAcc.id,
        name: dbAcc.name,
        platform: dbAcc.platform,
        adminName: payload.picAdminName || 'Belum ditugaskan',
        picUserId: payload.picUserId ?? null,
        status: (dbAcc.status as StudioAccount['status']) ?? 'Active',
      });

      applyLiveAccountStateNoLock((prev) => {
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          const alreadyExists = rec.accounts.some((a) => a.id === newAcc.id);
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: alreadyExists
                ? rec.accounts.map((a) => (a.id === newAcc.id ? { ...a, ...newAcc } : a))
                : [...rec.accounts, { ...newAcc }],
            },
          };
        }
        const updMap = new Map(
          (Array.isArray(json.updatedUsers) ? json.updatedUsers : []).map((u) => [u.id, u])
        );
        const matchedViewer = updMap.get(prev.currentViewer.id);
        const nextViewer =
          matchedViewer && Array.isArray(matchedViewer.assigned_account_ids)
            ? {
                ...prev.currentViewer,
                assignedAccounts: matchedViewer.assigned_account_ids,
              }
            : prev.currentViewer;
        return { ...prev, currentViewer: nextViewer, records: nextRecords };
      });

      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/auth/me');
      invalidateClientFetchCache('/api/hr/members');

      if (Array.isArray(json.updatedUsers) && json.updatedUsers.length > 0) {
        const updMap = new Map(json.updatedUsers.map((u) => [u.id, u]));
        updateLiveMeta((prev) => {
          const matchedCur = prev.dbCurrentUser
            ? updMap.get(prev.dbCurrentUser.id)
            : undefined;
          return {
            ...prev,
            dbCurrentUser:
              prev.dbCurrentUser &&
              matchedCur &&
              Array.isArray(matchedCur.assigned_account_ids)
                ? {
                    ...prev.dbCurrentUser,
                    assigned_account_ids: matchedCur.assigned_account_ids,
                  }
                : prev.dbCurrentUser,
            dbUsers: prev.dbUsers.map((u) => {
              const matched = updMap.get(u.id);
              if (!matched) return u;
              return {
                ...u,
                assignedAccounts: Array.isArray(matched.assigned_account_ids)
                  ? matched.assigned_account_ids
                  : u.assignedAccounts,
              };
            }),
          };
        });
      }
    },
    [addStudioAccount, applyLiveAccountStateNoLock]
  );

  const updateStudioAccountLive = useCallback(
    async (
      studioId: StudioId,
      accountId: string,
      payload: {
        name?: string;
        platform?: MarketPlatform;
        status?: 'Active' | 'Development' | 'Suspended';
        monthlyTargetUsd?: number;
        picUserId?: string | null;
        picAdminName?: string;
        notes?: string | null;
      }
    ) => {
      if (!isSupabaseConfigured()) {
        updateStudioAccountMeta(studioId, accountId, {
          accountName: payload.name,
          adminName: payload.picAdminName,
          marketPlatform: payload.platform,
        });
        return;
      }

      const studioSlug = STUDIO_ID_TO_SLUG[studioId];
      const res = await fetch('/api/accounts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: accountId,
          studioId: studioSlug,
          name: payload.name,
          platform: payload.platform,
          status: payload.status,
          monthlyTargetUsd: payload.monthlyTargetUsd,
          picUserId: payload.picUserId,
          notes: payload.notes,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        account?: DbAccountRow;
        updatedUsers?: Array<{
          id: string;
          assigned_account_ids?: string[] | null;
        }>;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.account) {
        throw new Error(json.error || 'Gagal memperbarui akun studio.');
      }

      const dbAcc = json.account;
      applyLiveAccountStateNoLock((prev) => {
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: rec.accounts.map((acc) =>
                acc.id === accountId
                  ? {
                      ...acc,
                      name: dbAcc.name,
                      platform: dbAcc.platform,
                      status:
                        (dbAcc.status as StudioAccount['status']) ?? acc.status,
                      adminName:
                        payload.picAdminName !== undefined
                          ? payload.picAdminName || 'Belum ditugaskan'
                          : acc.adminName,
                      picUserId:
                        payload.picUserId !== undefined
                          ? payload.picUserId
                          : acc.picUserId,
                    }
                  : acc
              ),
            },
          };
        }
        const updMap = new Map(
          (Array.isArray(json.updatedUsers) ? json.updatedUsers : []).map((u) => [u.id, u])
        );
        const matchedViewer = updMap.get(prev.currentViewer.id);
        const nextViewer =
          matchedViewer && Array.isArray(matchedViewer.assigned_account_ids)
            ? {
                ...prev.currentViewer,
                assignedAccounts: matchedViewer.assigned_account_ids,
              }
            : prev.currentViewer;
        return { ...prev, currentViewer: nextViewer, records: nextRecords };
      });

      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/auth/me');
      invalidateClientFetchCache('/api/hr/members');

      if (Array.isArray(json.updatedUsers) && json.updatedUsers.length > 0) {
        const updMap = new Map(json.updatedUsers.map((u) => [u.id, u]));
        updateLiveMeta((prev) => {
          const matchedCur = prev.dbCurrentUser
            ? updMap.get(prev.dbCurrentUser.id)
            : undefined;
          return {
            ...prev,
            dbCurrentUser:
              prev.dbCurrentUser &&
              matchedCur &&
              Array.isArray(matchedCur.assigned_account_ids)
                ? {
                    ...prev.dbCurrentUser,
                    assigned_account_ids: matchedCur.assigned_account_ids,
                  }
                : prev.dbCurrentUser,
            dbUsers: prev.dbUsers.map((u) => {
              const matched = updMap.get(u.id);
              if (!matched) return u;
              return {
                ...u,
                assignedAccounts: Array.isArray(matched.assigned_account_ids)
                  ? matched.assigned_account_ids
                  : u.assignedAccounts,
              };
            }),
          };
        });
      }
    },
    [updateStudioAccountMeta, applyLiveAccountStateNoLock]
  );

  const deleteStudioAccountLive = useCallback(
    async (studioId: StudioId, accountId: string) => {
      if (!isSupabaseConfigured()) {
        removeStudioAccount(studioId, accountId);
        return;
      }

      const res = await fetch(
        `/api/accounts?id=${encodeURIComponent(accountId)}`,
        { method: 'DELETE' }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        deletedId?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal menghapus akun studio.');
      }

      knownDbAccountIds.delete(accountId);
      applyLiveAccountStateNoLock((prev) => {
        const nextRecords = { ...prev.records };
        for (const m of Object.keys(nextRecords) as MonthKey[]) {
          const rec = nextRecords[m]?.[studioId];
          if (!rec) continue;
          nextRecords[m] = {
            ...nextRecords[m],
            [studioId]: {
              ...rec,
              accounts: rec.accounts.filter((acc) => acc.id !== accountId),
            },
          };
        }
        const nextViewer =
          Array.isArray(prev.currentViewer.assignedAccounts) &&
          prev.currentViewer.assignedAccounts.includes(accountId)
            ? {
                ...prev.currentViewer,
                assignedAccounts: prev.currentViewer.assignedAccounts.filter(
                  (id) => id !== accountId
                ),
              }
            : prev.currentViewer;
        return { ...prev, currentViewer: nextViewer, records: nextRecords };
      });

      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/auth/me');
      invalidateClientFetchCache('/api/hr/members');

      updateLiveMeta((prev) => ({
        ...prev,
        dbCurrentUser: prev.dbCurrentUser
          ? {
              ...prev.dbCurrentUser,
              assigned_account_ids: (prev.dbCurrentUser.assigned_account_ids ?? []).filter(
                (id: string) => id !== accountId
              ),
            }
          : prev.dbCurrentUser,
        dbUsers: prev.dbUsers.map((u) => ({
          ...u,
          assignedAccounts: (u.assignedAccounts ?? []).filter(
            (id) => id !== accountId
          ),
        })),
      }));
    },
    [removeStudioAccount, applyLiveAccountStateNoLock]
  );

  const syncStudioAccountsFromApi = useCallback(
    (
      studioId: StudioId,
      dbAccounts: ReadonlyArray<{
        id: string;
        studio_id?: string;
        name: string;
        platform: string;
        status?: string | null;
      }>,
      studioUsers?: ReadonlyArray<{
        id: string;
        full_name?: string | null;
        assigned_account_ids?: string[] | null;
        is_active?: boolean;
      }>
    ) => {
      syncStudioAccountsFromApiDirect(studioId, dbAccounts, studioUsers);
    },
    []
  );

  const updateStudioInboxEntries = useCallback(
    (
      studioId: StudioId,
      recipe: (entries: InboxProgressEntry[]) => InboxProgressEntry[]
    ) => {
      updateStore((prev) => {
        const currentInbox = prev.inboxEntries[studioId] ?? [];
        const nextInbox = recipe(currentInbox);
        const currentOrders = prev.orderEntries[studioId] ?? [];
        const activeMonth = prev.activeMonth;
        const currentRec = getSafeStudioMonthlyRecord(prev, activeMonth, studioId);
        const syncedRecord = syncOrderAndInboxToStudioRecord(
          currentRec,
          currentOrders,
          nextInbox
        );

        return {
          ...prev,
          inboxEntries: {
            ...prev.inboxEntries,
            [studioId]: nextInbox,
          },
          records: {
            ...prev.records,
            [activeMonth]: {
              ...(prev.records[activeMonth] ?? {}),
              [studioId]: syncedRecord,
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioOrderEntries = useCallback(
    (
      studioId: StudioId,
      recipe: (entries: OrderProgressEntry[]) => OrderProgressEntry[]
    ) => {
      updateStore((prev) => {
        const currentOrders = prev.orderEntries[studioId] ?? [];
        const nextOrders = recipe(currentOrders);
        const currentInbox = prev.inboxEntries[studioId] ?? [];
        const activeMonth = prev.activeMonth;
        const currentRec = getSafeStudioMonthlyRecord(prev, activeMonth, studioId);
        const syncedRecord = syncOrderAndInboxToStudioRecord(
          currentRec,
          nextOrders,
          currentInbox
        );

        return {
          ...prev,
          orderEntries: {
            ...prev.orderEntries,
            [studioId]: nextOrders,
          },
          records: {
            ...prev.records,
            [activeMonth]: {
              ...(prev.records[activeMonth] ?? {}),
              [studioId]: syncedRecord,
            },
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioOutsourceEntries = useCallback(
    (
      studioId: StudioId,
      recipe: (entries: OutsourceEntry[]) => OutsourceEntry[]
    ) => {
      updateStore((prev) => {
        const current = prev.outsourceEntries[studioId] ?? [];
        const next = recipe(current);
        return {
          ...prev,
          outsourceEntries: {
            ...prev.outsourceEntries,
            [studioId]: next,
          },
        };
      });
    },
    [updateStore]
  );

  const updateFreelancers = useCallback(
    (recipe: (items: FreelancerRecord[]) => FreelancerRecord[]) => {
      updateStore((prev) => ({
        ...prev,
        freelancers: recipe(prev.freelancers),
      }));
    },
    [updateStore]
  );

  const addFreelanceGroup = useCallback(
    (groupName: string) => {
      const clean = groupName.trim().toUpperCase();
      if (!clean) return;
      updateStore((prev) => {
        if (prev.freelanceGroups.includes(clean)) return prev;
        return {
          ...prev,
          freelanceGroups: [...prev.freelanceGroups, clean],
        };
      });
    },
    [updateStore]
  );

  const updateStudioAdminPerformance = useCallback(
    (
      studioId: StudioId,
      recipe: (items: AdminPerformanceTarget[]) => AdminPerformanceTarget[]
    ) => {
      updateStore((prev) => {
        const current = prev.adminPerformance[studioId] ?? [];
        return {
          ...prev,
          adminPerformance: {
            ...prev.adminPerformance,
            [studioId]: recipe(current),
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioArtistPerformance = useCallback(
    (
      studioId: StudioId,
      recipe: (items: ArtistPerformanceTarget[]) => ArtistPerformanceTarget[]
    ) => {
      updateStore((prev) => {
        const current = prev.artistPerformance[studioId] ?? [];
        return {
          ...prev,
          artistPerformance: {
            ...prev.artistPerformance,
            [studioId]: recipe(current),
          },
        };
      });
    },
    [updateStore]
  );

  const updateStudioOvertimeEntries = useCallback(
    (studioId: StudioId, recipe: (items: OvertimeEntry[]) => OvertimeEntry[]) => {
      updateStore((prev) => {
        const current = prev.overtimeEntries[studioId] ?? [];
        return {
          ...prev,
          overtimeEntries: {
            ...prev.overtimeEntries,
            [studioId]: recipe(current),
          },
        };
      });
    },
    [updateStore]
  );

  const addStudioAdminUser = useCallback(
    (
      studioId: StudioId,
      meta: {
        name: string;
        email: string;
        assignedAccounts?: string[];
      }
    ) => {
      const cleanName = meta.name.trim();
      const cleanEmail = meta.email.trim().toLowerCase();
      if (!cleanName) return;

      const assigned = (meta.assignedAccounts ?? [])
        .map((s) => s.trim())
        .filter(Boolean);
      const slug = STUDIO_ID_TO_SLUG[studioId];
      const adminId = `admin-${slug}-${Date.now().toString(36)}`;
      const today = new Date().toISOString().slice(0, 10);

      updateStore((prev) => {
        const existingAdmins = prev.studioAdmins ?? [];
        const existingMatch = existingAdmins.find(
          (a) =>
            a.studioId === studioId &&
            (a.email.toLowerCase() === cleanEmail ||
              a.name.toLowerCase() === cleanName.toLowerCase())
        );

        const nextAdmins: StudioAdminUser[] = existingMatch
          ? existingAdmins.map((a) =>
              a.id === existingMatch.id
                ? {
                    ...a,
                    name: cleanName,
                    email: cleanEmail || a.email,
                    assignedAccounts:
                      assigned.length > 0 ? assigned : a.assignedAccounts,
                  }
                : a
            )
          : [
              ...existingAdmins,
              {
                id: adminId,
                studioId,
                name: cleanName,
                email:
                  cleanEmail ||
                  `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '.')}@santer.local`,
                assignedAccounts: assigned,
                createdAt: today,
              },
            ];

        // Assign adminName onto matching studio accounts across all months
        const nextRecords = { ...prev.records };
        if (assigned.length > 0) {
          for (const m of Object.keys(nextRecords) as MonthKey[]) {
            const rec = nextRecords[m]?.[studioId];
            if (!rec) continue;
            nextRecords[m] = {
              ...nextRecords[m],
              [studioId]: {
                ...rec,
                accounts: rec.accounts.map((acc) =>
                  assigned.includes(acc.id) || assigned.includes(acc.name)
                    ? { ...acc, adminName: cleanName }
                    : acc
                ),
              },
            };
          }
        }

        // Sync Admin into studio's AdminPerformance targets if not already listed
        const currentAdminPerf = prev.adminPerformance[studioId] ?? [];
        const activeStudioRec = getSafeStudioMonthlyRecord(
          { records: nextRecords, fxRate: prev.fxRate },
          prev.activeMonth,
          studioId
        );
        const firstAcc = activeStudioRec.accounts[0];
        const targetAcc =
          activeStudioRec.accounts.find(
            (a) => assigned.includes(a.id) || assigned.includes(a.name)
          ) ?? firstAcc;
        const alreadyInPerf = currentAdminPerf.some(
          (p) => p.adminName.toLowerCase() === cleanName.toLowerCase()
        );
        const nextAdminPerf = alreadyInPerf
          ? currentAdminPerf
          : [
              ...currentAdminPerf,
              {
                id: `adm-perf-${slug}-${Date.now().toString(36)}`,
                studioId,
                adminName: cleanName,
                accountId: targetAcc?.id ?? `${slug}-default`,
                accountName:
                  targetAcc?.name ?? `${studioId} (${cleanName})`,
                targetUSD: 1000,
                bonusPoolIDR: 1650000,
              },
            ];

        // Add matching HR member record if not present in this studio
        const alreadyInHr = prev.hrMembers.some(
          (m) =>
            m.studioId === studioId &&
            (m.name.toLowerCase() === cleanName.toLowerCase() ||
              (cleanEmail && m.email.toLowerCase() === cleanEmail))
        );
        const nextYear = new Date(Date.now() + 365 * 86400000)
          .toISOString()
          .slice(0, 10);
        const nextHrMembers: HrMemberRecord[] = alreadyInHr
          ? prev.hrMembers
          : [
              {
                id: `hr-adm-${Date.now().toString(36)}`,
                name: cleanName,
                role: 'Admin Marketing',
                roleCategory: 'Admin',
                division:
                  assigned.length > 0
                    ? `Admin Akun (${assigned.join(', ')})`
                    : `Admin Studio (${studioId})`,
                studioId,
                email:
                  cleanEmail ||
                  `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '.')}@santer.local`,
                joinDate: today,
                bankAccountNumber: '',
                photoUrl: makePortraitSvgDataUri(
                  cleanName,
                  'Admin',
                  studioId,
                  prev.hrMembers.length
                ),
                documents: {
                  ktp: false,
                  nda: false,
                  skbb: false,
                  bankBook: false,
                },
                documentFiles: {},
                contractStart: today,
                contractEnd: nextYear,
                status: 'IDLE',
              },
              ...prev.hrMembers,
            ];

        return {
          ...prev,
          studioAdmins: nextAdmins,
          records: nextRecords,
          adminPerformance: {
            ...prev.adminPerformance,
            [studioId]: nextAdminPerf,
          },
          hrMembers: nextHrMembers,
        };
      });
    },
    [updateStore]
  );

  const removeStudioAdminUser = useCallback(
    (adminId: string) => {
      updateStore((prev) => ({
        ...prev,
        studioAdmins: (prev.studioAdmins ?? []).filter((a) => a.id !== adminId),
      }));
    },
    [updateStore]
  );

  const updateStudioRenstraProfile = useCallback(
    (
      studioId: StudioId,
      recipe: (profile: StudioRenstraProfile) => StudioRenstraProfile
    ) => {
      updateStore((prev) => {
        const current: StudioRenstraProfile = prev.renstraByStudio?.[
          studioId
        ] ?? {
          monthlyGoal: '',
          actionPlan: [],
          strategicNotes: [],
        };
        const nextProfile = recipe(current);
        const activeMonth = prev.activeMonth;
        const currentRec = prev.records[activeMonth]?.[studioId];
        const notesChanged =
          nextProfile.strategicNotes !== current.strategicNotes;
        const isEarlyRenstra = isRenstraEarlyOnlyPeriod(
          liveMetaCache.activePeriodKey,
          liveMetaCache.monthlyPeriods,
          liveMetaCache.renstraEarlyOpenPeriodKey
        );
        // Keep active month's coordinator notes in sync with Renstra strategicNotes (except on early-open Renstra-only months)
        const syncedNotes: NoteEntry[] = nextProfile.strategicNotes
          .map((t) => t.trim())
          .filter(Boolean)
          .map((text, idx) => ({
            id: `renstra-note-${studioId}-${idx + 1}`,
            text,
          }));

        return {
          ...prev,
          renstraByStudio: {
            ...prev.renstraByStudio,
            [studioId]: nextProfile,
          },
          ...(!isEarlyRenstra && currentRec && notesChanged
            ? {
                records: {
                  ...prev.records,
                  [activeMonth]: {
                    ...prev.records[activeMonth],
                    [studioId]: {
                      ...currentRec,
                      notes: syncedNotes,
                    },
                  },
                },
              }
            : {}),
        };
      });
    },
    [updateStore]
  );

  const updateStudioProfile = useCallback(
    async (
      studioId: string,
      updates: UpdateStudioProfilePayload
    ): Promise<{ ok: boolean; error?: string }> => {
      const sanitizedUpdates: UpdateStudioProfilePayload = {
        ...updates,
        ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
        ...(updates.coordinator !== undefined
          ? {
              coordinator:
                sanitizeCoordinatorDisplayName(updates.coordinator) || '-',
            }
          : {}),
        ...(updates.niche !== undefined ? { niche: updates.niche.trim() } : {}),
        ...(updates.logoUrl !== undefined
          ? { logoUrl: updates.logoUrl.trim() }
          : {}),
      };

      updateStore((prev) => {
        const currentProfiles = prev.studioProfiles ?? buildSeedStudioProfiles();
        const existing = currentProfiles[studioId] ?? {
          id: studioId,
          slug: studioId.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name: studioId,
          unitType: 'studio' as StudioUnitType,
          coordinator: '-',
          niche: '',
          activeMarkets: ['VGen'],
          status: 'Aktif' as const,
        };
        const nextProfile: StudioAdminProfile = {
          ...existing,
          ...sanitizedUpdates,
          activeMarkets:
            sanitizedUpdates.activeMarkets ?? existing.activeMarkets,
        };

        let nextRecords = prev.records;
        if (
          sanitizedUpdates.coordinator &&
          STUDIO_LIST.includes(studioId as StudioId)
        ) {
          const stKey = studioId as StudioId;
          const updatedRecords = { ...prev.records };
          for (const month of Object.keys(updatedRecords) as MonthKey[]) {
            const existingSt = updatedRecords[month]?.[stKey];
            if (!existingSt) continue;
            updatedRecords[month] = {
              ...updatedRecords[month],
              [stKey]: {
                ...existingSt,
                coordinator: sanitizedUpdates.coordinator,
              },
            };
          }
          nextRecords = updatedRecords;

          for (const [cachedPk, cachedMonthMap] of Array.from(
            corePeriodCache.entries()
          )) {
            if (cachedMonthMap?.[stKey]) {
              corePeriodCache.set(cachedPk, {
                ...cachedMonthMap,
                [stKey]: {
                  ...cachedMonthMap[stKey],
                  coordinator: sanitizedUpdates.coordinator,
                },
              });
            }
          }
        }

        const nextStudioProfiles = {
          ...currentProfiles,
          [studioId]: nextProfile,
        };
        const shouldClampArchivedActive =
          nextProfile.status === 'Arsip' &&
          (prev.activeStudio === studioId ||
            isStudioArchived(prev.activeStudioId, nextStudioProfiles));
        const fallbackSlug = shouldClampArchivedActive
          ? resolveClampedStudioForViewer(
              prev.currentViewer,
              null,
              nextStudioProfiles
            ) ||
            filterActiveStudios(STUDIO_SLUG_LIST, nextStudioProfiles)[0] ||
            prev.activeStudioId
          : prev.activeStudioId;
        if (shouldClampArchivedActive && typeof window !== 'undefined' && fallbackSlug) {
          try {
            window.localStorage.setItem(
              'sw_active_studio',
              fallbackSlug
            );
          } catch {
            // Ignore storage errors
          }
        }

        return {
          ...prev,
          records: nextRecords,
          studioProfiles: nextStudioProfiles,
          ...(shouldClampArchivedActive
            ? {
                activeStudioId: fallbackSlug,
                activeStudio: STUDIO_SLUG_TO_ID[fallbackSlug],
              }
            : {}),
        };
      });

      const currentAfter = readWorkspaceStore();
      const targetProfile = currentAfter.studioProfiles?.[studioId];
      if (!targetProfile) return { ok: true };

      updateSyncMeta({ syncStatus: 'syncing', syncError: null });
      try {
        await upsertStudioInSupabase(targetProfile, knownDbStudioIds);
        const flushRes = await flushPendingSupabaseSync();
        if (!flushRes.ok) {
          return flushRes;
        }
        invalidateClientFetchCache('/api/studios');
        invalidateClientFetchCache('/api/accounts');
        invalidateClientFetchCache('/api/payroll-database');
        updateSyncMeta({
          syncStatus: 'saved',
          lastSavedWib: formatNowWibHHmm(),
          syncError: null,
        });
        return { ok: true };
      } catch (err) {
        const msg = formatSupabaseErrorMessage(err);
        updateSyncMeta({
          syncStatus: 'error',
          syncError: msg,
        });
        return { ok: false, error: msg };
      }
    },
    [updateStore]
  );

  const addStudioProfile = useCallback(
    async (payload: {
      name: string;
      unitType: StudioUnitType;
      coordinator: string;
      niche: string;
      activeMarkets: string[];
      status?: 'Aktif' | 'Arsip';
      logoUrl?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const cleanName = payload.name.trim();
      if (!cleanName) return { ok: false, error: 'Nama studio wajib diisi.' };
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const id = cleanName;
      const newStudioProfile: StudioAdminProfile = {
        id,
        slug: slug || `unit-${Date.now().toString(36)}`,
        name: cleanName,
        unitType: payload.unitType,
        coordinator:
          sanitizeCoordinatorDisplayName(payload.coordinator) || '-',
        niche: payload.niche.trim() || 'Creative Production',
        activeMarkets:
          payload.activeMarkets.length > 0 ? payload.activeMarkets : ['VGen'],
        status: normalizeStudioStatus(payload.status),
        logoUrl: payload.logoUrl?.trim() || undefined,
        isCustom: true,
      };
      updateStore((prev) => {
        const currentProfiles = prev.studioProfiles ?? buildSeedStudioProfiles();
        return {
          ...prev,
          studioProfiles: {
            ...currentProfiles,
            [id]: newStudioProfile,
          },
        };
      });
      updateSyncMeta({ syncStatus: 'syncing', syncError: null });
      try {
        await upsertStudioInSupabase(newStudioProfile, knownDbStudioIds);
        const flushRes = await flushPendingSupabaseSync();
        if (!flushRes.ok) {
          return flushRes;
        }
        invalidateClientFetchCache('/api/studios');
        invalidateClientFetchCache('/api/accounts');
        invalidateClientFetchCache('/api/payroll-database');
        updateSyncMeta({
          syncStatus: 'saved',
          lastSavedWib: formatNowWibHHmm(),
          syncError: null,
        });
        return { ok: true };
      } catch (err) {
        const msg = formatSupabaseErrorMessage(err);
        updateSyncMeta({
          syncStatus: 'error',
          syncError: msg,
        });
        return { ok: false, error: msg };
      }
    },
    [updateStore]
  );

  const updateUserRoleAndAccess = useCallback(
    (userId: string, payload: UpdateUserRoleAndAccessPayload) => {
      updateStore((prev) => {
        const nextOverrides: Record<string, Partial<ViewerProfile>> = {
          ...(prev.userAccessOverrides ?? {}),
          [userId]: {
            ...(prev.userAccessOverrides?.[userId] ?? {}),
            ...payload,
          },
        };

        // Also sync dynamic studioAdmins if the edited user came from studioAdmins
        const nextStudioAdmins = (prev.studioAdmins ?? []).map((adm) => {
          if (adm.id !== userId) return adm;
          const nextStudioSlug = payload.allowedStudios?.[0];
          const nextStudioId = nextStudioSlug
            ? STUDIO_SLUG_TO_ID[nextStudioSlug]
            : adm.studioId;
          return {
            ...adm,
            name: payload.name ?? adm.name,
            email: payload.email ?? adm.email,
            studioId: nextStudioId,
            assignedAccounts: payload.assignedAccounts ?? adm.assignedAccounts,
          };
        });

        const allProfiles = getAllViewerProfiles(
          nextStudioAdmins,
          nextOverrides,
          prev.customUsers ?? []
        );
        const editedProfile = allProfiles.find((p) => p.id === userId);
        const refreshedViewer =
          allProfiles.find((p) => p.id === prev.currentViewer.id) ??
          prev.currentViewer;

        // Also sync displayRole / title / name into HR Database so HR & Super Admin stay 100% aligned
        const nextDisplayRole =
          payload.displayRole?.trim() || payload.title?.trim() || undefined;
        const targetEmail = (
          payload.email ?? editedProfile?.email ?? ''
        )
          .trim()
          .toLowerCase();
        const targetName = (payload.name ?? editedProfile?.name ?? '')
          .trim()
          .toLowerCase();

        const nextHrMembers = (prev.hrMembers ?? []).map((hr) => {
          const hrEmail = (hr.email ?? '').trim().toLowerCase();
          const hrName = (hr.name ?? '').trim().toLowerCase();
          const matches =
            (targetEmail && hrEmail && hrEmail === targetEmail) ||
            (targetName && hrName && hrName === targetName);
          if (!matches) return hr;
          return {
            ...hr,
            name: payload.name?.trim() || hr.name,
            email: payload.email?.trim().toLowerCase() || hr.email,
            role: nextDisplayRole ?? hr.role,
          };
        });

        return {
          ...prev,
          hrMembers: nextHrMembers,
          studioAdmins: nextStudioAdmins,
          userAccessOverrides: nextOverrides,
          currentViewer: refreshedViewer,
        };
      });

      const existingDbUser = liveMetaCache.dbUsers.find((u) => u.id === userId);
      const after = readWorkspaceStore();
      const allAfter = isSupabaseConfigured()
        ? liveMetaCache.dbUsers
        : getAllViewerProfiles(
            after.studioAdmins ?? [],
            after.userAccessOverrides ?? {},
            after.customUsers ?? []
          );
      const baseUser = existingDbUser ?? allAfter.find((p) => p.id === userId);
      const updatedUser: ViewerProfile | undefined = baseUser
        ? {
            ...baseUser,
            ...payload,
            name: payload.name ?? baseUser.name,
            email: payload.email?.trim().toLowerCase() ?? baseUser.email,
            displayRole:
              payload.displayRole ?? payload.title ?? baseUser.displayRole,
            title: payload.title ?? payload.displayRole ?? baseUser.title,
            allowedStudios:
              payload.allowedStudios !== undefined
                ? payload.allowedStudios
                : baseUser.allowedStudios,
            financeStudios:
              payload.financeStudios !== undefined
                ? payload.financeStudios
                : baseUser.financeStudios,
            householdAccess:
              payload.householdAccess !== undefined
                ? normalizeHouseholdAccess(payload.householdAccess)
                : baseUser.householdAccess,
            assignedAccounts:
              payload.assignedAccounts ?? baseUser.assignedAccounts,
            status: payload.status ?? baseUser.status,
            isCustomTier: payload.isCustomTier ?? baseUser.isCustomTier,
          }
        : undefined;

      if (updatedUser) {
        updateLiveMeta((prevMeta) => ({
          ...prevMeta,
          dbUsers: prevMeta.dbUsers.map((u) =>
            u.id === userId ? updatedUser : u
          ),
        }));
      }

      invalidateClientFetchCache('/api/hr/members');
      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/payroll-database');
      invalidateClientFetchCache('/api/auth/me');

      if (updatedUser?.email) {
        const tier = getViewerTier(updatedUser);
        const dbStudioIds = (updatedUser.allowedStudios ?? []).map((s) =>
          normalizeSlugToDbStudioId(s, knownDbStudioIds)
        );
        const dbFinanceStudioIds = (updatedUser.financeStudios ?? []).map((s) =>
          normalizeSlugToDbStudioId(s, knownDbStudioIds)
        );
        const dbHouseholdAccess =
          tier === 1
            ? (['santer'] as RumahUsahaUnitId[])
            : normalizeHouseholdAccess(updatedUser.householdAccess);
        void upsertManagedUserInSupabase({
          id: updatedUser.dbUserId ?? updatedUser.id,
          email: updatedUser.email.trim().toLowerCase(),
          full_name: updatedUser.name,
          role_label: getViewerDisplayRole(updatedUser),
          division: updatedUser.division ?? '',
          tier,
          studio_ids: dbStudioIds,
          finance_studio_ids: dbFinanceStudioIds,
          assigned_account_ids: updatedUser.assignedAccounts ?? [],
          household_access: dbHouseholdAccess,
          avatar_url: updatedUser.avatarUrl,
          is_active: (updatedUser.status ?? 'Active') === 'Active',
        })
          .then((savedRow) => {
            if (!savedRow) return;
            const mapped = dbUserToViewerProfile(savedRow);
            updateLiveMeta((prevMeta) => ({
              ...prevMeta,
              dbUsers: prevMeta.dbUsers.map((u) =>
                u.id === userId || u.email?.toLowerCase() === mapped.email?.toLowerCase()
                  ? mapped
                  : u
              ),
            }));
            invalidateClientFetchCache('/api/hr/members');
            invalidateClientFetchCache('/api/accounts');
            invalidateClientFetchCache('/api/payroll-database');
            invalidateClientFetchCache('/api/auth/me');
          })
          .catch((err) => {
            updateSyncMeta({
              syncStatus: 'error',
              syncError: formatSupabaseErrorMessage(err),
            });
          });
      }
    },
    [updateStore]
  );

  const createManagedUser = useCallback(
    (payload: {
      name: string;
      email: string;
      title?: string;
      division?: string;
      role: ViewerRole;
      roles?: ViewerRole[];
      isCustomTier?: ViewerTier;
      allowedStudios: StudioScopeSlug[];
      financeStudios?: StudioScopeSlug[];
      householdAccess?: RumahUsahaUnitId[];
      assignedAccounts?: string[];
      allowedRoutesOverride?: string[];
    }) => {
      const cleanName = payload.name.trim();
      const cleanEmail = payload.email.trim().toLowerCase();
      if (!cleanName || !cleanEmail) return;
      const roles =
        payload.roles && payload.roles.length > 0
          ? payload.roles
          : [payload.role];
      const normalizedHousehold = normalizeHouseholdAccess(
        payload.householdAccess ?? []
      );
      const newProfile: ViewerProfile = {
        id: `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: cleanName,
        email: cleanEmail,
        title: payload.title?.trim() || payload.role,
        division: payload.division ?? '',
        role: payload.role,
        roles,
        label: `${cleanName} — ${payload.title?.trim() || payload.role}`,
        allowedStudios: payload.allowedStudios,
        financeStudios: payload.financeStudios ?? [],
        householdAccess: normalizedHousehold,
        status: 'Active',
        isCustomTier: payload.isCustomTier,
        assignedAccounts: payload.assignedAccounts ?? [],
        allowedRoutesOverride: payload.allowedRoutesOverride,
      };
      updateStore((prev) => ({
        ...prev,
        customUsers: [newProfile, ...(prev.customUsers ?? [])],
      }));

      updateLiveMeta((prevMeta) => ({
        ...prevMeta,
        dbUsers: [newProfile, ...prevMeta.dbUsers],
      }));

      invalidateClientFetchCache('/api/hr/members');
      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/payroll-database');
      invalidateClientFetchCache('/api/auth/me');

      const tier = payload.isCustomTier ?? getViewerTier(newProfile);
      void upsertManagedUserInSupabase({
        email: cleanEmail,
        full_name: cleanName,
        role_label: payload.title?.trim() || payload.role,
        division: payload.division ?? '',
        tier,
        studio_ids: newProfile.allowedStudios.map((s) =>
          normalizeSlugToDbStudioId(s, knownDbStudioIds)
        ),
        finance_studio_ids: (newProfile.financeStudios ?? []).map((s) =>
          normalizeSlugToDbStudioId(s, knownDbStudioIds)
        ),
        assigned_account_ids: newProfile.assignedAccounts ?? [],
        household_access:
          tier === 1
            ? ['santer']
            : normalizedHousehold,
        is_active: true,
      })
        .then((dbRow) => {
          if (!dbRow) return;
          const mapped = dbUserToViewerProfile(dbRow);
          updateStore((prev) => ({
            ...prev,
            customUsers: (prev.customUsers ?? []).map((u) =>
              u.id === newProfile.id ? mapped : u
            ),
          }));
          updateLiveMeta((prevMeta) => ({
            ...prevMeta,
            dbUsers: prevMeta.dbUsers.map((u) =>
              u.id === newProfile.id ? mapped : u
            ),
          }));
          invalidateClientFetchCache('/api/hr/members');
          invalidateClientFetchCache('/api/accounts');
          invalidateClientFetchCache('/api/payroll-database');
          invalidateClientFetchCache('/api/auth/me');
        })
        .catch((err) => {
          updateSyncMeta({
            syncStatus: 'error',
            syncError: formatSupabaseErrorMessage(err),
          });
        });
    },
    [updateStore]
  );

  const updatePersonAvatar = useCallback(
    (identifier: PersonAvatarIdentifier, avatarUrl: string | null) => {
      const cleanUrl =
        avatarUrl && avatarUrl.trim().length > 0 ? avatarUrl.trim() : undefined;

      updateStore((prev) => {
        // Gather all linked emails/names across HR & RBAC so both sides stay 100% synced
        const seedIds = new Set<string>();
        const seedEmails = new Set<string>();
        const seedNames = new Set<string>();

        if (identifier.id) seedIds.add(identifier.id.trim().toLowerCase());
        if (identifier.email) seedEmails.add(normalizePersonKey(identifier.email));
        if (identifier.name) seedNames.add(normalizePersonKey(identifier.name));

        const allProfilesBefore = getAllViewerProfiles(
          prev.studioAdmins ?? [],
          prev.userAccessOverrides ?? {},
          prev.customUsers ?? []
        );

        for (const hr of prev.hrMembers ?? []) {
          if (matchesPersonIdentifier(hr, identifier)) {
            seedIds.add(hr.id.trim().toLowerCase());
            if (hr.email) seedEmails.add(normalizePersonKey(hr.email));
            if (hr.name) seedNames.add(normalizePersonKey(hr.name));
          }
        }
        for (const u of allProfilesBefore) {
          if (matchesPersonIdentifier(u, identifier)) {
            seedIds.add(u.id.trim().toLowerCase());
            if (u.email) seedEmails.add(normalizePersonKey(u.email));
            if (u.name) seedNames.add(normalizePersonKey(u.name));
          }
        }

        const isLinked = (c: { id?: string; email?: string; name?: string }) =>
          (c.id && seedIds.has(c.id.trim().toLowerCase())) ||
          (c.email && seedEmails.has(normalizePersonKey(c.email))) ||
          (c.name && seedNames.has(normalizePersonKey(c.name)));

        // 1. Update HR Database members (both avatarUrl and photoUrl)
        const nextHrMembers = (prev.hrMembers ?? []).map((m) =>
          isLinked(m)
            ? {
                ...m,
                avatarUrl: cleanUrl,
                photoUrl: cleanUrl,
              }
            : m
        );

        // 2. Update RBAC userAccessOverrides & customUsers
        const nextOverrides: Record<string, Partial<ViewerProfile>> = {
          ...(prev.userAccessOverrides ?? {}),
        };
        for (const u of allProfilesBefore) {
          if (isLinked(u)) {
            nextOverrides[u.id] = {
              ...(nextOverrides[u.id] ?? {}),
              avatarUrl: cleanUrl,
            };
          }
        }
        const nextCustomUsers = (prev.customUsers ?? []).map((u) =>
          isLinked(u) ? { ...u, avatarUrl: cleanUrl } : u
        );

        // 3. Update personAvatarsByKey lookup map
        const nextMap: Record<string, string> = {
          ...(prev.personAvatarsByKey ?? {}),
        };
        for (const em of Array.from(seedEmails)) {
          if (!em) continue;
          if (cleanUrl) nextMap[`email:${em}`] = cleanUrl;
          else delete nextMap[`email:${em}`];
        }
        for (const nm of Array.from(seedNames)) {
          if (!nm) continue;
          if (cleanUrl) nextMap[`name:${nm}`] = cleanUrl;
          else delete nextMap[`name:${nm}`];
        }

        // 4. Refresh currentViewer immediately
        const refreshedViewer = isLinked(prev.currentViewer)
          ? { ...prev.currentViewer, avatarUrl: cleanUrl }
          : prev.currentViewer;

        return {
          ...prev,
          hrMembers: nextHrMembers,
          userAccessOverrides: nextOverrides,
          customUsers: nextCustomUsers,
          personAvatarsByKey: nextMap,
          currentViewer: refreshedViewer,
        };
      });

      const matchesLiveUser = (u: { id?: string; email?: string | null; name?: string | null }) => {
        const idTarget = (identifier.id ?? '').trim().toLowerCase();
        const emailTarget = normalizePersonKey(identifier.email);
        const nameTarget = normalizePersonKey(identifier.name);
        return (
          (idTarget && u.id && u.id.trim().toLowerCase() === idTarget) ||
          (emailTarget && u.email && normalizePersonKey(u.email) === emailTarget) ||
          (nameTarget && u.name && normalizePersonKey(u.name) === nameTarget)
        );
      };
      const nextLiveUsers = (liveMetaCache.dbUsers ?? []).map((u) =>
        matchesLiveUser(u) ? { ...u, avatarUrl: cleanUrl } : u
      );
      const nextLiveCurrentUser =
        liveMetaCache.dbCurrentUser &&
        matchesLiveUser({
          id: liveMetaCache.dbCurrentUser.id,
          email: liveMetaCache.dbCurrentUser.email,
          name: liveMetaCache.dbCurrentUser.full_name,
        })
          ? {
              ...liveMetaCache.dbCurrentUser,
              avatar_url: cleanUrl ?? null,
            }
          : liveMetaCache.dbCurrentUser;
      updateLiveMeta({
        dbUsers: nextLiveUsers,
        dbCurrentUser: nextLiveCurrentUser,
      });

      invalidateClientFetchCache('/api/hr/members');
      invalidateClientFetchCache('/api/accounts');
      invalidateClientFetchCache('/api/auth/me');

      void updateUserAvatarInSupabase({
        userId: identifier.id,
        email: identifier.email,
        avatarUrl: cleanUrl ?? null,
      })
        .then(() => {
          invalidateClientFetchCache('/api/hr/members');
          invalidateClientFetchCache('/api/accounts');
          invalidateClientFetchCache('/api/auth/me');
        })
        .catch((err) => {
          updateSyncMeta({
            syncStatus: 'error',
            syncError: formatSupabaseErrorMessage(err),
          });
        });
    },
    [updateStore]
  );

  const submitStudioManifest = useCallback(
    (payload: Omit<ManifestSubmissionRecord, 'submittedAt'>) => {
      const key = getManifestSubmissionKey(payload.studioId, payload.periodKey);
      const record: ManifestSubmissionRecord = {
        ...payload,
        submittedAt: new Date().toISOString(),
      };
      updateStore((prev) => ({
        ...prev,
        manifestSubmissions: {
          ...prev.manifestSubmissions,
          [key]: record,
        },
      }));
    },
    [updateStore]
  );

  const revokeStudioManifest = useCallback(
    (studioId: StudioId, periodKey: string) => {
      const key = getManifestSubmissionKey(studioId, periodKey);
      updateStore((prev) => {
        const next = { ...prev.manifestSubmissions };
        delete next[key];
        return {
          ...prev,
          manifestSubmissions: next,
        };
      });
    },
    [updateStore]
  );

  const setSimulateDate1ManifestLock = useCallback(
    (enabled: boolean) => {
      updateStore((prev) => ({
        ...prev,
        simulateDate1ManifestLock: enabled,
      }));
    },
    [updateStore]
  );

  const updateSopBlocks = useCallback(
    (recipe: (blocks: SopDocumentBlock[]) => SopDocumentBlock[]) => {
      updateStore((prev) => ({
        ...prev,
        sopBlocks: recipe(prev.sopBlocks ?? buildSeedSopBlocks()),
      }));
    },
    [updateStore]
  );

  const resetToBaseline = useCallback(() => {
    if (!isResetToBaselineAllowed()) return;
    runGuardedResetToBaseline(() => {
      const fresh = buildDefaultWorkspaceStore();
      writeWorkspaceStore(fresh);
      setStore(fresh);
    });
  }, []);

  const activePeriodRow = useMemo(
    () =>
      liveMeta.monthlyPeriods.find(
        (p) => p.period_key === liveMeta.activePeriodKey
      ) ?? null,
    [liveMeta.monthlyPeriods, liveMeta.activePeriodKey]
  );

  const effectiveRenstraEarlyOpenKey = useMemo(
    () =>
      liveMeta.renstraEarlyOpenPeriodKey ??
      getRenstraEarlyOpenPeriodKey(liveMeta.monthlyPeriods),
    [liveMeta.renstraEarlyOpenPeriodKey, liveMeta.monthlyPeriods]
  );

  const isViewingEarlyRenstraPeriod = isRenstraEarlyOnlyPeriod(
    liveMeta.activePeriodKey,
    liveMeta.monthlyPeriods,
    effectiveRenstraEarlyOpenKey
  );

  const activePeriodStatus: 'OPEN' | 'LOCKED' = isViewingEarlyRenstraPeriod
    ? 'LOCKED'
    : (activePeriodRow?.status ?? 'OPEN');

  const isPeriodLockedForCurrentUser =
    isViewingEarlyRenstraPeriod ||
    (activePeriodStatus === 'LOCKED' && (!isTier1Super || isPovPreviewMode));

  const lockOrUnlockPeriod = useCallback(
    async (periodKey: string, targetStatus: 'OPEN' | 'LOCKED') => {
      const currentActiveKey =
        liveMetaCache.activePeriodKey || monthLabelToPeriodKey(readWorkspaceStore().activeMonth);
      if (targetStatus === 'LOCKED' && periodKey === currentActiveKey) {
        await flushPendingSupabaseSync();
      }
      const current = readWorkspaceStore();
      const targetRow = liveMetaCache.monthlyPeriods.find(
        (p) => p.period_key === periodKey
      );
      const label = targetRow?.label ?? periodKeyToMonthLabel(periodKey);
      const fxRate = targetRow?.fx_rate || current.fxRate || DEFAULT_FX_RATE;

      const { studioInputs } = await resolveTargetPeriodLockInputs({
        periodKey,
        targetStatus,
        currentState: current,
        activePeriodKey: currentActiveKey,
        targetPeriodRow: targetRow ?? null,
        coreCache: corePeriodCache,
        equityCache: equityByPeriodCache,
        isCoreCacheValid: isCorePeriodCacheValid,
        fetchCorePeriod: isSupabaseConfigured()
          ? fetchCorePeriodDataFromSupabase
          : undefined,
        onCachePopulated: (pk, recs, eq) => {
          corePeriodCache.set(pk, recs);
          equityByPeriodCache.set(pk, eq);
          markCorePeriodLoaded(pk);
        },
      });

      updateSyncMeta({ syncStatus: 'syncing', syncError: null });
      try {
        const updated = await setPeriodLockStatusInSupabase({
          periodKey,
          label,
          targetStatus,
          fxRate,
          actorUserId: liveMetaCache.dbCurrentUser?.id ?? null,
          knownDbStudioIds,
          studioInputs,
        });

        invalidateClientFetchCache('/api/periods');
        updateLiveMeta((prev) => {
          const exists = prev.monthlyPeriods.some(
            (p) => p.period_key === updated.period_key
          );
          const nextPeriods = exists
            ? prev.monthlyPeriods.map((p) =>
                p.period_key === updated.period_key ? updated : p
              )
            : [...prev.monthlyPeriods, updated];
          return {
            ...prev,
            monthlyPeriods: sortPeriodsDescending(nextPeriods),
          };
        });
        updateSyncMeta({
          syncStatus: 'saved',
          lastSavedWib: formatNowWibHHmm(),
          syncError: null,
        });

        return updated;
      } catch (err) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError: formatSupabaseErrorMessage(err),
        });
        throw err;
      }
    },
    []
  );

  const copyFFExpensesFromPreviousPeriod = useCallback(
    async (
      studioId: StudioId,
      explicitTargetPeriodKey?: string
    ): Promise<{
      ok: boolean;
      sourcePeriodKey: string | null;
      sourcePeriodLabel: string;
      copiedItemCount: number;
      copiedCategoryCount: number;
      totalCpmIdr: number;
      error?: string;
    }> => {
      const current = readWorkspaceStore();
      const targetPeriodKey =
        explicitTargetPeriodKey ||
        liveMetaCache.activePeriodKey ||
        monthLabelToPeriodKey(current.activeMonth);
      const sourcePeriodKey = getPreviousPeriodKey(targetPeriodKey);
      const sourcePeriodLabel = sourcePeriodKey
        ? periodKeyToMonthLabel(sourcePeriodKey)
        : '';

      if (!sourcePeriodKey) {
        return {
          ok: false,
          sourcePeriodKey: null,
          sourcePeriodLabel: '',
          copiedItemCount: 0,
          copiedCategoryCount: 0,
          totalCpmIdr: 0,
          error: 'Tidak ada periode bulan sebelumnya yang tersedia.',
        };
      }

      const targetMonthKey = getMonthKeyForPeriodKey(
        targetPeriodKey,
        current.activeMonth
      );
      const slug = STUDIO_ID_TO_SLUG[studioId];
      const dbStudioId = normalizeSlugToDbStudioId(slug, knownDbStudioIds);
      const studioIdAliases = [dbStudioId];

      let sourceRows: DbFFItemLike[] = [];
      const existingTargetDbIds = new Set<string>();

      // Collect any existing in-memory target item IDs so only removed rows are cleaned up after upsert
      const existingTargetRec = current.records[targetMonthKey]?.[studioId];
      if (existingTargetRec) {
        const existingTargetBuilt = liveDbRowBuilders.buildFFExpenseRows({
          periodKey: targetPeriodKey,
          dbStudioId,
          fxRate: resolveFxRate(current.fxRate),
          expenseGroups: existingTargetRec.expenseGroups ?? [],
        });
        for (const r of existingTargetBuilt) {
          if (typeof r.id === 'string' && r.id) {
            existingTargetDbIds.add(r.id);
          }
        }
      }

      if (isSupabaseConfigured()) {
        const supabase = createClient();

        // 1. Fetch source month's expense items directly from public.ff_items (alias-safe)
        let sourceRes = await supabase
          .from('ff_items')
          .select(
            'id, period_key, studio_id, item_type, category, person_name, label, usd_amount, idr_amount, is_paid, subgroup_order, sort_order'
          )
          .eq('period_key', sourcePeriodKey)
          .in('studio_id', studioIdAliases)
          .eq('item_type', 'expense')
          .order('subgroup_order', { ascending: true })
          .order('sort_order', { ascending: true })
          .range(0, 1999);

        if (
          sourceRes.error &&
          (sourceRes.error.message ?? '').includes('subgroup_order')
        ) {
          const fallbackRes = await supabase
            .from('ff_items')
            .select(
              'id, period_key, studio_id, item_type, category, person_name, label, usd_amount, idr_amount, is_paid, sort_order'
            )
            .eq('period_key', sourcePeriodKey)
            .in('studio_id', studioIdAliases)
            .eq('item_type', 'expense')
            .order('sort_order', { ascending: true })
            .range(0, 1999);
          sourceRes = fallbackRes as typeof sourceRes;
        }

        if (sourceRes.error) {
          return {
            ok: false,
            sourcePeriodKey,
            sourcePeriodLabel,
            copiedItemCount: 0,
            copiedCategoryCount: 0,
            totalCpmIdr: 0,
            error: formatSupabaseErrorMessage(sourceRes.error),
          };
        }

        sourceRows = (sourceRes.data ?? []) as unknown as DbFFItemLike[];

        // 2. Fetch existing target-month expense row IDs so obsolete rows are deleted ONLY AFTER upsert succeeds
        const existingTargetRes = await supabase
          .from('ff_items')
          .select('id')
          .eq('period_key', targetPeriodKey)
          .in('studio_id', studioIdAliases)
          .eq('item_type', 'expense')
          .range(0, 1999);

        if (!existingTargetRes.error && Array.isArray(existingTargetRes.data)) {
          for (const row of existingTargetRes.data as Array<{ id?: string }>) {
            if (row?.id) existingTargetDbIds.add(row.id);
          }
        }
      } else {
        // Offline / non-Supabase fallback: read in-memory previous month record
        const sourceMonthKey = getMonthKeyForPeriodKey(
          sourcePeriodKey,
          'Oktober 2026'
        );
        const sourceRec = current.records[sourceMonthKey]?.[studioId];
        if (sourceRec && Array.isArray(sourceRec.expenseGroups)) {
          sourceRows = liveDbRowBuilders.buildFFExpenseRows({
            periodKey: sourcePeriodKey,
            dbStudioId,
            fxRate: resolveFxRate(current.fxRate),
            expenseGroups: sourceRec.expenseGroups,
          }) as unknown as DbFFItemLike[];
        }
      }

      if (sourceRows.length === 0) {
        return {
          ok: false,
          sourcePeriodKey,
          sourcePeriodLabel,
          copiedItemCount: 0,
          copiedCategoryCount: 0,
          totalCpmIdr: 0,
          error: `Belum ada data pengeluaran tersimpan pada ${sourcePeriodLabel} untuk ${studioId}.`,
        };
      }

      const clonedGroups = cloneExpenseGroupsFromPreviousPeriod(sourceRows);
      const copiedItemCount = clonedGroups.reduce(
        (sum, grp) => sum + grp.items.length,
        0
      );
      const totalCpmIdr = calculateStudioFFSummary(
        clonedGroups.flatMap((g) => g.items),
        []
      ).totalCpmIdr;

      // Exclude any newly upserted IDs; syncStudioPeriodToSupabase runs upsert FIRST, then deletes obsoleteTargetIds
      const nextTargetRows = liveDbRowBuilders.buildFFExpenseRows({
        periodKey: targetPeriodKey,
        dbStudioId,
        fxRate: resolveFxRate(current.fxRate),
        expenseGroups: clonedGroups,
      });
      const nextTargetIds = new Set(
        nextTargetRows
          .map((r) => (typeof r.id === 'string' ? r.id : ''))
          .filter(Boolean)
      );
      const obsoleteTargetIds = Array.from(existingTargetDbIds).filter(
        (id) => !nextTargetIds.has(id)
      );

      if (obsoleteTargetIds.length > 0) {
        queueDeletedRowIds(
          targetPeriodKey,
          'ff_items',
          obsoleteTargetIds
        );
      }

      const timestamp = new Intl.DateTimeFormat('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date());

      updateStudioRecord(studioId, targetMonthKey, (rec) => ({
        ...rec,
        updatedAt: timestamp,
        expenseGroups: clonedGroups,
      }));

      await flushPendingSupabaseSync();

      if (syncMetaCache.syncError) {
        if (obsoleteTargetIds.length > 0) {
          clearQueuedDeletedRowIds(
            targetPeriodKey,
            'ff_items',
            obsoleteTargetIds
          );
        }
        return {
          ok: false,
          sourcePeriodKey,
          sourcePeriodLabel,
          copiedItemCount: 0,
          copiedCategoryCount: 0,
          totalCpmIdr: 0,
          error: syncMetaCache.syncError,
        };
      }

      return {
        ok: true,
        sourcePeriodKey,
        sourcePeriodLabel,
        copiedItemCount,
        copiedCategoryCount: clonedGroups.length,
        totalCpmIdr,
      };
    },
    [updateStudioRecord]
  );

  const isAuthHydrated = !isSupabaseConfigured()
    ? hydrated
    : liveMeta.isAuthHydrated;
  const activeViewer: ViewerProfile | null = isAuthHydrated
    ? store.currentViewer
    : null;
  const activeStudioId: string = isAuthHydrated ? store.activeStudioId : '';

  const isRouteHiddenByAdmin = useCallback(
    (href: string): boolean => {
      return !isRouteVisibleByModuleConfig(href, liveMeta.moduleVisibility);
    },
    [liveMeta.moduleVisibility]
  );

  const updateModuleVisibility = useCallback(
    async (patch: Partial<ModuleVisibilityConfig>) => {
      const optimistic: ModuleVisibilityConfig = {
        ...liveMetaCache.moduleVisibility,
        ...patch,
      };
      updateLiveMeta({ moduleVisibility: optimistic });
      const res = await patchModuleVisibilityOnServer(patch);
      updateLiveMeta({
        moduleVisibility: res.visibility,
        moduleVisibilityMigrationPending: res.migrationPending,
      });
      return res;
    },
    []
  );

  const refreshMaintenanceMode = useCallback(async () => {
    const res = await fetchMaintenanceModeFromServer();
    updateLiveMeta({ maintenanceMode: res.maintenance });
    return res.maintenance;
  }, []);

  const updateMaintenanceMode = useCallback(
    async (patch: {
      enabled?: boolean;
      title?: string;
      message?: string;
      estimatedEnd?: string;
      backgroundGifUrl?: string;
      backgroundBlurPx?: number;
    }) => {
      const res = await patchMaintenanceModeOnServer(patch);
      updateLiveMeta({ maintenanceMode: res.maintenance });
      return res;
    },
    []
  );

  const createOrOpenPeriod = useCallback(
    async (params: {
      periodKey: string;
      label?: string;
      fxRate?: number;
      switchToNew?: boolean;
    }) => {
      updateSyncMeta({ syncStatus: 'syncing', syncError: null });
      try {
        const res = await createOrOpenPeriodOnServer({
          periodKey: params.periodKey,
          label: params.label,
          fxRate: params.fxRate,
          status: 'OPEN',
        });
        invalidateClientFetchCache('/api/periods');
        const createdKey = res.period.period_key;
        dailyByPeriodCache.delete(createdKey);
        renstraByPeriodCache.delete(createdKey);
        loadedPeriodModules.delete(`${createdKey}:daily`);
        loadedPeriodModules.delete(`${createdKey}:renstra`);
        moduleLoadedAt.delete(`${createdKey}:daily`);
        moduleLoadedAt.delete(`${createdKey}:renstra`);
        loadedCorePeriods.delete(createdKey);
        corePeriodLoadedAt.delete(createdKey);
        const sorted = sortPeriodsDescending(res.periods);
        updateLiveMeta({ monthlyPeriods: sorted });
        if (params.switchToNew !== false) {
          await switchWorkspacePeriod(createdKey);
        }
        updateSyncMeta({
          syncStatus: 'saved',
          lastSavedWib: formatNowWibHHmm(),
          syncError: null,
        });
        return res.period;
      } catch (err) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError: formatSupabaseErrorMessage(err),
        });
        throw err;
      }
    },
    []
  );

  const deleteMonthlyPeriod = useCallback(
    async (
      periodKey: string,
      options?: { force?: boolean }
    ): Promise<DeletePeriodServerResult> => {
      updateSyncMeta({ syncStatus: 'syncing', syncError: null });
      try {
        const res = await deleteMonthlyPeriodOnServer(periodKey, options);
        if (!res.ok) {
          updateSyncMeta({ syncStatus: 'idle', syncError: null });
          return res;
        }

        invalidateClientFetchCache('/api/periods');
        corePeriodCache.delete(periodKey);
        equityByPeriodCache.delete(periodKey);
        dailyByPeriodCache.delete(periodKey);
        renstraByPeriodCache.delete(periodKey);
        loadedCorePeriods.delete(periodKey);
        corePeriodLoadedAt.delete(periodKey);
        for (const modKey of Array.from(loadedPeriodModules)) {
          if (modKey.startsWith(`${periodKey}:`)) {
            loadedPeriodModules.delete(modKey);
            moduleLoadedAt.delete(modKey);
          }
        }

        const sorted = sortPeriodsDescending(res.periods);
        updateLiveMeta({
          monthlyPeriods: sorted,
          loadedPeriodKeys: Array.from(loadedCorePeriods),
        });

        // If the deleted period was currently active, immediately switch to the latest remaining period
        if (liveMetaCache.activePeriodKey === periodKey && sorted.length > 0) {
          const fallbackPeriodKey = resolveDefaultOpenPeriodKey(sorted);
          await switchWorkspacePeriod(fallbackPeriodKey);
        }

        updateSyncMeta({
          syncStatus: 'saved',
          lastSavedWib: formatNowWibHHmm(),
          syncError: null,
        });
        return res;
      } catch (err) {
        updateSyncMeta({
          syncStatus: 'error',
          syncError: formatSupabaseErrorMessage(err),
        });
        throw err;
      }
    },
    []
  );

  const liveStudiosLoaded = !isSupabaseConfigured()
    ? hydrated
    : liveMeta.liveStudiosLoaded;
  const hasLoadedLiveCore = !isSupabaseConfigured()
    ? hydrated
    : hydrated &&
      liveMeta.liveStudiosLoaded &&
      liveMeta.loadedPeriodKeys.includes(liveMeta.activePeriodKey);
  const isPeriodLiveReady = useCallback(
    (periodKey?: string): boolean => {
      if (!isSupabaseConfigured()) return hydrated;
      const targetKey = periodKey ?? liveMeta.activePeriodKey;
      return (
        hydrated &&
        liveMeta.liveStudiosLoaded &&
        liveMeta.loadedPeriodKeys.includes(targetKey)
      );
    },
    [hydrated, liveMeta.liveStudiosLoaded, liveMeta.loadedPeriodKeys, liveMeta.activePeriodKey]
  );

  const applyStudioExtrasToStore = useCallback(
    (
      studioId: StudioId,
      periodKey: string,
      extras?: StudioExtrasPayload | null,
      customPlatforms?: string[]
    ) => {
      applyStudioExtrasToStoreDirect(studioId, periodKey, extras, customPlatforms);
    },
    []
  );

  useEffect(() => {
    if (
      isStudioArchived(store.activeStudioId, store.studioProfiles) &&
      allowedStudioScopes.length > 0 &&
      allowedStudioScopes[0] !== store.activeStudioId
    ) {
      setActiveStudio(allowedStudioScopes[0]);
    }
  }, [
    store.activeStudioId,
    store.studioProfiles,
    allowedStudioScopes,
    setActiveStudio,
  ]);

  return {
    store,
    hydrated,
    liveHydrated: liveMeta.liveHydrated,
    liveStudiosLoaded,
    loadedPeriodKeys: liveMeta.loadedPeriodKeys,
    hasLoadedLiveCore,
    isPeriodLiveReady,
    isAuthHydrated,
    activeViewer,
    activeStudioId,
    moduleVisibility: liveMeta.moduleVisibility,
    moduleVisibilityMigrationPending: liveMeta.moduleVisibilityMigrationPending,
    maintenanceMode: liveMeta.maintenanceMode,
    refreshMaintenanceMode,
    updateMaintenanceMode,
    isRouteHiddenByAdmin,
    updateModuleVisibility,
    createOrOpenPeriod,
    deleteMonthlyPeriod,
    syncStatus: syncMetaCache.syncStatus,
    lastSavedWib: syncMetaCache.lastSavedWib,
    syncError: syncMetaCache.syncError,
    clearSyncError,
    monthlyPeriods: liveMeta.monthlyPeriods,
    activePeriodKey: liveMeta.activePeriodKey,
    renstraEarlyOpenPeriodKey: effectiveRenstraEarlyOpenKey,
    activePeriodStatus,
    isPeriodLockedForCurrentUser,
    monthlySnapshots: liveMeta.monthlySnapshots,
    dbCurrentUser: liveMeta.dbCurrentUser,
    hydrateFromSupabase,
    ensureModuleLoaded: ensureWorkspaceModuleLoaded,
    refreshDailyPeriod: refreshWorkspaceDailyPeriod,
    ensureAdminUsersLoaded: ensureAdminUsersRosterLoaded,
    switchActivePeriod,
    lockOrUnlockPeriod,
    copyFFExpensesFromPreviousPeriod,
    flushPendingSync: flushPendingSupabaseSync,
    viewerTier,
    isTier1Super,
    isTier4Admin,
    isPovPreviewMode,
    allowedStudioIds,
    allowedStudioScopes,
    allAllowedStudioIds,
    allAllowedStudioScopes,
    activeAllowedStudioIds,
    activeAllowedStudioScopes,
    archivedStudioSlugs,
    isStudioLocked,
    canAccessStudio,
    canAccessRoute,
    viewerProfiles,
    setActiveStudio,
    setActiveWeek,
    setViewerPreset,
    startPovPreview,
    exitPovPreview,
    updateStore,
    updateStudioRecord,
    updateStudioEquityItems,
    updateStudioDailyEntries,
    updateStudioInboxEntries,
    updateStudioOrderEntries,
    updateStudioOutsourceEntries,
    updateFreelancers,
    addFreelanceGroup,
    updateStudioAdminPerformance,
    updateStudioArtistPerformance,
    updateStudioOvertimeEntries,
    updateStudioHouseholdExpenses,
    updateHouseholdBudget,
    updateHouseholdAttachment,
    updateHouseholdNotes,
    updateHrMembers,
    setHrMemberDocument,
    updateStudioCpm,
    updateStudioMonthlyTarget,
    updateStudioTargetUsd,
    addStudioAccount,
    updateStudioAccountMeta,
    removeStudioAccount,
    createStudioAccountLive,
    updateStudioAccountLive,
    deleteStudioAccountLive,
    syncStudioAccountsFromApi,
    addCustomMarketPlatform,
    updateStudioRenstraProfile,
    submitStudioManifest,
    revokeStudioManifest,
    setSimulateDate1ManifestLock,
    updateSopBlocks,
    updateStudioProfile,
    addStudioProfile,
    updateUserRoleAndAccess,
    createManagedUser,
    updatePersonAvatar,
    addStudioAdminUser,
    removeStudioAdminUser,
    applyStudioExtrasToStore,
    resetToBaseline,
  };
}

// ============================================================================
// BATCH 7 — STUDIO EXTRAS API CLIENT & SANITIZATION + PAYSLIP/INVOICE DRAFTS
// ============================================================================

export interface StudioExtrasDailyParams {
  monthlyTargetUsd?: number;
  studioTargetUsd?: number;
  commissionRatePct?: number;
  perfKursOverride?: number | null;
}

export interface StudioExtrasPayload {
  ffAdditionalNotes?: NoteEntry[];
  nominalIdrOverrides?: Record<string, number>;
  overtimeLogs?: OvertimeEntry[];
  adminPerformance?: AdminPerformanceTarget[];
  artistPerformance?: ArtistPerformanceTarget[];
  dailyParams?: StudioExtrasDailyParams;
  monthlyHistoricalOverrides?: Record<string, Record<string, number>>;
}

export interface StudioExtrasServerResponse {
  ok: boolean;
  status?: number;
  stale?: boolean;
  periodKey?: string;
  studioId?: StudioSlug;
  persisted?: boolean;
  extras?: StudioExtrasPayload;
  customPlatforms?: string[];
  updatedAt?: string | null;
  updatedBy?: string | null;
  error?: string;
}

export function buildStudioExtrasSettingsKey(
  periodKey: string,
  studioSlug: StudioSlug
): string {
  return `studio_extras:${periodKey.trim()}:${studioSlug}`;
}

export function buildStudioCustomPlatformsSettingsKey(
  studioSlug: StudioSlug
): string {
  return `studio_custom_platforms:${studioSlug}`;
}

export function sanitizeCustomPlatformsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

export function sanitizeStudioExtrasPayload(
  raw: unknown,
  fallbackStudioId: StudioId = 'Synestra'
): StudioExtrasPayload {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: StudioExtrasPayload = {};

  if (obj.ffAdditionalNotes !== undefined && Array.isArray(obj.ffAdditionalNotes)) {
    const notes: NoteEntry[] = [];
    for (const item of obj.ffAdditionalNotes) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      if (!id) continue;
      notes.push({
        id: id.slice(0, 120),
        text: typeof rec.text === 'string' ? rec.text.slice(0, 5000) : '',
      });
    }
    out.ffAdditionalNotes = notes;
  }

  if (
    obj.nominalIdrOverrides !== undefined &&
    obj.nominalIdrOverrides &&
    typeof obj.nominalIdrOverrides === 'object'
  ) {
    const map: Record<string, number> = {};
    for (const [accId, rawVal] of Object.entries(
      obj.nominalIdrOverrides as Record<string, unknown>
    )) {
      const cleanId = accId.trim();
      if (!cleanId) continue;
      const num = Number(rawVal);
      if (Number.isFinite(num) && num >= 0) {
        map[cleanId] = Math.round(num);
      }
    }
    out.nominalIdrOverrides = map;
  }

  if (obj.overtimeLogs !== undefined && Array.isArray(obj.overtimeLogs)) {
    const logs: OvertimeEntry[] = [];
    for (const item of obj.overtimeLogs) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const memberName = String(rec.memberName ?? '').trim();
      if (!id || !memberName) continue;
      const rawRole = String(rec.role ?? '').trim();
      const role: OvertimeEntry['role'] =
        rawRole === 'Admin' || rawRole === 'Artist' || rawRole === 'Koordinator'
          ? rawRole
          : 'Artist';
      const hours = Math.max(0, Number(rec.hours) || 0);
      const ratePerHourIDR = Math.max(0, Math.round(Number(rec.ratePerHourIDR) || 0));
      const totalRaw = Number(rec.totalOvertimeIDR);
      const totalOvertimeIDR =
        Number.isFinite(totalRaw) && totalRaw >= 0
          ? Math.round(totalRaw)
          : Math.round(hours * ratePerHourIDR);
      logs.push({
        id: id.slice(0, 120),
        studioId: fallbackStudioId,
        memberName: memberName.slice(0, 160),
        role,
        date: String(rec.date ?? '').trim().slice(0, 32),
        hours,
        projectNote: String(rec.projectNote ?? '').trim().slice(0, 500),
        ratePerHourIDR,
        totalOvertimeIDR,
        isApproved: Boolean(rec.isApproved),
      });
    }
    out.overtimeLogs = logs;
  }

  if (obj.adminPerformance !== undefined && Array.isArray(obj.adminPerformance)) {
    const rows: AdminPerformanceTarget[] = [];
    for (const item of obj.adminPerformance) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const personKey = String(rec.personKey ?? '').trim().slice(0, 160);
      const accountIds = Array.isArray(rec.accountIds)
        ? Array.from(
            new Set(
              rec.accountIds
                .map((v) => String(v ?? '').trim())
                .filter(Boolean)
            )
          )
        : [];
      const accountNames = Array.isArray(rec.accountNames)
        ? rec.accountNames
            .map((v) => String(v ?? '').trim().slice(0, 160))
            .filter(Boolean)
        : [];
      const accountId =
        String(rec.accountId ?? '').trim() || accountIds[0] || personKey;
      if (!id || (!accountId && !personKey)) continue;
      const adminUserIdRaw =
        typeof rec.adminUserId === 'string'
          ? rec.adminUserId.trim().slice(0, 120)
          : rec.adminUserId === null
            ? null
            : undefined;
      const ratingNum = Number(rec.rating);
      const shareNum = Number(rec.sharePct);
      rows.push({
        id: id.slice(0, 120),
        studioId: fallbackStudioId,
        ...(personKey ? { personKey } : {}),
        ...(adminUserIdRaw !== undefined ? { adminUserId: adminUserIdRaw } : {}),
        adminName: String(rec.adminName ?? '').trim().slice(0, 160),
        accountId,
        accountName: String(rec.accountName ?? '').trim().slice(0, 160),
        ...(accountIds.length > 0 ? { accountIds } : {}),
        ...(accountNames.length > 0 ? { accountNames } : {}),
        targetUSD: Math.max(0, Number(rec.targetUSD) || 0),
        bonusPoolIDR: Math.max(0, Math.round(Number(rec.bonusPoolIDR) || 0)),
        ...(Number.isFinite(shareNum)
          ? { sharePct: Math.max(0, Math.min(100, shareNum)) }
          : {}),
        ...(typeof rec.notes === 'string'
          ? { notes: rec.notes.slice(0, 1000) }
          : {}),
        ...(Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5
          ? { rating: Math.round(ratingNum) }
          : {}),
      });
    }
    out.adminPerformance = rows;
  }

  if (obj.artistPerformance !== undefined && Array.isArray(obj.artistPerformance)) {
    const rows: ArtistPerformanceTarget[] = [];
    for (const item of obj.artistPerformance) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const artistName = String(rec.artistName ?? '').trim();
      if (!id || !artistName) continue;
      const ratingNum = Number(rec.rating);
      const shareNum = Number(rec.sharePct);
      rows.push({
        id: id.slice(0, 120),
        studioId: fallbackStudioId,
        artistName: artistName.slice(0, 160),
        role: String(rec.role ?? 'Core Studio Artist').trim().slice(0, 120),
        targetUSD: Math.max(0, Number(rec.targetUSD) || 0),
        bonusPoolIDR: Math.max(0, Math.round(Number(rec.bonusPoolIDR) || 0)),
        ...(Number.isFinite(shareNum)
          ? { sharePct: Math.max(0, Math.min(100, shareNum)) }
          : {}),
        ...(typeof rec.notes === 'string'
          ? { notes: rec.notes.slice(0, 1000) }
          : {}),
        ...(Number.isFinite(ratingNum) && ratingNum >= 1 && ratingNum <= 5
          ? { rating: Math.round(ratingNum) }
          : {}),
      });
    }
    out.artistPerformance = rows;
  }

  if (obj.dailyParams !== undefined && obj.dailyParams && typeof obj.dailyParams === 'object') {
    const dp = obj.dailyParams as Record<string, unknown>;
    const sanitizedDp: StudioExtrasDailyParams = {};
    if (dp.monthlyTargetUsd !== undefined) {
      const num = Number(dp.monthlyTargetUsd);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.monthlyTargetUsd = Math.max(100, num);
      }
    }
    if (dp.studioTargetUsd !== undefined) {
      const num = Number(dp.studioTargetUsd);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.studioTargetUsd =
          Math.round((num + Number.EPSILON) * 100) / 100;
      }
    }
    if (dp.commissionRatePct !== undefined) {
      const num = Number(dp.commissionRatePct);
      if (Number.isFinite(num) && num >= 0) {
        sanitizedDp.commissionRatePct = Math.max(0, Math.min(100, num));
      }
    }
    if (dp.perfKursOverride !== undefined) {
      if (dp.perfKursOverride === null) {
        sanitizedDp.perfKursOverride = null;
      } else {
        const num = Number(dp.perfKursOverride);
        sanitizedDp.perfKursOverride =
          Number.isFinite(num) && num > 0 ? Math.round(num) : null;
      }
    }
    out.dailyParams = sanitizedDp;
  }

  if (
    obj.monthlyHistoricalOverrides !== undefined &&
    obj.monthlyHistoricalOverrides &&
    typeof obj.monthlyHistoricalOverrides === 'object'
  ) {
    const histOut: Record<string, Record<string, number>> = {};
    for (const [periodKey, accMap] of Object.entries(
      obj.monthlyHistoricalOverrides as Record<string, unknown>
    )) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) continue;
      if (!accMap || typeof accMap !== 'object') continue;
      const cleanAccMap: Record<string, number> = {};
      for (const [accId, rawUsd] of Object.entries(accMap as Record<string, unknown>)) {
        const cleanAccId = accId.trim();
        const usdNum = Number(rawUsd);
        if (cleanAccId && Number.isFinite(usdNum) && usdNum >= 0) {
          cleanAccMap[cleanAccId] = roundUsd(usdNum);
        }
      }
      if (Object.keys(cleanAccMap).length > 0) {
        histOut[periodKey] = cleanAccMap;
      }
    }
    out.monthlyHistoricalOverrides = histOut;
  }

  return out;
}

export function mergeStudioExtrasPayload(
  existing: StudioExtrasPayload,
  patch: StudioExtrasPayload
): StudioExtrasPayload {
  const merged: StudioExtrasPayload = {
    ...existing,
    ...(patch.ffAdditionalNotes !== undefined
      ? { ffAdditionalNotes: patch.ffAdditionalNotes }
      : {}),
    ...(patch.nominalIdrOverrides !== undefined
      ? { nominalIdrOverrides: patch.nominalIdrOverrides }
      : {}),
    ...(patch.overtimeLogs !== undefined
      ? { overtimeLogs: patch.overtimeLogs }
      : {}),
    ...(patch.adminPerformance !== undefined
      ? { adminPerformance: patch.adminPerformance }
      : {}),
    ...(patch.artistPerformance !== undefined
      ? { artistPerformance: patch.artistPerformance }
      : {}),
  };

  if (patch.dailyParams !== undefined) {
    merged.dailyParams = {
      ...(existing.dailyParams ?? {}),
      ...patch.dailyParams,
    };
  }

  if (patch.monthlyHistoricalOverrides !== undefined) {
    const baseHist = { ...(existing.monthlyHistoricalOverrides ?? {}) };
    for (const [pKey, accMap] of Object.entries(patch.monthlyHistoricalOverrides)) {
      baseHist[pKey] = {
        ...(baseHist[pKey] ?? {}),
        ...accMap,
      };
    }
    merged.monthlyHistoricalOverrides = baseHist;
  }

  return merged;
}

const studioExtrasFetchSeqMap = new Map<string, number>();
const studioExtrasSaveSeqMap = new Map<string, number>();

export function resetStudioExtrasClientSequences(): void {
  studioExtrasFetchSeqMap.clear();
  studioExtrasSaveSeqMap.clear();
}

function resolveExtrasScopeSlug(studioIdOrSlug: StudioId | StudioSlug | string): StudioSlug {
  const fromDisplay = STUDIO_ID_TO_SLUG[studioIdOrSlug as StudioId];
  if (fromDisplay) return fromDisplay;
  return (normalizeCanonicalStudioSlug(studioIdOrSlug) ?? 'synestra') as StudioSlug;
}

export async function fetchStudioExtrasFromServer(
  periodKey: string,
  studioIdOrSlug: StudioId | StudioSlug | string
): Promise<StudioExtrasServerResponse> {
  const canonicalSlug = resolveExtrasScopeSlug(studioIdOrSlug);
  const scopeKey = `${periodKey}:${canonicalSlug}`;
  const fetchSeq = (studioExtrasFetchSeqMap.get(scopeKey) ?? 0) + 1;
  studioExtrasFetchSeqMap.set(scopeKey, fetchSeq);
  const saveSeqBefore = studioExtrasSaveSeqMap.get(scopeKey) ?? 0;

  try {
    const res = await fetch(
      `/api/ops/studio-extras?periodKey=${encodeURIComponent(
        periodKey
      )}&studioId=${encodeURIComponent(canonicalSlug)}`,
      { cache: 'no-store' }
    );
    const json = (await res.json().catch(() => null)) as
      | StudioExtrasServerResponse
      | null;
    const isStale =
      (studioExtrasFetchSeqMap.get(scopeKey) ?? 0) !== fetchSeq ||
      (studioExtrasSaveSeqMap.get(scopeKey) ?? 0) !== saveSeqBefore;

    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        status: res.status,
        stale: isStale,
        error: json?.error || `Gagal memuat data sekunder studio (HTTP ${res.status}).`,
      };
    }

    return {
      ...json,
      ok: true,
      status: res.status,
      stale: isStale,
      extras: sanitizeStudioExtrasPayload(
        json.extras ?? {},
        STUDIO_SLUG_TO_ID[canonicalSlug]
      ),
      customPlatforms: sanitizeCustomPlatformsList(json.customPlatforms),
    };
  } catch (err) {
    const isStale =
      (studioExtrasFetchSeqMap.get(scopeKey) ?? 0) !== fetchSeq ||
      (studioExtrasSaveSeqMap.get(scopeKey) ?? 0) !== saveSeqBefore;
    return {
      ok: false,
      status: 500,
      stale: isStale,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke server untuk memuat data sekunder studio.',
    };
  }
}

export async function saveStudioExtrasToServer(params: {
  periodKey: string;
  studioId: StudioId | StudioSlug | string;
  patch?: StudioExtrasPayload;
  customPlatforms?: string[];
}): Promise<StudioExtrasServerResponse> {
  const canonicalSlug = resolveExtrasScopeSlug(params.studioId);
  const scopeKey = `${params.periodKey}:${canonicalSlug}`;
  const saveSeq = (studioExtrasSaveSeqMap.get(scopeKey) ?? 0) + 1;
  studioExtrasSaveSeqMap.set(scopeKey, saveSeq);

  try {
    const res = await fetch('/api/ops/studio-extras', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        periodKey: params.periodKey,
        studioId: canonicalSlug,
        ...(params.patch !== undefined ? { extras: params.patch } : {}),
        ...(params.customPlatforms !== undefined
          ? { customPlatforms: params.customPlatforms }
          : {}),
      }),
    });
    const json = (await res.json().catch(() => null)) as
      | StudioExtrasServerResponse
      | null;
    const isStale = (studioExtrasSaveSeqMap.get(scopeKey) ?? 0) !== saveSeq;

    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        status: res.status,
        stale: isStale,
        error:
          json?.error ||
          `Gagal menyimpan data sekunder studio ke Supabase (HTTP ${res.status}).`,
      };
    }

    invalidateClientFetchCache('/api/ops/studio-extras');
    return {
      ...json,
      ok: true,
      status: res.status,
      stale: isStale,
      extras: sanitizeStudioExtrasPayload(
        json.extras ?? {},
        STUDIO_SLUG_TO_ID[canonicalSlug]
      ),
      customPlatforms: sanitizeCustomPlatformsList(json.customPlatforms),
    };
  } catch (err) {
    const isStale = (studioExtrasSaveSeqMap.get(scopeKey) ?? 0) !== saveSeq;
    return {
      ok: false,
      status: 500,
      stale: isStale,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan data sekunder studio ke Supabase.',
    };
  }
}

// --- Payslip & Invoice Session Draft Persistence Helpers ---

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const PENDING_LTK_INVOICE_DRAFT_KEY_SHARED = PENDING_LTK_INVOICE_DRAFT_KEY;
export const INVOICE_FORM_DRAFT_SESSION_KEY = 'sw_invoice_form_draft_v1';
export const PAYSLIP_FORM_DRAFT_SESSION_KEY = 'sw_payslip_form_draft_v1';

export interface StoredInvoiceFormDraft {
  invoice: {
    invoiceNumber: string;
    projectName: string;
    senderStudio: string;
    senderEmail: string;
    invoiceDate: string;
    dueDate: string;
    recipientCustom: string;
    recipientEmail: string;
    currency: 'IDR' | 'USD';
    taxPercent: number;
    bankName: string;
    bankAccountNumber: string;
    bankAccountHolder: string;
    notes: string;
    items: Array<{
      id: string;
      description: string;
      briefName: string;
      qty: number;
      unitPrice: number;
    }>;
  };
  ltkSourceSignature?: string;
  updatedAt: string;
}

export interface StoredPayslipFormDraft {
  studioId: string;
  period: string;
  activePresetId: string | null;
  form: {
    name: string;
    role: string;
    studio: string;
    period: string;
  };
  payslipItems: Array<{
    id: string;
    label: string;
    amount: number;
    type: 'earning' | 'deduction';
    enabled: boolean;
    isCustom?: boolean;
  }>;
  recipientBankInfo: string;
  slipCityDate: string;
  updatedAt: string;
}

function getDefaultSessionStorage(): SessionStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveInvoiceDraftToSession(
  draft: StoredInvoiceFormDraft,
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(INVOICE_FORM_DRAFT_SESSION_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

export function loadInvoiceDraftFromSession(
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): StoredInvoiceFormDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(INVOICE_FORM_DRAFT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredInvoiceFormDraft;
    if (!parsed || typeof parsed !== 'object' || !parsed.invoice) return null;
    if (!Array.isArray(parsed.invoice.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearInvoiceDraftFromSession(
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(INVOICE_FORM_DRAFT_SESSION_KEY);
    storage.removeItem(PENDING_LTK_INVOICE_DRAFT_KEY_SHARED);
  } catch {
    // ignore storage errors
  }
}

export function resolveInitialInvoiceDraftFromSession(
  storage: SessionStorageLike | null = getDefaultSessionStorage()
):
  | {
      source: 'ltk_handoff';
      ltkDraft: LtkInvoiceDraftPayload;
      ltkSourceSignature: string;
    }
  | { source: 'session_draft'; draft: StoredInvoiceFormDraft }
  | { source: 'none' } {
  if (!storage) return { source: 'none' };
  const savedDraft = loadInvoiceDraftFromSession(storage);
  try {
    const rawLtk = storage.getItem(PENDING_LTK_INVOICE_DRAFT_KEY_SHARED);
    if (rawLtk) {
      const parsedLtk = JSON.parse(rawLtk) as LtkInvoiceDraftPayload;
      if (parsedLtk && Array.isArray(parsedLtk.items) && parsedLtk.items.length > 0) {
        if (!savedDraft || savedDraft.ltkSourceSignature !== rawLtk) {
          return {
            source: 'ltk_handoff',
            ltkDraft: parsedLtk,
            ltkSourceSignature: rawLtk,
          };
        }
        return { source: 'session_draft', draft: savedDraft };
      }
    }
  } catch {
    // ignore malformed pending LTK draft
  }

  if (savedDraft) {
    return { source: 'session_draft', draft: savedDraft };
  }
  return { source: 'none' };
}

export function savePayslipDraftToSession(
  draft: StoredPayslipFormDraft,
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(PAYSLIP_FORM_DRAFT_SESSION_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPayslipDraftFromSession(
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): StoredPayslipFormDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PAYSLIP_FORM_DRAFT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPayslipFormDraft;
    if (!parsed || typeof parsed !== 'object' || !parsed.form) return null;
    if (!Array.isArray(parsed.payslipItems)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPayslipDraftFromSession(
  storage: SessionStorageLike | null = getDefaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(PAYSLIP_FORM_DRAFT_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}
