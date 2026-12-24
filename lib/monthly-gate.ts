/**
 * Monthly Renstra & Manifestasi Gate.
 *
 * Rule (decided by the owner, 24 Des 2026), active from period 2027-01:
 * every studio/project Koordinator must fill BOTH the Renstra and the Manifestasi of the
 * new month. Until a studio has both:
 *  - its Koordinator can only open the Renstra & Manifestasi pages;
 *  - every other member of that studio cannot use the web at all (notice page).
 * Tier 1 Super Admins are never blocked (Synestra's Koordinator is a Super Admin, so
 * Synestra members are blocked while the Koordinator keeps full access).
 * Graviora: only Fendi Ardha or Bahar Sukoco count as Koordinator.
 *
 * Pure TypeScript (no React / Supabase imports) so API, layout and tests share it.
 */

export const MONTHLY_GATE_START_PERIOD = '2027-01' as const;

/** Pages a Koordinator may open while their studio is still pending. */
export const MONTHLY_GATE_COORDINATOR_PATHS = [
  '/dashboard/ops/renstra',
  '/dashboard/ops/manifest',
  '/dashboard/manifest',
] as const;

/** Graviora: only these people act as Koordinator (fill Renstra & Manifestasi). */
export const GRAVIORA_COORDINATOR_NAMES = ['fendi ardha', 'bahar sukoco'] as const;

export interface MonthlyGateUser {
  id?: string | null;
  full_name?: string | null;
  tier: number;
  role_label?: string | null;
  studio_ids?: readonly string[] | null;
  finance_studio_ids?: readonly string[] | null;
}

export interface MonthlyGateStudio {
  id: string;
  name?: string | null;
  coordinator_name?: string | null;
  status?: string | null;
}

export interface MonthlyGateRenstraRow {
  studio_id?: string | null;
  period_key?: string | null;
  status?: string | null;
  title?: string | null;
  target_usd?: number | string | null;
  action_plan?: unknown;
  monthly_notes?: unknown;
}

export interface MonthlyGateManifestRow {
  studio_id?: string | null;
  period_key?: string | null;
  content?: unknown;
  submitted_at?: string | null;
}

export interface MonthlyGateStudioStatus {
  studioId: string;
  studioName: string;
  coordinatorLabel: string;
  renstraFilled: boolean;
  manifestFilled: boolean;
  complete: boolean;
}

export type MonthlyGateDecision =
  | { mode: 'open'; periodKey: string; studios: MonthlyGateStudioStatus[] }
  | {
      mode: 'coordinator';
      periodKey: string;
      /** Pending studios this user must fill. */
      coordinatorStudios: MonthlyGateStudioStatus[];
      studios: MonthlyGateStudioStatus[];
    }
  | {
      mode: 'blocked';
      periodKey: string;
      pendingStudios: MonthlyGateStudioStatus[];
      studios: MonthlyGateStudioStatus[];
    };

function slug(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+studio$/, '')
    .replace(/[^a-z0-9]+/g, '');
}

function normName(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function hasText(raw: unknown): boolean {
  if (raw === null || raw === undefined) return false;
  if (typeof raw === 'string') return raw.trim().length > 0;
  if (Array.isArray(raw)) return raw.some((x) => hasText(x));
  if (typeof raw === 'object') return Object.values(raw as Record<string, unknown>).some(hasText);
  return String(raw).trim().length > 0;
}

/** True when the period is subject to the gate (2027-01 onward). */
export function isMonthlyGateActiveForPeriod(periodKey: string): boolean {
  const clean = (periodKey ?? '').trim();
  return /^\d{4}-\d{2}$/.test(clean) && clean >= MONTHLY_GATE_START_PERIOD;
}

/**
 * A Renstra counts as filled when the studio has at least one real Renstra row for the
 * period: a strategy row with content, or an Execution Board with at least one card.
 */
export function isRenstraFilled(
  rows: readonly MonthlyGateRenstraRow[],
  studioId: string,
  periodKey: string
): boolean {
  const target = slug(studioId);
  return (rows ?? []).some((row) => {
    if (slug(row.studio_id) !== target) return false;
    if (row.period_key && row.period_key !== periodKey) return false;
    const status = String(row.status ?? '').trim().toLowerCase();
    if (status === 'board') {
      const raw = row.action_plan;
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const columns = (parsed as { columns?: Array<{ cards?: unknown[] }> })?.columns;
        return Array.isArray(columns) && columns.some((c) => Array.isArray(c?.cards) && c.cards.length > 0);
      } catch {
        return false;
      }
    }
    return (
      hasText(row.title) ||
      Number(row.target_usd) > 0 ||
      hasText(row.action_plan) ||
      hasText(row.monthly_notes)
    );
  });
}

/** A Manifestasi counts as filled when it was submitted with non-empty content. */
export function isManifestFilled(
  rows: readonly MonthlyGateManifestRow[],
  studioId: string,
  periodKey: string
): boolean {
  const target = slug(studioId);
  return (rows ?? []).some(
    (row) =>
      slug(row.studio_id) === target &&
      (!row.period_key || row.period_key === periodKey) &&
      Boolean(row.submitted_at) &&
      hasText(row.content)
  );
}

/**
 * Is `user` a Koordinator of `studio`?
 * - Graviora: only Fendi Ardha or Bahar Sukoco.
 * - Other studios: the name in Administrasi Studio (`studios.coordinator_name`), or a member
 *   of that studio whose role is "Koordinator".
 */
export function isStudioCoordinator(user: MonthlyGateUser, studio: MonthlyGateStudio): boolean {
  const name = normName(user.full_name);
  if (!name) return false;
  const studioSlug = slug(studio.id);
  if (studioSlug === 'graviora') {
    return (GRAVIORA_COORDINATOR_NAMES as readonly string[]).includes(name);
  }
  if (name === normName(studio.coordinator_name)) return true;
  const memberOf = (user.studio_ids ?? []).map(slug).includes(studioSlug);
  return memberOf && /koordinator|coordinator/i.test(String(user.role_label ?? ''));
}

/** Label shown on the notice page for who must fill a studio's Renstra & Manifestasi. */
export function coordinatorLabelForStudio(studio: MonthlyGateStudio): string {
  if (slug(studio.id) === 'graviora') return 'Fendi Ardha / Bahar Sukoco';
  const n = String(studio.coordinator_name ?? '').trim();
  return n && n !== '-' ? n : 'Koordinator';
}

export function evaluateMonthlyGate(params: {
  periodKey: string;
  user: MonthlyGateUser;
  studios: readonly MonthlyGateStudio[];
  renstraRows: readonly MonthlyGateRenstraRow[];
  manifestRows: readonly MonthlyGateManifestRow[];
}): MonthlyGateDecision {
  const { periodKey, user } = params;
  // Only operational studio membership counts. Finance-only access
  // (finance_studio_ids, e.g. Admin Keuangan) is never blocked by this gate.
  const userStudioSlugs = new Set((user.studio_ids ?? []).map(slug).filter(Boolean));
  const relevant = (params.studios ?? []).filter((s) => {
    if (!userStudioSlugs.has(slug(s.id))) return false;
    const st = String(s.status ?? 'Aktif').trim().toLowerCase();
    return st === '' || st === 'aktif' || st === 'active';
  });
  const studios: MonthlyGateStudioStatus[] = relevant.map((s) => {
    const renstraFilled = isRenstraFilled(params.renstraRows, s.id, periodKey);
    const manifestFilled = isManifestFilled(params.manifestRows, s.id, periodKey);
    return {
      studioId: slug(s.id),
      studioName: String(s.name ?? s.id),
      coordinatorLabel: coordinatorLabelForStudio(s),
      renstraFilled,
      manifestFilled,
      complete: renstraFilled && manifestFilled,
    };
  });

  if (!isMonthlyGateActiveForPeriod(periodKey) || Number(user.tier) === 1) {
    return { mode: 'open', periodKey, studios };
  }
  const pending = studios.filter((s) => !s.complete);
  if (pending.length === 0) return { mode: 'open', periodKey, studios };

  const coordinatorStudios = pending.filter((p) => {
    const studio = relevant.find((s) => slug(s.id) === p.studioId);
    return studio ? isStudioCoordinator(user, studio) : false;
  });
  if (coordinatorStudios.length > 0) {
    return { mode: 'coordinator', periodKey, coordinatorStudios, studios };
  }
  return { mode: 'blocked', periodKey, pendingStudios: pending, studios };
}

/** Coordinator mode: may this pathname be opened? */
export function isPathAllowedForCoordinatorGate(pathname: string): boolean {
  const clean = (pathname ?? '').split('?')[0].replace(/\/+$/, '');
  return (MONTHLY_GATE_COORDINATOR_PATHS as readonly string[]).some(
    (p) => clean === p || clean.startsWith(`${p}/`)
  );
}

/**
 * Graviora fill permission: only Fendi Ardha or Bahar Sukoco (and Tier 1 Super Admins)
 * may write Graviora's Renstra & Manifestasi. Other studios are unchanged (returns true).
 */
export function canFillStudioRenstraManifest(
  user: Pick<MonthlyGateUser, 'full_name' | 'tier'>,
  studioId: string
): boolean {
  if (slug(studioId) !== 'graviora') return true;
  if (Number(user.tier) === 1) return true;
  return (GRAVIORA_COORDINATOR_NAMES as readonly string[]).includes(normName(user.full_name));
}
