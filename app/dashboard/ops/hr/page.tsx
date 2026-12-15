'use client';

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useWorkspaceStore,
  StudioId,
  StudioScopeSlug,
  STUDIO_ID_TO_SLUG,
  STUDIO_LIST,
  STUDIO_ROSTERS,
  STUDIO_SLUG_LIST,
  STUDIO_SLUG_TO_ID,
  STUDIO_UNIT_TYPES,
  HrMemberDocuments,
  HrDocumentPreview,
  computeHrMemberStatus,
  computeContractReminder,
  getStudioLogoUrl,
  makePortraitSvgDataUri,
  isRealAvatarPhotoUrl,
} from '@/lib/workspace-store';
import {
  resolveLiveStudioCoordinator,
  resolveStudioDisplayProfile,
} from '@/lib/overview-sync-utils';
import { canViewerSeeHrMember } from '@/lib/rbac-scope';
import {
  buildHrDirectoryHierarchy,
  readDisplayOrder,
  reorderCardsWithDisplayOrder,
  resolvePrimaryStudioSlug,
  type HrStudioCardItem,
} from '@/lib/hr-roster-utils';
import {
  HR_DOC_KEYS,
  parseHrDocumentSlot,
  validateHrDocumentFile,
  type HrStoredDocumentObject,
} from '@/lib/hr-documents-utils';
import {
  signHrDocumentPathsViaApi,
  uploadCompressedWebpToStorage,
} from '@/lib/storage-upload';
import {
  normalizeDbStudioIdToSlug,
  type HrUserMeta,
} from '@/lib/supabase/live-sync';
import { computeAgeYears, computeCareerYears } from '@/lib/payroll-database';
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientFetchCache,
} from '@/lib/client-fetch-cache';
import { DynamicIslandConfigSync } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { AvatarCropEditor, UserAvatar } from '@/components/user-avatar';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import {
  filterActiveOperationalStudios,
  getHrMemberArchiveState,
  getHrTalentArchiveState,
  isStudioArchived,
  type HrArchiveReason,
  type HrArchiveStateResult,
} from '@/lib/studio-archive-guard';

type DocFieldKey = keyof HrMemberDocuments;
type StatusFilter = 'ALL' | 'ACTIVE' | 'IDLE' | 'EXPIRING';
type HrRosterView = 'ACTIVE' | 'ARCHIVED';
type HrDocFilePreview = HrDocumentPreview & {
  path?: string;
  bucket?: 'hr-vault' | 'proofs' | 'external';
};
type HrUserMetaWithOrder = Omit<HrUserMeta, 'documents' | 'documentFiles'> & {
  display_order?: number | null;
  documents?: Partial<
    Record<DocFieldKey, boolean | string | HrStoredDocumentObject | null>
  >;
  documentFiles?: Record<string, HrDocFilePreview | null>;
};

interface LiveHrApiRow {
  id: string;
  email: string;
  full_name: string;
  role_label: string;
  division: string | null;
  tier: 1 | 2 | 3 | 4;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
  assigned_account_ids: string[] | null;
  avatar_url: string | null;
  is_active: boolean;
  hr_meta?: HrUserMetaWithOrder | null;
}

interface LiveHrPerson {
  id: string;
  email: string;
  name: string;
  roleLabel: string;
  division: string;
  tier: 1 | 2 | 3 | 4;
  studioSlugs: StudioScopeSlug[];
  financeSlugs: StudioScopeSlug[];
  assignedAccountIds: string[];
  primaryStudioId: StudioId;
  avatarUrl: string | null;
  isActive: boolean;
  displayOrder: number | null;
  phone: string;
  whatsapp: string;
  whatsappUrl: string | null;
  gender: string;
  employmentStatus: string;
  address: string;
  joinDate: string;
  birthDate: string;
  bankAccountNumber: string;
  bankHolder: string;
  contractStart: string;
  contractEnd: string;
  notes: string;
  documents: HrMemberDocuments;
  documentFiles: Partial<Record<DocFieldKey, HrDocFilePreview>>;
  vaultStatus: 'ACTIVE' | 'IDLE';
}

const EMPLOYMENT_STATUS_OPTIONS = [
  'Karyawan',
  'Magang Kerja',
  'Magang Sekolah',
] as const;

function buildWhatsappUrl(
  rawPhone?: string | null,
  explicitUrl?: string | null
): string | null {
  const cleanUrl = (explicitUrl ?? '').trim();
  if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
    return cleanUrl;
  }
  const cleanPhone = (rawPhone ?? '').trim();
  if (!cleanPhone) return null;
  if (cleanPhone.startsWith('http://') || cleanPhone.startsWith('https://')) {
    return cleanPhone;
  }
  const digits = cleanPhone.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const intl = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('62')
      ? digits
      : `62${digits}`;
  return `https://wa.me/${intl}`;
}

const DOC_META: ReadonlyArray<{
  key: DocFieldKey;
  index: string;
  label: string;
  short: string;
}> = [
  { key: 'ktp', index: '1', label: 'Foto KTP', short: 'KTP' },
  { key: 'nda', index: '2', label: 'Kontrak NDA', short: 'NDA' },
  { key: 'skbb', index: '3', label: 'SKBB / SKCK', short: 'SKBB' },
  { key: 'bankBook', index: '4', label: 'Buku Rekening', short: 'BANK' },
];

function countDocs(docs: HrMemberDocuments): number {
  return DOC_META.reduce((n, d) => n + (docs[d.key] ? 1 : 0), 0);
}

function isDirectRenderableUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const clean = raw.trim().toLowerCase();
  return (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('data:') ||
    clean.startsWith('blob:') ||
    clean.startsWith('/')
  );
}

function extractPersonDocuments(
  meta: HrUserMetaWithOrder | Record<string, unknown> | null | undefined
): {
  documents: HrMemberDocuments;
  documentFiles: Partial<Record<DocFieldKey, HrDocFilePreview>>;
} {
  const documents: HrMemberDocuments = {
    ktp: false,
    nda: false,
    skbb: false,
    bankBook: false,
  };
  const documentFiles: Partial<Record<DocFieldKey, HrDocFilePreview>> = {};
  const metaObj =
    meta && typeof meta === 'object' ? (meta as Record<string, unknown>) : {};
  const rawDocs =
    metaObj.documents &&
    typeof metaObj.documents === 'object' &&
    !Array.isArray(metaObj.documents)
      ? (metaObj.documents as Record<string, unknown>)
      : {};
  const rawFiles =
    metaObj.documentFiles &&
    typeof metaObj.documentFiles === 'object' &&
    !Array.isArray(metaObj.documentFiles)
      ? (metaObj.documentFiles as Record<string, unknown>)
      : {};

  for (const key of HR_DOC_KEYS) {
    const parsed = parseHrDocumentSlot(rawDocs[key], rawFiles[key]);
    documents[key] = parsed.present;
    if (parsed.file) {
      documentFiles[key] = {
        fileName: parsed.file.fileName,
        fileSize: parsed.file.sizeBytes,
        fileType: parsed.file.mimeType,
        dataUrl: parsed.file.url || parsed.file.path,
        uploadedAt: parsed.file.uploadedAt,
        path: parsed.file.path,
        bucket: parsed.file.bucket,
      };
    }
  }
  return { documents, documentFiles };
}

function formatFileSizeCompact(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeSlugs(raw?: string[] | null): StudioScopeSlug[] {
  const valid = new Set<string>(STUDIO_SLUG_LIST);
  const out: StudioScopeSlug[] = [];
  for (const item of raw ?? []) {
    const slug = normalizeDbStudioIdToSlug(item);
    if (valid.has(slug) && !out.includes(slug as StudioScopeSlug)) {
      out.push(slug as StudioScopeSlug);
    }
  }
  return out;
}

function mapApiRowToPerson(row: LiveHrApiRow): LiveHrPerson {
  const meta: HrUserMetaWithOrder =
    row.hr_meta && typeof row.hr_meta === 'object' ? row.hr_meta : {};
  const studioSlugs = normalizeSlugs(row.studio_ids);
  const financeSlugs = normalizeSlugs(row.finance_studio_ids);
  const primarySlug: StudioScopeSlug =
    studioSlugs[0] ?? financeSlugs[0] ?? 'synestra';
  const primaryStudioId: StudioId =
    STUDIO_SLUG_TO_ID[primarySlug] ?? 'Synestra';

  const { documents, documentFiles } = extractPersonDocuments(meta);

  const rawPhone = (meta.phone ?? meta.whatsapp ?? '').trim();
  const rawWhatsapp = (meta.whatsapp ?? meta.phone ?? '').trim();
  const resolvedWaUrl = buildWhatsappUrl(rawPhone || rawWhatsapp, meta.whatsapp_url);
  const rawJoinDate = (meta.join_date ?? meta.joinDate ?? '').trim();
  const rawBirthDate = (meta.birth_date ?? '').trim();
  const rawBankAcc = (meta.bank_account ?? meta.bankAccountNumber ?? '').trim();
  const rawBankHolder = (meta.bank_holder ?? '').trim();
  const rawContractStart = (meta.contractStart ?? meta.contract_start ?? '').trim();
  const rawContractEnd = (meta.contractEnd ?? meta.contract_end ?? '').trim();

  return {
    id: row.id,
    email: (row.email ?? '').trim().toLowerCase(),
    name: (row.full_name ?? '').trim() || row.email,
    roleLabel: (row.role_label ?? '').trim() || 'Member',
    division: (row.division ?? '').trim(),
    tier: (row.tier ?? 4) as 1 | 2 | 3 | 4,
    studioSlugs,
    financeSlugs,
    assignedAccountIds: Array.isArray(row.assigned_account_ids)
      ? row.assigned_account_ids
      : [],
    primaryStudioId,
    avatarUrl: isRealAvatarPhotoUrl(row.avatar_url) ? row.avatar_url : null,
    isActive: row.is_active !== false,
    displayOrder: readDisplayOrder({ hr_meta: meta }),
    phone: rawPhone,
    whatsapp: rawWhatsapp,
    whatsappUrl: resolvedWaUrl,
    gender: (meta.gender ?? '').trim(),
    employmentStatus: (meta.employment_status ?? '').trim(),
    address: (meta.address ?? '').trim(),
    joinDate: rawJoinDate,
    birthDate: rawBirthDate,
    bankAccountNumber: rawBankAcc,
    bankHolder: rawBankHolder,
    contractStart: rawContractStart,
    contractEnd: rawContractEnd,
    notes: (meta.notes ?? '').trim(),
    documents,
    documentFiles,
    vaultStatus: computeHrMemberStatus(documents),
  };
}

function isPdf(file: HrDocFilePreview | null | undefined): boolean {
  if (!file) return false;
  const target = (file.path || file.dataUrl || file.fileName || '').toLowerCase();
  const cleanTarget = target.split('?')[0] ?? target;
  return (
    file.fileType === 'application/pdf' ||
    cleanTarget.endsWith('.pdf') ||
    file.dataUrl.startsWith('data:application/pdf')
  );
}

function tierPillLabel(tier: 1 | 2 | 3 | 4): string {
  if (tier === 1) return 'Tier 1 · Super';
  if (tier === 2) return 'Tier 2 · KRU';
  if (tier === 3) return 'Tier 3 · Lead';
  return 'Tier 4 · Staff';
}

function ContractStrip({ contractEnd }: { contractEnd: string }) {
  if (!contractEnd) {
    return (
      <div className="border-t border-zinc-200/60 dark:border-white/[0.06] pt-2 flex items-center justify-between text-[10.5px] text-zinc-400">
        <span>Kontrak</span>
        <span>Belum diisi</span>
      </div>
    );
  }
  const reminder = computeContractReminder(contractEnd);
  const tone =
    reminder.state === 'EXPIRED'
      ? 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30'
      : reminder.state === 'EXPIRING_SOON'
        ? 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30'
        : 'bg-zinc-900/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 border-zinc-200/60 dark:border-white/[0.06]';
  return (
    <div className="border-t border-zinc-200/60 dark:border-white/[0.06] pt-2 space-y-1">
      <div className="flex items-center justify-between text-[10.5px] text-zinc-500 dark:text-zinc-400">
        <span>Kontrak</span>
        <span className="tabular-nums">{contractEnd}</span>
      </div>
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${tone}`}
      >
        {reminder.state === 'EXPIRED' ? '⚠ ' : ''}
        {reminder.label}
      </span>
    </div>
  );
}

interface CardReorderControlProps {
  canReorder: boolean;
  reorderDisabled?: boolean;
  index: number;
  total: number;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
}

function CardReorderStrip({
  index,
  total,
  reorderDisabled,
  onMoveLeft,
  onMoveRight,
}: {
  index: number;
  total: number;
  reorderDisabled?: boolean;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
}) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="flex items-center justify-between gap-1.5 border-b border-zinc-200/60 dark:border-white/[0.06] bg-zinc-50/80 dark:bg-white/[0.03] px-2.5 py-1.5"
    >
      <span
        title={
          reorderDisabled
            ? 'Hapus filter pencarian untuk mengubah urutan'
            : 'Seret kartu untuk mengubah urutan'
        }
        className={`inline-flex items-center gap-1 select-none text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 ${
          reorderDisabled ? 'opacity-45 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <span aria-hidden="true" className="tracking-tighter">
          ⋮⋮
        </span>
        <span className="tabular-nums">#{index + 1}</span>
      </span>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={reorderDisabled || index <= 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onMoveLeft?.();
          }}
          title="Geser ke kiri"
          aria-label="Geser kartu ke kiri"
          className="inline-flex h-5 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.05] text-[10px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-[#845E7D] hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] disabled:opacity-30 disabled:pointer-events-none transition-colors"
        >
          ←
        </button>
        <button
          type="button"
          disabled={reorderDisabled || index >= total - 1}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onMoveRight?.();
          }}
          title="Geser ke kanan"
          aria-label="Geser kartu ke kanan"
          className="inline-flex h-5 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.05] text-[10px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-[#845E7D] hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] disabled:opacity-30 disabled:pointer-events-none transition-colors"
        >
          →
        </button>
      </div>
    </div>
  );
}

interface PortraitCardProps extends Partial<CardReorderControlProps> {
  member: LiveHrPerson;
  archiveReason?: HrArchiveReason;
  onOpen: (id: string) => void;
}

const PortraitCard = memo(function PortraitCard({
  member,
  archiveReason = 'active',
  onOpen,
  canReorder = false,
  reorderDisabled = false,
  index = 0,
  total = 1,
  isDragging = false,
  isDropTarget = false,
  onMoveLeft,
  onMoveRight,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: PortraitCardProps) {
  const docCount = countDocs(member.documents);
  const isVaultComplete = member.vaultStatus === 'ACTIVE';
  const photo =
    member.avatarUrl ||
    makePortraitSvgDataUri(member.name, member.roleLabel, member.primaryStudioId);
  const hasAllFinance = member.financeSlugs.length >= STUDIO_SLUG_LIST.length;

  return (
    <div
      draggable={canReorder && !reorderDisabled}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`group glass-card flex h-full flex-col justify-between overflow-hidden text-left transition-all duration-150 ${
        isDropTarget
          ? 'ring-2 ring-[#845E7D] border-[#845E7D] scale-[1.01]'
          : 'hover:border-[#845E7D]/45'
      } ${isDragging ? 'opacity-55' : ''} ${
        archiveReason !== 'active' ? 'border-amber-500/30 opacity-90' : ''
      }`}
    >
      {canReorder && (
        <CardReorderStrip
          index={index}
          total={total}
          reorderDisabled={reorderDisabled}
          onMoveLeft={onMoveLeft}
          onMoveRight={onMoveRight}
        />
      )}

      <button
        type="button"
        onClick={() => onOpen(member.id)}
        className="flex flex-1 flex-col text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#845E7D]"
      >
        <div className="relative w-full aspect-[4/4] overflow-hidden bg-zinc-200/50 dark:bg-zinc-800/60 border-b border-zinc-200/60 dark:border-white/[0.06]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo}
            alt={`Foto ${member.name}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover object-top"
            draggable={false}
          />
          <span
            className={`absolute top-2 left-2 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              member.tier === 1 || member.tier === 2
                ? 'bg-[#845E7D]/95 text-white border-[#C8A2C0]/50'
                : 'bg-white/95 dark:bg-[#1C1720]/95 border-zinc-200/80 dark:border-white/15 text-zinc-800 dark:text-zinc-100'
            }`}
          >
            {tierPillLabel(member.tier)}
          </span>
          <span
            className={`absolute top-2 right-2 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${
              isVaultComplete
                ? 'bg-[#7CA982] text-zinc-950 border-[#7CA982]/40'
                : 'bg-[#D4B499] text-zinc-950 border-[#D4B499]/40'
            }`}
          >
            {isVaultComplete ? '4/4 OK' : `DOC ${docCount}/4`}
          </span>
          {archiveReason === 'studio_archived' ? (
            <span className="absolute bottom-2 left-2 rounded-full border border-amber-400/50 bg-amber-950/85 px-2 py-0.5 text-[9.5px] font-semibold text-amber-200 backdrop-blur-sm">
              Arsip Studio
            </span>
          ) : archiveReason === 'manual_inactive' ? (
            <span className="absolute bottom-2 left-2 rounded-full bg-zinc-900/90 px-2 py-0.5 text-[9.5px] font-semibold text-zinc-200">
              Nonaktif
            </span>
          ) : null}
          <span className="absolute bottom-2 right-2 rounded-full bg-[#845E7D]/95 text-white px-2.5 py-0.5 text-[10px] font-medium opacity-0 group-hover:opacity-100 transition-opacity">
            Profil &amp; Vault &rarr;
          </span>
        </div>

        <div className="flex flex-1 flex-col justify-between gap-2 p-3.5 w-full">
          <div className="space-y-2">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <div className="text-sm font-semibold leading-tight text-zinc-900 dark:text-zinc-100 truncate">
                  {member.name}
                </div>
                {member.employmentStatus && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px] font-semibold border ${
                      /magang/i.test(member.employmentStatus)
                        ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                        : 'bg-[#5E9E7E]/12 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30'
                    }`}
                  >
                    {member.employmentStatus === 'Magang Kerja'
                      ? 'Magang'
                      : member.employmentStatus}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 truncate">
                {member.roleLabel}
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                <span className="truncate">{member.email}</span>
                {member.whatsappUrl && (member.phone || member.whatsapp) && (
                  <a
                    href={member.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title={`Chat WhatsApp: ${member.phone || member.whatsapp}`}
                    className="shrink-0 inline-flex items-center gap-0.5 rounded-full bg-[#5E9E7E]/12 px-1.5 py-0.5 text-[9px] font-semibold text-[#4E7A56] dark:text-[#7CA982] hover:bg-[#5E9E7E] hover:text-white transition-colors"
                  >
                    WA ↗
                  </a>
                )}
              </div>
            </div>

            {/* Operational Studio Badges (studio_ids) */}
            {member.tier === 1 ? (
              <div className="flex flex-wrap gap-1">
                <span className="inline-flex items-center rounded-full bg-[#845E7D]/12 border border-[#845E7D]/25 px-2 py-0.5 text-[9.5px] font-semibold text-[#6D4764] dark:text-[#DFC5DA]">
                  Global Access · 12 Unit
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1">
                {member.studioSlugs.map((slug, idx) => {
                  const stId = STUDIO_SLUG_TO_ID[slug];
                  const isCompanion = member.tier >= 3 && idx > 0;
                  return (
                    <span
                      key={`op-${slug}`}
                      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium ${
                        isCompanion
                          ? 'bg-[#845E7D]/10 border-[#845E7D]/25 text-[#6D4764] dark:text-[#DFC5DA]'
                          : 'bg-zinc-100/90 dark:bg-white/[0.06] border-zinc-200/80 dark:border-white/10 text-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      <StudioAvatar
                        studioId={stId}
                        sizeClass="h-3.5 w-3.5"
                        textClass="text-[7px] font-bold"
                      />
                      <span>{stId}</span>
                    </span>
                  );
                })}
                {hasAllFinance ? (
                  <span className="inline-flex items-center rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/35 px-2 py-0.5 text-[9.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                    Finance · All 12
                  </span>
                ) : (
                  member.financeSlugs.map((slug) => {
                    const stId = STUDIO_SLUG_TO_ID[slug];
                    return (
                      <span
                        key={`fin-${slug}`}
                        className="inline-flex items-center gap-1 rounded-full bg-[#5E9E7E]/12 border border-[#7CA982]/35 px-2 py-0.5 text-[9.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]"
                      >
                        <span>Fin · {stId}</span>
                      </span>
                    );
                  })
                )}
              </div>
            )}

            <div className="flex items-center gap-1">
              {DOC_META.map((d) => (
                <span
                  key={d.key}
                  title={`${d.label}: ${member.documents[d.key] ? 'Uploaded' : 'Missing'}`}
                  className={`flex-1 min-w-0 whitespace-nowrap text-center rounded-full px-1 py-0.5 text-[9px] font-semibold tracking-tight border ${
                    member.documents[d.key]
                      ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25'
                  }`}
                >
                  {d.short}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-auto pt-1">
            <ContractStrip contractEnd={member.contractEnd} />
          </div>
        </div>
      </button>
    </div>
  );
});

interface UnifiedTalentCardProps extends Partial<CardReorderControlProps> {
  talent: StudioTalentApiRow;
  studioLabel: StudioId | string;
  archiveReason?: HrArchiveReason;
  canManage: boolean;
  disabledDelete?: boolean;
  onEdit: (t: StudioTalentApiRow) => void;
  onDelete: (t: StudioTalentApiRow) => void;
}

const UnifiedTalentCard = memo(function UnifiedTalentCard({
  talent,
  studioLabel,
  archiveReason = 'active',
  canManage,
  disabledDelete = false,
  onEdit,
  onDelete,
  canReorder = false,
  reorderDisabled = false,
  index = 0,
  total = 1,
  isDragging = false,
  isDropTarget = false,
  onMoveLeft,
  onMoveRight,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: UnifiedTalentCardProps) {
  const meta =
    talent.hr_meta && typeof talent.hr_meta === 'object' ? talent.hr_meta : {};
  const { documents: docs } = extractPersonDocuments(meta);
  const docCount = countDocs(docs);
  const isVaultComplete = docCount === 4;
  const photo =
    (isRealAvatarPhotoUrl(talent.avatar_url) ? talent.avatar_url : null) ||
    makePortraitSvgDataUri(
      talent.full_name,
      talent.role_label || 'Artist / Talent',
      studioLabel
    );
  const cleanWa = (meta.phone ?? meta.whatsapp ?? '').trim();
  const waHref = buildWhatsappUrl(cleanWa, meta.whatsapp_url);
  const employmentStatus = (meta.employment_status ?? '').trim();
  const talentContractEnd = (meta.contractEnd ?? meta.contract_end ?? '').trim();

  return (
    <div
      draggable={canReorder && !reorderDisabled}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={() => onEdit(talent)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEdit(talent);
        }
      }}
      className={`group glass-card flex h-full cursor-pointer flex-col justify-between overflow-hidden text-left border-[#845E7D]/25 transition-all duration-150 ${
        isDropTarget
          ? 'ring-2 ring-[#845E7D] border-[#845E7D] scale-[1.01]'
          : 'hover:border-[#845E7D]/45'
      } ${isDragging ? 'opacity-55' : ''}`}
    >
      {canReorder && (
        <CardReorderStrip
          index={index}
          total={total}
          reorderDisabled={reorderDisabled}
          onMoveLeft={onMoveLeft}
          onMoveRight={onMoveRight}
        />
      )}

      <div className="relative w-full aspect-[4/4] overflow-hidden bg-zinc-200/50 dark:bg-zinc-800/60 border-b border-zinc-200/60 dark:border-white/[0.06]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo}
          alt={`Foto ${talent.full_name}`}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover object-top"
          draggable={false}
        />
        <span className="absolute top-2 left-2 whitespace-nowrap rounded-full border border-[#C8A2C0]/50 bg-[#5E415A]/95 px-2 py-0.5 text-[10px] font-semibold text-white">
          Talent · Non-Login
        </span>
        <span
          className={`absolute top-2 right-2 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${
            isVaultComplete
              ? 'bg-[#7CA982] text-zinc-950 border-[#7CA982]/40'
              : 'bg-[#D4B499] text-zinc-950 border-[#D4B499]/40'
          }`}
        >
          {isVaultComplete ? '4/4 OK' : `DOC ${docCount}/4`}
        </span>
        {archiveReason === 'studio_archived' ? (
          <span className="absolute bottom-2 left-2 rounded-full border border-amber-400/50 bg-amber-950/85 px-2 py-0.5 text-[9.5px] font-semibold text-amber-200 backdrop-blur-sm">
            Arsip Studio
          </span>
        ) : talent.is_active === false ? (
          <span className="absolute bottom-2 left-2 rounded-full bg-zinc-900/90 px-2 py-0.5 text-[9.5px] font-semibold text-zinc-200">
            Nonaktif
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2 p-3.5">
        <div className="space-y-2">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <div className="text-sm font-semibold leading-tight text-zinc-900 dark:text-zinc-100 truncate">
                {talent.full_name}
              </div>
              {employmentStatus && (
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px] font-semibold border ${
                    /magang/i.test(employmentStatus)
                      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                      : 'bg-[#5E9E7E]/12 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30'
                  }`}
                >
                  {employmentStatus === 'Magang Kerja' ? 'Magang' : employmentStatus}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 truncate">
              {talent.role_label || 'Artist / Talent'} ·{' '}
              {talent.division || 'Produksi'}
            </div>
            {cleanWa ? (
              <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px]">
                <span className="text-zinc-500 dark:text-zinc-400 tabular-nums truncate">
                  {cleanWa}
                </span>
                {waHref && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title={`Chat WhatsApp: ${cleanWa}`}
                    className="shrink-0 inline-flex items-center gap-0.5 rounded-full bg-[#5E9E7E]/12 px-1.5 py-0.5 text-[9px] font-semibold text-[#4E7A56] dark:text-[#7CA982] hover:bg-[#5E9E7E] hover:text-white transition-colors"
                  >
                    WA ↗
                  </a>
                )}
              </div>
            ) : (
              <div className="mt-0.5 text-[10px] text-zinc-400 dark:text-zinc-500 truncate">
                Non-login · {studioLabel}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <span className="inline-flex items-center rounded-full bg-[#845E7D]/12 border border-[#845E7D]/25 px-2 py-0.5 text-[9.5px] font-semibold text-[#6D4764] dark:text-[#DFC5DA]">
              {talent.division || 'Produksi'}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
                archiveReason === 'studio_archived'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                  : talent.is_active !== false
                    ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30'
                    : 'bg-zinc-200/80 dark:bg-white/10 text-zinc-500 dark:text-zinc-400 border-zinc-300/60 dark:border-white/10'
              }`}
            >
              {archiveReason === 'studio_archived'
                ? 'Arsip Studio'
                : talent.is_active !== false
                  ? 'Aktif'
                  : 'Nonaktif'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {DOC_META.map((d) => (
              <span
                key={d.key}
                title={`${d.label}: ${docs[d.key] ? 'Uploaded' : 'Missing'}`}
                className={`flex-1 min-w-0 whitespace-nowrap text-center rounded-full px-1 py-0.5 text-[9px] font-semibold tracking-tight border ${
                  docs[d.key]
                    ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/30'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25'
                }`}
              >
                {d.short}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-auto space-y-2 pt-1">
          <ContractStrip contractEnd={talentContractEnd} />
          {canManage && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-end gap-1.5 pt-2 border-t border-zinc-200/60 dark:border-white/[0.06]"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(talent);
                }}
                className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-[#845E7D] hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] transition-colors"
              >
                ✎ Edit
              </button>
              <button
                type="button"
                disabled={disabledDelete}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(talent);
                }}
                className="rounded-full border border-red-400/30 bg-red-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-red-600 dark:text-red-300 hover:bg-red-500/20 disabled:opacity-45 transition-colors"
              >
                Hapus
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

interface DocCardProps {
  meta: (typeof DOC_META)[number];
  present: boolean;
  file: HrDocFilePreview | null | undefined;
  resolvedPreviewUrl?: string | null;
  busyState?: 'upload' | 'delete' | null;
  canEdit: boolean;
  onUpload: (key: DocFieldKey, file: File) => void;
  onRemove: (key: DocFieldKey) => void;
  onMarkPresent: (key: DocFieldKey) => void;
  onFullscreen: (title: string, file: HrDocFilePreview) => void;
}

function DocCard({
  meta,
  present,
  file,
  resolvedPreviewUrl,
  busyState = null,
  canEdit,
  onUpload,
  onRemove,
  onMarkPresent,
  onFullscreen,
}: DocCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isBusy = busyState === 'upload' || busyState === 'delete';
  const busyText =
    busyState === 'delete' ? 'Menghapus...' : 'Mengunggah...';
  const previewSrc =
    resolvedPreviewUrl ||
    (file && isDirectRenderableUrl(file.dataUrl) ? file.dataUrl : null);
  const sizeLabel = file ? formatFileSizeCompact(file.fileSize) : '';

  return (
    <div
      className={`flex flex-col rounded-2xl overflow-hidden border ${
        present
          ? 'bg-white/95 dark:bg-[#1C1720]/95 border-zinc-200/80 dark:border-white/10'
          : 'bg-red-50/40 dark:bg-red-950/20 border-red-400/50 border-dashed'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-3.5 py-2.5">
        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
          {meta.index}. {meta.label}
        </span>
        {isBusy ? (
          <span className="shrink-0 rounded-full bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#DFC5DA] text-[10px] font-semibold px-2 py-0.5">
            {busyText}
          </span>
        ) : present && file ? (
          <span
            title={`✓ Tersimpan · ${file.fileName}`}
            className="shrink-0 max-w-[145px] truncate rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] text-[10px] font-semibold px-2 py-0.5"
          >
            ✓ Tersimpan · {file.fileName}
          </span>
        ) : (
          <span
            className={`shrink-0 rounded-full text-[10px] font-semibold px-2 py-0.5 ${
              present
                ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                : 'bg-red-500/15 text-red-700 dark:text-red-300'
            }`}
          >
            {present ? 'Dokumen Ada' : 'Missing'}
          </span>
        )}
      </div>

      <div className="relative h-32 bg-zinc-100/70 dark:bg-zinc-800/50 border-b border-zinc-200/60 dark:border-white/[0.06] flex items-center justify-center overflow-hidden">
        {isBusy ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#845E7D] border-t-transparent" />
            <span className="text-xs font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
              {busyText}
            </span>
          </div>
        ) : present && file ? (
          isPdf(file) ? (
            <div className="text-center px-3">
              <div className="inline-flex items-center justify-center rounded-lg bg-[#845E7D]/15 px-2.5 py-1 text-sm font-bold text-[#7E5A79] dark:text-[#DFC5DA]">
                PDF
              </div>
              <div className="text-[11px] font-medium text-zinc-700 dark:text-zinc-200 mt-1.5 max-w-[190px] truncate">
                {file.fileName}
              </div>
              {sizeLabel && (
                <div className="text-[10px] text-zinc-400 mt-0.5">{sizeLabel}</div>
              )}
            </div>
          ) : previewSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewSrc}
              alt={meta.label}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="text-center px-3">
              <div className="text-xs font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                ✓ Tersimpan di Vault
              </div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-300 mt-0.5 max-w-[190px] truncate">
                {file.fileName}
              </div>
            </div>
          )
        ) : present ? (
          <div className="text-center px-3">
            <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Dokumen fisik lengkap
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              Belum ada scan digital
            </div>
          </div>
        ) : (
          <div className="text-center px-3">
            <div className="text-xs font-semibold text-red-600 dark:text-red-400">
              Dokumen Belum Ada
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              JPG / JPEG / PNG / WebP / PDF · maks 10 MB
            </div>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        disabled={!canEdit || isBusy}
        accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUpload(meta.key, f);
          e.target.value = '';
        }}
      />

      <div className="grid grid-cols-2 divide-x divide-zinc-200/60 dark:divide-white/[0.06]">
        <button
          type="button"
          disabled={!canEdit || isBusy}
          onClick={() => inputRef.current?.click()}
          className="py-2 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white transition-colors disabled:opacity-45 disabled:pointer-events-none"
        >
          {busyState === 'upload'
            ? 'Mengunggah...'
            : present
              ? 'Ganti'
              : 'Upload'}
        </button>
        {present && file ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onFullscreen(meta.label, file)}
            className="py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10 transition-colors disabled:opacity-45"
          >
            Lihat / Preview
          </button>
        ) : !present ? (
          <button
            type="button"
            disabled={!canEdit || isBusy}
            onClick={() => onMarkPresent(meta.key)}
            className="py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10 transition-colors disabled:opacity-45"
          >
            Tandai Ada ✓
          </button>
        ) : (
          <span className="py-2 text-center text-xs text-zinc-400">—</span>
        )}
      </div>
      {present && canEdit && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onRemove(meta.key)}
          className="border-t border-zinc-200/60 dark:border-white/[0.06] py-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-45"
        >
          {busyState === 'delete' ? 'Menghapus...' : 'Hapus'}
        </button>
      )}
    </div>
  );
}

interface HrMetaDraft {
  phone: string;
  gender: string;
  employmentStatus: string;
  joinDate: string;
  birthDate: string;
  address: string;
  bankAccountNumber: string;
  bankHolder: string;
  contractStart: string;
  contractEnd: string;
  notes: string;
}

interface StudioTalentApiRow {
  id: string;
  studio_id: string;
  studio_slug?: string;
  full_name: string;
  role_label: string;
  division: string | null;
  is_active: boolean;
  avatar_url: string | null;
  hr_meta?: HrUserMetaWithOrder | null;
}

interface TalentFormState {
  id: string | null;
  studioSlug: StudioScopeSlug;
  fullName: string;
  roleLabel: string;
  division: string;
  isActive: boolean;
  avatarUrl: string | null;
  phone: string;
  email: string;
  gender: string;
  employmentStatus: string;
  joinDate: string;
  birthDate: string;
  address: string;
  bankAccountNumber: string;
  bankHolder: string;
  contractStart: string;
  contractEnd: string;
  notes: string;
  documents: HrMemberDocuments;
  documentFiles: Partial<Record<DocFieldKey, HrDocFilePreview>>;
}

const FIELD_CLASS =
  'w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:border-[#845E7D] focus:outline-none';
const LABEL_CLASS =
  'block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1';

export default function HrDatabasePage() {
  const {
    store,
    hydrated,
    viewerTier,
    dbCurrentUser,
    allowedStudioIds,
    allAllowedStudioIds,
    isStudioLocked,
    updatePersonAvatar,
    hydrateFromSupabase,
  } = useWorkspaceStore();

  const [members, setMembers] = useState<LiveHrPerson[]>([]);
  const [talents, setTalents] = useState<StudioTalentApiRow[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [talentModalOpen, setTalentModalOpen] = useState(false);
  const [savingTalent, setSavingTalent] = useState(false);
  const [talentError, setTalentError] = useState<string | null>(null);
  const { isBusy: isSavingTalentLocked, runLocked: runTalentSaveLocked } =
    useSubmitLock();
  const { isBusy: isDeletingTalentLocked, runLocked: runTalentDeleteLocked } =
    useSubmitLock();
  const { isBusy: isSavingMemberLocked, runLocked: runMemberSaveLocked } =
    useSubmitLock();
  const [talentForm, setTalentForm] = useState<TalentFormState>({
    id: null,
    studioSlug: 'synestra',
    fullName: '',
    roleLabel: 'Artist / Talent',
    division: 'Produksi',
    isActive: true,
    avatarUrl: null,
    phone: '',
    email: '',
    gender: '',
    employmentStatus: 'Karyawan',
    joinDate: '',
    birthDate: '',
    address: '',
    bankAccountNumber: '',
    bankHolder: '',
    contractStart: '',
    contractEnd: '',
    notes: '',
    documents: { ktp: false, nda: false, skbb: false, bankBook: false },
    documentFiles: {},
  });

  const canManageTalents = viewerTier <= 3;

  const [rosterView, setRosterView] = useState<HrRosterView>('ACTIVE');
  const [filterStudio, setFilterStudio] = useState<'ALL' | StudioId>('ALL');
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(
    {}
  );
  const [dragCard, setDragCard] = useState<{
    sectionKey: string;
    index: number;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    sectionKey: string;
    index: number;
  } | null>(null);
  const [savingOrderSection, setSavingOrderSection] = useState<string | null>(
    null
  );

  const [openMemberId, setOpenMemberId] = useState<string | null>(null);
  const [draft, setDraft] = useState<HrMetaDraft | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const [fullscreen, setFullscreen] = useState<{
    title: string;
    file: HrDocFilePreview;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingMemberSlots, setUploadingMemberSlots] = useState<
    Partial<Record<DocFieldKey, 'upload' | 'delete'>>
  >({});
  const [uploadingTalentSlots, setUploadingTalentSlots] = useState<
    Partial<Record<DocFieldKey, 'upload' | 'delete'>>
  >({});
  const [signedDocUrls, setSignedDocUrls] = useState<Record<string, string>>({});
  const [pendingPhotoRawUrl, setPendingPhotoRawUrl] = useState<string | null>(
    null
  );
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [pendingTalentPhotoRawUrl, setPendingTalentPhotoRawUrl] = useState<
    string | null
  >(null);
  const talentPhotoInputRef = useRef<HTMLInputElement>(null);

  const loadLiveMembers = useCallback(async (force = false) => {
    type MembersResp = {
      ok?: boolean;
      members?: LiveHrApiRow[];
      error?: string;
    };
    type TalentsResp = {
      ok?: boolean;
      talents?: StudioTalentApiRow[];
    };

    if (!force) {
      const cachedMembers = getCachedJson<MembersResp>('/api/hr/members');
      const cachedTalents = getCachedJson<TalentsResp>('/api/hr/talents');
      if (cachedMembers?.ok && Array.isArray(cachedMembers.members)) {
        setMembers(cachedMembers.members.map(mapApiRowToPerson));
        if (cachedTalents?.ok && Array.isArray(cachedTalents.talents)) {
          setTalents(cachedTalents.talents);
        }
        setLoadingMembers(false);
        return;
      }
    } else {
      invalidateClientFetchCache('/api/hr/');
    }

    setLoadingMembers(true);
    setFetchError(null);
    try {
      const [json, tJson] = await Promise.all([
        fetchJsonCached<MembersResp>('/api/hr/members', { force }),
        fetchJsonCached<TalentsResp>('/api/hr/talents', { force }),
      ]);
      if (!json || !json.ok) {
        throw new Error(
          json?.error || 'Gagal memuat direktori HR dari database.'
        );
      }
      setMembers((json.members ?? []).map(mapApiRowToPerson));

      if (tJson?.ok && Array.isArray(tJson.talents)) {
        setTalents(tJson.talents);
      }
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Gagal memuat direktori HR.'
      );
    } finally {
      setLoadingMembers(false);
    }
  }, []);

  const scopedTalents = useMemo(() => {
    const allowedSlugs = new Set(
      allAllowedStudioIds.map((id) => STUDIO_ID_TO_SLUG[id])
    );
    return talents.filter((t) => {
      const slug = (t.studio_slug || normalizeDbStudioIdToSlug(t.studio_id)) as StudioScopeSlug;
      if (viewerTier > 1 && !allowedSlugs.has(slug)) return false;
      return true;
    });
  }, [talents, allAllowedStudioIds, viewerTier]);

  const talentArchiveStateById = useMemo(() => {
    const map = new Map<string, HrArchiveStateResult>();
    for (const t of scopedTalents) {
      map.set(
        t.id,
        getHrTalentArchiveState(
          { studio_id: t.studio_id, is_active: t.is_active },
          store.studioProfiles
        )
      );
    }
    return map;
  }, [scopedTalents, store.studioProfiles]);

  const activeScopedTalents = useMemo(
    () =>
      scopedTalents.filter((t) => !talentArchiveStateById.get(t.id)?.isArchived),
    [scopedTalents, talentArchiveStateById]
  );

  const archivedScopedTalents = useMemo(
    () =>
      scopedTalents.filter((t) =>
        Boolean(talentArchiveStateById.get(t.id)?.isArchived)
      ),
    [scopedTalents, talentArchiveStateById]
  );

  const visibleTalents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseTalents =
      rosterView === 'ARCHIVED' ? archivedScopedTalents : activeScopedTalents;
    return baseTalents.filter((t) => {
      const slug = (t.studio_slug || normalizeDbStudioIdToSlug(t.studio_id)) as StudioScopeSlug;
      if (filterStudio !== 'ALL' && STUDIO_ID_TO_SLUG[filterStudio] !== slug) {
        return false;
      }
      const meta = t.hr_meta && typeof t.hr_meta === 'object' ? t.hr_meta : {};
      const { documents: docs } = extractPersonDocuments(meta);
      const tVaultStatus = computeHrMemberStatus(docs);
      const tContractEnd = (meta.contractEnd ?? '').trim();
      if (filterStatus === 'ACTIVE' && tVaultStatus !== 'ACTIVE') return false;
      if (filterStatus === 'IDLE' && tVaultStatus !== 'IDLE') return false;
      if (
        filterStatus === 'EXPIRING' &&
        (!tContractEnd || computeContractReminder(tContractEnd).state === 'ACTIVE')
      ) {
        return false;
      }
      if (q) {
        const stName = (STUDIO_SLUG_TO_ID[slug] ?? slug).toLowerCase();
        return (
          t.full_name.toLowerCase().includes(q) ||
          (t.role_label ?? '').toLowerCase().includes(q) ||
          (t.division ?? '').toLowerCase().includes(q) ||
          stName.includes(q)
        );
      }
      return true;
    });
  }, [
    rosterView,
    activeScopedTalents,
    archivedScopedTalents,
    filterStudio,
    filterStatus,
    searchQuery,
  ]);

  const openCreateTalentModal = useCallback(
    (preselectedStudioSlug?: StudioScopeSlug) => {
      const defaultStudioId =
        filterStudio !== 'ALL'
          ? filterStudio
          : (allowedStudioIds[0] ?? 'Synestra');
      const defaultSlug =
        preselectedStudioSlug ?? (STUDIO_ID_TO_SLUG[defaultStudioId] ?? 'synestra');
      setTalentError(null);
      setPendingTalentPhotoRawUrl(null);
      setTalentForm({
        id: null,
        studioSlug: defaultSlug,
        fullName: '',
        roleLabel: 'Artist / Talent',
        division: 'Produksi',
        isActive: true,
        avatarUrl: null,
        phone: '',
        email: '',
        gender: '',
        employmentStatus: 'Karyawan',
        joinDate: '',
        birthDate: '',
        address: '',
        bankAccountNumber: '',
        bankHolder: '',
        contractStart: '',
        contractEnd: '',
        notes: '',
        documents: { ktp: false, nda: false, skbb: false, bankBook: false },
        documentFiles: {},
      });
      setTalentModalOpen(true);
    },
    [filterStudio, allowedStudioIds]
  );

  const openEditTalentModal = useCallback((t: StudioTalentApiRow) => {
    const slug = (t.studio_slug || normalizeDbStudioIdToSlug(t.studio_id)) as StudioScopeSlug;
    const meta = t.hr_meta && typeof t.hr_meta === 'object' ? t.hr_meta : {};
    const { documents, documentFiles } = extractPersonDocuments(meta);
    setTalentError(null);
    setUploadingTalentSlots({});
    setPendingTalentPhotoRawUrl(null);
    setTalentForm({
      id: t.id,
      studioSlug: slug,
      fullName: t.full_name,
      roleLabel: t.role_label || 'Artist / Talent',
      division: t.division || 'Produksi',
      isActive: t.is_active !== false,
      avatarUrl: isRealAvatarPhotoUrl(t.avatar_url) ? t.avatar_url : null,
      phone: (meta.phone ?? meta.whatsapp ?? '').trim(),
      email: (meta.email ?? '').trim(),
      gender: (meta.gender ?? '').trim(),
      employmentStatus: (meta.employment_status ?? '').trim() || 'Karyawan',
      joinDate: (meta.join_date ?? meta.joinDate ?? '').trim(),
      birthDate: (meta.birth_date ?? '').trim(),
      address: (meta.address ?? '').trim(),
      bankAccountNumber: (meta.bank_account ?? meta.bankAccountNumber ?? '').trim(),
      bankHolder: (meta.bank_holder ?? '').trim(),
      contractStart: (meta.contractStart ?? meta.contract_start ?? '').trim(),
      contractEnd: (meta.contractEnd ?? meta.contract_end ?? '').trim(),
      notes: (meta.notes ?? '').trim(),
      documents,
      documentFiles,
    });
    setTalentModalOpen(true);
  }, []);

  const handleUploadTalentPhoto = (file: File) => {
    if (!canManageTalents) return;
    if (!file.type.startsWith('image/')) {
      setTalentError('Foto profil harus berupa gambar (JPG / PNG / WEBP).');
      return;
    }
    try {
      const previewUrl = URL.createObjectURL(file);
      setPendingTalentPhotoRawUrl(previewUrl);
      setTalentError(null);
    } catch {
      setTalentError('Gagal membaca file gambar.');
    }
  };

  const handleSaveCroppedTalentPhoto = async (compressedDataUrl: string) => {
    if (!canManageTalents) return;
    await runTalentSaveLocked(async () => {
      setSavingTalent(true);
      setTalentError(null);
      try {
        const res = await fetch(compressedDataUrl);
        const blob = await res.blob();
        const safeKey = (
          talentForm.id ||
          talentForm.fullName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') ||
          'talent'
        ).slice(0, 48);
        const ts = Date.now();
        const file = new File([blob], `${safeKey}-${ts}.webp`, {
          type: blob.type || 'image/webp',
        });
        const uploaded = await uploadCompressedWebpToStorage({
          file,
          bucket: 'avatars',
          studioId: talentForm.studioSlug,
          periodKey: 'talents',
          profile: 'avatar',
          maxWidth: 512,
          quality: 0.85,
          customObjectPath: `talents/${safeKey}-${ts}.webp`,
        });

        setTalentForm((prev) => ({ ...prev, avatarUrl: uploaded.url }));
        setPendingTalentPhotoRawUrl(null);

        if (talentForm.id) {
          const patchRes = await fetch('/api/hr/talents', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: talentForm.id,
              avatar_url: uploaded.url,
            }),
          });
          const patchJson = (await patchRes.json().catch(() => ({}))) as {
            ok?: boolean;
            talent?: StudioTalentApiRow;
            error?: string;
          };
          if (!patchRes.ok || !patchJson.ok || !patchJson.talent) {
            throw new Error(
              patchJson.error || 'Gagal menyimpan foto profil talent.'
            );
          }
          invalidateClientFetchCache('/api/hr/talents');
          setTalents((prev) =>
            prev.map((x) => (x.id === patchJson.talent!.id ? patchJson.talent! : x))
          );
          setSaveToast(
            `Foto profil ${patchJson.talent.full_name} berhasil diperbarui.`
          );
        } else {
          setSaveToast('Foto profil siap disimpan bersama data talent baru.');
        }
      } catch (err) {
        setTalentError(
          err instanceof Error ? err.message : 'Gagal mengunggah foto profil talent.'
        );
      } finally {
        setSavingTalent(false);
      }
    });
  };

  const handleRemoveTalentPhoto = async () => {
    if (!canManageTalents) return;
    await runTalentSaveLocked(async () => {
      const prevAvatarUrl = talentForm.avatarUrl;
      setSavingTalent(true);
      setTalentError(null);
      try {
        setTalentForm((prev) => ({ ...prev, avatarUrl: null }));
        setPendingTalentPhotoRawUrl(null);
        if (talentForm.id) {
          const patchRes = await fetch('/api/hr/talents', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: talentForm.id,
              avatar_url: null,
            }),
          });
          const patchJson = (await patchRes.json().catch(() => ({}))) as {
            ok?: boolean;
            talent?: StudioTalentApiRow;
            error?: string;
          };
          if (!patchRes.ok || !patchJson.ok || !patchJson.talent) {
            throw new Error(
              patchJson.error || 'Gagal menghapus foto profil talent.'
            );
          }
          invalidateClientFetchCache('/api/hr/talents');
          setTalents((prev) =>
            prev.map((x) => (x.id === patchJson.talent!.id ? patchJson.talent! : x))
          );
          setSaveToast(`Foto profil ${patchJson.talent.full_name} dihapus.`);
        }
      } catch (err) {
        setTalentForm((prev) => ({ ...prev, avatarUrl: prevAvatarUrl }));
        setTalentError(
          err instanceof Error ? err.message : 'Gagal menghapus foto profil talent.'
        );
      } finally {
        setSavingTalent(false);
      }
    });
  };

  const handleUploadTalentDoc = async (key: DocFieldKey, file: File) => {
    if (!canManageTalents) return;
    if (uploadingTalentSlots[key]) return;
    const validation = validateHrDocumentFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.ok) {
      setTalentError(validation.error);
      return;
    }
    if (!talentForm.id) {
      setTalentError(
        'Simpan data talent baru terlebih dahulu sebelum mengunggah dokumen ke HR Vault.'
      );
      return;
    }
    const targetId = talentForm.id;
    setUploadingTalentSlots((prev) => ({ ...prev, [key]: 'upload' }));
    setTalentError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('targetType', 'talent');
      formData.append('targetId', targetId);
      formData.append('docKey', key);

      const res = await fetch('/api/hr/documents', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        document?: HrStoredDocumentObject;
        signedUrl?: string | null;
        hr_meta?: HrUserMetaWithOrder;
        talent?: StudioTalentApiRow;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.talent) {
        throw new Error(
          json.error || `Gagal mengunggah dokumen talent (${res.status}).`
        );
      }

      const savedTalent = json.talent;
      const nextVault = extractPersonDocuments(savedTalent.hr_meta);
      if (json.signedUrl && json.document?.path) {
        const docBucket = json.document.bucket;
        const docPath = json.document.path;
        setSignedDocUrls((prev) => ({
          ...prev,
          [`${docBucket}:${docPath}`]: json.signedUrl!,
        }));
      }

      setTalentForm((prev) =>
        prev.id === savedTalent.id
          ? {
              ...prev,
              documents: nextVault.documents,
              documentFiles: nextVault.documentFiles,
            }
          : prev
      );
      setTalents((prev) =>
        prev.map((x) => (x.id === savedTalent.id ? savedTalent : x))
      );
      invalidateClientFetchCache('/api/hr/');
      setSaveToast(
        `Dokumen ${json.document?.fileName ?? file.name} berhasil disimpan ke HR Vault.`
      );
    } catch (err) {
      setTalentError(
        err instanceof Error ? err.message : 'Gagal mengunggah dokumen talent.'
      );
    } finally {
      setUploadingTalentSlots((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleRemoveTalentDoc = async (key: DocFieldKey) => {
    if (!canManageTalents) return;
    if (uploadingTalentSlots[key]) return;
    const docLabel = DOC_META.find((d) => d.key === key)?.label ?? key;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Hapus dokumen "${docLabel}" dari HR Vault?`)
    ) {
      return;
    }

    if (!talentForm.id) {
      setTalentForm((prev) => {
        const nextFiles = { ...prev.documentFiles };
        delete nextFiles[key];
        return {
          ...prev,
          documents: { ...prev.documents, [key]: false },
          documentFiles: nextFiles,
        };
      });
      return;
    }

    const targetId = talentForm.id;
    setUploadingTalentSlots((prev) => ({ ...prev, [key]: 'delete' }));
    setTalentError(null);
    try {
      const res = await fetch('/api/hr/documents', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'talent',
          targetId,
          docKey: key,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        talent?: StudioTalentApiRow;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.talent) {
        throw new Error(
          json.error || `Gagal menghapus dokumen talent (${res.status}).`
        );
      }

      const savedTalent = json.talent;
      const nextVault = extractPersonDocuments(savedTalent.hr_meta);
      setTalentForm((prev) =>
        prev.id === savedTalent.id
          ? {
              ...prev,
              documents: nextVault.documents,
              documentFiles: nextVault.documentFiles,
            }
          : prev
      );
      setTalents((prev) =>
        prev.map((x) => (x.id === savedTalent.id ? savedTalent : x))
      );
      invalidateClientFetchCache('/api/hr/');
      setSaveToast(`Dokumen ${docLabel} berhasil dihapus dari HR Vault.`);
    } catch (err) {
      setTalentError(
        err instanceof Error ? err.message : 'Gagal menghapus dokumen talent.'
      );
    } finally {
      setUploadingTalentSlots((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleMarkTalentDocPresent = async (key: DocFieldKey) => {
    if (!canManageTalents) return;
    if (!talentForm.id) {
      setTalentForm((prev) => ({
        ...prev,
        documents: { ...prev.documents, [key]: true },
      }));
      return;
    }
    await runTalentSaveLocked(async () => {
      const prevDocs = talentForm.documents;
      const nextDocs: HrMemberDocuments = {
        ...prevDocs,
        [key]: true,
      };
      setSavingTalent(true);
      setTalentError(null);
      setTalentForm((prev) => ({ ...prev, documents: nextDocs }));
      try {
        const res = await fetch('/api/hr/talents', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: talentForm.id,
            hr_meta: { documents: nextDocs },
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          talent?: StudioTalentApiRow;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.talent) {
          throw new Error(
            json.error || `Gagal menandai dokumen talent (${res.status}).`
          );
        }
        invalidateClientFetchCache('/api/hr/');
        setTalents((prev) =>
          prev.map((x) => (x.id === json.talent!.id ? json.talent! : x))
        );
      } catch (err) {
        setTalentForm((prev) => ({ ...prev, documents: prevDocs }));
        setTalentError(
          err instanceof Error
            ? err.message
            : 'Gagal menandai status dokumen talent.'
        );
      } finally {
        setSavingTalent(false);
      }
    });
  };

  const handleSaveTalent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTalents) return;
    const cleanName = talentForm.fullName.trim();
    if (!cleanName) {
      setTalentError('Nama lengkap talent wajib diisi.');
      return;
    }
    await runTalentSaveLocked(async () => {
      setSavingTalent(true);
      setTalentError(null);
      try {
        const existingTalent = talentForm.id
          ? talents.find((x) => x.id === talentForm.id)
          : null;
        const existingOrder = readDisplayOrder(existingTalent);
        const cleanPhone = talentForm.phone.trim();
        const waUrl = buildWhatsappUrl(cleanPhone) ?? '';
        const cleanBankAcc = talentForm.bankAccountNumber.trim();
        const payload = {
          ...(talentForm.id ? { id: talentForm.id } : {}),
          studio_id: talentForm.studioSlug,
          full_name: cleanName,
          role_label: talentForm.roleLabel.trim() || 'Artist / Talent',
          division: talentForm.division.trim() || 'Produksi',
          is_active: talentForm.isActive,
          avatar_url: talentForm.avatarUrl,
          hr_meta: {
            phone: cleanPhone,
            whatsapp: cleanPhone,
            whatsapp_url: waUrl,
            email: talentForm.email.trim(),
            gender: talentForm.gender.trim(),
            employment_status: talentForm.employmentStatus.trim() || 'Karyawan',
            join_date: talentForm.joinDate,
            joinDate: talentForm.joinDate,
            birth_date: talentForm.birthDate,
            address: talentForm.address.trim(),
            bank_account: cleanBankAcc,
            bankAccountNumber: cleanBankAcc,
            bank_holder: talentForm.bankHolder.trim(),
            contractStart: talentForm.contractStart,
            contractEnd: talentForm.contractEnd,
            notes: talentForm.notes.trim(),
            ...(!talentForm.id
              ? {
                  documents: talentForm.documents,
                  documentFiles: talentForm.documentFiles,
                }
              : {}),
            ...(existingOrder !== null ? { display_order: existingOrder } : {}),
          },
        };
        const res = await fetch('/api/hr/talents', {
          method: talentForm.id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          talent?: StudioTalentApiRow;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.talent) {
          throw new Error(json.error || 'Gagal menyimpan data talent.');
        }
        const savedTalent = json.talent;
        invalidateClientFetchCache('/api/hr/talents');
        setTalents((prev) =>
          talentForm.id
            ? prev.map((x) => (x.id === savedTalent.id ? savedTalent : x))
            : [...prev, savedTalent].sort((a, b) =>
                a.full_name.localeCompare(b.full_name)
              )
        );
        setTalentModalOpen(false);
        setSaveToast(
          `Talent ${savedTalent.full_name} berhasil ${
            talentForm.id ? 'diperbarui' : 'ditambahkan'
          } & tersinkron ke FF, Daily Sheet, dan Slip Gaji.`
        );
      } catch (err) {
        setTalentError(
          err instanceof Error ? err.message : 'Gagal menyimpan data talent.'
        );
      } finally {
        setSavingTalent(false);
      }
    });
  };

  const handleDeleteTalent = async (t: StudioTalentApiRow) => {
    if (!canManageTalents) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Hapus talent "${t.full_name}" dari direktori HR studio?`)
    ) {
      return;
    }
    await runTalentDeleteLocked(async () => {
      setFetchError(null);
      try {
        const res = await fetch(
          `/api/hr/talents?id=${encodeURIComponent(t.id)}`,
          { method: 'DELETE' }
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Gagal menghapus talent.');
        }
        invalidateClientFetchCache('/api/hr/talents');
        setTalents((prev) => prev.filter((x) => x.id !== t.id));
        setSaveToast(`Talent ${t.full_name} telah dihapus.`);
      } catch (err) {
        setFetchError(
          err instanceof Error ? err.message : 'Gagal menghapus talent.'
        );
      }
    });
  };

  useEffect(() => {
    void loadLiveMembers();
  }, [loadLiveMembers]);

  useEffect(() => {
    if (!saveToast) return;
    const t = window.setTimeout(() => setSaveToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [saveToast]);

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const accountStudioMap = useMemo(() => {
    const map = new Map<string, string>();
    const activeMonthRecs = store.records[store.activeMonth];
    if (!activeMonthRecs) return map;
    for (const stId of STUDIO_LIST) {
      const slug = STUDIO_ID_TO_SLUG[stId];
      const rec = activeMonthRecs[stId];
      for (const acc of rec?.accounts ?? []) {
        map.set(acc.id, slug);
      }
    }
    return map;
  }, [store.records, store.activeMonth]);

  // Strict RBAC client-side isolation using shared getMemberHomeStudios / canViewerSeeHrMember
  const scopedMembers = useMemo(() => {
    if (viewerTier === 1) return members;
    const viewerScope = {
      id: store.currentViewer.dbUserId ?? store.currentViewer.id,
      email: store.currentViewer.email ?? '',
      tier: viewerTier,
      allowedStudios: store.currentViewer.allowedStudios ?? [],
    };
    return members.filter((m) =>
      canViewerSeeHrMember(
        viewerScope,
        {
          id: m.id,
          email: m.email,
          tier: m.tier,
          studioSlugs: m.studioSlugs,
          assignedAccounts: m.assignedAccountIds,
        },
        accountStudioMap
      )
    );
  }, [
    members,
    viewerTier,
    store.currentViewer.dbUserId,
    store.currentViewer.id,
    store.currentViewer.email,
    store.currentViewer.allowedStudios,
    accountStudioMap,
  ]);

  const memberArchiveStateById = useMemo(() => {
    const map = new Map<string, HrArchiveStateResult>();
    for (const m of scopedMembers) {
      map.set(
        m.id,
        getHrMemberArchiveState(
          {
            tier: m.tier,
            roleLabel: m.roleLabel,
            division: m.division,
            studioSlugs: m.studioSlugs,
            financeSlugs: m.financeSlugs,
            assignedAccounts: m.assignedAccountIds,
            isActive: m.isActive,
          },
          store.studioProfiles,
          accountStudioMap
        )
      );
    }
    return map;
  }, [scopedMembers, store.studioProfiles, accountStudioMap]);

  const activeScopedMembers = useMemo(
    () =>
      scopedMembers.filter((m) => !memberArchiveStateById.get(m.id)?.isArchived),
    [scopedMembers, memberArchiveStateById]
  );

  const archivedScopedMembers = useMemo(
    () =>
      scopedMembers.filter((m) =>
        Boolean(memberArchiveStateById.get(m.id)?.isArchived)
      ),
    [scopedMembers, memberArchiveStateById]
  );

  useEffect(() => {
    if (
      rosterView === 'ACTIVE' &&
      filterStudio !== 'ALL' &&
      isStudioArchived(filterStudio, store.studioProfiles)
    ) {
      setFilterStudio('ALL');
    }
  }, [rosterView, filterStudio, store.studioProfiles]);

  const activeFilterStudioIds = useMemo(
    () =>
      rosterView === 'ARCHIVED'
        ? allAllowedStudioIds
        : filterActiveOperationalStudios(allAllowedStudioIds, store.studioProfiles),
    [rosterView, allAllowedStudioIds, store.studioProfiles]
  );

  const stats = useMemo(() => {
    let activeVault = 0;
    let expiring = 0;
    let financeCount = 0;
    for (const m of activeScopedMembers) {
      if (m.vaultStatus === 'ACTIVE') activeVault += 1;
      if (m.financeSlugs.length > 0) financeCount += 1;
      if (m.contractEnd && computeContractReminder(m.contractEnd).state !== 'ACTIVE') {
        expiring += 1;
      }
    }
    for (const t of activeScopedTalents) {
      const meta = t.hr_meta && typeof t.hr_meta === 'object' ? t.hr_meta : {};
      const { documents: docs } = extractPersonDocuments(meta);
      if (computeHrMemberStatus(docs) === 'ACTIVE') activeVault += 1;
      const tEnd = (meta.contractEnd ?? '').trim();
      if (tEnd && computeContractReminder(tEnd).state !== 'ACTIVE') {
        expiring += 1;
      }
    }
    const total = activeScopedMembers.length + activeScopedTalents.length;
    const archivedTotal =
      archivedScopedMembers.length + archivedScopedTalents.length;
    return {
      total,
      archivedTotal,
      staffCount: activeScopedMembers.length,
      talentCount: activeScopedTalents.length,
      activeVault,
      idleVault: total - activeVault,
      expiring,
      financeCount,
    };
  }, [
    activeScopedMembers,
    activeScopedTalents,
    archivedScopedMembers.length,
    archivedScopedTalents.length,
  ]);

  const visibleMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseMembers =
      rosterView === 'ARCHIVED' ? archivedScopedMembers : activeScopedMembers;
    return baseMembers.filter((m) => {
      if (filterStudio !== 'ALL') {
        const targetSlug = STUDIO_ID_TO_SLUG[filterStudio];
        const primarySlug = resolvePrimaryStudioSlug(m, accountStudioMap);
        if (primarySlug !== targetSlug) return false;
      }
      if (filterStatus === 'ACTIVE' && m.vaultStatus !== 'ACTIVE') return false;
      if (filterStatus === 'IDLE' && m.vaultStatus !== 'IDLE') return false;
      if (
        filterStatus === 'EXPIRING' &&
        (!m.contractEnd ||
          computeContractReminder(m.contractEnd).state === 'ACTIVE')
      ) {
        return false;
      }
      if (q) {
        const studioText = [...m.studioSlugs, ...m.financeSlugs]
          .map((s) => STUDIO_SLUG_TO_ID[s] ?? s)
          .join(' ')
          .toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          m.roleLabel.toLowerCase().includes(q) ||
          m.division.toLowerCase().includes(q) ||
          studioText.includes(q)
        );
      }
      return true;
    });
  }, [
    rosterView,
    activeScopedMembers,
    archivedScopedMembers,
    filterStudio,
    filterStatus,
    searchQuery,
    accountStudioMap,
  ]);

  // Strict 1-Person-1-Card Hierarchy: Super Admin | Tim Keuangan | Primary Unit + Merged Talents
  const directoryHierarchy = useMemo(() => {
    const scopedStudioList =
      rosterView === 'ARCHIVED'
        ? STUDIO_LIST.filter((s) => allAllowedStudioIds.includes(s))
        : filterActiveOperationalStudios(
            STUDIO_LIST.filter((s) => allowedStudioIds.includes(s)),
            store.studioProfiles
          );
    const orderedSlugs = scopedStudioList.map((s) => STUDIO_ID_TO_SLUG[s]);

    return buildHrDirectoryHierarchy({
      members: visibleMembers,
      talents: visibleTalents,
      orderedStudioSlugs: orderedSlugs,
      accountStudioMap,
    });
  }, [
    rosterView,
    visibleMembers,
    visibleTalents,
    allAllowedStudioIds,
    allowedStudioIds,
    store.studioProfiles,
    accountStudioMap,
  ]);

  const studioGroups = useMemo(
    () =>
      directoryHierarchy.studioGroups.map((bucket) => {
        const studioId =
          STUDIO_SLUG_TO_ID[bucket.studioSlug as StudioScopeSlug] ??
          ('Synestra' as StudioId);
        const liveProfile = resolveStudioDisplayProfile(
          store.studioProfiles,
          studioId
        );
        const studioName = (liveProfile?.name ?? '').trim() || studioId;
        const logoUrl = getStudioLogoUrl(studioId, store.studioProfiles);
        const isProject =
          (liveProfile?.unitType ?? STUDIO_UNIT_TYPES[studioId]) === 'project';
        const recCoord = store.records[store.activeMonth]?.[studioId]?.coordinator;
        const picName = resolveLiveStudioCoordinator({
          studioId,
          adminCoordinator: liveProfile?.coordinator,
          studioProfiles: store.studioProfiles,
          hrUsers: members.map((m) => ({
            id: m.id,
            full_name: m.name,
            email: m.email,
            role_label: m.roleLabel,
            division: m.division,
            tier: m.tier,
            is_active: m.isActive,
            studio_ids: m.studioSlugs,
            assigned_account_ids: m.assignedAccountIds,
          })),
          fallbackCoordinator:
            recCoord || STUDIO_ROSTERS[studioId]?.koordinator?.[0],
          accountStudioMap,
        });
        return {
          studioSlug: bucket.studioSlug as StudioScopeSlug,
          studioId,
          studioName,
          logoUrl,
          picName,
          isProject,
          members: bucket.members,
          talents: bucket.talents,
          orderedCards: bucket.orderedCards,
          totalCount: bucket.totalCount,
        };
      }),
    [
      directoryHierarchy.studioGroups,
      store.studioProfiles,
      store.records,
      store.activeMonth,
      members,
      accountStudioMap,
    ]
  );

  const visibleTotalPeople =
    directoryHierarchy.uniqueMemberCount + directoryHierarchy.uniqueTalentCount;

  const isReorderFilterBlocked =
    Boolean(searchQuery.trim()) || filterStatus !== 'ALL';

  const handleReorderSection = useCallback(
    async (
      sectionKey: string,
      items: ReadonlyArray<HrStudioCardItem<LiveHrPerson, StudioTalentApiRow>>,
      fromIndex: number,
      toIndex: number
    ) => {
      if (!canManageTalents || isReorderFilterBlocked) return;
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= items.length ||
        toIndex >= items.length ||
        fromIndex === toIndex
      ) {
        return;
      }

      const reordered = reorderCardsWithDisplayOrder(items, fromIndex, toIndex);
      const memberOrderMap = new Map<string, number>();
      const talentOrderMap = new Map<string, number>();
      for (const entry of reordered) {
        if (entry.item.kind === 'member') {
          memberOrderMap.set(entry.item.id, entry.display_order);
        } else {
          talentOrderMap.set(entry.item.id, entry.display_order);
        }
      }

      // 1. Optimistic instant UI update (with snapshot rollback on error)
      const prevMembersSnapshot = members;
      const prevTalentsSnapshot = talents;
      if (memberOrderMap.size > 0) {
        setMembers((prev) =>
          prev.map((m) =>
            memberOrderMap.has(m.id)
              ? { ...m, displayOrder: memberOrderMap.get(m.id)! }
              : m
          )
        );
      }
      if (talentOrderMap.size > 0) {
        setTalents((prev) =>
          prev.map((t) =>
            talentOrderMap.has(t.id)
              ? {
                  ...t,
                  hr_meta: {
                    ...(t.hr_meta && typeof t.hr_meta === 'object' ? t.hr_meta : {}),
                    display_order: talentOrderMap.get(t.id)!,
                  },
                }
              : t
          )
        );
      }

      // 2. Parallel DB persistence via PATCH /api/hr/members & PATCH /api/hr/talents
      setSavingOrderSection(sectionKey);
      setFetchError(null);
      try {
        const requests = reordered.map(async ({ item, display_order }) => {
          const endpoint =
            item.kind === 'member' ? '/api/hr/members' : '/api/hr/talents';
          const res = await fetch(endpoint, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: item.id,
              hr_meta: { display_order },
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
          };
          if (!res.ok || !json.ok) {
            throw new Error(
              json.error || `Gagal menyimpan urutan kartu (${endpoint}).`
            );
          }
        });

        await Promise.all(requests);
        invalidateClientFetchCache('/api/hr/');
        setSaveToast('Urutan kartu HR berhasil disimpan.');
      } catch (err) {
        setMembers(prevMembersSnapshot);
        setTalents(prevTalentsSnapshot);
        setFetchError(
          err instanceof Error
            ? `Gagal menyimpan urutan kartu: ${err.message}`
            : 'Gagal menyimpan urutan kartu ke database.'
        );
      } finally {
        setSavingOrderSection((cur) => (cur === sectionKey ? null : cur));
      }
    },
    [canManageTalents, isReorderFilterBlocked, members, talents]
  );

  const openMember = useMemo(
    () => members.find((m) => m.id === openMemberId) ?? null,
    [members, openMemberId]
  );

  const canEditOpenMember = useMemo(() => {
    if (!openMember) return false;
    if (viewerTier <= 3) return true;
    return dbCurrentUser?.id === openMember.id;
  }, [openMember, viewerTier, dbCurrentUser]);

  // Sign private Storage thumbnails when Member or Talent Vault modal opens
  useEffect(() => {
    const slots = [
      ...Object.values(openMember?.documentFiles ?? {}),
      ...(talentModalOpen ? Object.values(talentForm.documentFiles ?? {}) : []),
    ];
    const hrVaultToSign: string[] = [];
    const proofsToSign: string[] = [];

    for (const file of slots) {
      if (!file?.path || !file.bucket || file.bucket === 'external') continue;
      const cacheKey = `${file.bucket}:${file.path}`;
      if (signedDocUrls[cacheKey]) continue;
      if (file.bucket === 'hr-vault') {
        hrVaultToSign.push(file.path);
      } else if (file.bucket === 'proofs') {
        proofsToSign.push(file.path);
      }
    }

    if (hrVaultToSign.length === 0 && proofsToSign.length === 0) return;

    let cancelled = false;
    void Promise.all([
      hrVaultToSign.length > 0
        ? signHrDocumentPathsViaApi(hrVaultToSign, 'hr-vault', 7200)
        : Promise.resolve({} as Record<string, string>),
      proofsToSign.length > 0
        ? signHrDocumentPathsViaApi(proofsToSign, 'proofs', 7200)
        : Promise.resolve({} as Record<string, string>),
    ]).then(([hrSigned, proofSigned]) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const [p, url] of Object.entries(hrSigned)) {
        if (url) updates[`hr-vault:${p}`] = url;
      }
      for (const [p, url] of Object.entries(proofSigned)) {
        if (url) updates[`proofs:${p}`] = url;
      }
      if (Object.keys(updates).length > 0) {
        setSignedDocUrls((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    openMember?.id,
    openMember?.documentFiles,
    talentModalOpen,
    talentForm.id,
    talentForm.documentFiles,
    signedDocUrls,
  ]);

  const handleOpenDocPreview = useCallback(
    async (
      title: string,
      file: HrDocFilePreview,
      errorScope: 'member' | 'talent'
    ) => {
      const reportErr = (msg: string) => {
        if (errorScope === 'talent') setTalentError(msg);
        else setUploadError(msg);
      };
      if (errorScope === 'talent') setTalentError(null);
      else setUploadError(null);

      let targetUrl = isDirectRenderableUrl(file.dataUrl) ? file.dataUrl : '';
      if (file.path && file.bucket && file.bucket !== 'external') {
        const signedMap = await signHrDocumentPathsViaApi(
          [file.path],
          file.bucket,
          7200
        );
        const freshUrl =
          signedMap[file.path] || signedDocUrls[`${file.bucket}:${file.path}`];
        if (freshUrl) {
          targetUrl = freshUrl;
          setSignedDocUrls((prev) => ({
            ...prev,
            [`${file.bucket}:${file.path}`]: freshUrl,
          }));
        }
      }

      if (!targetUrl) {
        reportErr(
          `Gagal membuka preview "${file.fileName}". Silakan coba refresh halaman atau unggah ulang file.`
        );
        return;
      }

      const resolvedFile: HrDocFilePreview = { ...file, dataUrl: targetUrl };
      if (isPdf(resolvedFile) && typeof window !== 'undefined') {
        const win = window.open(targetUrl, '_blank', 'noopener,noreferrer');
        if (win) return;
      }
      setFullscreen({ title, file: resolvedFile });
    },
    [signedDocUrls]
  );

  const handleOpen = useCallback(
    (id: string) => {
      const m = members.find((x) => x.id === id);
      if (!m) return;
      setOpenMemberId(id);
      setDraft({
        phone: m.phone || m.whatsapp,
        gender: m.gender,
        employmentStatus: m.employmentStatus || 'Karyawan',
        joinDate: m.joinDate,
        birthDate: m.birthDate,
        address: m.address,
        bankAccountNumber: m.bankAccountNumber,
        bankHolder: m.bankHolder,
        contractStart: m.contractStart,
        contractEnd: m.contractEnd,
        notes: m.notes,
      });
      setDraftDirty(false);
      setUploadError(null);
      setUploadingMemberSlots({});
      setPendingPhotoRawUrl(null);
    },
    [members]
  );

  const handleClose = useCallback(() => {
    setOpenMemberId(null);
    setDraft(null);
    setDraftDirty(false);
    setFullscreen(null);
    setUploadError(null);
    setUploadingMemberSlots({});
    setPendingPhotoRawUrl(null);
  }, []);

  const persistMemberUpdate = useCallback(
    async (
      target: LiveHrPerson,
      nextMeta: HrUserMetaWithOrder,
      nextAvatarUrl?: string | null
    ) => {
      setSavingMeta(true);
      setUploadError(null);
      try {
        const res = await fetch('/api/hr/members', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: target.id,
            hr_meta: nextMeta,
            ...(nextAvatarUrl !== undefined ? { avatar_url: nextAvatarUrl } : {}),
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          member?: LiveHrApiRow;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.member) {
          throw new Error(json.error || 'Gagal menyimpan data HR ke database.');
        }
        const updated = mapApiRowToPerson(json.member);
        setMembers((prev) =>
          prev.map((m) => (m.id === updated.id ? updated : m))
        );
        return updated;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Gagal menyimpan data HR.';
        setUploadError(msg);
        return null;
      } finally {
        setSavingMeta(false);
      }
    },
    []
  );

  const buildMetaPayload = (
    member: LiveHrPerson,
    override?: Partial<HrUserMetaWithOrder>
  ): HrUserMetaWithOrder => {
    const cleanPhone = (draft?.phone ?? member.phone ?? member.whatsapp).trim();
    const cleanJoin = draft?.joinDate ?? member.joinDate;
    const cleanBank = (draft?.bankAccountNumber ?? member.bankAccountNumber).trim();
    return {
      phone: cleanPhone,
      whatsapp: cleanPhone,
      whatsapp_url: buildWhatsappUrl(cleanPhone) ?? '',
      gender: (draft?.gender ?? member.gender).trim(),
      employment_status:
        (draft?.employmentStatus ?? member.employmentStatus).trim() || 'Karyawan',
      join_date: cleanJoin,
      joinDate: cleanJoin,
      birth_date: draft?.birthDate ?? member.birthDate,
      address: (draft?.address ?? member.address).trim(),
      bank_account: cleanBank,
      bankAccountNumber: cleanBank,
      bank_holder: (draft?.bankHolder ?? member.bankHolder).trim(),
      contractStart: draft?.contractStart ?? member.contractStart,
      contractEnd: draft?.contractEnd ?? member.contractEnd,
      notes: (draft?.notes ?? member.notes).trim(),
      ...(member.displayOrder !== null
        ? { display_order: member.displayOrder }
        : {}),
      ...override,
    };
  };

  const handleSaveDraft = async () => {
    if (!openMember || !draft || !canEditOpenMember) return;
    await runMemberSaveLocked(async () => {
      const cleanPhone = draft.phone.trim();
      const cleanBank = draft.bankAccountNumber.trim();
      const saved = await persistMemberUpdate(
        openMember,
        buildMetaPayload(openMember, {
          phone: cleanPhone,
          whatsapp: cleanPhone,
          whatsapp_url: buildWhatsappUrl(cleanPhone) ?? '',
          gender: draft.gender.trim(),
          employment_status: draft.employmentStatus.trim() || 'Karyawan',
          join_date: draft.joinDate,
          joinDate: draft.joinDate,
          birth_date: draft.birthDate,
          address: draft.address.trim(),
          bank_account: cleanBank,
          bankAccountNumber: cleanBank,
          bank_holder: draft.bankHolder.trim(),
          contractStart: draft.contractStart,
          contractEnd: draft.contractEnd,
          notes: draft.notes.trim(),
        })
      );
      if (saved) {
        invalidateClientFetchCache('/api/hr/members');
        setDraftDirty(false);
        setSaveToast(`Profil HR ${saved.name} berhasil tersimpan ke public.users.`);
      }
    });
  };

  const handleUploadDoc = async (key: DocFieldKey, file: File) => {
    if (!openMember || !canEditOpenMember) return;
    if (uploadingMemberSlots[key]) return;
    const validation = validateHrDocumentFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.ok) {
      setUploadError(validation.error);
      return;
    }
    const targetId = openMember.id;
    setUploadingMemberSlots((prev) => ({ ...prev, [key]: 'upload' }));
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('targetType', 'member');
      formData.append('targetId', targetId);
      formData.append('docKey', key);

      const res = await fetch('/api/hr/documents', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        document?: HrStoredDocumentObject;
        signedUrl?: string | null;
        hr_meta?: HrUserMetaWithOrder;
        member?: LiveHrApiRow;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.member) {
        throw new Error(
          json.error || `Gagal mengunggah dokumen (${res.status}).`
        );
      }

      if (json.signedUrl && json.document?.path) {
        const docBucket = json.document.bucket;
        const docPath = json.document.path;
        setSignedDocUrls((prev) => ({
          ...prev,
          [`${docBucket}:${docPath}`]: json.signedUrl!,
        }));
      }

      const updated = mapApiRowToPerson(json.member);
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m))
      );
      invalidateClientFetchCache('/api/hr/');
      setSaveToast(
        `Dokumen ${json.document?.fileName ?? file.name} berhasil disimpan ke HR Vault.`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Gagal mengunggah dokumen ke HR Vault.'
      );
    } finally {
      setUploadingMemberSlots((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleRemoveDoc = async (key: DocFieldKey) => {
    if (!openMember || !canEditOpenMember) return;
    if (uploadingMemberSlots[key]) return;
    const docLabel = DOC_META.find((d) => d.key === key)?.label ?? key;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Hapus dokumen "${docLabel}" dari HR Vault?`)
    ) {
      return;
    }

    const targetId = openMember.id;
    setUploadingMemberSlots((prev) => ({ ...prev, [key]: 'delete' }));
    setUploadError(null);
    try {
      const res = await fetch('/api/hr/documents', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'member',
          targetId,
          docKey: key,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        member?: LiveHrApiRow;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.member) {
        throw new Error(
          json.error || `Gagal menghapus dokumen (${res.status}).`
        );
      }
      const updated = mapApiRowToPerson(json.member);
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m))
      );
      invalidateClientFetchCache('/api/hr/');
      setSaveToast(`Dokumen ${docLabel} berhasil dihapus dari HR Vault.`);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Gagal menghapus dokumen dari HR Vault.'
      );
    } finally {
      setUploadingMemberSlots((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleMarkPresent = async (key: DocFieldKey) => {
    if (!openMember || !canEditOpenMember) return;
    await runMemberSaveLocked(async () => {
      const nextDocs: HrMemberDocuments = {
        ...openMember.documents,
        [key]: true,
      };
      const saved = await persistMemberUpdate(
        openMember,
        buildMetaPayload(openMember, { documents: nextDocs })
      );
      if (saved) {
        invalidateClientFetchCache('/api/hr/');
      }
    });
  };

  const handleUploadPhoto = async (file: File) => {
    if (!openMember || !canEditOpenMember) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Foto profil harus berupa gambar (JPG / PNG / WEBP).');
      return;
    }
    try {
      const previewUrl = URL.createObjectURL(file);
      setPendingPhotoRawUrl(previewUrl);
      setUploadError(null);
    } catch {
      setUploadError('Gagal membaca file gambar.');
    }
  };

  const handleSaveCroppedPhoto = async (compressedDataUrl: string) => {
    if (!openMember || !canEditOpenMember) return;
    await runMemberSaveLocked(async () => {
      setSavingMeta(true);
      try {
        const res = await fetch(compressedDataUrl);
        const blob = await res.blob();
        const file = new File([blob], `${openMember.id}-avatar.webp`, {
          type: blob.type || 'image/webp',
        });
        const uploaded = await uploadCompressedWebpToStorage({
          file,
          bucket: 'avatars',
          studioId: openMember.studioSlugs[0] ?? 'global',
          periodKey: 'profiles',
          maxWidth: 512,
          quality: 0.85,
        });

        const saved = await persistMemberUpdate(
          openMember,
          buildMetaPayload(openMember),
          uploaded.url
        );
        if (saved) {
          updatePersonAvatar(
            { id: openMember.id, email: openMember.email, name: openMember.name },
            uploaded.url
          );
          void hydrateFromSupabase(true);
          setSaveToast(
            `Foto profil ${openMember.name} berhasil tersinkron dua arah ke Super Admin & HR.`
          );
        }
        setPendingPhotoRawUrl(null);
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : 'Gagal mengunggah foto profil.'
        );
      } finally {
        setSavingMeta(false);
      }
    });
  };

  const handleRemovePhoto = async () => {
    if (!openMember || !canEditOpenMember) return;
    await runMemberSaveLocked(async () => {
      const saved = await persistMemberUpdate(
        openMember,
        buildMetaPayload(openMember),
        null
      );
      if (saved) {
        updatePersonAvatar(
          { id: openMember.id, email: openMember.email, name: openMember.name },
          null
        );
        void hydrateFromSupabase(true);
        setSaveToast(`Foto profil ${openMember.name} dihapus.`);
      }
    });
  };

  if (!hydrated || loadingMembers) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-8">
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          Menyinkronkan HR &amp; Database langsung dari PostgreSQL...
        </span>
      </div>
    );
  }

  const openDocCount = openMember ? countDocs(openMember.documents) : 0;
  const openReminder =
    openMember && (draft?.contractEnd || openMember.contractEnd)
      ? computeContractReminder(draft?.contractEnd ?? openMember.contractEnd)
      : null;

  return (
    <div className="pb-10 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="sw-greeting text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight">
              HR &amp; Database
            </h1>
            <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-1.5 text-xs font-medium tabular-nums whitespace-nowrap">
              <span className="glass-pill text-zinc-700 dark:text-zinc-200">
                {stats.total} Anggota ({stats.staffCount} Staf
                {stats.talentCount > 0 ? ` · ${stats.talentCount} Talent` : ''})
              </span>
              {viewerTier === 1 && (
                <span className="shrink-0 rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/30 px-2.5 py-0.5 text-[11px]">
                  {stats.financeCount} Finance PIC
                </span>
              )}
              <span className="shrink-0 rounded-full bg-[#845E7D]/12 text-[#7E5A79] dark:text-[#DFC5DA] border border-[#845E7D]/25 px-2.5 py-0.5 text-[11px]">
                {stats.activeVault} Vault Lengkap
              </span>
              {stats.expiring > 0 && (
                <span className="shrink-0 rounded-full bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30 px-2.5 py-0.5 text-[11px]">
                  {stats.expiring} Kontrak ≤30d
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, email, jabatan, studio..."
              aria-label="Cari anggota HR"
              className="h-8 sm:h-9 w-full sm:w-56 xl:w-72 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/95 dark:bg-[#1C1720]/95 px-3.5 text-xs placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#845E7D]/30"
            />
            <DynamicIslandConfigSync
              studioScopeLabel="HR Live Sync"
              allowStudioSwitch={false}
              showMonthSelector={false}
              periodLabel={`${stats.total} Anggota`}
              customActions={
                <div className="flex items-center gap-1.5">
                  {canManageTalents && (
                    <button
                      type="button"
                      onClick={() => openCreateTalentModal()}
                      className="rounded-full bg-[#5E9E7E] hover:bg-[#4E896B] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                    >
                      + Tambah Talent / Artist
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadLiveMembers(true)}
                    className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors"
                  >
                    ↻ Sync Live DB
                  </button>
                </div>
              }
            />
          </div>
        </header>

        {saveToast && (
          <div className="glass-card flex items-center justify-between px-4 py-2.5 text-xs font-medium text-[#4E7A56] dark:text-[#7CA982] border-[#7CA982]/35">
            <span>{saveToast}</span>
            <button
              type="button"
              onClick={() => setSaveToast(null)}
              className="px-1 opacity-70 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {fetchError && (
          <div
            role="alert"
            className="glass-card border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
          >
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => setFetchError(null)}
              aria-label="Tutup pesan error"
              className="px-1 opacity-75 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {/* Filter Bar */}
        <section className="flex overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 whitespace-nowrap pb-1">
          <div className="sw-tab-group shrink-0">
            <button
              type="button"
              onClick={() => setRosterView('ACTIVE')}
              className={`sw-tab ${rosterView === 'ACTIVE' ? 'sw-tab-active' : ''}`}
            >
              Aktif ({stats.total})
            </button>
            <button
              type="button"
              onClick={() => setRosterView('ARCHIVED')}
              className={`sw-tab ${rosterView === 'ARCHIVED' ? 'sw-tab-active' : ''}`}
            >
              Arsip ({stats.archivedTotal})
            </button>
          </div>

          <select
            value={filterStudio}
            onChange={(e) => setFilterStudio(e.target.value as 'ALL' | StudioId)}
            disabled={isStudioLocked}
            className="shrink-0 rounded-full border border-white/80 dark:border-white/10 bg-white/70 dark:bg-zinc-900/70 backdrop-blur-md px-3 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-200 focus:outline-none disabled:opacity-60"
          >
            <option value="ALL">
              {rosterView === 'ARCHIVED'
                ? `Semua Unit (${activeFilterStudioIds.length})`
                : `Semua Unit Aktif (${activeFilterStudioIds.length})`}
            </option>
            {activeFilterStudioIds.map((sId) => (
              <option key={sId} value={sId}>
                {sId}
                {isStudioArchived(sId, store.studioProfiles) ? ' (Arsip)' : ''}
              </option>
            ))}
          </select>

          {(
            [
              ['ALL', `Semua (${rosterView === 'ARCHIVED' ? stats.archivedTotal : stats.total})`],
              ['ACTIVE', `Vault 4/4 (${stats.activeVault})`],
              ['IDLE', `Belum Lengkap (${stats.idleVault})`],
              ['EXPIRING', `Kontrak ≤30d (${stats.expiring})`],
            ] as Array<[StatusFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterStatus(key)}
              className={
                filterStatus === key
                  ? key === 'EXPIRING'
                    ? 'shrink-0 rounded-full bg-red-600 text-white px-3 py-1 text-xs font-semibold whitespace-nowrap'
                    : 'glass-pill-active'
                  : 'glass-pill text-zinc-600 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-zinc-800/80 transition-colors'
              }
            >
              {label}
            </button>
          ))}

          <span className="ml-auto shrink-0 pl-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            {visibleTotalPeople} /{' '}
            {rosterView === 'ARCHIVED' ? stats.archivedTotal : stats.total}{' '}
            anggota
          </span>
        </section>

        {/* ================= GROUPED LIVE DIRECTORY (STRICT 1-PERSON-1-CARD) ================= */}
        {visibleTotalPeople === 0 ? (
          <div className="glass-card border-dashed py-16 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Tidak ada personel atau talent yang cocok dengan filter ini.
          </div>
        ) : (
          <div className="space-y-7">
            {/* 1. MANAJEMEN — FLAT LEFT-ALIGNED HORIZONTAL GRID */}
            {directoryHierarchy.executive.orderedMembers.length > 0 && (() => {
              const mgmtCards: HrStudioCardItem<LiveHrPerson, StudioTalentApiRow>[] =
                directoryHierarchy.executive.orderedMembers.map((member) => ({
                  kind: 'member' as const,
                  id: member.id,
                  member,
                }));
              return (
                <section className="space-y-3">
                  <div className="glass-card overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapse('core-mgmt')}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-white/60 dark:hover:bg-white/[0.03] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#845E7D]/15 text-[11px] font-bold text-[#7E5A79] dark:text-[#DFC5DA]">
                          HQ
                        </span>
                        <span className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                          Manajemen
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {savingOrderSection === 'core-mgmt' && (
                          <span className="text-[10.5px] font-medium text-[#7E5A79] dark:text-[#DFC5DA]">
                            Menyimpan...
                          </span>
                        )}
                        <span className="rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                          {directoryHierarchy.executive.orderedMembers.length} Anggota
                        </span>
                        <span className="text-xs text-zinc-400">
                          {collapsedGroups['core-mgmt'] ? '▸' : '▾'}
                        </span>
                      </div>
                    </button>
                    {!collapsedGroups['core-mgmt'] && (
                      <div className="border-t border-zinc-200/60 dark:border-white/[0.06] p-3 sm:p-3.5 xl:p-4 grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5 xl:gap-4">
                        {directoryHierarchy.executive.orderedMembers.map((m, idx) => (
                          <PortraitCard
                            key={m.id}
                            member={m}
                            archiveReason={
                              memberArchiveStateById.get(m.id)?.reason ?? 'active'
                            }
                            onOpen={handleOpen}
                            canReorder={canManageTalents}
                            reorderDisabled={isReorderFilterBlocked}
                            index={idx}
                            total={mgmtCards.length}
                            isDragging={
                              dragCard?.sectionKey === 'core-mgmt' &&
                              dragCard.index === idx
                            }
                            isDropTarget={
                              dropTarget?.sectionKey === 'core-mgmt' &&
                              dropTarget.index === idx &&
                              dragCard?.index !== idx
                            }
                            onMoveLeft={() =>
                              void handleReorderSection(
                                'core-mgmt',
                                mgmtCards,
                                idx,
                                idx - 1
                              )
                            }
                            onMoveRight={() =>
                              void handleReorderSection(
                                'core-mgmt',
                                mgmtCards,
                                idx,
                                idx + 1
                              )
                            }
                            onDragStart={(e) => {
                              setDragCard({ sectionKey: 'core-mgmt', index: idx });
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', m.id);
                            }}
                            onDragOver={(e) => {
                              if (dragCard?.sectionKey !== 'core-mgmt') return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              setDropTarget({ sectionKey: 'core-mgmt', index: idx });
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (dragCard?.sectionKey === 'core-mgmt') {
                                void handleReorderSection(
                                  'core-mgmt',
                                  mgmtCards,
                                  dragCard.index,
                                  idx
                                );
                              }
                              setDragCard(null);
                              setDropTarget(null);
                            }}
                            onDragEnd={() => {
                              setDragCard(null);
                              setDropTarget(null);
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              );
            })()}

            {/* 2. TIM KEUANGAN (FINANCE) — NON-STUDIO PERSONNEL */}
            {directoryHierarchy.financeMembers.length > 0 && (() => {
              const finCards: HrStudioCardItem<LiveHrPerson, StudioTalentApiRow>[] =
                directoryHierarchy.financeMembers.map((member) => ({
                  kind: 'member' as const,
                  id: member.id,
                  member,
                }));
              return (
                <section className="space-y-3">
                  <div className="glass-card overflow-hidden border-[#7CA982]/30">
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapse('finance-pics')}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#5E9E7E]/[0.04] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5E9E7E]/15 text-[11px] font-bold text-[#4E7A56] dark:text-[#7CA982]">
                          FN
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-zinc-900 dark:text-white">
                              Tim Keuangan (Finance)
                            </span>
                            <span className="rounded-full bg-[#5E9E7E]/15 px-2 py-0.5 text-[9.5px] font-semibold uppercase text-[#4E7A56] dark:text-[#7CA982]">
                              NON-STUDIO FINANCE
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                            Personel keuangan lintas studio (Kas, Forecasting, Kalender &amp; Slip Gaji)
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {savingOrderSection === 'finance-pics' && (
                          <span className="text-[10.5px] font-medium text-[#4E7A56] dark:text-[#7CA982]">
                            Menyimpan...
                          </span>
                        )}
                        <span className="rounded-full bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#4E7A56] dark:text-[#7CA982]">
                          {directoryHierarchy.financeMembers.length} Anggota
                        </span>
                        <span className="text-xs text-zinc-400">
                          {collapsedGroups['finance-pics'] ? '▸' : '▾'}
                        </span>
                      </div>
                    </button>
                    {!collapsedGroups['finance-pics'] && (
                      <div className="border-t border-zinc-200/60 dark:border-white/[0.06] p-3 sm:p-3.5 xl:p-4 grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5 xl:gap-4">
                        {directoryHierarchy.financeMembers.map((m, idx) => (
                          <PortraitCard
                            key={m.id}
                            member={m}
                            archiveReason={
                              memberArchiveStateById.get(m.id)?.reason ?? 'active'
                            }
                            onOpen={handleOpen}
                            canReorder={canManageTalents}
                            reorderDisabled={isReorderFilterBlocked}
                            index={idx}
                            total={finCards.length}
                            isDragging={
                              dragCard?.sectionKey === 'finance-pics' &&
                              dragCard.index === idx
                            }
                            isDropTarget={
                              dropTarget?.sectionKey === 'finance-pics' &&
                              dropTarget.index === idx &&
                              dragCard?.index !== idx
                            }
                            onMoveLeft={() =>
                              void handleReorderSection(
                                'finance-pics',
                                finCards,
                                idx,
                                idx - 1
                              )
                            }
                            onMoveRight={() =>
                              void handleReorderSection(
                                'finance-pics',
                                finCards,
                                idx,
                                idx + 1
                              )
                            }
                            onDragStart={(e) => {
                              setDragCard({ sectionKey: 'finance-pics', index: idx });
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', m.id);
                            }}
                            onDragOver={(e) => {
                              if (dragCard?.sectionKey !== 'finance-pics') return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              setDropTarget({ sectionKey: 'finance-pics', index: idx });
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (dragCard?.sectionKey === 'finance-pics') {
                                void handleReorderSection(
                                  'finance-pics',
                                  finCards,
                                  dragCard.index,
                                  idx
                                );
                              }
                              setDragCard(null);
                              setDropTarget(null);
                            }}
                            onDragEnd={() => {
                              setDragCard(null);
                              setDropTarget(null);
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              );
            })()}

            {/* 3. STUDIO & PROJECT SECTIONS (PRIMARY HOME STUDIO + MERGED TALENTS) */}
            {studioGroups.length > 0 && (
              <section className="space-y-3.5">
                <div className="flex items-center justify-between px-1">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                      Tim Studio &amp; Project ({studioGroups.length} Unit)
                    </h2>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Penempatan 1-orang-1-kartu di studio utama masing-masing, tergabung langsung dengan Artist &amp; Talent produksi
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {studioGroups.map((group) => {
                    const key = `studio-${group.studioId}`;
                    const isCollapsed = Boolean(collapsedGroups[key]);
                    const countBadge =
                      group.members.length > 0 && group.talents.length > 0
                        ? `${group.members.length} Staf · ${group.talents.length} Talent`
                        : group.talents.length > 0
                        ? `${group.talents.length} Talent`
                        : `${group.members.length} Anggota`;
                    return (
                      <div key={key} className="glass-card overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 hover:bg-white/60 dark:hover:bg-white/[0.03] transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapse(key)}
                            className="flex flex-1 items-center gap-3 min-w-0 text-left"
                          >
                            <StudioAvatar
                              studioId={group.studioId}
                              logoUrlOverride={group.logoUrl}
                              sizeClass="w-9 h-9"
                              roundedClass="rounded-xl"
                              textClass="text-[11px] font-bold"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                                  {group.studioName}
                                </span>
                                {group.isProject && (
                                  <span className="rounded-full bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] px-2 py-0.5 text-[9.5px] font-semibold uppercase">
                                    Project
                                  </span>
                                )}
                                {isStudioArchived(
                                  group.studioId,
                                  store.studioProfiles
                                ) && (
                                  <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                                    Arsip Studio
                                  </span>
                                )}
                                {group.picName && group.picName !== '-' && (
                                  <span className="rounded-full border border-[#845E7D]/25 bg-[#845E7D]/10 px-2 py-0.5 text-[10px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA] truncate max-w-[200px]">
                                    PIC: {group.picName}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {savingOrderSection === key && (
                              <span className="text-[10.5px] font-medium text-[#7E5A79] dark:text-[#DFC5DA]">
                                Menyimpan...
                              </span>
                            )}
                            <span className="rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                              {countBadge}
                            </span>
                            {canManageTalents && (
                              <button
                                type="button"
                                onClick={() => openCreateTalentModal(group.studioSlug)}
                                className="rounded-full border border-[#7CA982]/40 bg-[#5E9E7E]/12 hover:bg-[#5E9E7E] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982] hover:text-white transition-colors"
                                title={`Tambah Talent / Artist ke ${group.studioId}`}
                              >
                                + Talent
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleGroupCollapse(key)}
                              aria-label={isCollapsed ? 'Buka studio' : 'Tutup studio'}
                              className="px-1 text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                            >
                              {isCollapsed ? '▸' : '▾'}
                            </button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="border-t border-zinc-200/60 dark:border-white/[0.06] p-3 sm:p-3.5 xl:p-4 grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5 xl:gap-4">
                            {group.orderedCards.map((card, idx) => {
                              const sharedReorderProps: CardReorderControlProps = {
                                canReorder: canManageTalents,
                                reorderDisabled: isReorderFilterBlocked,
                                index: idx,
                                total: group.orderedCards.length,
                                isDragging:
                                  dragCard?.sectionKey === key &&
                                  dragCard.index === idx,
                                isDropTarget:
                                  dropTarget?.sectionKey === key &&
                                  dropTarget.index === idx &&
                                  dragCard?.index !== idx,
                                onMoveLeft: () =>
                                  void handleReorderSection(
                                    key,
                                    group.orderedCards,
                                    idx,
                                    idx - 1
                                  ),
                                onMoveRight: () =>
                                  void handleReorderSection(
                                    key,
                                    group.orderedCards,
                                    idx,
                                    idx + 1
                                  ),
                                onDragStart: (e) => {
                                  setDragCard({ sectionKey: key, index: idx });
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', card.id);
                                },
                                onDragOver: (e) => {
                                  if (dragCard?.sectionKey !== key) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  setDropTarget({ sectionKey: key, index: idx });
                                },
                                onDrop: (e) => {
                                  e.preventDefault();
                                  if (dragCard?.sectionKey === key) {
                                    void handleReorderSection(
                                      key,
                                      group.orderedCards,
                                      dragCard.index,
                                      idx
                                    );
                                  }
                                  setDragCard(null);
                                  setDropTarget(null);
                                },
                                onDragEnd: () => {
                                  setDragCard(null);
                                  setDropTarget(null);
                                },
                              };

                              return card.kind === 'member' ? (
                                <PortraitCard
                                  key={card.id}
                                  member={card.member}
                                  archiveReason={
                                    memberArchiveStateById.get(card.member.id)
                                      ?.reason ?? 'active'
                                  }
                                  onOpen={handleOpen}
                                  {...sharedReorderProps}
                                />
                              ) : (
                                <UnifiedTalentCard
                                  key={card.id}
                                  talent={card.talent}
                                  studioLabel={group.studioId}
                                  archiveReason={
                                    talentArchiveStateById.get(card.talent.id)
                                      ?.reason ?? 'active'
                                  }
                                  canManage={canManageTalents}
                                  disabledDelete={isDeletingTalentLocked}
                                  onEdit={openEditTalentModal}
                                  onDelete={(target) =>
                                    void handleDeleteTalent(target)
                                  }
                                  {...sharedReorderProps}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* ================= ADD / EDIT / VIEW TALENT PROFILE MODAL ================= */}
      {talentModalOpen && (() => {
        const talentWaHref = buildWhatsappUrl(talentForm.phone);
        const talentCareerYears = computeCareerYears(talentForm.joinDate);
        const talentAgeYears = computeAgeYears(talentForm.birthDate);
        const talentDocCount = countDocs(talentForm.documents);
        return (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4 md:p-8"
          onClick={() => setTalentModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="sw-modal-surface w-full max-w-5xl rounded-2xl border overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] px-6 py-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  {talentForm.id
                    ? talentForm.fullName || 'Detail Talent / Non-Login'
                    : 'Tambah Talent / Artist Baru'}
                </h2>
                <span className="rounded-full bg-[#5E415A]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                  {talentForm.roleLabel || 'Artist / Talent'} · Non-Login
                </span>
                {talentForm.employmentStatus && (
                  <span className="rounded-full bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                    {talentForm.employmentStatus}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTalentModalOpen(false)}
                className="rounded-full px-2.5 py-1 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveTalent(e)} className="grid grid-cols-1 lg:grid-cols-12">
              {/* Left Column: Foto Profil + Identitas, Kontak, Rekening & Kontrak */}
              <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-zinc-200/60 dark:border-white/[0.06] p-6 space-y-4">
                {talentError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {talentError}
                  </div>
                )}

                {/* Foto Profil (Avatar) — Talent Non-Login */}
                <div className="flex items-center gap-4 rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.03] p-4">
                  <button
                    type="button"
                    disabled={!canManageTalents || savingTalent}
                    onClick={() => talentPhotoInputRef.current?.click()}
                    title="Klik untuk upload / ganti foto profil talent"
                    className="group relative rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#845E7D] disabled:cursor-default shrink-0"
                  >
                    <UserAvatar
                      name={talentForm.fullName || 'Talent Baru'}
                      avatarUrl={talentForm.avatarUrl}
                      size="xl"
                    />
                    {canManageTalents && (
                      <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                        Ganti
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                        Foto Profil (Avatar)
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        JPG / PNG / WebP otomatis dikompresi &amp; tersinkron ke kartu HR (<code>public.studio_talents</code>).
                      </p>
                    </div>
                    {canManageTalents && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingTalent}
                          onClick={() => talentPhotoInputRef.current?.click()}
                          className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors disabled:opacity-50"
                        >
                          {savingTalent ? 'Mengunggah...' : 'Upload / Ganti Foto'}
                        </button>
                        {talentForm.avatarUrl && (
                          <button
                            type="button"
                            disabled={savingTalent}
                            onClick={() => void handleRemoveTalentPhoto()}
                            className="rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 disabled:opacity-50"
                          >
                            Hapus Foto
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    ref={talentPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadTalentPhoto(f);
                      e.target.value = '';
                    }}
                  />
                </div>

                {pendingTalentPhotoRawUrl && (
                  <AvatarCropEditor
                    rawImageUrl={pendingTalentPhotoRawUrl}
                    personName={talentForm.fullName || 'Talent'}
                    onSave={(cropped) => void handleSaveCroppedTalentPhoto(cropped)}
                    onCancel={() => setPendingTalentPhotoRawUrl(null)}
                  />
                )}

                {/* Identitas Unit */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className={LABEL_CLASS}>Nama Lengkap *</label>
                    <input
                      type="text"
                      required
                      disabled={!canManageTalents}
                      value={talentForm.fullName}
                      onChange={(e) =>
                        setTalentForm((prev) => ({ ...prev, fullName: e.target.value }))
                      }
                      placeholder="Nama lengkap talent / non-login staff..."
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Studio *</label>
                    <select
                      disabled={!canManageTalents}
                      value={talentForm.studioSlug}
                      onChange={(e) =>
                        setTalentForm((prev) => ({
                          ...prev,
                          studioSlug: e.target.value as StudioScopeSlug,
                        }))
                      }
                      className={FIELD_CLASS}
                    >
                      {allowedStudioIds.map((stId) => {
                        const slug = STUDIO_ID_TO_SLUG[stId];
                        return (
                          <option key={slug} value={slug}>
                            {stId}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Role / Posisi</label>
                    <input
                      type="text"
                      disabled={!canManageTalents}
                      value={talentForm.roleLabel}
                      onChange={(e) =>
                        setTalentForm((prev) => ({ ...prev, roleLabel: e.target.value }))
                      }
                      placeholder="Illustrator / Music Arranger / Admin..."
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Divisi</label>
                    <input
                      type="text"
                      disabled={!canManageTalents}
                      value={talentForm.division}
                      onChange={(e) =>
                        setTalentForm((prev) => ({ ...prev, division: e.target.value }))
                      }
                      placeholder="Produksi / Admin"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canManageTalents}
                        checked={talentForm.isActive}
                        onChange={(e) =>
                          setTalentForm((prev) => ({
                            ...prev,
                            isActive: e.target.checked,
                          }))
                        }
                        className="rounded border-zinc-300 text-[#845E7D] focus:ring-[#845E7D]"
                      />
                      Status Aktif
                    </label>
                  </div>
                </div>

                {/* Kontak & Identitas */}
                <div className="rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Kontak &amp; Identitas
                    </span>
                    {talentWaHref && (
                      <a
                        href={talentWaHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-[#5E9E7E] hover:bg-[#4E896B] px-2.5 py-0.5 text-[10.5px] font-semibold text-white transition-colors"
                      >
                        Chat WA ↗
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className={LABEL_CLASS}>No HP / WhatsApp</label>
                      <input
                        type="text"
                        disabled={!canManageTalents}
                        value={talentForm.phone}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, phone: e.target.value }))
                        }
                        placeholder="08xxxxxxxxxx"
                        className={`${FIELD_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Email</label>
                      <input
                        type="email"
                        disabled={!canManageTalents}
                        value={talentForm.email}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, email: e.target.value }))
                        }
                        placeholder="nama@gmail.com"
                        className={FIELD_CLASS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Jenis Kelamin (L/P)</label>
                      <select
                        disabled={!canManageTalents}
                        value={talentForm.gender}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, gender: e.target.value }))
                        }
                        className={FIELD_CLASS}
                      >
                        <option value="">- Pilih -</option>
                        <option value="L">L (Laki-laki)</option>
                        <option value="P">P (Perempuan)</option>
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Status Kepegawaian</label>
                      <select
                        disabled={!canManageTalents}
                        value={talentForm.employmentStatus}
                        onChange={(e) =>
                          setTalentForm((prev) => ({
                            ...prev,
                            employmentStatus: e.target.value,
                          }))
                        }
                        className={FIELD_CLASS}
                      >
                        {EMPLOYMENT_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          Tanggal Masuk
                        </label>
                        {talentCareerYears !== '-' && (
                          <span className="text-[10px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                            Karir: {talentCareerYears} thn
                          </span>
                        )}
                      </div>
                      <input
                        type="date"
                        disabled={!canManageTalents}
                        value={talentForm.joinDate}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, joinDate: e.target.value }))
                        }
                        className={`${FIELD_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          Tanggal Lahir
                        </label>
                        {talentAgeYears !== '-' && (
                          <span className="text-[10px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                            Usia: {talentAgeYears} thn
                          </span>
                        )}
                      </div>
                      <input
                        type="date"
                        disabled={!canManageTalents}
                        value={talentForm.birthDate}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, birthDate: e.target.value }))
                        }
                        className={`${FIELD_CLASS} tabular-nums`}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={LABEL_CLASS}>Alamat Domisili</label>
                      <input
                        type="text"
                        disabled={!canManageTalents}
                        value={talentForm.address}
                        onChange={(e) =>
                          setTalentForm((prev) => ({ ...prev, address: e.target.value }))
                        }
                        placeholder="Alamat lengkap domisili..."
                        className={FIELD_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Rekening Pencairan */}
                <div className="rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5 space-y-2.5">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Rekening Pencairan
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className={LABEL_CLASS}>Bank &amp; No Rekening</label>
                      <input
                        type="text"
                        disabled={!canManageTalents}
                        value={talentForm.bankAccountNumber}
                        onChange={(e) =>
                          setTalentForm((prev) => ({
                            ...prev,
                            bankAccountNumber: e.target.value,
                          }))
                        }
                        placeholder="BCA / Seabank / BRI — No. Rek"
                        className={`${FIELD_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Atas Nama Rekening</label>
                      <input
                        type="text"
                        disabled={!canManageTalents}
                        value={talentForm.bankHolder}
                        onChange={(e) =>
                          setTalentForm((prev) => ({
                            ...prev,
                            bankHolder: e.target.value,
                          }))
                        }
                        placeholder="Nama pemilik rekening..."
                        className={FIELD_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Kontrak & Catatan */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={LABEL_CLASS}>Mulai Kontrak</label>
                    <input
                      type="date"
                      disabled={!canManageTalents}
                      value={talentForm.contractStart}
                      onChange={(e) =>
                        setTalentForm((prev) => ({
                          ...prev,
                          contractStart: e.target.value,
                        }))
                      }
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Akhir Kontrak</label>
                    <input
                      type="date"
                      disabled={!canManageTalents}
                      value={talentForm.contractEnd}
                      onChange={(e) =>
                        setTalentForm((prev) => ({
                          ...prev,
                          contractEnd: e.target.value,
                        }))
                      }
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={LABEL_CLASS}>Catatan</label>
                    <textarea
                      rows={2}
                      disabled={!canManageTalents}
                      value={talentForm.notes}
                      onChange={(e) =>
                        setTalentForm((prev) => ({ ...prev, notes: e.target.value }))
                      }
                      placeholder="Catatan kontrak, spesialisasi art style, dll."
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/60 dark:border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setTalentModalOpen(false)}
                    className="rounded-full bg-zinc-200/70 dark:bg-white/10 px-4 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Tutup
                  </button>
                  {canManageTalents && (
                    <button
                      type="submit"
                      disabled={savingTalent || isSavingTalentLocked}
                      className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-5 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                    >
                      {savingTalent || isSavingTalentLocked
                        ? 'Menyimpan...'
                        : talentForm.id
                          ? 'Simpan Perubahan'
                          : 'Simpan Talent Baru'}
                    </button>
                  )}
                </div>
              </div>

              {/* Right Column: 4-Item Document Vault for Talent */}
              <div className="lg:col-span-6 p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Document Vault (4 Dokumen Wajib)
                  </h3>
                  <span className="text-xs font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                    {talentDocCount}/4 Lengkap
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-zinc-200/70 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      talentDocCount === 4 ? 'bg-[#7CA982]' : 'bg-[#D4B499]'
                    }`}
                    style={{ width: `${(talentDocCount / 4) * 100}%` }}
                  />
                </div>

                {talentError && (
                  <div
                    role="alert"
                    className="flex items-start justify-between gap-2 rounded-xl border border-red-500/45 bg-red-500/12 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300"
                  >
                    <span>{talentError}</span>
                    <button
                      type="button"
                      onClick={() => setTalentError(null)}
                      aria-label="Tutup pesan error dokumen talent"
                      className="shrink-0 px-1 opacity-75 hover:opacity-100"
                    >
                      &times;
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {DOC_META.map((meta) => {
                    const docFile = talentForm.documentFiles?.[meta.key];
                    const resolvedUrl =
                      docFile?.path &&
                      docFile.bucket &&
                      docFile.bucket !== 'external'
                        ? signedDocUrls[`${docFile.bucket}:${docFile.path}`] ??
                          null
                        : null;
                    return (
                      <DocCard
                        key={meta.key}
                        meta={meta}
                        present={talentForm.documents[meta.key]}
                        file={docFile}
                        resolvedPreviewUrl={resolvedUrl}
                        busyState={uploadingTalentSlots[meta.key] ?? null}
                        canEdit={
                          canManageTalents &&
                          !savingTalent &&
                          !isSavingTalentLocked
                        }
                        onUpload={(k, f) => void handleUploadTalentDoc(k, f)}
                        onRemove={(k) => void handleRemoveTalentDoc(k)}
                        onMarkPresent={(k) => void handleMarkTalentDocPresent(k)}
                        onFullscreen={(title, file) =>
                          void handleOpenDocPreview(title, file, 'talent')
                        }
                      />
                    );
                  })}
                </div>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* ================= PROFILE & DOCUMENT VAULT MODAL ================= */}
      {openMember && draft && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4 md:p-8"
          onClick={handleClose}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="sw-modal-surface w-full max-w-5xl rounded-2xl border overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] px-6 py-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {openMember.name}
                </span>
                <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                  {openMember.roleLabel}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    openMember.vaultStatus === 'ACTIVE'
                      ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#5E9E7E]'
                      : 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499]'
                  }`}
                >
                  {openMember.vaultStatus === 'ACTIVE'
                    ? 'VAULT LENGKAP (4/4)'
                    : `DOKUMEN ${openDocCount}/4`}
                </span>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-full px-2.5 py-1 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-900/5 dark:hover:bg-white/10"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12">
              {/* Left Column: Avatar + Live DB Identity + Editable HR Meta */}
              <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-zinc-200/60 dark:border-white/[0.06] p-6 space-y-4">
                <div className="flex items-center gap-4 rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/80 dark:bg-white/[0.03] p-4">
                  <button
                    type="button"
                    disabled={!canEditOpenMember}
                    onClick={() => photoInputRef.current?.click()}
                    title="Klik untuk upload / ganti foto profil"
                    className="group relative rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#845E7D] disabled:cursor-default"
                  >
                    <UserAvatar
                      name={openMember.name}
                      email={openMember.email}
                      userId={openMember.id}
                      avatarUrl={openMember.avatarUrl}
                      size="xl"
                    />
                    {canEditOpenMember && (
                      <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                        Ganti
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                        {openMember.email}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Tersinkron dua arah dengan Super Admin (<code>public.users</code>).
                      </p>
                    </div>
                    {canEditOpenMember && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingMeta || isSavingMemberLocked}
                          onClick={() => photoInputRef.current?.click()}
                          className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors disabled:opacity-50"
                        >
                          Upload / Ganti Foto
                        </button>
                        {openMember.avatarUrl && (
                          <button
                            type="button"
                            disabled={savingMeta || isSavingMemberLocked}
                            onClick={() => void handleRemovePhoto()}
                            className="rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 disabled:opacity-50"
                          >
                            Hapus Foto
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadPhoto(f);
                      e.target.value = '';
                    }}
                  />
                </div>

                {pendingPhotoRawUrl && (
                  <AvatarCropEditor
                    rawImageUrl={pendingPhotoRawUrl}
                    personName={openMember.name}
                    onSave={(cropped) => void handleSaveCroppedPhoto(cropped)}
                    onCancel={() => setPendingPhotoRawUrl(null)}
                  />
                )}

                {/* Read-only DB Scope Pills (managed in Super Admin) */}
                <div className="rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5 space-y-2 text-xs">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Cakupan Unit &amp; Keuangan (Live RBAC)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {openMember.tier === 1 ? (
                      <span className="rounded-full bg-[#845E7D]/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                        Semua Studio (Global Access)
                      </span>
                    ) : (
                      <>
                        {openMember.studioSlugs.map((slug, idx) => (
                          <span
                            key={`modal-op-${slug}`}
                            className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 py-0.5 text-[10.5px] font-medium"
                          >
                            {STUDIO_SLUG_TO_ID[slug]}
                            {openMember.tier >= 3 && idx > 0 && (
                              <span className="text-[9px] text-[#7E5A79] dark:text-[#DFC5DA]">
                                · Pendamping
                              </span>
                            )}
                          </span>
                        ))}
                        {openMember.financeSlugs.length >= STUDIO_SLUG_LIST.length ? (
                          <span className="rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/35 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                            Finance · All 12 Units
                          </span>
                        ) : (
                          openMember.financeSlugs.map((slug) => (
                            <span
                              key={`modal-fin-${slug}`}
                              className="rounded-full bg-[#5E9E7E]/12 border border-[#7CA982]/35 px-2 py-0.5 text-[10.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]"
                            >
                              Finance · {STUDIO_SLUG_TO_ID[slug]}
                            </span>
                          ))
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Kontak & Identitas (public.users.hr_meta) */}
                <div className="rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      Kontak &amp; Identitas
                    </span>
                    {buildWhatsappUrl(draft.phone) && (
                      <a
                        href={buildWhatsappUrl(draft.phone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-[#5E9E7E] hover:bg-[#4E896B] px-2.5 py-0.5 text-[10.5px] font-semibold text-white transition-colors"
                      >
                        Chat WA ↗
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="col-span-2">
                      <label className={LABEL_CLASS}>No HP / WhatsApp</label>
                      <input
                        className={`${FIELD_CLASS} tabular-nums`}
                        disabled={!canEditOpenMember}
                        placeholder="08xxxxxxxxxx"
                        value={draft.phone}
                        onChange={(e) => {
                          setDraft((p) => (p ? { ...p, phone: e.target.value } : p));
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Jenis Kelamin (L/P)</label>
                      <select
                        disabled={!canEditOpenMember}
                        className={FIELD_CLASS}
                        value={draft.gender}
                        onChange={(e) => {
                          setDraft((p) => (p ? { ...p, gender: e.target.value } : p));
                          setDraftDirty(true);
                        }}
                      >
                        <option value="">- Pilih -</option>
                        <option value="L">L (Laki-laki)</option>
                        <option value="P">P (Perempuan)</option>
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Status</label>
                      <select
                        disabled={!canEditOpenMember}
                        className={FIELD_CLASS}
                        value={draft.employmentStatus}
                        onChange={(e) => {
                          setDraft((p) =>
                            p ? { ...p, employmentStatus: e.target.value } : p
                          );
                          setDraftDirty(true);
                        }}
                      >
                        {EMPLOYMENT_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          Tanggal Masuk
                        </label>
                        {computeCareerYears(draft.joinDate) !== '-' && (
                          <span className="text-[10px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                            Karir: {computeCareerYears(draft.joinDate)} thn
                          </span>
                        )}
                      </div>
                      <input
                        type="date"
                        disabled={!canEditOpenMember}
                        className={`${FIELD_CLASS} tabular-nums`}
                        value={draft.joinDate}
                        onChange={(e) => {
                          setDraft((p) => (p ? { ...p, joinDate: e.target.value } : p));
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          Tanggal Lahir
                        </label>
                        {computeAgeYears(draft.birthDate) !== '-' && (
                          <span className="text-[10px] font-semibold tabular-nums text-[#7E5A79] dark:text-[#DFC5DA]">
                            Usia: {computeAgeYears(draft.birthDate)} thn
                          </span>
                        )}
                      </div>
                      <input
                        type="date"
                        disabled={!canEditOpenMember}
                        className={`${FIELD_CLASS} tabular-nums`}
                        value={draft.birthDate}
                        onChange={(e) => {
                          setDraft((p) => (p ? { ...p, birthDate: e.target.value } : p));
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                    <div className="col-span-2">
                      <label className={LABEL_CLASS}>Alamat Domisili</label>
                      <input
                        className={FIELD_CLASS}
                        disabled={!canEditOpenMember}
                        placeholder="Alamat lengkap domisili..."
                        value={draft.address}
                        onChange={(e) => {
                          setDraft((p) => (p ? { ...p, address: e.target.value } : p));
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Rekening Pencairan */}
                <div className="rounded-2xl border border-zinc-200/70 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5 space-y-2.5">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Rekening Pencairan
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className={LABEL_CLASS}>Bank &amp; No Rekening</label>
                      <input
                        className={`${FIELD_CLASS} tabular-nums`}
                        disabled={!canEditOpenMember}
                        value={draft.bankAccountNumber}
                        placeholder="BCA / Mandiri / Seabank — No. Rek"
                        onChange={(e) => {
                          setDraft((p) =>
                            p ? { ...p, bankAccountNumber: e.target.value } : p
                          );
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Atas Nama Rekening</label>
                      <input
                        className={FIELD_CLASS}
                        disabled={!canEditOpenMember}
                        value={draft.bankHolder}
                        placeholder="Nama pemilik rekening..."
                        onChange={(e) => {
                          setDraft((p) =>
                            p ? { ...p, bankHolder: e.target.value } : p
                          );
                          setDraftDirty(true);
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Kontrak & Catatan */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={LABEL_CLASS}>Mulai Kontrak</label>
                    <input
                      type="date"
                      disabled={!canEditOpenMember}
                      className={`${FIELD_CLASS} tabular-nums`}
                      value={draft.contractStart}
                      onChange={(e) => {
                        setDraft((p) =>
                          p ? { ...p, contractStart: e.target.value } : p
                        );
                        setDraftDirty(true);
                      }}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Masa Akhir Kontrak</label>
                    <input
                      type="date"
                      disabled={!canEditOpenMember}
                      className={`${FIELD_CLASS} tabular-nums`}
                      value={draft.contractEnd}
                      onChange={(e) => {
                        setDraft((p) =>
                          p ? { ...p, contractEnd: e.target.value } : p
                        );
                        setDraftDirty(true);
                      }}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={LABEL_CLASS}>Catatan HR / Keterangan</label>
                    <textarea
                      rows={2}
                      disabled={!canEditOpenMember}
                      className={FIELD_CLASS}
                      value={draft.notes}
                      placeholder="Catatan tambahan, status probation, atau riwayat evaluasi..."
                      onChange={(e) => {
                        setDraft((p) => (p ? { ...p, notes: e.target.value } : p));
                        setDraftDirty(true);
                      }}
                    />
                  </div>
                </div>

                {openReminder && (
                  <div
                    className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                      openReminder.state === 'EXPIRED'
                        ? 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30'
                        : openReminder.state === 'EXPIRING_SOON'
                          ? 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30'
                          : 'bg-zinc-900/5 dark:bg-white/5 border-zinc-200/60 dark:border-white/[0.06] text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {openReminder.state === 'EXPIRED' ? '⚠ ' : ''}
                    {openReminder.label}
                    {openReminder.state !== 'EXPIRED' &&
                      ` · ${openReminder.daysRemaining} hari tersisa`}
                  </div>
                )}

                {canEditOpenMember && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleSaveDraft()}
                      disabled={!draftDirty || savingMeta || isSavingMemberLocked}
                      className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] px-5 py-2 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
                    >
                      {savingMeta || isSavingMemberLocked
                        ? 'Menyimpan...'
                        : draftDirty
                          ? 'Simpan Data HR'
                          : 'Tersimpan ✓'}
                    </button>
                  </div>
                )}
              </div>

              {/* Right Column: 4-Item Document Vault */}
              <div className="lg:col-span-7 p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Document Vault
                  </h3>
                  <span className="text-xs font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                    {openDocCount}/4 Lengkap
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-zinc-200/70 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      openDocCount === 4 ? 'bg-[#7CA982]' : 'bg-[#D4B499]'
                    }`}
                    style={{ width: `${(openDocCount / 4) * 100}%` }}
                  />
                </div>

                {uploadError && (
                  <div
                    role="alert"
                    className="flex items-start justify-between gap-2 rounded-xl border border-red-500/45 bg-red-500/12 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300"
                  >
                    <span>{uploadError}</span>
                    <button
                      type="button"
                      onClick={() => setUploadError(null)}
                      aria-label="Tutup pesan error dokumen"
                      className="shrink-0 px-1 opacity-75 hover:opacity-100"
                    >
                      &times;
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {DOC_META.map((meta) => {
                    const docFile = openMember.documentFiles?.[meta.key];
                    const resolvedUrl =
                      docFile?.path &&
                      docFile.bucket &&
                      docFile.bucket !== 'external'
                        ? signedDocUrls[`${docFile.bucket}:${docFile.path}`] ??
                          null
                        : null;
                    return (
                      <DocCard
                        key={meta.key}
                        meta={meta}
                        present={openMember.documents[meta.key]}
                        file={docFile}
                        resolvedPreviewUrl={resolvedUrl}
                        busyState={uploadingMemberSlots[meta.key] ?? null}
                        canEdit={
                          canEditOpenMember &&
                          !savingMeta &&
                          !isSavingMemberLocked
                        }
                        onUpload={(k, f) => void handleUploadDoc(k, f)}
                        onRemove={(k) => void handleRemoveDoc(k)}
                        onMarkPresent={(k) => void handleMarkPresent(k)}
                        onFullscreen={(title, file) =>
                          void handleOpenDocPreview(title, file, 'member')
                        }
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= FULLSCREEN VIEWER ================= */}
      {fullscreen && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-zinc-950/90 backdrop-blur-md"
          onClick={() => setFullscreen(null)}
        >
          <div className="flex items-center justify-between px-6 py-3.5 text-white">
            <span className="text-xs font-medium">
              {fullscreen.title} · {fullscreen.file.fileName}
            </span>
            <div className="flex items-center gap-3">
              <a
                href={fullscreen.file.dataUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="rounded-full border border-white/30 px-3 py-1 text-xs font-medium hover:bg-[#845E7D] hover:text-white transition-colors"
              >
                Buka Tab Baru ↗
              </a>
              <a
                href={fullscreen.file.dataUrl}
                download={fullscreen.file.fileName}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="rounded-full border border-white/30 px-3 py-1 text-xs font-medium hover:bg-[#845E7D] hover:text-white transition-colors"
              >
                Download
              </a>
              <button
                type="button"
                onClick={() => setFullscreen(null)}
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
            {isPdf(fullscreen.file) ? (
              <iframe
                src={fullscreen.file.dataUrl}
                title={fullscreen.title}
                className="h-full w-full max-w-5xl rounded-2xl bg-white dark:bg-[#1C1920]"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={fullscreen.file.dataUrl}
                alt={fullscreen.title}
                className="max-h-full max-w-full rounded-2xl object-contain bg-white"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
