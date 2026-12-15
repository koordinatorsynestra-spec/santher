// ============================================================================
// SANTER WORKSPACE — PER-USER DISCORD-STYLE COLOR THEME ENGINE
// Pure TypeScript · Zero React/Next/Supabase runtime imports · 60fps CSS vars
// Supports 2 Default Muted Helios themes, 14 curated Discord-style gradients
// (7 Light Pastel + 7 Dark), and 1 fully custom user-crafted theme stored per
// userId in localStorage (`sw_user_theme_v1_${userId}`).
// ============================================================================

export type ThemeBaseMode = 'light' | 'dark';

export type BuiltinThemePresetId =
  | 'helios-light'
  | 'mint-breeze'
  | 'sunset-peach'
  | 'periwinkle-mist'
  | 'sakura-blush'
  | 'sky-glacier'
  | 'warm-cream'
  | 'sage-linen'
  | 'helios-dark'
  | 'midnight-indigo'
  | 'crimson-velvet'
  | 'emerald-forest'
  | 'oceanic-teal'
  | 'cyber-aurora'
  | 'espresso-bronze'
  | 'royal-sapphire';

export type ThemePresetId = BuiltinThemePresetId | 'custom';

export interface ThemePresetDefinition {
  id: BuiltinThemePresetId;
  label: string;
  baseMode: ThemeBaseMode;
  gradientFrom: string;
  gradientTo: string;
  swatchFrom: string;
  swatchTo: string;
  accentHex: string;
  isDefault?: boolean;
}

export interface CustomThemePalette {
  baseMode: ThemeBaseMode;
  gradientFrom: string;
  gradientTo: string;
  accentHex: string;
}

export interface UserThemeConfig {
  presetId: ThemePresetId;
  custom?: CustomThemePalette;
}

export interface ThemeCssVariables {
  '--sw-canvas-bg': string;
  '--sw-ambient-rgb': string;
  '--sw-glass-bg': string;
  '--sw-glass-bg-elevated': string;
  '--sw-sidebar-bg': string;
  '--sw-surface-tint': string;
  '--sw-glass-border': string;
  '--sw-glass-specular': string;
  '--sw-accent': string;
  '--sw-accent-hover': string;
  '--sw-accent-soft': string;
  '--sw-accent-soft-strong': string;
  '--sw-accent-text': string;
  '--sw-accent-fg': string;
  '--sw-accent-border': string;
  '--sw-accent-ring': string;
  '--sw-dark-surface': string;
  '--sw-dark-elevated': string;
  '--sw-chart-primary': string;
  '--sw-chart-secondary': string;
}

export interface ResolvedThemeTokens {
  presetId: ThemePresetId;
  label: string;
  baseMode: ThemeBaseMode;
  gradientFrom: string;
  gradientTo: string;
  swatchFrom: string;
  swatchTo: string;
  accentHex: string;
  cssVars: ThemeCssVariables;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export const LIGHT_THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'helios-light',
    label: 'Default Terang',
    baseMode: 'light',
    gradientFrom: '#EAE4EC',
    gradientTo: '#F3EFF5',
    swatchFrom: '#EAE4EC',
    swatchTo: '#C8A2C4',
    accentHex: '#7E5A79',
    isDefault: true,
  },
  {
    id: 'mint-breeze',
    label: 'Mint Breeze',
    baseMode: 'light',
    gradientFrom: '#DFF4EA',
    gradientTo: '#EEF9F4',
    swatchFrom: '#A8E6CF',
    swatchTo: '#DCEFD9',
    accentHex: '#2E856E',
  },
  {
    id: 'sunset-peach',
    label: 'Sunset Peach',
    baseMode: 'light',
    gradientFrom: '#FBE6DC',
    gradientTo: '#FDF2EC',
    swatchFrom: '#F7B79D',
    swatchTo: '#FBE3C6',
    accentHex: '#C6674B',
  },
  {
    id: 'periwinkle-mist',
    label: 'Periwinkle Mist',
    baseMode: 'light',
    gradientFrom: '#E5E8FA',
    gradientTo: '#F2F4FD',
    swatchFrom: '#B5C0F5',
    swatchTo: '#DCD8FA',
    accentHex: '#5A68B8',
  },
  {
    id: 'sakura-blush',
    label: 'Sakura Blush',
    baseMode: 'light',
    gradientFrom: '#FAE5EF',
    gradientTo: '#FDF2F7',
    swatchFrom: '#F5B5D2',
    swatchTo: '#FBDCE9',
    accentHex: '#B65682',
  },
  {
    id: 'sky-glacier',
    label: 'Sky Glacier',
    baseMode: 'light',
    gradientFrom: '#E0EFFA',
    gradientTo: '#F0F8FD',
    swatchFrom: '#9DD1F1',
    swatchTo: '#D6EEF9',
    accentHex: '#3579A6',
  },
  {
    id: 'warm-cream',
    label: 'Warm Cream',
    baseMode: 'light',
    gradientFrom: '#F6EDE0',
    gradientTo: '#FBF7F0',
    swatchFrom: '#E8CFA6',
    swatchTo: '#F7E7CE',
    accentHex: '#9E7040',
  },
  {
    id: 'sage-linen',
    label: 'Sage Linen',
    baseMode: 'light',
    gradientFrom: '#E7EFE3',
    gradientTo: '#F3F7F0',
    swatchFrom: '#B6CFAF',
    swatchTo: '#E1EBD9',
    accentHex: '#537A50',
  },
] as const;

export const DARK_THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'helios-dark',
    label: 'Default Gelap',
    baseMode: 'dark',
    gradientFrom: '#1B181C',
    gradientTo: '#131115',
    swatchFrom: '#2C2330',
    swatchTo: '#141217',
    accentHex: '#8E6889',
    isDefault: true,
  },
  {
    id: 'midnight-indigo',
    label: 'Midnight Indigo',
    baseMode: 'dark',
    gradientFrom: '#161A33',
    gradientTo: '#0E1122',
    swatchFrom: '#2C356E',
    swatchTo: '#12152B',
    accentHex: '#6878E6',
  },
  {
    id: 'crimson-velvet',
    label: 'Crimson Velvet',
    baseMode: 'dark',
    gradientFrom: '#29141C',
    gradientTo: '#180D12',
    swatchFrom: '#6E263D',
    swatchTo: '#1E0E15',
    accentHex: '#D15B79',
  },
  {
    id: 'emerald-forest',
    label: 'Emerald Forest',
    baseMode: 'dark',
    gradientFrom: '#10241D',
    gradientTo: '#0B1713',
    swatchFrom: '#1E5C45',
    swatchTo: '#0D1C16',
    accentHex: '#3B9E78',
  },
  {
    id: 'oceanic-teal',
    label: 'Oceanic Teal',
    baseMode: 'dark',
    gradientFrom: '#102229',
    gradientTo: '#0B161C',
    swatchFrom: '#1C5B6E',
    swatchTo: '#0D1A21',
    accentHex: '#389BB2',
  },
  {
    id: 'cyber-aurora',
    label: 'Cyber Aurora',
    baseMode: 'dark',
    gradientFrom: '#211533',
    gradientTo: '#101C2B',
    swatchFrom: '#5C3194',
    swatchTo: '#163D59',
    accentHex: '#9C68E4',
  },
  {
    id: 'espresso-bronze',
    label: 'Espresso Bronze',
    baseMode: 'dark',
    gradientFrom: '#241B16',
    gradientTo: '#16110E',
    swatchFrom: '#664632',
    swatchTo: '#1B1410',
    accentHex: '#C28A5B',
  },
  {
    id: 'royal-sapphire',
    label: 'Royal Sapphire',
    baseMode: 'dark',
    gradientFrom: '#121E33',
    gradientTo: '#0B1322',
    swatchFrom: '#244A85',
    swatchTo: '#0F192B',
    accentHex: '#4E86DF',
  },
] as const;

export const ALL_THEME_PRESETS: readonly ThemePresetDefinition[] = [
  ...LIGHT_THEME_PRESETS,
  ...DARK_THEME_PRESETS,
] as const;

export const DEFAULT_CUSTOM_PALETTE: CustomThemePalette = {
  baseMode: 'dark',
  gradientFrom: '#161A33',
  gradientTo: '#0E1424',
  accentHex: '#3B82F6',
};

export const DEFAULT_USER_THEME_CONFIG: UserThemeConfig = {
  presetId: 'helios-light',
};

const PRESET_MAP = new Map<string, ThemePresetDefinition>(
  ALL_THEME_PRESETS.map((p) => [p.id, p])
);

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normalizeHexColor(
  raw: string | null | undefined,
  fallback: string
): string {
  const trimmed = (raw ?? '').trim();
  if (!HEX_COLOR_RE.test(trimmed)) return fallback.toUpperCase();
  if (trimmed.length === 4) {
    const r = trimmed.charAt(1);
    const g = trimmed.charAt(2);
    const b = trimmed.charAt(3);
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return trimmed.toUpperCase();
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHexColor(hex, '#3B82F6').slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function hexToRgbTriplet(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(
    a.r * (1 - w) + b.r * w,
    a.g * (1 - w) + b.g * w,
    a.b * (1 - w) + b.b * w
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function resolveAccentForeground(accentHex: string): string {
  return getRelativeLuminance(accentHex) > 0.36 ? '#0F172A' : '#FFFFFF';
}

function resolveAccentText(accentHex: string, isDark: boolean): string {
  const lum = getRelativeLuminance(accentHex);
  if (isDark) {
    return lum < 0.36
      ? mixHex(accentHex, '#FFFFFF', 0.46)
      : mixHex(accentHex, '#FFFFFF', 0.24);
  }
  return lum > 0.26
    ? mixHex(accentHex, '#0F172A', 0.34)
    : mixHex(accentHex, '#0F172A', 0.14);
}

export function getUserThemeStorageKey(userId?: string | null): string {
  const clean = (userId ?? '').trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  return clean ? `sw_user_theme_v1_${clean}` : 'sw_user_theme_v1_default';
}

export function getThemePresetById(
  presetId: string | null | undefined
): ThemePresetDefinition | null {
  if (!presetId) return null;
  return PRESET_MAP.get(presetId) ?? null;
}

export function sanitizeUserThemeConfig(raw: unknown): UserThemeConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_USER_THEME_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const rawPreset = typeof obj.presetId === 'string' ? obj.presetId : '';

  const rawCustom =
    obj.custom && typeof obj.custom === 'object'
      ? (obj.custom as Record<string, unknown>)
      : null;

  const sanitizedCustom: CustomThemePalette | undefined = rawCustom
    ? {
        baseMode: rawCustom.baseMode === 'light' ? 'light' : 'dark',
        gradientFrom: normalizeHexColor(
          typeof rawCustom.gradientFrom === 'string'
            ? rawCustom.gradientFrom
            : undefined,
          rawCustom.baseMode === 'light'
            ? '#E0EFFA'
            : DEFAULT_CUSTOM_PALETTE.gradientFrom
        ),
        gradientTo: normalizeHexColor(
          typeof rawCustom.gradientTo === 'string'
            ? rawCustom.gradientTo
            : undefined,
          rawCustom.baseMode === 'light'
            ? '#F0F8FD'
            : DEFAULT_CUSTOM_PALETTE.gradientTo
        ),
        accentHex: normalizeHexColor(
          typeof rawCustom.accentHex === 'string'
            ? rawCustom.accentHex
            : undefined,
          DEFAULT_CUSTOM_PALETTE.accentHex
        ),
      }
    : undefined;

  if (rawPreset === 'custom') {
    return {
      presetId: 'custom',
      custom: sanitizedCustom ?? { ...DEFAULT_CUSTOM_PALETTE },
    };
  }

  if (PRESET_MAP.has(rawPreset)) {
    return {
      presetId: rawPreset as BuiltinThemePresetId,
      ...(sanitizedCustom ? { custom: sanitizedCustom } : {}),
    };
  }

  return { ...DEFAULT_USER_THEME_CONFIG };
}

export function loadUserThemeConfig(
  userId?: string | null,
  storage?: StorageLike | null
): UserThemeConfig {
  const store =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return { ...DEFAULT_USER_THEME_CONFIG };

  const scopedKey = getUserThemeStorageKey(userId);
  try {
    const raw = store.getItem(scopedKey);
    if (raw) {
      return sanitizeUserThemeConfig(JSON.parse(raw));
    }
    // Only before auth hydrates (no userId), honor sw_theme dark/light preference
    if (!userId) {
      const legacy = store.getItem('sw_theme');
      if (legacy === 'dark') {
        return { presetId: 'helios-dark' };
      }
    }
  } catch {
    // Fallback cleanly to default theme if storage is unavailable or corrupted.
  }
  return { ...DEFAULT_USER_THEME_CONFIG };
}

export function saveUserThemeConfig(
  userId: string | null | undefined,
  config: UserThemeConfig,
  storage?: StorageLike | null
): void {
  const store =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;

  const cleanConfig = sanitizeUserThemeConfig(config);
  const scopedKey = getUserThemeStorageKey(userId);
  try {
    store.setItem(scopedKey, JSON.stringify(cleanConfig));
  } catch {
    // Ignore quota or private browsing storage failures.
  }
}

export function resolveThemeCssVariables(
  config: UserThemeConfig
): ResolvedThemeTokens {
  const clean = sanitizeUserThemeConfig(config);

  // 1. User-crafted Custom Theme (100% derived from user gradient + accent, zero purple residue)
  if (clean.presetId === 'custom') {
    const custom = clean.custom ?? DEFAULT_CUSTOM_PALETTE;
    const isDark = custom.baseMode === 'dark';
    const from = normalizeHexColor(
      custom.gradientFrom,
      isDark ? '#161A33' : '#E0EFFA'
    );
    const to = normalizeHexColor(
      custom.gradientTo,
      isDark ? '#0E1424' : '#F0F8FD'
    );
    const accent = normalizeHexColor(custom.accentHex, '#3B82F6');

    const canvasFrom = isDark
      ? mixHex(from, '#090D16', 0.24)
      : mixHex(from, '#FFFFFF', 0.22);
    const canvasTo = isDark
      ? mixHex(to, '#070A12', 0.24)
      : mixHex(to, '#FFFFFF', 0.30);
    const darkSurface = isDark
      ? mixHex(mixHex(from, to, 0.45), '#090D16', 0.30)
      : mixHex(accent, '#0F172A', 0.84);
    const darkElevated = mixHex(darkSurface, '#FFFFFF', 0.065);

    const glassBg = isDark
      ? hexToRgba(darkSurface, 0.78)
      : hexToRgba(mixHex('#FFFFFF', from, 0.22), 0.74);
    const glassBgElevated = isDark
      ? hexToRgba(darkElevated, 0.90)
      : hexToRgba(mixHex('#FFFFFF', to, 0.14), 0.88);
    const sidebarBg = isDark
      ? hexToRgba(mixHex(darkSurface, '#070A12', 0.20), 0.84)
      : hexToRgba(mixHex('#FFFFFF', from, 0.30), 0.78);
    const surfaceTint = isDark
      ? hexToRgba(mixHex(to, '#080B12', 0.32), 0.76)
      : hexToRgba(mixHex('#FFFFFF', to, 0.42), 0.56);
    const glassBorder = isDark
      ? 'rgba(255, 255, 255, 0.08)'
      : hexToRgba(accent, 0.16);
    const glassSpecular = isDark
      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'
      : 'inset 0 1px 0 rgba(255, 255, 255, 0.72)';

    const accentHover = isDark
      ? mixHex(accent, '#FFFFFF', 0.14)
      : mixHex(accent, '#0F172A', 0.16);
    const chartPrimary = isDark ? mixHex(accent, '#FFFFFF', 0.22) : accent;
    const chartSecondary = isDark ? accent : mixHex(accent, '#FFFFFF', 0.32);

    return {
      presetId: 'custom',
      label: 'Custom',
      baseMode: custom.baseMode,
      gradientFrom: from,
      gradientTo: to,
      swatchFrom: from,
      swatchTo: to,
      accentHex: accent,
      cssVars: {
        '--sw-canvas-bg': `linear-gradient(135deg, ${canvasFrom} 0%, ${canvasTo} 100%)`,
        '--sw-ambient-rgb': hexToRgbTriplet(accent),
        '--sw-glass-bg': glassBg,
        '--sw-glass-bg-elevated': glassBgElevated,
        '--sw-sidebar-bg': sidebarBg,
        '--sw-surface-tint': surfaceTint,
        '--sw-glass-border': glassBorder,
        '--sw-glass-specular': glassSpecular,
        '--sw-accent': accent,
        '--sw-accent-hover': accentHover,
        '--sw-accent-soft': hexToRgba(accent, isDark ? 0.22 : 0.14),
        '--sw-accent-soft-strong': hexToRgba(accent, isDark ? 0.30 : 0.22),
        '--sw-accent-text': resolveAccentText(accent, isDark),
        '--sw-accent-fg': resolveAccentForeground(accent),
        '--sw-accent-border': hexToRgba(accent, isDark ? 0.36 : 0.28),
        '--sw-accent-ring': hexToRgba(accent, isDark ? 0.44 : 0.34),
        '--sw-dark-surface': darkSurface,
        '--sw-dark-elevated': darkElevated,
        '--sw-chart-primary': chartPrimary,
        '--sw-chart-secondary': chartSecondary,
      },
    };
  }

  const preset = PRESET_MAP.get(clean.presetId) ?? LIGHT_THEME_PRESETS[0];
  const isDark = preset.baseMode === 'dark';

  // 2. Default Muted Helios themes — preserve exact original Muted Helios palette
  if (preset.isDefault) {
    if (isDark) {
      return {
        presetId: 'helios-dark',
        label: preset.label,
        baseMode: 'dark',
        gradientFrom: preset.gradientFrom,
        gradientTo: preset.gradientTo,
        swatchFrom: preset.swatchFrom,
        swatchTo: preset.swatchTo,
        accentHex: '#8E6889',
        cssVars: {
          '--sw-canvas-bg': `linear-gradient(135deg, ${preset.gradientFrom} 0%, ${preset.gradientTo} 100%)`,
          '--sw-ambient-rgb': '166, 123, 160',
          '--sw-glass-bg': 'rgba(28, 23, 32, 0.78)',
          '--sw-glass-bg-elevated': 'rgba(36, 30, 41, 0.90)',
          '--sw-sidebar-bg': 'rgba(22, 20, 25, 0.84)',
          '--sw-surface-tint': 'rgba(19, 17, 21, 0.78)',
          '--sw-glass-border': 'rgba(255, 255, 255, 0.08)',
          '--sw-glass-specular': 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          '--sw-accent': '#8E6889',
          '--sw-accent-hover': '#9D7698',
          '--sw-accent-soft': 'rgba(166, 123, 160, 0.22)',
          '--sw-accent-soft-strong': 'rgba(166, 123, 160, 0.32)',
          '--sw-accent-text': '#C8A2C0',
          '--sw-accent-fg': '#FFFFFF',
          '--sw-accent-border': 'rgba(201, 158, 194, 0.28)',
          '--sw-accent-ring': 'rgba(201, 158, 194, 0.42)',
          '--sw-dark-surface': '#1C1720',
          '--sw-dark-elevated': '#241E29',
          '--sw-chart-primary': '#C99EC2',
          '--sw-chart-secondary': '#8E6889',
        },
      };
    }

    return {
      presetId: 'helios-light',
      label: preset.label,
      baseMode: 'light',
      gradientFrom: preset.gradientFrom,
      gradientTo: preset.gradientTo,
      swatchFrom: preset.swatchFrom,
      swatchTo: preset.swatchTo,
      accentHex: '#7E5A79',
      cssVars: {
        '--sw-canvas-bg': `linear-gradient(135deg, ${preset.gradientFrom} 0%, ${preset.gradientTo} 100%)`,
        '--sw-ambient-rgb': '132, 94, 125',
        '--sw-glass-bg': 'rgba(252, 251, 253, 0.78)',
        '--sw-glass-bg-elevated': 'rgba(252, 251, 253, 0.92)',
        '--sw-sidebar-bg': 'rgba(252, 251, 253, 0.82)',
        '--sw-surface-tint': 'rgba(243, 239, 245, 0.62)',
        '--sw-glass-border': 'rgba(132, 94, 125, 0.16)',
        '--sw-glass-specular': 'inset 0 1px 0 rgba(255, 255, 255, 0.75)',
        '--sw-accent': '#7E5A79',
        '--sw-accent-hover': '#6D4C68',
        '--sw-accent-soft': 'rgba(132, 94, 125, 0.14)',
        '--sw-accent-soft-strong': 'rgba(132, 94, 125, 0.22)',
        '--sw-accent-text': '#6D4764',
        '--sw-accent-fg': '#FFFFFF',
        '--sw-accent-border': 'rgba(132, 94, 125, 0.26)',
        '--sw-accent-ring': 'rgba(132, 94, 125, 0.34)',
        '--sw-dark-surface': '#1C1720',
        '--sw-dark-elevated': '#241E29',
        '--sw-chart-primary': '#845E7D',
        '--sw-chart-secondary': '#B98EB3',
      },
    };
  }

  // 3. Curated Light Pastel & Dark Gradient presets (100% derived from preset hue, zero purple residue)
  const darkSurface = isDark
    ? mixHex(mixHex(preset.gradientFrom, preset.gradientTo, 0.42), '#090D16', 0.28)
    : mixHex(preset.accentHex, '#0F172A', 0.84);
  const darkElevated = mixHex(darkSurface, '#FFFFFF', 0.065);

  const glassBg = isDark
    ? hexToRgba(darkSurface, 0.78)
    : hexToRgba(mixHex('#FFFFFF', preset.gradientFrom, 0.22), 0.74);
  const glassBgElevated = isDark
    ? hexToRgba(darkElevated, 0.90)
    : hexToRgba(mixHex('#FFFFFF', preset.gradientTo, 0.14), 0.88);
  const sidebarBg = isDark
    ? hexToRgba(mixHex(darkSurface, '#070A12', 0.20), 0.84)
    : hexToRgba(mixHex('#FFFFFF', preset.gradientFrom, 0.30), 0.78);
  const surfaceTint = isDark
    ? hexToRgba(mixHex(preset.gradientTo, '#080B12', 0.32), 0.76)
    : hexToRgba(mixHex('#FFFFFF', preset.gradientTo, 0.42), 0.56);
  const glassBorder = isDark
    ? 'rgba(255, 255, 255, 0.08)'
    : hexToRgba(preset.accentHex, 0.16);
  const glassSpecular = isDark
    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'
    : 'inset 0 1px 0 rgba(255, 255, 255, 0.72)';

  const accentHover = isDark
    ? mixHex(preset.accentHex, '#FFFFFF', 0.14)
    : mixHex(preset.accentHex, '#0F172A', 0.16);
  const chartPrimary = isDark
    ? mixHex(preset.accentHex, '#FFFFFF', 0.22)
    : preset.accentHex;
  const chartSecondary = isDark
    ? preset.accentHex
    : mixHex(preset.accentHex, '#FFFFFF', 0.32);

  return {
    presetId: preset.id,
    label: preset.label,
    baseMode: preset.baseMode,
    gradientFrom: preset.gradientFrom,
    gradientTo: preset.gradientTo,
    swatchFrom: preset.swatchFrom,
    swatchTo: preset.swatchTo,
    accentHex: preset.accentHex,
    cssVars: {
      '--sw-canvas-bg': `linear-gradient(135deg, ${preset.gradientFrom} 0%, ${preset.gradientTo} 100%)`,
      '--sw-ambient-rgb': hexToRgbTriplet(preset.accentHex),
      '--sw-glass-bg': glassBg,
      '--sw-glass-bg-elevated': glassBgElevated,
      '--sw-sidebar-bg': sidebarBg,
      '--sw-surface-tint': surfaceTint,
      '--sw-glass-border': glassBorder,
      '--sw-glass-specular': glassSpecular,
      '--sw-accent': preset.accentHex,
      '--sw-accent-hover': accentHover,
      '--sw-accent-soft': hexToRgba(preset.accentHex, isDark ? 0.22 : 0.14),
      '--sw-accent-soft-strong': hexToRgba(preset.accentHex, isDark ? 0.30 : 0.22),
      '--sw-accent-text': resolveAccentText(preset.accentHex, isDark),
      '--sw-accent-fg': resolveAccentForeground(preset.accentHex),
      '--sw-accent-border': hexToRgba(preset.accentHex, isDark ? 0.36 : 0.28),
      '--sw-accent-ring': hexToRgba(preset.accentHex, isDark ? 0.44 : 0.34),
      '--sw-dark-surface': darkSurface,
      '--sw-dark-elevated': darkElevated,
      '--sw-chart-primary': chartPrimary,
      '--sw-chart-secondary': chartSecondary,
    },
  };
}

/**
 * Applies the resolved user theme immediately to `document.documentElement` (0ms):
 * - Toggles `.dark` based strictly on `baseMode === 'dark'`
 * - Sets all lightweight CSS custom properties (accents + theme-tinted dark surfaces)
 *   without heavy blur or fixed background layers.
 */
export function applyUserThemeToDocument(
  config: UserThemeConfig,
  doc?: Document | null
): ResolvedThemeTokens {
  const resolved = resolveThemeCssVariables(config);
  const targetDoc =
    doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc?.documentElement) return resolved;

  const root = targetDoc.documentElement;
  root.classList.toggle('dark', resolved.baseMode === 'dark');
  root.style.colorScheme = resolved.baseMode;
  root.dataset.clTheme = resolved.presetId;

  (Object.keys(resolved.cssVars) as Array<keyof ThemeCssVariables>).forEach(
    (varName) => {
      root.style.setProperty(varName, resolved.cssVars[varName]);
    }
  );

  return resolved;
}
