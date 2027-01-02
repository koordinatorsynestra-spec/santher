'use client';

import { useEffect, useMemo, useState } from 'react';
import type { StudioWeeklyReportPdfProps } from './studio-weekly-report-pdf';
import type { WeeklyPersonalNote } from './studio-weekly-canva-pdf';
import type { StudioDeckTeamMember } from '@/lib/studio-report-deck-data';
import { downloadExportBlob } from '@/lib/visual-export-runner';

/**
 * Pop-up shown before the Weekly Report (template studio) is downloaded.
 * Lets the coordinator type the "Teknis" / "Non Teknis" notes for every team
 * member. Notes are kept in this browser per studio + period + week, so a
 * second download of the same week starts from what was typed before.
 */

const STORAGE_PREFIX = 'santher.weeklyPersonalNotes.v1';

function storageKey(payload: StudioWeeklyReportPdfProps): string {
  const period = payload.activePeriodKey || String(payload.activeMonth);
  return `${STORAGE_PREFIX}:${String(payload.studioId)}:${period}:${String(payload.activeWeek)}`;
}

function readNotes(key: string): Record<string, WeeklyPersonalNote> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, WeeklyPersonalNote> = {};
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      const v = val as Partial<WeeklyPersonalNote> | null;
      out[id] = {
        teknis: typeof v?.teknis === 'string' ? v.teknis : '',
        nonTeknis: typeof v?.nonTeknis === 'string' ? v.nonTeknis : '',
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeNotes(key: string, notes: Record<string, WeeklyPersonalNote>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(notes));
  } catch {
    // Storage full or blocked: the PDF still gets the notes for this download.
  }
}

export interface WeeklyCanvaExportRequest {
  payload: StudioWeeklyReportPdfProps;
  fileName: string;
}

export function WeeklyPersonalNotesDialog({
  request,
  onClose,
}: {
  request: WeeklyCanvaExportRequest | null;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<StudioDeckTeamMember[]>([]);
  const [notes, setNotes] = useState<Record<string, WeeklyPersonalNote>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = useMemo(() => (request ? storageKey(request.payload) : ''), [request]);

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void import('./studio-weekly-canva-pdf').then((mod) => {
      if (cancelled) return;
      setError(null);
      setNotes(readNotes(storageKey(request.payload)));
      try {
        setMembers(mod.getCanvaWeeklyTeamMembers(request.payload));
      } catch {
        setMembers([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [request]);

  if (!request) return null;

  const update = (id: string, field: keyof WeeklyPersonalNote, value: string) => {
    setNotes((prev) => {
      const next = {
        ...prev,
        [id]: { teknis: prev[id]?.teknis ?? '', nonTeknis: prev[id]?.nonTeknis ?? '', [field]: value },
      };
      writeNotes(key, next);
      return next;
    });
  };

  const handleDownload = async () => {
    setBusy(true);
    setError(null);
    try {
      writeNotes(key, notes);
      const { generateStudioWeeklyCanvaPdfBlob } = await import('./studio-weekly-canva-pdf');
      const blob = await generateStudioWeeklyCanvaPdfBlob({
        ...request.payload,
        personalNotes: notes,
      });
      downloadExportBlob(blob, request.fileName.endsWith('.pdf') ? request.fileName : `${request.fileName}.pdf`);
      onClose();
    } catch (err) {
      console.error('Failed to export weekly template PDF:', err);
      setError(err instanceof Error ? err.message : 'Gagal membuat PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-3"
      onClick={() => (busy ? null : onClose())}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Catatan Personal Team untuk Weekly Report"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-[#1C1920] border border-zinc-200 dark:border-white/10 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-4 pb-3 border-b border-zinc-200/80 dark:border-white/10">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Catatan Personal Team
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Isi catatan Teknis &amp; Non Teknis tiap anggota (satu baris = satu poin). Boleh
            dikosongkan. Catatan tersimpan otomatis untuk minggu ini.
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
          {members.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Tidak ada anggota tim untuk studio ini. Report tetap bisa di-download.
            </p>
          ) : (
            members.map((m) => (
              <div
                key={m.id}
                className="rounded-xl border border-zinc-200/80 dark:border-white/10 p-3"
              >
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {m.name}
                  </span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{m.role}</span>
                </div>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Teknis
                    <textarea
                      value={notes[m.id]?.teknis ?? ''}
                      onChange={(e) => update(m.id, 'teknis', e.target.value)}
                      rows={3}
                      placeholder="Contoh: Asseting YCH Christmas"
                      className="mt-1 w-full rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#15121A] px-2 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#3550E8]"
                    />
                  </label>
                  <label className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                    Non Teknis
                    <textarea
                      value={notes[m.id]?.nonTeknis ?? ''}
                      onChange={(e) => update(m.id, 'nonTeknis', e.target.value)}
                      rows={3}
                      placeholder="Contoh: Perlu menumbuhkan rasa memiliki"
                      className="mt-1 w-full rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-[#15121A] px-2 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#3550E8]"
                    />
                  </label>
                </div>
              </div>
            ))
          )}
        </div>

        {error ? (
          <p className="px-5 pb-1 text-xs text-red-600 dark:text-red-400">{error}</p>
        ) : null}

        <div className="px-5 py-3 border-t border-zinc-200/80 dark:border-white/10 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl border border-zinc-200 dark:border-white/10 px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 disabled:opacity-45"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDownload()}
            className="rounded-xl bg-[#3550E8] hover:bg-[#2238C9] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-45"
          >
            {busy ? 'Menyiapkan PDF...' : 'Download Weekly Report PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}
