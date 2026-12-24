// ============================================================================
// SANTHER — ORDER PROGRESS & LEMPAR KERJAAN MONTHLY CARRY-OVER ENGINE
// Pure helpers + Supabase Server Orchestrator.
//
// STRICT GUARDRAILS:
// 1. NEVER carries over `public.inbox_entries` (Inbox Progress).
// 2. ONLY carries over unfinished (`!is_done`) rows from `public.order_entries`
//    and `public.outsource_projects` into an `OPEN` target period.
// 3. 100% Idempotent: deterministic UUID + normalized content dedup key,
//    inserting ONLY missing rows (`ignoreDuplicates: true`) and NEVER
//    overwriting rows the user edited or marked Done in the target period.
// 4. Resets `boost_usd` / `boost_tip_usd` to 0 on carried-over orders so tips
//    from previous months are never double-counted, while preserving `partial_usd`
//    on orders and `is_paid` on outsource projects.
// ============================================================================

import { getPreviousPeriodKey } from './ff-utils';
import { isValidPeriodKey } from './period-utils';
import { normalizeStudioSlug } from './rbac-scope';
import {
  buildAccountMatchTokens,
  cleanOutsourceAccountDisplayName,
  deriveOutsourceProjectFlags,
  normalizeAccountMatchToken,
  resolveOutsourceSlotIsDone,
  resolveOutsourceSlotIsPaid,
} from './outsource-utils';

const CARRY_OVER_TAG_REGEX = /\[Carry-Over\s+(\d{4}-\d{2})\]/i;
const ORDER_META_PREFIX = '<!--SW_ORDER_META:';
const ORDER_META_SUFFIX = '-->';

/**
 * Pure deterministic UUID v4-like generator matching `toDeterministicUuid` in
 * `lib/supabase/live-sync.ts` (inlined here so `lib/daily-carryover.ts` stays
 * 100% pure with zero browser/Next/Supabase runtime imports).
 */
export function deterministicCarryOverUuid(input: string): string {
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
 * Extracts the original starting month (`YYYY-MM`) from a `[Carry-Over YYYY-MM]` marker.
 */
export function extractCarryOverOriginPeriod(
  notes: string | null | undefined
): string | null {
  const match = (notes ?? '').match(CARRY_OVER_TAG_REGEX);
  return match ? match[1] : null;
}

/**
 * Appends `[Carry-Over YYYY-MM]` to notes ONLY if not already tagged with a
 * `[Carry-Over YYYY-MM]` marker, preserving the original starting month cleanly
 * across multi-month chains (`2026-11 -> 2026-12 -> 2027-01`) without stacking tags.
 */
export function appendCarryOverTag(
  notes: string | null | undefined,
  sourcePeriodKey: string
): string {
  const cleanNotes = (notes ?? '').trim();
  const cleanSource = (sourcePeriodKey ?? '').trim();
  if (!cleanSource) return cleanNotes;
  if (CARRY_OVER_TAG_REGEX.test(cleanNotes)) {
    return cleanNotes;
  }
  const tag = `[Carry-Over ${cleanSource}]`;
  if (!cleanNotes) return tag;

  // Insert cleanly before any embedded metadata marker so human text stays readable
  const metaIdx = cleanNotes.indexOf(ORDER_META_PREFIX);
  if (metaIdx >= 0) {
    const before = cleanNotes.slice(0, metaIdx).trim();
    const after = cleanNotes.slice(metaIdx).trim();
    return before ? `${before} ${tag} ${after}` : `${tag} ${after}`;
  }

  return `${cleanNotes} ${tag}`;
}

export interface EmbeddedOrderMeta {
  partialUSD?: number;
  deadlineDate?: string;
  talent1?: string;
  talent2?: string;
  talent3?: string;
  executorType?: string;
  realIdr?: number;
  partialIdr?: number;
  isTransferred?: boolean;
  /**
   * LTK carry-over: the row was already `Sudah Bayar` when it was carried into the new
   * month, so its payment was already counted as Omzet in the origin month.
   */
  carriedPaid?: boolean;
}

/**
 * Encodes optional UI-only Order Progress fields into `order_entries.notes`
 * without altering the PostgreSQL schema, while keeping human notes & `[Carry-Over YYYY-MM]` visible.
 */
export function encodeOrderNotesWithMeta(
  humanNotes: string | null | undefined,
  meta?: EmbeddedOrderMeta
): string | null {
  const stripped = stripOrderMetaFromNotes(humanNotes);
  const compactMeta: Record<string, unknown> = {};
  if (meta?.partialUSD && Number(meta.partialUSD) > 0) {
    compactMeta.p = Math.round(Number(meta.partialUSD) * 100) / 100;
  }
  if (meta?.deadlineDate && /^\d{4}-\d{2}-\d{2}$/.test(meta.deadlineDate)) {
    compactMeta.dl = meta.deadlineDate;
  }
  if (meta?.talent1?.trim()) compactMeta.t1 = meta.talent1.trim();
  if (meta?.talent2?.trim()) compactMeta.t2 = meta.talent2.trim();
  if (meta?.talent3?.trim()) compactMeta.t3 = meta.talent3.trim();
  if (meta?.executorType?.trim() && meta.executorType.trim() !== 'Team') {
    compactMeta.ex = meta.executorType.trim();
  }
  if (
    meta?.realIdr !== undefined &&
    meta.realIdr !== null &&
    Number.isFinite(Number(meta.realIdr)) &&
    Number(meta.realIdr) > 0
  ) {
    compactMeta.ri = Math.round(Number(meta.realIdr));
  }
  if (
    meta?.partialIdr !== undefined &&
    meta.partialIdr !== null &&
    Number.isFinite(Number(meta.partialIdr)) &&
    Number(meta.partialIdr) > 0
  ) {
    compactMeta.pi = Math.round(Number(meta.partialIdr));
  }
  if (typeof meta?.isTransferred === 'boolean') {
    compactMeta.tr = meta.isTransferred;
  }
  if (meta?.carriedPaid === true) {
    compactMeta.cp = true;
  }
  const hasMeta = Object.keys(compactMeta).length > 0;
  if (!stripped && !hasMeta) return null;
  if (!hasMeta) return stripped;
  const tag = `${ORDER_META_PREFIX}${JSON.stringify(compactMeta)}${ORDER_META_SUFFIX}`;
  return stripped ? `${stripped} ${tag}` : tag;
}

/**
 * Any `<!--XX_ORDER_META:{...}-->` marker. `SW_` is current; `CL_` (or other prefixes)
 * is a legacy format from an older app version that may sit next to the SW marker.
 */
const ANY_ORDER_META_GLOBAL_REGEX = /<!--([A-Z]+)_ORDER_META:([\s\S]*?)-->/g;

export function stripOrderMetaFromNotes(
  rawNotes: string | null | undefined
): string {
  return (rawNotes ?? '')
    .replace(ANY_ORDER_META_GLOBAL_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type OrderMetaPayload = {
  p?: number;
  dl?: string;
  t1?: string;
  t2?: string;
  t3?: string;
  ex?: string;
  ri?: number;
  pi?: number;
  tr?: boolean;
  cp?: boolean;
};

export function decodeOrderNotesMeta(
  rawNotes: string | null | undefined
): { notes: string; meta: EmbeddedOrderMeta } {
  const raw = rawNotes ?? '';
  const cleanNotes = stripOrderMetaFromNotes(raw);
  let swPayload: OrderMetaPayload | undefined;
  let legacyPayload: OrderMetaPayload | undefined;
  for (const m of Array.from(raw.matchAll(ANY_ORDER_META_GLOBAL_REGEX))) {
    try {
      const parsed = JSON.parse(m[2]) as OrderMetaPayload;
      if (!parsed || typeof parsed !== 'object') continue;
      if (m[1] === 'SW') swPayload = { ...(swPayload ?? {}), ...parsed };
      else legacyPayload = { ...(legacyPayload ?? {}), ...parsed };
    } catch {
      // Ignore malformed marker gracefully
    }
  }
  if (!swPayload && !legacyPayload) {
    return { notes: cleanNotes, meta: {} };
  }
  // Current marker wins, legacy fills gaps (talent, executor, ...). Exception: a legacy
  // deadline beats a 1st-of-month default that a legacy-unaware save wrote into SW.
  const parsed: OrderMetaPayload = { ...(legacyPayload ?? {}), ...(swPayload ?? {}) };
  if (
    typeof legacyPayload?.dl === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(legacyPayload.dl) &&
    (typeof swPayload?.dl !== 'string' || /-01$/.test(swPayload.dl))
  ) {
    parsed.dl = legacyPayload.dl;
  }
  return {
    notes: cleanNotes,
    meta: {
      partialUSD:
        typeof parsed.p === 'number' && Number.isFinite(parsed.p) && parsed.p > 0
          ? Math.round(parsed.p * 100) / 100
          : 0,
      deadlineDate: typeof parsed.dl === 'string' ? parsed.dl : undefined,
      talent1: typeof parsed.t1 === 'string' ? parsed.t1 : undefined,
      talent2: typeof parsed.t2 === 'string' ? parsed.t2 : undefined,
      talent3: typeof parsed.t3 === 'string' ? parsed.t3 : undefined,
      executorType: typeof parsed.ex === 'string' ? parsed.ex : undefined,
      ...(typeof parsed.ri === 'number' && Number.isFinite(parsed.ri) && parsed.ri > 0
        ? { realIdr: Math.round(parsed.ri) }
        : {}),
      ...(typeof parsed.pi === 'number' && Number.isFinite(parsed.pi) && parsed.pi > 0
        ? { partialIdr: Math.round(parsed.pi) }
        : {}),
      ...(typeof parsed.tr === 'boolean' ? { isTransferred: parsed.tr } : {}),
      ...(parsed.cp === true ? { carriedPaid: true } : {}),
    },
  };
}

function normKeyPart(val: string | null | undefined): string {
  return (val ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isOrderRowCompletedOrCanceled(row: {
  is_done?: boolean | null;
  status?: string | null;
}): boolean {
  if (row.is_done === true) return true;
  const st = normKeyPart(row.status);
  return (
    st === 'done' ||
    st === 'completed' ||
    st === 'selesai' ||
    st === 'canceled' ||
    st === 'cancelled' ||
    st === 'refunded' ||
    st === 'refund' ||
    st === 'batal'
  );
}

export interface CarryOverOrderInput {
  id: string;
  period_key: string;
  studio_id: string;
  account_id?: string | null;
  week_number?: number | null;
  client_name?: string | null;
  clientName?: string | null;
  item_title?: string | null;
  itemTitle?: string | null;
  product?: string | null;
  platform?: string | null;
  payment_method?: string | null;
  status?: string | null;
  is_done?: boolean | null;
  artist_name?: string | null;
  talent1?: string | null;
  talent2?: string | null;
  talent3?: string | null;
  deadline?: string | null;
  agreed_usd?: number | null;
  agreed_value_usd?: number | null;
  net_real_usd?: number | null;
  real_value_usd?: number | null;
  partial_usd?: number | null;
  real_idr?: number | null;
  partial_idr?: number | null;
  is_transferred?: boolean | null;
  boost_tip_usd?: number | null;
  boost_usd?: number | null;
  order_date?: string | null;
  done_date?: string | null;
  notes?: string | null;
}

export interface CarryOverOrderRow extends CarryOverOrderInput {
  id: string;
  period_key: string;
  studio_id: string;
  account_id: string | null;
  week_number: number;
  client_name: string;
  item_title: string;
  product: string;
  platform: string;
  payment_method: string;
  status: string;
  is_done: false;
  agreed_usd: number;
  agreed_value_usd: number;
  net_real_usd: number;
  real_value_usd: number;
  partial_usd: number;
  boost_tip_usd: 0;
  boost_usd: 0;
  order_date: string | null;
  done_date: null;
  notes: string;
}

export function buildOrderContentDedupKey(row: {
  studio_id?: string | null;
  account_id?: string | null;
  client_name?: string | null;
  item_title?: string | null;
  product?: string | null;
  order_date?: string | null;
}): string {
  const studioNorm = normalizeStudioSlug(row.studio_id ?? '');
  const accountNorm = normKeyPart(row.account_id);
  const clientNorm = normKeyPart(row.client_name);
  const productNorm = normKeyPart(row.product ?? row.item_title);
  const dateNorm = normKeyPart(row.order_date);
  return `${studioNorm}|${accountNorm}|${clientNorm}|${productNorm}|${dateNorm}`;
}

/**
 * Pure builder: filters strictly unfinished (`!is_done`) rows from `prevOrders`,
 * prepares clean carry-over rows for `targetPeriodKey` with deterministic UUIDs,
 * resets `boost_usd` / `boost_tip_usd` to 0, preserves `partial_usd` & all work fields,
 * tags `[Carry-Over YYYY-MM]` cleanly without stacking, and deduplicates against
 * `existingTargetOrders` by BOTH deterministic UUID AND normalized content key.
 */
export function buildCarryOverOrderRows(
  prevOrders: readonly CarryOverOrderInput[],
  targetPeriodKey: string,
  existingTargetOrders: readonly CarryOverOrderInput[] = []
): CarryOverOrderRow[] {
  const existingIds = new Set<string>();
  const existingContentKeys = new Set<string>();

  for (const ex of existingTargetOrders ?? []) {
    if (ex.id) existingIds.add(ex.id.toLowerCase());
    existingContentKeys.add(buildOrderContentDedupKey(ex));
  }

  const out: CarryOverOrderRow[] = [];

  for (const row of prevOrders ?? []) {
    if (isOrderRowCompletedOrCanceled(row)) continue;

    const sourcePeriod =
      (row.period_key ?? '').trim() ||
      getPreviousPeriodKey(targetPeriodKey) ||
      '';
    const nextId = deterministicCarryOverUuid(
      `carryover:order_entries:${targetPeriodKey}:${row.id}`
    );
    const contentKey = buildOrderContentDedupKey(row);

    if (
      existingIds.has(nextId.toLowerCase()) ||
      existingContentKeys.has(contentKey)
    ) {
      continue;
    }

    existingIds.add(nextId.toLowerCase());
    existingContentKeys.add(contentKey);

    const rawClientName = String(row.client_name ?? row.clientName ?? '')
      .replace(CARRY_OVER_TAG_REGEX, '')
      .trim();
    const product = String(row.product ?? row.item_title ?? row.itemTitle ?? '')
      .replace(CARRY_OVER_TAG_REGEX, '')
      .trim();
    const agreedUsd = Number(row.agreed_value_usd ?? row.agreed_usd ?? 0) || 0;
    const realUsd = Number(row.real_value_usd ?? row.net_real_usd ?? agreedUsd) || 0;
    const decoded = decodeOrderNotesMeta(row.notes);
    const partialUsd =
      Number(row.partial_usd ?? decoded.meta.partialUSD ?? 0) || 0;
    const resolvedRealIdr =
      typeof row.real_idr === 'number' && Number.isFinite(row.real_idr) && row.real_idr > 0
        ? Math.round(row.real_idr)
        : decoded.meta.realIdr;
    const resolvedPartialIdr =
      typeof row.partial_idr === 'number' &&
      Number.isFinite(row.partial_idr) &&
      row.partial_idr > 0
        ? Math.round(row.partial_idr)
        : decoded.meta.partialIdr;
    const rawPayLow = (row.payment_method ?? '').trim().toLowerCase();
    const resolvedIsTransferred =
      typeof row.is_transferred === 'boolean'
        ? row.is_transferred
        : typeof decoded.meta.isTransferred === 'boolean'
          ? decoded.meta.isTransferred
          : rawPayLow === 'sudah bayar'
            ? true
            : rawPayLow === 'belum bayar'
              ? false
              : undefined;
    const resolvedT1 = (row.talent1 ?? decoded.meta.talent1 ?? '').trim();
    const resolvedT2 = (row.talent2 ?? decoded.meta.talent2 ?? '').trim();
    const resolvedT3 = (row.talent3 ?? decoded.meta.talent3 ?? '').trim();
    const baseTaggedNotes = appendCarryOverTag(decoded.notes, sourcePeriod);
    const mergedMeta: EmbeddedOrderMeta = {
      ...decoded.meta,
      ...(resolvedT1 ? { talent1: resolvedT1 } : {}),
      ...(resolvedT2 ? { talent2: resolvedT2 } : {}),
      ...(resolvedT3 ? { talent3: resolvedT3 } : {}),
      ...(resolvedRealIdr !== undefined ? { realIdr: resolvedRealIdr } : {}),
      ...(resolvedPartialIdr !== undefined
        ? { partialIdr: resolvedPartialIdr }
        : {}),
      ...(resolvedIsTransferred !== undefined
        ? { isTransferred: resolvedIsTransferred }
        : {}),
    };
    const isLtkRow = (row.platform ?? '').trim().toLowerCase().includes('ltk');
    // LTK: remember that the row was already paid before the move, so the new month
    // does not count that payment as Omzet a second time.
    if (isLtkRow && (resolvedIsTransferred === true || decoded.meta.carriedPaid === true)) {
      mergedMeta.carriedPaid = true;
    }
    const taggedNotes =
      encodeOrderNotesWithMeta(baseTaggedNotes, mergedMeta) ?? baseTaggedNotes;
    const resolvedPaymentMethod =
      isLtkRow && resolvedIsTransferred !== undefined
        ? resolvedIsTransferred
          ? 'Sudah Bayar'
          : 'Belum Bayar'
        : (row.payment_method ?? 'VGen Payments').trim() || 'VGen Payments';

    out.push({
      id: nextId,
      period_key: targetPeriodKey,
      studio_id: row.studio_id,
      account_id: row.account_id ?? null,
      week_number:
        typeof row.week_number === 'number' &&
        row.week_number >= 1 &&
        row.week_number <= 4
          ? row.week_number
          : 1,
      client_name: rawClientName,
      item_title: product,
      product,
      platform: (row.platform ?? 'VGen').trim() || 'VGen',
      payment_method: resolvedPaymentMethod,
      status: (row.status ?? 'WIP').trim() || 'WIP',
      is_done: false,
      artist_name: row.artist_name ?? (resolvedT1 || null),
      ...(resolvedT1 ? { talent1: resolvedT1 } : {}),
      ...(resolvedT2 ? { talent2: resolvedT2 } : {}),
      ...(resolvedT3 ? { talent3: resolvedT3 } : {}),
      ...(resolvedRealIdr !== undefined ? { real_idr: resolvedRealIdr } : {}),
      ...(resolvedPartialIdr !== undefined
        ? { partial_idr: resolvedPartialIdr }
        : {}),
      ...(resolvedIsTransferred !== undefined
        ? { is_transferred: resolvedIsTransferred }
        : {}),
      deadline: row.deadline ?? decoded.meta.deadlineDate ?? null,
      agreed_usd: agreedUsd,
      agreed_value_usd: agreedUsd,
      net_real_usd: realUsd,
      real_value_usd: realUsd,
      partial_usd: partialUsd,
      boost_tip_usd: 0,
      boost_usd: 0,
      order_date: row.order_date ?? null,
      done_date: null,
      notes: taggedNotes,
    });
  }

  return out;
}

export interface CarryOverOutsourceSlotLike {
  id?: string;
  freelancerName?: string;
  roleTag?: string;
  progress?: string;
  isDone?: boolean;
  projectIsDone?: boolean;
  dealFeeUSD?: number;
  dealFeeIDR?: number;
  executorType?: string;
  isPaid?: boolean;
  projectIsPaid?: boolean;
  accountId?: string | null;
  accountName?: string;
  platform?: string;
  briefDate?: string;
  deadline?: string;
  details?: string;
  focusAreas?: string[];
  notes?: string;
}

export interface CarryOverOutsourceInput {
  id: string;
  period_key: string;
  studio_id: string;
  order_id?: string | null;
  account_id?: string | null;
  brief_date?: string | null;
  client_name?: string | null;
  platform?: string | null;
  freelancer_name?: string | null;
  product?: string | null;
  project_title?: string | null;
  details?: string | null;
  executor_type?: string | null;
  deadline?: string | null;
  status?: string | null;
  real_value_usd?: number | null;
  max_budget_usd?: number | null;
  budget_fee_idr?: number | null;
  deal_fee_idr?: number | null;
  total_deal_usd?: number | null;
  guardrail_status?: 'AMAN' | 'OVER_BUDGET' | string | null;
  focus_areas?: string[] | null;
  freelancers?: CarryOverOutsourceSlotLike[] | null;
  is_done?: boolean | null;
  is_paid?: boolean | null;
  notes?: string | null;
}

export interface CarryOverOutsourceRow extends CarryOverOutsourceInput {
  id: string;
  period_key: string;
  studio_id: string;
  order_id: string | null;
  account_id: string | null;
  brief_date: string | null;
  client_name: string;
  platform: string;
  freelancer_name: string;
  product: string;
  project_title: string;
  details: string;
  executor_type: string;
  deadline: string | null;
  real_value_usd: number;
  max_budget_usd: number;
  budget_fee_idr: number;
  deal_fee_idr: number;
  total_deal_usd: number;
  guardrail_status: 'AMAN' | 'OVER_BUDGET';
  focus_areas: string[];
  freelancers: CarryOverOutsourceSlotLike[];
  is_done: false;
  is_paid: boolean;
  notes: string;
}

export function isOutsourceRowDone(row: CarryOverOutsourceInput): boolean {
  const slots = Array.isArray(row.freelancers) ? row.freelancers : [];
  // Multi-artist guardrail: if ANY assigned artist slot is still NOT done, the brief is unfinished!
  if (slots.length > 0) {
    const anyArtistUnfinished = slots.some(
      (s) => !resolveOutsourceSlotIsDone(s ?? {})
    );
    if (anyArtistUnfinished) {
      return false;
    }
  }
  if (row.is_done === true) return true;
  if (row.is_done === false) return false;
  const st = normKeyPart(row.status);
  if (st === 'done' || st === 'completed' || st === 'selesai') {
    return true;
  }
  if (slots.length === 0) return false;
  if (slots[0]?.projectIsDone !== undefined) {
    return Boolean(slots[0].projectIsDone);
  }
  return slots.every((s) => resolveOutsourceSlotIsDone(s ?? {}));
}

function resolveOutsourceDerivedFields(row: CarryOverOutsourceInput) {
  const slots = Array.isArray(row.freelancers) ? row.freelancers : [];
  const primary = slots[0] ?? {};
  const titleParts = (row.project_title ?? '').split('—');
  const product = (row.product ?? titleParts[0] ?? row.project_title ?? '').trim();
  const clientName = (row.client_name ?? titleParts[1] ?? '').trim();
  const freelancerName = (
    row.freelancer_name ??
    primary.freelancerName ??
    ''
  ).trim();
  const accountId = row.account_id ?? primary.accountId ?? null;
  const accountName = (primary.accountName ?? '').trim();
  const briefDate = (row.brief_date ?? primary.briefDate ?? '').trim() || null;
  const platform = (row.platform ?? primary.platform ?? 'VGen').trim() || 'VGen';
  const details = (row.details ?? primary.details ?? '').trim();
  const executorType =
    (row.executor_type ?? primary.executorType ?? 'Freelance Luar').trim() ||
    'Freelance Luar';
  const deadline = (row.deadline ?? primary.deadline ?? '').trim() || null;
  const focusAreas = Array.isArray(row.focus_areas)
    ? row.focus_areas
    : Array.isArray(primary.focusAreas)
      ? primary.focusAreas
      : [];

  // Determine whether this record already stores per-artist isPaid vs legacy project-level isPaid on slot 0
  const hasPerArtistPaid =
    primary.projectIsPaid !== undefined ||
    slots.some((s, idx) => idx > 0 && typeof s?.isPaid === 'boolean');
  const legacyProjectIsPaid =
    row.is_paid !== undefined && row.is_paid !== null
      ? Boolean(row.is_paid)
      : primary.projectIsPaid !== undefined
        ? Boolean(primary.projectIsPaid)
        : Boolean(primary.isPaid);

  const normalizedSlotPaidFlags = slots.map((s) =>
    hasPerArtistPaid
      ? resolveOutsourceSlotIsPaid(s ?? {}, false)
      : resolveOutsourceSlotIsPaid(s ?? {}, legacyProjectIsPaid)
  );
  const derivedFlags = deriveOutsourceProjectFlags(
    slots.map((s, idx) => ({
      ...s,
      isDone: resolveOutsourceSlotIsDone(s ?? {}),
      isPaid: normalizedSlotPaidFlags[idx],
    })),
    { isDone: false, isPaid: legacyProjectIsPaid }
  );

  const isPaid = slots.length > 0 ? derivedFlags.isPaid : legacyProjectIsPaid;
  const notes = (row.notes ?? primary.notes ?? '').trim();

  return {
    slots,
    primary,
    product,
    clientName,
    freelancerName,
    accountId,
    accountName,
    briefDate,
    platform,
    details,
    executorType,
    deadline,
    focusAreas,
    isPaid,
    hasPerArtistPaid,
    legacyProjectIsPaid,
    normalizedSlotPaidFlags,
    notes,
  };
}

export function buildOutsourceContentDedupKey(
  row: CarryOverOutsourceInput
): string {
  const d = resolveOutsourceDerivedFields(row);
  const studioNorm = normalizeStudioSlug(row.studio_id ?? '');
  return `${studioNorm}|${normKeyPart(d.accountId)}|${normKeyPart(d.clientName)}|${normKeyPart(d.freelancerName)}|${normKeyPart(d.product)}|${normKeyPart(d.briefDate)}`;
}

/**
 * Pure builder: filters strictly unfinished (`!is_done` / any artist `!isDone`) rows
 * from `prevOutsources`, prepares clean carry-over rows for `targetPeriodKey` with
 * deterministic UUIDs, preserves EACH artist's individual `isPaid` & `isDone`
 * (never double-paying already-transferred artists), preserves original `briefDate`,
 * tags `[Carry-Over YYYY-MM]` cleanly without stacking, and deduplicates against
 * `existingTargetOutsources`.
 */
export function buildCarryOverOutsourceRows(
  prevOutsources: readonly CarryOverOutsourceInput[],
  targetPeriodKey: string,
  existingTargetOutsources: readonly CarryOverOutsourceInput[] = []
): CarryOverOutsourceRow[] {
  const existingIds = new Set<string>();
  const existingContentKeys = new Set<string>();

  for (const ex of existingTargetOutsources ?? []) {
    if (ex.id) existingIds.add(ex.id.toLowerCase());
    existingContentKeys.add(buildOutsourceContentDedupKey(ex));
  }

  const out: CarryOverOutsourceRow[] = [];

  for (const row of prevOutsources ?? []) {
    if (isOutsourceRowDone(row)) continue;

    const sourcePeriod =
      (row.period_key ?? '').trim() ||
      getPreviousPeriodKey(targetPeriodKey) ||
      '';
    const nextId = deterministicCarryOverUuid(
      `carryover:outsource_projects:${targetPeriodKey}:${row.id}`
    );
    const contentKey = buildOutsourceContentDedupKey(row);

    if (
      existingIds.has(nextId.toLowerCase()) ||
      existingContentKeys.has(contentKey)
    ) {
      continue;
    }

    existingIds.add(nextId.toLowerCase());
    existingContentKeys.add(contentKey);

    const d = resolveOutsourceDerivedFields(row);
    const taggedNotes = appendCarryOverTag(d.notes, sourcePeriod);

    // Preserve up to 3 freelancer slots (matching PostgreSQL CHECK constraint <= 3),
    // strictly retaining each artist's individual isDone & isPaid flags plus original briefDate!
    const clonedSlots: CarryOverOutsourceSlotLike[] =
      d.slots.length > 0
        ? d.slots.slice(0, 3).map((s, idx) => {
            const slotIsDone = resolveOutsourceSlotIsDone(s ?? {});
            const slotIsPaid = d.normalizedSlotPaidFlags[idx] ?? false;
            return idx === 0
              ? {
                  ...s,
                  isDone: slotIsDone,
                  isPaid: slotIsPaid,
                  projectIsDone: false,
                  projectIsPaid: d.isPaid,
                  notes: taggedNotes,
                  ...(d.accountId ? { accountId: d.accountId } : {}),
                  ...(d.accountName ? { accountName: d.accountName } : {}),
                  ...(d.briefDate ? { briefDate: d.briefDate } : {}),
                  ...(d.deadline ? { deadline: d.deadline } : {}),
                  ...(d.details ? { details: d.details } : {}),
                  ...(d.focusAreas.length > 0
                    ? { focusAreas: [...d.focusAreas] }
                    : {}),
                }
              : {
                  ...s,
                  isDone: slotIsDone,
                  isPaid: slotIsPaid,
                };
          })
        : [
            {
              id: `${nextId.slice(0, 8)}-fl-1`,
              freelancerName: d.freelancerName,
              roleTag: d.focusAreas[0] ?? 'Full',
              progress: 'WIP',
              isDone: false,
              projectIsDone: false,
              projectIsPaid: d.isPaid,
              dealFeeUSD: Number(row.total_deal_usd ?? 0) || 0,
              dealFeeIDR: Number(row.deal_fee_idr ?? 0) || 0,
              executorType: d.executorType,
              isPaid: d.isPaid,
              notes: taggedNotes,
              ...(d.accountId ? { accountId: d.accountId } : {}),
              ...(d.accountName ? { accountName: d.accountName } : {}),
              ...(d.briefDate ? { briefDate: d.briefDate } : {}),
              ...(d.deadline ? { deadline: d.deadline } : {}),
              ...(d.details ? { details: d.details } : {}),
              ...(d.focusAreas.length > 0
                ? { focusAreas: [...d.focusAreas] }
                : {}),
            },
          ];

    const projectTitle =
      (row.project_title ?? '').trim() ||
      (d.clientName ? `${d.product} — ${d.clientName}` : d.product);

    out.push({
      id: nextId,
      period_key: targetPeriodKey,
      studio_id: row.studio_id,
      order_id: row.order_id ?? null,
      account_id: d.accountId,
      brief_date: d.briefDate,
      client_name: d.clientName,
      platform: d.platform,
      freelancer_name: d.freelancerName,
      product: d.product,
      project_title: projectTitle,
      details: d.details,
      executor_type: d.executorType,
      deadline: d.deadline,
      real_value_usd: Number(row.real_value_usd ?? 0) || 0,
      max_budget_usd: Number(row.max_budget_usd ?? 0) || 0,
      budget_fee_idr: Number(row.budget_fee_idr ?? 0) || 0,
      deal_fee_idr: Number(row.deal_fee_idr ?? 0) || 0,
      total_deal_usd: Number(row.total_deal_usd ?? 0) || 0,
      guardrail_status:
        row.guardrail_status === 'OVER_BUDGET' ? 'OVER_BUDGET' : 'AMAN',
      focus_areas: [...d.focusAreas],
      freelancers: clonedSlots,
      is_done: false,
      is_paid: d.isPaid,
      notes: taggedNotes,
    });
  }

  return out;
}

export interface PeriodCarryOverScope {
  studioIds?: readonly string[];
  accountIds?: readonly string[];
}

export interface PeriodCarryOverResult {
  ok: boolean;
  reason?:
    | 'INVALID_PERIOD'
    | 'NO_PREVIOUS_PERIOD'
    | 'TARGET_LOCKED'
    | 'TARGET_NOT_FOUND'
    | 'DB_WRITE_ERROR';
  error?: string;
  sourcePeriodKey: string | null;
  targetPeriodKey: string;
  carriedOrdersCount: number;
  carriedOutsourcesCount: number;
}

export function expandStudioDbIdsForCarryOver(
  studioIds: readonly string[]
): string[] {
  const set = new Set<string>();
  for (const raw of studioIds) {
    const cleanRaw = (raw ?? '').trim().toLowerCase();
    const slug = normalizeStudioSlug(raw);
    if (cleanRaw) set.add(cleanRaw);
    if (!slug) continue;
    if (slug === 'graviora' || slug === 'project-graviora') {
      set.add('graviora');
      set.add('project-graviora');
    } else {
      set.add(slug);
    }
  }
  return Array.from(set);
}

export interface CarryOverAccountMetaLike {
  id: string;
  studio_id?: string | null;
  name?: string | null;
}

/**
 * Pure helper: builds a normalized account scope matcher for Tier 4 Admin carry-over
 * so UUIDs, legacy slugs, case variations, and display names (e.g. `Minttara / Anggi`
 * vs `minttara` vs UUID) all match reliably without missing rows or leaking other admins' data.
 */
export function buildNormalizedAccountScopeMatcher(
  assignedAccountTokens: readonly string[],
  studioAccounts: readonly CarryOverAccountMetaLike[] = []
): {
  allowedTokens: Set<string>;
  canonicalIdByToken: Map<string, string>;
  matchesAccount: (candidate: {
    accountId?: string | null;
    accountName?: string | null;
  }) => boolean;
  resolveCanonicalAccountId: (candidate: {
    accountId?: string | null;
    accountName?: string | null;
  }) => string | null;
} {
  const allowedTokens = new Set<string>();
  const canonicalIdByToken = new Map<string, string>();
  const rawAssignedSet = new Set(
    assignedAccountTokens
      .map((t) => normalizeAccountMatchToken(t))
      .filter(Boolean)
  );

  for (const raw of assignedAccountTokens) {
    const clean = normalizeAccountMatchToken(raw);
    if (!clean) continue;
    allowedTokens.add(clean);
    const cleanedDisplay = normalizeAccountMatchToken(
      cleanOutsourceAccountDisplayName(raw)
    );
    if (cleanedDisplay) allowedTokens.add(cleanedDisplay);
  }

  for (const acc of studioAccounts) {
    const accTokens = buildAccountMatchTokens(acc);
    const isAssigned = accTokens.some((tok) => rawAssignedSet.has(tok));
    if (isAssigned) {
      for (const tok of accTokens) {
        allowedTokens.add(tok);
        canonicalIdByToken.set(tok, acc.id);
      }
    }
  }

  const matchesAccount = (candidate: {
    accountId?: string | null;
    accountName?: string | null;
  }): boolean => {
    const idTok = normalizeAccountMatchToken(candidate.accountId);
    if (idTok && allowedTokens.has(idTok)) return true;
    const nameTok = normalizeAccountMatchToken(candidate.accountName);
    if (nameTok && allowedTokens.has(nameTok)) return true;
    const cleanNameTok = normalizeAccountMatchToken(
      cleanOutsourceAccountDisplayName(candidate.accountName ?? '')
    );
    if (cleanNameTok && allowedTokens.has(cleanNameTok)) return true;
    return false;
  };

  const resolveCanonicalAccountId = (candidate: {
    accountId?: string | null;
    accountName?: string | null;
  }): string | null => {
    const idTok = normalizeAccountMatchToken(candidate.accountId);
    if (idTok && canonicalIdByToken.has(idTok)) {
      return canonicalIdByToken.get(idTok)!;
    }
    const nameTok = normalizeAccountMatchToken(candidate.accountName);
    if (nameTok && canonicalIdByToken.has(nameTok)) {
      return canonicalIdByToken.get(nameTok)!;
    }
    const cleanNameTok = normalizeAccountMatchToken(
      cleanOutsourceAccountDisplayName(candidate.accountName ?? '')
    );
    if (cleanNameTok && canonicalIdByToken.has(cleanNameTok)) {
      return canonicalIdByToken.get(cleanNameTok)!;
    }
    return candidate.accountId ?? null;
  };

  return {
    allowedTokens,
    canonicalIdByToken,
    matchesAccount,
    resolveCanonicalAccountId,
  };
}

/**
 * Server Orchestrator (`runPeriodCarryOverInSupabase`):
 * Carries over unfinished (`!is_done` / `status !== 'Done'` / any artist `!isDone`) rows
 * from `order_entries` and `outsource_projects` from
 * `sourcePeriodKey = getPreviousPeriodKey(targetPeriodKey)` into an `OPEN` `targetPeriodKey`.
 *
 * STRICTLY NEVER reads or writes `public.inbox_entries`.
 * STRICTLY uses existing PostgreSQL columns only (ZERO schema changes).
 * NEVER uses `.eq('is_done', false)` in SQL (so rows with `is_done IS NULL` are never dropped).
 */
export async function runPeriodCarryOverInSupabase(
  supabaseAdminClient: any,
  targetPeriodKey: string,
  scope?: PeriodCarryOverScope
): Promise<PeriodCarryOverResult> {
  const cleanTarget = (targetPeriodKey ?? '').trim();
  if (!isValidPeriodKey(cleanTarget)) {
    return {
      ok: false,
      reason: 'INVALID_PERIOD',
      sourcePeriodKey: null,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount: 0,
      carriedOutsourcesCount: 0,
    };
  }

  const sourcePeriodKey = getPreviousPeriodKey(cleanTarget);
  if (!sourcePeriodKey) {
    return {
      ok: false,
      reason: 'NO_PREVIOUS_PERIOD',
      sourcePeriodKey: null,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount: 0,
      carriedOutsourcesCount: 0,
    };
  }

  // 1. Confirm targetPeriodKey exists and is OPEN (abort safely if LOCKED or missing)
  const { data: targetPeriodRow, error: periodErr } = await supabaseAdminClient
    .from('monthly_periods')
    .select('period_key, status')
    .eq('period_key', cleanTarget)
    .maybeSingle();

  if (periodErr || !targetPeriodRow) {
    return {
      ok: false,
      reason: 'TARGET_NOT_FOUND',
      sourcePeriodKey,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount: 0,
      carriedOutsourcesCount: 0,
    };
  }

  if (targetPeriodRow.status !== 'OPEN') {
    return {
      ok: false,
      reason: 'TARGET_LOCKED',
      sourcePeriodKey,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount: 0,
      carriedOutsourcesCount: 0,
    };
  }

  const scopedStudioDbIds =
    scope?.studioIds && scope.studioIds.length > 0
      ? expandStudioDbIdsForCarryOver(scope.studioIds)
      : null;
  const scopedAccountIds =
    scope?.accountIds !== undefined
      ? Array.from(new Set(scope.accountIds.filter(Boolean)))
      : null;

  // If explicitly restricted to an empty accountIds array (Tier 4 with 0 assigned accounts), carry 0 rows
  if (scopedAccountIds !== null && scopedAccountIds.length === 0) {
    return {
      ok: true,
      sourcePeriodKey,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount: 0,
      carriedOutsourcesCount: 0,
    };
  }

  // Resolve studio accounts for normalized UUID/slug/name matching (handles Tier 4 Admins cleanly)
  let studioAccountsList: CarryOverAccountMetaLike[] = [];
  if (scopedAccountIds && scopedAccountIds.length > 0) {
    try {
      let accQ = supabaseAdminClient
        .from('accounts')
        .select('id, studio_id, name');
      if (scopedStudioDbIds) {
        accQ = accQ.in('studio_id', scopedStudioDbIds);
      }
      const accRes = await accQ;
      if (Array.isArray(accRes?.data)) {
        studioAccountsList = accRes.data as CarryOverAccountMetaLike[];
      }
    } catch {
      studioAccountsList = [];
    }
  }

  const accountScopeMatcher = scopedAccountIds
    ? buildNormalizedAccountScopeMatcher(scopedAccountIds, studioAccountsList)
    : null;

  const orderSelect =
    'id, period_key, studio_id, account_id, week_number, client_name, item_title, platform, payment_method, status, agreed_usd, net_real_usd, boost_tip_usd, order_date, done_date, notes';
  const outsourceSelect =
    'id, period_key, studio_id, order_id, project_title, real_value_usd, max_budget_usd, freelancers, total_deal_usd, guardrail_status';

  let prevOrdersQ = supabaseAdminClient
    .from('order_entries')
    .select(orderSelect)
    .eq('period_key', sourcePeriodKey);
  let targetOrdersQ = supabaseAdminClient
    .from('order_entries')
    .select(orderSelect)
    .eq('period_key', cleanTarget);
  let prevOutsourceQ = supabaseAdminClient
    .from('outsource_projects')
    .select(outsourceSelect)
    .eq('period_key', sourcePeriodKey);
  let targetOutsourceQ = supabaseAdminClient
    .from('outsource_projects')
    .select(outsourceSelect)
    .eq('period_key', cleanTarget);

  if (scopedStudioDbIds) {
    prevOrdersQ = prevOrdersQ.in('studio_id', scopedStudioDbIds);
    targetOrdersQ = targetOrdersQ.in('studio_id', scopedStudioDbIds);
    prevOutsourceQ = prevOutsourceQ.in('studio_id', scopedStudioDbIds);
    targetOutsourceQ = targetOutsourceQ.in('studio_id', scopedStudioDbIds);
  }
  if (typeof prevOrdersQ.range === 'function') {
    prevOrdersQ = prevOrdersQ.range(0, 4999);
  }
  if (typeof targetOrdersQ.range === 'function') {
    targetOrdersQ = targetOrdersQ.range(0, 4999);
  }
  if (typeof prevOutsourceQ.range === 'function') {
    prevOutsourceQ = prevOutsourceQ.range(0, 4999);
  }
  if (typeof targetOutsourceQ.range === 'function') {
    targetOutsourceQ = targetOutsourceQ.range(0, 4999);
  }

  // 2. Fetch source & target rows in parallel via Promise.all
  const [prevOrdersRes, targetOrdersRes, prevOutsourceRes, targetOutsourceRes] =
    await Promise.all([
      prevOrdersQ,
      targetOrdersQ,
      prevOutsourceQ,
      targetOutsourceQ,
    ]);

  let prevOrders = (prevOrdersRes.data ?? []) as CarryOverOrderInput[];
  let targetOrders = (targetOrdersRes.data ?? []) as CarryOverOrderInput[];
  let prevOutsources = (prevOutsourceRes.data ?? []) as CarryOverOutsourceInput[];
  let targetOutsources = (targetOutsourceRes.data ??
    []) as CarryOverOutsourceInput[];

  // Strict normalized Tier 4 Admin account scoping across BOTH order_entries & outsource_projects
  // (matches UUID, legacy slug, or case-insensitive account name, never touching other admins' data)
  if (accountScopeMatcher) {
    prevOrders = prevOrders
      .filter((ord) =>
        accountScopeMatcher.matchesAccount({ accountId: ord.account_id })
      )
      .map((ord) => ({
        ...ord,
        account_id: accountScopeMatcher.resolveCanonicalAccountId({
          accountId: ord.account_id,
        }),
      }));
    targetOrders = targetOrders.filter((ord) =>
      accountScopeMatcher.matchesAccount({ accountId: ord.account_id })
    );

    const scopedOrderIdSet = new Set(prevOrders.map((o) => o.id));
    const filterScopedOutsource = (outRow: CarryOverOutsourceInput): boolean => {
      if (outRow.order_id && scopedOrderIdSet.has(outRow.order_id)) return true;
      const firstSlot = Array.isArray(outRow.freelancers)
        ? outRow.freelancers[0]
        : null;
      return accountScopeMatcher.matchesAccount({
        accountId: outRow.account_id ?? firstSlot?.accountId,
        accountName: firstSlot?.accountName,
      });
    };

    prevOutsources = prevOutsources.filter(filterScopedOutsource).map((outRow) => {
      const firstSlot = Array.isArray(outRow.freelancers)
        ? outRow.freelancers[0]
        : null;
      const canonicalAccId = accountScopeMatcher.resolveCanonicalAccountId({
        accountId: outRow.account_id ?? firstSlot?.accountId,
        accountName: firstSlot?.accountName,
      });
      if (!canonicalAccId || !Array.isArray(outRow.freelancers) || outRow.freelancers.length === 0) {
        return { ...outRow, account_id: canonicalAccId };
      }
      return {
        ...outRow,
        account_id: canonicalAccId,
        freelancers: outRow.freelancers.map((slot, idx) =>
          idx === 0 ? { ...slot, accountId: canonicalAccId } : slot
        ),
      };
    });
    targetOutsources = targetOutsources.filter(filterScopedOutsource);
  }

  // 3. Build ONLY missing unfinished rows
  const missingOrders = buildCarryOverOrderRows(
    prevOrders,
    cleanTarget,
    targetOrders
  );
  const missingOutsources = buildCarryOverOutsourceRows(
    prevOutsources,
    cleanTarget,
    targetOutsources
  );

  // Map strictly to existing PostgreSQL columns before inserting
  const dbOrderInsertRows = missingOrders.map((o) => ({
    id: o.id,
    period_key: o.period_key,
    studio_id: o.studio_id,
    account_id: o.account_id,
    week_number: o.week_number,
    client_name: o.client_name,
    item_title: o.item_title,
    platform: o.platform,
    payment_method: o.payment_method,
    status: o.status,
    agreed_usd: o.agreed_usd,
    net_real_usd: o.net_real_usd,
    boost_tip_usd: 0,
    order_date: o.order_date,
    done_date: null,
    notes: o.notes,
  }));

  const dbOutsourceInsertRows = missingOutsources.map((o) => ({
    id: o.id,
    period_key: o.period_key,
    studio_id: o.studio_id,
    order_id: o.order_id,
    project_title: o.project_title,
    real_value_usd: o.real_value_usd,
    max_budget_usd: o.max_budget_usd,
    freelancers: o.freelancers.slice(0, 3),
    total_deal_usd: o.total_deal_usd,
    guardrail_status: o.guardrail_status,
  }));

  // 4. Insert ONLY missing rows with ignoreDuplicates: true (NEVER overwrite target edits)
  let carriedOrdersCount = 0;
  let carriedOutsourcesCount = 0;
  const writeErrors: string[] = [];

  const insertTasks: Array<Promise<void>> = [];

  if (dbOrderInsertRows.length > 0) {
    insertTasks.push(
      (async () => {
        const { error } = await supabaseAdminClient
          .from('order_entries')
          .upsert(dbOrderInsertRows, {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (error) {
          writeErrors.push(
            `order_entries: ${error.message ?? String(error)}`
          );
        } else {
          carriedOrdersCount = dbOrderInsertRows.length;
        }
      })()
    );
  }

  if (dbOutsourceInsertRows.length > 0) {
    insertTasks.push(
      (async () => {
        const { error } = await supabaseAdminClient
          .from('outsource_projects')
          .upsert(dbOutsourceInsertRows, {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (error) {
          writeErrors.push(
            `outsource_projects: ${error.message ?? String(error)}`
          );
        } else {
          carriedOutsourcesCount = dbOutsourceInsertRows.length;
        }
      })()
    );
  }

  if (insertTasks.length > 0) {
    await Promise.all(insertTasks);
  }

  if (writeErrors.length > 0) {
    return {
      ok: false,
      reason: 'DB_WRITE_ERROR',
      error: writeErrors.join('; '),
      sourcePeriodKey,
      targetPeriodKey: cleanTarget,
      carriedOrdersCount,
      carriedOutsourcesCount,
    };
  }

  return {
    ok: true,
    sourcePeriodKey,
    targetPeriodKey: cleanTarget,
    carriedOrdersCount,
    carriedOutsourcesCount,
  };
}
