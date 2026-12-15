// ============================================================================
// SANTER WORKSPACE — ACCOUNT PLATFORM CONSTRAINT & PIC ASSIGNMENT HELPERS
// Pure TypeScript · Zero React / Next / Supabase runtime imports · Shared across
// /api/accounts & Automated Vitest Regression Suites.
// ============================================================================

import { normalizePlatformDisplay } from './finance-engine';
import { isMemberOfStudio } from './rbac-scope';

/**
 * Returns an ordered, deduplicated list of PostgreSQL `public.accounts.platform`
 * candidates to try on INSERT/UPDATE so `accounts_platform_check` constraints
 * (whether modern or legacy schema variants) NEVER fail when saving an account.
 *
 * Note: Because `normalizePlatformDisplay` maps:
 *   - `'Open Market'` -> `'Website'`
 *   - `'Draw Market'` / `'Other'` / `'Lainnya'` -> `'Lain-lain'`
 * storing an allowed legacy token round-trips identically to the canonical
 * display label on read!
 */
export function getDbPlatformFallbackCandidates(rawPlatform: string): string[] {
  const trimmed = (rawPlatform ?? '').trim();
  const normalized = normalizePlatformDisplay(trimmed || 'Lain-lain');

  const ordered: string[] = [];
  const pushUnique = (val: string) => {
    const clean = val.trim();
    if (clean && !ordered.includes(clean)) {
      ordered.push(clean);
    }
  };

  switch (normalized) {
    case 'VGen':
      pushUnique('VGen');
      break;
    case 'Fiverr':
      pushUnique('Fiverr');
      break;
    case 'Etsy':
      pushUnique('Etsy');
      break;
    case 'Ko-fi':
      pushUnique('Ko-fi');
      break;
    case 'LTK':
      pushUnique('LTK');
      pushUnique('Open Market');
      pushUnique('Other');
      break;
    case 'Website':
      pushUnique('Website');
      pushUnique('Open Market');
      pushUnique('Direct');
      pushUnique('Other');
      pushUnique('Draw Market');
      pushUnique('Lain-lain');
      break;
    case 'Lain-lain':
      pushUnique('Lain-lain');
      pushUnique('Draw Market');
      pushUnique('Other');
      pushUnique('Open Market');
      pushUnique('Direct');
      pushUnique('Website');
      break;
    default:
      if (trimmed) pushUnique(trimmed);
      pushUnique(normalized);
      pushUnique('Lain-lain');
      pushUnique('Draw Market');
      pushUnique('Other');
      pushUnique('Open Market');
      break;
  }

  return ordered;
}

/**
 * Detects PostgreSQL CHECK constraint violations on `public.accounts.platform`
 * (`code === '23514'` or error text referencing `accounts_platform_check`).
 */
export function isAccountsPlatformCheckError(
  err: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code ?? '').trim();
  const msg = String(err.message ?? '').toLowerCase();
  return (
    msg.includes('accounts_platform_check') ||
    (code === '23514' && msg.includes('platform'))
  );
}

export interface AssignableAccountUserLike {
  id: string;
  email?: string | null;
  full_name?: string | null;
  role_label?: string | null;
  tier?: number | null;
  is_active?: boolean | null;
  studio_ids?: string[] | null;
  assigned_account_ids?: string[] | null;
}

/**
 * Filters active users eligible to be assigned as PIC Admin for an account in `studioSlug`.
 * - Includes all active members of `studioSlug` (via `isMemberOfStudio`)
 * - ALWAYS includes all active Tier 1 Super Admins (`Number(u.tier) === 1`) so Super Admins
 *   can handle or be assigned to ANY account in ANY studio!
 */
export function filterAssignableAccountUsers<T extends AssignableAccountUserLike>(
  users: readonly T[],
  studioSlug: string,
  accountStudioMap?: ReadonlyMap<string, string>
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const u of users) {
    if (!u || !u.id || u.is_active === false) continue;
    if (seen.has(u.id)) continue;

    const isSuperAdmin = Number(u.tier) === 1;
    const eligible =
      !studioSlug ||
      isSuperAdmin ||
      isMemberOfStudio(
        {
          id: u.id,
          email: u.email,
          tier: u.tier,
          studio_ids: u.studio_ids ?? [],
          assigned_account_ids: u.assigned_account_ids ?? [],
        },
        studioSlug,
        accountStudioMap
      );

    if (eligible) {
      seen.add(u.id);
      result.push(u);
    }
  }

  return result;
}
