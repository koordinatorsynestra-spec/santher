'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { BrandMark } from '@/components/brand-mark';
import { SanterKineticCanvas } from '@/components/santer-kinetic-canvas';
import { useTheme } from '@/components/theme-provider';

const PORTAL_EASE = [0.22, 1, 0.36, 1] as const;

function formatWibClock(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const ss = parts.find((p) => p.type === 'second')?.value ?? '00';
  return `${hh}:${mm}:${ss}`;
}

/**
 * Fixed-capsule monochrome theme toggle (96px x 34px, 3px symmetric inner padding).
 * Sliding 28px knob uses deterministic spring x-offset (0px Dark <-> 62px Light) inside overflow-hidden.
 */
function PortalThemePill({
  isDark,
  onToggle,
}: {
  isDark: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Switch portal to Light mode' : 'Switch portal to Dark mode'}
      onClick={onToggle}
      className={`relative inline-flex h-[34px] w-[96px] shrink-0 items-center overflow-hidden rounded-full border p-[3px] transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 ${
        isDark
          ? 'border-white/15 bg-zinc-950/90 text-zinc-200 focus-visible:outline-white'
          : 'border-zinc-900/15 bg-white/90 text-zinc-800 shadow-sm focus-visible:outline-zinc-900'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 flex items-center font-mono text-[9.5px] font-semibold tracking-[0.16em] uppercase transition-opacity duration-200 ${
          isDark
            ? 'right-3 text-zinc-300'
            : 'left-3 text-zinc-700'
        }`}
      >
        {isDark ? 'DARK' : 'LIGHT'}
      </span>

      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ x: isDark ? 0 : 62 }}
        transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }}
        className={`relative z-10 flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full shadow-sm ${
          isDark
            ? 'bg-white text-zinc-950'
            : 'bg-zinc-950 text-white'
        }`}
      >
        {isDark ? (
          <svg
            className="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
          </svg>
        ) : (
          <svg
            className="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2" />
            <path d="M12 20v2" />
            <path d="m4.93 4.93 1.41 1.41" />
            <path d="m17.66 17.66 1.41 1.41" />
            <path d="M2 12h2" />
            <path d="M20 12h2" />
          </svg>
        )}
      </motion.span>
    </button>
  );
}

export default function HomePage() {
  const { setTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();

  // Default first-visit experience directly to Obsidian Dark Mode (#08080A) matching /login
  const [portalMode, setPortalMode] = useState<'dark' | 'light'>('dark');
  const [wibTime, setWibTime] = useState<string>('--:--:--');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('sw_theme');
      const resolved = saved === 'light' ? 'light' : 'dark';
      setPortalMode(resolved);
      setTheme(resolved);
    } catch {
      setPortalMode('dark');
      setTheme('dark');
    }

    const syncClock = () => setWibTime(formatWibClock(new Date()));
    syncClock();
    const timer = window.setInterval(syncClock, 1000);
    return () => window.clearInterval(timer);
  }, [setTheme]);

  const isDark = portalMode === 'dark';

  function handleToggleTheme() {
    const next = isDark ? 'light' : 'dark';
    setPortalMode(next);
    setTheme(next);
  }

  const reveal = prefersReducedMotion
    ? { initial: { opacity: 1, y: 0 }, animate: { opacity: 1, y: 0 } }
    : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 } };

  return (
    <main
      className={`relative h-screen w-screen overflow-hidden select-none transition-colors duration-500 supports-[height:100dvh]:h-[100dvh] ${
        isDark ? 'bg-[#08080A] text-zinc-50' : 'bg-[#F5F4F0] text-zinc-950'
      }`}
    >
      {/* Full-Bleed Interactive Kinetic Vector Field */}
      <SanterKineticCanvas isDark={isDark} />

      {/* Calibrated Radial Center Vignette so Center Typography Remains Razor-Sharp */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-[1] transition-opacity duration-500 ${
          isDark
            ? 'bg-[radial-gradient(ellipse_56%_46%_at_50%_50%,rgba(8,8,10,0.92),rgba(8,8,10,0.52)_58%,transparent_86%)]'
            : 'bg-[radial-gradient(ellipse_56%_46%_at_50%_50%,rgba(245,244,240,0.92),rgba(245,244,240,0.52)_58%,transparent_86%)]'
        }`}
      />

      {/* 3-Zone Architectural Portal Chrome */}
      <div className="pointer-events-none relative z-10 flex h-full w-full flex-col justify-between">
        {/* ZONE 1 — Top Bar */}
        <header className="flex shrink-0 items-center justify-between px-6 pt-6 sm:px-10 sm:pt-8">
          <div className="pointer-events-auto flex items-center gap-3">
            <BrandMark className="h-8 w-8" />
            <span
              className={`font-mono text-[11px] font-semibold tracking-[0.22em] uppercase ${
                isDark ? 'text-zinc-100' : 'text-zinc-950'
              }`}
            >
              SANTER
            </span>
          </div>

          <div className="pointer-events-auto">
            <PortalThemePill isDark={isDark} onToggle={handleToggleTheme} />
          </div>
        </header>

        {/* ZONE 2 — Sculptural Centerpiece */}
        <section
          aria-label="Santer Workspace Portal"
          className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center"
        >
          <motion.div
            {...reveal}
            transition={{ duration: 0.6, ease: PORTAL_EASE }}
            className="flex max-w-full flex-col items-center"
          >
            {/* Massive Sculptural Display Wordmark */}
            <h1
              className={`text-[clamp(4.25rem,13vw,10.5rem)] leading-[0.88] font-bold tracking-[-0.055em] transition-colors duration-300 ${
                isDark ? 'text-white' : 'text-zinc-950'
              }`}
            >
              SANTER
            </h1>

            {/* Crisp Secondary Architectural Subtitle */}
            <p
              className={`mt-4 font-mono text-[12px] font-medium tracking-[0.44em] uppercase sm:text-[13px] ${
                isDark ? 'text-zinc-300' : 'text-zinc-700'
              }`}
            >
              WORKSPACE
            </p>

            {/* Single Confident Gateway CTA (/login) */}
            <div className="pointer-events-auto mt-10">
              <Link
                href="/login"
                className={`group inline-flex items-center gap-4 rounded-full py-2 pr-2 pl-6 text-[13px] font-semibold tracking-[-0.01em] transition-[background-color,transform,box-shadow] duration-200 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-4 ${
                  isDark
                    ? 'bg-white text-zinc-950 shadow-[0_14px_38px_-10px_rgba(255,255,255,0.28)] hover:bg-zinc-200 focus-visible:outline-white'
                    : 'bg-zinc-950 text-white shadow-[0_14px_34px_-10px_rgba(24,24,27,0.38)] hover:bg-zinc-800 focus-visible:outline-zinc-950'
                }`}
              >
                <span>Enter Workspace</span>
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition-transform duration-200 group-hover:translate-x-0.5 ${
                    isDark
                      ? 'bg-[#18181B] text-white'
                      : 'bg-white text-zinc-950'
                  }`}
                >
                  <svg
                    className="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 12h13" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </span>
              </Link>
            </div>
          </motion.div>
        </section>

        {/* ZONE 3 — Bottom Hairline Status Strip */}
        <footer className="flex shrink-0 items-center justify-between px-6 pb-6 font-mono text-[10px] tracking-[0.16em] uppercase sm:px-10 sm:pb-8">
          <div
            className={`tabular-nums ${
              isDark ? 'text-zinc-400' : 'text-zinc-600'
            }`}
          >
            WIB · {wibTime}
          </div>

          <div
            className={isDark ? 'text-zinc-500' : 'text-zinc-600'}
          >
            © 2026 SANTER
          </div>
        </footer>
      </div>
    </main>
  );
}
