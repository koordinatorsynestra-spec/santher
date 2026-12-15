'use client';

import React, { useEffect, useState } from 'react';
import {
  DARK_THEME_PRESETS,
  DEFAULT_CUSTOM_PALETTE,
  LIGHT_THEME_PRESETS,
  resolveThemeCssVariables,
  type CustomThemePalette,
  type ThemeBaseMode,
  type ThemePresetDefinition,
  type UserThemeConfig,
} from '@/lib/theme-presets';

export interface ThemeCustomizerModalProps {
  open: boolean;
  onClose: () => void;
  config: UserThemeConfig;
  onChange: (next: UserThemeConfig) => void;
}

function CheckBadge() {
  return (
    <span
      style={{
        backgroundColor: 'var(--sw-accent-fg)',
        color: 'var(--sw-accent)',
      }}
      className="flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
    >
      <svg
        className="h-3 w-3"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </span>
  );
}

function PresetSwatchTile({
  preset,
  active,
  onSelect,
}: {
  preset: ThemePresetDefinition;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      title={preset.label}
      aria-label={preset.label}
      aria-pressed={active}
      style={{
        backgroundImage: `linear-gradient(135deg, ${preset.swatchFrom} 0%, ${preset.swatchTo} 100%)`,
        ...(active
          ? {
              borderColor: 'var(--sw-accent)',
              boxShadow:
                '0 0 0 2px var(--sw-accent), 0 0 12px var(--sw-accent-ring)',
            }
          : undefined),
      }}
      className={`group relative flex h-12 w-full items-center justify-center rounded-2xl border transition-transform duration-150 hover:scale-[1.04] active:scale-95 focus:outline-none ${
        active
          ? 'ring-offset-transparent'
          : 'border-black/10 dark:border-white/15'
      }`}
    >
      {/* Accent corner dot */}
      <span
        aria-hidden="true"
        style={{ backgroundColor: preset.accentHex }}
        className="absolute bottom-1.5 right-1.5 h-2.5 w-2.5 rounded-full border border-white/80 shadow-sm"
      />
      {active && <CheckBadge />}
      <span className="sr-only">{preset.label}</span>
    </button>
  );
}

export function ThemeCustomizerModal({
  open,
  onClose,
  config,
  onChange,
}: ThemeCustomizerModalProps) {
  const [showCustomEditor, setShowCustomEditor] = useState(
    config.presetId === 'custom'
  );

  useEffect(() => {
    if (!open) return;
    if (config.presetId === 'custom') {
      setShowCustomEditor(true);
    }
  }, [open, config.presetId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const resolved = resolveThemeCssVariables(config);
  const customPalette: CustomThemePalette =
    config.custom ?? DEFAULT_CUSTOM_PALETTE;
  const isCustomActive = config.presetId === 'custom';

  const handleSelectPreset = (preset: ThemePresetDefinition) => {
    onChange({
      presetId: preset.id,
      ...(config.custom ? { custom: config.custom } : {}),
    });
  };

  const handleActivateCustom = () => {
    setShowCustomEditor(true);
    onChange({
      presetId: 'custom',
      custom: customPalette,
    });
  };

  const handlePatchCustom = (patch: Partial<CustomThemePalette>) => {
    const nextCustom: CustomThemePalette = {
      ...customPalette,
      ...patch,
    };
    onChange({
      presetId: 'custom',
      custom: nextCustom,
    });
  };

  const handleSwitchCustomBaseMode = (nextMode: ThemeBaseMode) => {
    // Provide clean neutral default gradient pair when switching baseMode if still on opposite mode defaults
    const nextFrom =
      nextMode === 'light' && customPalette.baseMode === 'dark'
        ? '#E0EFFA'
        : nextMode === 'dark' && customPalette.baseMode === 'light'
          ? '#121E33'
          : customPalette.gradientFrom;
    const nextTo =
      nextMode === 'light' && customPalette.baseMode === 'dark'
        ? '#F0F8FD'
        : nextMode === 'dark' && customPalette.baseMode === 'light'
          ? '#0B1322'
          : customPalette.gradientTo;

    handlePatchCustom({
      baseMode: nextMode,
      gradientFrom: nextFrom,
      gradientTo: nextTo,
    });
  };

  const handleResetDefault = () => {
    setShowCustomEditor(false);
    onChange({
      presetId: resolved.baseMode === 'dark' ? 'helios-dark' : 'helios-light',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sw-theme-modal-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          borderColor: 'var(--sw-modal-border)',
        }}
        className="sw-portal sw-modal-surface w-full max-w-[460px] max-h-[88vh] overflow-y-auto rounded-[24px] border p-5 text-zinc-900 dark:text-slate-100 space-y-4"
      >
        {/* Header */}
        <div
          style={{ borderColor: 'var(--sw-glass-border)' }}
          className="flex items-start justify-between gap-3 border-b pb-3.5"
        >
          <div className="space-y-0.5">
            <h2
              id="sw-theme-modal-title"
              className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-white"
            >
              Tema Tampilan Personal
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Atur warna workspace khusus untuk akunmu
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan tema"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-black/5 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
          >
            &times;
          </button>
        </div>

        {/* Active Theme Preview Strip (Atmospheric Glass Live Preview) */}
        <div
          style={{
            background: resolved.cssVars['--sw-canvas-bg'],
            borderColor: resolved.cssVars['--sw-glass-border'],
          }}
          className="rounded-2xl border p-2.5 space-y-2"
        >
          <div
            style={{
              background: resolved.cssVars['--sw-glass-bg'],
              borderColor: resolved.cssVars['--sw-glass-border'],
              boxShadow: resolved.cssVars['--sw-glass-specular'],
            }}
            className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 backdrop-blur-md"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                style={{
                  backgroundImage: `linear-gradient(135deg, ${resolved.swatchFrom} 0%, ${resolved.swatchTo} 100%)`,
                  borderColor: resolved.cssVars['--sw-accent-border'],
                }}
                className="h-8 w-8 shrink-0 rounded-xl border shadow-sm"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-zinc-900 dark:text-white">
                  {resolved.label}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Mode {resolved.baseMode === 'dark' ? 'Gelap (Dark)' : 'Terang (Light)'} · Tersimpan otomatis
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetDefault}
              style={{
                borderColor: resolved.cssVars['--sw-accent-border'],
                color: resolved.cssVars['--sw-accent-text'],
                backgroundColor: resolved.cssVars['--sw-accent-soft'],
              }}
              className="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-85"
            >
              Reset Default
            </button>
          </div>

          {/* Mini Surface + Active Pill + Text Contrast + Chart Ramp Strip */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                style={{
                  backgroundColor: resolved.cssVars['--sw-accent'],
                  color: resolved.cssVars['--sw-accent-fg'],
                }}
                className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold shadow-sm"
              >
                Tombol Aktif
              </span>
              <span
                style={{
                  backgroundColor: resolved.cssVars['--sw-accent-soft'],
                  color: resolved.cssVars['--sw-accent-text'],
                  borderColor: resolved.cssVars['--sw-accent-border'],
                }}
                className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
              >
                Label Aksen
              </span>
            </div>
            <div className="flex items-center gap-1" aria-hidden="true">
              <span
                style={{ backgroundColor: resolved.cssVars['--sw-chart-primary'] }}
                className="h-2.5 w-4 rounded-full"
              />
              <span
                style={{ backgroundColor: resolved.cssVars['--sw-chart-secondary'] }}
                className="h-2.5 w-2.5 rounded-full"
              />
            </div>
          </div>
        </div>

        {/* Tile 1 — Custom Theme Swatch (Discord-style) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Custom Tema
            </span>
            <button
              type="button"
              onClick={() => setShowCustomEditor((prev) => !prev)}
              style={{ color: 'var(--sw-accent-text)' }}
              className="text-[11px] font-medium hover:underline"
            >
              {showCustomEditor ? 'Sembunyikan Editor' : 'Atur Warna'}
            </button>
          </div>

          <button
            type="button"
            onClick={handleActivateCustom}
            aria-pressed={isCustomActive}
            style={
              isCustomActive
                ? {
                    borderColor: 'var(--sw-accent)',
                    backgroundColor: 'var(--sw-accent-soft)',
                  }
                : undefined
            }
            className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-2.5 text-left transition-all ${
              isCustomActive
                ? ''
                : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.03] hover:border-zinc-300 dark:hover:border-white/20'
            }`}
          >
            <div className="flex items-center gap-3">
              <span
                style={{
                  backgroundImage: `linear-gradient(135deg, ${customPalette.gradientFrom} 0%, ${customPalette.gradientTo} 100%)`,
                  color: 'var(--sw-accent-fg)',
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/10 dark:border-white/15 shadow-sm"
              >
                <svg
                  className="h-4 w-4 drop-shadow"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
                  <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
                  <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
                  <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
                  <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
                </svg>
              </span>
              <div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                  Custom
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Racik gradien &amp; warna aksen pribadimu
                </p>
              </div>
            </div>
            {isCustomActive && <CheckBadge />}
          </button>

          {/* Inline Custom Color Pickers */}
          {showCustomEditor && (
            <div
              style={{
                background: 'var(--sw-glass-bg)',
                borderColor: 'var(--sw-glass-border)',
              }}
              className="rounded-2xl border p-3.5 space-y-3"
            >
              {/* Base Mode (Light vs Dark) */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                  Mode Dasar (Kontras Teks Otomatis)
                </span>
                <div
                  style={{ borderColor: 'var(--sw-glass-border)' }}
                  className="grid grid-cols-2 gap-1.5 rounded-xl border bg-black/[0.03] dark:bg-white/[0.04] p-1"
                >
                  <button
                    type="button"
                    onClick={() => handleSwitchCustomBaseMode('light')}
                    aria-pressed={customPalette.baseMode === 'light'}
                    style={
                      customPalette.baseMode === 'light'
                        ? {
                            backgroundColor: 'var(--sw-accent)',
                            color: 'var(--sw-accent-fg)',
                          }
                        : undefined
                    }
                    className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                      customPalette.baseMode === 'light'
                        ? 'shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5'
                    }`}
                  >
                    ☀ Terang (Light)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchCustomBaseMode('dark')}
                    aria-pressed={customPalette.baseMode === 'dark'}
                    style={
                      customPalette.baseMode === 'dark'
                        ? {
                            backgroundColor: 'var(--sw-accent)',
                            color: 'var(--sw-accent-fg)',
                          }
                        : undefined
                    }
                    className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                      customPalette.baseMode === 'dark'
                        ? 'shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5'
                    }`}
                  >
                    🌙 Gelap (Dark)
                  </button>
                </div>
              </div>

              {/* 3 Color Pickers: Gradient From, Gradient To, Accent */}
              <div className="grid grid-cols-3 gap-2">
                <label
                  style={{ borderColor: 'var(--sw-glass-border)' }}
                  className="flex flex-col gap-1 rounded-xl border bg-white/60 dark:bg-white/[0.05] p-2 cursor-pointer"
                >
                  <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                    Gradien 1
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={customPalette.gradientFrom}
                      onChange={(e) =>
                        handlePatchCustom({ gradientFrom: e.target.value })
                      }
                      aria-label="Warna Gradien 1"
                      className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate text-[10.5px] font-semibold uppercase tabular-nums text-zinc-700 dark:text-zinc-200">
                      {customPalette.gradientFrom}
                    </span>
                  </div>
                </label>

                <label
                  style={{ borderColor: 'var(--sw-glass-border)' }}
                  className="flex flex-col gap-1 rounded-xl border bg-white/60 dark:bg-white/[0.05] p-2 cursor-pointer"
                >
                  <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                    Gradien 2
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={customPalette.gradientTo}
                      onChange={(e) =>
                        handlePatchCustom({ gradientTo: e.target.value })
                      }
                      aria-label="Warna Gradien 2"
                      className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate text-[10.5px] font-semibold uppercase tabular-nums text-zinc-700 dark:text-zinc-200">
                      {customPalette.gradientTo}
                    </span>
                  </div>
                </label>

                <label
                  style={{ borderColor: 'var(--sw-glass-border)' }}
                  className="flex flex-col gap-1 rounded-xl border bg-white/60 dark:bg-white/[0.05] p-2 cursor-pointer"
                >
                  <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                    Aksen
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={customPalette.accentHex}
                      onChange={(e) =>
                        handlePatchCustom({ accentHex: e.target.value })
                      }
                      aria-label="Warna Aksen"
                      className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate text-[10.5px] font-semibold uppercase tabular-nums text-zinc-700 dark:text-zinc-200">
                      {customPalette.accentHex}
                    </span>
                  </div>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Row 1 — Light Pastel Themes (8 swatches) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Light Pastel Themes
            </span>
            <span className="text-[10.5px] text-zinc-400">8 Pilihan</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
            {LIGHT_THEME_PRESETS.map((preset) => (
              <PresetSwatchTile
                key={preset.id}
                preset={preset}
                active={config.presetId === preset.id}
                onSelect={() => handleSelectPreset(preset)}
              />
            ))}
          </div>
        </div>

        {/* Row 2 — Dark Gradient Themes (8 swatches) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Dark Gradient Themes
            </span>
            <span className="text-[10.5px] text-zinc-400">8 Pilihan</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
            {DARK_THEME_PRESETS.map((preset) => (
              <PresetSwatchTile
                key={preset.id}
                preset={preset}
                active={config.presetId === preset.id}
                onSelect={() => handleSelectPreset(preset)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
