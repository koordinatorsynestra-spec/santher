'use client';

import { useEffect, useRef } from 'react';
import {
  clearBrowserAuthUserCache,
  createClient,
  getCachedBrowserAuthUser,
} from '@/lib/supabase/client';
import { clearAuthenticatedUserCache } from '@/lib/supabase/live-sync';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { isSessionExpiredByWeeklyReset } from '@/lib/auth/session-guard';

const CHECK_INTERVAL_MS = 60_000;

export async function performWorkspaceLogout(reason?: string): Promise<void> {
  clearBrowserAuthUserCache();
  clearAuthenticatedUserCache();
  invalidateClientFetchCache();
  try {
    const supabase = createClient();
    await supabase.auth.signOut();
  } catch {
    // Proceed cleanly to login even if signOut encounters a network blip.
  }
  try {
    await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
  } catch {
    // Legacy cookie cleanup is best-effort.
  }
  if (typeof window !== 'undefined') {
    window.location.href = reason
      ? `/login?reason=${encodeURIComponent(reason)}`
      : '/login';
  }
}

/**
 * Completely invisible weekly Monday 07:00 WIB session reset watchdog.
 * Reads `last_sign_in_at` ONCE from the shared in-memory auth cache on boot,
 * then checks pure local clock cutoff every 60s and on tab visibility without
 * firing repeated Supabase Auth network requests.
 */
export function IdleSessionGuard() {
  const loggingOutRef = useRef(false);

  useEffect(() => {
    let active = true;
    let cachedLastSignInAt: string | null = null;

    const triggerWeeklyReset = async () => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      await performWorkspaceLogout('weekly_reset');
    };

    const checkLocalCutoff = () => {
      if (!active || loggingOutRef.current || !cachedLastSignInAt) return;
      if (isSessionExpiredByWeeklyReset(cachedLastSignInAt)) {
        void triggerWeeklyReset();
      }
    };

    void getCachedBrowserAuthUser().then((user) => {
      if (!active || !user) return;
      cachedLastSignInAt = user.last_sign_in_at;
      checkLocalCutoff();
    });

    const intervalId = window.setInterval(checkLocalCutoff, CHECK_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkLocalCutoff();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return null;
}
