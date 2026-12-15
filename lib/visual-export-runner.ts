'use client';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { EDITORIAL_PALETTE } from '@/lib/visual-export-data';

export function downloadExportBlob(blob: Blob, fileNameWithExt: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = fileNameWithExt;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    try {
      document.body.removeChild(anchor);
    } catch {
      // ignore if already removed
    }
    URL.revokeObjectURL(blobUrl);
  }, 1500);
}

async function waitForPosterAssets(container: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1800)),
      ]);
    } catch {
      // fallback safely
    }
  }

  const images = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = window.setTimeout(resolve, 2500);
          img.addEventListener(
            'load',
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
          img.addEventListener(
            'error',
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
        })
    )
  );

  // Allow 2 animation frames for layout + SVG paints to settle cleanly
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/data:([^;]+);base64/);
  const mime = mimeMatch?.[1] ?? 'image/png';
  const binary = atob(parts[1] ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Renders an editorial 16:9 poster React tree in a clean, theme-immune offscreen
 * portal (1600x900 @2x Retina) and downloads a crisp PNG without touching live UI DOM.
 */
export async function renderPosterToPng(
  posterElement: React.ReactElement,
  fileNameBase: string
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('PNG export requires a browser environment.');
  }

  const host = document.createElement('div');
  host.setAttribute('data-visual-export-host', 'true');
  host.style.position = 'fixed';
  host.style.left = '-12000px';
  host.style.top = '0';
  host.style.width = '1600px';
  host.style.height = '900px';
  host.style.overflow = 'hidden';
  host.style.pointerEvents = 'none';
  host.style.zIndex = '-1';
  host.style.colorScheme = 'light';
  host.style.backgroundColor = EDITORIAL_PALETTE.canvas;
  host.style.color = EDITORIAL_PALETTE.ink;

  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    root.render(posterElement);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await waitForPosterAssets(host);

    const targetNode = (host.firstElementChild as HTMLElement | null) ?? host;
    const { toPng } = await import('html-to-image');
    const dataUrl = await toPng(targetNode, {
      width: 1600,
      height: 900,
      pixelRatio: 2,
      backgroundColor: EDITORIAL_PALETTE.canvas,
      cacheBust: true,
    });

    const cleanName = fileNameBase.replace(/\.png$/i, '');
    downloadExportBlob(dataUrlToBlob(dataUrl), `${cleanName}.png`);
  } finally {
    try {
      root.unmount();
    } catch {
      // ignore
    }
    try {
      document.body.removeChild(host);
    } catch {
      // ignore
    }
  }
}

/**
 * Generates and downloads a crisp vector PDF document via @react-pdf/renderer.
 */
export async function renderVectorPdf(
  documentElement: React.ReactElement,
  fileNameBase: string
): Promise<void> {
  const { pdf } = await import('@react-pdf/renderer');
  const blob = await pdf(documentElement as React.ReactElement<any>).toBlob();
  const cleanName = fileNameBase.replace(/\.pdf$/i, '');
  downloadExportBlob(blob, `${cleanName}.pdf`);
}
