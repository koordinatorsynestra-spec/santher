'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useWorkspaceStore,
  type SopDocumentBlock,
  type SopSectionId,
} from '@/lib/workspace-store';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';

type SaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error';

function formatWibHHmm(iso?: string | null): string {
  const dt = iso ? new Date(iso) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  })
    .format(dt)
    .replace('.', ':');
}

const SOP_TABS: readonly {
  id: SopSectionId;
  label: string;
  subtitle: string;
  accent: string;
}[] = [
  {
    id: 'admin_koordinator',
    label: 'SOP Kerja Admin & Koordinator',
    subtitle: 'Alur CSing, serah terima shift, dan jadwal pelaporan Daily / Weekly / FF',
    accent: 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0] border-[#845E7D]/30',
  },
  {
    id: 'menjalankan_akun',
    label: 'SOP Menjalankan Akun',
    subtitle: 'Standar operasional VGen, Fiverr, Etsy, Ko-fi, LTK, dan keamanan anti-suspend',
    accent: 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30',
  },
  {
    id: 'aturan_studio',
    label: "Aturan Studio (Do's & Don'ts)",
    subtitle: 'Kedisiplinan, kualitas QC, kerahasiaan NDA klien, dan tata tertib rumah usaha',
    accent: 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] border-[#D4B499]/35',
  },
] as const;

export default function SopAturanStudioPage() {
  const { store, hydrated, isTier4Admin, updateSopBlocks } = useWorkspaceStore();
  const canEditSop = !isTier4Admin;

  const [activeSection, setActiveSection] =
    useState<SopSectionId>('admin_koordinator');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Server persistence state
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const saveSeqRef = useRef<number>(0);
  const pendingRetryBlocksRef = useRef<SopDocumentBlock[] | null>(null);
  const { isBusy: isMutatingSop, runLocked: runSopMutationLocked } =
    useSubmitLock();

  // Hydrate SOP blocks from server API on mount (preserves seed only when persisted === false)
  useEffect(() => {
    if (!hydrated) return;
    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    setSaveStatus('loading');
    setSaveError(null);

    void fetch('/api/ops/sop', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          persisted?: boolean;
          blocks?: SopDocumentBlock[];
          updatedAt?: string | null;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal memuat SOP & Aturan Studio (HTTP ${res.status}).`
          );
        }
        if (json.persisted && Array.isArray(json.blocks)) {
          updateSopBlocks(() => json.blocks as SopDocumentBlock[]);
        }
        if (json.updatedAt) {
          setLastSavedWib(formatWibHHmm(json.updatedAt));
          setSaveStatus('saved');
        } else {
          setLastSavedWib('');
          setSaveStatus('idle');
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || loadSeqRef.current !== myLoadSeq) return;
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data SOP & Aturan Studio dari server.'
        );
      });

    return () => {
      controller.abort();
    };
  }, [hydrated, reloadNonce, updateSopBlocks]);

  const executeSopPut = useCallback(async (blocks: SopDocumentBlock[]) => {
    const seq = ++saveSeqRef.current;
    pendingRetryBlocksRef.current = blocks;
    setSaveStatus('saving');
    setSaveError(null);

    try {
      const res = await fetch('/api/ops/sop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ blocks }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        updatedAt?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(
          json.error || `Gagal menyimpan SOP & Aturan Studio (HTTP ${res.status}).`
        );
      }
      if (saveSeqRef.current === seq) {
        invalidateClientFetchCache('/api/ops/sop');
        pendingRetryBlocksRef.current = null;
        setLastSavedWib(formatWibHHmm(json.updatedAt));
        setSaveStatus('saved');
        setSaveError(null);
      }
    } catch (err: unknown) {
      if (saveSeqRef.current === seq) {
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan SOP & Aturan Studio ke database.'
        );
      }
    }
  }, []);

  const handleRetrySop = useCallback(() => {
    void runSopMutationLocked(async () => {
      if (pendingRetryBlocksRef.current) {
        await executeSopPut(pendingRetryBlocksRef.current);
        return;
      }
      setReloadNonce((n) => n + 1);
    });
  }, [executeSopPut, runSopMutationLocked]);

  // Add / Edit modal states
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftSection, setDraftSection] =
    useState<SopSectionId>('admin_koordinator');
  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftTag, setDraftTag] = useState<string>('');
  const [draftContent, setDraftContent] = useState<string>('');
  const [draftBulletsText, setDraftBulletsText] = useState<string>('');

  const allBlocks = store.sopBlocks ?? [];

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allBlocks.filter((block) => {
      if (!q && block.section !== activeSection) return false;
      if (!q) return true;
      const haystack = [
        block.title,
        block.tag,
        block.content,
        ...block.bullets,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allBlocks, activeSection, searchQuery]);

  const activeTabMeta =
    SOP_TABS.find((t) => t.id === activeSection) ?? SOP_TABS[0];

  const openCreateModal = () => {
    setModalMode('create');
    setEditingId(null);
    setDraftSection(activeSection);
    setDraftTitle('');
    setDraftTag('');
    setDraftContent('');
    setDraftBulletsText('');
  };

  const openEditModal = (block: SopDocumentBlock) => {
    setModalMode('edit');
    setEditingId(block.id);
    setDraftSection(block.section);
    setDraftTitle(block.title);
    setDraftTag(block.tag);
    setDraftContent(block.content);
    setDraftBulletsText(block.bullets.join('\n'));
  };

  const handleSaveBlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSop || !draftTitle.trim()) return;

    const bullets = draftBulletsText
      .split('\n')
      .map((line) => line.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);

    const today = new Date().toISOString().slice(0, 10);
    const author = store.currentViewer.name || 'Koordinator';
    const cleanTitle = draftTitle.trim();
    const cleanTag = draftTag.trim();
    const cleanContent = draftContent.trim();

    if (modalMode !== 'create' && !(modalMode === 'edit' && editingId)) {
      return;
    }

    const nextBlocks =
      modalMode === 'create'
        ? [
            ...allBlocks,
            {
              id: `sop-${Date.now().toString(36)}`,
              section: draftSection,
              title: cleanTitle,
              tag: cleanTag || 'Standar',
              content: cleanContent,
              bullets,
              updatedAt: today,
              updatedBy: author,
            } as SopDocumentBlock,
          ]
        : allBlocks.map((item) =>
            item.id === editingId
              ? {
                  ...item,
                  section: draftSection,
                  title: cleanTitle,
                  tag: cleanTag || item.tag,
                  content: cleanContent,
                  bullets,
                  updatedAt: today,
                  updatedBy: author,
                }
              : item
          );

    const createdSection = modalMode === 'create' ? draftSection : null;

    void runSopMutationLocked(async () => {
      updateSopBlocks(() => nextBlocks);
      if (createdSection) {
        setActiveSection(createdSection);
      }
      setModalMode(null);
      setEditingId(null);
      await executeSopPut(nextBlocks);
    });
  };

  const handleDeleteBlock = (id: string) => {
    if (!canEditSop) return;
    void runSopMutationLocked(async () => {
      const nextBlocks = allBlocks.filter((b) => b.id !== id);
      updateSopBlocks(() => nextBlocks);
      await executeSopPut(nextBlocks);
    });
  };

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-8">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          Memuat SOP &amp; Aturan Studio...
        </span>
      </div>
    );
  }

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1440px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5">
        {/* Header + Search + Add */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
                SOP &amp; Aturan Studio
              </h1>
              <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300 tabular-nums">
                {allBlocks.length} Dokumen Aktif
              </span>
              {saveStatus === 'loading' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Memuat...
                </span>
              )}
              {saveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#845E7D] animate-pulse" />
                  Menyimpan...
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                  Tersimpan ✓{lastSavedWib ? ` ${lastSavedWib} WIB` : ''}
                </span>
              )}
              {saveStatus === 'error' && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                  Gagal Sinkronisasi
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Panduan operasional resmi Santer Workspace — dapat diakses seluruh
              tim (Tier 1–4).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-none">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari SOP, VGen, Fiverr, NDA, QC..."
                aria-label="Cari SOP dan Aturan Studio"
                className="w-full sm:w-64 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-4 py-1.5 text-xs focus:outline-none focus:border-[#845E7D]"
              />
            </div>

            {canEditSop && (
              <button
                type="button"
                onClick={openCreateModal}
                className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-4 py-1.5 text-xs font-semibold transition-colors shrink-0"
              >
                + Tambah Panduan
              </button>
            )}
          </div>
        </header>

        {saveError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-rose-700 dark:text-rose-200">
              <strong className="font-semibold">
                Sinkronisasi SOP &amp; Aturan Studio Gagal:
              </strong>{' '}
              {saveError}
            </div>
            <button
              type="button"
              disabled={isMutatingSop}
              onClick={handleRetrySop}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0 disabled:opacity-50"
            >
              Coba Simpan Ulang
            </button>
          </div>
        )}

        {/* 3 Structured Section Tabs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {SOP_TABS.map((tab) => {
            const count = allBlocks.filter((b) => b.section === tab.id).length;
            const isSelected = activeSection === tab.id && !searchQuery.trim();
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveSection(tab.id);
                  setSearchQuery('');
                }}
                className={`text-left rounded-2xl border p-4 transition-all ${
                  isSelected
                    ? 'border-[#845E7D] bg-[#845E7D]/[0.09] dark:bg-[#845E7D]/[0.16] shadow-sm'
                    : 'border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419]/80 hover:border-[#845E7D]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                    {tab.label}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${tab.accent}`}
                  >
                    {count}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
                  {tab.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Active Section Header Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
              {searchQuery.trim()
                ? `Hasil Pencarian "${searchQuery.trim()}" (${filteredBlocks.length})`
                : activeTabMeta.label}
            </h2>
            {!searchQuery.trim() && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {activeTabMeta.subtitle}
              </p>
            )}
          </div>
          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="glass-pill text-[11px] font-medium text-zinc-600 dark:text-zinc-300"
            >
              Reset Pencarian
            </button>
          )}
        </div>

        {/* Documentation Cards */}
        {filteredBlocks.length === 0 ? (
          <div className="glass-card p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              Tidak ada dokumen yang cocok
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Coba kata kunci lain atau tambahkan panduan baru untuk kategori ini.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {filteredBlocks.map((block) => {
              const secMeta =
                SOP_TABS.find((t) => t.id === block.section) ?? SOP_TABS[0];
              return (
                <article
                  key={block.id}
                  className="glass-card p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${secMeta.accent}`}
                          >
                            {block.tag}
                          </span>
                          {searchQuery.trim() && (
                            <span className="rounded-full bg-zinc-100 dark:bg-white/10 px-2 py-0.5 text-[10px] text-zinc-500 dark:text-zinc-300">
                              {secMeta.label}
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-zinc-900 dark:text-white leading-snug">
                          {block.title}
                        </h3>
                      </div>

                      {canEditSop && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditModal(block)}
                            className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.06] hover:border-[#845E7D]/50 hover:text-[#845E7D] dark:hover:text-[#C8A2C0] px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={isMutatingSop}
                            onClick={() => handleDeleteBlock(block.id)}
                            aria-label={`Hapus ${block.title}`}
                            className="rounded-full px-1.5 py-0.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 text-sm transition-colors disabled:opacity-45"
                          >
                            &times;
                          </button>
                        </div>
                      )}
                    </div>

                    {block.content && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                        {block.content}
                      </p>
                    )}

                    {block.bullets.length > 0 && (
                      <ul className="space-y-1.5 pt-1">
                        {block.bullets.map((point, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-2 rounded-xl border border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-white/[0.025] px-3 py-2 text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed"
                          >
                            <span className="font-bold text-[#845E7D] dark:text-[#C8A2C0] shrink-0 mt-0.5">
                              {idx + 1}.
                            </span>
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-zinc-200/60 dark:border-white/[0.06] text-[10.5px] text-zinc-400">
                    <span>Diperbarui oleh {block.updatedBy}</span>
                    <span className="tabular-nums">{block.updatedAt}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Create / Edit SOP Modal (Tier 1–3 only) */}
        {modalMode && canEditSop && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
            onClick={() => setModalMode(null)}
          >
            <form
              onSubmit={handleSaveBlock}
              onClick={(e) => e.stopPropagation()}
              className="sw-modal-surface w-full max-w-lg rounded-2xl border p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-zinc-200/70 dark:border-white/10 pb-3">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  {modalMode === 'create'
                    ? 'Tambah Panduan SOP / Aturan'
                    : 'Edit Panduan SOP / Aturan'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white text-base"
                >
                  &times;
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Kategori Bagian
                  </label>
                  <select
                    value={draftSection}
                    onChange={(e) =>
                      setDraftSection(e.target.value as SopSectionId)
                    }
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2.5 py-1.5 text-xs outline-none"
                  >
                    {SOP_TABS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Label / Tag Singkat
                  </label>
                  <input
                    type="text"
                    value={draftTag}
                    onChange={(e) => setDraftTag(e.target.value)}
                    placeholder="Contoh: CSing, Fiverr, QC, NDA"
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Judul Panduan *
                  </label>
                  <input
                    type="text"
                    required
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="Contoh: Standar Komunikasi Revisi Klien"
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Ringkasan / Kebijakan Utama
                  </label>
                  <textarea
                    rows={2}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    placeholder="Penjelasan singkat tujuan SOP/aturan ini..."
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] p-2.5 text-xs outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Poin-Poin Aturan (1 baris = 1 poin)
                  </label>
                  <textarea
                    rows={4}
                    value={draftBulletsText}
                    onChange={(e) => setDraftBulletsText(e.target.value)}
                    placeholder={'Poin aturan 1\nPoin aturan 2\nPoin aturan 3'}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] p-2.5 text-xs outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="rounded-full border border-zinc-200/80 dark:border-white/10 px-4 py-1.5 text-xs"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isMutatingSop}
                  className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] text-white px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {isMutatingSop ? 'Menyimpan...' : 'Simpan Panduan'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
