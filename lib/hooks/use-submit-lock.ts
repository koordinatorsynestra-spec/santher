'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface RunLockedOptions {
  /**
   * Optional minimum lock hold duration in ms for fast synchronous mutations
   * (e.g. local store add buttons) so double-clicks < 50ms apart never fire twice.
   */
  minLockMs?: number;
}

export interface SubmitLockController {
  isLocked: () => boolean;
  run: <T>(
    task: () => Promise<T> | T,
    options?: RunLockedOptions
  ) => Promise<T | undefined>;
}

/**
 * Framework-agnostic synchronous lock controller used by `useSubmitLock` and
 * unit-tested directly without DOM overhead.
 */
export function createSubmitLockController(
  onBusyChange?: (busy: boolean) => void
): SubmitLockController {
  let locked = false;

  return {
    isLocked: () => locked,
    async run<T>(
      task: () => Promise<T> | T,
      options?: RunLockedOptions
    ): Promise<T | undefined> {
      // Synchronous guard: blocks second invocation even if < 1ms apart
      if (locked) return undefined;
      locked = true;
      onBusyChange?.(true);

      const startedAt = Date.now();
      const minLockMs = Math.max(0, options?.minLockMs ?? 0);

      try {
        return await task();
      } finally {
        const elapsed = Date.now() - startedAt;
        const remaining = minLockMs - elapsed;
        if (remaining > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        }
        locked = false;
        onBusyChange?.(false);
      }
    },
  };
}

/**
 * Reusable anti double-click React hook backed by a synchronous `useRef(false)`
 * guard + reactive `isBusy` state.
 */
export function useSubmitLock() {
  const lockRef = useRef(false);
  const mountedRef = useRef(true);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runLocked = useCallback(
    async <T,>(
      task: () => Promise<T> | T,
      options?: RunLockedOptions
    ): Promise<T | undefined> => {
      if (lockRef.current) return undefined;
      lockRef.current = true;
      if (mountedRef.current) setIsBusy(true);

      const startedAt = Date.now();
      const minLockMs = Math.max(0, options?.minLockMs ?? 0);

      try {
        return await task();
      } finally {
        const elapsed = Date.now() - startedAt;
        const remaining = minLockMs - elapsed;
        if (remaining > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, remaining));
        }
        lockRef.current = false;
        if (mountedRef.current) setIsBusy(false);
      }
    },
    []
  );

  return {
    isBusy,
    runLocked,
    lockRef,
  };
}
