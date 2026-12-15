import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPeriodCacheFresh,
  PERIOD_CACHE_TTL_MS,
  shouldApplyPostAwaitServerPayload,
} from '@/lib/workspace-store';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
  resetClientFetchCacheForTest,
} from '@/lib/client-fetch-cache';
import {
  dedupeAccountRows,
  dedupeFreelancerRows,
  dedupeTalentRows,
  dedupeWeeklyReportRows,
  getQueuedDeletedRowIds,
  queueDeletedRowIds,
  resetDeletedRowQueues,
  syncStudioPeriodToSupabase,
  type SupabaseClientLike,
} from '@/lib/supabase/live-sync';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Audit Batch 3 — Post-Await Guards, Safe FF Upsert-Before-Delete & Generational Cache', () => {
  beforeEach(() => {
    resetDeletedRowQueues();
    resetClientFetchCacheForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Kritis #11 — Post-Await Overwrite Guards & Period Cache TTL
  // -------------------------------------------------------------------------
  describe('Kritis #11: Post-Await Overwrite Guards & Period Cache TTL', () => {
    it('blocks server payload application whenever state mutated while await was in flight', () => {
      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 6,
          periodBefore: '2026-11',
          periodAfter: '2026-11',
          switchSeqBefore: 2,
          switchSeqAfter: 2,
          hasPendingRollback: false,
          hasDirtiedSlice: false,
        })
      ).toBe(false);
    });

    it('blocks server payload application when target module slice was dirtied mid-flight', () => {
      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 5,
          periodBefore: '2026-11',
          periodAfter: '2026-11',
          switchSeqBefore: 2,
          switchSeqAfter: 2,
          hasPendingRollback: false,
          hasDirtiedSlice: true,
        })
      ).toBe(false);
    });

    it('blocks server payload application when active period changed during await (unless ignorePeriodMatch)', () => {
      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 5,
          periodBefore: '2026-11',
          periodAfter: '2026-12',
          switchSeqBefore: 2,
          switchSeqAfter: 3,
          hasPendingRollback: false,
          hasDirtiedSlice: false,
        })
      ).toBe(false);

      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 5,
          periodBefore: '2026-11',
          periodAfter: '2026-12',
          switchSeqBefore: 2,
          switchSeqAfter: 3,
          hasPendingRollback: false,
          hasDirtiedSlice: false,
          ignorePeriodMatch: true,
        })
      ).toBe(true);
    });

    it('blocks server payload application when a pending rollback baseline exists and allows when clean', () => {
      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 5,
          periodBefore: '2026-11',
          periodAfter: '2026-11',
          switchSeqBefore: 2,
          switchSeqAfter: 2,
          hasPendingRollback: true,
        })
      ).toBe(false);

      expect(
        shouldApplyPostAwaitServerPayload({
          seqBefore: 5,
          seqAfter: 5,
          periodBefore: '2026-11',
          periodAfter: '2026-11',
          switchSeqBefore: 2,
          switchSeqAfter: 2,
          hasPendingRollback: false,
          hasDirtiedSlice: false,
        })
      ).toBe(true);
    });

    it('validates PERIOD_CACHE_TTL_MS expiration cleanly', () => {
      const t0 = 1_000_000;
      expect(isPeriodCacheFresh(undefined, t0)).toBe(false);
      expect(isPeriodCacheFresh(Number.NaN, t0)).toBe(false);
      expect(isPeriodCacheFresh(t0 - (PERIOD_CACHE_TTL_MS - 1), t0)).toBe(true);
      expect(isPeriodCacheFresh(t0 - PERIOD_CACHE_TTL_MS, t0)).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Kritis #12 — Eliminate Destructive Delete-All-Before-Insert on ff_items
  // -------------------------------------------------------------------------
  describe('Kritis #12: Safe ff_items Upsert-Before-Delete & Deduplication', () => {
    it('upserts ff_items BEFORE deleting obsolete IDs and never deletes IDs present in upserts', async () => {
      const operations: string[] = [];
      const deletedByTable = new Map<string, string[]>();

      const mockSupabase: SupabaseClientLike = {
        from: (table: string) => ({
          delete: () => ({
            in: async (_col: string, values: string[]) => {
              operations.push(`delete:${table}:${values.join(',')}`);
              deletedByTable.set(table, [...values]);
              return { error: null };
            },
          }),
          upsert: async (values: unknown) => {
            const count = Array.isArray(values) ? values.length : 0;
            operations.push(`upsert:${table}:${count}`);
            return { error: null };
          },
        }),
      };

      const keptFfId = '11111111-1111-4111-8111-111111111111';
      const removedFfId = '22222222-2222-4222-8222-222222222222';
      const removedOrderId = '33333333-3333-4333-8333-333333333333';

      queueDeletedRowIds('2026-12', 'ff_items', [keptFfId, removedFfId]);
      queueDeletedRowIds('2026-12', 'order_entries', [removedOrderId]);

      await syncStudioPeriodToSupabase({
        periodKey: '2026-12',
        supabase: mockSupabase,
        upserts: {
          ff_items: [
            {
              id: keptFfId,
              period_key: '2026-12',
              studio_id: 'graviora',
              label: 'Gaji Editor',
              idr_amount: 3_500_000,
            },
          ],
          order_entries: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              period_key: '2026-12',
              studio_id: 'graviora',
            },
          ],
        },
      });

      const ffUpsertIdx = operations.findIndex((op) =>
        op.startsWith('upsert:ff_items:')
      );
      const ffDeleteIdx = operations.findIndex((op) =>
        op.startsWith('delete:ff_items:')
      );
      const orderDeleteIdx = operations.findIndex((op) =>
        op.startsWith('delete:order_entries:')
      );
      const orderUpsertIdx = operations.findIndex((op) =>
        op.startsWith('upsert:order_entries:')
      );

      // Non-FF tables still delete before upserting
      expect(orderDeleteIdx).toBeGreaterThanOrEqual(0);
      expect(orderUpsertIdx).toBeGreaterThan(orderDeleteIdx);

      // ff_items MUST upsert FIRST and delete ONLY removed IDs AFTER upsert succeeds
      expect(ffUpsertIdx).toBeGreaterThanOrEqual(0);
      expect(ffDeleteIdx).toBeGreaterThan(ffUpsertIdx);
      expect(deletedByTable.get('ff_items')).toEqual([removedFfId]);
      expect(getQueuedDeletedRowIds('2026-12').ff_items).toEqual([]);
    });

    it('aborts without deleting ANY ff_items when ff_items upsert fails mid-sync', async () => {
      const operations: string[] = [];

      const failingSupabase: SupabaseClientLike = {
        from: (table: string) => ({
          delete: () => ({
            in: async (_col: string, values: string[]) => {
              operations.push(`delete:${table}:${values.join(',')}`);
              return { error: null };
            },
          }),
          upsert: async () => {
            operations.push(`upsert:${table}`);
            if (table === 'ff_items') {
              return { error: { message: 'network blip while upserting ff_items' } };
            }
            return { error: null };
          },
        }),
      };

      const existingFfId = '55555555-5555-4555-8555-555555555555';
      queueDeletedRowIds('2026-12', 'ff_items', [existingFfId]);

      await expect(
        syncStudioPeriodToSupabase({
          periodKey: '2026-12',
          supabase: failingSupabase,
          upserts: {
            ff_items: [
              {
                id: '66666666-6666-4666-8666-666666666666',
                period_key: '2026-12',
                studio_id: 'clove',
                label: 'Sewa Studio',
                idr_amount: 5_000_000,
              },
            ],
          },
        })
      ).rejects.toThrow('[ff_items]');

      expect(operations.some((op) => op.startsWith('delete:ff_items'))).toBe(
        false
      );
      expect(getQueuedDeletedRowIds('2026-12').ff_items).toEqual([existingFfId]);
    });

    it('collapses duplicate weekly_reports, accounts, freelancers, and talents payloads keep-last-wins', () => {
      const weekly = dedupeWeeklyReportRows([
        {
          id: 'wk-1',
          period_key: '2026-11',
          studio_id: 'graviora',
          account_id: 'acc-1',
          week_1_usd: 100,
        },
        {
          id: 'wk-2',
          period_key: '2026-11',
          studio_id: 'graviora',
          account_id: 'acc-1',
          week_1_usd: 250,
        },
        {
          id: 'wk-3',
          period_key: '2026-11',
          studio_id: 'graviora',
          account_id: 'acc-2',
          week_1_usd: 300,
        },
      ]);
      expect(weekly).toHaveLength(2);
      expect(weekly.find((r) => r.account_id === 'acc-1')?.week_1_usd).toBe(250);

      const accounts = dedupeAccountRows([
        { id: 'a1', studio_id: 'synestra', name: 'Fumiko', platform: 'VGen', monthly_target_usd: 500 },
        { id: 'a2', studio_id: 'synestra', name: 'fumiko ', platform: 'vgen', monthly_target_usd: 900 },
        { id: 'a3', studio_id: 'synestra', name: 'Fumiko', platform: 'Fiverr', monthly_target_usd: 400 },
      ]);
      expect(accounts).toHaveLength(2);
      expect(accounts.find((a) => a.platform === 'vgen')?.monthly_target_usd).toBe(900);

      const freelancers = dedupeFreelancerRows([
        { id: 'f1', studio_id: 'graviora', account_id: 'acc-1', name: 'Aria', fee: 100 },
        { id: 'f2', studio_id: 'graviora', account_id: 'acc-1', name: 'aria', fee: 200 },
      ]);
      expect(freelancers).toHaveLength(1);
      expect(freelancers[0].fee).toBe(200);

      const talents = dedupeTalentRows([
        { id: 't1', studio_id: 'imajiro', full_name: 'Nadia Putri', role_label: 'Lead' },
        { id: 't2', studio_id: 'imajiro', full_name: 'nadia putri ', role_label: 'Senior Lead' },
      ]);
      expect(talents).toHaveLength(1);
      expect(talents[0].role_label).toBe('Senior Lead');
    });
  });

  // -------------------------------------------------------------------------
  // Sedang #6 — Generational Client Fetch Cache
  // -------------------------------------------------------------------------
  describe('Sedang #6: Generational Client Fetch Cache Invalidation', () => {
    it('prevents an in-flight request started before prefix invalidation from repopulating stale cache', async () => {
      const req1 = createDeferred<Response>();
      const req2 = createDeferred<Response>();
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(() => req1.promise)
        .mockImplementationOnce(() => req2.promise);

      vi.stubGlobal('fetch', fetchMock);

      const url = '/api/hr/members?studio=synestra';
      const firstPromise = fetchJsonCached<{ members: string[] }>(url);

      // Invalidate prefix BEFORE request #1 resolves
      invalidateClientFetchCache('/api/hr/members');

      // Start request #2 while request #1 is still pending
      const secondPromise = fetchJsonCached<{ members: string[] }>(url);

      // Resolve request #1 with stale data
      req1.resolve(
        new Response(JSON.stringify({ members: ['Old Member'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await firstPromise;

      // Request #1 MUST NOT populate cache with stale data
      expect(getCachedJson<{ members: string[] }>(url)).toBeNull();

      // Resolve request #2 with fresh data
      req2.resolve(
        new Response(JSON.stringify({ members: ['Fresh Member'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const secondResult = await secondPromise;

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(secondResult).toEqual({ members: ['Fresh Member'] });
      expect(getCachedJson<{ members: string[] }>(url)).toEqual({
        members: ['Fresh Member'],
      });
    });

    it('prevents an in-flight request started before global invalidation from writing to cache', async () => {
      const req1 = createDeferred<Response>();
      const req2 = createDeferred<Response>();
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(() => req1.promise)
        .mockImplementationOnce(() => req2.promise);

      vi.stubGlobal('fetch', fetchMock);

      const url = '/api/accounts?studioId=graviora';
      const firstPromise = fetchJsonCached<{ accounts: string[] }>(url);

      // Global invalidation
      invalidateClientFetchCache();

      req1.resolve(
        new Response(JSON.stringify({ accounts: ['Deleted Account'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await firstPromise;

      expect(getCachedJson<{ accounts: string[] }>(url)).toBeNull();

      const secondPromise = fetchJsonCached<{ accounts: string[] }>(url);
      req2.resolve(
        new Response(JSON.stringify({ accounts: ['Current Account'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await secondPromise;

      expect(getCachedJson<{ accounts: string[] }>(url)).toEqual({
        accounts: ['Current Account'],
      });
    });
  });
});
