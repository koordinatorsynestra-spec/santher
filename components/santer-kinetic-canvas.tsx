'use client';

import { useEffect, useRef } from 'react';

interface KineticRipple {
  x: number;
  y: number;
  startMs: number;
  maxRadius: number;
}

const GRID_PITCH_PX = 38;
const CURSOR_SPOTLIGHT_RADIUS = 230;
const REST_NEEDLE_HALF_LEN = 4.6;
const MAX_NEEDLE_HALF_LEN = 10.2;
const RIPPLE_DURATION_MS = 1150;
const RIPPLE_WAVE_WIDTH = 95;
const MAX_ACTIVE_RIPPLES = 4;

/**
 * Normalizes an angular delta into [-PI, PI] for shortest-arc spring interpolation.
 */
function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Full-bleed 60fps devicePixelRatio-scaled architectural kinetic vector field.
 * Renders short fine vector dashes on a symmetric grid with pointer magnetism,
 * concentric click/tap shockwave ripples, and calm diagonal idle wave motion.
 */
export function SanterKineticCanvas({ isDark }: { isDark: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let cols = 0;
    let rows = 0;
    let originX = 0;
    let originY = 0;
    let needleCount = 0;

    // Pre-allocated typed buffers eliminate per-frame GC allocation
    let angles = new Float32Array(0);
    let intensities = new Float32Array(0);

    const pointer = {
      x: -9999,
      y: -9999,
      active: false,
      energy: 0,
    };

    const ripples: KineticRipple[] = [];
    let rafId: number | null = null;
    let isDisposed = false;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let prefersReducedMotion = motionQuery.matches;

    function rebuildGrid() {
      const targetEl = canvasRef.current;
      if (!targetEl) return;

      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      targetEl.width = Math.max(1, Math.floor(width * dpr));
      targetEl.height = Math.max(1, Math.floor(height * dpr));
      targetEl.style.width = `${width}px`;
      targetEl.style.height = `${height}px`;

      cols = Math.max(2, Math.floor((width - 28) / GRID_PITCH_PX) + 1);
      rows = Math.max(2, Math.floor((height - 28) / GRID_PITCH_PX) + 1);
      originX = (width - (cols - 1) * GRID_PITCH_PX) * 0.5;
      originY = (height - (rows - 1) * GRID_PITCH_PX) * 0.5;

      needleCount = cols * rows;
      angles = new Float32Array(needleCount);
      intensities = new Float32Array(needleCount);

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const idx = r * cols + c;
          const nx = originX + c * GRID_PITCH_PX;
          const ny = originY + r * GRID_PITCH_PX;
          angles[idx] = -Math.PI * 0.25 + Math.sin(nx * 0.008 + ny * 0.008) * 0.3;
          intensities[idx] = 0;
        }
      }
    }

    function drawStaticPoisedFrame() {
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = 'round';
      ctx.lineWidth = 1;
      ctx.strokeStyle = isDarkRef.current
        ? 'rgba(255, 255, 255, 0.10)'
        : 'rgba(15, 15, 20, 0.11)';

      ctx.beginPath();
      for (let r = 0; r < rows; r += 1) {
        const y = originY + r * GRID_PITCH_PX;
        for (let c = 0; c < cols; c += 1) {
          const x = originX + c * GRID_PITCH_PX;
          const idx = r * cols + c;
          const theta = angles[idx];
          const dx = Math.cos(theta) * REST_NEEDLE_HALF_LEN;
          const dy = Math.sin(theta) * REST_NEEDLE_HALF_LEN;
          ctx.moveTo(x - dx, y - dy);
          ctx.lineTo(x + dx, y + dy);
        }
      }
      ctx.stroke();
    }

    function renderFrame(nowMs: number) {
      if (isDisposed || !ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = 'round';

      // Prune expired ripples
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        if (nowMs - ripples[i].startMs > RIPPLE_DURATION_MS) {
          ripples.splice(i, 1);
        }
      }

      // Smoothly ramp pointer energy in/out
      const targetEnergy = pointer.active ? 1 : 0;
      pointer.energy += (targetEnergy - pointer.energy) * 0.09;

      const timeSec = nowMs * 0.001;
      const dark = isDarkRef.current;
      const baseAlpha = dark ? 0.10 : 0.11;
      const peakAlpha = dark ? 0.62 : 0.65;
      const strokeRgb = dark ? '255, 255, 255' : '15, 15, 20';

      const rSq = CURSOR_SPOTLIGHT_RADIUS * CURSOR_SPOTLIGHT_RADIUS;
      const activeRippleCount = ripples.length;
      const useCursor = pointer.energy > 0.015;

      // Batch resting needles in a single canvas path to keep GPU draw calls minimal at 60fps
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${strokeRgb}, ${baseAlpha})`;
      ctx.beginPath();

      const hotQueue: number[] = [];

      for (let r = 0; r < rows; r += 1) {
        const ny = originY + r * GRID_PITCH_PX;
        for (let c = 0; c < cols; c += 1) {
          const idx = r * cols + c;
          const nx = originX + c * GRID_PITCH_PX;

          // Calm diagonal architectural wave when resting
          const idleAngle =
            -Math.PI * 0.25 +
            Math.sin(nx * 0.0065 + ny * 0.0055 - timeSec * 0.72) * 0.34;
          const idleCrest =
            Math.max(0, Math.sin(nx * 0.005 + ny * 0.005 - timeSec * 0.6)) *
            0.09;

          let targetAngle = idleAngle;
          let targetIntensity = idleCrest;

          // Pointer magnetism + spotlight illumination
          if (useCursor) {
            const dx = pointer.x - nx;
            const dy = pointer.y - ny;
            const distSq = dx * dx + dy * dy;
            if (distSq < rSq) {
              const dist = Math.sqrt(distSq);
              const t = 1 - dist / CURSOR_SPOTLIGHT_RADIUS;
              const falloff = t * t * (3 - 2 * t) * pointer.energy;
              const pointerAngle = Math.atan2(dy, dx);
              const angleBlend = shortestAngleDelta(targetAngle, pointerAngle);
              targetAngle += angleBlend * falloff * 0.94;
              if (falloff > targetIntensity) {
                targetIntensity = falloff;
              }
            }
          }

          // Concentric shockwave ripples on click / tap
          for (let k = 0; k < activeRippleCount; k += 1) {
            const rip = ripples[k];
            const elapsed = nowMs - rip.startMs;
            const progress = elapsed / RIPPLE_DURATION_MS;
            const easeOut = 1 - Math.pow(1 - progress, 3);
            const frontRadius = easeOut * rip.maxRadius;

            const rx = nx - rip.x;
            const ry = ny - rip.y;
            const rDist = Math.sqrt(rx * rx + ry * ry);
            const bandDelta = Math.abs(rDist - frontRadius);

            if (bandDelta < RIPPLE_WAVE_WIDTH) {
              const bandFactor = Math.cos(
                (bandDelta / RIPPLE_WAVE_WIDTH) * Math.PI * 0.5
              );
              const rippleStrength = bandFactor * (1 - progress * 0.88);
              const radialAngle = Math.atan2(ry, rx);
              targetAngle +=
                shortestAngleDelta(targetAngle, radialAngle) *
                Math.min(1, rippleStrength * 1.1);
              if (rippleStrength > targetIntensity) {
                targetIntensity = Math.min(1, rippleStrength);
              }
            }
          }

          // Spring-like rotational inertia
          const curAngle = angles[idx];
          angles[idx] = curAngle + shortestAngleDelta(curAngle, targetAngle) * 0.14;
          const curIntensity = intensities[idx];
          const nextIntensity =
            curIntensity + (targetIntensity - curIntensity) * 0.16;
          intensities[idx] = nextIntensity;

          if (nextIntensity > 0.06) {
            hotQueue.push(idx);
          } else {
            const halfLen =
              REST_NEEDLE_HALF_LEN +
              (MAX_NEEDLE_HALF_LEN - REST_NEEDLE_HALF_LEN) * nextIntensity;
            const theta = angles[idx];
            const vx = Math.cos(theta) * halfLen;
            const vy = Math.sin(theta) * halfLen;
            ctx.moveTo(nx - vx, ny - vy);
            ctx.lineTo(nx + vx, ny + vy);
          }
        }
      }

      ctx.stroke();

      // Render spotlight/ripple-energized needles cleanly with calibrated luminance
      for (let i = 0; i < hotQueue.length; i += 1) {
        const idx = hotQueue[i];
        const r = Math.floor(idx / cols);
        const c = idx - r * cols;
        const nx = originX + c * GRID_PITCH_PX;
        const ny = originY + r * GRID_PITCH_PX;

        const power = Math.min(1, Math.max(0, intensities[idx]));
        const alpha = baseAlpha + (peakAlpha - baseAlpha) * power;
        const halfLen =
          REST_NEEDLE_HALF_LEN +
          (MAX_NEEDLE_HALF_LEN - REST_NEEDLE_HALF_LEN) * power;
        const theta = angles[idx];
        const vx = Math.cos(theta) * halfLen;
        const vy = Math.sin(theta) * halfLen;

        ctx.lineWidth = 1 + power * 0.45;
        ctx.strokeStyle = `rgba(${strokeRgb}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(nx - vx, ny - vy);
        ctx.lineTo(nx + vx, ny + vy);
        ctx.stroke();
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    }

    function emitRipple(clientX: number, clientY: number) {
      if (prefersReducedMotion) return;
      const maxRadius = Math.max(width, height) * 0.65;
      if (ripples.length >= MAX_ACTIVE_RIPPLES) {
        ripples.shift();
      }
      ripples.push({
        x: clientX,
        y: clientY,
        startMs: performance.now(),
        maxRadius,
      });
    }

    function handleResize() {
      rebuildGrid();
      if (prefersReducedMotion) {
        drawStaticPoisedFrame();
      }
    }

    function handlePointerMove(e: PointerEvent) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    }

    function handlePointerDown(e: PointerEvent) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      emitRipple(e.clientX, e.clientY);
    }

    function handlePointerLeave() {
      pointer.active = false;
    }

    function handleMotionPreferenceChange(e: MediaQueryListEvent) {
      prefersReducedMotion = e.matches;
      if (prefersReducedMotion) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        drawStaticPoisedFrame();
      } else if (rafId === null && !isDisposed) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    }

    rebuildGrid();
    if (prefersReducedMotion) {
      drawStaticPoisedFrame();
    } else {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('mouseleave', handlePointerLeave);
    motionQuery.addEventListener('change', handleMotionPreferenceChange);

    return () => {
      isDisposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mouseleave', handlePointerLeave);
      motionQuery.removeEventListener('change', handleMotionPreferenceChange);
    };
  }, []);

  // Re-draw static reduced-motion frame immediately when theme switches
  useEffect(() => {
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!motionQuery.matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cols = Math.max(2, Math.floor((width - 28) / GRID_PITCH_PX) + 1);
    const rows = Math.max(2, Math.floor((height - 28) / GRID_PITCH_PX) + 1);
    const originX = (width - (cols - 1) * GRID_PITCH_PX) * 0.5;
    const originY = (height - (rows - 1) * GRID_PITCH_PX) * 0.5;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineWidth = 1;
    ctx.strokeStyle = isDark
      ? 'rgba(255, 255, 255, 0.10)'
      : 'rgba(15, 15, 20, 0.11)';

    ctx.beginPath();
    for (let r = 0; r < rows; r += 1) {
      const y = originY + r * GRID_PITCH_PX;
      for (let c = 0; c < cols; c += 1) {
        const x = originX + c * GRID_PITCH_PX;
        const theta = -Math.PI * 0.25 + Math.sin(x * 0.008 + y * 0.008) * 0.3;
        const dx = Math.cos(theta) * REST_NEEDLE_HALF_LEN;
        const dy = Math.sin(theta) * REST_NEEDLE_HALF_LEN;
        ctx.moveTo(x - dx, y - dy);
        ctx.lineTo(x + dx, y + dy);
      }
    }
    ctx.stroke();
  }, [isDark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
