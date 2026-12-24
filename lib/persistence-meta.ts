// ============================================================================
// SANTHER — PERSISTENCE METADATA & EXPLICIT WEEK CODECS
// Pure TypeScript · Zero React / Supabase runtime imports · Shared by Store, Sync & Tests
//
// Guarantees 100% lossless round-trip across reloads for:
//   1. `public.inbox_entries`: explicit `week` (W1–W4) + `date` stored both in
//      native `week_number` column AND embedded `<!--SW_INBOX_META:...-->` marker
//      inside `notes` (zero data loss even if schema migration hasn't run yet).
//   2. `public.weekly_reports`: per-account `ordersDetail`, `last7Days`
//      (including `adminNotes`, chat/order/payment/completed counters), and
//      `kpiChecklist` stored in `meta` jsonb AND fallback `<!--SW_WEEKLY_META:...-->`
//      inside `notes`.
// ============================================================================

export type ExplicitWeekNumber = 1 | 2 | 3 | 4;

export interface InboxMetaDecoded {
  product: string;
  paymentMethod: string;
  week?: ExplicitWeekNumber;
  date?: string;
  feePct?: number;
  agreedIdr?: number;
  isTransferred?: boolean;
  status?: string;
}

export interface WeeklyKpiCard {
  id: string;
  title: string;
  targetMetric: string;
  completed: boolean;
}

export interface WeeklyKpiPillar {
  id: string;
  title: string;
  cards: WeeklyKpiCard[];
}

export const DEFAULT_WEEKLY_KPI_PILLARS: ReadonlyArray<{
  id: string;
  title: string;
}> = [
  { id: 'pillar-produksi', title: 'Produksi' },
  { id: 'pillar-marketing', title: 'Marketing' },
  { id: 'pillar-finance', title: 'Finance' },
  { id: 'pillar-sdm', title: 'SDM' },
];

export interface WeeklyKpiLegacyItem {
  id: string;
  category: string;
  title: string;
  targetMetric: string;
  completed: boolean;
}

export interface WeeklyAccountMetaPayload {
  ordersDetail?: {
    inProgress: number;
    inRevision: number;
    delivered: number;
    activeOrderItems: Array<{ id: string; count: number; label: string }>;
    realEarnUsdOverride: number | null;
    queueCount: number;
    potentialEarnUsd: number;
  };
  last7Days?: {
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
  };
  kpiChecklist?: WeeklyKpiLegacyItem[];
  kpiPillars?: WeeklyKpiPillar[];
}

const INBOX_META_PREFIX = '<!--SW_INBOX_META:';
const INBOX_META_SUFFIX = '-->';
const INBOX_META_REGEX = /\s*<!--SW_INBOX_META:([\s\S]*?)-->\s*$/;

const WEEKLY_META_PREFIX = '<!--SW_WEEKLY_META:';
const WEEKLY_META_SUFFIX = '-->';
const WEEKLY_META_REGEX = /\s*<!--SW_WEEKLY_META:([\s\S]*?)-->\s*$/;

export function toExplicitWeekNumber(raw: unknown): ExplicitWeekNumber | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  console.warn(
    '[toExplicitWeekNumber] Invalid week value outside 1..4 coerced to undefined',
    { rawWeek: raw }
  );
  return undefined;
}

function normalizePaymentMethodLabel(raw: string): string {
  const trimmed = (raw ?? '').trim();
  const low = trimmed.toLowerCase();
  if (!trimmed) return 'VGen Payments';
  if (low === 'paypal' || low === 'pay pal') return 'PayPal';
  if (low === 'stripe') return 'Stripe';
  if (low === 'vgen payments' || low === 'vgen payment') return 'VGen Payments';
  if (low === 'etsy payments' || low === 'etsy payment') return 'Etsy Payments';
  if (low === 'fiverr balance') return 'Fiverr Balance';
  if (low === 'payoneer') return 'Payoneer';
  if (low === 'ko-fi balance' || low === 'kofi balance') return 'Ko-fi Balance';
  if (low === 'wise') return 'Wise';
  if (low === 'bank transfer') return 'Bank Transfer';
  if (low === 'sudah bayar') return 'Sudah Bayar';
  if (low === 'belum bayar') return 'Belum Bayar';
  if (low === 'ltk (invoice)') return 'LTK (Invoice)';
  return trimmed;
}

const KNOWN_LEGACY_PAY_SUFFIX_REGEX =
  /\s*\((paypal|pay pal|vgen payments|vgen payment|stripe|etsy payments|fiverr balance|payoneer|ko-fi balance|wise|bank transfer|sudah bayar|belum bayar|ltk \(invoice\)|lainnya)\)\s*$/i;

/**
 * Any `<!--XX_INBOX_META:{...}-->` marker. `SW_` is the current format; `CL_` (and any
 * other prefix) is a legacy format from an older app version. Rows carried over / re-saved
 * by a version that did not know the legacy marker ended up with it embedded in the
 * product text (e.g. `boost (VGen Payments)<!--CL_INBOX_META:{..}--> (VGen Payments)<!--SW_INBOX_META:{..}-->`).
 */
const ANY_INBOX_META_GLOBAL_REGEX = /<!--([A-Z]+)_INBOX_META:([\s\S]*?)-->/g;

type InboxMetaPayload = {
  wk?: unknown;
  dt?: unknown;
  fp?: unknown;
  pm?: unknown;
  ai?: unknown;
  tr?: unknown;
  st?: unknown;
};

function stripTrailingPaySuffixes(
  text: string,
  extraLabels: readonly string[] = []
): { text: string; firstPm?: string } {
  let out = text.trim();
  let firstPm: string | undefined;
  for (let i = 0; i < 6; i += 1) {
    const known = out.match(KNOWN_LEGACY_PAY_SUFFIX_REGEX);
    if (known?.[1] && known.index !== undefined) {
      firstPm ??= normalizePaymentMethodLabel(known[1]);
      out = out.slice(0, known.index).trim();
      continue;
    }
    let stripped = false;
    for (const label of extraLabels) {
      if (!label) continue;
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\s*\\(${escaped}\\)\\s*$`, 'i');
      if (re.test(out)) {
        firstPm ??= normalizePaymentMethodLabel(label);
        out = out.replace(re, '').trim();
        stripped = true;
        break;
      }
    }
    if (!stripped) break;
  }
  return { text: out, firstPm };
}

/** Removes every inbox meta marker (current + legacy) and stacked payment suffixes. */
export function cleanInboxProductText(raw: string | null | undefined): string {
  const noMarkers = (raw ?? '')
    .replace(ANY_INBOX_META_GLOBAL_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripTrailingPaySuffixes(noMarkers).text;
}

export function encodeInboxNotesWithMeta(
  product: string,
  paymentMethod: string,
  meta: {
    week?: number | null;
    date?: string | null;
    feePct?: number | null;
    agreedIdr?: number | null;
    isTransferred?: boolean | null;
    status?: string | null;
  }
): string {
  const cleanedProduct = cleanInboxProductText(product);
  const cleanPay = normalizePaymentMethodLabel(paymentMethod);
  const baseText = cleanedProduct
    ? `${cleanedProduct} (${cleanPay})`
    : `(${cleanPay})`;

  const payload: {
    wk?: ExplicitWeekNumber;
    dt?: string;
    fp?: number;
    pm?: string;
    ai?: number;
    tr?: boolean;
    st?: string;
  } = {};
  const wk = toExplicitWeekNumber(meta.week);
  if (wk) payload.wk = wk;
  const dt = (meta.date ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
    payload.dt = dt;
  }
  if (
    meta.feePct !== undefined &&
    meta.feePct !== null &&
    Number.isFinite(Number(meta.feePct)) &&
    Number(meta.feePct) >= 0 &&
    Number(meta.feePct) <= 100
  ) {
    payload.fp = Math.round(Number(meta.feePct) * 100) / 100;
  }
  if (cleanPay) {
    payload.pm = cleanPay;
  }
  if (
    meta.agreedIdr !== undefined &&
    meta.agreedIdr !== null &&
    Number.isFinite(Number(meta.agreedIdr)) &&
    Number(meta.agreedIdr) > 0
  ) {
    payload.ai = Math.round(Number(meta.agreedIdr));
  }
  if (typeof meta.isTransferred === 'boolean') {
    payload.tr = meta.isTransferred;
  }
  if (
    typeof meta.status === 'string' &&
    meta.status.trim().toLowerCase() === 'partial'
  ) {
    payload.st = 'Partial';
  }

  if (
    payload.wk === undefined &&
    payload.dt === undefined &&
    payload.fp === undefined &&
    payload.pm === undefined &&
    payload.ai === undefined &&
    payload.tr === undefined &&
    payload.st === undefined
  ) {
    return baseText;
  }
  return `${baseText}${INBOX_META_PREFIX}${JSON.stringify(payload)}${INBOX_META_SUFFIX}`;
}

export function decodeInboxNotesMeta(
  rawNotes: string | null | undefined
): InboxMetaDecoded {
  let text = (rawNotes ?? '').trim();
  let week: ExplicitWeekNumber | undefined;
  let date: string | undefined;
  let feePct: number | undefined;
  let metaPaymentMethod: string | undefined;
  let agreedIdr: number | undefined;
  let isTransferred: boolean | undefined;
  let status: string | undefined;

  // Collect current (SW_) and legacy (CL_ / other) markers anywhere in the text.
  let swPayload: InboxMetaPayload | undefined;
  let legacyPayload: InboxMetaPayload = {};
  for (const m of Array.from(text.matchAll(ANY_INBOX_META_GLOBAL_REGEX))) {
    try {
      const parsed = JSON.parse(m[2]) as InboxMetaPayload;
      if (!parsed || typeof parsed !== 'object') continue;
      if (m[1] === 'SW') swPayload = { ...(swPayload ?? {}), ...parsed };
      else legacyPayload = { ...legacyPayload, ...parsed };
    } catch {
      // Ignore malformed marker gracefully
    }
  }
  const hadAnyMarker = text.search(ANY_INBOX_META_GLOBAL_REGEX) >= 0;
  ANY_INBOX_META_GLOBAL_REGEX.lastIndex = 0;

  // Current marker wins, legacy fills gaps. Exception: a legacy payment method beats the
  // `VGen Payments` default that a legacy-unaware save wrote into the SW marker.
  const merged: InboxMetaPayload = { ...legacyPayload, ...(swPayload ?? {}) };
  if (
    typeof legacyPayload.pm === 'string' &&
    legacyPayload.pm.trim() &&
    (typeof swPayload?.pm !== 'string' ||
      normalizePaymentMethodLabel(swPayload.pm) === 'VGen Payments')
  ) {
    merged.pm = legacyPayload.pm;
  }

  if (hadAnyMarker) {
    const parsed = merged;
    week = toExplicitWeekNumber(parsed.wk);
    if (typeof parsed.dt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.dt.trim())) {
      date = parsed.dt.trim();
    }
    if (
      parsed.fp !== undefined &&
      parsed.fp !== null &&
      Number.isFinite(Number(parsed.fp)) &&
      Number(parsed.fp) >= 0 &&
      Number(parsed.fp) <= 100
    ) {
      feePct = Math.round(Number(parsed.fp) * 100) / 100;
    }
    if (typeof parsed.pm === 'string' && parsed.pm.trim()) {
      metaPaymentMethod = normalizePaymentMethodLabel(parsed.pm);
    }
    if (
      parsed.ai !== undefined &&
      parsed.ai !== null &&
      Number.isFinite(Number(parsed.ai)) &&
      Number(parsed.ai) > 0
    ) {
      agreedIdr = Math.round(Number(parsed.ai));
    }
    if (typeof parsed.tr === 'boolean') {
      isTransferred = parsed.tr;
    }
    if (typeof parsed.st === 'string' && parsed.st.trim().toLowerCase() === 'partial') {
      status = 'Partial';
    }
    text = text.replace(ANY_INBOX_META_GLOBAL_REGEX, ' ').replace(/\s+/g, ' ').trim();
  }

  const extraLabels = [
    typeof swPayload?.pm === 'string' ? swPayload.pm : '',
    typeof legacyPayload.pm === 'string' ? legacyPayload.pm : '',
    metaPaymentMethod ?? '',
  ].filter(Boolean);
  const suffix = stripTrailingPaySuffixes(text, extraLabels);
  text = suffix.text;
  const paymentMethod: string =
    metaPaymentMethod ?? suffix.firstPm ?? 'VGen Payments';

  if (isTransferred === undefined) {
    const pmLow = paymentMethod.trim().toLowerCase();
    if (pmLow === 'sudah bayar') isTransferred = true;
    else if (pmLow === 'belum bayar') isTransferred = false;
  }

  return {
    product: text,
    paymentMethod,
    week,
    date,
    ...(feePct !== undefined ? { feePct } : {}),
    ...(agreedIdr !== undefined ? { agreedIdr } : {}),
    ...(isTransferred !== undefined ? { isTransferred } : {}),
    ...(status !== undefined ? { status } : {}),
  };
}

/**
 * Resolves Inbox week (1..4) honoring explicit persisted week FIRST,
 * never overwriting user-chosen W1/W2/W3 back to W4 based on created_at date.
 */
export function resolveExplicitInboxWeek(input: {
  weekNumber?: number | null;
  metaWeek?: number | null;
  entryDate?: string | null;
  createdAt?: string | null;
}): ExplicitWeekNumber {
  const fromCol = toExplicitWeekNumber(input.weekNumber);
  if (fromCol) return fromCol;

  const fromMeta = toExplicitWeekNumber(input.metaWeek);
  if (fromMeta) return fromMeta;

  const candidateDate = (input.entryDate || input.createdAt?.slice(0, 10) || '').trim();
  const match = candidateDate.match(/^\d{4}-\d{2}-(\d{2})$/);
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
    '[resolveExplicitInboxWeek] Missing or malformed inbox week & date coerced to W1 fallback',
    {
      weekNumber: input.weekNumber ?? null,
      metaWeek: input.metaWeek ?? null,
      entryDate: input.entryDate ?? null,
      createdAt: input.createdAt ?? null,
    }
  );
  return 1;
}

function makeWeeklyKpiId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function normalizeWeeklyKpiPillars(
  kpiPillars?: readonly WeeklyKpiPillar[] | null,
  legacyChecklist?: readonly WeeklyKpiLegacyItem[] | null
): WeeklyKpiPillar[] {
  if (Array.isArray(kpiPillars)) {
    return kpiPillars.map((pillar, idx) => ({
      id:
        typeof pillar?.id === 'string' && pillar.id.trim()
          ? pillar.id.trim()
          : `pillar-${idx + 1}`,
      title:
        typeof pillar?.title === 'string' && pillar.title.trim()
          ? pillar.title.trim()
          : `Pilar ${idx + 1}`,
      cards: Array.isArray(pillar?.cards)
        ? pillar.cards.map((card: any, cIdx: number) => ({
            id:
              typeof card?.id === 'string' && card.id.trim()
                ? card.id.trim()
                : `kpi-${idx + 1}-${cIdx + 1}`,
            title: String(card?.title ?? ''),
            targetMetric: String(card?.targetMetric ?? ''),
            completed: Boolean(card?.completed),
          }))
        : [],
    }));
  }

  const seeded: WeeklyKpiPillar[] = DEFAULT_WEEKLY_KPI_PILLARS.map((def) => ({
    id: def.id,
    title: def.title,
    cards: [],
  }));
  const byTitleLower = new Map<string, WeeklyKpiPillar>(
    seeded.map((p) => [p.title.toLowerCase(), p])
  );

  for (const item of legacyChecklist ?? []) {
    const rawCat = String(item?.category ?? '').trim() || 'Produksi';
    const key = rawCat.toLowerCase();
    let targetPillar = byTitleLower.get(key);
    if (!targetPillar) {
      const slug = rawCat
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      targetPillar = {
        id: `pillar-${slug || seeded.length + 1}`,
        title: rawCat,
        cards: [],
      };
      seeded.push(targetPillar);
      byTitleLower.set(key, targetPillar);
    }
    targetPillar.cards.push({
      id:
        typeof item?.id === 'string' && item.id.trim()
          ? item.id.trim()
          : makeWeeklyKpiId('kpi'),
      title: String(item?.title ?? ''),
      targetMetric: String(item?.targetMetric ?? ''),
      completed: Boolean(item?.completed),
    });
  }

  return seeded;
}

export function flattenWeeklyKpiPillarsToChecklist(
  pillars: readonly WeeklyKpiPillar[]
): WeeklyKpiLegacyItem[] {
  const flat: WeeklyKpiLegacyItem[] = [];
  for (const pillar of pillars ?? []) {
    const category = String(pillar?.title ?? '').trim() || 'Produksi';
    for (const card of pillar?.cards ?? []) {
      flat.push({
        id: String(card.id ?? ''),
        category,
        title: String(card.title ?? ''),
        targetMetric: String(card.targetMetric ?? ''),
        completed: Boolean(card.completed),
      });
    }
  }
  return flat;
}

export function addWeeklyKpiPillar(
  pillars: readonly WeeklyKpiPillar[],
  title: string,
  id?: string
): WeeklyKpiPillar[] {
  const cleanTitle = title.trim();
  if (!cleanTitle) return [...pillars];
  return [
    ...pillars,
    {
      id: id?.trim() || makeWeeklyKpiId('pillar'),
      title: cleanTitle,
      cards: [],
    },
  ];
}

export function renameWeeklyKpiPillar(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  nextTitle: string
): WeeklyKpiPillar[] {
  const cleanTitle = nextTitle.trim();
  if (!cleanTitle) return [...pillars];
  return pillars.map((p) =>
    p.id === pillarId ? { ...p, title: cleanTitle } : p
  );
}

export function reorderWeeklyKpiPillars(
  pillars: readonly WeeklyKpiPillar[],
  fromIndex: number,
  toIndex: number
): WeeklyKpiPillar[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= pillars.length ||
    toIndex >= pillars.length ||
    fromIndex === toIndex
  ) {
    return [...pillars];
  }
  const next = [...pillars];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function deleteWeeklyKpiPillar(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  options?: { moveCardsToPillarId?: string }
): WeeklyKpiPillar[] {
  const target = pillars.find((p) => p.id === pillarId);
  if (!target) return [...pillars];
  const remaining = pillars.filter((p) => p.id !== pillarId);
  const moveToId = options?.moveCardsToPillarId;
  if (moveToId && target.cards.length > 0) {
    return remaining.map((p) =>
      p.id === moveToId
        ? { ...p, cards: [...p.cards, ...target.cards] }
        : p
    );
  }
  return remaining;
}

export function addWeeklyKpiCard(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  card: {
    id?: string;
    title: string;
    targetMetric?: string;
    completed?: boolean;
  }
): WeeklyKpiPillar[] {
  const cleanTitle = card.title.trim();
  if (!cleanTitle) return [...pillars];
  const nextCard: WeeklyKpiCard = {
    id: card.id?.trim() || makeWeeklyKpiId('kpi'),
    title: cleanTitle,
    targetMetric: (card.targetMetric ?? '').trim() || 'Target Q4',
    completed: Boolean(card.completed),
  };
  return pillars.map((p) =>
    p.id === pillarId ? { ...p, cards: [...p.cards, nextCard] } : p
  );
}

export function updateWeeklyKpiCard(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  cardId: string,
  patch: Partial<Pick<WeeklyKpiCard, 'title' | 'targetMetric' | 'completed'>>
): WeeklyKpiPillar[] {
  return pillars.map((p) => {
    if (p.id !== pillarId) return p;
    return {
      ...p,
      cards: p.cards.map((c) => {
        if (c.id !== cardId) return c;
        const nextTitle =
          patch.title !== undefined ? patch.title.trim() || c.title : c.title;
        const nextMetric =
          patch.targetMetric !== undefined
            ? patch.targetMetric.trim()
            : c.targetMetric;
        const nextCompleted =
          patch.completed !== undefined ? Boolean(patch.completed) : c.completed;
        return {
          ...c,
          title: nextTitle,
          targetMetric: nextMetric,
          completed: nextCompleted,
        };
      }),
    };
  });
}

export function toggleWeeklyKpiCard(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  cardId: string
): WeeklyKpiPillar[] {
  return pillars.map((p) =>
    p.id === pillarId
      ? {
          ...p,
          cards: p.cards.map((c) =>
            c.id === cardId ? { ...c, completed: !c.completed } : c
          ),
        }
      : p
  );
}

export function reorderWeeklyKpiCard(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  fromIndex: number,
  toIndex: number
): WeeklyKpiPillar[] {
  return pillars.map((p) => {
    if (p.id !== pillarId) return p;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= p.cards.length ||
      toIndex >= p.cards.length ||
      fromIndex === toIndex
    ) {
      return p;
    }
    const nextCards = [...p.cards];
    const [moved] = nextCards.splice(fromIndex, 1);
    nextCards.splice(toIndex, 0, moved);
    return { ...p, cards: nextCards };
  });
}

export function moveWeeklyKpiCardAcrossPillars(
  pillars: readonly WeeklyKpiPillar[],
  sourcePillarId: string,
  cardId: string,
  targetPillarId: string,
  targetIndex?: number
): WeeklyKpiPillar[] {
  if (sourcePillarId === targetPillarId) return [...pillars];
  const sourcePillar = pillars.find((p) => p.id === sourcePillarId);
  const targetPillar = pillars.find((p) => p.id === targetPillarId);
  if (!sourcePillar || !targetPillar) return [...pillars];
  const movedCard = sourcePillar.cards.find((c) => c.id === cardId);
  if (!movedCard) return [...pillars];

  return pillars.map((p) => {
    if (p.id === sourcePillarId) {
      return {
        ...p,
        cards: p.cards.filter((c) => c.id !== cardId),
      };
    }
    if (p.id === targetPillarId) {
      const nextCards = [...p.cards];
      const clampedIdx =
        typeof targetIndex === 'number' && Number.isFinite(targetIndex)
          ? Math.max(0, Math.min(nextCards.length, Math.trunc(targetIndex)))
          : nextCards.length;
      nextCards.splice(clampedIdx, 0, movedCard);
      return {
        ...p,
        cards: nextCards,
      };
    }
    return p;
  });
}

export function deleteWeeklyKpiCard(
  pillars: readonly WeeklyKpiPillar[],
  pillarId: string,
  cardId: string
): WeeklyKpiPillar[] {
  return pillars.map((p) =>
    p.id === pillarId
      ? { ...p, cards: p.cards.filter((c) => c.id !== cardId) }
      : p
  );
}

export function buildWeeklyAccountMetaPayload(acc: {
  ordersDetail?: WeeklyAccountMetaPayload['ordersDetail'];
  last7Days?: WeeklyAccountMetaPayload['last7Days'];
  kpiChecklist?: WeeklyAccountMetaPayload['kpiChecklist'];
  kpiPillars?: WeeklyAccountMetaPayload['kpiPillars'];
}): WeeklyAccountMetaPayload {
  const sanitizedPillars = Array.isArray(acc.kpiPillars)
    ? normalizeWeeklyKpiPillars(acc.kpiPillars)
    : undefined;
  const effectiveChecklist =
    sanitizedPillars !== undefined
      ? flattenWeeklyKpiPillarsToChecklist(sanitizedPillars)
      : Array.isArray(acc.kpiChecklist)
        ? acc.kpiChecklist.map((k) => ({
            id: String(k.id ?? ''),
            category: String(k.category ?? 'Produksi'),
            title: String(k.title ?? ''),
            targetMetric: String(k.targetMetric ?? ''),
            completed: Boolean(k.completed),
          }))
        : undefined;

  return {
    ...(acc.ordersDetail
      ? {
          ordersDetail: {
            inProgress: Math.max(0, Math.round(Number(acc.ordersDetail.inProgress) || 0)),
            inRevision: Math.max(0, Math.round(Number(acc.ordersDetail.inRevision) || 0)),
            delivered: Math.max(0, Math.round(Number(acc.ordersDetail.delivered) || 0)),
            activeOrderItems: Array.isArray(acc.ordersDetail.activeOrderItems)
              ? acc.ordersDetail.activeOrderItems.map((it) => ({
                  id: String(it.id ?? ''),
                  count: Math.max(0, Math.round(Number(it.count) || 0)),
                  label: String(it.label ?? ''),
                }))
              : [],
            realEarnUsdOverride:
              acc.ordersDetail.realEarnUsdOverride === null ||
              acc.ordersDetail.realEarnUsdOverride === undefined
                ? null
                : Number(acc.ordersDetail.realEarnUsdOverride) || 0,
            queueCount: Math.max(0, Math.round(Number(acc.ordersDetail.queueCount) || 0)),
            potentialEarnUsd: Math.max(
              0,
              Number(acc.ordersDetail.potentialEarnUsd) || 0
            ),
          },
        }
      : {}),
    ...(acc.last7Days
      ? {
          last7Days: {
            newChatCount: Math.max(0, Math.round(Number(acc.last7Days.newChatCount) || 0)),
            newChatNotes: String(acc.last7Days.newChatNotes ?? ''),
            newOrderCount: Math.max(0, Math.round(Number(acc.last7Days.newOrderCount) || 0)),
            newOrderItems: Array.isArray(acc.last7Days.newOrderItems)
              ? acc.last7Days.newOrderItems.map((s) => String(s ?? ''))
              : [],
            newPaymentCount: Math.max(0, Math.round(Number(acc.last7Days.newPaymentCount) || 0)),
            newPaymentItems: Array.isArray(acc.last7Days.newPaymentItems)
              ? acc.last7Days.newPaymentItems.map((s) => String(s ?? ''))
              : [],
            completedCount: Math.max(0, Math.round(Number(acc.last7Days.completedCount) || 0)),
            completedEarnUsd: Math.max(0, Number(acc.last7Days.completedEarnUsd) || 0),
            completedTipUsd: Math.max(0, Number(acc.last7Days.completedTipUsd) || 0),
            adminNotes: Array.isArray(acc.last7Days.adminNotes)
              ? acc.last7Days.adminNotes.map((s) => String(s ?? ''))
              : [],
          },
        }
      : {}),
    ...(effectiveChecklist !== undefined
      ? { kpiChecklist: effectiveChecklist }
      : {}),
    ...(sanitizedPillars !== undefined
      ? { kpiPillars: sanitizedPillars }
      : {}),
  };
}

export function encodeWeeklyNotesWithMeta(
  accountName: string,
  meta: WeeklyAccountMetaPayload | null | undefined
): string {
  const cleanName = (accountName ?? '').replace(WEEKLY_META_REGEX, '').trim();
  if (!meta || Object.keys(meta).length === 0) {
    return cleanName;
  }
  return `${cleanName}${WEEKLY_META_PREFIX}${JSON.stringify(meta)}${WEEKLY_META_SUFFIX}`;
}

export function decodeWeeklyNotesMeta(
  rawNotes: string | null | undefined,
  rawMetaColumn?: unknown
): {
  accountLabel: string;
  meta: WeeklyAccountMetaPayload | null;
} {
  const rawStr = (rawNotes ?? '').trim();
  let markerMeta: WeeklyAccountMetaPayload | null = null;
  let accountLabel = rawStr;

  const m = rawStr.match(WEEKLY_META_REGEX);
  if (m?.[1]) {
    try {
      const parsed = JSON.parse(m[1]) as WeeklyAccountMetaPayload;
      if (parsed && typeof parsed === 'object') {
        markerMeta = parsed;
      }
    } catch {
      // Ignore malformed marker
    }
    accountLabel = rawStr.replace(WEEKLY_META_REGEX, '').trim();
  }

  const columnMeta =
    rawMetaColumn &&
    typeof rawMetaColumn === 'object' &&
    !Array.isArray(rawMetaColumn) &&
    Object.keys(rawMetaColumn as Record<string, unknown>).length > 0
      ? (rawMetaColumn as WeeklyAccountMetaPayload)
      : null;

  return {
    accountLabel,
    meta: columnMeta ?? markerMeta,
  };
}
