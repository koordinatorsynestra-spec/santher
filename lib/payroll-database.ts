// ============================================================================
// SANTHER — STUDIO PAYROLL, ALLOWANCES, FIXED EXPENSES & SHU DATABASE
// Pure TypeScript · Zero React/Next/Supabase runtime imports · Shared across
// Payroll Database Tab, Financial Forecasting Sync, API Route & Vitest.
// ============================================================================

import {
  formatFFCategoryTitle,
  generateFFItemUuid,
  normalizeGroupItemsOrder,
  slugifyFFCategoryId,
  stripFFCategoryPrefix,
  type FFExpenseGroupLike,
  type FFExpenseItemLike,
} from './ff-utils';
import { isHrPendampingRole } from './hr-roster-utils';
import { toServerSafeDeterministicUuid } from './persistence-audit-utils';
import { normalizeStudioSlug, normalizeStudioSlugList } from './rbac-scope';

export type PayrollMemberStatus =
  | 'Karyawan'
  | 'Magang Kerja'
  | 'Magang Sekolah'
  | 'Pendamping'
  | string;

export interface PayrollMemberRow {
  id: string;
  name: string;
  gender: 'L' | 'P' | '' | string;
  status: PayrollMemberStatus;
  role: string;
  address: string;
  email: string;
  phone: string;
  bankAccount: string;
  bankHolder: string;
  joinDate: string;
  birthDate: string;
  baseSalaryIdr: number;
  bonusIdr: number;
  commissionIdr: number;
  overtimeIdr: number;
  allowanceKosIdr: number;
  allowanceLunchIdr: number;
  allowanceCommIdr: number;
  allowanceTransportIdr: number;
  allowanceHealthIdr: number;
  allowanceRiceIdr: number;
  manualShuIdr: number;
  signatureUrl: string | null;
  isActive: boolean;
}

export interface PayrollFixedExpenseRow {
  id: string;
  category: string;
  label: string;
  dueDate?: string;
  bankAccount?: string;
  bankHolder?: string;
  qty: number;
  unitPriceIdr: number;
}

export interface PayrollShuShareRow {
  id: string;
  name: string;
  percentage: number;
  bankAccount: string;
}

export interface StudioPayrollDatabase {
  studioId: string;
  studioName: string;
  studioNiche: string;
  studioAddress: string;
  studioCity: string;
  koordinatorName: string;
  koordinatorTitle: string;
  koordinatorSignatureUrl: string | null;
  financePicName: string;
  financePicTitle: string;
  financePicSignatureUrl: string | null;
  members: PayrollMemberRow[];
  fixedExpenses: PayrollFixedExpenseRow[];
  shuPoolIdr: number;
  shuShares: PayrollShuShareRow[];
}

export interface ComputedShuShareRow extends PayrollShuShareRow {
  amountIdr: number;
}

export interface ShuDistributionSummary {
  shuPoolIdr: number;
  rows: ComputedShuShareRow[];
  totalPercentage: number;
  totalAmountIdr: number;
  isExact100: boolean;
}

export interface PayrollGeneratedFFExpenseRow {
  id: string;
  category: string;
  subgroup: string | null;
  label: string;
  idrAmount: number;
  isPaid: false;
  sortOrder: number;
  subgroupOrder: number;
  syncSource?: 'payroll_db';
  syncKey?: string;
}

export interface PayrollFFBuildSummary {
  timIntiCount: number;
  pendampingCount: number;
  shuRowCount: number;
  shuPoolIdr: number;
  fixedExpenseCount: number;
  totalRowCount: number;
  totalIdr: number;
}

export interface PayrollFFBuildResult {
  rows: PayrollGeneratedFFExpenseRow[];
  groups: FFExpenseGroupLike[];
  summary: PayrollFFBuildSummary;
}

export interface PayrollDatabaseViewerLike {
  tier?: number | null;
  isCustomTier?: number | null;
  studio_ids?: readonly string[] | null;
  allowedStudios?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  financeStudios?: readonly string[] | null;
}

export const SEEDED_PAYROLL_STUDIO_KEYS = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

export const DEFAULT_SIGNATURE_PATHS: readonly {
  slug: string;
  name: string;
  publicPath: string;
}[] = [] as const;

function normalizePersonSignatureKey(raw: string | null | undefined): string {
  return (raw ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SIGNATURE_BY_NORMALIZED_NAME = new Map<string, string>();
const SIGNATURE_ALIAS_MAP: Record<string, string> = {};

/**
 * Resolves any optional local signature asset path if registered; returns `null`
 * by default so custom uploaded/drawn signatures are used cleanly.
 */
export function resolveDefaultSignatureUrl(
  personName: string | null | undefined
): string | null {
  const norm = normalizePersonSignatureKey(personName);
  if (!norm) return null;

  const exact = SIGNATURE_BY_NORMALIZED_NAME.get(norm);
  if (exact) return exact;

  if (norm in SIGNATURE_ALIAS_MAP) {
    return SIGNATURE_ALIAS_MAP[norm];
  }
  return null;
}

/**
 * Preserves existing custom uploaded/drawn signatures or falls back to
 * `resolveDefaultSignatureUrl` if configured.
 */
export function applyDefaultSignaturesToDatabase(
  db: StudioPayrollDatabase
): StudioPayrollDatabase {
  return {
    ...db,
    koordinatorSignatureUrl:
      db.koordinatorSignatureUrl ||
      resolveDefaultSignatureUrl(db.koordinatorName),
    financePicSignatureUrl:
      db.financePicSignatureUrl ||
      resolveDefaultSignatureUrl(db.financePicName),
    members: (db.members ?? []).map((m) => ({
      ...m,
      signatureUrl: m.signatureUrl || resolveDefaultSignatureUrl(m.name),
    })),
  };
}

/**
 * Resolves the SHU amount for a member strictly from Tabel 3 — Kalkulator SHU
 * (`computeShuDistribution(db.shuPoolIdr, db.shuShares)` when `db.shuPoolIdr > 0`).
 * Never reads legacy `member.manualShuIdr` so SHU is never double-counted.
 */
export function findMemberMatchingShuAmountIdr(
  db: StudioPayrollDatabase | null | undefined,
  member: PayrollMemberRow
): number {
  if (!db || safeMoney(db.shuPoolIdr) <= 0 || !db.shuShares?.length) return 0;

  const memberNorm = normalizePersonSignatureKey(member.name);
  if (!memberNorm) return 0;
  const memberTokens = memberNorm.split(' ').filter((t) => t.length >= 2);
  const dist = computeShuDistribution(db.shuPoolIdr, db.shuShares);

  const matched = dist.rows.find((row) => {
    const rowNorm = normalizePersonSignatureKey(row.name);
    if (!rowNorm) return false;
    if (rowNorm === memberNorm) return true;
    if (personsMatchHr(member.name, member.email, row.name, '')) return true;
    const rowTokens = rowNorm.split(' ').filter((t) => t.length >= 2);
    if (rowTokens.length >= 2 && memberTokens.length >= 2) {
      return rowTokens.slice(0, 2).every((t) => memberTokens.includes(t));
    }
    return (
      rowNorm.includes(memberNorm) ||
      (rowNorm.length >= 4 && memberNorm.includes(rowNorm))
    );
  });

  return matched ? matched.amountIdr : 0;
}

const INDONESIAN_MONTHS = [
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

/**
 * Formats today's date in Asia/Jakarta (WIB) as `"28 November 2026"` for the slip footer.
 */
export function formatTodayIndonesianWibDate(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const day = wib.getUTCDate();
  const monthName = INDONESIAN_MONTHS[wib.getUTCMonth()] ?? 'November';
  const year = wib.getUTCFullYear();
  return `${day} ${monthName} ${year}`;
}

const DISPLAY_NAME_BY_KEY: Record<string, string> = {
  synestra: 'SYNESTRA STUDIO',
  imajiro: 'IMAJIRO STUDIO',
  clove: 'CLOVE STUDIO',
  graviora: 'GRAVIORA PROJECT',
};

/**
 * Live HR authoritative Koordinator, Finance PIC, and slip city defaults for all 4 Santer units.
 * Used as fallback when a unit is unseeded or when live HR user lookup returns no dedicated Koordinator.
 */
export const STUDIO_HR_DEFAULTS: Record<
  string,
  { koordinatorName: string; financePicName: string; studioCity: string }
> = {
  synestra: {
    koordinatorName: 'Aqila Nofal Aflakhi',
    financePicName: '',
    studioCity: 'Magelang',
  },
  imajiro: {
    koordinatorName: 'Dewansyah Putra',
    financePicName: '',
    studioCity: 'Magelang',
  },
  clove: {
    koordinatorName: 'Ibnu Maulana',
    financePicName: '',
    studioCity: 'Magelang',
  },
  graviora: {
    koordinatorName: 'Fendi Ardha',
    financePicName: '',
    studioCity: 'Magelang',
  },
};

function safeMoney(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function safePct(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 1000) / 1000;
}

function safeQty(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Resolves any Santer unit identifier (`'Synestra'`, `'synestra'`, `'Graviora'`, etc.)
 * to its canonical lowercase storage studio key.
 */
export function normalizePayrollStudioKey(rawStudioId: string): string {
  return normalizeStudioSlug(rawStudioId);
}

function deepCloneDatabase(db: StudioPayrollDatabase): StudioPayrollDatabase {
  return {
    ...db,
    members: (db.members ?? []).map((m) => ({ ...m })),
    fixedExpenses: (db.fixedExpenses ?? []).map((fe) => ({
      ...fe,
      dueDate: fe.dueDate ?? '',
      bankAccount: fe.bankAccount ?? '',
      bankHolder: fe.bankHolder ?? '',
    })),
    shuShares: (db.shuShares ?? []).map((s) => ({ ...s })),
  };
}

/**
 * Returns a clean editable empty payroll template for any Santer unit when no
 * database row exists yet (zero stale seed leaks).
 */
export function getDefaultStudioPayrollDatabase(
  studioId: string
): StudioPayrollDatabase {
  const key = normalizePayrollStudioKey(studioId);
  const fallbackName =
    DISPLAY_NAME_BY_KEY[key] ??
    `${(studioId || 'STUDIO').trim().toUpperCase()}`;
  const hrDefaults = STUDIO_HR_DEFAULTS[key];

  return applyDefaultSignaturesToDatabase({
    studioId: key || 'synestra',
    studioName: fallbackName,
    studioNiche: 'Santher Creative Unit',
    studioAddress: '',
    studioCity: hrDefaults?.studioCity ?? 'Magelang',
    koordinatorName: hrDefaults?.koordinatorName ?? '',
    koordinatorTitle: 'Koordinator Studio',
    koordinatorSignatureUrl: null,
    financePicName: hrDefaults?.financePicName ?? '',
    financePicTitle: 'Tim Keuangan',
    financePicSignatureUrl: null,
    members: [],
    fixedExpenses: [],
    shuPoolIdr: 0,
    shuShares: [],
  });
}

export interface HrPayrollUserInput {
  id: string;
  full_name: string;
  email?: string | null;
  role_label?: string | null;
  division?: string | null;
  tier?: number | null;
  studio_ids?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
  is_active?: boolean | null;
  hr_meta?: Record<string, unknown> | null;
}

export interface HrPayrollTalentInput {
  id: string;
  full_name: string;
  role_label?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  hr_meta?: Record<string, unknown> | null;
}

export interface HrContactFields {
  phone: string;
  bankAccount: string;
  bankHolder: string;
  address: string;
  gender: string;
  joinDate: string;
  birthDate: string;
  status: string;
}

const HR_SYNCABLE_STATUSES = ['Karyawan', 'Magang Kerja', 'Magang Sekolah'] as const;

function normalizeHrGender(raw: string): string {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low === 'l' || low.startsWith('laki') || low === 'pria' || low === 'male') return 'L';
  if (low === 'p' || low.startsWith('perempuan') || low === 'wanita' || low === 'female') return 'P';
  return '';
}

function normalizeHrDate(raw: string, opts: { rejectFuture?: boolean } = {}): string {
  const clean = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  const t = Date.parse(`${clean}T00:00:00Z`);
  if (!Number.isFinite(t)) return '';
  if (opts.rejectFuture && t > Date.now()) return '';
  return clean;
}

function normalizeHrStatus(raw: string): string {
  const clean = raw.trim().toLowerCase();
  return HR_SYNCABLE_STATUSES.find((s) => s.toLowerCase() === clean) ?? '';
}

function firstNonEmptyMetaString(
  meta: Record<string, unknown> | null | undefined,
  keys: readonly string[]
): string {
  if (!meta || typeof meta !== 'object') return '';
  for (const key of keys) {
    const v = meta[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}

/**
 * Extracts personal contact & bank fields from HR `hr_meta`
 * (users / studio_talents). Empty strings mean "HR has no value".
 */
export function extractHrContactFields(
  meta: Record<string, unknown> | null | undefined
): HrContactFields {
  return {
    phone: firstNonEmptyMetaString(meta, ['whatsapp', 'phone']),
    bankAccount: firstNonEmptyMetaString(meta, ['bank_account', 'bankAccountNumber']),
    bankHolder: firstNonEmptyMetaString(meta, ['bank_holder']),
    address: firstNonEmptyMetaString(meta, ['address']),
    gender: normalizeHrGender(firstNonEmptyMetaString(meta, ['gender'])),
    joinDate: normalizeHrDate(firstNonEmptyMetaString(meta, ['join_date', 'joinDate'])),
    birthDate: normalizeHrDate(firstNonEmptyMetaString(meta, ['birth_date', 'birthDate']), {
      rejectFuture: true,
    }),
    status: normalizeHrStatus(firstNonEmptyMetaString(meta, ['employment_status'])),
  };
}

/**
 * HR (Data Diri) is the source of truth for the personal columns that exist in
 * both HR and Database Gaji: WhatsApp, rekening, atas nama, alamat, L/P,
 * tanggal masuk, tanggal lahir and status kepegawaian.
 * - Non-empty HR values replace payroll values; empty HR values never clear payroll.
 * - Bank holder differing only by letter case is kept as-is.
 * - Future birth dates in HR are ignored (input error).
 * - `Pendamping` status is studio-specific and never overwritten by HR.
 */
export function applyHrContactFields<
  T extends {
    phone: string;
    bankAccount: string;
    bankHolder: string;
    address: string;
    gender: string;
    joinDate: string;
    birthDate: string;
    status: string;
  },
>(member: T, meta: Record<string, unknown> | null | undefined): T {
  const hr = extractHrContactFields(meta);
  const holderSame =
    hr.bankHolder.toLowerCase() === (member.bankHolder ?? '').trim().toLowerCase();
  return {
    ...member,
    phone: hr.phone || member.phone,
    bankAccount: hr.bankAccount || member.bankAccount,
    bankHolder: hr.bankHolder && !holderSame ? hr.bankHolder : member.bankHolder,
    address: hr.address || member.address,
    gender: hr.gender || member.gender,
    joinDate: hr.joinDate || member.joinDate,
    birthDate: hr.birthDate || member.birthDate,
    status:
      hr.status && !isPendampingStatus(member.status) ? hr.status : member.status,
  };
}

function personsMatchHr(
  aName: string | null | undefined,
  aEmail: string | null | undefined,
  bName: string | null | undefined,
  bEmail: string | null | undefined
): boolean {
  const emailA = (aEmail ?? '').trim().toLowerCase();
  const emailB = (bEmail ?? '').trim().toLowerCase();
  if (emailA && emailB && emailA === emailB) return true;

  const normA = normalizePersonSignatureKey(aName);
  const normB = normalizePersonSignatureKey(bName);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const sigA = resolveDefaultSignatureUrl(aName);
  const sigB = resolveDefaultSignatureUrl(bName);
  if (sigA && sigB && sigA === sigB) return true;

  const tokA = normA.split(' ').filter((t) => t.length >= 2);
  const tokB = normB.split(' ').filter((t) => t.length >= 2);
  if (tokA.length === 0 || tokB.length === 0) return false;

  if (tokA.length >= 2 && tokB.length >= 2) {
    if (
      tokA[0] === tokB[0] &&
      tokA[tokA.length - 1] === tokB[tokB.length - 1]
    ) {
      return true;
    }
    const shorter = tokA.length <= tokB.length ? tokA : tokB;
    const longer = tokA.length <= tokB.length ? tokB : tokA;
    if (shorter.every((t) => longer.includes(t))) {
      return true;
    }
  }
  return false;
}

function isKoordinatorRoleLabel(roleLabel: string | null | undefined): boolean {
  const low = (roleLabel ?? '').trim().toLowerCase();
  if (!low) return false;
  if (
    low.includes('pendamping') ||
    low.includes('advisor') ||
    low.includes('mentor') ||
    low.includes('second line') ||
    low.includes('secondline')
  ) {
    return false;
  }
  return (
    low.includes('koordinator') ||
    low.includes('koor') ||
    low.includes('studio lead') ||
    low.includes('kepala unit')
  );
}

/**
 * Cleans the Administrasi Studio Koordinator name. Returns '' when blank, a
 * placeholder, or Graviora's legacy `'Bahar Sukoco'` (official: Fendi Ardha via HR).
 */
export function resolveAdminStudioCoordinatorName(
  studioKey: string,
  rawName: string | null | undefined
): string {
  const clean = (rawName ?? '').replace(/\s+/g, ' ').trim();
  if (!clean || clean === '-') return '';
  const low = clean.toLowerCase();
  if (
    normalizePayrollStudioKey(studioKey) === 'graviora' &&
    (low === 'bahar' || low === 'bahar sukoco')
  ) {
    return '';
  }
  return clean;
}

function isCustomDataSignature(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().startsWith('data:');
}

/**
 * Pure HR reconciliation for Studio Payroll Database:
 * - Derives authoritative Koordinator Studio & Tim Keuangan PIC from live HR (`public.users`)
 *   with `STUDIO_HR_DEFAULTS` fallback when HR rows are empty.
 * - Matches active HR staff & `studio_talents` into `db.members` by email or fuzzy/alias name:
 *   1) Preserves 100% of saved salaries, allowances, bank details, dates, and custom signatures.
 *   2) Updates role/email and Koordinator designation to match live HR.
 *   3) Appends missing active HR studio staff (Tier 3–4 or Koordinator) & talents with Rp 0 starter rows.
 *   4) Keeps all `Pendamping` rows intact (never deletes Pendamping).
 * - `studioCoordinatorName` (Administrasi Studio & Project, `public.studios.coordinator_name`)
 *   always wins as Koordinator Studio when non-empty, matching Executive Overview / Renstra.
 *   Graviora's legacy `'Bahar Sukoco'` value is ignored (official Koordinator: Fendi Ardha).
 */
export function reconcilePayrollDatabaseWithHr(
  db: StudioPayrollDatabase,
  hrStudioUsers: readonly HrPayrollUserInput[] = [],
  hrStudioTalents: readonly HrPayrollTalentInput[] = [],
  hrFinanceUsers: readonly HrPayrollUserInput[] = [],
  studioCoordinatorName: string | null = null
): StudioPayrollDatabase {
  const cloned = deepCloneDatabase(db);
  const studioKey = normalizePayrollStudioKey(cloned.studioId);
  const hrDefaults = STUDIO_HR_DEFAULTS[studioKey];

  const activeStudioUsers = (hrStudioUsers ?? []).filter(
    (u) => u && u.is_active !== false && Boolean((u.full_name ?? '').trim())
  );
  const activeTalents = (hrStudioTalents ?? []).filter(
    (t) => t && t.is_active !== false && Boolean((t.full_name ?? '').trim())
  );
  const activeFinanceUsers = (hrFinanceUsers ?? []).filter(
    (u) => u && u.is_active !== false && Boolean((u.full_name ?? '').trim())
  );

  // 1. Resolve live Koordinator Studio from HR (prioritize explicit Tier 3 Koordinator over Tier 2 supervisors)
  const explicitKoordinators = activeStudioUsers
    .filter((u) => isKoordinatorRoleLabel(u.role_label))
    .sort((a, b) => {
      const tierA = Number(a.tier ?? 4);
      const tierB = Number(b.tier ?? 4);
      // Prefer Tier 3 studio Koordinator first, then Tier 2, then others
      const rank = (t: number) => (t === 3 ? 0 : t === 2 ? 1 : t === 1 ? 3 : 2);
      return rank(tierA) - rank(tierB);
    });

  const nonPendampingExplicitKoordinators = explicitKoordinators.filter((u) => {
    const existingRow = cloned.members.find((m) =>
      personsMatchHr(m.name, m.email, u.full_name, u.email)
    );
    return !existingRow || !isPendampingStatus(existingRow.status);
  });

  // 0. Administrasi Studio & Project (public.studios.coordinator_name) — Priority #1
  const adminKoordinatorName = resolveAdminStudioCoordinatorName(
    studioKey,
    studioCoordinatorName
  );
  const adminKoordinatorUser = adminKoordinatorName
    ? activeStudioUsers.find((u) =>
        personsMatchHr(u.full_name, u.email, adminKoordinatorName, '')
      ) ?? null
    : null;

  const hrKoordinatorUser = adminKoordinatorName
    ? adminKoordinatorUser
    : nonPendampingExplicitKoordinators[0] ??
    explicitKoordinators[0] ??
    activeStudioUsers.find((u) => {
      const tier = Number(u.tier ?? 4);
      if (tier !== 3) return false;
      const roleLow = (u.role_label ?? '').toLowerCase();
      return (
        !roleLow.includes('second') &&
        !roleLow.includes('pendamping') &&
        !roleLow.includes('advisor') &&
        !roleLow.includes('admin')
      );
    }) ??
    null;

  const prevKoordinatorName = cloned.koordinatorName;
  const nextKoordinatorName =
    hrKoordinatorUser?.full_name.trim() ||
    adminKoordinatorName ||
    cloned.koordinatorName.trim() ||
    hrDefaults?.koordinatorName ||
    '';

  const sameKoordinator = personsMatchHr(
    prevKoordinatorName,
    '',
    nextKoordinatorName,
    hrKoordinatorUser?.email
  );
  const nextKoordinatorSigUrl =
    sameKoordinator && isCustomDataSignature(cloned.koordinatorSignatureUrl)
      ? cloned.koordinatorSignatureUrl
      : resolveDefaultSignatureUrl(nextKoordinatorName) ??
        (sameKoordinator ? cloned.koordinatorSignatureUrl : null);

  // 2. Resolve live Finance PIC from HR (prefer dedicated Finance PIC over Tier 1 global super admin)
  const dedicatedFinancePics = activeFinanceUsers
    .filter((u) => Number(u.tier ?? 4) > 1)
    .sort((a, b) => {
      const score = (u: HrPayrollUserInput) => {
        const r = (u.role_label ?? '').toLowerCase();
        const d = (u.division ?? '').toLowerCase();
        if (r.includes('keuangan') || r.includes('finance') || d.includes('finance') || d.includes('keuangan')) {
          return 0;
        }
        if ((u.studio_ids ?? []).length === 0) return 1;
        return 2;
      };
      return score(a) - score(b);
    });

  const hrFinancePicUser = dedicatedFinancePics[0] ?? null;
  const prevFinancePicName = cloned.financePicName;
  const nextFinancePicName =
    hrFinancePicUser?.full_name.trim() ||
    cloned.financePicName.trim() ||
    hrDefaults?.financePicName ||
    '';

  const sameFinancePic = personsMatchHr(
    prevFinancePicName,
    '',
    nextFinancePicName,
    hrFinancePicUser?.email
  );
  const nextFinancePicSigUrl =
    sameFinancePic && isCustomDataSignature(cloned.financePicSignatureUrl)
      ? cloned.financePicSignatureUrl
      : resolveDefaultSignatureUrl(nextFinancePicName) ??
        (sameFinancePic ? cloned.financePicSignatureUrl : null);

  // 3. Reconcile members list (preserve ALL saved money/bank/dates/signatures & ALL Pendamping rows)
  const matchedUserIds = new Set<string>();
  const matchedTalentIds = new Set<string>();

  const reconciledMembers: PayrollMemberRow[] = cloned.members.map((member) => {
    const matchedUser = activeStudioUsers.find((u) =>
      personsMatchHr(member.name, member.email, u.full_name, u.email)
    );
    const matchedTalent = !matchedUser
      ? activeTalents.find((t) =>
          personsMatchHr(member.name, member.email, t.full_name, t.email)
        )
      : undefined;

    if (matchedUser) matchedUserIds.add(matchedUser.id);
    if (matchedTalent) matchedTalentIds.add(matchedTalent.id);

    const isThisLiveKoordinator =
      Boolean(nextKoordinatorName) &&
      personsMatchHr(
        member.name,
        member.email,
        nextKoordinatorName,
        hrKoordinatorUser?.email
      );

    // Keep Pendamping rows intact (unless they are specifically the studio's live Koordinator)
    const hrMeta = matchedUser?.hr_meta ?? matchedTalent?.hr_meta ?? null;

    if (isPendampingStatus(member.status)) {
      return applyHrContactFields(
        {
          ...member,
          email: member.email || matchedUser?.email?.trim() || '',
          signatureUrl:
            member.signatureUrl || resolveDefaultSignatureUrl(member.name),
        },
        hrMeta
      );
    }

    let nextRole = member.role;
    if (isThisLiveKoordinator) {
      nextRole = 'Koordinator';
    } else if (matchedUser?.role_label?.trim()) {
      const hrRole = matchedUser.role_label.trim();
      // Do not overwrite another person's role with 'Koordinator' if someone else is live Koordinator
      if (!isKoordinatorRoleLabel(hrRole)) {
        nextRole = hrRole;
      } else if (isKoordinatorRoleLabel(member.role) && nextKoordinatorName) {
        nextRole = 'Second Line';
      }
    } else if (
      isKoordinatorRoleLabel(member.role) &&
      Boolean(nextKoordinatorName) &&
      !isThisLiveKoordinator
    ) {
      nextRole = 'Tim Studio';
    } else if (!nextRole && matchedTalent?.role_label?.trim()) {
      nextRole = matchedTalent.role_label.trim();
    }

    return applyHrContactFields(
      {
        ...member,
        role: nextRole,
        email:
          matchedUser?.email?.trim() ||
          matchedTalent?.email?.trim() ||
          member.email,
        signatureUrl:
          member.signatureUrl || resolveDefaultSignatureUrl(member.name),
      },
      hrMeta
    );
  });

  // 4. Append missing active HR staff (Tier 3-4 or explicitly assigned Koordinator; skip Tier 1 CEO, supervisor-only Tier 2, & Pendamping roles)
  let appendCounter = reconciledMembers.length + 1;
  for (const user of activeStudioUsers) {
    if (matchedUserIds.has(user.id)) continue;
    if (isHrPendampingRole(user.role_label, user.division)) continue;
    const tier = Number(user.tier ?? 4);
    const isLiveKoor =
      hrKoordinatorUser?.id === user.id ||
      (Boolean(nextKoordinatorName) &&
        personsMatchHr(user.full_name, user.email, nextKoordinatorName, ''));
    if (tier === 1) continue;
    if (tier === 2 && !isLiveKoor) continue;

    const cleanName = user.full_name.trim();
    if (
      reconciledMembers.some((m) =>
        personsMatchHr(m.name, m.email, cleanName, user.email)
      )
    ) {
      continue;
    }

    reconciledMembers.push(
      applyHrContactFields(
        {
          id: `${studioKey}-hr-${user.id || appendCounter++}`,
          name: cleanName,
          gender: '',
          status: 'Karyawan',
          role: isLiveKoor
          ? 'Koordinator'
          : user.role_label?.trim() || user.division?.trim() || 'Tim Studio',
          address: '',
          email: user.email?.trim() || '',
          phone: '',
          bankAccount: '',
          bankHolder: cleanName,
          joinDate: '',
          birthDate: '',
          baseSalaryIdr: 0,
          bonusIdr: 0,
          commissionIdr: 0,
          overtimeIdr: 0,
          allowanceKosIdr: 0,
          allowanceLunchIdr: 0,
          allowanceCommIdr: 0,
          allowanceTransportIdr: 0,
          allowanceHealthIdr: 0,
          allowanceRiceIdr: 0,
          manualShuIdr: 0,
          signatureUrl: resolveDefaultSignatureUrl(cleanName),
          isActive: true,
        },
        user.hr_meta
      )
    );
  }

  // 5. Append missing active HR studio talents
  for (const talent of activeTalents) {
    if (matchedTalentIds.has(talent.id)) continue;
    if (isHrPendampingRole(talent.role_label, undefined)) continue;
    const cleanName = talent.full_name.trim();
    if (
      reconciledMembers.some((m) =>
        personsMatchHr(m.name, m.email, cleanName, talent.email)
      )
    ) {
      continue;
    }

    reconciledMembers.push(
      applyHrContactFields(
        {
          id: `${studioKey}-talent-${talent.id || appendCounter++}`,
          name: cleanName,
          gender: '',
          status: 'Karyawan',
          role: talent.role_label?.trim() || 'Artist / Talent',
          address: '',
          email: talent.email?.trim() || '',
          phone: '',
          bankAccount: '',
          bankHolder: cleanName,
          joinDate: '',
          birthDate: '',
          baseSalaryIdr: 0,
          bonusIdr: 0,
          commissionIdr: 0,
          overtimeIdr: 0,
          allowanceKosIdr: 0,
          allowanceLunchIdr: 0,
          allowanceCommIdr: 0,
          allowanceTransportIdr: 0,
          allowanceHealthIdr: 0,
          allowanceRiceIdr: 0,
          manualShuIdr: 0,
          signatureUrl: resolveDefaultSignatureUrl(cleanName),
          isActive: true,
        },
        talent.hr_meta
      )
    );
  }

  return applyDefaultSignaturesToDatabase({
    ...cloned,
    studioCity: cloned.studioCity || hrDefaults?.studioCity || 'Magelang',
    koordinatorName: nextKoordinatorName,
    koordinatorSignatureUrl:
      nextKoordinatorSigUrl ||
      // Fallback: reuse the Koordinator's own saved member signature (e.g. after a Koordinator change)
      reconciledMembers.find(
        (m) =>
          Boolean(nextKoordinatorName) &&
          personsMatchHr(m.name, m.email, nextKoordinatorName, hrKoordinatorUser?.email) &&
          Boolean(m.signatureUrl)
      )?.signatureUrl ||
      null,
    financePicName: nextFinancePicName,
    financePicSignatureUrl: nextFinancePicSigUrl,
    members: reconciledMembers,
  });
}

/**
 * Normalizes and sanitizes any raw persisted JSON payload into a valid `StudioPayrollDatabase`.
 */
export function sanitizeStudioPayrollDatabase(
  raw: unknown,
  fallbackStudioId: string
): StudioPayrollDatabase {
  const fallback = getDefaultStudioPayrollDatabase(fallbackStudioId);
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const members: PayrollMemberRow[] = Array.isArray(obj.members)
    ? obj.members.map((item, idx) => {
        const m = (item ?? {}) as Record<string, unknown>;
        return {
          id:
            typeof m.id === 'string' && m.id.trim()
              ? m.id.trim()
              : `${fallback.studioId}-m-${idx + 1}`,
          name: typeof m.name === 'string' ? m.name : '',
          gender: typeof m.gender === 'string' ? m.gender : '',
          status:
            typeof m.status === 'string' && m.status.trim()
              ? m.status.trim()
              : 'Karyawan',
          role: typeof m.role === 'string' ? m.role : '',
          address: typeof m.address === 'string' ? m.address : '',
          email: typeof m.email === 'string' ? m.email : '',
          phone: typeof m.phone === 'string' ? m.phone : '',
          bankAccount: typeof m.bankAccount === 'string' ? m.bankAccount : '',
          bankHolder: typeof m.bankHolder === 'string' ? m.bankHolder : '',
          joinDate: typeof m.joinDate === 'string' ? m.joinDate : '',
          birthDate: typeof m.birthDate === 'string' ? m.birthDate : '',
          baseSalaryIdr: safeMoney(m.baseSalaryIdr),
          bonusIdr: safeMoney(m.bonusIdr),
          commissionIdr: safeMoney(m.commissionIdr),
          overtimeIdr: safeMoney(m.overtimeIdr),
          allowanceKosIdr: safeMoney(m.allowanceKosIdr),
          allowanceLunchIdr: safeMoney(m.allowanceLunchIdr),
          allowanceCommIdr: safeMoney(m.allowanceCommIdr),
          allowanceTransportIdr: safeMoney(m.allowanceTransportIdr),
          allowanceHealthIdr: safeMoney(m.allowanceHealthIdr),
          allowanceRiceIdr: safeMoney(m.allowanceRiceIdr),
          manualShuIdr: safeMoney(m.manualShuIdr),
          signatureUrl:
            typeof m.signatureUrl === 'string' && m.signatureUrl.trim()
              ? m.signatureUrl.trim()
              : null,
          isActive: m.isActive !== false,
        };
      })
    : fallback.members;

  const fixedExpenses: PayrollFixedExpenseRow[] = Array.isArray(
    obj.fixedExpenses
  )
    ? obj.fixedExpenses.map((item, idx) => {
        const fe = (item ?? {}) as Record<string, unknown>;
        return {
          id:
            typeof fe.id === 'string' && fe.id.trim()
              ? fe.id.trim()
              : `${fallback.studioId}-fe-${idx + 1}`,
          category:
            typeof fe.category === 'string' && fe.category.trim()
              ? fe.category.trim()
              : 'Support System',
          label: typeof fe.label === 'string' ? fe.label : '',
          dueDate: typeof fe.dueDate === 'string' ? fe.dueDate : '',
          bankAccount: typeof fe.bankAccount === 'string' ? fe.bankAccount : '',
          bankHolder: typeof fe.bankHolder === 'string' ? fe.bankHolder : '',
          qty: safeQty(fe.qty ?? 1),
          unitPriceIdr: safeMoney(fe.unitPriceIdr),
        };
      })
    : fallback.fixedExpenses;

  const shuShares: PayrollShuShareRow[] = Array.isArray(obj.shuShares)
    ? obj.shuShares.map((item, idx) => {
        const s = (item ?? {}) as Record<string, unknown>;
        return {
          id:
            typeof s.id === 'string' && s.id.trim()
              ? s.id.trim()
              : `${fallback.studioId}-shu-${idx + 1}`,
          name: typeof s.name === 'string' ? s.name : '',
          percentage: safePct(s.percentage),
          bankAccount: typeof s.bankAccount === 'string' ? s.bankAccount : '',
        };
      })
    : fallback.shuShares;

  return applyDefaultSignaturesToDatabase({
    studioId: normalizePayrollStudioKey(
      typeof obj.studioId === 'string' && obj.studioId.trim()
        ? obj.studioId
        : fallback.studioId
    ),
    studioName:
      typeof obj.studioName === 'string' ? obj.studioName : fallback.studioName,
    studioNiche:
      typeof obj.studioNiche === 'string'
        ? obj.studioNiche
        : fallback.studioNiche,
    studioAddress:
      typeof obj.studioAddress === 'string'
        ? obj.studioAddress
        : fallback.studioAddress,
    studioCity:
      typeof obj.studioCity === 'string' ? obj.studioCity : fallback.studioCity,
    koordinatorName:
      typeof obj.koordinatorName === 'string'
        ? obj.koordinatorName
        : fallback.koordinatorName,
    koordinatorTitle:
      typeof obj.koordinatorTitle === 'string'
        ? obj.koordinatorTitle
        : fallback.koordinatorTitle,
    koordinatorSignatureUrl:
      typeof obj.koordinatorSignatureUrl === 'string' &&
      obj.koordinatorSignatureUrl.trim()
        ? obj.koordinatorSignatureUrl.trim()
        : null,
    financePicName:
      typeof obj.financePicName === 'string'
        ? obj.financePicName
        : fallback.financePicName,
    financePicTitle:
      typeof obj.financePicTitle === 'string'
        ? obj.financePicTitle
        : fallback.financePicTitle,
    financePicSignatureUrl:
      typeof obj.financePicSignatureUrl === 'string' &&
      obj.financePicSignatureUrl.trim()
        ? obj.financePicSignatureUrl.trim()
        : null,
    members,
    fixedExpenses,
    shuPoolIdr: safeMoney(obj.shuPoolIdr),
    shuShares,
  });
}

function computeCompletedYears(
  isoDate: string | null | undefined,
  referenceDate: Date = new Date()
): string {
  const clean = (isoDate ?? '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '-';

  const startYear = Number(match[1]);
  const startMonth = Number(match[2]);
  const startDay = Number(match[3]);
  if (
    !Number.isFinite(startYear) ||
    startMonth < 1 ||
    startMonth > 12 ||
    startDay < 1 ||
    startDay > 31
  ) {
    return '-';
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();

  let years = refYear - startYear;
  if (refMonth < startMonth || (refMonth === startMonth && refDay < startDay)) {
    years -= 1;
  }
  if (years < 0) return '-';
  return String(years);
}

/**
 * Replaces Excel `=DATEDIF(joinDate, TODAY(), "y")`. Returns `'-'` cleanly when blank/invalid.
 */
export function computeCareerYears(
  joinDate: string | null | undefined,
  referenceDate: Date = new Date()
): string {
  return computeCompletedYears(joinDate, referenceDate);
}

/**
 * Replaces Excel `=DATEDIF(birthDate, TODAY(), "y")`. Returns `'-'` cleanly when blank/invalid.
 */
export function computeAgeYears(
  birthDate: string | null | undefined,
  referenceDate: Date = new Date()
): string {
  return computeCompletedYears(birthDate, referenceDate);
}

/**
 * Returns `'Uang Saku'` if status matches `/magang/i`, otherwise `'Gaji Pokok'`.
 */
export function resolveSalaryBaseLabel(
  status: string | null | undefined
): 'Uang Saku' | 'Gaji Pokok' {
  return /magang/i.test(status ?? '') ? 'Uang Saku' : 'Gaji Pokok';
}

export function isPendampingStatus(status: string | null | undefined): boolean {
  return (status ?? '').trim().toLowerCase() === 'pendamping';
}

/**
 * Sums all 10 Tabel 1 payroll & allowance columns for a single member row.
 * Strictly ignores any legacy `manualShuIdr` field (SHU lives exclusively in Tabel 3).
 */
export function computeMemberTotalIdr(member: PayrollMemberRow): number {
  return (
    safeMoney(member.baseSalaryIdr) +
    safeMoney(member.bonusIdr) +
    safeMoney(member.commissionIdr) +
    safeMoney(member.overtimeIdr) +
    safeMoney(member.allowanceKosIdr) +
    safeMoney(member.allowanceLunchIdr) +
    safeMoney(member.allowanceCommIdr) +
    safeMoney(member.allowanceTransportIdr) +
    safeMoney(member.allowanceHealthIdr) +
    safeMoney(member.allowanceRiceIdr)
  );
}

export function computeFixedExpenseRowTotalIdr(
  row: PayrollFixedExpenseRow
): number {
  return Math.round(safeQty(row.qty) * safeMoney(row.unitPriceIdr));
}

/**
 * Computes Pool SHU × % distribution per recipient plus live percentage & rupiah totals.
 */
export function computeShuDistribution(
  shuPoolIdr: number,
  shuShares: readonly PayrollShuShareRow[]
): ShuDistributionSummary {
  const pool = safeMoney(shuPoolIdr);
  const rows: ComputedShuShareRow[] = (shuShares ?? []).map((share) => {
    const pct = safePct(share.percentage);
    return {
      ...share,
      percentage: pct,
      amountIdr: Math.round(pool * (pct / 100)),
    };
  });

  const totalPercentage =
    Math.round(rows.reduce((sum, r) => sum + r.percentage, 0) * 1000) / 1000;
  const totalAmountIdr = rows.reduce((sum, r) => sum + r.amountIdr, 0);

  return {
    shuPoolIdr: pool,
    rows,
    totalPercentage,
    totalAmountIdr,
    isExact100: Math.abs(totalPercentage - 100) < 0.001,
  };
}

function isSubscriptionFixedCategory(category: string | null | undefined): boolean {
  const low = (category ?? '').trim().toLowerCase();
  return low.includes('sub') || low.includes('langganan');
}

export type PayrollSyncBucket =
  | 'tim_inti'
  | 'pendamping'
  | 'shu'
  | 'support'
  | 'subscription';

function normalizeSyncToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function extractMemberTokenFromSubgroup(subGroup: string | null | undefined): string {
  const clean = (subGroup ?? '').trim();
  if (!clean) return '';
  // Subgroups generated by Payroll Sync follow "${name} — ${role}" (em-dash / en-dash / spaced hyphen)
  const parts = clean.split(/\s+[—–-]\s+/);
  return normalizeSyncToken(parts[0] || clean);
}

function normalizePayrollComponentToken(label: string | null | undefined): string {
  const token = normalizeSyncToken(label);
  if (
    token === 'gaji' ||
    token === 'gaji pokok' ||
    token === 'uang saku'
  ) {
    return '__base_salary__';
  }
  return token;
}

function stripLeadingPrefixToken(
  value: string | null | undefined,
  prefix: string
): string {
  const token = normalizeSyncToken(value);
  if (token.startsWith(prefix)) {
    return token.slice(prefix.length).trim();
  }
  return token;
}

function classifyPayrollBucket(title: string): PayrollSyncBucket | null {
  const clean = normalizeSyncToken(stripFFCategoryPrefix(title));
  if (!clean) return null;
  if (clean.includes('tim inti') || clean.includes('tim internal')) {
    return 'tim_inti';
  }
  if (clean.includes('pendamping') || clean.includes('mentor')) {
    // Only SHU category stays distinct as 'shu' when title starts with or focuses on SHU
    if (clean.includes('shu')) return 'shu';
    return 'pendamping';
  }
  if (clean === 'shu' || clean.startsWith('shu ')) {
    return 'shu';
  }
  if (clean.includes('support system')) {
    return 'support';
  }
  if (clean.includes('subscription') || clean.includes('langganan')) {
    return 'subscription';
  }
  return null;
}

function resolveSyncedItemId(
  periodKey: string | undefined,
  uniqueSyncKey: string
): string {
  const cleanPeriod = (periodKey ?? '').trim();
  if (cleanPeriod) {
    return toServerSafeDeterministicUuid(
      `ff-payroll::${cleanPeriod}::${uniqueSyncKey}`
    );
  }
  return generateFFItemUuid();
}

const STARTER_PLACEHOLDER_LABELS = new Set<string>([
  'fee pendamping / mentor',
  'shu pendamping / mentor',
  'support system / operasional',
  'subscription / langganan',
  'pengeluaran lainnya',
]);

function isUntouchedStarterPlaceholder(item: FFExpenseItemLike): boolean {
  if (item.syncSource === 'payroll_db') return false;
  if (item.is_paid || Math.round(Number(item.amount) || 0) !== 0) {
    return false;
  }
  const nameNorm = normalizeSyncToken(item.name);
  if (!nameNorm) return true;
  if (STARTER_PLACEHOLDER_LABELS.has(nameNorm)) return true;
  if (nameNorm === 'gaji' && !(item.subGroup ?? '').trim()) return true;
  return false;
}

/**
 * Converts a `StudioPayrollDatabase` into clean, grouped Financial Forecasting expense rows
 * and `FFExpenseGroupLike[]` (ALL `isPaid: false`, tagged with `syncSource: 'payroll_db'`
 * and canonical `syncKey` for idempotent re-sync):
 * 1. Tim Inti (`Karyawan`, `Magang Kerja`, `Magang Sekolah`): grouped per person
 *    (`subgroup: "${m.name} — ${m.role}"`) preserving Gaji Pokok/Uang Saku + Bonus + Komisi + Lembur + Tunjangan (0 SHU rows).
 * 2. Pendamping / Mentor (`status === 'Pendamping'`): strictly from Tabel 1 Pendamping (`baseSalaryIdr > 0`, 0 SHU rows).
 * 3. SHU: 100% strictly from Tabel 3 (`computeShuDistribution(db.shuPoolIdr, db.shuShares)` -> `label: "SHU ${s.name}"`).
 * 4. Support System: from Tabel 2 non-subscription rows (`qty * unitPriceIdr`).
 * 5. Subscription / Langganan: from Tabel 2 subscription rows (`qty * unitPriceIdr`).
 */
export function buildFFExpensesFromPayrollDatabase(
  db: StudioPayrollDatabase,
  options?: { periodKey?: string }
): PayrollFFBuildResult {
  const rows: PayrollGeneratedFFExpenseRow[] = [];
  const groups: FFExpenseGroupLike[] = [];
  const studioKey = normalizePayrollStudioKey(db.studioId || 'studio') || 'studio';
  const periodKey = options?.periodKey;
  const syncKeyCounts = new Map<string, number>();

  const claimSyncKey = (baseKey: string): string => {
    const prevCount = syncKeyCounts.get(baseKey) ?? 0;
    const nextCount = prevCount + 1;
    syncKeyCounts.set(baseKey, nextCount);
    return nextCount === 1 ? baseKey : `${baseKey}#${nextCount}`;
  };

  const activeMembers = (db.members ?? []).filter((m) => m.isActive !== false);
  const timIntiMembers = activeMembers.filter(
    (m) => !isPendampingStatus(m.status)
  );
  const pendampingMembers = activeMembers.filter((m) =>
    isPendampingStatus(m.status)
  );

  // 1. Tim Inti (Karyawan, Magang Kerja, Magang Sekolah — strictly 0 SHU rows here)
  const timIntiItems: FFExpenseItemLike[] = [];
  let timIntiWithRowsCount = 0;
  let sgOrder = 1;

  for (const member of timIntiMembers) {
    const cleanName = (member.name ?? '').trim();
    if (!cleanName) continue;
    const cleanRole = (member.role ?? '').trim();
    const subgroup = cleanRole ? `${cleanName} — ${cleanRole}` : cleanName;
    const baseLabel = resolveSalaryBaseLabel(member.status);
    const memberToken = normalizeSyncToken(cleanName);

    const components: Array<{ label: string; token: string; amount: number }> = [
      {
        label: baseLabel,
        token: '__base_salary__',
        amount: safeMoney(member.baseSalaryIdr),
      },
      { label: 'Bonus', token: 'bonus', amount: safeMoney(member.bonusIdr) },
      { label: 'Komisi', token: 'komisi', amount: safeMoney(member.commissionIdr) },
      { label: 'Lembur', token: 'lembur', amount: safeMoney(member.overtimeIdr) },
      {
        label: 'Tunjangan Kos',
        token: 'tunjangan kos',
        amount: safeMoney(member.allowanceKosIdr),
      },
      {
        label: 'Makan Siang',
        token: 'makan siang',
        amount: safeMoney(member.allowanceLunchIdr),
      },
      {
        label: 'Komunikasi',
        token: 'komunikasi',
        amount: safeMoney(member.allowanceCommIdr),
      },
      {
        label: 'Laundry / Transport',
        token: 'laundry / transport',
        amount: safeMoney(member.allowanceTransportIdr),
      },
      {
        label: 'Kesehatan',
        token: 'kesehatan',
        amount: safeMoney(member.allowanceHealthIdr),
      },
      {
        label: 'Beras 2,5kg',
        token: 'beras 2,5kg',
        amount: safeMoney(member.allowanceRiceIdr),
      },
    ].filter((c) => c.amount > 0);

    if (components.length === 0) continue;
    timIntiWithRowsCount += 1;

    components.forEach((comp, idx) => {
      const syncKey = claimSyncKey(
        `payroll::${studioKey}::tim_inti::${memberToken}::${comp.token}`
      );
      const id = resolveSyncedItemId(periodKey, syncKey);
      rows.push({
        id,
        category: 'Tim Inti',
        subgroup,
        label: comp.label,
        idrAmount: comp.amount,
        isPaid: false,
        sortOrder: idx + 1,
        subgroupOrder: sgOrder,
        syncSource: 'payroll_db',
        syncKey,
      });
      timIntiItems.push({
        id,
        name: comp.label,
        amount: comp.amount,
        is_paid: false,
        subGroup: subgroup,
        subgroupOrder: sgOrder,
        sortOrder: idx + 1,
        syncSource: 'payroll_db',
        syncKey,
        syncBaselineAmount: comp.amount,
        syncBaselineName: comp.label,
      });
    });
    sgOrder += 1;
  }

  if (timIntiItems.length > 0) {
    const title = formatFFCategoryTitle('Tim Inti', groups.length);
    groups.push({
      id: slugifyFFCategoryId(title),
      title,
      isOpen: true,
      items: timIntiItems,
    });
  }

  // 2. Pendamping / Mentor (strictly baseSalaryIdr > 0, 0 SHU rows here)
  const pendampingItems: FFExpenseItemLike[] = [];
  let pendampingPaidCount = 0;

  for (const mentor of pendampingMembers) {
    const cleanName = (mentor.name ?? '').trim();
    const baseAmt = safeMoney(mentor.baseSalaryIdr);
    if (!cleanName || baseAmt <= 0) continue;

    pendampingPaidCount += 1;
    const syncKey = claimSyncKey(
      `payroll::${studioKey}::pendamping::${normalizeSyncToken(cleanName)}`
    );
    const id = resolveSyncedItemId(periodKey, syncKey);
    const label = `Gaji ${cleanName}`;
    rows.push({
      id,
      category: 'Pendamping / Mentor',
      subgroup: 'Pendamping / Mentor',
      label,
      idrAmount: baseAmt,
      isPaid: false,
      sortOrder: pendampingPaidCount,
      subgroupOrder: 1,
      syncSource: 'payroll_db',
      syncKey,
    });
    pendampingItems.push({
      id,
      name: label,
      amount: baseAmt,
      is_paid: false,
      subGroup: 'Pendamping / Mentor',
      subgroupOrder: 1,
      sortOrder: pendampingPaidCount,
      syncSource: 'payroll_db',
      syncKey,
      syncBaselineAmount: baseAmt,
      syncBaselineName: label,
    });
  }

  if (pendampingItems.length > 0) {
    const title = formatFFCategoryTitle('Pendamping / Mentor', groups.length);
    groups.push({
      id: slugifyFFCategoryId(title),
      title,
      isOpen: true,
      items: pendampingItems,
    });
  }

  // 3. SHU (100% strictly from Tabel 3 — computeShuDistribution: Pool SHU × %)
  const shuDist = computeShuDistribution(db.shuPoolIdr, db.shuShares);
  const shuItems: FFExpenseItemLike[] = [];

  shuDist.rows.forEach((share) => {
    const cleanName = (share.name ?? '').trim();
    if (!cleanName || share.amountIdr <= 0) return;
    const syncKey = claimSyncKey(
      `payroll::${studioKey}::shu::${normalizeSyncToken(cleanName)}`
    );
    const id = resolveSyncedItemId(periodKey, syncKey);
    const label = `SHU ${cleanName}`;
    const order = shuItems.length + 1;
    rows.push({
      id,
      category: 'SHU',
      subgroup: 'SHU',
      label,
      idrAmount: share.amountIdr,
      isPaid: false,
      sortOrder: order,
      subgroupOrder: 1,
      syncSource: 'payroll_db',
      syncKey,
    });
    shuItems.push({
      id,
      name: label,
      amount: share.amountIdr,
      is_paid: false,
      subGroup: 'SHU',
      subgroupOrder: 1,
      sortOrder: order,
      syncSource: 'payroll_db',
      syncKey,
      syncBaselineAmount: share.amountIdr,
      syncBaselineName: label,
    });
  });

  if (shuItems.length > 0) {
    const title = formatFFCategoryTitle('SHU', groups.length);
    groups.push({
      id: slugifyFFCategoryId(title),
      title,
      isOpen: true,
      items: shuItems,
    });
  }

  // 4. Support System & 5. Subscription / Langganan (strictly from Tabel 2: qty × unitPriceIdr)
  const supportItems: FFExpenseItemLike[] = [];
  const supportSubgroupOrderByName = new Map<string, number>();
  const subscriptionItems: FFExpenseItemLike[] = [];

  for (const fe of db.fixedExpenses ?? []) {
    const cleanLabel = (fe.label ?? '').trim();
    const totalAmt = computeFixedExpenseRowTotalIdr(fe);
    if (!cleanLabel || totalAmt <= 0) continue;

    if (isSubscriptionFixedCategory(fe.category)) {
      const itemOrder = subscriptionItems.length + 1;
      const syncKey = claimSyncKey(
        `payroll::${studioKey}::subscription::${normalizeSyncToken(cleanLabel)}`
      );
      const id = resolveSyncedItemId(periodKey, syncKey);
      rows.push({
        id,
        category: 'Subscription / Langganan',
        subgroup: 'Subscription / Langganan',
        label: cleanLabel,
        idrAmount: totalAmt,
        isPaid: false,
        sortOrder: itemOrder,
        subgroupOrder: 1,
        syncSource: 'payroll_db',
        syncKey,
      });
      subscriptionItems.push({
        id,
        name: cleanLabel,
        amount: totalAmt,
        is_paid: false,
        subGroup: 'Subscription / Langganan',
        subgroupOrder: 1,
        sortOrder: itemOrder,
        syncSource: 'payroll_db',
        syncKey,
        syncBaselineAmount: totalAmt,
        syncBaselineName: cleanLabel,
      });
    } else {
      const subName = (fe.category ?? '').trim() || 'Support System';
      if (!supportSubgroupOrderByName.has(subName)) {
        supportSubgroupOrderByName.set(
          subName,
          supportSubgroupOrderByName.size + 1
        );
      }
      const subOrder = supportSubgroupOrderByName.get(subName) ?? 1;
      const itemOrder =
        supportItems.filter((i) => i.subGroup === subName).length + 1;
      const syncKey = claimSyncKey(
        `payroll::${studioKey}::support::${normalizeSyncToken(subName)}::${normalizeSyncToken(cleanLabel)}`
      );
      const id = resolveSyncedItemId(periodKey, syncKey);

      rows.push({
        id,
        category: 'Support System',
        subgroup: subName,
        label: cleanLabel,
        idrAmount: totalAmt,
        isPaid: false,
        sortOrder: itemOrder,
        subgroupOrder: subOrder,
        syncSource: 'payroll_db',
        syncKey,
      });
      supportItems.push({
        id,
        name: cleanLabel,
        amount: totalAmt,
        is_paid: false,
        subGroup: subName,
        subgroupOrder: subOrder,
        sortOrder: itemOrder,
        syncSource: 'payroll_db',
        syncKey,
        syncBaselineAmount: totalAmt,
        syncBaselineName: cleanLabel,
      });
    }
  }

  if (supportItems.length > 0) {
    const title = formatFFCategoryTitle('Support System', groups.length);
    groups.push({
      id: slugifyFFCategoryId(title),
      title,
      isOpen: true,
      items: supportItems,
    });
  }

  if (subscriptionItems.length > 0) {
    const title = formatFFCategoryTitle(
      'Subscription / Langganan',
      groups.length
    );
    groups.push({
      id: slugifyFFCategoryId(title),
      title,
      isOpen: true,
      items: subscriptionItems,
    });
  }

  const fixedExpenseCount = supportItems.length + subscriptionItems.length;
  const totalIdr = rows.reduce((sum, r) => sum + r.idrAmount, 0);

  return {
    rows,
    groups,
    summary: {
      timIntiCount: timIntiWithRowsCount,
      pendampingCount: pendampingPaidCount,
      shuRowCount: shuItems.length,
      shuPoolIdr: shuDist.shuPoolIdr,
      fixedExpenseCount,
      totalRowCount: rows.length,
      totalIdr,
    },
  };
}

export interface PayrollFFMergeStats {
  addedCount: number;
  updatedInPlaceCount: number;
  preservedPaidCount: number;
  preservedManualOverrideCount: number;
  preservedManualItemsCount: number;
  preservedManualCategoriesCount: number;
}

function getCanonicalStructuralMatchKeys(
  bucket: PayrollSyncBucket,
  item: FFExpenseItemLike
): string[] {
  const keys: string[] = [];
  if (bucket === 'tim_inti') {
    const memberToken = extractMemberTokenFromSubgroup(item.subGroup);
    const compToken = normalizePayrollComponentToken(item.name);
    if (memberToken && compToken) {
      keys.push(`tim_inti::${memberToken}::${compToken}`);
    }
  } else if (bucket === 'pendamping') {
    const memberToken = stripLeadingPrefixToken(item.name, 'gaji ');
    if (memberToken) {
      keys.push(`pendamping::${memberToken}`);
    }
  } else if (bucket === 'shu') {
    const shareToken = stripLeadingPrefixToken(item.name, 'shu ');
    if (shareToken) {
      keys.push(`shu::${shareToken}`);
    }
  } else if (bucket === 'support') {
    const subToken = normalizeSyncToken(item.subGroup);
    const nameToken = normalizeSyncToken(item.name);
    if (subToken && nameToken) {
      keys.push(`support::${subToken}::${nameToken}`);
    }
    if (nameToken) {
      keys.push(`support::__any__::${nameToken}`);
    }
  } else if (bucket === 'subscription') {
    const nameToken = normalizeSyncToken(item.name);
    if (nameToken) {
      keys.push(`subscription::${nameToken}`);
    }
  }
  return keys;
}

/**
 * Detects whether a matched Payroll DB item has been manually customized.
 * Post-reload from Postgres (`syncBaselineAmount === undefined`, `!isManualOverride`),
 * unpaid synced rows return `false` so updated Payroll DB values apply cleanly, while
 * `is_paid: true` rows and explicitly `isManualOverride` / baseline-drifted rows stay preserved.
 */
function isManuallyCustomizedSyncedItem(item: FFExpenseItemLike): boolean {
  if (Boolean(item.isManualOverride)) return true;
  if (
    typeof item.syncBaselineAmount === 'number' &&
    Number.isFinite(item.syncBaselineAmount) &&
    Math.round(Number(item.amount) || 0) !== Math.round(item.syncBaselineAmount)
  ) {
    return true;
  }
  if (
    typeof item.syncBaselineName === 'string' &&
    item.syncBaselineName.trim().length > 0 &&
    item.name.trim() !== item.syncBaselineName.trim()
  ) {
    return true;
  }
  return false;
}

/**
 * Lossless, idempotent Payroll DB <-> FF merge:
 * 1. NEVER deletes or overwrites non-synced/manual categories (Freelance, Entertain,
 *    Operasional, Lainnya, Marketing, R&D, or any custom category).
 * 2. Matches incoming synced rows against existing rows across all buckets by:
 *    `syncKey` -> existing UUID `id` -> canonical structural key, reusing existing UUID
 *    and preserving `is_paid` + manual overrides/edits in place.
 * 3. Preserves any manual items added inside synced categories (Tim Inti, Support,
 *    Subscription, Pendamping, SHU), dropping only untouched Rp 0 starter placeholders.
 */
export function mergePayrollFFGroupsWithStats<T extends FFExpenseGroupLike>(
  existingGroups: readonly T[],
  syncedGroups: readonly FFExpenseGroupLike[]
): { groups: T[]; stats: PayrollFFMergeStats } {
  const stats: PayrollFFMergeStats = {
    addedCount: 0,
    updatedInPlaceCount: 0,
    preservedPaidCount: 0,
    preservedManualOverrideCount: 0,
    preservedManualItemsCount: 0,
    preservedManualCategoriesCount: 0,
  };

  interface ExistingItemEntry {
    groupIndex: number;
    bucket: PayrollSyncBucket | null;
    item: FFExpenseItemLike;
  }

  const allExistingEntries: ExistingItemEntry[] = [];
  const claimedEntries = new Set<ExistingItemEntry>();
  const existingGroupByBucket = new Map<PayrollSyncBucket, T>();

  (existingGroups ?? []).forEach((grp, gIdx) => {
    const bucket = classifyPayrollBucket(grp.title);
    if (bucket && !existingGroupByBucket.has(bucket)) {
      existingGroupByBucket.set(bucket, grp);
    }
    for (const item of grp.items ?? []) {
      allExistingEntries.push({
        groupIndex: gIdx,
        bucket,
        item,
      });
    }
  });

  const findMatchingExistingEntry = (
    bucket: PayrollSyncBucket | null,
    syncedItem: FFExpenseItemLike
  ): ExistingItemEntry | undefined => {
    // 1. Exact syncKey match
    if (syncedItem.syncKey) {
      const bySyncKey = allExistingEntries.find(
        (entry) =>
          !claimedEntries.has(entry) &&
          entry.item.syncKey === syncedItem.syncKey
      );
      if (bySyncKey) return bySyncKey;
    }

    // 2. Exact existing UUID match (e.g. after Postgres reload where deterministic ID persisted)
    const byId = allExistingEntries.find(
      (entry) => !claimedEntries.has(entry) && entry.item.id === syncedItem.id
    );
    if (byId) return byId;

    // 3. Reload-safe canonical structural match within the same Payroll bucket
    if (bucket) {
      const syncedStructKeys = getCanonicalStructuralMatchKeys(bucket, syncedItem);
      if (syncedStructKeys.length > 0) {
        const candidateBuckets = allExistingEntries.filter(
          (entry) => !claimedEntries.has(entry) && entry.bucket === bucket
        );
        for (const sKey of syncedStructKeys) {
          const hit = candidateBuckets.find((entry) =>
            getCanonicalStructuralMatchKeys(bucket, entry.item).includes(sKey)
          );
          if (hit) return hit;
        }
      }
    }

    return undefined;
  };

  const mergedSyncedBuckets = new Set<PayrollSyncBucket>();
  const resultGroups: FFExpenseGroupLike[] = [];

  // Process synced groups in canonical order, reusing existing group IDs & matching items in place
  for (const sGrp of syncedGroups ?? []) {
    const bucket = classifyPayrollBucket(sGrp.title);
    if (bucket) {
      mergedSyncedBuckets.add(bucket);
    }
    const existingGrp = bucket ? existingGroupByBucket.get(bucket) : undefined;
    const mergedItems: FFExpenseItemLike[] = [];

    for (const sItem of sGrp.items ?? []) {
      const matched = findMatchingExistingEntry(bucket, sItem);
      if (!matched) {
        stats.addedCount += 1;
        mergedItems.push({ ...sItem });
        continue;
      }

      claimedEntries.add(matched);
      const ex = matched.item;
      const keepPaid = Boolean(ex.is_paid);
      const isOverride = isManuallyCustomizedSyncedItem(ex);

      if (keepPaid) stats.preservedPaidCount += 1;
      if (isOverride) stats.preservedManualOverrideCount += 1;
      stats.updatedInPlaceCount += 1;

      if (keepPaid || isOverride) {
        mergedItems.push({
          ...ex,
          id: ex.id,
          is_paid: keepPaid,
          name: ex.name,
          amount: ex.amount,
          subGroup: ex.subGroup?.trim() ? ex.subGroup : sItem.subGroup,
          syncSource: 'payroll_db',
          syncKey: sItem.syncKey ?? ex.syncKey,
          syncBaselineAmount: sItem.amount,
          syncBaselineName: sItem.name,
          ...(isOverride ? { isManualOverride: true } : {}),
        });
      } else {
        mergedItems.push({
          ...ex,
          id: ex.id,
          name: sItem.name,
          amount: sItem.amount,
          is_paid: false,
          subGroup: sItem.subGroup,
          subgroupOrder: sItem.subgroupOrder,
          sortOrder: sItem.sortOrder,
          syncSource: 'payroll_db',
          syncKey: sItem.syncKey ?? ex.syncKey,
          syncBaselineAmount: sItem.amount,
          syncBaselineName: sItem.name,
          isManualOverride: false,
        });
      }
    }

    // Preserve any unclaimed manual or Paid/overridden items that already lived in this synced bucket
    if (bucket) {
      for (const entry of allExistingEntries) {
        if (claimedEntries.has(entry) || entry.bucket !== bucket) continue;
        const ex = entry.item;
        if (ex.syncSource === 'payroll_db') {
          if (ex.is_paid || isManuallyCustomizedSyncedItem(ex)) {
            claimedEntries.add(entry);
            if (ex.is_paid) stats.preservedPaidCount += 1;
            if (isManuallyCustomizedSyncedItem(ex)) {
              stats.preservedManualOverrideCount += 1;
            }
            mergedItems.push({ ...ex });
          }
          continue;
        }
        if (isUntouchedStarterPlaceholder(ex)) {
          continue;
        }
        claimedEntries.add(entry);
        stats.preservedManualItemsCount += 1;
        mergedItems.push({
          ...ex,
          syncSource: ex.syncSource ?? 'manual',
        });
      }
    }

    resultGroups.push({
      id: existingGrp?.id ?? sGrp.id,
      title: existingGrp ? stripFFCategoryPrefix(existingGrp.title) : stripFFCategoryPrefix(sGrp.title),
      isOpen: existingGrp ? existingGrp.isOpen : true,
      items: normalizeGroupItemsOrder(mergedItems),
    });
  }

  // Preserve ALL non-synced categories (Freelance, Entertain, Operasional, Lainnya, Marketing, custom, etc.)
  // AND any synced-bucket group with surviving Paid/manual items that wasn't generated this time
  for (const grp of existingGroups ?? []) {
    const bucket = classifyPayrollBucket(grp.title);
    if (bucket && mergedSyncedBuckets.has(bucket)) {
      continue;
    }

    const keptItems = (grp.items ?? []).filter((it) => {
      const matchedEntry = allExistingEntries.find(
        (e) => e.item === it && claimedEntries.has(e)
      );
      if (matchedEntry) return false;

      if (bucket) {
        if (it.syncSource === 'payroll_db') {
          if (it.is_paid || isManuallyCustomizedSyncedItem(it)) {
            if (it.is_paid) stats.preservedPaidCount += 1;
            if (isManuallyCustomizedSyncedItem(it)) {
              stats.preservedManualOverrideCount += 1;
            }
            return true;
          }
          return false;
        }
        if (isUntouchedStarterPlaceholder(it)) return false;
        stats.preservedManualItemsCount += 1;
        return true;
      }

      // Non-synced manual/custom category: preserve ALL non-placeholder rows (and all items with value/name)
      const hasRealContent =
        Math.round(Number(it.amount) || 0) > 0 ||
        Boolean((it.name ?? '').trim());
      if (!hasRealContent) return false;
      if (isUntouchedStarterPlaceholder(it)) return false;
      stats.preservedManualItemsCount += 1;
      return true;
    });

    if (keptItems.length === 0) continue;
    stats.preservedManualCategoriesCount += 1;

    resultGroups.push({
      ...grp,
      title: stripFFCategoryPrefix(grp.title),
      items: normalizeGroupItemsOrder(keptItems),
    });
  }

  const numbered = resultGroups.map((grp, idx) => ({
    ...grp,
    title: formatFFCategoryTitle(grp.title, idx),
  })) as T[];

  return { groups: numbered, stats };
}

/**
 * Merges newly synced Payroll Database FF groups while preserving ALL existing manual
 * entries across EVERY category (Freelance, Entertain, Operasional, Subscription,
 * Lainnya, Tim Internal, and custom categories) and keeping existing synced UUIDs /
 * Paid status / manual edits in place.
 */
export function mergePayrollFFGroupsPreservingManualItems<
  T extends FFExpenseGroupLike,
>(existingGroups: readonly T[], syncedGroups: readonly FFExpenseGroupLike[]): T[] {
  return mergePayrollFFGroupsWithStats(existingGroups, syncedGroups).groups;
}

/**
 * Backwards-compatible alias delegating to `mergePayrollFFGroupsPreservingManualItems`.
 */
export function mergePayrollFFGroupsPreservingManualLainnya<
  T extends FFExpenseGroupLike,
>(existingGroups: readonly T[], syncedGroups: readonly FFExpenseGroupLike[]): T[] {
  return mergePayrollFFGroupsPreservingManualItems(existingGroups, syncedGroups);
}

/**
 * Strict RBAC check for `GET/PUT /api/payroll-database` and the `Database Gaji & SHU` tab:
 * - Tier 1: allowed for all studios
 * - Tier 2 (Kepala RU) & Tier 3 (Koordinator / Secondline): allowed for studios in `studio_ids` or `finance_studio_ids`
 * - Tier 4 PIC Keuangan (has `finance_studio_ids`): allowed ONLY for studios in `finance_studio_ids`
 * - Non-finance Tier 4 Admins (including LTK Invoice-Only Admins): STRICTLY DENIED (`false`)
 */
export function canAccessPayrollDatabase(
  viewer: PayrollDatabaseViewerLike | null | undefined,
  studioIdOrSlug: string
): boolean {
  if (!viewer) return false;
  const targetSlug = normalizeStudioSlug(studioIdOrSlug);
  if (!targetSlug) return false;

  const tier = Number(viewer.tier ?? viewer.isCustomTier ?? 4);
  if (tier === 1) return true;

  const financeSlugs = normalizeStudioSlugList(
    viewer.finance_studio_ids ?? viewer.financeStudios ?? []
  );

  if (tier >= 4) {
    return financeSlugs.includes(targetSlug);
  }

  const opSlugs = normalizeStudioSlugList(
    viewer.studio_ids ?? viewer.allowedStudios ?? []
  );
  return opSlugs.includes(targetSlug) || financeSlugs.includes(targetSlug);
}

export interface HrContactMergeResult {
  members: PayrollMemberRow[];
  /** Number of personnel rows whose HR-backed personal columns changed. */
  changedCount: number;
}

/**
 * "Singkronkan" (tab Identitas, Kontak & Rekening): copies ONLY the HR-backed
 * personal columns (phone, bankAccount, bankHolder, address, gender, joinDate,
 * birthDate, status — never Pendamping) from a freshly HR-reconciled database into
 * the current (possibly unsaved) member list. Every other field — salaries,
 * allowances, status, signatures, unsaved edits — is left untouched. Empty
 * fresh values never clear the current value.
 */
export function mergeHrContactIntoMembers(
  current: readonly PayrollMemberRow[],
  fresh: readonly PayrollMemberRow[]
): HrContactMergeResult {
  let changedCount = 0;
  const members = current.map((m) => {
    const src =
      fresh.find((f) => f.id && f.id === m.id) ??
      fresh.find((f) => personsMatchHr(f.name, f.email, m.name, m.email));
    if (!src) return m;
    const next = {
      ...m,
      phone: src.phone?.trim() ? src.phone : m.phone,
      bankAccount: src.bankAccount?.trim() ? src.bankAccount : m.bankAccount,
      bankHolder: src.bankHolder?.trim() ? src.bankHolder : m.bankHolder,
      address: src.address?.trim() ? src.address : m.address,
      gender: src.gender?.trim() ? src.gender : m.gender,
      joinDate: src.joinDate?.trim() ? src.joinDate : m.joinDate,
      birthDate: src.birthDate?.trim() ? src.birthDate : m.birthDate,
      status:
        src.status?.trim() && !isPendampingStatus(m.status) && !isPendampingStatus(src.status)
          ? src.status
          : m.status,
    };
    if (
      next.phone !== m.phone ||
      next.bankAccount !== m.bankAccount ||
      next.bankHolder !== m.bankHolder ||
      next.address !== m.address ||
      next.gender !== m.gender ||
      next.joinDate !== m.joinDate ||
      next.birthDate !== m.birthDate ||
      next.status !== m.status
    ) {
      changedCount += 1;
    }
    return next;
  });
  return { members, changedCount };
}
