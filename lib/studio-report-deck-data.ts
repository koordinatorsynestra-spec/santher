/**
 * Santher — Studio Weekly & Monthly Account Breakdown Deck Data Builder
 *
 * Pure TypeScript · Zero React / @react-pdf / DOM / Supabase runtime imports.
 * Aggregates live studio accounts, order entries, HR TIM KERJA roster, rolling
 * 5-month MRG, per-market & per-PIC contribution, per-account spotlight slides
 * (Activity Orders Donut, Active Orders by Product, Last 7 Days + Admin Notes,
 * 4-Pillar Renstra/KPI), and 6-per-page paginated Personal Team cards.
 */

import {
  calculateOrderFinancials,
  cleanStudioAccountDisplayName,
  DEFAULT_FX_RATE,
  isFiverrPlatform,
  normalizePlatformDisplay,
  resolveFxRate,
  roundIdr,
  roundUsd,
  usdToIdr,
  type StudioReportAccountInput,
  isGravioraLtkEarningScope,
} from '@/lib/finance-engine';
import {
  buildHrAvatarLookupMap,
  buildStudioTimKerjaFromHr,
  resolveHrAvatarUrlForName,
  type StudioTimKerjaGroup,
  type StudioTimKerjaMemberInput,
  type StudioTimKerjaTalentInput,
} from '@/lib/hr-roster-utils';
import {
  buildStudioRollingMrgSeries,
  getWeekUsdFromValues,
  monthLabelToRollingPeriodKey,
  normalizeMrgStudioSlug,
  type LiveRevenueByPeriodAndStudio,
  type MonthlyDeckFontMode,
  type MonthlyDeckTemplateId,
  type ReportDeckWeekNumber,
  type ResolvedStudioMrgSeries,
} from '@/lib/monthly-deck-templates';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import {
  flattenWeeklyKpiPillarsToChecklist,
  normalizeWeeklyKpiPillars,
  type WeeklyKpiPillar,
} from '@/lib/persistence-meta';
import {
  computeMonthlyAccountActivityFromDaily,
  groupProductsCaseInsensitive,
  matchesSyncAccount,
  type MonthlyAccountActivityResult,
  type ProductBreakdownItem,
  type WeeklyAccountActivityResult,
  type WeeklyAccountSyncInboxInput,
  type WeeklyAccountSyncOrderInput,
  type WeeklySyncWeekScope,
} from '@/lib/weekly-daily-sync';

// ============================================================================
// CONSTANTS & PALETTE FOR CHARTS
// ============================================================================

export const STUDIO_DECK_MARKET_COLORS: readonly string[] = [
  '#7E5A79',
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#6366F1',
  '#14B8A6',
] as const;

export const STUDIO_DECK_ORDER_STATUS_COLORS = {
  delivered: '#10B981',
  inProgress: '#7E5A79',
  inRevision: '#E11D48',
  waitlist: '#64748B',
} as const;

export const STUDIO_DECK_KPI_PILLARS = [
  'Produksi',
  'Marketing',
  'Finance',
  'SDM',
] as const;

export type StudioDeckKpiPillarKey = (typeof STUDIO_DECK_KPI_PILLARS)[number];

export const MAX_ACTIVE_PRODUCT_GROUPS = 6;
export const MAX_KPI_ITEMS_PER_PILLAR = 6;
export const MAX_TEAM_MEMBERS_PER_SLIDE = 6;
export const MAX_MATRIX_ACCOUNTS_VISIBLE = 10;
export const MAX_RENSTRA_STUDIO_PAGES = 2;

// ============================================================================
// INPUT TYPES (PURE & COMPATIBLE WITH STORE + FLAT REPORT INPUTS)
// ============================================================================

export interface StudioDeckKpiItemInput {
  id?: string;
  category: string;
  title: string;
  targetMetric?: string;
  completed: boolean;
}

export interface StudioDeckActiveOrderSlotInput {
  id?: string;
  count: number;
  label: string;
}

export interface StudioDeckAccountInput extends StudioReportAccountInput {
  status?: string;
  ordersDetail?: {
    inProgress?: number;
    inRevision?: number;
    delivered?: number;
    activeOrderItems?: readonly StudioDeckActiveOrderSlotInput[];
    realEarnUsdOverride?: number | null;
    queueCount?: number;
    potentialEarnUsd?: number;
  };
  last7Days?: {
    newChatCount?: number;
    newChatNotes?: string;
    newOrderCount?: number;
    newOrderItems?: readonly string[];
    newPaymentCount?: number;
    newPaymentItems?: readonly string[];
    completedCount?: number;
    completedEarnUsd?: number;
    completedTipUsd?: number;
    adminNotes?: readonly string[] | string;
    adminNotesByWeek?: Partial<Record<'w1' | 'w2' | 'w3' | 'w4', readonly string[]>>;
  };
  kpiChecklist?: readonly StudioDeckKpiItemInput[];
  kpiPillars?: readonly WeeklyKpiPillar[];
}

export interface StudioDeckInboxEntryInput {
  id?: string;
  accountId: string;
  accountName?: string | null;
  week?: 1 | 2 | 3 | 4 | number | string | null;
  date?: string | null;
  clientName?: string;
  product?: string;
  platform?: string | null;
  status?: string | null;
  agreedValueUSD?: number;
  realValueUSD?: number;
  feePct?: number | null;
  paymentMethod?: string | null;
}

export interface StudioDeckRenstraCardInput {
  id?: string;
  title?: string;
  description?: string;
  label?: string;
  pic?: string;
  dueDate?: string;
  completed?: boolean;
}

export interface StudioDeckRenstraColumnInput {
  id?: string;
  title?: string;
  cards?: readonly StudioDeckRenstraCardInput[];
}

export interface StudioDeckOrderEntryInput {
  id?: string;
  accountId: string;
  accountName?: string;
  platform?: string | null;
  product?: string | null;
  item_title?: string | null;
  clientName?: string;
  status?: string | null;
  isDone?: boolean;
  realValueUSD?: number;
  agreedValueUSD?: number;
  partialUSD?: number;
  boostTipUSD?: number;
  paymentMethod?: string | null;
  isTransferred?: boolean | null;
  notes?: string | null;
  carriedPaid?: boolean | null;
  week?: number | string | null;
  orderInDate?: string | null;
  doneDate?: string | null;
}

export interface StudioDeckStudioProfileLike {
  id?: string;
  slug?: string;
  name?: string;
  unitType?: 'studio' | 'project';
  coordinator?: string;
  niche?: string;
  logoUrl?: string;
}

export interface StudioDeckHrMemberInput {
  id?: string | null;
  email?: string | null;
  name?: string | null;
  full_name?: string | null;
  roleLabel?: string | null;
  role_label?: string | null;
  division?: string | null;
  tier?: number | null;
  studioSlugs?: string[] | null;
  studio_ids?: string[] | null;
  financeSlugs?: string[] | null;
  finance_studio_ids?: string[] | null;
  assignedAccountIds?: string[] | null;
  assigned_account_ids?: string[] | null;
  avatar_url?: string | null;
  avatarUrl?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  displayOrder?: number | null;
  hr_meta?: { display_order?: number | null } | null;
}

export interface StudioDeckHrTalentInput {
  id?: string | null;
  studio_id?: string | null;
  studio_slug?: string | null;
  full_name?: string | null;
  name?: string | null;
  role_label?: string | null;
  division?: string | null;
  avatar_url?: string | null;
  avatarUrl?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
  displayOrder?: number | null;
  hr_meta?: { display_order?: number | null } | null;
}

export interface StudioAccountBreakdownDeckInput {
  studioId: string;
  studioSlug?: string;
  studioName?: string;
  niche?: string;
  coordinator?: string;
  adminCoordinator?: string;
  studioProfiles?: Record<string, StudioDeckStudioProfileLike> | null;
  activePeriodKey?: string;
  activeMonth: string;
  selectedWeek: ReportDeckWeekNumber | string;
  scopeAccountId?: string | null;
  scopeMode?: 'studio' | 'account';
  fxRate?: number;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  accounts: readonly StudioDeckAccountInput[];
  orderEntries?: readonly StudioDeckOrderEntryInput[];
  inboxEntries?: readonly StudioDeckInboxEntryInput[];
  aggregationScope?: 'week' | 'month';
  kpiItems?: readonly StudioDeckKpiItemInput[];
  hrMembers?: readonly StudioDeckHrMemberInput[];
  hrTalents?: readonly StudioDeckHrTalentInput[];
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio | null;
  fallbackByPeriodKey?: Readonly<Record<string, number>> | null;
  monthlyGoal?: string;
  studioNotes?: readonly string[];
  renstraBoardColumns?: readonly StudioDeckRenstraColumnInput[];
  renstraActionPlan?: readonly string[];
  templateId?: MonthlyDeckTemplateId | string;
  fontMode?: MonthlyDeckFontMode | string;
  pagesPerAccount?: 1 | 2;
}

// ============================================================================
// OUTPUT TYPES (PRE-PAGINATED, ZERO-OVERFLOW SLIDE DATA)
// ============================================================================

export interface StudioDeckOmsetMatrixRow {
  accountId: string;
  accountName: string;
  platform: string;
  picName: string;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  totalUsd: number;
  totalIdr: number;
  sharePct: number;
  isRollup?: boolean;
}

export interface StudioDeckMarketRow {
  market: string;
  amountUsd: number;
  amountIdr: number;
  sharePct: number;
  accountCount: number;
  color: string;
}

export interface StudioDeckAdminPicRow {
  picName: string;
  picAvatarUrl?: string;
  amountUsd: number;
  amountIdr: number;
  sharePct: number;
  accountCount: number;
  markets: string[];
  doneCount: number;
  activeCount: number;
}

export interface StudioDeckProductGroupItem {
  label: string;
  count: number;
  isOthers?: boolean;
}

export interface StudioDeckKpiPillarBucket {
  pillar: StudioDeckKpiPillarKey;
  items: Array<{
    text: string;
    targetMetric?: string;
    done: boolean;
  }>;
  totalCount: number;
  doneCount: number;
  overflowCount: number;
}

export interface StudioDeckDynamicKpiItem {
  id?: string;
  text: string;
  targetMetric?: string;
  done: boolean;
}

export interface StudioDeckDynamicKpiPillar {
  id: string;
  title: string;
  items: StudioDeckDynamicKpiItem[];
  totalCount: number;
  doneCount: number;
}

export interface StudioDeckDynamicKpiPillarSlice {
  pillarId: string;
  title: string;
  items: StudioDeckDynamicKpiItem[];
  totalCount: number;
  doneCount: number;
  isContinuation?: boolean;
}

export interface StudioDeckDynamicKpiPage {
  pageIndex: number;
  totalKpiPages: number;
  layoutCols: 1 | 2 | 4;
  pillars: StudioDeckDynamicKpiPillarSlice[];
}

export interface StudioDeckRenstraItem {
  id: string;
  title: string;
  description?: string;
  label?: string;
  pic?: string;
  dueDate?: string;
  completed?: boolean;
}

export interface StudioDeckRenstraPillar {
  id: string;
  title: string;
  items: StudioDeckRenstraItem[];
  totalCount: number;
  doneCount: number;
}

export interface StudioDeckRenstraPagePillarSlice {
  pillarId: string;
  title: string;
  items: StudioDeckRenstraItem[];
  totalCount: number;
  doneCount: number;
  isContinuation?: boolean;
}

export interface StudioDeckRenstraSlidePage {
  pageIndex: number;
  totalPages: number;
  layoutCols: 1 | 2 | 3 | 4;
  showGoalBanner: boolean;
  pillars: StudioDeckRenstraPagePillarSlice[];
  actionPlan: string[];
  density?: 'normal' | 'dense';
}

export interface StudioDeckStudioRenstra {
  monthlyGoal: string;
  actionPlan: string[];
  pillars: StudioDeckRenstraPillar[];
  totalItems: number;
  doneItems: number;
  hasContent: boolean;
  pages: StudioDeckRenstraSlidePage[];
}

export interface StudioAccountSpotlightSlideData {
  accountId: string;
  accountName: string;
  platform: string;
  picName: string;
  picAvatarUrl?: string;
  status: string;
  orderCounts: {
    deliveredCount: number;
    inProgressCount: number;
    inRevisionCount: number;
    waitlistCount: number;
    activeCount: number;
    totalOrderCount: number;
  };
  activeOrdersByProduct: StudioDeckProductGroupItem[];
  financial: {
    realEarnUsd: number;
    realEarnIdr: number;
    potentialQueueUsd: number;
    potentialQueueIdr: number;
    queueCount: number;
    potentialSourceMode: 'partial' | 'queue';
    potentialSourceLabel: string;
    potentialItemCount: number;
    w1: number;
    w2: number;
    w3: number;
    w4: number;
    activeWeekUsd: number;
    sharePct: number;
  };
  last7Days: {
    newChatCount: number;
    newChatItems: StudioDeckProductGroupItem[];
    newOrderCount: number;
    newOrderItems: StudioDeckProductGroupItem[];
    newPaymentCount: number;
    newPaymentTotalUsd: number;
    newPaymentItems: StudioDeckProductGroupItem[];
    completedCount: number;
    completedEarnUsd: number;
    completedTipUsd: number;
    completedItems: StudioDeckProductGroupItem[];
    highlights: string[];
    adminNotes: string[];
  };
  kpiPillars: Record<StudioDeckKpiPillarKey, StudioDeckKpiPillarBucket>;
  kpiPillarList: StudioDeckDynamicKpiPillar[];
  kpiPages: StudioDeckDynamicKpiPage[];
  totalKpiCount: number;
  doneKpiCount: number;
}

export interface StudioDeckTeamMember {
  id: string;
  name: string;
  role: string;
  group: StudioTimKerjaGroup;
  isPic: boolean;
  avatarUrl?: string;
  accountsHandled: string[];
}

export interface StudioAccountBreakdownDeckData {
  scopeMode: 'studio' | 'account';
  studioId: string;
  studioSlug: string;
  studioName: string;
  niche: string;
  coordinator: string;
  activePeriodKey: string;
  activeMonth: string;
  selectedWeek: ReportDeckWeekNumber;
  selectedWeekLabel: string;
  periodSubtitle: string;
  fxRate: number;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  accountCount: number;
  teamCount: number;
  topContributor: {
    accountId: string;
    accountName: string;
    platform: string;
    totalUsd: number;
    sharePct: number;
  } | null;
  topContributorLabel: string;
  rollingMrg: ResolvedStudioMrgSeries;
  totals: {
    w1Usd: number;
    w2Usd: number;
    w3Usd: number;
    w4Usd: number;
    totalUsd: number;
    totalIdr: number;
    selectedWeekUsd: number;
    selectedWeekIdr: number;
    doneCount: number;
    inProgressCount: number;
    inRevisionCount: number;
    waitlistCount: number;
    activeOrderCount: number;
    totalOrderCount: number;
    potentialQueueUsd: number;
    potentialQueueIdr: number;
    potentialPartialUsd: number;
    potentialFiverrQueueUsd: number;
    potentialSourceLabel: string;
  };
  omsetMatrixRows: StudioDeckOmsetMatrixRow[];
  omsetMatrixDisplayRows: StudioDeckOmsetMatrixRow[];
  marketBreakdown: StudioDeckMarketRow[];
  adminPicBreakdown: StudioDeckAdminPicRow[];
  accountSpotlights: StudioAccountSpotlightSlideData[];
  teamMembers: StudioDeckTeamMember[];
  teamPages: StudioDeckTeamMember[][];
  monthlyGoal: string;
  studioNotes: string[];
  studioRenstra: StudioDeckStudioRenstra;
  totalSlides: number;
}

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

export function normalizeReportWeekNumber(
  raw?: ReportDeckWeekNumber | string | null
): ReportDeckWeekNumber {
  if (typeof raw === 'number') {
    if (raw === 1 || raw === 2 || raw === 3 || raw === 4) return raw;
    return Math.min(4, Math.max(1, Math.round(raw))) as ReportDeckWeekNumber;
  }
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean.includes('1')) return 1;
  if (clean.includes('2')) return 2;
  if (clean.includes('3')) return 3;
  if (clean.includes('4')) return 4;
  return 1;
}

function safeNum(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function isCanceledOrderStatus(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return s === 'cancelled' || s === 'canceled' || s === 'refunded';
}

function isDoneOrderStatus(status?: string | null, isDone?: boolean): boolean {
  if (isDone === true) return true;
  const s = (status ?? '').trim().toLowerCase();
  return s === 'done' || s === 'completed' || s === 'selesai' || s === 'delivered';
}

function resolveOrderNetUsd(
  order: StudioDeckOrderEntryInput,
  fallbackPlatform: string,
  fxRate: number
): number {
  if (order.realValueUSD !== undefined && order.realValueUSD !== null) {
    return Math.max(0, roundUsd(Number(order.realValueUSD) || 0));
  }
  return calculateOrderFinancials({
    platform: order.platform ?? fallbackPlatform,
    agreedUsd: safeNum(order.agreedValueUSD),
    boostTipUsd: safeNum(order.boostTipUSD),
    paymentMethod: order.paymentMethod,
    fxRate,
  }).netRealUsd;
}

function normalizeProductTitle(raw?: string | null): string {
  const clean = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Order Custom';
  return clean;
}

function normalizeKpiPillarKey(raw?: string | null): StudioDeckKpiPillarKey {
  const low = String(raw ?? '').trim().toLowerCase();
  if (low.includes('mkt') || low.includes('mark') || low.includes('promo') || low.includes('sosmed')) {
    return 'Marketing';
  }
  if (low.includes('fin') || low.includes('keuang') || low.includes('omset') || low.includes('kas')) {
    return 'Finance';
  }
  if (low.includes('sdm') || low.includes('hr') || low.includes('tim') || low.includes('team') || low.includes('talent')) {
    return 'SDM';
  }
  return 'Produksi';
}

function splitCleanNoteLines(
  raw?: readonly string[] | string | null,
  maxLines = 5
): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? [raw]
      : [];
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const item of arr) {
    const parts = String(item ?? '').split(/\r?\n/);
    for (const part of parts) {
      const cleaned = part
        .replace(/^[-•*·\s]+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(cleaned);
      if (lines.length >= maxLines) return lines;
    }
  }
  return lines;
}

const LEGACY_OCT_SEED_KPI_IDS = new Set([
  'kpi-prod-1',
  'kpi-prod-2',
  'kpi-prod-3',
  'kpi-mkt-1',
  'kpi-mkt-2',
  'kpi-mkt-3',
  'kpi-fin-1',
  'kpi-fin-2',
  'kpi-sdm-1',
  'kpi-sdm-2',
  'g-kpi-1',
  'g-kpi-2',
  'g-kpi-3',
  'g-kpi-4',
  'g-kpi-5',
]);

const LEGACY_OCT_SEED_TITLES = new Set([
  'produksi bgm shop',
  'produksi bgm shop & asset pack',
  'update sample showcase rigging 2.0',
  'target earning $2000',
  'maintain <= 10 days delivery sla',
  'minggu 1-4 content posts',
  'minggu 1-4 content posts & seo listing',
  'review & mapping seo vgen',
  'launch drawmarket & ko-fi catalog',
  'weekly payout reconciliation < 14:00 wib',
  'onboard backup colorist assistant',
  'weekly art director qc sync',
  'internal artist slot sync',
  'weekly admin & artist slot sync',
]);

const LEGACY_OCT_SEED_METRICS = new Set([
  'w4 oktober',
  '$1,570 / $2,000',
]);

function isLegacyOctoberSeedKpiItem(item: StudioDeckKpiItemInput): boolean {
  const idLow = (item.id ?? '').trim().toLowerCase();
  const titleLow = (item.title ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const metricLow = (item.targetMetric ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (LEGACY_OCT_SEED_METRICS.has(metricLow)) return true;
  if (titleLow === 'produksi bgm shop' || titleLow === 'produksi bgm shop & asset pack') {
    return true;
  }
  if (LEGACY_OCT_SEED_KPI_IDS.has(idLow)) return true;
  if (/-kpi-[1-4]$/.test(idLow) && LEGACY_OCT_SEED_TITLES.has(titleLow)) return true;
  if (LEGACY_OCT_SEED_TITLES.has(titleLow) && metricLow.length > 0) return true;
  return false;
}

function isNonBaselinePeriodKey(activePeriodKey: string): boolean {
  const clean = (activePeriodKey ?? '').trim();
  if (!/^\d{4}-\d{2}$/.test(clean)) return false;
  return clean >= '2026-11';
}

function extractDynamicAccountKpiData(
  acc: StudioDeckAccountInput,
  activePeriodKey: string,
  fallbackStudioKpis?: readonly StudioDeckKpiItemInput[]
): {
  legacyFlatItems: StudioDeckKpiItemInput[];
  dynamicPillars: StudioDeckDynamicKpiPillar[];
} {
  // 1. Live custom/ordered kpiPillars (Week 1..4, etc.) ALWAYS preserve exact names & order
  if (Array.isArray(acc.kpiPillars) && acc.kpiPillars.length > 0) {
    const normalized = normalizeWeeklyKpiPillars(
      acc.kpiPillars as WeeklyKpiPillar[]
    );
    const dynamicPillars: StudioDeckDynamicKpiPillar[] = [];
    const legacyFlatItems: StudioDeckKpiItemInput[] = [];

    for (const pillar of normalized) {
      const cleanItems: StudioDeckDynamicKpiItem[] = [];
      for (const card of pillar.cards) {
        const text = (card.title ?? '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const metric = (card.targetMetric ?? '').replace(/\s+/g, ' ').trim();
        const done = Boolean(card.completed);
        cleanItems.push({
          id: card.id,
          text,
          targetMetric: metric || undefined,
          done,
        });
        legacyFlatItems.push({
          id: card.id,
          category: pillar.title,
          title: text,
          targetMetric: metric || undefined,
          completed: done,
        });
      }
      // Strictly omit empty 0/0 pillar boxes
      if (cleanItems.length > 0) {
        dynamicPillars.push({
          id: pillar.id,
          title: pillar.title,
          items: cleanItems,
          totalCount: cleanItems.length,
          doneCount: cleanItems.filter((it) => it.done).length,
        });
      }
    }

    if (dynamicPillars.length > 0) {
      return { legacyFlatItems, dynamicPillars };
    }
  }

  // 2. Fallback to kpiChecklist (or single-account input.kpiItems), filtering stale October seed on >= 2026-11
  const sourceChecklist =
    Array.isArray(acc.kpiChecklist) && acc.kpiChecklist.length > 0
      ? acc.kpiChecklist
      : Array.isArray(fallbackStudioKpis) && fallbackStudioKpis.length > 0
        ? fallbackStudioKpis
        : [];

  const guardOctSeed = isNonBaselinePeriodKey(activePeriodKey);
  const filteredChecklist = sourceChecklist.filter((k) => {
    const title = (k.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) return false;
    if (guardOctSeed && isLegacyOctoberSeedKpiItem(k)) return false;
    return true;
  });

  if (filteredChecklist.length === 0) {
    return { legacyFlatItems: [], dynamicPillars: [] };
  }

  // Group strictly by original category name in first-seen order (NEVER collapse into 4 fixed buckets)
  const grouped = new Map<
    string,
    { id: string; title: string; items: StudioDeckDynamicKpiItem[] }
  >();
  const legacyFlatItems: StudioDeckKpiItemInput[] = [];

  for (let i = 0; i < filteredChecklist.length; i++) {
    const k = filteredChecklist[i]!;
    const title = (k.title ?? '').replace(/\s+/g, ' ').trim();
    const metric = (k.targetMetric ?? '').replace(/\s+/g, ' ').trim();
    const catTitle =
      String(k.category ?? '').replace(/\s+/g, ' ').trim() || 'KPI Utama';
    const catKey = catTitle.toLowerCase();
    let bucket = grouped.get(catKey);
    if (!bucket) {
      const slug = catKey.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      bucket = {
        id: `pillar-${slug || grouped.size + 1}`,
        title: catTitle,
        items: [],
      };
      grouped.set(catKey, bucket);
    }
    const done = Boolean(k.completed);
    bucket.items.push({
      id: k.id ?? `kpi-${i + 1}`,
      text: title,
      targetMetric: metric || undefined,
      done,
    });
    legacyFlatItems.push({
      id: k.id,
      category: bucket.title,
      title,
      targetMetric: metric || undefined,
      completed: done,
    });
  }

  const dynamicPillars: StudioDeckDynamicKpiPillar[] = Array.from(
    grouped.values()
  )
    .filter((b) => b.items.length > 0)
    .map((b) => ({
      id: b.id,
      title: b.title,
      items: b.items,
      totalCount: b.items.length,
      doneCount: b.items.filter((it) => it.done).length,
    }));

  return { legacyFlatItems, dynamicPillars };
}

function estimateKpiItemHeightPt(
  item: StudioDeckDynamicKpiItem,
  charsPerLine: number
): number {
  const fullLabel = item.targetMetric
    ? `${item.text} (${item.targetMetric})`
    : item.text;
  const lines = Math.max(1, Math.ceil(fullLabel.length / Math.max(18, charsPerLine)));
  return lines * 10.6 + 4.5;
}

function estimatePillarCardHeightPt(
  items: readonly StudioDeckDynamicKpiItem[],
  charsPerLine: number
): number {
  const headerAndPaddingPt = 42;
  let body = 0;
  for (const it of items) {
    body += estimateKpiItemHeightPt(it, charsPerLine);
  }
  return headerAndPaddingPt + body;
}

function paginateDynamicKpiPillars(
  pillars: readonly StudioDeckDynamicKpiPillar[]
): StudioDeckDynamicKpiPage[] {
  if (pillars.length === 0) {
    return [
      {
        pageIndex: 0,
        totalKpiPages: 1,
        layoutCols: 1,
        pillars: [],
      },
    ];
  }

  const allSlicesFull: StudioDeckDynamicKpiPillarSlice[] = pillars.map((p) => ({
    pillarId: p.id,
    title: p.title,
    items: p.items,
    totalCount: p.totalCount,
    doneCount: p.doneCount,
    isContinuation: false,
  }));

  if (
    pillars.length === 1 &&
    estimatePillarCardHeightPt(pillars[0]!.items, 114) <= 346
  ) {
    return [
      {
        pageIndex: 0,
        totalKpiPages: 1,
        layoutCols: 1,
        pillars: allSlicesFull,
      },
    ];
  }

  if (
    pillars.length === 2 &&
    pillars.every((p) => estimatePillarCardHeightPt(p.items, 54) <= 346)
  ) {
    return [
      {
        pageIndex: 0,
        totalKpiPages: 1,
        layoutCols: 2,
        pillars: allSlicesFull,
      },
    ];
  }

  if (pillars.length >= 3 && pillars.length <= 4) {
    if (pillars.every((p) => estimatePillarCardHeightPt(p.items, 54) <= 166)) {
      return [
        {
          pageIndex: 0,
          totalKpiPages: 1,
          layoutCols: 2,
          pillars: allSlicesFull,
        },
      ];
    }
    if (
      pillars.length === 4 &&
      pillars.every((p) => estimatePillarCardHeightPt(p.items, 24) <= 346)
    ) {
      return [
        {
          pageIndex: 0,
          totalKpiPages: 1,
          layoutCols: 4,
          pillars: allSlicesFull,
        },
      ];
    }
  }

  // Multi-page lossless 2-column pagination (zero "+N lainnya" truncation)
  const slotMaxH = 342;
  const headerAndPadPt = 44;
  const twoColCharsPerLine = 52;
  const chunks: StudioDeckDynamicKpiPillarSlice[] = [];

  for (const pillar of pillars) {
    let cursor = 0;
    while (cursor < pillar.items.length) {
      let usedH = headerAndPadPt;
      const chunkItems: StudioDeckDynamicKpiItem[] = [];
      while (cursor < pillar.items.length) {
        const nextItem = pillar.items[cursor]!;
        const nextH = estimateKpiItemHeightPt(nextItem, twoColCharsPerLine);
        if (chunkItems.length > 0 && usedH + nextH > slotMaxH) {
          break;
        }
        chunkItems.push(nextItem);
        usedH += nextH;
        cursor += 1;
      }
      chunks.push({
        pillarId: pillar.id,
        title: pillar.title,
        items: chunkItems,
        totalCount: pillar.totalCount,
        doneCount: pillar.doneCount,
        isContinuation: chunks.some((c) => c.pillarId === pillar.id),
      });
    }
  }

  const pagePairs = chunkArray(chunks, 2);
  const totalKpiPages = Math.max(1, pagePairs.length);
  return pagePairs.map((pair, pageIndex) => ({
    pageIndex,
    totalKpiPages,
    layoutCols: 2,
    pillars: pair,
  }));
}

function estimateRenstraCardHeightPt(
  item: StudioDeckRenstraItem,
  charsPerLine: number,
  dense = false
): number {
  const safeChars = Math.max(18, charsPerLine);
  const titleLines = Math.max(1, Math.ceil(item.title.length / safeChars));
  const hasDesc =
    Boolean(item.description) &&
    item.description !== 'Inisiatif siap dieksekusi oleh PIC terkait.';
  const descLines = hasDesc
    ? Math.max(1, Math.ceil((item.description ?? '').length / (safeChars + 6)))
    : 0;
  const hasMeta = Boolean(item.pic || item.dueDate);
  if (dense) {
    return 11 + titleLines * 8 + descLines * 7 + (hasMeta ? 7 : 0);
  }
  return 14 + titleLines * 9 + descLines * 8 + (hasMeta ? 8 : 0);
}

function estimateRenstraPillarHeightPt(
  items: readonly StudioDeckRenstraItem[],
  charsPerLine: number,
  dense = false
): number {
  let h = dense ? 24 : 30;
  for (const it of items) {
    h += estimateRenstraCardHeightPt(it, charsPerLine, dense);
  }
  return h;
}

function buildStudioRenstraData(input: {
  monthlyGoal: string;
  actionPlan?: readonly string[];
  boardColumns?: readonly StudioDeckRenstraColumnInput[];
}): StudioDeckStudioRenstra {
  const monthlyGoal = (input.monthlyGoal ?? '').replace(/\s+/g, ' ').trim();
  const actionPlan = (input.actionPlan ?? [])
    .map((s) => String(s ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const pillars: StudioDeckRenstraPillar[] = [];
  for (let cIdx = 0; cIdx < (input.boardColumns ?? []).length; cIdx++) {
    const col = input.boardColumns![cIdx];
    if (!col) continue;
    const title =
      String(col.title ?? '').replace(/\s+/g, ' ').trim() ||
      `Pilar ${cIdx + 1}`;
    const items: StudioDeckRenstraItem[] = [];
    for (let kIdx = 0; kIdx < (col.cards ?? []).length; kIdx++) {
      const card = col.cards![kIdx];
      if (!card) continue;
      const cardTitle = String(card.title ?? '').replace(/\s+/g, ' ').trim();
      if (!cardTitle) continue;
      const desc = String(card.description ?? '').replace(/\s+/g, ' ').trim();
      const label = String(card.label ?? '').replace(/\s+/g, ' ').trim();
      const pic = String(card.pic ?? '').replace(/\s+/g, ' ').trim();
      const dueDate = String(card.dueDate ?? '').replace(/\s+/g, ' ').trim();
      items.push({
        id: (card.id ?? '').trim() || `ren-${cIdx + 1}-${kIdx + 1}`,
        title: cardTitle,
        description: desc || undefined,
        label: label || undefined,
        pic: pic || undefined,
        dueDate: dueDate || undefined,
        completed:
          typeof card.completed === 'boolean' ? card.completed : undefined,
      });
    }
    if (items.length > 0) {
      pillars.push({
        id: (col.id ?? '').trim() || `ren-col-${cIdx + 1}`,
        title,
        items,
        totalCount: items.length,
        doneCount: items.filter((it) => it.completed === true).length,
      });
    }
  }

  const totalItems = pillars.reduce((s, p) => s + p.totalCount, 0);
  const doneItems = pillars.reduce((s, p) => s + p.doneCount, 0);
  const hasContent = Boolean(
    monthlyGoal || pillars.length > 0 || actionPlan.length > 0
  );

  if (!hasContent) {
    return {
      monthlyGoal,
      actionPlan,
      pillars,
      totalItems,
      doneItems,
      hasContent: false,
      pages: [],
    };
  }

  if (pillars.length === 0) {
    return {
      monthlyGoal,
      actionPlan,
      pillars,
      totalItems,
      doneItems,
      hasContent: true,
      pages: [
        {
          pageIndex: 0,
          totalPages: 1,
          layoutCols: 1,
          showGoalBanner: Boolean(monthlyGoal),
          pillars: [],
          actionPlan,
          density: 'normal',
        },
      ],
    };
  }

  const goalBannerH = monthlyGoal
    ? 24 + Math.max(1, Math.ceil(monthlyGoal.length / 118)) * 10
    : 0;
  const actionPlanH =
    actionPlan.length > 0 ? 22 + Math.ceil(actionPlan.length / 2) * 11 : 0;
  const fullBodyH = 382;
  const page1BodyH = Math.max(210, fullBodyH - goalBannerH);

  const allSlicesFull: StudioDeckRenstraPagePillarSlice[] = pillars.map((p) => ({
    pillarId: p.id,
    title: p.title,
    items: p.items,
    totalCount: p.totalCount,
    doneCount: p.doneCount,
    isContinuation: false,
  }));

  const pages: StudioDeckRenstraSlidePage[] = [];

  if (pillars.length <= 2) {
    const onePageCols: 1 | 2 = pillars.length === 1 ? 1 : 2;
    const onePageChars = onePageCols === 1 ? 112 : 54;
    const maxNormalH = Math.max(
      ...pillars.map((p) =>
        estimateRenstraPillarHeightPt(p.items, onePageChars, false)
      )
    );
    const maxDenseH = Math.max(
      ...pillars.map((p) =>
        estimateRenstraPillarHeightPt(p.items, onePageChars + 8, true)
      )
    );

    if (totalItems <= 8 && maxNormalH + actionPlanH <= page1BodyH) {
      pages.push({
        pageIndex: 0,
        totalPages: 1,
        layoutCols: onePageCols,
        showGoalBanner: Boolean(monthlyGoal),
        pillars: allSlicesFull,
        actionPlan,
        density: 'normal',
      });
    } else if (maxDenseH + actionPlanH <= page1BodyH && totalItems <= 14) {
      pages.push({
        pageIndex: 0,
        totalPages: 1,
        layoutCols: onePageCols,
        showGoalBanner: Boolean(monthlyGoal),
        pillars: allSlicesFull,
        actionPlan,
        density: 'dense',
      });
    } else if (pillars.length === 2) {
      const p0 = pillars[0]!;
      const p1 = pillars[1]!;
      pages.push({
        pageIndex: 0,
        totalPages: 2,
        layoutCols: 1,
        showGoalBanner: Boolean(monthlyGoal),
        pillars: [allSlicesFull[0]!],
        actionPlan: [],
        density: p0.items.length > 7 ? 'dense' : 'normal',
      });
      pages.push({
        pageIndex: 1,
        totalPages: 2,
        layoutCols: 1,
        showGoalBanner: false,
        pillars: [allSlicesFull[1]!],
        actionPlan,
        density:
          p1.items.length > 6 ||
          estimateRenstraPillarHeightPt(p1.items, 112, false) + actionPlanH >
            fullBodyH
            ? 'dense'
            : 'normal',
      });
    } else {
      // Single ultra-dense pillar: split cleanly across max 2 pages without losing items
      const onlyPillar = pillars[0]!;
      const mid = Math.ceil(onlyPillar.items.length / 2);
      if (onlyPillar.items.length > 10) {
        pages.push({
          pageIndex: 0,
          totalPages: 2,
          layoutCols: 1,
          showGoalBanner: Boolean(monthlyGoal),
          pillars: [
            {
              ...allSlicesFull[0]!,
              items: onlyPillar.items.slice(0, mid),
              isContinuation: false,
            },
          ],
          actionPlan: [],
          density: 'dense',
        });
        pages.push({
          pageIndex: 1,
          totalPages: 2,
          layoutCols: 1,
          showGoalBanner: false,
          pillars: [
            {
              ...allSlicesFull[0]!,
              items: onlyPillar.items.slice(mid),
              isContinuation: true,
            },
          ],
          actionPlan,
          density: 'dense',
        });
      } else {
        pages.push({
          pageIndex: 0,
          totalPages: 2,
          layoutCols: 1,
          showGoalBanner: Boolean(monthlyGoal),
          pillars: allSlicesFull,
          actionPlan: [],
          density: 'dense',
        });
        pages.push({
          pageIndex: 1,
          totalPages: 2,
          layoutCols: 1,
          showGoalBanner: false,
          pillars: [],
          actionPlan,
          density: 'normal',
        });
      }
    }
  } else if (pillars.length === 3 || pillars.length === 4) {
    const page1Pillars = allSlicesFull.slice(0, 2);
    const page2Pillars = allSlicesFull.slice(2);
    const p1MaxH = Math.max(
      ...page1Pillars.map((p) => estimateRenstraPillarHeightPt(p.items, 54, false))
    );
    const p1Density: 'normal' | 'dense' =
      page1Pillars.some((p) => p.items.length > 6) ||
      totalItems > 24 ||
      p1MaxH > page1BodyH
        ? 'dense'
        : 'normal';

    const p2Cols: 1 | 2 = page2Pillars.length === 1 ? 1 : 2;
    const p2Chars = p2Cols === 1 ? 112 : 54;
    const p2MaxH = Math.max(
      ...page2Pillars.map((p) =>
        estimateRenstraPillarHeightPt(p.items, p2Chars, false)
      )
    );
    const p2Density: 'normal' | 'dense' =
      page2Pillars.some((p) => p.items.length > 6) ||
      totalItems > 24 ||
      p2MaxH + actionPlanH > fullBodyH
        ? 'dense'
        : 'normal';

    pages.push({
      pageIndex: 0,
      totalPages: 2,
      layoutCols: 2,
      showGoalBanner: Boolean(monthlyGoal),
      pillars: page1Pillars,
      actionPlan: [],
      density: p1Density,
    });
    pages.push({
      pageIndex: 1,
      totalPages: 2,
      layoutCols: p2Cols,
      showGoalBanner: false,
      pillars: page2Pillars,
      actionPlan,
      density: p2Density,
    });
  } else {
    // > 4 pillars: adaptive 3-column (or 4-column) dense grid strictly capped at 2 pages
    const splitIdx = Math.ceil(allSlicesFull.length / 2);
    const page1Pillars = allSlicesFull.slice(0, splitIdx);
    const page2Pillars = allSlicesFull.slice(splitIdx);
    const p1Cols = Math.min(4, Math.max(2, page1Pillars.length)) as 2 | 3 | 4;
    const p2Cols =
      page2Pillars.length === 1
        ? 1
        : (Math.min(4, Math.max(2, page2Pillars.length)) as 2 | 3 | 4);

    pages.push({
      pageIndex: 0,
      totalPages: 2,
      layoutCols: p1Cols,
      showGoalBanner: Boolean(monthlyGoal),
      pillars: page1Pillars,
      actionPlan: [],
      density: 'dense',
    });
    pages.push({
      pageIndex: 1,
      totalPages: 2,
      layoutCols: p2Cols,
      showGoalBanner: false,
      pillars: page2Pillars,
      actionPlan,
      density: 'dense',
    });
  }

  const finalPages = pages.slice(0, MAX_RENSTRA_STUDIO_PAGES);
  const totalPages = finalPages.length;
  for (let i = 0; i < totalPages; i++) {
    finalPages[i]!.pageIndex = i;
    finalPages[i]!.totalPages = totalPages;
  }

  return {
    monthlyGoal,
    actionPlan,
    pillars,
    totalItems,
    doneItems,
    hasContent: true,
    pages: finalPages,
  };
}

function buildFourPillarKpis(
  items: readonly StudioDeckKpiItemInput[]
): {
  pillars: Record<StudioDeckKpiPillarKey, StudioDeckKpiPillarBucket>;
  totalKpiCount: number;
  doneKpiCount: number;
} {
  const rawByPillar: Record<
    StudioDeckKpiPillarKey,
    Array<{ text: string; targetMetric?: string; done: boolean }>
  > = {
    Produksi: [],
    Marketing: [],
    Finance: [],
    SDM: [],
  };

  for (const item of items) {
    const title = (item.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const pillar = normalizeKpiPillarKey(item.category);
    const metric = (item.targetMetric ?? '').replace(/\s+/g, ' ').trim();
    rawByPillar[pillar].push({
      text: title,
      targetMetric: metric || undefined,
      done: Boolean(item.completed),
    });
  }

  let totalKpiCount = 0;
  let doneKpiCount = 0;

  const pillars = {} as Record<StudioDeckKpiPillarKey, StudioDeckKpiPillarBucket>;
  for (const pillar of STUDIO_DECK_KPI_PILLARS) {
    const all = rawByPillar[pillar];
    const done = all.filter((i) => i.done).length;
    totalKpiCount += all.length;
    doneKpiCount += done;
    pillars[pillar] = {
      pillar,
      items: all.slice(0, MAX_KPI_ITEMS_PER_PILLAR),
      totalCount: all.length,
      doneCount: done,
      overflowCount: Math.max(0, all.length - MAX_KPI_ITEMS_PER_PILLAR),
    };
  }

  return { pillars, totalKpiCount, doneKpiCount };
}

function buildActiveProductGroups(
  unfinishedOrders: readonly StudioDeckOrderEntryInput[],
  fallbackSlots?: readonly StudioDeckActiveOrderSlotInput[]
): StudioDeckProductGroupItem[] {
  const counts = new Map<string, { label: string; count: number }>();

  if (unfinishedOrders.length > 0) {
    for (const ord of unfinishedOrders) {
      const label = normalizeProductTitle(ord.product || ord.item_title);
      const key = label.toLowerCase();
      const cur = counts.get(key);
      if (cur) {
        cur.count += 1;
      } else {
        counts.set(key, { label, count: 1 });
      }
    }
  } else if (Array.isArray(fallbackSlots) && fallbackSlots.length > 0) {
    for (const slot of fallbackSlots) {
      const qty = Math.max(0, Math.round(safeNum(slot.count)));
      if (qty <= 0) continue;
      const label = normalizeProductTitle(slot.label);
      const key = label.toLowerCase();
      const cur = counts.get(key);
      if (cur) {
        cur.count += qty;
      } else {
        counts.set(key, { label, count: qty });
      }
    }
  }

  const sorted = Array.from(counts.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label)
  );

  if (sorted.length <= MAX_ACTIVE_PRODUCT_GROUPS) {
    return sorted;
  }

  const top = sorted.slice(0, MAX_ACTIVE_PRODUCT_GROUPS);
  const overflowCount = sorted
    .slice(MAX_ACTIVE_PRODUCT_GROUPS)
    .reduce((sum, item) => sum + item.count, 0);

  return [
    ...top,
    { label: 'Lainnya', count: overflowCount, isOthers: true },
  ];
}

function capProductBreakdownItems(
  items: readonly ProductBreakdownItem[],
  maxVisible = MAX_ACTIVE_PRODUCT_GROUPS
): StudioDeckProductGroupItem[] {
  const clean = (items ?? []).filter((item) => item && item.count > 0);
  if (clean.length <= maxVisible) {
    return clean.map((item) => ({
      label: item.label,
      count: item.count,
    }));
  }
  const top = clean.slice(0, maxVisible).map((item) => ({
    label: item.label,
    count: item.count,
  }));
  const overflowCount = clean
    .slice(maxVisible)
    .reduce((sum, item) => sum + item.count, 0);
  return [...top, { label: 'Lainnya', count: overflowCount, isOthers: true }];
}

function capLast7DaysBreakdownItems(
  items: readonly ProductBreakdownItem[],
  maxTotalRows = 4
): StudioDeckProductGroupItem[] {
  const clean = (items ?? []).filter((item) => item && item.count > 0);
  if (clean.length <= maxTotalRows) {
    return clean.map((item) => ({
      label: item.label,
      count: item.count,
    }));
  }
  const visibleCount = Math.max(1, maxTotalRows - 1);
  const top = clean.slice(0, visibleCount).map((item) => ({
    label: item.label,
    count: item.count,
  }));
  const overflowCount = clean
    .slice(visibleCount)
    .reduce((sum, item) => sum + item.count, 0);
  return [
    ...top,
    {
      label: `+${overflowCount} lainnya`,
      count: overflowCount,
      isOthers: true,
    },
  ];
}

const DECK_WEEK_TAG_REGEX = /^\[(W[1-4])\]\s*(.*)$/i;
const DECK_WEEK_KEYS = ['w1', 'w2', 'w3', 'w4'] as const;

function resolveScopedAdminNotesForDeck(
  last7Days: StudioDeckAccountInput['last7Days'] | undefined,
  fallbackAdminNotes: readonly string[] | string | undefined,
  scope: 'w1' | 'w2' | 'w3' | 'w4' | 'month',
  maxLines = 5,
  isolateByWeek = true
): string[] {
  const explicitByWeek = last7Days?.adminNotesByWeek;
  const rawFlat = last7Days?.adminNotes ?? fallbackAdminNotes;

  if (!isolateByWeek && scope !== 'month') {
    if (explicitByWeek && Array.isArray(explicitByWeek[scope])) {
      return splitCleanNoteLines(explicitByWeek[scope], maxLines);
    }
    return splitCleanNoteLines(rawFlat, maxLines);
  }

  const byWeek: Record<'w1' | 'w2' | 'w3' | 'w4', string[]> = {
    w1: [],
    w2: [],
    w3: [],
    w4: [],
  };

  let hasExplicit = false;
  if (explicitByWeek && typeof explicitByWeek === 'object') {
    for (const wk of DECK_WEEK_KEYS) {
      const arr = explicitByWeek[wk];
      if (Array.isArray(arr)) {
        byWeek[wk] = arr.map((s) => String(s ?? ''));
        hasExplicit = true;
      }
    }
  }

  if (!hasExplicit) {
    const flatArr = Array.isArray(rawFlat)
      ? rawFlat
      : typeof rawFlat === 'string'
        ? rawFlat.split(/\r?\n/)
        : [];
    for (const rawLine of flatArr) {
      const str = String(rawLine ?? '');
      const m = str.match(DECK_WEEK_TAG_REGEX);
      if (m) {
        const wkKey = m[1].toLowerCase() as 'w1' | 'w2' | 'w3' | 'w4';
        byWeek[wkKey].push(m[2] ?? '');
      } else if (str.trim().length > 0) {
        byWeek.w4.push(str);
      }
    }
  }

  if (scope === 'month') {
    const combined: string[] = [];
    for (const wk of DECK_WEEK_KEYS) {
      const cleaned = splitCleanNoteLines(byWeek[wk], maxLines);
      for (const line of cleaned) {
        combined.push(`[${wk.toUpperCase()}] ${line}`);
      }
    }
    return splitCleanNoteLines(combined, maxLines);
  }

  return splitCleanNoteLines(byWeek[scope], maxLines);
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunkSize = Math.max(1, Math.trunc(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    out.push(items.slice(i, i + chunkSize));
  }
  return out;
}

// ============================================================================
// MAIN PURE AGGREGATOR
// ============================================================================

export function buildStudioAccountBreakdownDeckData(
  input: StudioAccountBreakdownDeckInput
): StudioAccountBreakdownDeckData {
  const fx = resolveFxRate(input.fxRate ?? DEFAULT_FX_RATE);
  const selectedWeek = normalizeReportWeekNumber(input.selectedWeek);
  const selectedWeekLabel = `Week ${selectedWeek}`;
  const activePeriodKey = monthLabelToRollingPeriodKey(
    input.activePeriodKey || input.activeMonth
  );

  const canonicalSlug =
    normalizeMrgStudioSlug(input.studioSlug) ??
    normalizeMrgStudioSlug(input.studioId) ??
    (input.studioSlug || input.studioId).trim().toLowerCase();

  const liveStudioProfile = resolveStudioDisplayProfile(
    input.studioProfiles,
    input.studioId
  );

  const studioName =
    (input.studioName ?? '').trim() ||
    (liveStudioProfile?.name ?? '').trim() ||
    input.studioId;

  const niche =
    (input.niche ?? '').trim() ||
    (liveStudioProfile?.niche ?? '').trim() ||
    'Creative Digital Studio';

  const coordinator = resolveLiveStudioCoordinator({
    studioId: input.studioId,
    adminCoordinator: input.adminCoordinator ?? liveStudioProfile?.coordinator,
    studioProfiles: input.studioProfiles,
    hrUsers: input.hrMembers,
    fallbackCoordinator: input.coordinator,
  });

  // Strict account scoping (enforces Tier 4 single-account isolation & focused tab export)
  const scopedAccountId = (input.scopeAccountId ?? '').trim();
  const visibleSourceAccounts = scopedAccountId
    ? input.accounts.filter((a) => a.id === scopedAccountId)
    : [...input.accounts];

  const effectiveScopeMode: 'studio' | 'account' =
    input.scopeMode ??
    (scopedAccountId ? 'account' : 'studio');

  // Build HR Avatar Lookup Map once for PICs & Team cards
  const hrAvatarMap = buildHrAvatarLookupMap(input.hrMembers, input.hrTalents);

  const effectiveAggregationScope: 'week' | 'month' =
    input.aggregationScope ?? 'week';
  const useDailySyncEngine =
    input.inboxEntries !== undefined || input.aggregationScope !== undefined;

  const knownAccountIdsLower = new Set(
    input.accounts.map((a) => a.id.trim().toLowerCase()).filter(Boolean)
  );

  const normalizedSyncInboxes: WeeklyAccountSyncInboxInput[] = useDailySyncEngine
    ? (input.inboxEntries ?? []).map((inb) => ({
        id: inb.id,
        accountId: inb.accountId,
        accountName: inb.accountName,
        week: inb.week,
        date: inb.date,
        clientName: inb.clientName,
        product: inb.product,
        platform: inb.platform,
        status: inb.status,
        agreedValueUSD: inb.agreedValueUSD,
        realValueUSD: inb.realValueUSD,
        feePct: inb.feePct,
        paymentMethod: inb.paymentMethod,
      }))
    : [];

  const normalizedSyncOrders: WeeklyAccountSyncOrderInput[] = useDailySyncEngine
    ? (input.orderEntries ?? []).map((ord) => ({
        id: ord.id,
        accountId: ord.accountId,
        accountName: ord.accountName,
        week: ord.week,
        orderInDate: ord.orderInDate,
        doneDate: ord.doneDate,
        clientName: ord.clientName,
        product: ord.product ?? ord.item_title ?? undefined,
        platform: ord.platform,
        status: ord.status,
        isDone: ord.isDone,
        agreedValueUSD: ord.agreedValueUSD,
        realValueUSD: ord.realValueUSD,
        partialUSD: ord.partialUSD,
        boostTipUSD: ord.boostTipUSD,
        paymentMethod: ord.paymentMethod,
        isTransferred: ord.isTransferred,
        notes: ord.notes,
        carriedPaid: ord.carriedPaid,
      }))
    : [];

  const allValidOrders = (input.orderEntries ?? []).filter(
    (ord) => !isCanceledOrderStatus(ord.status)
  );

  // First pass: compute raw account financial & order figures
  let studioW1 = 0;
  let studioW2 = 0;
  let studioW3 = 0;
  let studioW4 = 0;
  let studioTotalUsd = 0;
  let studioTotalIdr = 0;
  let studioDone = 0;
  let studioWip = 0;
  let studioRev = 0;
  let studioWaitlist = 0;
  let studioPotentialQueueUsd = 0;
  let studioPotentialPartialUsd = 0;
  let studioPotentialFiverrQueueUsd = 0;
  let hasFiverrAccount = false;
  let hasUpfrontAccount = false;

  interface InterimAccount {
    raw: StudioDeckAccountInput;
    accountId: string;
    accountName: string;
    platform: string;
    picName: string;
    picAvatarUrl?: string;
    status: string;
    w1: number;
    w2: number;
    w3: number;
    w4: number;
    totalUsd: number;
    totalIdr: number;
    activeWeekUsd: number;
    deliveredCount: number;
    inProgressCount: number;
    inRevisionCount: number;
    waitlistCount: number;
    activeCount: number;
    totalOrderCount: number;
    potentialQueueUsd: number;
    potentialQueueIdr: number;
    queueCount: number;
    potentialSourceMode: 'partial' | 'queue';
    potentialSourceLabel: string;
    potentialItemCount: number;
    activeOrdersByProduct: StudioDeckProductGroupItem[];
    fallbackCompletedItems?: StudioDeckProductGroupItem[];
    syncedActivity?: WeeklyAccountActivityResult;
    syncedMonthly?: MonthlyAccountActivityResult;
  }

  const interimAccounts: InterimAccount[] = visibleSourceAccounts.map((acc) => {
    const accountName = cleanStudioAccountDisplayName(acc.name || acc.id);
    const platform = normalizePlatformDisplay(acc.platform || 'VGen');
    const isFiverr = isFiverrPlatform(platform);
    if (isFiverr) {
      hasFiverrAccount = true;
    } else {
      hasUpfrontAccount = true;
    }
    const potentialSourceMode: 'partial' | 'queue' = isFiverr
      ? 'queue'
      : 'partial';
    const potentialSourceLabel = isFiverr
      ? 'Queue (Order Progress)'
      : 'Partial';
    const picName = (acc.adminName ?? '').trim() || 'Belum di-assign';
    const picAvatarUrl =
      picName !== 'Belum di-assign'
        ? resolveHrAvatarUrlForName(picName, hrAvatarMap)
        : undefined;

    if (useDailySyncEngine) {
      const syncAccountRef = {
        id: acc.id,
        name: acc.name || accountName,
        platform,
      };
      const monthlySync = computeMonthlyAccountActivityFromDaily(
        syncAccountRef,
        normalizedSyncInboxes,
        normalizedSyncOrders,
        fx,
        {
          knownAccountIdsLower,
          ltkAsEarning: isGravioraLtkEarningScope(input.studioId, activePeriodKey),
        }
      );
      const weekScopeKey = `W${selectedWeek}` as WeeklySyncWeekScope;
      const targetSync =
        effectiveAggregationScope === 'month'
          ? monthlySync
          : monthlySync.byWeek[weekScopeKey];
      const hasAccountDailyRows =
        normalizedSyncInboxes.some((inb) =>
          matchesSyncAccount(inb, syncAccountRef, knownAccountIdsLower)
        ) ||
        normalizedSyncOrders.some((ord) =>
          matchesSyncAccount(ord, syncAccountRef, knownAccountIdsLower)
        );

      const w1 = hasAccountDailyRows
        ? monthlySync.byWeek.W1.realEarnUsd
        : roundUsd(safeNum(acc.w1));
      const w2 = hasAccountDailyRows
        ? monthlySync.byWeek.W2.realEarnUsd
        : roundUsd(safeNum(acc.w2));
      const w3 = hasAccountDailyRows
        ? monthlySync.byWeek.W3.realEarnUsd
        : roundUsd(safeNum(acc.w3));
      const w4 = hasAccountDailyRows
        ? monthlySync.byWeek.W4.realEarnUsd
        : roundUsd(safeNum(acc.w4));
      const weeklySumUsd = roundUsd(w1 + w2 + w3 + w4);

      const overrideRealEarn =
        acc.ordersDetail?.realEarnUsdOverride !== undefined &&
        acc.ordersDetail?.realEarnUsdOverride !== null
          ? roundUsd(safeNum(acc.ordersDetail.realEarnUsdOverride))
          : null;
      const totalUsd = overrideRealEarn !== null ? overrideRealEarn : weeklySumUsd;
      const totalIdr =
        acc.nominalIdrOverride !== undefined &&
        acc.nominalIdrOverride !== null &&
        safeNum(acc.nominalIdrOverride) > 0
          ? roundIdr(safeNum(acc.nominalIdrOverride))
          : usdToIdr(totalUsd, fx);
      const activeWeekUsd = getWeekUsdFromValues({ w1, w2, w3, w4 }, selectedWeek);

      const deliveredCount = targetSync.ordersDetail.delivered;
      const inProgressCount = targetSync.ordersDetail.inProgress;
      const inRevisionCount = targetSync.ordersDetail.inRevision;
      const waitlistCount = targetSync.ordersDetail.waitlist;
      const activeCount = inProgressCount + inRevisionCount + waitlistCount;
      const totalOrderCount = deliveredCount + activeCount;
      const potentialQueueUsd = targetSync.potentialQueueUsd;
      const potentialQueueIdr = targetSync.potentialQueueIdr;
      const queueCount = targetSync.queueCount;
      const potentialItemCount = isFiverr
        ? targetSync.pendingFiverrCount
        : targetSync.activeOrderPartialCount;
      const activeOrdersByProduct = capProductBreakdownItems(
        targetSync.activeOrderSlots.items,
        MAX_ACTIVE_PRODUCT_GROUPS
      );

      studioW1 = roundUsd(studioW1 + w1);
      studioW2 = roundUsd(studioW2 + w2);
      studioW3 = roundUsd(studioW3 + w3);
      studioW4 = roundUsd(studioW4 + w4);
      studioTotalUsd = roundUsd(studioTotalUsd + totalUsd);
      studioTotalIdr = roundIdr(studioTotalIdr + totalIdr);
      studioDone += deliveredCount;
      studioWip += inProgressCount;
      studioRev += inRevisionCount;
      studioWaitlist += waitlistCount;
      studioPotentialQueueUsd = roundUsd(
        studioPotentialQueueUsd + potentialQueueUsd
      );
      if (isFiverr) {
        studioPotentialFiverrQueueUsd = roundUsd(
          studioPotentialFiverrQueueUsd + potentialQueueUsd
        );
      } else {
        studioPotentialPartialUsd = roundUsd(
          studioPotentialPartialUsd + potentialQueueUsd
        );
      }

      return {
        raw: acc,
        accountId: acc.id,
        accountName,
        platform,
        picName,
        picAvatarUrl,
        status: (acc.status ?? 'Active').trim() || 'Active',
        w1,
        w2,
        w3,
        w4,
        totalUsd,
        totalIdr,
        activeWeekUsd,
        deliveredCount,
        inProgressCount,
        inRevisionCount,
        waitlistCount,
        activeCount,
        totalOrderCount,
        potentialQueueUsd,
        potentialQueueIdr,
        queueCount,
        potentialSourceMode,
        potentialSourceLabel,
        potentialItemCount,
        activeOrdersByProduct,
        syncedActivity: targetSync,
        syncedMonthly: monthlySync,
      };
    }

    const w1 = roundUsd(safeNum(acc.w1));
    const w2 = roundUsd(safeNum(acc.w2));
    const w3 = roundUsd(safeNum(acc.w3));
    const w4 = roundUsd(safeNum(acc.w4));
    const weeklySumUsd = roundUsd(w1 + w2 + w3 + w4);

    const overrideRealEarn =
      acc.ordersDetail?.realEarnUsdOverride !== undefined &&
      acc.ordersDetail?.realEarnUsdOverride !== null
        ? roundUsd(safeNum(acc.ordersDetail.realEarnUsdOverride))
        : null;
    const totalUsd = overrideRealEarn !== null ? overrideRealEarn : weeklySumUsd;
    const totalIdr =
      acc.nominalIdrOverride !== undefined &&
      acc.nominalIdrOverride !== null &&
      safeNum(acc.nominalIdrOverride) > 0
        ? roundIdr(safeNum(acc.nominalIdrOverride))
        : usdToIdr(totalUsd, fx);
    const activeWeekUsd = getWeekUsdFromValues({ w1, w2, w3, w4 }, selectedWeek);

    const accOrders = allValidOrders.filter((ord) =>
      matchesSyncAccount(
        ord,
        { id: acc.id, name: acc.name || accountName, platform },
        knownAccountIdsLower
      )
    );
    const hasLiveOrders = accOrders.length > 0;

    let deliveredCount = 0;
    let inProgressCount = 0;
    let inRevisionCount = 0;
    let waitlistCount = 0;
    const doneOrders: StudioDeckOrderEntryInput[] = [];
    const unfinishedOrders: StudioDeckOrderEntryInput[] = [];

    if (hasLiveOrders) {
      for (const ord of accOrders) {
        const sLow = (ord.status ?? '').trim().toLowerCase();
        if (isDoneOrderStatus(ord.status, ord.isDone)) {
          deliveredCount += 1;
          doneOrders.push(ord);
        } else {
          unfinishedOrders.push(ord);
          if (sLow === 'revision' || sLow === 'revisi') {
            inRevisionCount += 1;
          } else if (sLow === 'waitlist' || sLow === 'queue' || sLow === 'antrean') {
            waitlistCount += 1;
          } else {
            inProgressCount += 1;
          }
        }
      }
    } else {
      deliveredCount = Math.round(
        safeNum(acc.ordersDetail?.delivered ?? acc.delivered)
      );
      inProgressCount = Math.round(
        safeNum(acc.ordersDetail?.inProgress ?? acc.inProgress)
      );
      inRevisionCount = Math.round(
        safeNum(acc.ordersDetail?.inRevision ?? acc.inRevision)
      );
      waitlistCount = Math.round(
        safeNum(acc.waitlist ?? acc.ordersDetail?.queueCount)
      );
    }

    const activeCount = inProgressCount + inRevisionCount + waitlistCount;
    const totalOrderCount = deliveredCount + activeCount;

    const activePartialOrders = unfinishedOrders.filter(
      (ord) => Math.max(0, roundUsd(safeNum(ord.partialUSD))) > 0
    );
    const computedPartialUsd = roundUsd(
      activePartialOrders.reduce(
        (sum, ord) => sum + Math.max(0, roundUsd(safeNum(ord.partialUSD))),
        0
      )
    );
    const computedFiverrQueueUsd = roundUsd(
      unfinishedOrders.reduce(
        (sum, ord) => sum + resolveOrderNetUsd(ord, platform, fx),
        0
      )
    );
    const declaredPotUsd = roundUsd(
      safeNum(acc.ordersDetail?.potentialEarnUsd ?? acc.potentialQueueUsd)
    );
    const potentialQueueUsd = hasLiveOrders
      ? isFiverr
        ? computedFiverrQueueUsd
        : computedPartialUsd
      : declaredPotUsd;
    const potentialQueueIdr = usdToIdr(potentialQueueUsd, fx);
    const queueCount = hasLiveOrders
      ? activeCount
      : Math.max(
          activeCount,
          Math.round(safeNum(acc.ordersDetail?.queueCount ?? acc.waitlist))
        );
    const potentialItemCount = hasLiveOrders
      ? isFiverr
        ? unfinishedOrders.length
        : activePartialOrders.length
      : isFiverr
        ? queueCount
        : 0;
    const fallbackCompletedItems = capLast7DaysBreakdownItems(
      groupProductsCaseInsensitive(
        doneOrders.map((ord) => ord.product || ord.item_title)
      ),
      4
    );

    const activeOrdersByProduct = buildActiveProductGroups(
      unfinishedOrders,
      acc.ordersDetail?.activeOrderItems
    );

    studioW1 = roundUsd(studioW1 + w1);
    studioW2 = roundUsd(studioW2 + w2);
    studioW3 = roundUsd(studioW3 + w3);
    studioW4 = roundUsd(studioW4 + w4);
    studioTotalUsd = roundUsd(studioTotalUsd + totalUsd);
    studioTotalIdr = roundIdr(studioTotalIdr + totalIdr);
    studioDone += deliveredCount;
    studioWip += inProgressCount;
    studioRev += inRevisionCount;
    studioWaitlist += waitlistCount;
    studioPotentialQueueUsd = roundUsd(
      studioPotentialQueueUsd + potentialQueueUsd
    );
    if (isFiverr) {
      studioPotentialFiverrQueueUsd = roundUsd(
        studioPotentialFiverrQueueUsd + potentialQueueUsd
      );
    } else {
      studioPotentialPartialUsd = roundUsd(
        studioPotentialPartialUsd + potentialQueueUsd
      );
    }

    return {
      raw: acc,
      accountId: acc.id,
      accountName,
      platform,
      picName,
      picAvatarUrl,
      status: (acc.status ?? 'Active').trim() || 'Active',
      w1,
      w2,
      w3,
      w4,
      totalUsd,
      totalIdr,
      activeWeekUsd,
      deliveredCount,
      inProgressCount,
      inRevisionCount,
      waitlistCount,
      activeCount,
      totalOrderCount,
      potentialQueueUsd,
      potentialQueueIdr,
      queueCount,
      potentialSourceMode,
      potentialSourceLabel,
      potentialItemCount,
      activeOrdersByProduct,
      fallbackCompletedItems,
    };
  });

  // Sort strictly descending by totalUsd, then alphabetically by accountName
  interimAccounts.sort(
    (a, b) => b.totalUsd - a.totalUsd || a.accountName.localeCompare(b.accountName)
  );

  // Top Contributor (NEVER blindly accounts[0] when $0!)
  const highestEarning =
    interimAccounts.find((a) => a.totalUsd > 0) ?? null;
  const topContributor = highestEarning
    ? {
        accountId: highestEarning.accountId,
        accountName: highestEarning.accountName,
        platform: highestEarning.platform,
        totalUsd: highestEarning.totalUsd,
        sharePct:
          studioTotalUsd > 0
            ? Math.round((highestEarning.totalUsd / studioTotalUsd) * 100)
            : 0,
      }
    : null;
  const topContributorLabel = topContributor
    ? `${topContributor.accountName} (${topContributor.sharePct}%)`
    : 'Belum ada realisasi omzet minggu ini';

  // Progress Omset Matrix rows
  const omsetMatrixRows: StudioDeckOmsetMatrixRow[] = interimAccounts.map((a) => ({
    accountId: a.accountId,
    accountName: a.accountName,
    platform: a.platform,
    picName: a.picName,
    w1: a.w1,
    w2: a.w2,
    w3: a.w3,
    w4: a.w4,
    totalUsd: a.totalUsd,
    totalIdr: a.totalIdr,
    sharePct:
      studioTotalUsd > 0 ? Math.round((a.totalUsd / studioTotalUsd) * 100) : 0,
  }));

  let omsetMatrixDisplayRows: StudioDeckOmsetMatrixRow[] = omsetMatrixRows;
  if (omsetMatrixRows.length > MAX_MATRIX_ACCOUNTS_VISIBLE) {
    const visible = omsetMatrixRows.slice(0, MAX_MATRIX_ACCOUNTS_VISIBLE - 1);
    const tail = omsetMatrixRows.slice(MAX_MATRIX_ACCOUNTS_VISIBLE - 1);
    const tailW1 = roundUsd(tail.reduce((s, r) => s + r.w1, 0));
    const tailW2 = roundUsd(tail.reduce((s, r) => s + r.w2, 0));
    const tailW3 = roundUsd(tail.reduce((s, r) => s + r.w3, 0));
    const tailW4 = roundUsd(tail.reduce((s, r) => s + r.w4, 0));
    const tailTotalUsd = roundUsd(tail.reduce((s, r) => s + r.totalUsd, 0));
    const tailTotalIdr = roundIdr(tail.reduce((s, r) => s + r.totalIdr, 0));
    omsetMatrixDisplayRows = [
      ...visible,
      {
        accountId: '__others__',
        accountName: `+${tail.length} akun lainnya`,
        platform: 'Multi',
        picName: '-',
        w1: tailW1,
        w2: tailW2,
        w3: tailW3,
        w4: tailW4,
        totalUsd: tailTotalUsd,
        totalIdr: tailTotalIdr,
        sharePct:
          studioTotalUsd > 0
            ? Math.round((tailTotalUsd / studioTotalUsd) * 100)
            : 0,
        isRollup: true,
      },
    ];
  }

  // Per-Market Breakdown (sorted strictly descending by amountUsd)
  const marketBucket = new Map<
    string,
    { amountUsd: number; amountIdr: number; accountCount: number }
  >();
  for (const acc of interimAccounts) {
    const cur = marketBucket.get(acc.platform) ?? {
      amountUsd: 0,
      amountIdr: 0,
      accountCount: 0,
    };
    cur.amountUsd = roundUsd(cur.amountUsd + acc.totalUsd);
    cur.amountIdr = roundIdr(cur.amountIdr + acc.totalIdr);
    cur.accountCount += 1;
    marketBucket.set(acc.platform, cur);
  }
  const marketBreakdown: StudioDeckMarketRow[] = Array.from(
    marketBucket.entries()
  )
    .sort(
      (a, b) =>
        b[1].amountUsd - a[1].amountUsd ||
        b[1].accountCount - a[1].accountCount ||
        a[0].localeCompare(b[0])
    )
    .map(([market, agg], idx) => ({
      market,
      amountUsd: agg.amountUsd,
      amountIdr: agg.amountIdr,
      sharePct:
        studioTotalUsd > 0
          ? Math.round((agg.amountUsd / studioTotalUsd) * 100)
          : 0,
      accountCount: agg.accountCount,
      color:
        STUDIO_DECK_MARKET_COLORS[idx % STUDIO_DECK_MARKET_COLORS.length]!,
    }));

  // Per-Admin-PIC Contribution (sorted strictly descending by amountUsd)
  const picBucket = new Map<
    string,
    {
      picName: string;
      picAvatarUrl?: string;
      amountUsd: number;
      amountIdr: number;
      accountCount: number;
      markets: Set<string>;
      doneCount: number;
      activeCount: number;
    }
  >();
  for (const acc of interimAccounts) {
    const key = acc.picName.toLowerCase();
    const cur = picBucket.get(key) ?? {
      picName: acc.picName,
      picAvatarUrl: acc.picAvatarUrl,
      amountUsd: 0,
      amountIdr: 0,
      accountCount: 0,
      markets: new Set<string>(),
      doneCount: 0,
      activeCount: 0,
    };
    cur.amountUsd = roundUsd(cur.amountUsd + acc.totalUsd);
    cur.amountIdr = roundIdr(cur.amountIdr + acc.totalIdr);
    cur.accountCount += 1;
    cur.markets.add(acc.platform);
    cur.doneCount += acc.deliveredCount;
    cur.activeCount += acc.activeCount;
    if (!cur.picAvatarUrl && acc.picAvatarUrl) {
      cur.picAvatarUrl = acc.picAvatarUrl;
    }
    picBucket.set(key, cur);
  }
  const adminPicBreakdown: StudioDeckAdminPicRow[] = Array.from(
    picBucket.values()
  )
    .sort(
      (a, b) =>
        b.amountUsd - a.amountUsd ||
        b.doneCount - a.doneCount ||
        a.picName.localeCompare(b.picName)
    )
    .map((p) => ({
      picName: p.picName,
      picAvatarUrl: p.picAvatarUrl,
      amountUsd: p.amountUsd,
      amountIdr: p.amountIdr,
      sharePct:
        studioTotalUsd > 0
          ? Math.round((p.amountUsd / studioTotalUsd) * 100)
          : 0,
      accountCount: p.accountCount,
      markets: Array.from(p.markets),
      doneCount: p.doneCount,
      activeCount: p.activeCount,
    }));

  // Detailed Per-Account Spotlight Slides (1 slide per visible account)
  const noteScopeKey: 'w1' | 'w2' | 'w3' | 'w4' | 'month' =
    effectiveAggregationScope === 'month'
      ? 'month'
      : (`w${selectedWeek}` as 'w1' | 'w2' | 'w3' | 'w4');

  const accountSpotlights: StudioAccountSpotlightSlideData[] =
    interimAccounts.map((acc) => {
      const l7 = acc.raw.last7Days;
      const synced = acc.syncedActivity;

      const newChatCount = synced
        ? synced.newChat.count
        : Math.round(safeNum(l7?.newChatCount ?? acc.raw.newChatCount));
      const newChatItems = synced
        ? capLast7DaysBreakdownItems(synced.newChat.items, 4)
        : [];
      const newOrderCount = synced
        ? synced.newOrder.count
        : Math.round(safeNum(l7?.newOrderCount ?? acc.raw.newOrderCount));
      const newOrderItems = synced
        ? capLast7DaysBreakdownItems(synced.newOrder.items, 4)
        : capLast7DaysBreakdownItems(
            groupProductsCaseInsensitive(l7?.newOrderItems ?? []),
            4
          );
      const newPaymentCount = synced
        ? synced.newPayment.count
        : Math.round(safeNum(l7?.newPaymentCount ?? acc.raw.newPaymentCount));
      const newPaymentTotalUsd = synced ? synced.newPayment.totalUsd : 0;
      const newPaymentItems = synced
        ? capLast7DaysBreakdownItems(synced.newPayment.items, 4)
        : capLast7DaysBreakdownItems(
            groupProductsCaseInsensitive(l7?.newPaymentItems ?? []),
            4
          );
      const completedCount = synced
        ? synced.completed.count
        : Math.round(safeNum(l7?.completedCount ?? acc.raw.completedCount));
      const completedEarnUsd = synced
        ? synced.completed.earnUsd
        : roundUsd(safeNum(l7?.completedEarnUsd ?? acc.raw.completedEarnUsd));
      const completedTipUsd = synced
        ? synced.completed.tipUsd
        : roundUsd(safeNum(l7?.completedTipUsd));
      const completedItems = synced
        ? capLast7DaysBreakdownItems(synced.completedItems, 4)
        : (acc.fallbackCompletedItems ?? []);

      const highlights = synced
        ? splitCleanNoteLines(
            [
              ...synced.newPayment.items.map((it) => `${it.count}x ${it.label}`),
              ...synced.newOrder.items.map((it) => `${it.count}x ${it.label}`),
              ...synced.newChat.items.map((it) => `${it.count}x ${it.label}`),
            ],
            3
          )
        : splitCleanNoteLines(
            [
              ...(l7?.newPaymentItems ?? []),
              ...(l7?.newOrderItems ?? []),
              l7?.newChatNotes ?? '',
            ],
            3
          );
      const adminNotes = resolveScopedAdminNotesForDeck(
        l7,
        acc.raw.adminNotes,
        noteScopeKey,
        5,
        useDailySyncEngine
      );

      const fallbackKpis =
        interimAccounts.length === 1 ? input.kpiItems : undefined;
      const { legacyFlatItems, dynamicPillars } = extractDynamicAccountKpiData(
        acc.raw,
        activePeriodKey,
        fallbackKpis
      );
      const { pillars } = buildFourPillarKpis(legacyFlatItems);
      const kpiPages = paginateDynamicKpiPillars(dynamicPillars);
      const totalKpiCount = dynamicPillars.reduce(
        (sum, p) => sum + p.totalCount,
        0
      );
      const doneKpiCount = dynamicPillars.reduce(
        (sum, p) => sum + p.doneCount,
        0
      );

      return {
        accountId: acc.accountId,
        accountName: acc.accountName,
        platform: acc.platform,
        picName: acc.picName,
        picAvatarUrl: acc.picAvatarUrl,
        status: acc.status,
        orderCounts: {
          deliveredCount: acc.deliveredCount,
          inProgressCount: acc.inProgressCount,
          inRevisionCount: acc.inRevisionCount,
          waitlistCount: acc.waitlistCount,
          activeCount: acc.activeCount,
          totalOrderCount: acc.totalOrderCount,
        },
        activeOrdersByProduct: acc.activeOrdersByProduct,
        financial: {
          realEarnUsd: acc.totalUsd,
          realEarnIdr: acc.totalIdr,
          potentialQueueUsd: acc.potentialQueueUsd,
          potentialQueueIdr: acc.potentialQueueIdr,
          queueCount: acc.queueCount,
          potentialSourceMode: acc.potentialSourceMode,
          potentialSourceLabel: acc.potentialSourceLabel,
          potentialItemCount: acc.potentialItemCount,
          w1: acc.w1,
          w2: acc.w2,
          w3: acc.w3,
          w4: acc.w4,
          activeWeekUsd: acc.activeWeekUsd,
          sharePct:
            studioTotalUsd > 0
              ? Math.round((acc.totalUsd / studioTotalUsd) * 100)
              : 0,
        },
        last7Days: {
          newChatCount,
          newChatItems,
          newOrderCount,
          newOrderItems,
          newPaymentCount,
          newPaymentTotalUsd,
          newPaymentItems,
          completedCount,
          completedEarnUsd,
          completedTipUsd,
          completedItems,
          highlights,
          adminNotes,
        },
        kpiPillars: pillars,
        kpiPillarList: dynamicPillars,
        kpiPages,
        totalKpiCount,
        doneKpiCount,
      };
    });

  // Live 5-Month Rolling MRG Series
  const rollingMrg = buildStudioRollingMrgSeries({
    studioSlug: canonicalSlug,
    studioId: input.studioId,
    activePeriodKey,
    activeMonth: input.activeMonth,
    activeMonthUsd: studioTotalUsd,
    liveRevenueByPeriodAndStudio: input.liveRevenueByPeriodAndStudio,
    fallbackByPeriodKey: input.fallbackByPeriodKey,
  });

  // Live TIM KERJA Roster + Accounts Handled + Paginated 6 per Slide
  const accountsHandledByPicNorm = new Map<string, string[]>();
  for (const acc of interimAccounts) {
    if (!acc.picName || acc.picName === 'Belum di-assign') continue;
    const key = acc.picName.trim().toLowerCase();
    const list = accountsHandledByPicNorm.get(key) ?? [];
    if (!list.includes(acc.accountName)) list.push(acc.accountName);
    accountsHandledByPicNorm.set(key, list);
  }

  const accountStudioMap = new Map<string, string>();
  const accountNamesBlacklist: string[] = [];
  for (const acc of input.accounts) {
    if (acc.id) accountStudioMap.set(acc.id, canonicalSlug);
    const cleanAcc = cleanStudioAccountDisplayName(acc.name || acc.id);
    if (cleanAcc) {
      accountStudioMap.set(cleanAcc.toLowerCase(), canonicalSlug);
      accountNamesBlacklist.push(cleanAcc);
    }
  }

  const normalizedHrMembers: StudioTimKerjaMemberInput[] = (
    input.hrMembers ?? []
  ).map((m, idx) => ({
    id: (m.id ?? '').trim() || `hr-mem-${idx}`,
    email: m.email ?? undefined,
    name: m.name ?? undefined,
    full_name: m.full_name ?? undefined,
    roleLabel: m.roleLabel ?? undefined,
    role_label: m.role_label ?? undefined,
    division: m.division ?? undefined,
    tier: m.tier ?? undefined,
    studioSlugs: m.studioSlugs ?? undefined,
    studio_ids: m.studio_ids ?? undefined,
    financeSlugs: m.financeSlugs ?? undefined,
    finance_studio_ids: m.finance_studio_ids ?? undefined,
    assignedAccountIds: m.assignedAccountIds ?? undefined,
    assigned_account_ids: m.assigned_account_ids ?? undefined,
    avatar_url: m.avatar_url ?? undefined,
    avatarUrl: m.avatarUrl ?? undefined,
    is_active: m.is_active === null ? undefined : m.is_active,
    isActive: m.isActive === null ? undefined : m.isActive,
    displayOrder: m.displayOrder ?? undefined,
    hr_meta: m.hr_meta ?? undefined,
  }));

  const normalizedHrTalents: StudioTimKerjaTalentInput[] = (
    input.hrTalents ?? []
  ).map((t, idx) => ({
    id: (t.id ?? '').trim() || `hr-tal-${idx}`,
    studio_id: (t.studio_id ?? t.studio_slug ?? canonicalSlug).trim(),
    studio_slug: t.studio_slug ?? t.studio_id ?? canonicalSlug,
    full_name: (t.full_name ?? t.name ?? '').trim(),
    role_label: t.role_label ?? undefined,
    division: t.division ?? undefined,
    avatar_url: t.avatar_url ?? t.avatarUrl ?? undefined,
    is_active: t.is_active === null ? undefined : t.is_active,
    displayOrder: t.displayOrder ?? undefined,
    hr_meta: t.hr_meta ?? undefined,
  }));

  const rawHrTimKerja =
    normalizedHrMembers.length > 0 || normalizedHrTalents.length > 0
      ? buildStudioTimKerjaFromHr({
          studioSlug: canonicalSlug,
          members: normalizedHrMembers,
          talents: normalizedHrTalents,
          accountStudioMap,
          accountNamesBlacklist,
        })
      : [];

  let teamMembers: StudioDeckTeamMember[] = rawHrTimKerja.map((m) => {
    const resolvedAvatar =
      m.avatarUrl?.trim() ||
      resolveHrAvatarUrlForName(m.name, hrAvatarMap);
    const handled = accountsHandledByPicNorm.get(m.name.trim().toLowerCase()) ?? [];
    return {
      id: m.id,
      name: m.name,
      role: m.role,
      group: m.group,
      isPic: m.isPic,
      avatarUrl: resolvedAvatar || undefined,
      accountsHandled: handled,
    };
  });

  // Fallback team roster if live HR API wasn't supplied (e.g. offline mode)
  if (teamMembers.length === 0) {
    const seen = new Set<string>();
    const pushFallback = (
      name: string,
      role: string,
      group: StudioTimKerjaGroup,
      isPic: boolean
    ) => {
      const clean = name.trim();
      if (!clean || clean === '-' || clean === 'Belum di-assign') return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      teamMembers.push({
        id: `fallback-${key}`,
        name: clean,
        role,
        group,
        isPic,
        avatarUrl: resolveHrAvatarUrlForName(clean, hrAvatarMap),
        accountsHandled: accountsHandledByPicNorm.get(key) ?? [],
      });
    };
    pushFallback(coordinator, 'Koordinator', 'Koordinator', true);
    for (const pic of adminPicBreakdown) {
      pushFallback(pic.picName, 'Admin Marketing', 'Admin', false);
    }
  }

  const teamPages: StudioDeckTeamMember[][] =
    teamMembers.length > 0
      ? chunkArray(teamMembers, MAX_TEAM_MEMBERS_PER_SLIDE)
      : [[]];

  const monthlyGoal = (input.monthlyGoal ?? '').replace(/\s+/g, ' ').trim();
  const studioNotes = splitCleanNoteLines(input.studioNotes, 6);
  const studioRenstra = buildStudioRenstraData({
    monthlyGoal,
    actionPlan: input.renstraActionPlan,
    boardColumns: input.renstraBoardColumns,
  });

  const selectedWeekUsd = getWeekUsdFromValues(
    { w1: studioW1, w2: studioW2, w3: studioW3, w4: studioW4 },
    selectedWeek
  );
  const selectedWeekIdr = usdToIdr(selectedWeekUsd, fx);
  const activeOrderCount = studioWip + studioRev + studioWaitlist;
  const totalOrderCount = studioDone + activeOrderCount;

  const focusedSingleAccount =
    effectiveScopeMode === 'account' ? accountSpotlights[0] : undefined;
  const periodSubtitle = focusedSingleAccount
    ? `${focusedSingleAccount.accountName} · ${input.activeMonth} · ${selectedWeekLabel}`
    : `${input.activeMonth} · ${selectedWeekLabel}`;

  const studioPotentialSourceLabel =
    hasFiverrAccount && hasUpfrontAccount
      ? 'Partial & Queue Fiverr'
      : hasFiverrAccount
        ? 'Queue (Order Progress)'
        : 'Partial';

  // Exact Slide Count:
  // Studio mode: Cover (1) + Progress Omset & MRG (1) + Market & PIC (1) + Studio Renstra (R) + Accounts (sum(1 + kpiPages)) + Team Pages (T) + Closing (1)
  // Account mode: Cover (1) + Account Spotlight (sum(1 + kpiPages) or 1) + Closing (1)
  const pagesPerAccount: 1 | 2 = input.pagesPerAccount === 2 ? 2 : 1;
  const accountSlidesTotal =
    pagesPerAccount === 2
      ? accountSpotlights.reduce(
          (sum, acc) => sum + 1 + Math.max(1, acc.kpiPages.length),
          0
        )
      : accountSpotlights.length;
  const studioRenstraPagesCount =
    effectiveScopeMode === 'studio' ? studioRenstra.pages.length : 0;
  const totalSlides =
    effectiveScopeMode === 'account'
      ? 1 + Math.max(pagesPerAccount, accountSlidesTotal) + 1
      : 1 +
        1 +
        1 +
        studioRenstraPagesCount +
        accountSlidesTotal +
        teamPages.length +
        1;

  return {
    scopeMode: effectiveScopeMode,
    studioId: input.studioId,
    studioSlug: canonicalSlug,
    studioName,
    niche,
    coordinator,
    activePeriodKey,
    activeMonth: input.activeMonth,
    selectedWeek,
    selectedWeekLabel,
    periodSubtitle,
    fxRate: fx,
    studioLogoUrl: input.studioLogoUrl,
    brandLogoUrl: input.brandLogoUrl,
    accountCount: interimAccounts.length,
    teamCount: teamMembers.length,
    topContributor,
    topContributorLabel,
    rollingMrg,
    totals: {
      w1Usd: studioW1,
      w2Usd: studioW2,
      w3Usd: studioW3,
      w4Usd: studioW4,
      totalUsd: studioTotalUsd,
      totalIdr: studioTotalIdr,
      selectedWeekUsd,
      selectedWeekIdr,
      doneCount: studioDone,
      inProgressCount: studioWip,
      inRevisionCount: studioRev,
      waitlistCount: studioWaitlist,
      activeOrderCount,
      totalOrderCount,
      potentialQueueUsd: studioPotentialQueueUsd,
      potentialQueueIdr: usdToIdr(studioPotentialQueueUsd, fx),
      potentialPartialUsd: studioPotentialPartialUsd,
      potentialFiverrQueueUsd: studioPotentialFiverrQueueUsd,
      potentialSourceLabel: studioPotentialSourceLabel,
    },
    omsetMatrixRows,
    omsetMatrixDisplayRows,
    marketBreakdown,
    adminPicBreakdown,
    accountSpotlights,
    teamMembers,
    teamPages,
    monthlyGoal,
    studioNotes,
    studioRenstra,
    totalSlides,
  };
}
