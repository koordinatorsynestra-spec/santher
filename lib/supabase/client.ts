import { createBrowserClient } from '@supabase/ssr';

const FALLBACK_SUPABASE_URL = 'https://placeholder.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBsYWNlaG9sZGVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MjAwMDAwMDAwMH0.placeholder';

let singletonBrowserClient: ReturnType<typeof createBrowserClient> | null = null;

export function createClient() {
  if (typeof window !== 'undefined') {
    if (!singletonBrowserClient) {
      singletonBrowserClient = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL || FALLBACK_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY
      );
    }
    return singletonBrowserClient;
  }
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || FALLBACK_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY
  );
}

export interface CachedBrowserAuthUser {
  id: string;
  email: string | null;
  last_sign_in_at: string | null;
}

let cachedAuthUser: CachedBrowserAuthUser | null | undefined = undefined;
let inFlightAuthUserPromise: Promise<CachedBrowserAuthUser | null> | null = null;

/**
 * Fetches `supabase.auth.getUser()` AT MOST ONCE per browser session and caches
 * the immutable session metadata (`id`, `email`, `last_sign_in_at`) in memory.
 * Eliminates redundant 60-second & tab-focus Supabase Auth round-trips.
 */
export async function getCachedBrowserAuthUser(
  options?: { force?: boolean }
): Promise<CachedBrowserAuthUser | null> {
  if (!options?.force && cachedAuthUser !== undefined) {
    return cachedAuthUser;
  }
  if (!options?.force && inFlightAuthUserPromise) {
    return inFlightAuthUserPromise;
  }

  const req = (async (): Promise<CachedBrowserAuthUser | null> => {
    try {
      const supabase = createClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error || !user) {
        cachedAuthUser = null;
        return null;
      }
      const next: CachedBrowserAuthUser = {
        id: user.id,
        email: user.email ?? null,
        last_sign_in_at: user.last_sign_in_at ?? null,
      };
      cachedAuthUser = next;
      return next;
    } catch {
      return cachedAuthUser ?? null;
    }
  })().finally(() => {
    if (inFlightAuthUserPromise === req) {
      inFlightAuthUserPromise = null;
    }
  });

  inFlightAuthUserPromise = req;
  return req;
}

export function seedCachedBrowserAuthUser(user: CachedBrowserAuthUser | null): void {
  cachedAuthUser = user;
}

export function clearBrowserAuthUserCache(): void {
  cachedAuthUser = undefined;
  inFlightAuthUserPromise = null;
}
