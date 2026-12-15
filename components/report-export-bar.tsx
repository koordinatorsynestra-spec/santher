'use client';

import React, { useState, type RefObject } from 'react';
import type {
  DocSectionSpec,
  ExecutiveSlideSpec,
} from '@/lib/export-utils';
import { buildFallbackSlidesFromDocSections } from '@/lib/executive-report-engine';

export type { DocSectionSpec, ExecutiveSlideSpec };

export interface ReportExportBarProps {
  targetRef?: RefObject<HTMLElement | null>;
  fileNamePrefix: string;
  csvRows: ReadonlyArray<Record<string, string | number>>;
  docTitle: string;
  docSubtitle?: string;
  docSections: readonly DocSectionSpec[];
  executiveSlides?: readonly ExecutiveSlideSpec[];
  onCustomPngExport?: () => Promise<void> | void;
  onCustomPdfExport?: () => Promise<void> | void;
}

type ExportFormat = 'png' | 'pdf' | 'csv' | 'doc';

export function ReportExportBar({
  fileNamePrefix,
  csvRows,
  docTitle,
  docSubtitle,
  docSections,
  executiveSlides,
  onCustomPngExport,
  onCustomPdfExport,
}: ReportExportBarProps) {
  const [busyFormat, setBusyFormat] = useState<ExportFormat | null>(null);

  const resolveSlides = (): readonly ExecutiveSlideSpec[] => {
    if (executiveSlides && executiveSlides.length > 0) {
      return executiveSlides;
    }
    return buildFallbackSlidesFromDocSections({
      docTitle,
      docSubtitle,
      docSections,
    });
  };

  async function handleExportPng() {
    if (busyFormat) return;
    setBusyFormat('png');
    try {
      if (onCustomPngExport) {
        await onCustomPngExport();
      } else {
        const { exportExecutiveDeckToPng } = await import('@/lib/export-utils');
        await exportExecutiveDeckToPng(resolveSlides(), fileNamePrefix);
      }
    } catch (err) {
      console.error('Failed to export Executive PNG:', err);
    } finally {
      setBusyFormat(null);
    }
  }

  async function handleExportPdf() {
    if (busyFormat) return;
    setBusyFormat('pdf');
    try {
      if (onCustomPdfExport) {
        await onCustomPdfExport();
      } else {
        const { exportExecutiveDeckToPdf } = await import('@/lib/export-utils');
        await exportExecutiveDeckToPdf(resolveSlides(), fileNamePrefix);
      }
    } catch (err) {
      console.error('Failed to export Executive PDF:', err);
    } finally {
      setBusyFormat(null);
    }
  }

  async function handleExportCsv() {
    if (busyFormat) return;
    setBusyFormat('csv');
    try {
      const { exportExecutiveDataToCsv } = await import('@/lib/export-utils');
      exportExecutiveDataToCsv(csvRows, fileNamePrefix);
    } finally {
      setBusyFormat(null);
    }
  }

  async function handleExportDoc() {
    if (busyFormat) return;
    setBusyFormat('doc');
    try {
      const { exportExecutiveReportToDoc } = await import('@/lib/export-utils');
      exportExecutiveReportToDoc({
        docTitle,
        docSubtitle,
        docSections,
        fileNamePrefix,
      });
    } finally {
      setBusyFormat(null);
    }
  }

  const buttonClass =
    'inline-flex h-7 sm:h-8 shrink-0 items-center rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#1C1920] px-2 sm:px-2.5 font-sans tracking-tight text-[10.5px] sm:text-[11px] font-medium whitespace-nowrap tabular-nums text-zinc-700 dark:text-zinc-200 transition-colors hover:border-[#845E7D] hover:bg-[#845E7D] hover:text-white disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <div
      role="group"
      aria-label="Executive Report Export Toolbar"
      data-export-ignore="true"
      className="flex shrink-0 items-center gap-1 whitespace-nowrap"
    >
      <button
        type="button"
        onClick={handleExportPng}
        disabled={busyFormat !== null}
        className={buttonClass}
      >
        <span>{busyFormat === 'png' ? 'Rendering...' : 'PNG'}</span>
      </button>

      <button
        type="button"
        onClick={handleExportPdf}
        disabled={busyFormat !== null}
        className={buttonClass}
      >
        <span>{busyFormat === 'pdf' ? 'Rendering...' : 'PDF'}</span>
      </button>

      <button
        type="button"
        onClick={handleExportCsv}
        disabled={busyFormat !== null}
        className={buttonClass}
      >
        <span>{busyFormat === 'csv' ? 'Exporting...' : 'CSV'}</span>
      </button>

      <button
        type="button"
        onClick={handleExportDoc}
        disabled={busyFormat !== null}
        className={buttonClass}
      >
        <span>{busyFormat === 'doc' ? 'Exporting...' : 'DOC'}</span>
      </button>
    </div>
  );
}
