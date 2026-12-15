'use client';

import React, { useEffect, useState } from 'react';
import {
  getStudioLogoSurface,
  getStudioLogoUrl,
  STUDIO_SHORT_NAMES,
  STUDIO_UNIT_TYPES,
  useWorkspaceStore,
  type StudioId,
} from '@/lib/workspace-store';

export interface StudioAvatarProps {
  studioId: string;
  /** Optional explicit logoUrl override (e.g. live preview inside modal). */
  logoUrlOverride?: string | null;
  /** Size classes, e.g. 'h-5 w-5', 'h-8 w-8', 'h-12 w-12'. */
  sizeClass?: string;
  /** Shape class: 'rounded-full' | 'rounded-lg' | 'rounded-xl' | 'rounded-2xl'. */
  roundedClass?: string;
  /** Optional text size for 2-letter initials fallback. */
  textClass?: string;
  /** Optional fallback badge color class when no logo is available. */
  fallbackClass?: string;
  /** Optional ring / border styling for logo images. */
  ringClass?: string;
}

export function StudioAvatar({
  studioId,
  logoUrlOverride,
  sizeClass = 'h-6 w-6',
  roundedClass = 'rounded-full',
  textClass = 'text-[9px] font-bold',
  fallbackClass,
  ringClass = 'ring-1 ring-black/10 dark:ring-white/15',
}: StudioAvatarProps) {
  const { store } = useWorkspaceStore();
  const resolvedLogo =
    logoUrlOverride !== undefined
      ? logoUrlOverride?.trim() || undefined
      : getStudioLogoUrl(studioId, store.studioProfiles);

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedLogo]);

  const shortName =
    STUDIO_SHORT_NAMES[studioId as StudioId] ??
    store.studioProfiles?.[studioId]?.name ??
    studioId;
  const initials = shortName
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();

  const isProject =
    store.studioProfiles?.[studioId]?.unitType === 'project' ||
    STUDIO_UNIT_TYPES[studioId as StudioId] === 'project';

  const logoSurface = getStudioLogoSurface(studioId);

  if (resolvedLogo && !imgFailed) {
    const surfaceBg =
      logoSurface === 'dark'
        ? 'bg-[#121015]'
        : 'bg-white';
    return (
      <span
        className={`inline-flex ${sizeClass} ${roundedClass} ${ringClass} ${surfaceBg} shrink-0 items-center justify-center overflow-hidden p-0.5`}
      >
        <img
          src={resolvedLogo}
          alt={`${shortName} logo`}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  const defaultFallback = isProject
    ? 'bg-[#D4B499]/30 text-[#8A6544] dark:bg-[#D4B499]/20 dark:text-[#EBD8C6]'
    : 'bg-[#845E7D]/20 text-[#6D4764] dark:bg-[#C99EC2]/20 dark:text-[#EFE3EC]';

  return (
    <span
      aria-label={shortName}
      className={`inline-flex ${sizeClass} ${roundedClass} shrink-0 items-center justify-center ${textClass} ${
        fallbackClass ?? defaultFallback
      }`}
    >
      {initials || 'CL'}
    </span>
  );
}
