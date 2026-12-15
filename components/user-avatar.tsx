'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AvatarVerticalFocus,
  isRealAvatarPhotoUrl,
  resolvePersonAvatarUrl,
  useWorkspaceStore,
} from '@/lib/workspace-store';
import { uploadCompressedWebpToStorage } from '@/lib/storage-upload';

export type UserAvatarSize = 'sm' | 'md' | 'lg' | 'xl';

export interface UserAvatarProps {
  name: string;
  email?: string;
  userId?: string;
  /** Optional role/title shown inside the hover portrait preview card. */
  role?: string;
  /** Optional explicit avatarUrl override (e.g. live preview inside edit modal). */
  avatarUrl?: string | null;
  size?: UserAvatarSize;
  /** Disable hover portrait preview card on small avatars when desired. */
  disableHoverPreview?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<UserAvatarSize, { box: string; text: string }> = {
  sm: { box: 'w-8 h-8', text: 'text-[11px]' },
  md: { box: 'w-10 h-10', text: 'text-xs' },
  lg: { box: 'w-11 h-11', text: 'text-sm' },
  xl: { box: 'w-16 h-16', text: 'text-lg' },
};

function getInitials(name: string): string {
  const clean = (name ?? '').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
}

function norm(s?: string | null): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function UserAvatar({
  name,
  email,
  userId,
  role,
  avatarUrl,
  size = 'md',
  disableHoverPreview = false,
  className = '',
}: UserAvatarProps) {
  const { store, viewerProfiles } = useWorkspaceStore();

  const resolvedUrl =
    avatarUrl !== undefined
      ? isRealAvatarPhotoUrl(avatarUrl)
        ? avatarUrl
        : undefined
      : resolvePersonAvatarUrl(
          store,
          { id: userId, email, name },
          viewerProfiles
        );

  const resolvedRole = useMemo(() => {
    if (role && role.trim()) return role.trim();
    const idKey = norm(userId);
    const emailKey = norm(email);
    const nameKey = norm(name);
    const hr = (store.hrMembers ?? []).find(
      (m) =>
        (idKey && norm(m.id) === idKey) ||
        (emailKey && norm(m.email) === emailKey) ||
        (nameKey && norm(m.name) === nameKey)
    );
    if (hr?.role) return hr.role;
    const profile = (viewerProfiles ?? []).find(
      (u) =>
        (idKey && norm(u.id) === idKey) ||
        (emailKey && norm(u.email) === emailKey) ||
        (nameKey && norm(u.name) === nameKey)
    );
    if (profile?.title) return profile.title;
    if (profile?.role) return profile.role;
    return undefined;
  }, [role, userId, email, name, store.hrMembers, viewerProfiles]);

  const [imgFailed, setImgFailed] = useState(false);
  const [hoverPos, setHoverPos] = useState<{
    left: number;
    top: number;
    placeBelow: boolean;
  } | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<number | null>(null);

  const canHoverPreview =
    !disableHoverPreview &&
    (size === 'sm' || size === 'md') &&
    Boolean(resolvedUrl) &&
    !imgFailed;

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedUrl]);

  useEffect(() => {
    if (!hoverPos) return;
    const clear = () => setHoverPos(null);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [hoverPos]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleMouseEnter = () => {
    if (!canHoverPreview || typeof window === 'undefined') return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const el = anchorRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cardHalfWidth = 92;
      const clampedLeft = Math.min(
        window.innerWidth - cardHalfWidth - 12,
        Math.max(cardHalfWidth + 12, rect.left + rect.width / 2)
      );
      const placeBelow = rect.top < 190;
      setHoverPos({
        left: clampedLeft,
        top: placeBelow ? rect.bottom + 10 : rect.top - 10,
        placeBelow,
      });
    }, 110);
  };

  const handleMouseLeave = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHoverPos(null);
  };

  const sizeSpec = SIZE_CLASSES[size];

  if (resolvedUrl && !imgFailed) {
    return (
      <>
        <span
          ref={anchorRef}
          onMouseEnter={canHoverPreview ? handleMouseEnter : undefined}
          onMouseLeave={canHoverPreview ? handleMouseLeave : undefined}
          className={`inline-flex ${sizeSpec.box} shrink-0 items-center justify-center rounded-full overflow-hidden ring-1 ring-black/10 dark:ring-white/15 bg-zinc-200 dark:bg-[#1C1920] ${
            canHoverPreview ? 'cursor-pointer' : ''
          } ${className}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolvedUrl}
            alt={name || 'User avatar'}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_20%] [image-rendering:auto]"
            draggable={false}
          />
        </span>

        {hoverPos &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="tooltip"
              style={{
                left: `${hoverPos.left}px`,
                top: `${hoverPos.top}px`,
                transform: hoverPos.placeBelow
                  ? 'translate(-50%, 0)'
                  : 'translate(-50%, -100%)',
              }}
              className="sw-portal sw-popover pointer-events-none fixed z-[90] w-[184px] rounded-2xl border p-3 shadow-2xl flex flex-col items-center text-center animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="w-24 h-24 rounded-2xl overflow-hidden ring-1 ring-black/10 dark:ring-white/15 bg-zinc-100 dark:bg-[#232029] shadow-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolvedUrl}
                  alt={name || 'Portrait preview'}
                  className="w-full h-full object-cover object-[50%_20%] [image-rendering:auto]"
                  draggable={false}
                />
              </div>
              <div className="mt-2 w-full min-w-0">
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug truncate">
                  {name}
                </p>
                {resolvedRole && (
                  <p className="mt-0.5 text-[10.5px] font-medium text-[#7E5A79] dark:text-[#C8A2C0] leading-tight line-clamp-2">
                    {resolvedRole}
                  </p>
                )}
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return (
    <span
      aria-label={name || 'User'}
      className={`inline-flex ${sizeSpec.box} ${sizeSpec.text} shrink-0 items-center justify-center rounded-full font-semibold tracking-tight ring-1 ring-[#845E7D]/25 bg-[#845E7D]/18 text-[#5E415A] dark:bg-[#A67BA0]/25 dark:text-[#F5EFF4] dark:ring-[#C99EC2]/30 select-none ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}

export interface AvatarCropEditorProps {
  rawImageUrl: string;
  personName: string;
  onSave: (compressedDataUrl: string) => void;
  onCancel: () => void;
}

const FOCUS_OPTIONS: ReadonlyArray<{
  value: AvatarVerticalFocus;
  label: string;
  objectPos: string;
}> = [
  { value: 'top', label: 'Atas', objectPos: '50% 20%' },
  { value: 'center', label: 'Tengah', objectPos: '50% 50%' },
  { value: 'bottom', label: 'Bawah', objectPos: '50% 80%' },
];

export function AvatarCropEditor({
  rawImageUrl,
  personName,
  onSave,
  onCancel,
}: AvatarCropEditorProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [verticalFocus, setVerticalFocus] =
    useState<AvatarVerticalFocus>('top');
  const [saving, setSaving] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const { activePeriodKey, store } = useWorkspaceStore();

  const activePos =
    FOCUS_OPTIONS.find((f) => f.value === verticalFocus)?.objectPos ??
    '50% 20%';

  const handleConfirm = async () => {
    setSaving(true);
    setUploadErr(null);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Format gambar tidak didukung.'));
        el.src = rawImageUrl;
      });

      const targetSize = 512;
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas tidak tersedia.');

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const clampedZoom = Math.min(2.2, Math.max(1, zoom || 1));
      const baseSide = Math.min(srcW, srcH);
      const cropSize = baseSide / clampedZoom;
      const focusY =
        verticalFocus === 'top' ? 0.2 : verticalFocus === 'bottom' ? 0.8 : 0.5;
      const sx = Math.min(
        Math.max(0, srcW - cropSize),
        Math.max(0, (srcW - cropSize) * 0.5)
      );
      const sy = Math.min(
        Math.max(0, srcH - cropSize),
        Math.max(0, (srcH - cropSize) * focusY)
      );

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#18161B';
      ctx.fillRect(0, 0, targetSize, targetSize);
      ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, targetSize, targetSize);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (res) => (res ? resolve(res) : reject(new Error('Gagal mengompresi foto.'))),
          'image/webp',
          0.82
        );
      });

      const safeName = `${(personName || 'avatar').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.webp`;
      const croppedFile = new File([blob], safeName, { type: 'image/webp' });
      const uploaded = await uploadCompressedWebpToStorage({
        file: croppedFile,
        bucket: 'avatars',
        studioId: store.activeStudioId || 'global',
        periodKey: activePeriodKey || '2026-10',
        profile: 'avatar',
      });
      onSave(uploaded.url);
    } catch (err) {
      setUploadErr(
        err instanceof Error
          ? err.message
          : 'Gagal mengunggah foto profil ke Supabase Storage.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#845E7D]/35 bg-white/90 dark:bg-[#1A171F]/95 p-4 space-y-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            Atur Framing Wajah — {personName}
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Output tajam 512×512 HD (quality 92%)
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full px-2 py-0.5 text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          aria-label="Batal framing"
        >
          &times;
        </button>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        {/* Live Circular Face Preview */}
        <div className="relative w-28 h-28 shrink-0 rounded-full overflow-hidden ring-2 ring-[#845E7D]/50 bg-[#18161B] shadow-md">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={rawImageUrl}
            alt="Preview framing foto profil"
            draggable={false}
            style={{
              objectPosition: activePos,
              transformOrigin: activePos,
              transform: `scale(${zoom})`,
            }}
            className="w-full h-full object-cover transition-transform duration-100 [image-rendering:auto]"
          />
        </div>

        {/* Zoom & Vertical Focus Controls */}
        <div className="flex-1 w-full space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                Zoom Framing
              </span>
              <span className="font-semibold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                {zoom.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={2.2}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              className="w-full accent-[#845E7D] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
              Fokus Vertikal
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {FOCUS_OPTIONS.map((opt) => {
                const active = verticalFocus === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setVerticalFocus(opt.value)}
                    className={`rounded-full py-1 text-[11px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[#845E7D] text-white border-[#845E7D]'
                        : 'bg-zinc-100/80 dark:bg-white/[0.05] text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-white/10 hover:bg-zinc-200/70 dark:hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {uploadErr && (
        <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
          {uploadErr}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 pt-1 border-t border-zinc-200/60 dark:border-white/[0.06]">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-full border border-zinc-200/80 dark:border-white/10 px-3.5 py-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={saving}
          className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] px-4 py-1.5 text-[11px] font-semibold text-white transition-colors disabled:opacity-50"
        >
          {saving ? 'Menyimpan...' : 'Simpan Foto (512×512)'}
        </button>
      </div>
    </div>
  );
}
