/**
 * Short-TTL Stale-While-Revalidate + in-flight deduplication client fetch cache.
 * Eliminates redundant API waterfalls when switching rapidly between Daily Sheet,
 * Weekly Report, Monthly Report, HR, and Financial Forecasting within 45s.
 */

interface CacheEntry<T = unknown> {
  data: T;
  fetchedAt: number;
}

const DEFAULT_TTL_MS = 45_000;
const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();
let invalidationGeneration = 0;
let globalInvalidationGen = 0;
const prefixInvalidationGen = new Map<string, number>();

function getEffectiveGeneration(url: string): number {
  let gen = globalInvalidationGen;
  for (const [prefix, prefixGen] of Array.from(prefixInvalidationGen.entries())) {
    if (url.startsWith(prefix) && prefixGen > gen) {
      gen = prefixGen;
    }
  }
  return gen;
}

export function getCachedJson<T>(
  url: string,
  ttlMs: number = DEFAULT_TTL_MS
): T | null {
  const hit = responseCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > ttlMs) {
    return null;
  }
  return hit.data as T;
}

export async function fetchJsonCached<T>(
  url: string,
  options?: { ttlMs?: number; force?: boolean }
): Promise<T | null> {
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  if (!options?.force) {
    const cached = getCachedJson<T>(url, ttlMs);
    if (cached !== null) {
      return cached;
    }
    const existing = inFlightRequests.get(url);
    if (existing) {
      return (await existing) as T | null;
    }
  }

  const requestGen = getEffectiveGeneration(url);
  const req = fetch(url, { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return null;
      const json = (await res.json()) as T;
      // Only repopulate cache if this URL was NOT invalidated while the request was in flight
      if (getEffectiveGeneration(url) === requestGen) {
        responseCache.set(url, { data: json, fetchedAt: Date.now() });
      }
      return json;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlightRequests.get(url) === req) {
        inFlightRequests.delete(url);
      }
    });

  inFlightRequests.set(url, req);
  return (await req) as T | null;
}

export function invalidateClientFetchCache(urlPrefix?: string): void {
  invalidationGeneration += 1;
  if (!urlPrefix) {
    globalInvalidationGen = invalidationGeneration;
    prefixInvalidationGen.clear();
    responseCache.clear();
    inFlightRequests.clear();
    return;
  }
  prefixInvalidationGen.set(urlPrefix, invalidationGeneration);
  for (const key of Array.from(responseCache.keys())) {
    if (key.startsWith(urlPrefix)) {
      responseCache.delete(key);
    }
  }
  for (const key of Array.from(inFlightRequests.keys())) {
    if (key.startsWith(urlPrefix)) {
      inFlightRequests.delete(key);
    }
  }
}

export function resetClientFetchCacheForTest(): void {
  responseCache.clear();
  inFlightRequests.clear();
  prefixInvalidationGen.clear();
  invalidationGeneration = 0;
  globalInvalidationGen = 0;
}
