import React from 'react';

/**
 * Crisp 128x128 PNG data URI of the Santer Workspace ("SW") rounded-square monogram.
 * Safe for @react-pdf/renderer <Image src={...} />, HTML/DOC exports, and offline PDF covers
 * without external network/file dependencies.
 */
export const SANTER_BRAND_MARK_PNG_DATA_URI =
  'data:image/png;base64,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';

export function getBrandMarkPdfDataUri(): string {
  return SANTER_BRAND_MARK_PNG_DATA_URI;
}

export const SANTER_BRAND_MARK_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">' +
      '<rect x="2.5" y="2.5" width="59" height="59" rx="15" fill="#7A5675" />' +
      '<path d="M27 22.5C15.5 19.5 13.5 28.5 20.5 31.5C28.5 34.5 26.5 44 14 41.5" stroke="#FFFFFF" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round" />' +
      '<path d="M33.2 22.5L37 41.5L42.2 28.8L47.4 41.5L51.2 22.5" stroke="#FFFFFF" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round" />' +
    '</svg>'
  );

/**
 * Santer Workspace ("SW") crisp geometric rounded-square SVG monogram component.
 * Automatically adapts to Light & Dark Atmosphere Glass theme surfaces.
 */
export function BrandMark({
  className = 'w-7 h-7',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient
          id="santer-sw-badge-grad"
          x1="2"
          y1="2"
          x2="38"
          y2="38"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--accent, #845E7D)" />
          <stop offset="100%" stopColor="#5C3D58" />
        </linearGradient>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="10"
        fill="url(#santer-sw-badge-grad)"
        className="stroke-white/30 dark:stroke-white/20"
        strokeWidth="1.2"
      />
      <path
        d="M16.8 14.1C9.8 12.2 8.5 17.8 12.9 19.7C17.9 21.6 16.6 27.6 8.8 26"
        stroke="#FFFFFF"
        strokeWidth="3.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20.8 14.1L23.2 25.9L26.4 18L29.6 25.9L32 14.1"
        stroke="#FFFFFF"
        strokeWidth="3.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BrandWordmark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`text-[13px] font-medium tracking-[-0.015em] text-zinc-900 dark:text-zinc-50 ${className}`}
    >
      Santer Workspace
    </span>
  );
}
