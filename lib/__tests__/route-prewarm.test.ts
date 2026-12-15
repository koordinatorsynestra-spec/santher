import { describe, expect, it, vi } from 'vitest';
import {
  createRoutePrewarmer,
  resolveRoutePrewarmPlan,
  ROUTE_PREWARM_TTL_MS,
} from '../route-prewarm';

describe('route-prewarm: Route Mapping', () => {
  it('maps each key dashboard route to its exact lazy store slice and API endpoints', () => {
    expect(
      resolveRoutePrewarmPlan('/dashboard/ops/daily', {
        studioSlug: 'synestra',
      })
    ).toEqual({
      normalizedPath: '/dashboard/ops/daily',
      modules: ['daily'],
      apiUrls: [
        '/api/accounts?studioId=synestra',
        '/api/freelancers?studioId=synestra',
        '/api/hr/talents?studioId=synestra&activeOnly=1',
      ],
      loadAdminUsers: false,
    });

    expect(
      resolveRoutePrewarmPlan('/dashboard/finance', {
        studioSlug: 'synestra',
        payrollStudioKey: 'synestra',
      })
    ).toEqual({
      normalizedPath: '/dashboard/finance',
      modules: [],
      apiUrls: [
        '/api/payroll-database?studioId=synestra',
        '/api/accounts?studioId=synestra',
      ],
      loadAdminUsers: false,
    });

    expect(resolveRoutePrewarmPlan('/dashboard/ops/hr')).toEqual({
      normalizedPath: '/dashboard/ops/hr',
      modules: [],
      apiUrls: ['/api/hr/members', '/api/hr/talents'],
      loadAdminUsers: false,
    });

    expect(resolveRoutePrewarmPlan('/dashboard/ops/renstra')).toEqual({
      normalizedPath: '/dashboard/ops/renstra',
      modules: ['renstra'],
      apiUrls: [],
      loadAdminUsers: false,
    });

    expect(resolveRoutePrewarmPlan('/dashboard/ops/manifest')).toEqual({
      normalizedPath: '/dashboard/ops/manifest',
      modules: ['manifests'],
      apiUrls: [],
      loadAdminUsers: false,
    });

    expect(
      resolveRoutePrewarmPlan('/dashboard/finance/payslip', {
        studioSlug: 'imajiro',
        payrollStudioKey: 'imajiro',
      })
    ).toEqual({
      normalizedPath: '/dashboard/finance/payslip',
      modules: ['payslips'],
      apiUrls: ['/api/payroll-database?studioId=imajiro'],
      loadAdminUsers: false,
    });

    // Strict RBAC: Tier 4 LTK Invoice-Only mode never pre-fetches payroll DB
    expect(
      resolveRoutePrewarmPlan('/dashboard/finance/payslip?tab=invoice', {
        studioSlug: 'graviora',
        isTier4InvoiceOnly: true,
      })
    ).toEqual({
      normalizedPath: '/dashboard/finance/payslip',
      modules: ['daily'],
      apiUrls: [],
      loadAdminUsers: false,
    });

    expect(resolveRoutePrewarmPlan('/dashboard/admin')).toEqual({
      normalizedPath: '/dashboard/admin',
      modules: [],
      apiUrls: [],
      loadAdminUsers: true,
    });

    expect(resolveRoutePrewarmPlan('/dashboard/overview')).toEqual({
      normalizedPath: '/dashboard/overview',
      modules: [],
      apiUrls: ['/api/payroll-database?studioId=ALL', '/api/hr/members'],
      loadAdminUsers: false,
    });
  });
});

describe('route-prewarm: Deduplication, TTL & Error Resilience', () => {
  it('never fires twice within the 45s TTL window and re-warms after TTL or reset', async () => {
    let clockMs = 1_000_000;
    const ensureModule = vi.fn().mockResolvedValue(undefined);
    const ensureAdminUsers = vi.fn().mockResolvedValue(undefined);
    const fetchJson = vi.fn().mockResolvedValue({ ok: true });

    const prewarmer = createRoutePrewarmer({
      ensureModule,
      ensureAdminUsers,
      fetchJson,
      now: () => clockMs,
    });

    const first = await prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'synestra',
    });
    expect(first).toBe(true);
    expect(ensureModule).toHaveBeenCalledTimes(1);
    expect(ensureModule).toHaveBeenCalledWith('daily');
    expect(fetchJson).toHaveBeenCalledTimes(3);

    // Second call within 45s TTL is deduplicated
    clockMs += ROUTE_PREWARM_TTL_MS - 1_000;
    const second = await prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'synestra',
    });
    expect(second).toBe(false);
    expect(ensureModule).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledTimes(3);

    // Different studio scope is warmed independently
    const diffStudio = await prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'imajiro',
    });
    expect(diffStudio).toBe(true);
    expect(ensureModule).toHaveBeenCalledTimes(2);
    expect(fetchJson).toHaveBeenCalledTimes(6);

    // After 45s TTL expires, same route+studio re-warms
    clockMs += 2_000;
    const afterTtl = await prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'synestra',
    });
    expect(afterTtl).toBe(true);
    expect(ensureModule).toHaveBeenCalledTimes(3);

    // reset() clears TTL memory
    prewarmer.reset();
    const afterReset = await prewarmer.prewarm('/dashboard/admin');
    expect(afterReset).toBe(true);
    expect(ensureAdminUsers).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent in-flight pre-warms and swallows non-fatal errors', async () => {
    let resolveFetch!: () => void;
    const pendingFetch = new Promise<void>((resolve) => {
      resolveFetch = resolve;
    });

    const ensureModule = vi
      .fn()
      .mockRejectedValue(new Error('network hiccup'));
    const ensureAdminUsers = vi.fn().mockResolvedValue(undefined);
    const fetchJson = vi.fn().mockImplementation(() => pendingFetch);

    const prewarmer = createRoutePrewarmer({
      ensureModule,
      ensureAdminUsers,
      fetchJson,
    });

    const p1 = prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'clove',
    });
    const p2 = prewarmer.prewarm('/dashboard/ops/daily', {
      studioSlug: 'clove',
    });

    resolveFetch();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe(true);
    expect(r2).toBe(false);
    expect(ensureModule).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledTimes(3);
  });
});
