'use client';

import { useEffect, useRef } from 'react';

/**
 * PixelPlayground
 * ---------------
 * A canvas-based, cursor-reactive pixel field.
 *
 * The pointer "paints" pixels into a grid; each painted cell glows, grows and
 * then decays back to rest. Clicking fires an expanding pixel ring. A faint
 * static weave is always visible so the surface reads as a grid even at rest.
 *
 * Design notes:
 * - Every cell colour is derived from its own coordinates (a weave), never from
 *   Math.random, so the texture looks intentional and is stable across repaints.
 * - Rendering is a single canvas with a pre-rendered base layer, so a full-screen
 *   field costs one drawImage plus the handful of cells that are actually lit.
 * - Honours prefers-reduced-motion: renders the static weave and never starts
 *   the animation loop.
 */

const LIGHT_PALETTE = ['#18181B', '#C2410C', '#047857', '#3843D0'];
const DARK_PALETTE = ['#FAFAF9', '#FBBF24', '#34D399', '#818CF8'];

// Fine-grained grid: an 8px cell carrying a 5px dot, i.e. a high-resolution
// halftone you can paint through without the cells ever reading as "blocks".
const CELL = 8;
const DOT = 5;
const GAP = (CELL - DOT) / 2;

// Brush + burst are expressed in cells, so they scale down with the grid to
// keep the same physical footprint (~64px brush, ~12px/frame ring).
const RADIUS = 8;
const BURST_SPEED = 1.5;
const BURST_BAND = 2.6;

const DECAY = 0.93;
const REST_THRESHOLD = 0.012;

interface PixelPlaygroundProps {
  className?: string;
}

export default function PixelPlayground({
  className = '',
}: PixelPlaygroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let dpr = 1;
    let intensity = new Float32Array(0);
    let baseLayer: HTMLCanvasElement | null = null;
    let raf = 0;
    let running = true;

    let pointerX = -9999;
    let pointerY = -9999;
    let pointerInside = false;
    let burst: { x: number; y: number; r: number } | null = null;

    let palette = LIGHT_PALETTE;

    // Pre-compute the brush footprint once (squared distance, no Math.hypot
    // inside the hot loop).
    const brush: Array<[number, number, number]> = [];
    for (let dr = -RADIUS; dr <= RADIUS; dr += 1) {
      for (let dc = -RADIUS; dc <= RADIUS; dc += 1) {
        const d2 = dc * dc + dr * dr;
        if (d2 > RADIUS * RADIUS) continue;
        brush.push([dc, dr, 1 - Math.sqrt(d2) / RADIUS]);
      }
    }

    const prefersDark = () =>
      document.documentElement.classList.contains('dark');

    const buildBaseLayer = () => {
      baseLayer = document.createElement('canvas');
      baseLayer.width = Math.max(1, Math.floor(width * dpr));
      baseLayer.height = Math.max(1, Math.floor(height * dpr));

      const bctx = baseLayer.getContext('2d');
      if (!bctx) return;

      bctx.scale(dpr, dpr);
      bctx.fillStyle = prefersDark()
        ? 'rgba(250, 250, 249, 0.05)'
        : 'rgba(24, 24, 27, 0.05)';

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          bctx.fillRect(c * CELL + GAP, r * CELL + GAP, DOT, DOT);
        }
      }
    };

    const paintStatic = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (baseLayer) ctx.drawImage(baseLayer, 0, 0, width, height);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);

      cols = Math.ceil(width / CELL) + 1;
      rows = Math.ceil(height / CELL) + 1;
      intensity = new Float32Array(cols * rows);
      palette = prefersDark() ? DARK_PALETTE : LIGHT_PALETTE;

      buildBaseLayer();
      paintStatic();
    };

    const frame = () => {
      if (!running) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (baseLayer) ctx.drawImage(baseLayer, 0, 0, width, height);

      // 1. Cursor brush
      if (pointerInside) {
        const pc = Math.floor(pointerX / CELL);
        const pr = Math.floor(pointerY / CELL);
        for (let i = 0; i < brush.length; i += 1) {
          const dc = brush[i][0];
          const dr = brush[i][1];
          const falloff = brush[i][2];
          const c = pc + dc;
          const r = pr + dr;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const idx = r * cols + c;
          const next = intensity[idx] + falloff * 0.3;
          intensity[idx] = next > 1 ? 1 : next;
        }
      }

      // 2. Click burst — an expanding ring that lights cells as it passes
      if (burst) {
        burst.r += BURST_SPEED;
        const rr = burst.r;
        const bc = burst.x / CELL;
        const br = burst.y / CELL;
        const band = BURST_BAND;

        const minC = Math.max(0, Math.floor(bc - rr - band));
        const maxC = Math.min(cols - 1, Math.ceil(bc + rr + band));
        const minR = Math.max(0, Math.floor(br - rr - band));
        const maxR = Math.min(rows - 1, Math.ceil(br + rr + band));

        for (let r = minR; r <= maxR; r += 1) {
          for (let c = minC; c <= maxC; c += 1) {
            const dx = c - bc;
            const dy = r - br;
            const delta = Math.abs(Math.sqrt(dx * dx + dy * dy) - rr);
            if (delta > band) continue;
            const v = (1 - delta / band) * 0.85;
            const idx = r * cols + c;
            if (v > intensity[idx]) intensity[idx] = v;
          }
        }

        if (rr > Math.max(cols, rows)) burst = null;
      }

      // 3. Decay + draw
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const idx = r * cols + c;
          const v = intensity[idx];

          if (v <= REST_THRESHOLD) {
            if (v !== 0) intensity[idx] = 0;
            continue;
          }

          intensity[idx] = v * DECAY;

          // Lit dots start finer than the resting weave and bloom to fill the cell.
          const size = DOT * (0.6 + 0.8 * v);
          const cx = c * CELL + CELL / 2;
          const cy = r * CELL + CELL / 2;

          ctx.globalAlpha = 0.16 + v * 0.84;
          ctx.fillStyle = palette[(c * 7 + r * 3) % palette.length];
          ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
        }
      }
      ctx.globalAlpha = 1;

      raf = window.requestAnimationFrame(frame);
    };

    const start = () => {
      if (reduceMotion || raf !== 0) return;
      raf = window.requestAnimationFrame(frame);
    };

    const stop = () => {
      if (raf !== 0) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerX = e.clientX - rect.left;
      pointerY = e.clientY - rect.top;
      pointerInside =
        pointerX >= 0 && pointerY >= 0 && pointerX <= width && pointerY <= height;
    };

    const onPointerLeave = () => {
      pointerInside = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > width || y > height) return;
      burst = { x, y, r: 0 };
    };

    const onVisibility = () => {
      if (document.hidden) {
        running = false;
        stop();
      } else if (!reduceMotion) {
        running = true;
        start();
      }
    };

    const onResize = () => {
      resize();
      if (reduceMotion) paintStatic();
    };

    resize();
    start();

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    // Re-tint when the user flips light/dark.
    const themeObserver = new MutationObserver(() => {
      palette = prefersDark() ? DARK_PALETTE : LIGHT_PALETTE;
      buildBaseLayer();
      if (reduceMotion) paintStatic();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      running = false;
      stop();
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none ${className}`}
    />
  );
}
