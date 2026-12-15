/**
 * Pure accounting period sorting, WIB auto-rollover & default selection utilities.
 * Zero React/Supabase runtime imports so store, API routes, Dynamic Island UI,
 * and Vitest regression suites share one canonical source of truth.
 */

export interface PeriodLike {
  period_key: string;
  label: string;
  status: 'OPEN' | 'LOCKED';
  fx_rate?: number;
}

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

const PERIOD_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Returns true if `value` is a canonical `YYYY-MM` period key (month 01–12).
 */
export function isValidPeriodKey(value: string): boolean {
  return PERIOD_KEY_REGEX.test((value ?? '').trim());
}

/**
 * Computes the current calendar month in Asia/Jakarta (WIB, UTC+7) as `YYYY-MM`.
 * Uses fixed UTC+7 offset arithmetic so it is 100% deterministic across all Node/Browser runtimes.
 */
export function getCurrentWibPeriodKey(now: Date = new Date()): string {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  const year = wibDate.getUTCFullYear();
  const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Formats a `YYYY-MM` period key into its canonical Indonesian month label
 * (e.g. `'2026-12'` -> `'Desember 2026'`, `'2027-01'` -> `'Januari 2027'`).
 */
export function formatPeriodKeyToIndonesianLabel(periodKey: string): string {
  const clean = (periodKey ?? '').trim();
  const match = clean.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) return clean || 'November 2026';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  return `${ID_MONTH_NAMES[monthIdx]} ${year}`;
}

/**
 * Returns the next chronological `YYYY-MM` period key (e.g. `'2026-11'` -> `'2026-12'`, `'2026-12'` -> `'2027-01'`).
 */
export function getNextPeriodKey(periodKey: string): string {
  const clean = (periodKey ?? '').trim();
  const match = clean.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) return getCurrentWibPeriodKey();
  let year = Number(match[1]);
  let month = Number(match[2]) + 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Sorts accounting periods strictly by `period_key` descending (newest on the far left),
 * e.g. ['2026-12', '2026-11', '2026-10', '2026-09'] -> Des | Nov | Okt 🔒 | Sep 🔒.
 */
export function sortPeriodsDescending<T extends { period_key: string }>(
  periods: readonly T[]
): T[] {
  return [...periods].sort((a, b) =>
    (b.period_key ?? '').localeCompare(a.period_key ?? '')
  );
}

/**
 * Splits descending periods into quick pill buttons (newest `maxQuickPills`, default 4)
 * and older archived months for a compact dropdown so Control Hub never overflows.
 */
export function splitPeriodsForSwitcher<T extends { period_key: string }>(
  periods: readonly T[],
  maxQuickPills = 4
): { quickPeriods: T[]; archivedPeriods: T[] } {
  const sorted = sortPeriodsDescending(periods);
  const limit = Math.max(1, Math.trunc(maxQuickPills));
  return {
    quickPeriods: sorted.slice(0, limit),
    archivedPeriods: sorted.slice(limit),
  };
}

/**
 * Pure helper mirroring GET /api/periods auto-rollover logic:
 * ensures the current WIB month exists as `OPEN` (`fx_rate: 17000`) in the list,
 * sorted strictly descending without duplicating or mutating existing rows.
 */
export function ensureCurrentWibPeriodInList<T extends PeriodLike>(
  periods: readonly T[],
  now: Date = new Date(),
  defaultFxRate = 17000
): {
  periods: Array<T | PeriodLike>;
  currentWibPeriodKey: string;
  autoProvisioned: boolean;
} {
  const currentWibPeriodKey = getCurrentWibPeriodKey(now);
  const exists = periods.some((p) => p.period_key === currentWibPeriodKey);
  if (exists) {
    return {
      periods: sortPeriodsDescending(periods),
      currentWibPeriodKey,
      autoProvisioned: false,
    };
  }
  const provisioned: PeriodLike = {
    period_key: currentWibPeriodKey,
    label: formatPeriodKeyToIndonesianLabel(currentWibPeriodKey),
    status: 'OPEN',
    fx_rate: defaultFxRate,
  };
  return {
    periods: sortPeriodsDescending([...periods, provisioned]),
    currentWibPeriodKey,
    autoProvisioned: true,
  };
}

/**
 * Resolves the default landing accounting period on fresh login / initial load:
 * ALWAYS selects the latest OPEN period (highest `period_key` where `status === 'OPEN'`),
 * falling back to the newest period overall or the current WIB month if the list is empty.
 */
export function resolveDefaultOpenPeriodKey(
  periods: readonly PeriodLike[],
  now: Date = new Date()
): string {
  if (!Array.isArray(periods) || periods.length === 0) {
    return getCurrentWibPeriodKey(now);
  }
  const descending = sortPeriodsDescending(periods);
  const latestOpen = descending.find((p) => p.status === 'OPEN');
  return (
    latestOpen?.period_key ??
    descending[0]?.period_key ??
    getCurrentWibPeriodKey(now)
  );
}

/**
 * Formats a compact month pill label (e.g. "Desember 2026" -> "Des", "November 2026" -> "Nov").
 */
export function formatShortPeriodPillLabel(label: string): string {
  return (label ?? '')
    .replace('Januari', 'Jan')
    .replace('Februari', 'Feb')
    .replace('Maret', 'Mar')
    .replace('April', 'Apr')
    .replace('Juni', 'Jun')
    .replace('Juli', 'Jul')
    .replace('Agustus', 'Agu')
    .replace('September', 'Sep')
    .replace('Oktober', 'Okt')
    .replace('November', 'Nov')
    .replace('Desember', 'Des')
    .replace(/\s+\d{4}$/, '')
    .trim();
}

export const AUTO_LOCK_DAY_OF_MONTH_WIB = 10 as const;
export const PERIOD_AUTO_LOCK_OVERRIDES_KEY =
  'period_auto_lock_overrides' as const;

export interface WibDateParts {
  year: number;
  month: number; // 1–12
  day: number; // 1–31
}

/**
 * Extracts deterministic `{ year, month, day }` in Asia/Jakarta (WIB, UTC+7).
 */
export function getCurrentWibDateParts(now: Date = new Date()): WibDateParts {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  return {
    year: wibDate.getUTCFullYear(),
    month: wibDate.getUTCMonth() + 1,
    day: wibDate.getUTCDate(),
  };
}

/**
 * Returns the immediately preceding `YYYY-MM` period key (e.g. `'2026-12'` -> `'2026-11'`, `'2027-01'` -> `'2026-12'`).
 */
export function getPreviousPeriodKeyFromKey(periodKey: string): string {
  const clean = (periodKey ?? '').trim();
  const match = clean.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) return '';
  let year = Number(match[1]);
  let month = Number(match[2]) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Auto-Lock Otomatis Minggu ke-2 (Tanggal 10 WIB) + Manual Unlock Override:
 * - Given WIB date parts (`year`, `month`, `day`):
 *   - Computes `currentPeriodKey` (`YYYY-MM`) and `prevPeriodKey`.
 *   - If `day >= 10`: EVERY `OPEN` period with `period_key < currentPeriodKey`
 *     NOT in `manuallyUnlockedPeriodKeys` is eligible for auto-lock.
 *   - If `day < 10`: `prevPeriodKey` stays OPEN (days 1–9 reconciliation grace window);
 *     months strictly older than `prevPeriodKey` (`period_key < prevPeriodKey`)
 *     remain eligible unless manually unlocked.
 */
export function getPeriodsEligibleForAutoLock(
  periods: readonly Pick<PeriodLike, 'period_key' | 'status'>[],
  nowWibParts: WibDateParts,
  manuallyUnlockedPeriodKeys: readonly string[] = []
): string[] {
  const safeYear = Math.trunc(nowWibParts.year);
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(nowWibParts.month)));
  const safeDay = Math.min(31, Math.max(1, Math.trunc(nowWibParts.day)));
  const currentPeriodKey = `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
  const prevPeriodKey = getPreviousPeriodKeyFromKey(currentPeriodKey);
  const cutoffKey =
    safeDay >= AUTO_LOCK_DAY_OF_MONTH_WIB ? currentPeriodKey : prevPeriodKey;

  const manualSet = new Set(
    (manuallyUnlockedPeriodKeys ?? [])
      .map((k) => String(k ?? '').trim())
      .filter(Boolean)
  );

  const eligible: string[] = [];
  for (const period of periods ?? []) {
    const pk = (period.period_key ?? '').trim();
    if (!isValidPeriodKey(pk)) continue;
    if (period.status !== 'OPEN') continue;
    if (manualSet.has(pk)) continue;
    if (cutoffKey && pk < cutoffKey) {
      eligible.push(pk);
    }
  }

  return eligible.sort((a, b) => b.localeCompare(a));
}

export type PeriodDeletionGuardResult<T extends PeriodLike> =
  | { ok: true; target: T }
  | { ok: false; status: number; error: string };

/**
 * Pure safety guardrail for DELETE /api/periods:
 * - Rejects invalid period keys (400)
 * - Rejects non-existent periods (404)
 * - Rejects LOCKED periods (400: must unlock first)
 * - Rejects deleting the sole remaining period (400)
 */
export function validatePeriodDeletionGuard<T extends PeriodLike>(
  periods: readonly T[],
  targetPeriodKey: string
): PeriodDeletionGuardResult<T> {
  const cleanKey = (targetPeriodKey ?? '').trim();
  if (!isValidPeriodKey(cleanKey)) {
    return {
      ok: false,
      status: 400,
      error: 'Format periodKey tidak valid (harus YYYY-MM).',
    };
  }
  const target = (periods ?? []).find((p) => p.period_key === cleanKey);
  if (!target) {
    return {
      ok: false,
      status: 404,
      error: `Periode ${cleanKey} tidak ditemukan.`,
    };
  }
  if (target.status === 'LOCKED') {
    return {
      ok: false,
      status: 400,
      error: 'Unlock periode terlebih dahulu sebelum menghapus.',
    };
  }
  if (periods.length <= 1) {
    return {
      ok: false,
      status: 400,
      error: 'Tidak dapat menghapus satu-satunya periode yang tersisa.',
    };
  }
  return { ok: true, target };
}

export const RENSTRA_EARLY_OPEN_DAY_WIB = 23 as const;
export const RENSTRA_EARLY_OPEN_OVERRIDES_KEY =
  'renstra_early_open_overrides' as const;

/**
 * Returns the chronological next `YYYY-MM` period key (e.g. `'2026-12'` -> `'2027-01'`),
 * or `''` when the input is not a valid `YYYY-MM` period key.
 */
export function getNextPeriodKeyFromKey(periodKey: string): string {
  const clean = (periodKey ?? '').trim();
  const match = clean.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) return '';
  let year = Number(match[1]);
  let month = Number(match[2]) + 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Auto-Open Renstra Bulan Depan Tiap Tanggal 23 WIB (Strict Renstra-Only):
 * - Computes WIB `currentPeriodKey` and `nextPeriodKey = getNextPeriodKeyFromKey(currentPeriodKey)`.
 * - Returns `null` if `nextPeriodKey` is already explicitly `OPEN` or `LOCKED` in `periods`.
 * - Otherwise returns `nextPeriodKey` when WIB day >= 23 OR `manualEarlyRenstraKeys` includes `nextPeriodKey`.
 */
export function getRenstraEarlyOpenPeriodKey(
  periods: readonly Pick<PeriodLike, 'period_key' | 'status'>[],
  nowWibParts: WibDateParts = getCurrentWibDateParts(),
  manualEarlyRenstraKeys: readonly string[] = []
): string | null {
  const safeYear = Math.trunc(nowWibParts.year);
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(nowWibParts.month)));
  const safeDay = Math.min(31, Math.max(1, Math.trunc(nowWibParts.day)));
  const currentPeriodKey = `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
  const nextPeriodKey = getNextPeriodKeyFromKey(currentPeriodKey);
  if (!nextPeriodKey) return null;

  const alreadyFormalized = (periods ?? []).some(
    (p) => (p.period_key ?? '').trim() === nextPeriodKey
  );
  if (alreadyFormalized) return null;

  const manualSet = new Set(
    (manualEarlyRenstraKeys ?? [])
      .map((k) => String(k ?? '').trim())
      .filter((k) => isValidPeriodKey(k))
  );

  if (safeDay >= RENSTRA_EARLY_OPEN_DAY_WIB || manualSet.has(nextPeriodKey)) {
    return nextPeriodKey;
  }
  return null;
}

/**
 * Strict Renstra editability gate:
 * - Tier 4 is ALWAYS read-only (`false`).
 * - Tier 1–3 can edit when `periodKey` is formally `OPEN`, OR equals `getRenstraEarlyOpenPeriodKey(...)`.
 * - Tier 1 retains `LOCKED` edit access as before.
 */
export function canEditRenstraForPeriod(
  periodKey: string,
  periods: readonly Pick<PeriodLike, 'period_key' | 'status'>[],
  viewerTier: number,
  nowWibParts: WibDateParts = getCurrentWibDateParts(),
  manualEarlyRenstraKeys: readonly string[] = []
): boolean {
  if (Number(viewerTier) > 3) return false;
  const cleanKey = (periodKey ?? '').trim();
  if (!isValidPeriodKey(cleanKey)) return false;

  const matched = (periods ?? []).find(
    (p) => (p.period_key ?? '').trim() === cleanKey
  );
  if (matched) {
    return matched.status === 'OPEN' || Number(viewerTier) === 1;
  }

  const manualSet = new Set(
    (manualEarlyRenstraKeys ?? [])
      .map((k) => String(k ?? '').trim())
      .filter((k) => isValidPeriodKey(k))
  );
  if (manualSet.has(cleanKey)) {
    return true;
  }

  const earlyKey = getRenstraEarlyOpenPeriodKey(
    periods,
    nowWibParts,
    manualEarlyRenstraKeys
  );
  return Boolean(earlyKey && cleanKey === earlyKey);
}
