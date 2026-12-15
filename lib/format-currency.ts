/**
 * Shared Indonesian Rupiah (IDR) & US Dollar (USD) currency formatting & parsing helpers.
 * - IDR (Rp): Indonesian dot (.) thousands separator, e.g. `Rp 141.371.216` / `141.371.216`
 * - USD ($): US comma (,) thousands separator + dot (.) up to 2 decimal places, e.g. `$8,315.95` / `8,315.95`
 * - Decimal input parser handles both `.` and `,` decimal separators without 100x digit inflation or swallowing decimals while typing.
 */

function groupThousands(integerDigits: string, separator: '.' | ','): string {
  const clean = integerDigits.replace(/^0+(?=\d)/, '') || '0';
  return clean.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/**
 * Parses an Indonesian Rupiah string/number into a non-negative integer IDR value.
 * Properly handles Indonesian thousands separators (`141.371.216`, `Rp 1.500.000`)
 * AND decimal suffixes (`1.500.000,00`, `1.500.000,50`, `1500000.50`, `1,500,000.00`)
 * without turning trailing decimals into 100x inflated integers.
 */
export function parseIdrInput(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw)
    .trim()
    .replace(/rp/gi, '')
    .replace(/\$/g, '')
    .replace(/[\s\u00A0]+/g, '');
  if (!cleaned) return 0;

  // Negative sign is clamped to 0 for non-negative IDR inputs
  if (cleaned.startsWith('-')) return 0;

  // Case 1: Indonesian decimal comma at end (e.g. "1.500.000,00" or "125000,5")
  const idDecimalMatch = cleaned.match(/^([\d.,]+),(\d{1,2})$/);
  if (idDecimalMatch) {
    const intDigits = idDecimalMatch[1].replace(/\D/g, '') || '0';
    const decDigits = idDecimalMatch[2];
    const parsed = Number(`${intDigits}.${decDigits}`);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
  }

  // Case 2: US format with both commas and trailing dot decimal (e.g. "1,500,000.50")
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastDot > lastComma) {
      const intDigits = cleaned.slice(0, lastDot).replace(/\D/g, '') || '0';
      const decDigits = cleaned.slice(lastDot + 1).replace(/\D/g, '');
      const parsed = Number(decDigits ? `${intDigits}.${decDigits}` : intDigits);
      return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
    }
  }

  // Case 3: Pure single dot with 1-2 decimal digits (e.g. "1500000.50", "500.25")
  // Note: 3 digits after dot (e.g. "1.500") is treated as Indonesian thousands separator!
  const dotDecimalMatch = cleaned.match(/^(\d+)\.(\d{1,2})$/);
  if (dotDecimalMatch) {
    const parsed = Number(`${dotDecimalMatch[1]}.${dotDecimalMatch[2]}`);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
  }

  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

/**
 * Formats an integer IDR value without currency prefix, using Indonesian dot (.) thousands separators.
 * Example: `141371216` -> `"141.371.216"`
 */
export function formatIdrInput(
  value: number | string | null | undefined
): string {
  const num = parseIdrInput(value);
  return groupThousands(String(num), '.');
}

/**
 * Formats an IDR value with standardized `Rp ` prefix and Indonesian dot (.) thousands separators.
 * Supports negative values (`-Rp 50.000`). Deterministic across Node and all browsers (ASCII space).
 */
export function formatIdrCurrency(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return 'Rp 0';
  const rounded = Math.round(num);
  if (rounded === 0) return 'Rp 0';
  const sign = rounded < 0 ? '-' : '';
  return `${sign}Rp ${groupThousands(String(Math.abs(rounded)), '.')}`;
}

export interface ParseDecimalOptions {
  maxDecimals?: number;
  allowNegative?: boolean;
}

/**
 * Parses a decimal currency / rate / percentage string (supports both US `8,315.95` and ID `8.315,95`,
 * plus partial drafts like `12.`, `12,5`, `12.50`, `.75`, `,50`) cleanly with zero IEEE-754 drift.
 */
export function parseDecimalCurrencyInput(
  raw: string | number | null | undefined,
  options: ParseDecimalOptions = {}
): number {
  const maxDecimals =
    typeof options.maxDecimals === 'number' && options.maxDecimals >= 0
      ? Math.min(6, Math.floor(options.maxDecimals))
      : 2;
  const allowNegative = Boolean(options.allowNegative);
  const factor = Math.pow(10, maxDecimals);

  const finalize = (n: number): number => {
    if (!Number.isFinite(n) || n === 0) return 0;
    const clamped = allowNegative ? n : Math.max(0, n);
    if (clamped === 0) return 0;
    const sign = clamped < 0 ? -1 : 1;
    const rounded =
      (sign * Math.round((Math.abs(clamped) + Number.EPSILON) * factor)) /
      factor;
    return rounded === 0 ? 0 : rounded;
  };

  if (typeof raw === 'number') {
    return finalize(raw);
  }
  if (raw === null || raw === undefined) return 0;

  let cleaned = String(raw)
    .trim()
    .replace(/rp/gi, '')
    .replace(/usd/gi, '')
    .replace(/\$/g, '')
    .replace(/[\s\u00A0]+/g, '');
  if (!cleaned) return 0;

  const isNegative = cleaned.startsWith('-');
  if (isNegative) {
    cleaned = cleaned.slice(1);
  }
  if (!cleaned) return 0;

  // Keep only digits, dots, and commas
  cleaned = cleaned.replace(/[^0-9.,]/g, '');
  if (!cleaned) return 0;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized: string;

  if (hasDot && hasComma) {
    // Whichever separator appears last is the decimal separator
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastDot > lastComma) {
      const intPart = cleaned.slice(0, lastDot).replace(/[.,]/g, '');
      const decPart = cleaned.slice(lastDot + 1).replace(/[.,]/g, '');
      normalized = decPart ? `${intPart || '0'}.${decPart}` : intPart || '0';
    } else {
      const intPart = cleaned.slice(0, lastComma).replace(/[.,]/g, '');
      const decPart = cleaned.slice(lastComma + 1).replace(/[.,]/g, '');
      normalized = decPart ? `${intPart || '0'}.${decPart}` : intPart || '0';
    }
  } else if (hasComma) {
    const commaCount = (cleaned.match(/,/g) ?? []).length;
    if (commaCount > 1) {
      // Multiple commas -> US thousands separators (e.g. "1,200,000")
      normalized = cleaned.replace(/,/g, '');
    } else {
      const [intPart, decPart] = cleaned.split(',');
      // Single comma with exactly 3 digits after and >= 1 digit before (e.g. "1,250", "8,315")
      // is a US thousands separator; 0, 1, or 2 digits after (e.g. "12,", "12,5", "12,50", ",50") is decimal!
      if (decPart.length === 3 && intPart.length >= 1) {
        normalized = `${intPart}${decPart}`;
      } else {
        normalized = decPart ? `${intPart || '0'}.${decPart}` : intPart || '0';
      }
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      // Multiple dots -> thousands separators (e.g. "1.200.000")
      normalized = cleaned.replace(/\./g, '');
    } else {
      const [intPart, decPart] = cleaned.split('.');
      normalized = decPart ? `${intPart || '0'}.${decPart}` : intPart || '0';
    }
  } else {
    normalized = cleaned;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return finalize(isNegative ? -parsed : parsed);
}

/**
 * Sanitizes an active typing draft for decimal inputs without swallowing trailing `.` / `,`
 * or trailing zero decimals (e.g. `"12."`, `"12.0"`, `"12.50"`, `"12,50"`, `"8,315.95"`).
 */
export function sanitizeDecimalDraft(
  raw: string,
  options: ParseDecimalOptions = {}
): string {
  const maxDecimals =
    typeof options.maxDecimals === 'number' && options.maxDecimals >= 0
      ? Math.min(6, Math.floor(options.maxDecimals))
      : 2;
  const allowNegative = Boolean(options.allowNegative);

  if (!raw) return '';
  let text = String(raw).replace(/\s+/g, '');
  const sign = allowNegative && text.startsWith('-') ? '-' : '';
  text = text.replace(/[^0-9.,]/g, '');
  if (!text) return sign;

  // Normalize comma decimal into dot when user types Indonesian decimal comma (e.g. "12,50" -> "12.50")
  // Preserve commas if there are already dots (e.g. pasted "8,315.95" -> strip thousands commas -> "8315.95")
  const hasDot = text.includes('.');
  const hasComma = text.includes(',');
  if (hasDot && hasComma) {
    const lastDot = text.lastIndexOf('.');
    const lastComma = text.lastIndexOf(',');
    if (lastDot > lastComma) {
      text =
        text.slice(0, lastDot).replace(/[.,]/g, '') +
        '.' +
        text.slice(lastDot + 1).replace(/[.,]/g, '');
    } else {
      text =
        text.slice(0, lastComma).replace(/[.,]/g, '') +
        '.' +
        text.slice(lastComma + 1).replace(/[.,]/g, '');
    }
  } else if (hasComma) {
    const commaCount = (text.match(/,/g) ?? []).length;
    if (commaCount > 1) {
      text = text.replace(/,/g, '');
    } else {
      const [intPart, decPart] = text.split(',');
      if (decPart.length === 3 && intPart.length >= 1) {
        text = `${intPart}${decPart}`;
      } else {
        text = `${intPart}.${decPart}`;
      }
    }
  } else if (hasDot) {
    const firstDot = text.indexOf('.');
    text =
      text.slice(0, firstDot) +
      '.' +
      text.slice(firstDot + 1).replace(/\./g, '');
  }

  if (maxDecimals === 0) {
    const intOnly = text.split('.')[0]?.replace(/\D/g, '') ?? '';
    return `${sign}${intOnly}`;
  }

  if (text.includes('.')) {
    const [intPart, decPart = ''] = text.split('.');
    return `${sign}${intPart}.${decPart.slice(0, maxDecimals)}`;
  }

  return `${sign}${text}`;
}

export interface FormatUsdOptions {
  alwaysTwoDecimals?: boolean;
}

/**
 * Formats a USD numeric value without `$` prefix using US thousands `,` and `.` decimals.
 * Example: `8315.95` -> `"8,315.95"`, `100` -> `"100"`, `100.5` -> `"100.50"` (when decimals exist).
 */
export function formatUsdInput(
  value: number | string | null | undefined,
  options: FormatUsdOptions = {}
): string {
  const num = parseDecimalCurrencyInput(value, {
    maxDecimals: 2,
    allowNegative: true,
  });
  if (num === 0) {
    return options.alwaysTwoDecimals ? '0.00' : '0';
  }
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const fixed = abs.toFixed(2);
  const [intPart, decPart] = fixed.split('.');
  const groupedInt = groupThousands(intPart, ',');
  if (!options.alwaysTwoDecimals && decPart === '00') {
    return `${sign}${groupedInt}`;
  }
  return `${sign}${groupedInt}.${decPart}`;
}

/**
 * Formats a USD value with standardized `$` prefix, US comma thousands separator,
 * and 2 decimal places when fractional (or always if `alwaysTwoDecimals` is true).
 * Example: `8315.95` -> `"$8,315.95"`, `-12.5` -> `"-$12.50"`, `100` -> `"$100"`
 */
export function formatUsdCurrency(
  value: unknown,
  options: FormatUsdOptions = {}
): string {
  const num = parseDecimalCurrencyInput(
    typeof value === 'number' || typeof value === 'string' ? value : Number(value),
    { maxDecimals: 2, allowNegative: true }
  );
  if (num === 0) {
    return options.alwaysTwoDecimals ? '$0.00' : '$0';
  }
  const sign = num < 0 ? '-' : '';
  return `${sign}$${formatUsdInput(Math.abs(num), options)}`;
}

