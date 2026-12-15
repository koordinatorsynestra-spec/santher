'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring } from 'framer-motion';

/**
 * PlayfulLoginMascot
 * ------------------
 * A small SVG studio mascot that tracks the pointer with its eyes, blinks on a
 * natural interval, and reacts to the login form state.
 *
 * Hydration safety: every animated value starts at a deterministic 0 and the
 * pointer/interval work happens inside useEffect, so the server and first client
 * render always agree.
 */

export type MascotMood = 'idle' | 'typing' | 'thinking' | 'error' | 'success';

interface PlayfulLoginMascotProps {
  mood?: MascotMood;
  className?: string;
}

const MAX_OFFSET = 3.2;

export default function PlayfulLoginMascot({
  mood = 'idle',
  className = '',
}: PlayfulLoginMascotProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Raw values are written imperatively; the springs smooth them out so the
  // pupils glide instead of snapping.
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const pupilX = useSpring(rawX, { stiffness: 260, damping: 22, mass: 0.4 });
  const pupilY = useSpring(rawY, { stiffness: 260, damping: 22, mass: 0.4 });

  const [blinking, setBlinking] = useState(false);
  const [celebrating, setCelebrating] = useState(false);

  // Pointer tracking
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const el = wrapRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < 1) {
        rawX.set(0);
        rawY.set(0);
        return;
      }

      // Fade the tracking out when the pointer is far away so the eyes return
      // to a relaxed, forward gaze instead of staring wildly.
      const strength = Math.min(1, 220 / Math.max(dist, 1));

      rawX.set((dx / dist) * MAX_OFFSET * strength);
      rawY.set((dy / dist) * MAX_OFFSET * strength);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [rawX, rawY]);

  // Natural blinking: irregular, never on a fixed metronome.
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    const schedule = () => {
      timeout = setTimeout(() => {
        setBlinking(true);
        setTimeout(() => setBlinking(false), 130);
        schedule();
      }, 2600 + Math.random() * 3400);
    };

    schedule();
    return () => clearTimeout(timeout);
  }, []);

  // Success hop
  useEffect(() => {
    if (mood !== 'success') {
      setCelebrating(false);
      return;
    }
    setCelebrating(true);
    const t = setTimeout(() => setCelebrating(false), 900);
    return () => clearTimeout(t);
  }, [mood]);

  const eyeScaleY = blinking ? 0.08 : mood === 'thinking' ? 0.55 : 1;

  const mouthPath =
    mood === 'error'
      ? 'M 22 40 Q 30 33 38 40'
      : mood === 'success'
        ? 'M 21 36 Q 30 47 39 36'
        : mood === 'typing' || mood === 'thinking'
          ? 'M 25 40 Q 30 43 35 40'
          : 'M 24 38 Q 30 42 36 38';

  return (
    <div
      ref={wrapRef}
      className={`relative select-none ${className}`}
      aria-hidden="true"
    >
      {/* Soft studio glow behind the character */}
      <div className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-br from-amber-200/60 via-rose-200/40 to-indigo-200/50 blur-2xl dark:from-amber-500/20 dark:via-rose-500/10 dark:to-indigo-500/20" />

      <motion.div
        animate={
          celebrating
            ? { y: [0, -9, 0, -5, 0], rotate: [0, -4, 3, -2, 0] }
            : { y: [0, -2.5, 0], rotate: 0 }
        }
        transition={
          celebrating
            ? { duration: 0.9, ease: 'easeOut' }
            : {
                duration: 4.5,
                repeat: Infinity,
                ease: 'easeInOut',
              }
        }
        className="relative"
      >
        <svg
          viewBox="0 0 60 60"
          className="relative h-20 w-20 drop-shadow-[0_8px_18px_rgba(0,0,0,0.10)]"
          role="presentation"
        >
          <defs>
            <linearGradient id="mascotBody" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFDF9" />
              <stop offset="100%" stopColor="#F3EDE3" />
            </linearGradient>
            <linearGradient id="mascotBodyDark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2A2A30" />
              <stop offset="100%" stopColor="#1A1A1E" />
            </linearGradient>
          </defs>

          {/* Body — rounded squircle head */}
          <rect
            x="6"
            y="8"
            width="48"
            height="44"
            rx="16"
            className="fill-[url(#mascotBody)] dark:fill-[url(#mascotBodyDark)]"
            stroke="rgba(24,24,27,0.10)"
            strokeWidth="1"
          />
          <rect
            x="6"
            y="8"
            width="48"
            height="44"
            rx="16"
            className="hidden dark:block"
            fill="none"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth="1"
          />

          {/* Antenna */}
          <line
            x1="30"
            y1="8"
            x2="30"
            y2="3.5"
            stroke="rgba(24,24,27,0.35)"
            strokeWidth="1.6"
            strokeLinecap="round"
            className="dark:stroke-white/35"
          />
          <motion.circle
            cx="30"
            cy="3"
            r="2.6"
            fill="#F59E0B"
            animate={{
              opacity: mood === 'error' ? 0.5 : [0.65, 1, 0.65],
              scale: mood === 'error' ? 0.85 : [1, 1.12, 1],
            }}
            transition={{
              duration: mood === 'error' ? 0.3 : 2.4,
              repeat: mood === 'error' ? 0 : Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Eyes — pupils translate with the spring */}
          <g>
            {[21, 39].map((x) => (
              <ellipse
                key={x}
                cx={x}
                cy="27"
                rx="4.6"
                ry="5.1"
                className="fill-white dark:fill-zinc-800"
              />
            ))}

            <motion.g
              style={{ x: pupilX, y: pupilY }}
              animate={{ scaleY: eyeScaleY }}
              transition={{ duration: 0.12 }}
            >
              {[21, 39].map((x) => (
                <circle
                  key={x}
                  cx={x}
                  cy="27"
                  r="2.5"
                  className="fill-[#18181B] dark:fill-zinc-100"
                />
              ))}
              {[21, 39].map((x) => (
                <circle
                  key={`hl-${x}`}
                  cx={x + 0.9}
                  cy="26.1"
                  r="0.85"
                  className="fill-white/80 dark:fill-zinc-900/70"
                />
              ))}
            </motion.g>
          </g>

          {/* Mouth */}
          <motion.path
            d={mouthPath}
            fill="none"
            stroke="rgba(24,24,27,0.55)"
            strokeWidth="1.7"
            strokeLinecap="round"
            className="dark:stroke-white/55"
            initial={false}
            animate={{ d: mouthPath }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
          />

          {/* Cheeks */}
          <motion.g
            animate={{ opacity: mood === 'success' ? 0.9 : 0.42 }}
            transition={{ duration: 0.3 }}
          >
            <ellipse cx="14.5" cy="34" rx="3.4" ry="2.3" fill="#FB7185" />
            <ellipse cx="45.5" cy="34" rx="3.4" ry="2.3" fill="#FB7185" />
          </motion.g>
        </svg>
      </motion.div>

      {/* Mood caption */}
      <div className="relative mt-1 text-center">
        <motion.span
          key={mood}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="font-mono text-[10px] tracking-[0.14em] text-zinc-500 uppercase dark:text-zinc-400"
        >
          {mood === 'error'
            ? 'access denied'
            : mood === 'success'
              ? 'welcome back'
              : mood === 'thinking'
                ? 'verifying…'
                : mood === 'typing'
                  ? 'watching you type'
                  : 'santer workspace'}
        </motion.span>
      </div>
    </div>
  );
}
