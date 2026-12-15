'use client';

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  formatIdrInput,
  formatUsdInput,
  parseDecimalCurrencyInput,
  parseIdrInput,
  sanitizeDecimalDraft,
} from '@/lib/format-currency';

const activeFlushers = new Set<() => void>();

/**
 * Flushes every mounted buffered input with unsaved local keystrokes immediately
 * (called right before explicit Save/Sync so no pending 300ms debounce is lost).
 */
export function flushAllBufferedInputs(): void {
  for (const flush of Array.from(activeFlushers)) {
    flush();
  }
}

interface BufferedTextInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'value' | 'onChange' | 'type'
  > {
  value: string;
  onCommit: (nextValue: string) => void;
  onBlurAfterCommit?: () => void;
  debounceMs?: number;
  type?: 'text' | 'date';
}

export const BufferedTextInput = memo(function BufferedTextInput({
  value,
  onCommit,
  onBlurAfterCommit,
  debounceMs = 300,
  type = 'text',
  onKeyDown,
  ...rest
}: BufferedTextInputProps) {
  const [draft, setDraft] = useState(value);
  const isFocusedRef = useRef(false);
  const dirtyRef = useRef(false);
  const draftRef = useRef(value);
  const lastCommittedRef = useRef(value);
  const timerRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(() => {
    lastCommittedRef.current = value;
    if (!isFocusedRef.current && !dirtyRef.current) {
      setDraft(value);
      draftRef.current = value;
    }
  }, [value]);

  const flushNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current && draftRef.current !== lastCommittedRef.current) {
      dirtyRef.current = false;
      lastCommittedRef.current = draftRef.current;
      onCommitRef.current(draftRef.current);
    } else {
      dirtyRef.current = false;
    }
  }, []);

  useEffect(() => {
    activeFlushers.add(flushNow);
    return () => {
      activeFlushers.delete(flushNow);
      flushNow();
    };
  }, [flushNow]);

  return (
    <input
      {...rest}
      type={type}
      value={draft}
      onFocus={(e) => {
        isFocusedRef.current = true;
        rest.onFocus?.(e);
      }}
      onChange={(e) => {
        const nextVal = e.target.value;
        setDraft(nextVal);
        draftRef.current = nextVal;
        dirtyRef.current = true;
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          flushNow();
        }, debounceMs);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          flushNow();
        }
        onKeyDown?.(e);
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        flushNow();
        onBlurAfterCommit?.();
        rest.onBlur?.(e);
      }}
    />
  );
});

interface BufferedIdrInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'value' | 'onChange' | 'type'
  > {
  value: number;
  onCommit: (nextAmount: number) => void;
  onBlurAfterCommit?: () => void;
  debounceMs?: number;
}

export const BufferedIdrInput = memo(function BufferedIdrInput({
  value,
  onCommit,
  onBlurAfterCommit,
  debounceMs = 300,
  onKeyDown,
  ...rest
}: BufferedIdrInputProps) {
  const [draft, setDraft] = useState(() => formatIdrInput(value));
  const isFocusedRef = useRef(false);
  const dirtyRef = useRef(false);
  const parsedRef = useRef(value);
  const lastCommittedRef = useRef(value);
  const timerRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(() => {
    lastCommittedRef.current = value;
    if (!isFocusedRef.current && !dirtyRef.current) {
      setDraft(formatIdrInput(value));
      parsedRef.current = value;
    }
  }, [value]);

  const flushNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current && parsedRef.current !== lastCommittedRef.current) {
      dirtyRef.current = false;
      lastCommittedRef.current = parsedRef.current;
      onCommitRef.current(parsedRef.current);
    } else {
      dirtyRef.current = false;
    }
  }, []);

  useEffect(() => {
    activeFlushers.add(flushNow);
    return () => {
      activeFlushers.delete(flushNow);
      flushNow();
    };
  }, [flushNow]);

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      value={draft}
      onFocus={(e) => {
        isFocusedRef.current = true;
        rest.onFocus?.(e);
      }}
      onChange={(e) => {
        const parsed = parseIdrInput(e.target.value);
        const formatted = formatIdrInput(parsed);
        setDraft(formatted);
        parsedRef.current = parsed;
        dirtyRef.current = true;
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          flushNow();
        }, debounceMs);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          flushNow();
        }
        onKeyDown?.(e);
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        flushNow();
        setDraft(formatIdrInput(parsedRef.current));
        onBlurAfterCommit?.();
        rest.onBlur?.(e);
      }}
    />
  );
});

interface BufferedNumberInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'value' | 'onChange' | 'type'
  > {
  value: number;
  onCommit: (nextValue: number) => void;
  parseValue?: (raw: string) => number;
  onBlurAfterCommit?: () => void;
  debounceMs?: number;
  /** Maximum decimal places allowed (default 2 for currency/rates). */
  maxDecimals?: number;
  /** Allow negative numbers (default false unless min < 0). */
  allowNegative?: boolean;
  /** Format with US thousands separator on blur (e.g. `8,315.95`). Default true when currency/decimal. */
  formatThousands?: boolean;
  /** Always show 2 trailing decimal places on blur when non-zero (default false). */
  alwaysTwoDecimals?: boolean;
}

function formatBlurredDecimal(
  val: number,
  options: {
    maxDecimals: number;
    formatThousands: boolean;
    alwaysTwoDecimals: boolean;
  }
): string {
  if (!Number.isFinite(val) || val === 0) {
    return options.alwaysTwoDecimals ? '0.00' : '0';
  }
  if (options.formatThousands && options.maxDecimals === 2) {
    return formatUsdInput(val, { alwaysTwoDecimals: options.alwaysTwoDecimals });
  }
  const factor = Math.pow(10, options.maxDecimals);
  const rounded =
    (Math.sign(val) * Math.round((Math.abs(val) + Number.EPSILON) * factor)) /
    factor;
  if (options.alwaysTwoDecimals && options.maxDecimals > 0) {
    return rounded.toFixed(options.maxDecimals);
  }
  // Keep 2 decimal digits if fractional (e.g. 12.5 -> "12.50") for clean money display when maxDecimals === 2
  if (options.maxDecimals === 2 && !Number.isInteger(rounded)) {
    return rounded.toFixed(2);
  }
  return String(rounded);
}

function formatFocusedDecimal(val: number, maxDecimals: number): string {
  if (!Number.isFinite(val) || val === 0) return '0';
  const factor = Math.pow(10, maxDecimals);
  const rounded =
    (Math.sign(val) * Math.round((Math.abs(val) + Number.EPSILON) * factor)) /
    factor;
  return String(rounded);
}

export const BufferedNumberInput = memo(function BufferedNumberInput({
  value,
  onCommit,
  parseValue,
  onBlurAfterCommit,
  debounceMs = 300,
  maxDecimals = 2,
  allowNegative,
  formatThousands = true,
  alwaysTwoDecimals = false,
  onKeyDown,
  min,
  max,
  step: _step,
  ...rest
}: BufferedNumberInputProps) {
  const effectiveAllowNegative =
    allowNegative ?? (typeof min === 'number' && min < 0);
  const formatOpts = {
    maxDecimals,
    formatThousands,
    alwaysTwoDecimals,
  };
  const [draft, setDraft] = useState(() =>
    formatBlurredDecimal(value, formatOpts)
  );
  const isFocusedRef = useRef(false);
  const dirtyRef = useRef(false);
  const parsedRef = useRef(value);
  const lastCommittedRef = useRef(value);
  const timerRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const parseRef = useRef(parseValue);
  parseRef.current = parseValue;

  const clampValue = useCallback(
    (num: number): number => {
      let next = num;
      if (!effectiveAllowNegative && next < 0) next = 0;
      if (typeof min === 'number' && Number.isFinite(min) && next < min) {
        next = min;
      }
      if (typeof max === 'number' && Number.isFinite(max) && next > max) {
        next = max;
      }
      return next;
    },
    [effectiveAllowNegative, min, max]
  );

  useEffect(() => {
    lastCommittedRef.current = value;
    if (!isFocusedRef.current && !dirtyRef.current) {
      setDraft(formatBlurredDecimal(value, formatOpts));
      parsedRef.current = value;
    }
  }, [value, maxDecimals, formatThousands, alwaysTwoDecimals]);

  const flushNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current && parsedRef.current !== lastCommittedRef.current) {
      dirtyRef.current = false;
      lastCommittedRef.current = parsedRef.current;
      onCommitRef.current(parsedRef.current);
    } else {
      dirtyRef.current = false;
    }
  }, []);

  useEffect(() => {
    activeFlushers.add(flushNow);
    return () => {
      activeFlushers.delete(flushNow);
      flushNow();
    };
  }, [flushNow]);

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={draft}
      onFocus={(e) => {
        isFocusedRef.current = true;
        // Strip thousands grouping while focused so typing `.50` or editing digits is seamless
        const editable = formatFocusedDecimal(parsedRef.current, maxDecimals);
        setDraft(editable === '0' && rest.placeholder ? '' : editable);
        rest.onFocus?.(e);
      }}
      onChange={(e) => {
        const sanitized = sanitizeDecimalDraft(e.target.value, {
          maxDecimals,
          allowNegative: effectiveAllowNegative,
        });
        setDraft(sanitized);
        const parsedRaw = parseRef.current
          ? parseRef.current(sanitized)
          : parseDecimalCurrencyInput(sanitized, {
              maxDecimals,
              allowNegative: effectiveAllowNegative,
            });
        const parsed = clampValue(parsedRaw);
        parsedRef.current = parsed;
        dirtyRef.current = true;
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          flushNow();
        }, debounceMs);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          flushNow();
        }
        onKeyDown?.(e);
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        flushNow();
        setDraft(formatBlurredDecimal(parsedRef.current, formatOpts));
        onBlurAfterCommit?.();
        rest.onBlur?.(e);
      }}
    />
  );
});
