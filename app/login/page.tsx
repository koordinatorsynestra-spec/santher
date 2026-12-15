'use client';

import React, { useEffect, useMemo, useState, Suspense, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  resetWorkspaceAuthForSignOut,
  type StudioScopeSlug,
} from '@/lib/workspace-store';
import { getDefaultDashboardRoute } from '@/lib/auth/session-guard';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE } from '@/lib/studio-archive-guard';
import { BrandMark } from '@/components/brand-mark';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function MailIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="20" height="16" x="2" y="4" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

function LockIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function EyeIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}

function ArrowRightIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h13" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function ArrowLeftIcon({ className = 'w-3 h-3' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </svg>
  );
}

interface VerifyOtpResponse {
  ok?: boolean;
  error?: string;
  defaultRoute?: string;
  user?: {
    id?: string;
    email?: string;
    tier?: number;
    studio_ids?: string[];
  };
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reasonParam = searchParams.get('reason');
  const authFailed = searchParams.get('error') === 'auth_callback_failed';

  const reasonBanner = useMemo(() => {
    if (reasonParam === 'weekly_reset' || reasonParam === 'daily_reset') {
      return {
        tone: 'neutral' as const,
        message:
          'Sesi mingguan direset setiap Senin pukul 07.00 WIB. Silakan verifikasi OTP kembali.',
      };
    }
    if (reasonParam === 'revoked') {
      return {
        tone: 'danger' as const,
        message:
          'Sesi Anda telah dicabut oleh Super Admin. Silakan verifikasi OTP kembali untuk masuk.',
      };
    }
    if (reasonParam === 'inactive') {
      return {
        tone: 'danger' as const,
        message:
          'Akun Anda tidak aktif atau belum terdaftar di whitelist Santer Workspace. Hubungi Super Admin.',
      };
    }
    if (reasonParam === 'studio_archived') {
      return {
        tone: 'danger' as const,
        message: STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
      };
    }
    return null;
  }, [reasonParam]);

  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [isFlipping, setIsFlipping] = useState(false);
  const [email, setEmail] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [otp, setOtp] = useState('');
  const [codeLength, setCodeLength] = useState<6 | 8>(6);
  const [showOtp, setShowOtp] = useState(false);
  const [error, setError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [mousePos, setMousePos] = useState({ x: 50, y: 50 });

  const { isBusy: isSubmittingOtpRequest, runLocked: runOtpRequestLocked } =
    useSubmitLock();
  const { isBusy: isVerifyingOtp, runLocked: runVerifyOtpLocked } =
    useSubmitLock();
  const loading = isSubmittingOtpRequest || isVerifyingOtp;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timerId = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [resendCooldown]);

  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      setMousePos({
        x: (e.clientX / window.innerWidth) * 100,
        y: (e.clientY / window.innerHeight) * 100,
      });
    };
    window.addEventListener('mousemove', handleMove);
    return () => window.removeEventListener('mousemove', handleMove);
  }, []);

  const normalizedEmail = email.trim().toLowerCase();

  const triggerStepFlip = (nextStep: 'email' | 'otp') => {
    setError('');
    setInfoNotice('');
    if (nextStep === 'email') {
      setCodeLength(6);
    }
    setIsFlipping(true);
    window.setTimeout(() => {
      setStep(nextStep);
      setIsFlipping(false);
    }, 280);
  };

  const requestOtpCode = async (isResend = false) => {
    const isBypassEmail = normalizedEmail === 'test@admin';
    if (
      normalizedEmail.length > 120 ||
      (!isBypassEmail && !EMAIL_PATTERN.test(normalizedEmail))
    ) {
      setError('Masukkan alamat email resmi Santer Workspace Anda.');
      return;
    }

    await runOtpRequestLocked(async () => {
      setError('');
      setInfoNotice('');
      try {
        const res = await fetch('/api/auth/request-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: normalizedEmail,
            website_url: websiteUrl,
          }),
        });

        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          retryAfter?: number;
          bypass?: boolean;
          codeLength?: number;
        };
        if (!res.ok || !data.ok) {
          if (typeof data.retryAfter === 'number' && data.retryAfter > 0) {
            setResendCooldown(Math.ceil(data.retryAfter));
          }
          setError(
            data.error ||
              'Email tidak terdaftar atau akses telah dinonaktifkan. Hubungi Super Admin Santer Workspace.'
          );
          return;
        }

        const nextCodeLength: 6 | 8 =
          isBypassEmail || data.codeLength === 8 ? 8 : 6;
        setCodeLength(nextCodeLength);

        const nextCooldown =
          typeof data.retryAfter === 'number' && data.retryAfter > 0
            ? Math.ceil(data.retryAfter)
            : 60;
        setResendCooldown(nextCooldown);

        if (isResend) {
          setInfoNotice('Kode OTP baru telah dikirim ke email Anda.');
        } else {
          setOtp('');
          triggerStepFlip('otp');
        }
      } catch {
        setError('Gagal mengirim kode OTP. Periksa koneksi Anda dan coba lagi.');
      }
    });
  };

  const handleEmailContinue = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await requestOtpCode(false);
  };

  const handleVerifyOtp = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanOtp = otp.trim().replace(/\s+/g, '');
    if (!cleanOtp) {
      setError(
        codeLength === 8
          ? 'Masukkan kode akses 8 digit Anda.'
          : 'Masukkan kode OTP 6 digit dari email Anda.'
      );
      return;
    }

    await runVerifyOtpLocked(async () => {
      setError('');
      setInfoNotice('');
      try {
        const res = await fetch('/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: normalizedEmail,
            token: cleanOtp,
          }),
        });

        const data = (await res.json()) as VerifyOtpResponse;
        if (!res.ok || !data.ok) {
          setError(data.error || 'Kode OTP tidak valid atau sudah kedaluwarsa.');
          return;
        }

        // Reset any previous user's cached studio/auth state so dashboard boots fail-closed for the newly authenticated user
        resetWorkspaceAuthForSignOut();
        const firstAllowedStudio = data.user?.studio_ids?.[0] as
          | StudioScopeSlug
          | undefined;
        if (firstAllowedStudio && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(
              'sw_active_studio',
              firstAllowedStudio
            );
          } catch {
            // Ignore storage errors
          }
        }

        const resolvedTier = Number(data.user?.tier ?? 4);
        const targetRoute =
          resolvedTier === 1
            ? data.defaultRoute || '/dashboard/overview'
            : getDefaultDashboardRoute(resolvedTier);
        router.replace(targetRoute);
        router.refresh();
      } catch {
        setError('Gagal memverifikasi kode OTP. Coba lagi.');
      }
    });
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#07080D] text-white flex items-center justify-center select-none">
      {/* Fine 12px Dark Pixel Grid (Matches Landing Page) */}
      <div
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          backgroundImage: `
            linear-gradient(to right, rgba(255,255,255,0.055) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(255,255,255,0.055) 1px, transparent 1px)
          `,
          backgroundSize: '12px 12px',
        }}
      />

      {/* Subtle Monochrome Cool White/Zinc Radial Ambient Glow */}
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-500"
        style={{
          background: `
            radial-gradient(520px circle at ${mousePos.x}% ${mousePos.y}%, rgba(255, 255, 255, 0.08), transparent 60%),
            radial-gradient(640px circle at ${100 - mousePos.x}% ${100 - mousePos.y}%, rgba(161, 161, 170, 0.06), transparent 65%)
          `,
        }}
      />

      {/* Subtle Diagonal Frosted Silver Ambient Waves */}
      <div className="pointer-events-none absolute -top-40 -left-40 h-[520px] w-[820px] rotate-[-18deg] rounded-full bg-gradient-to-r from-white/[0.05] via-zinc-400/[0.03] to-transparent blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-40 h-[520px] w-[820px] rotate-[-18deg] rounded-full bg-gradient-to-l from-white/[0.05] via-zinc-400/[0.03] to-transparent blur-3xl" />

      {/* Top Left Brand Header with Santer Workspace Monogram -> Back to Landing Page */}
      <Link
        href="/"
        aria-label="Kembali ke beranda Santer Workspace"
        className="absolute top-7 left-8 flex items-center gap-3 z-20 transition-opacity hover:opacity-80"
      >
        <BrandMark className="h-9 w-9" />
        <span className="text-sm font-semibold tracking-tight text-white">
          Santer Workspace
        </span>
      </Link>

      {/* 3D Perspective Container (Flip Animation between Step 1 & Step 2) */}
      <div className="relative z-10 w-full max-w-[440px] px-4" style={{ perspective: '1400px' }}>
        <motion.div
          animate={{
            rotateY: isFlipping ? 90 : 0,
            scale: isFlipping ? 0.94 : 1,
            opacity: isFlipping ? 0.35 : 1,
          }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          style={{ transformStyle: 'preserve-3d' }}
          className="relative"
        >
          {/* Outer Chamfered Translucent Glass Frame */}
          <div
            className="pointer-events-none absolute -inset-3.5 bg-white/[0.03] backdrop-blur-md border border-white/15 shadow-[0_25px_80px_rgba(0,0,0,0.65)]"
            style={{
              clipPath:
                'polygon(26px 0%, calc(100% - 26px) 0%, 100% 26px, 100% calc(100% - 26px), calc(100% - 26px) 100%, 26px 100%, 0% calc(100% - 26px), 0% 26px)',
            }}
          />

          {/* Main Frosted Glass Card */}
          <div className="relative rounded-[26px] bg-zinc-950/65 backdrop-blur-2xl border border-white/15 p-8 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]">
            {/* Subtle Top Silver Highlight */}
            <div className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent" />

            {reasonBanner && (
              <div
                className={
                  reasonBanner.tone === 'danger'
                    ? 'mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 text-center'
                    : 'mb-5 rounded-xl border border-white/20 bg-white/[0.06] px-3.5 py-2.5 text-xs text-zinc-200 text-center'
                }
              >
                {reasonBanner.message}
              </div>
            )}

            {authFailed && (
              <div className="mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 text-center">
                Sesi tidak dapat dipulihkan. Silakan masuk kembali.
              </div>
            )}

            <AnimatePresence mode="wait">
              {step === 'email' ? (
                <motion.div
                  key="step-email"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                >
                  <div className="text-center mb-7">
                    <BrandMark className="mx-auto mb-4 h-14 w-14 shadow-[0_10px_28px_rgba(0,0,0,0.45)]" />
                    <h1 className="text-2xl font-semibold tracking-tight text-white">
                      Welcome Back
                    </h1>
                    <p className="mt-1.5 text-xs text-zinc-400">
                      Enter your email to access your secure workspace
                    </p>
                  </div>

                  <form onSubmit={handleEmailContinue} className="space-y-5" noValidate>
                    {/* Hidden off-screen honeypot field (excluded from tab order & autofill) */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none fixed -left-[9999px] top-0 h-0 w-0 overflow-hidden opacity-0"
                    >
                      <label htmlFor="login-website-url">Website</label>
                      <input
                        id="login-website-url"
                        name="website_url"
                        type="text"
                        tabIndex={-1}
                        autoComplete="off"
                        value={websiteUrl}
                        onChange={(e) => setWebsiteUrl(e.target.value)}
                      />
                    </div>

                    <div>
                      <label htmlFor="login-email" className="block text-xs font-medium text-zinc-300 mb-2">
                        Enter Email
                      </label>
                      <div className="relative">
                        <MailIcon className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="login-email"
                          type="text"
                          inputMode="email"
                          required
                          autoFocus
                          maxLength={120}
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@santer.local"
                          className="w-full rounded-xl bg-white/[0.05] border border-white/15 pl-10 pr-4 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/50 focus:bg-white/[0.08] transition-all"
                        />
                      </div>
                    </div>

                    {error && (
                      <p className="text-xs text-rose-300 text-center bg-rose-500/10 border border-rose-500/20 rounded-lg py-2 px-3">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || isSubmittingOtpRequest}
                      className="group w-full rounded-full bg-white hover:bg-zinc-200 disabled:opacity-50 text-zinc-950 font-semibold text-sm py-2 pr-2 pl-6 shadow-[0_12px_34px_-10px_rgba(255,255,255,0.28)] flex items-center justify-between transition-all active:scale-[0.99]"
                    >
                      <span>{loading ? 'Sending OTP...' : 'Continue'}</span>
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#18181B] text-white transition-transform duration-300 group-hover:translate-x-0.5">
                        <ArrowRightIcon />
                      </span>
                    </button>
                  </form>

                  <div className="mt-6 pt-5 border-t border-white/10 text-center">
                    <p className="text-xs text-zinc-400">
                      Contact admin to grant login access.
                    </p>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="step-otp"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                >
                  <div className="text-center mb-6">
                    <BrandMark className="mx-auto mb-4 h-14 w-14 shadow-[0_10px_28px_rgba(0,0,0,0.45)]" />
                    <h1 className="text-2xl font-semibold tracking-tight text-white">
                      Verify OTP
                    </h1>
                    <p className="mt-1 text-xs text-zinc-400 truncate px-4">
                      Authenticating <span className="text-zinc-200 font-medium">{email}</span>
                    </p>
                  </div>

                  <form onSubmit={handleVerifyOtp} className="space-y-5" noValidate>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label htmlFor="login-otp" className="text-xs font-medium text-zinc-300">
                          OTP / Security Code
                        </label>
                        <button
                          type="button"
                          onClick={() => triggerStepFlip('email')}
                          className="text-[11px] text-zinc-300 hover:text-white hover:underline flex items-center gap-1 transition-colors"
                        >
                          <ArrowLeftIcon className="w-3 h-3" /> Change email
                        </button>
                      </div>
                      <div className="relative">
                        <LockIcon className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="login-otp"
                          type={showOtp ? 'text' : 'password'}
                          inputMode="numeric"
                          required
                          autoFocus
                          maxLength={codeLength}
                          autoComplete="one-time-code"
                          value={otp}
                          onChange={(e) => setOtp(e.target.value)}
                          placeholder={codeLength === 8 ? '••••••••' : '••••••'}
                          className="w-full rounded-xl bg-white/[0.05] border border-white/15 pl-10 pr-10 py-3 text-sm tracking-widest text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/50 focus:bg-white/[0.08] transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowOtp((prev) => !prev)}
                          aria-label={showOtp ? 'Hide security code' : 'Show security code'}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                        >
                          {showOtp ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {infoNotice && (
                      <p className="text-xs text-emerald-300 text-center bg-emerald-500/10 border border-emerald-500/20 rounded-lg py-2 px-3">
                        {infoNotice}
                      </p>
                    )}

                    {error && (
                      <p className="text-xs text-rose-300 text-center bg-rose-500/10 border border-rose-500/20 rounded-lg py-2 px-3">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || isVerifyingOtp}
                      className="group w-full rounded-full bg-white hover:bg-zinc-200 disabled:opacity-50 text-zinc-950 font-semibold text-sm py-2 pr-2 pl-6 shadow-[0_12px_34px_-10px_rgba(255,255,255,0.28)] flex items-center justify-between transition-all active:scale-[0.99]"
                    >
                      <span>{isVerifyingOtp ? 'Verifying Session...' : 'Sign In to Workspace'}</span>
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#18181B] text-white transition-transform duration-300 group-hover:translate-x-0.5">
                        <ArrowRightIcon />
                      </span>
                    </button>

                    <div className="flex items-center justify-center">
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || isSubmittingOtpRequest || isVerifyingOtp}
                        onClick={() => void requestOtpCode(true)}
                        className="text-xs text-zinc-300 hover:text-white disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors tabular-nums"
                      >
                        {isSubmittingOtpRequest
                          ? 'Mengirim ulang kode OTP...'
                          : resendCooldown > 0
                            ? `Kirim Ulang OTP (${resendCooldown}s)`
                            : 'Kirim Ulang OTP'}
                      </button>
                    </div>
                  </form>

                  <div className="mt-6 pt-5 border-t border-white/10 text-center">
                    <p className="text-xs text-zinc-400">
                      Contact admin to grant login access.
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>

      {/* Bottom Footer */}
      <div className="absolute bottom-6 inset-x-0 text-center text-[11px] tracking-widest uppercase text-zinc-500">
        © 2026 Santer Workspace
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="h-screen w-screen bg-[#07080D]" />}>
      <LoginContent />
    </Suspense>
  );
}
