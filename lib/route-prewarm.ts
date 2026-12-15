/**
 * Hover-intent & idle background route data pre-warmer.
 * Pure route-mapping + deduplication factory so unit tests can verify behavior
 * without mounting React or Supabase clients.
 */

import type { LazyPeriodModule } from '@/lib/supabase/live-sync';

export const ROUTE_PREWARM_TTL_MS = 45_000;

export interface RoutePrewarmOptions {
  studioSlug?: string;
  payrollStudioKey?: string;
  isTier4InvoiceOnly?: boolean;
}

export interface RoutePrewarmPlan {
  normalizedPath: string;
  modules: LazyPeriodModule[];
  apiUrls: string[];
  loadAdminUsers: boolean;
}

export interface RoutePrewarmDeps {
  ensureModule: (moduleName: LazyPeriodModule) => Promise<void> | void;
  ensureAdminUsers: () => Promise<void> | void;
  fetchJson: (url: string) => Promise<unknown>;
  now?: () => number;
}

function normalizeRoutePath(href: string): string {
  const withoutHash = (href ?? '').split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  const trimmed = withoutQuery.trim();
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.slice(0, -1);
  }
  return trimmed || '/';
}

/**
 * Maps a dashboard route path to the exact lazy store module(s) and cached API
 * endpoints that the destination page needs upon first mount.
 */
export function resolveRoutePrewarmPlan(
  href: string,
  options?: RoutePrewarmOptions
): RoutePrewarmPlan {
  const normalizedPath = normalizeRoutePath(href);
  const studioSlug = (options?.studioSlug ?? '').trim().toLowerCase();
  const payrollKey = (options?.payrollStudioKey ?? studioSlug).trim().toLowerCase();
  const isTier4InvoiceOnly = Boolean(options?.isTier4InvoiceOnly);

  if (normalizedPath === '/dashboard/ops/daily') {
    const apiUrls = studioSlug
      ? [
          `/api/accounts?studioId=${encodeURIComponent(studioSlug)}`,
          `/api/freelancers?studioId=${encodeURIComponent(studioSlug)}`,
          `/api/hr/talents?studioId=${encodeURIComponent(studioSlug)}&activeOnly=1`,
        ]
      : ['/api/accounts', '/api/freelancers', '/api/hr/talents'];
    return {
      normalizedPath,
      modules: ['daily'],
      apiUrls,
      loadAdminUsers: false,
    };
  }

  if (normalizedPath === '/dashboard/finance') {
    const apiUrls = studioSlug
      ? [
          `/api/payroll-database?studioId=${encodeURIComponent(payrollKey)}`,
          `/api/accounts?studioId=${encodeURIComponent(studioSlug)}`,
        ]
      : ['/api/payroll-database', '/api/accounts'];
    return {
      normalizedPath,
      modules: [],
      apiUrls,
      loadAdminUsers: false,
    };
  }

  if (
    normalizedPath === '/dashboard/ops/hr' ||
    normalizedPath === '/dashboard/hr'
  ) {
    return {
      normalizedPath,
      modules: [],
      apiUrls: ['/api/hr/members', '/api/hr/talents'],
      loadAdminUsers: false,
    };
  }

  if (
    normalizedPath === '/dashboard/ops/renstra' ||
    normalizedPath === '/dashboard/rnd'
  ) {
    return {
      normalizedPath,
      modules: ['renstra'],
      apiUrls: [],
      loadAdminUsers: false,
    };
  }

  if (
    normalizedPath === '/dashboard/ops/manifest' ||
    normalizedPath === '/dashboard/manifest'
  ) {
    return {
      normalizedPath,
      modules: ['manifests'],
      apiUrls: [],
      loadAdminUsers: false,
    };
  }

  if (normalizedPath === '/dashboard/ops/sop') {
    return {
      normalizedPath,
      modules: ['sop'],
      apiUrls: [],
      loadAdminUsers: false,
    };
  }

  if (normalizedPath === '/dashboard/finance/payslip') {
    // STRICT RBAC: Tier 4 LTK Invoice-Only mode must NEVER pre-fetch payroll database.
    if (isTier4InvoiceOnly) {
      return {
        normalizedPath,
        modules: ['daily'],
        apiUrls: [],
        loadAdminUsers: false,
      };
    }
    const apiUrls = payrollKey
      ? [`/api/payroll-database?studioId=${encodeURIComponent(payrollKey)}`]
      : ['/api/payroll-database'];
    return {
      normalizedPath,
      modules: ['payslips'],
      apiUrls,
      loadAdminUsers: false,
    };
  }

  if (normalizedPath === '/dashboard/admin') {
    return {
      normalizedPath,
      modules: [],
      apiUrls: [],
      loadAdminUsers: true,
    };
  }

  if (
    normalizedPath === '/dashboard/overview' ||
    normalizedPath === '/dashboard'
  ) {
    return {
      normalizedPath,
      modules: [],
      apiUrls: ['/api/payroll-database?studioId=ALL', '/api/hr/members'],
      loadAdminUsers: false,
    };
  }

  if (
    normalizedPath === '/dashboard/finance/weekly' ||
    normalizedPath === '/dashboard/ops/weekly'
  ) {
    return {
      normalizedPath,
      modules: ['daily'],
      apiUrls: studioSlug
        ? [`/api/accounts?studioId=${encodeURIComponent(studioSlug)}`]
        : [],
      loadAdminUsers: false,
    };
  }

  if (
    normalizedPath === '/dashboard/finance/monthly' ||
    normalizedPath === '/dashboard/ops/monthly'
  ) {
    return {
      normalizedPath,
      modules: ['daily'],
      apiUrls: studioSlug
        ? [`/api/accounts?studioId=${encodeURIComponent(studioSlug)}`]
        : [],
      loadAdminUsers: false,
    };
  }

  return {
    normalizedPath,
    modules: [],
    apiUrls: [],
    loadAdminUsers: false,
  };
}

/**
 * Creates a deduplicated, TTL-aware route data pre-warmer.
 * Guarantees each route+scope key fires at most once per 45s TTL window,
 * shares in-flight promises, and silently swallows non-fatal background errors.
 */
export function createRoutePrewarmer(
  deps: RoutePrewarmDeps,
  ttlMs: number = ROUTE_PREWARM_TTL_MS
) {
  const now = deps.now ?? (() => Date.now());
  const inFlight = new Map<string, Promise<void>>();
  const lastWarmedAt = new Map<string, number>();

  async function prewarm(
    href: string,
    options?: RoutePrewarmOptions
  ): Promise<boolean> {
    const plan = resolveRoutePrewarmPlan(href, options);
    if (
      plan.modules.length === 0 &&
      plan.apiUrls.length === 0 &&
      !plan.loadAdminUsers
    ) {
      return false;
    }

    const studioKey = (options?.studioSlug ?? '').trim().toLowerCase();
    const payrollKey = (options?.payrollStudioKey ?? studioKey)
      .trim()
      .toLowerCase();
    const modeTag = options?.isTier4InvoiceOnly ? 'inv' : 'full';
    const cacheKey = `${plan.normalizedPath}|${studioKey}|${payrollKey}|${modeTag}`;

    const existing = inFlight.get(cacheKey);
    if (existing) {
      await existing;
      return false;
    }

    const warmedAt = lastWarmedAt.get(cacheKey);
    const currentMs = now();
    if (warmedAt !== undefined && currentMs - warmedAt < ttlMs) {
      return false;
    }

    lastWarmedAt.set(cacheKey, currentMs);

    const job = (async () => {
      const tasks: Array<Promise<unknown>> = [];
      for (const mod of plan.modules) {
        tasks.push(Promise.resolve(deps.ensureModule(mod)).catch(() => undefined));
      }
      for (const url of plan.apiUrls) {
        tasks.push(Promise.resolve(deps.fetchJson(url)).catch(() => undefined));
      }
      if (plan.loadAdminUsers) {
        tasks.push(Promise.resolve(deps.ensureAdminUsers()).catch(() => undefined));
      }
      await Promise.allSettled(tasks);
    })()
      .catch(() => undefined)
      .finally(() => {
        if (inFlight.get(cacheKey) === job) {
          inFlight.delete(cacheKey);
        }
      });

    inFlight.set(cacheKey, job);
    await job;
    return true;
  }

  function reset(): void {
    inFlight.clear();
    lastWarmedAt.clear();
  }

  return { prewarm, reset };
}

const defaultBrowserPrewarmer = createRoutePrewarmer({
  ensureModule: async (moduleName) => {
    const { ensureWorkspaceModuleLoaded } = await import(
      '@/lib/workspace-store'
    );
    await ensureWorkspaceModuleLoaded(moduleName);
  },
  ensureAdminUsers: async () => {
    const { ensureAdminUsersRosterLoaded } = await import(
      '@/lib/workspace-store'
    );
    await ensureAdminUsersRosterLoaded();
  },
  fetchJson: async (url) => {
    const { fetchJsonCached } = await import('@/lib/client-fetch-cache');
    return fetchJsonCached(url);
  },
});

export function prewarmRouteData(
  href: string,
  options?: RoutePrewarmOptions
): Promise<boolean> {
  return defaultBrowserPrewarmer.prewarm(href, options);
}

export function resetRoutePrewarmCache(): void {
  defaultBrowserPrewarmer.reset();
}
