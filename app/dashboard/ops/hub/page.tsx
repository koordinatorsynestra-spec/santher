'use client';

import React, { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  STUDIO_SLUG_LIST,
  STUDIO_SLUG_TO_ID,
  useWorkspaceStore,
  type StudioScopeSlug,
} from '@/lib/workspace-store';
import {
  isConvertibleImageFile,
  UPLOAD_STATUS_CONVERTING,
  uploadFileOrProofToStorage,
} from '@/lib/storage-upload';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { filterActiveStudios, isStudioArchived } from '@/lib/studio-archive-guard';

type HubCategory = 'Pengumuman' | 'Event' | 'Kontrak' | 'Dokumen & Drive';

interface HubDriveLink {
  label: string;
  url: string;
}

interface HubAttachment {
  name: string;
  url: string;
  type: 'image' | 'document';
  size?: number;
}

interface ManagementHubItem {
  id: string;
  title: string;
  category: HubCategory;
  target_scope?: string;
  target_studio: string;
  is_pinned: boolean;
  content: string;
  description?: string;
  drive_links: HubDriveLink[];
  attachments: HubAttachment[];
  created_by: string | null;
  author_name: string;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

const HUB_CATEGORIES: readonly HubCategory[] = [
  'Pengumuman',
  'Event',
  'Kontrak',
  'Dokumen & Drive',
] as const;

const CATEGORY_STYLES: Record<HubCategory, string> = {
  Pengumuman:
    'bg-[#845E7D]/15 text-[#7E5A79] border-[#845E7D]/30 dark:text-[#DFC5DA]',
  Event:
    'bg-[#D4B499]/20 text-[#8A6544] border-[#D4B499]/35 dark:text-[#D4B499]',
  Kontrak:
    'bg-[#5E9E7E]/15 text-[#4E7A56] border-[#7CA982]/35 dark:text-[#7CA982]',
  'Dokumen & Drive':
    'bg-indigo-500/15 text-indigo-700 border-indigo-500/30 dark:text-indigo-300',
};

const INPUT_CLASS =
  'w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 transition-colors focus:border-[#845E7D] dark:focus:border-[#C99EC2] focus:outline-none';

function formatWibDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return (
      d.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' WIB'
    );
  } catch {
    return iso;
  }
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ManagementHubPage() {
  const { store, hydrated, viewerTier, activePeriodKey, allowedStudioScopes } =
    useWorkspaceStore();

  const activeHubStudioSlugs = useMemo(
    () => filterActiveStudios(STUDIO_SLUG_LIST, store.studioProfiles),
    [store.studioProfiles]
  );

  const canManagePosts = viewerTier === 1 || viewerTier === 2;

  const [items, setItems] = useState<ManagementHubItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | HubCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Create / Edit Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<HubCategory>('Pengumuman');
  const [targetStudio, setTargetStudio] = useState<string>('global');
  const [isPinned, setIsPinned] = useState(false);
  const [content, setContent] = useState('');
  const [driveLinks, setDriveLinks] = useState<HubDriveLink[]>([]);
  const [attachments, setAttachments] = useState<HubAttachment[]>([]);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const { isBusy: uploadingFiles, runLocked: runUploadLocked } = useSubmitLock();
  const { isBusy: submitting, runLocked: runSubmitLocked } = useSubmitLock();
  const { isBusy: deletingPost, runLocked: runDeleteLocked } = useSubmitLock();
  const { isBusy: pinningPost, runLocked: runPinLocked } = useSubmitLock();

  // Image Lightbox state
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
  } | null>(null);

  const loadHubItems = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/hub', { cache: 'no-store' });
      const json = (await res.json()) as {
        ok?: boolean;
        items?: ManagementHubItem[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Gagal memuat Info & Dokumen.');
      }
      setItems(json.items ?? []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat Info & Dokumen.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHubItems();
  }, [loadHubItems]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const allowedSet = new Set<string>(allowedStudioScopes);

    return items
      .filter((item) => {
        const itemScope = (item.target_scope || item.target_studio || 'global').toLowerCase();
        if (
          itemScope !== 'global' &&
          isStudioArchived(itemScope, store.studioProfiles)
        ) {
          return false;
        }
        // Target scope visibility: global visible to all; studio-specific visible to Tier 1 or members of that studio
        if (
          viewerTier !== 1 &&
          itemScope !== 'global' &&
          !allowedSet.has(itemScope)
        ) {
          return false;
        }
        if (categoryFilter !== 'ALL' && item.category !== categoryFilter) {
          return false;
        }
        if (!q) return true;
        const driveText = (item.drive_links ?? [])
          .map((d) => `${d.label} ${d.url}`)
          .join(' ')
          .toLowerCase();
        const attText = (item.attachments ?? [])
          .map((a) => a.name)
          .join(' ')
          .toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.content.toLowerCase().includes(q) ||
          item.author_name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          driveText.includes(q) ||
          attText.includes(q)
        );
      })
      .sort((a, b) => {
        if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [items, categoryFilter, searchQuery, viewerTier, allowedStudioScopes, store.studioProfiles]);

  function openCreateModal() {
    setEditingId(null);
    setTitle('');
    setCategory('Pengumuman');
    setTargetStudio('global');
    setIsPinned(false);
    setContent('');
    setDriveLinks([]);
    setAttachments([]);
    setModalOpen(true);
  }

  function openEditModal(item: ManagementHubItem) {
    setEditingId(item.id);
    setTitle(item.title);
    setCategory(item.category);
    setTargetStudio(item.target_scope || item.target_studio || 'global');
    setIsPinned(Boolean(item.is_pinned));
    setContent(item.description ?? item.content ?? '');
    setDriveLinks(Array.isArray(item.drive_links) ? [...item.drive_links] : []);
    setAttachments(Array.isArray(item.attachments) ? [...item.attachments] : []);
    setModalOpen(true);
  }

  function addDriveLinkRow() {
    setDriveLinks((prev) => [...prev, { label: '', url: '' }]);
  }

  function updateDriveLinkRow(idx: number, patch: Partial<HubDriveLink>) {
    setDriveLinks((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
  }

  function removeDriveLinkRow(idx: number) {
    setDriveLinks((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await runUploadLocked(async () => {
      setUploadStatusText(UPLOAD_STATUS_CONVERTING);
      try {
        const uploadedBatch: HubAttachment[] = [];
        for (const file of files) {
          const isImg = isConvertibleImageFile(file);
          const res = await uploadFileOrProofToStorage({
            file,
            bucket: 'hub_files',
            studioId: targetStudio || 'global',
            periodKey: activePeriodKey || '2026-10',
            profile: 'hub_photo',
            onStatusChange: (st) => setUploadStatusText(st),
          });
          uploadedBatch.push({
            name: file.name,
            url: res.url,
            type: isImg ? 'image' : 'document',
            size: res.sizeBytes,
          });
        }
        setAttachments((prev) => [...prev, ...uploadedBatch]);
        setToast(`${uploadedBatch.length} file berhasil diunggah ke hub_files.`);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal mengunggah lampiran.'
        );
      } finally {
        setUploadStatusText('');
      }
    });
  }

  async function handleSubmitModal(e: FormEvent) {
    e.preventDefault();
    if (!canManagePosts || !title.trim()) return;
    await runSubmitLocked(async () => {
      setErrorMsg(null);
      try {
        const cleanLinks = driveLinks
          .map((l) => ({
            label: l.label.trim() || 'Google Drive',
            url: l.url.trim(),
          }))
          .filter((l) => l.url.length > 0);

        const method = editingId ? 'PATCH' : 'POST';
        const resolvedScope = (targetStudio || 'global').toLowerCase();
        const bodyPayload = {
          ...(editingId ? { id: editingId } : {}),
          title: title.trim(),
          category,
          target_scope: resolvedScope,
          target_studio: resolvedScope,
          description: content.trim(),
          content: content.trim(),
          is_pinned: isPinned,
          drive_links: cleanLinks,
          attachments,
        };

        const res = await fetch('/api/hub', {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          item?: ManagementHubItem;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.item) {
          throw new Error(json.error || 'Gagal menyimpan postingan Info & Dokumen.');
        }

        if (editingId) {
          setItems((prev) =>
            prev.map((it) => (it.id === json.item!.id ? json.item! : it))
          );
          setToast('Postingan berhasil diperbarui.');
        } else {
          setItems((prev) => [json.item!, ...prev]);
          setToast('Postingan baru berhasil diterbitkan ke Info & Dokumen.');
        }
        setModalOpen(false);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal menyimpan postingan.'
        );
      }
    });
  }

  async function handleTogglePin(item: ManagementHubItem) {
    if (!canManagePosts) return;
    await runPinLocked(async () => {
      setErrorMsg(null);
      const prevPinned = item.is_pinned;
      const nextPinned = !prevPinned;
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, is_pinned: nextPinned } : it
        )
      );
      try {
        const res = await fetch('/api/hub', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.id, is_pinned: nextPinned }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          item?: ManagementHubItem;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.item) {
          throw new Error(
            json.error || `Gagal memperbarui status sematan (${res.status}).`
          );
        }
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? json.item! : it))
        );
        setToast(
          nextPinned
            ? `Postingan "${item.title}" disematkan di atas.`
            : `Sematan "${item.title}" dilepas.`
        );
      } catch (err) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id ? { ...it, is_pinned: prevPinned } : it
          )
        );
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Gagal memperbarui status sematan postingan.'
        );
      }
    });
  }

  async function handleDeleteItem(item: ManagementHubItem) {
    if (!canManagePosts || deletingPost) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Hapus postingan "${item.title}"?`)
    ) {
      return;
    }
    await runDeleteLocked(async () => {
      setErrorMsg(null);
      const prevItems = items;
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      try {
        const res = await fetch(`/api/hub?id=${encodeURIComponent(item.id)}`, {
          method: 'DELETE',
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || json.ok === false) {
          throw new Error(
            json.error || `Gagal menghapus postingan (${res.status}).`
          );
        }
        setToast(`Postingan "${item.title}" dihapus.`);
      } catch (err) {
        setItems(prevItems);
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal menghapus postingan.'
        );
      }
    });
  }

  if (!hydrated) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-8">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Memuat Info &amp; Dokumen...
        </span>
      </div>
    );
  }

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1400px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5">
        {/* ================= HEADER ================= */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
                Info &amp; Dokumen
              </h1>
              <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Management Hub · {visibleItems.length} Postingan
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Pusat pengumuman resmi, agenda event, kontrak, tautan Google Drive, dan dokumen kerja Santer Workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canManagePosts && (
              <button
                type="button"
                onClick={openCreateModal}
                className="shrink-0 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors"
              >
                + Buat Postingan
              </button>
            )}
            <GlobalCommandSearchTrigger
              studioScopeLabel="Management Hub"
              allowStudioSwitch={false}
              showMonthSelector={false}
              periodLabel="All Tiers"
              customActions={
                canManagePosts ? (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 py-1.5 text-xs font-semibold text-white transition-colors"
                  >
                    + Buat Postingan
                  </button>
                ) : undefined
              }
            />
          </div>
        </header>

        {toast && (
          <div className="glass-card flex items-center justify-between px-4 py-2.5 text-xs font-medium text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/35">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="px-1 opacity-70 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="glass-card border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Tutup pesan error"
              className="px-1 opacity-75 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {/* ================= FILTER PILLS & SEARCH ================= */}
        <section className="glass-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex overflow-x-auto no-scrollbar items-center gap-1.5 whitespace-nowrap pb-1 md:pb-0">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={
                categoryFilter === 'ALL'
                  ? 'glass-pill-active px-3.5 py-1.5 text-xs font-semibold'
                  : 'glass-pill px-3.5 py-1.5 text-xs font-medium'
              }
            >
              Semua ({items.length})
            </button>
            {HUB_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={
                  categoryFilter === cat
                    ? 'glass-pill-active px-3.5 py-1.5 text-xs font-semibold'
                    : 'glass-pill px-3.5 py-1.5 text-xs font-medium'
                }
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari pengumuman, kontrak, link Drive..."
              className="h-9 w-full md:w-72 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-4 text-xs placeholder:text-zinc-400 focus:border-[#845E7D] focus:outline-none"
            />
            {canManagePosts && (
              <button
                type="button"
                onClick={openCreateModal}
                className="md:hidden shrink-0 h-9 rounded-full bg-[#7E5A79] px-3.5 text-xs font-semibold text-white"
              >
                + Baru
              </button>
            )}
          </div>
        </section>

        {/* ================= FEED CARDS ================= */}
        {loading ? (
          <div className="glass-card py-16 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Memuat feed Info &amp; Dokumen...
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="glass-card border-dashed py-16 text-center space-y-3">
            <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              Belum ada info atau dokumen yang cocok.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {canManagePosts
                ? 'Klik "+ Buat Postingan" untuk membagikan pengumuman, jadwal event, tautan Drive, atau dokumen resmi.'
                : 'Pengumuman dan dokumen dari Manajemen Santer Workspace akan tampil otomatis di sini.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {visibleItems.map((item) => {
              const itemScope = item.target_scope || item.target_studio || 'global';
              const targetStudioId =
                itemScope !== 'global'
                  ? STUDIO_SLUG_TO_ID[itemScope as StudioScopeSlug]
                  : null;
              const imageAtts = (item.attachments ?? []).filter(
                (a) => a.type === 'image'
              );
              const docAtts = (item.attachments ?? []).filter(
                (a) => a.type !== 'image'
              );

              return (
                <article
                  key={item.id}
                  className={`glass-card p-5 flex flex-col gap-4 transition-colors ${
                    item.is_pinned
                      ? 'border-[#845E7D]/45 ring-1 ring-[#845E7D]/20'
                      : ''
                  }`}
                >
                  {/* Top Metadata Bar */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.is_pinned && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#7E5A79] text-white px-2.5 py-0.5 text-[10px] font-semibold">
                          📌 Disematkan
                        </span>
                      )}
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                          CATEGORY_STYLES[item.category] ?? CATEGORY_STYLES.Pengumuman
                        }`}
                      >
                        {item.category}
                      </span>
                      {targetStudioId ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-700 dark:text-zinc-200">
                          <StudioAvatar
                            studioId={targetStudioId}
                            sizeClass="h-3.5 w-3.5"
                            textClass="text-[7px] font-bold"
                          />
                          <span>{targetStudioId}</span>
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                          Global · Semua Unit
                        </span>
                      )}
                    </div>

                    {canManagePosts && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={pinningPost}
                          onClick={() => void handleTogglePin(item)}
                          title={item.is_pinned ? 'Lepas sematan' : 'Sematkan di atas'}
                          className="rounded-full border border-zinc-200/80 dark:border-white/10 px-2.5 py-1 text-[10.5px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-45"
                        >
                          {item.is_pinned ? 'Unpin' : 'Pin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="rounded-full border border-zinc-200/80 dark:border-white/10 px-2.5 py-1 text-[10.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white hover:border-transparent transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={deletingPost}
                          onClick={() => void handleDeleteItem(item)}
                          className="rounded-full border border-rose-200/80 dark:border-rose-500/25 px-2.5 py-1 text-[10.5px] font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500 hover:text-white disabled:opacity-45 transition-colors"
                        >
                          Hapus
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Title & Content */}
                  <div className="space-y-2">
                    <h2 className="text-base font-bold tracking-tight text-zinc-900 dark:text-white">
                      {item.title}
                    </h2>
                    {item.content && (
                      <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                        {item.content}
                      </p>
                    )}
                  </div>

                  {/* Clickable Google Drive Links */}
                  {item.drive_links && item.drive_links.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {item.drive_links.map((link, idx) => (
                        <a
                          key={`${item.id}-drv-${idx}`}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/30 bg-[#845E7D]/[0.08] hover:bg-[#845E7D] hover:text-white px-3 py-1.5 text-[11px] font-semibold text-[#6D4764] dark:text-[#DFC5DA] dark:hover:text-white transition-colors"
                        >
                          <span>↗</span>
                          <span>{link.label || 'Buka Google Drive'}</span>
                        </a>
                      ))}
                    </div>
                  )}

                  {/* Image Thumbnails (Inline Lightbox Preview) */}
                  {imageAtts.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {imageAtts.map((img, idx) => (
                        <button
                          key={`${item.id}-img-${idx}`}
                          type="button"
                          onClick={() =>
                            setLightboxImage({ url: img.url, name: img.name })
                          }
                          className="group relative aspect-video overflow-hidden rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-100 dark:bg-zinc-900"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={img.url}
                            alt={img.name}
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 py-1 text-[10px] text-white truncate text-left">
                            {img.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Direct Document Download Buttons */}
                  {docAtts.length > 0 && (
                    <div className="space-y-1.5">
                      {docAtts.map((doc, idx) => (
                        <a
                          key={`${item.id}-doc-${idx}`}
                          href={doc.url}
                          download={doc.name}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.03] hover:border-[#5E9E7E]/50 px-3.5 py-2 text-xs transition-colors"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="rounded-lg bg-[#5E9E7E]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#4E7A56] dark:text-[#7CA982]">
                              FILE
                            </span>
                            <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                              {doc.name}
                            </span>
                            {doc.size ? (
                              <span className="shrink-0 text-[10px] text-zinc-400">
                                ({formatFileSize(doc.size)})
                              </span>
                            ) : null}
                          </div>
                          <span className="shrink-0 rounded-full bg-zinc-100 dark:bg-white/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-zinc-700 dark:text-zinc-200">
                            Download &darr;
                          </span>
                        </a>
                      ))}
                    </div>
                  )}

                  {/* Footer Author & Timestamp */}
                  <div className="mt-auto pt-3 border-t border-zinc-200/60 dark:border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span>
                      Oleh <strong className="text-zinc-700 dark:text-zinc-200">{item.author_name}</strong>
                    </span>
                    <span className="tabular-nums">{formatWibDate(item.created_at)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* ================= CREATE / EDIT MODAL (TIER 1 & TIER 2) ================= */}
      {modalOpen && canManagePosts && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingId ? 'Edit Postingan Hub' : 'Buat Postingan Baru'}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] px-5 py-4 shrink-0">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  {editingId ? 'Edit Postingan Info & Dokumen' : 'Buat Postingan Info & Dokumen'}
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Bagikan pengumuman, event, link Google Drive, atau unggah foto/dokumen ke seluruh tim.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitModal(e)}
              className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Judul Postingan *
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Jadwal Townhall Q4 & Folder Kontrak 2026"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Kategori
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as HubCategory)}
                    className={INPUT_CLASS}
                  >
                    {HUB_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Target Studio
                  </label>
                  <select
                    value={targetStudio}
                    onChange={(e) => setTargetStudio(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="global">
                      Global (Semua {activeHubStudioSlugs.length} Unit)
                    </option>
                    {activeHubStudioSlugs.map((slug) => (
                      <option key={slug} value={slug}>
                        {STUDIO_SLUG_TO_ID[slug]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] px-3.5 py-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="h-4 w-4 accent-[#845E7D]"
                />
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                  Pin di Atas (Selalu tampil paling atas di feed Info &amp; Dokumen)
                </span>
              </label>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Isi / Catatan
                </label>
                <textarea
                  rows={4}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Tulis detail pengumuman, rundown event, atau catatan dokumen..."
                  className={INPUT_CLASS}
                />
              </div>

              {/* Multiple Google Drive Links */}
              <div className="space-y-2 border-t border-zinc-200/70 dark:border-white/[0.08] pt-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                    Tautan Google Drive / Link Penting
                  </label>
                  <button
                    type="button"
                    onClick={addDriveLinkRow}
                    className="rounded-full bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.08] px-3 py-1 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200"
                  >
                    + Tambah Link Drive
                  </button>
                </div>
                {driveLinks.map((lnk, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={lnk.label}
                      onChange={(e) =>
                        updateDriveLinkRow(idx, { label: e.target.value })
                      }
                      placeholder="Label (cth: Folder Kontrak 2026)"
                      className={`sm:col-span-4 ${INPUT_CLASS}`}
                    />
                    <input
                      type="url"
                      value={lnk.url}
                      onChange={(e) =>
                        updateDriveLinkRow(idx, { url: e.target.value })
                      }
                      placeholder="https://drive.google.com/..."
                      className={`sm:col-span-7 ${INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      onClick={() => removeDriveLinkRow(idx)}
                      className="sm:col-span-1 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-bold"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>

              {/* Multi File / Foto Upload (WebP / Docs -> hub_files) */}
              <div className="space-y-2.5 border-t border-zinc-200/70 dark:border-white/[0.08] pt-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                    Lampiran Foto / Dokumen (PDF, DOCX, XLSX, Gambar)
                  </label>
                  <label className="cursor-pointer rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors">
                    {uploadingFiles
                      ? uploadStatusText || UPLOAD_STATUS_CONVERTING
                      : '+ Upload File / Foto'}
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                      disabled={uploadingFiles}
                      onChange={(e) => void handleFileUpload(e)}
                      className="sr-only"
                    />
                  </label>
                </div>

                {attachments.length > 0 && (
                  <div className="space-y-1.5">
                    {attachments.map((att, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="rounded-md bg-[#845E7D]/15 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-[#7E5A79] dark:text-[#DFC5DA]">
                            {att.type === 'image' ? 'IMG' : 'DOC'}
                          </span>
                          <span className="truncate font-medium">{att.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="text-xs text-rose-500 hover:underline shrink-0"
                        >
                          Hapus
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              <div className="sticky bottom-0 flex items-center justify-end gap-2.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#161419] pt-4 pb-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-full border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || uploadingFiles}
                  className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50"
                >
                  {submitting
                    ? 'Menyimpan...'
                    : editingId
                      ? 'Simpan Perubahan'
                      : 'Terbitkan Postingan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= INLINE IMAGE LIGHTBOX ================= */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-zinc-950/90 backdrop-blur-md"
          onClick={() => setLightboxImage(null)}
        >
          <div className="flex items-center justify-between px-6 py-4 text-white">
            <span className="text-xs font-medium truncate">
              {lightboxImage.name}
            </span>
            <div className="flex items-center gap-3">
              <a
                href={lightboxImage.url}
                download={lightboxImage.name}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="rounded-full border border-white/30 px-3 py-1 text-xs font-medium hover:bg-[#845E7D] transition-colors"
              >
                Download
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="rounded-full px-2.5 py-1 text-sm hover:bg-white/10"
              >
                ✕
              </button>
            </div>
          </div>
          <div
            className="flex-1 flex items-center justify-center p-6"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-full max-w-full rounded-2xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
