import { describe, expect, it } from 'vitest';
import {
  ALL_THEME_PRESETS,
  DARK_THEME_PRESETS,
  LIGHT_THEME_PRESETS,
  applyUserThemeToDocument,
  getUserThemeStorageKey,
  loadUserThemeConfig,
  resolveThemeCssVariables,
  saveUserThemeConfig,
  type StorageLike,
  type UserThemeConfig,
} from '@/lib/theme-presets';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('Per-User Discord-Style Theme Engine (lib/theme-presets.ts)', () => {
  it('provides 8 Light themes and 8 Dark themes with exact required preset IDs', () => {
    expect(LIGHT_THEME_PRESETS).toHaveLength(8);
    expect(DARK_THEME_PRESETS).toHaveLength(8);
    expect(ALL_THEME_PRESETS).toHaveLength(16);

    expect(LIGHT_THEME_PRESETS.map((p) => p.id)).toEqual([
      'helios-light',
      'mint-breeze',
      'sunset-peach',
      'periwinkle-mist',
      'sakura-blush',
      'sky-glacier',
      'warm-cream',
      'sage-linen',
    ]);
    expect(DARK_THEME_PRESETS.map((p) => p.id)).toEqual([
      'helios-dark',
      'midnight-indigo',
      'crimson-velvet',
      'emerald-forest',
      'oceanic-teal',
      'cyber-aurora',
      'espresso-bronze',
      'royal-sapphire',
    ]);
  });

  it('isolates saved themes strictly per userId (userA never overwrites userB)', () => {
    const storage = createMemoryStorage();

    expect(getUserThemeStorageKey('userA')).toBe('sw_user_theme_v1_userA');
    expect(getUserThemeStorageKey('userB')).toBe('sw_user_theme_v1_userB');
    expect(getUserThemeStorageKey(null)).toBe('sw_user_theme_v1_default');

    const userAConfig: UserThemeConfig = { presetId: 'cyber-aurora' };
    const userBConfig: UserThemeConfig = { presetId: 'mint-breeze' };

    saveUserThemeConfig('userA', userAConfig, storage);
    saveUserThemeConfig('userB', userBConfig, storage);

    expect(loadUserThemeConfig('userA', storage)).toEqual({
      presetId: 'cyber-aurora',
    });
    expect(loadUserThemeConfig('userB', storage)).toEqual({
      presetId: 'mint-breeze',
    });

    // A third user with no saved preference gets default without reading userA/userB
    expect(loadUserThemeConfig('userC', storage)).toEqual({
      presetId: 'helios-light',
    });
  });

  it('resolves baseMode (dark/light) cleanly and toggles .dark on documentElement', () => {
    const classSet = new Set<string>();
    const styleProps = new Map<string, string>();
    const fakeDoc = {
      documentElement: {
        classList: {
          toggle: (cls: string, force?: boolean) => {
            if (force) classSet.add(cls);
            else classSet.delete(cls);
            return classSet.has(cls);
          },
        },
        style: {
          colorScheme: '',
          setProperty: (name: string, val: string) => {
            styleProps.set(name, val);
          },
        },
        dataset: {} as Record<string, string>,
      },
    } as unknown as Document;

    const darkResolved = applyUserThemeToDocument(
      { presetId: 'midnight-indigo' },
      fakeDoc
    );
    expect(darkResolved.baseMode).toBe('dark');
    expect(classSet.has('dark')).toBe(true);
    expect(fakeDoc.documentElement.style.colorScheme).toBe('dark');
    expect(styleProps.get('--sw-canvas-bg')).toContain('linear-gradient');
    expect(styleProps.get('--sw-dark-surface')).not.toBe('#1C1720');

    const lightResolved = applyUserThemeToDocument(
      { presetId: 'sakura-blush' },
      fakeDoc
    );
    expect(lightResolved.baseMode).toBe('light');
    expect(classSet.has('dark')).toBe(false);
    expect(fakeDoc.documentElement.style.colorScheme).toBe('light');
  });

  it('preserves default Muted Helios values for helios-light and helios-dark', () => {
    const lightDefault = resolveThemeCssVariables({ presetId: 'helios-light' });
    expect(lightDefault.cssVars['--sw-accent']).toBe('#7E5A79');
    expect(lightDefault.cssVars['--sw-accent-text']).toBe('#6D4764');
    expect(lightDefault.cssVars['--sw-accent-fg']).toBe('#FFFFFF');
    expect(lightDefault.cssVars['--sw-dark-surface']).toBe('#1C1720');

    const darkDefault = resolveThemeCssVariables({ presetId: 'helios-dark' });
    expect(darkDefault.cssVars['--sw-accent']).toBe('#8E6889');
    expect(darkDefault.cssVars['--sw-accent-text']).toBe('#C8A2C0');
    expect(darkDefault.cssVars['--sw-accent-fg']).toBe('#FFFFFF');
    expect(darkDefault.cssVars['--sw-dark-surface']).toBe('#1C1720');
    expect(darkDefault.cssVars['--sw-dark-elevated']).toBe('#241E29');
  });

  it('updates --sw-accent, --sw-accent-soft, --sw-accent-text, and --sw-dark-surface cleanly for blue custom theme (#1A27DB)', () => {
    const resolved = resolveThemeCssVariables({
      presetId: 'custom',
      custom: {
        baseMode: 'dark',
        gradientFrom: '#0F1736',
        gradientTo: '#0A1024',
        accentHex: '#1A27DB',
      },
    });

    expect(resolved.presetId).toBe('custom');
    expect(resolved.baseMode).toBe('dark');
    expect(resolved.cssVars['--sw-accent']).toBe('#1A27DB');
    expect(resolved.cssVars['--sw-accent']).not.toBe('#7E5A79');
    expect(resolved.cssVars['--sw-accent-soft']).toBe('rgba(26, 39, 219, 0.22)');
    expect(resolved.cssVars['--sw-accent-text']).not.toBe('#C8A2C0');
    expect(resolved.cssVars['--sw-accent-fg']).toBe('#FFFFFF');
    expect(resolved.cssVars['--sw-accent-border']).toBe(
      'rgba(26, 39, 219, 0.36)'
    );
    expect(resolved.cssVars['--sw-accent-ring']).toBe(
      'rgba(26, 39, 219, 0.44)'
    );
    expect(resolved.cssVars['--sw-dark-surface']).toMatch(/^#[0-9A-F]{6}$/);
    expect(resolved.cssVars['--sw-dark-surface']).not.toBe('#1C1720');
    expect(resolved.cssVars['--sw-dark-elevated']).not.toBe('#241E29');
  });

  it('updates dark-surface and accent tokens away from #7E5A79 / #1C1720 for oceanic-teal and emerald-forest', () => {
    const teal = resolveThemeCssVariables({ presetId: 'oceanic-teal' });
    const emerald = resolveThemeCssVariables({ presetId: 'emerald-forest' });

    for (const theme of [teal, emerald]) {
      expect(theme.baseMode).toBe('dark');
      expect(theme.cssVars['--sw-accent']).not.toBe('#7E5A79');
      expect(theme.cssVars['--sw-accent']).not.toBe('#8E6889');
      expect(theme.cssVars['--sw-accent-soft']).not.toContain('166, 123, 160');
      expect(theme.cssVars['--sw-accent-text']).not.toBe('#C8A2C0');
      expect(theme.cssVars['--sw-dark-surface']).not.toBe('#1C1720');
      expect(theme.cssVars['--sw-dark-elevated']).not.toBe('#241E29');
    }

    expect(teal.cssVars['--sw-dark-surface']).not.toBe(
      emerald.cssVars['--sw-dark-surface']
    );
  });

  it('produces zero Helios purple residues across all 14 non-Helios presets & custom palettes', () => {
    const FORBIDDEN_PURPLE_TOKENS = [
      '#7E5A79',
      '#8E6889',
      '#1C1720',
      '#241E29',
      '#2A1F2D',
      '#845E7D',
      '132, 94, 125',
      '166, 123, 160',
    ];

    const nonHeliosPresets = ALL_THEME_PRESETS.filter((p) => !p.isDefault);
    expect(nonHeliosPresets).toHaveLength(14);

    const configsToVerify: UserThemeConfig[] = [
      ...nonHeliosPresets.map((p) => ({ presetId: p.id })),
      {
        presetId: 'custom',
        custom: {
          baseMode: 'light',
          gradientFrom: '#DDF4FF',
          gradientTo: '#F0FAFF',
          accentHex: '#0284C7',
        },
      },
      {
        presetId: 'custom',
        custom: {
          baseMode: 'dark',
          gradientFrom: '#0F241C',
          gradientTo: '#0A1712',
          accentHex: '#10B981',
        },
      },
    ];

    for (const cfg of configsToVerify) {
      const resolved = resolveThemeCssVariables(cfg);
      const tokenValues = [
        resolved.cssVars['--sw-accent'],
        resolved.cssVars['--sw-accent-soft'],
        resolved.cssVars['--sw-accent-soft-strong'],
        resolved.cssVars['--sw-glass-bg'],
        resolved.cssVars['--sw-glass-bg-elevated'],
        resolved.cssVars['--sw-sidebar-bg'],
        resolved.cssVars['--sw-dark-surface'],
        resolved.cssVars['--sw-dark-elevated'],
        resolved.cssVars['--sw-chart-primary'],
        resolved.cssVars['--sw-chart-secondary'],
        resolved.cssVars['--sw-ambient-rgb'],
      ];
      for (const val of tokenValues) {
        const upper = val.toUpperCase();
        for (const forbidden of FORBIDDEN_PURPLE_TOKENS) {
          expect(upper).not.toContain(forbidden.toUpperCase());
        }
      }
    }
  });

  it('auto-computes WCAG foreground contrast --sw-accent-fg for bright and deep custom accents', () => {
    const brightYellow = resolveThemeCssVariables({
      presetId: 'custom',
      custom: {
        baseMode: 'dark',
        gradientFrom: '#1E293B',
        gradientTo: '#0F172A',
        accentHex: '#FDE047',
      },
    });
    expect(brightYellow.cssVars['--sw-accent-fg']).toBe('#0F172A');

    const deepCobalt = resolveThemeCssVariables({
      presetId: 'custom',
      custom: {
        baseMode: 'light',
        gradientFrom: '#DBEAFE',
        gradientTo: '#EFF6FF',
        accentHex: '#1D4ED8',
      },
    });
    expect(deepCobalt.cssVars['--sw-accent-fg']).toBe('#FFFFFF');
  });
});
