'use client';

import React, { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import type { RumahUsahaUnitId } from '@/lib/auth/session-guard';
import {
  buildSeedStudioProfiles,
  DASHBOARD_MODULE_ROUTES,
  formatEcosystemUnitSummary,
  getDefaultRoutesForTier,
  getViewerDisplayRole,
  getViewerTier,
  isRealAvatarPhotoUrl,
  resolvePersonAvatarUrl,
  STUDIO_ID_TO_SLUG,
  STUDIO_LIST,
  STUDIO_SLUG_LIST,
  STUDIO_SLUG_TO_ID,
  useWorkspaceStore,
  type StudioAdminProfile,
  type StudioId,
  type StudioScopeSlug,
  type StudioUnitType,
  type ViewerProfile,
  type ViewerRole,
  type ViewerTier,
} from '@/lib/workspace-store';
import {
  uploadCompressedWebpToStorage,
  uploadMaintenanceBackgroundToStorage,
} from '@/lib/storage-upload';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';
import {
  fetchAuditLogsFromSupabase,
  type DbAuditLogRow,
} from '@/lib/supabase/live-sync';
import {
  MODULE_VISIBILITY_META,
  type ModuleVisibilityKey,
} from '@/lib/module-visibility';
import {
  DEFAULT_MAINTENANCE_BLUR_PX,
  normalizeMaintenanceBlurPx,
  sanitizeMaintenanceBackgroundGifUrl,
} from '@/lib/maintenance-mode';
import {
  formatPeriodKeyToIndonesianLabel,
  getNextPeriodKey,
  isValidPeriodKey,
  sortPeriodsDescending,
} from '@/lib/period-utils';
import {
  STUDIO_ARCHIVE_ADMIN_NOTICE,
  normalizeStudioStatus,
} from '@/lib/studio-archive-guard';
import { DynamicIslandConfigSync } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { AvatarCropEditor, UserAvatar } from '@/components/user-avatar';
import { sanitizeCoordinatorDisplayName } from '@/lib/overview-sync-utils';

function canonicalizeAssignedAccountIds(
  rawAssigned: readonly string[],
  studioAccounts: ReadonlyArray<{ id: string; name: string }>
): string[] {
  const out: string[] = [];
  const seenLow = new Set<string>();
  for (const raw of rawAssigned) {
    const clean = String(raw ?? '').trim();
    if (!clean) continue;
    const cleanLow = clean.toLowerCase();
    const matched = studioAccounts.find(
      (acc) =>
        acc.id.trim().toLowerCase() === cleanLow ||
        acc.name.trim().toLowerCase() === cleanLow
    );
    const canonical = matched ? matched.id : clean;
    const canonicalLow = canonical.trim().toLowerCase();
    if (!seenLow.has(canonicalLow)) {
      seenLow.add(canonicalLow);
      out.push(canonical);
    }
  }
  return out;
}

type AdminTab = 'users' | 'studios' | 'datalog' | 'periods' | 'visibility';

type TierRolePresetKey =
  | 'tier1_super'
  | 'tier2_kru'
  | 'tier3_koor'
  | 'tier3_secondline'
  | 'tier4_admin'
  | 'talent_produksi';

interface TierRoleOption {
  key: TierRolePresetKey;
  label: string;
  tier: ViewerTier;
  role: ViewerRole;
  description: string;
}

const TIER_ROLE_OPTIONS: readonly TierRoleOption[] = [
  {
    key: 'tier1_super',
    label: 'Tier 1 — Super Admin (Full Global Access)',
    tier: 1,
    role: 'Super Admin',
    description: 'Akses penuh seluruh 4 unit Santer Workspace, Overview, Leaderboard, Rumah Tangga, Reports & Super Admin.',
  },
  {
    key: 'tier2_kru',
    label: 'Tier 2 — Kepala Unit (Multi-Unit Scope, Ops + Finance non-RT)',
    tier: 2,
    role: 'Kepala Unit',
    description: 'Multi-unit scope (pilih beberapa studio/project) untuk Operations & Finance non-Rumah Tangga.',
  },
  {
    key: 'tier3_koor',
    label: 'Tier 3 — Koordinator (Single Studio Scope, Ops + Finance non-RT)',
    tier: 3,
    role: 'Koordinator',
    description: 'Terkunci 1 studio dengan akses penuh Operations & Finance (kecuali Rumah Tangga).',
  },
  {
    key: 'tier3_secondline',
    label: 'Tier 3 — Secondline (Single Studio Scope, Ops + Finance non-RT)',
    tier: 3,
    role: 'Secondline',
    description: 'Terkunci 1 studio sebagai wakil koordinator untuk Operations & Finance non-Rumah Tangga.',
  },
  {
    key: 'tier4_admin',
    label: 'Tier 4 — Admin (Single Studio, 4 Menu + Strict Account Isolation)',
    tier: 4,
    role: 'Admin',
    description: 'Terkunci 1 studio, 4 menu inti (Daily, Weekly, Renstra, Manifest) + isolasi akun marketplace.',
  },
  {
    key: 'talent_produksi',
    label: 'Talent / Produksi (Single Studio, Operasional Terbatas)',
    tier: 4,
    role: 'Talent',
    description: 'Akses produksi & operasional terbatas pada 1 studio yang ditugaskan.',
  },
] as const;

const MARKET_TAG_OPTIONS = ['VGen', 'Fiverr', 'Etsy', 'Ko-fi', 'LTK', 'PayPal', 'Stripe'] as const;

const DISPLAY_ROLE_PRESETS = [
  'Super Admin',
  'Owner',
  'Manajemen',
  'Finance',
  'Kepala Unit',
  'Koordinator',
  'Secondline',
  'Admin',
  'Talent',
] as const;

const ROLE_BADGE_STYLES: Record<ViewerRole, string> = {
  'Super Admin':
    'bg-[#845E7D] text-white border-transparent dark:bg-[#8E6889] dark:text-white',
  Owner:
    'bg-[#5E9E7E]/15 text-[#4E7A56] border-[#7CA982]/35 dark:text-[#7CA982]',
  Manajemen:
    'bg-[#845E7D]/15 text-[#7E5A79] border-[#845E7D]/30 dark:text-[#C8A2C0]',
  Finance:
    'bg-[#5E9E7E]/15 text-[#4E7A56] border-[#7CA982]/30 dark:text-[#7CA982]',
  'Kepala Unit':
    'bg-[#D4B499]/20 text-[#8A6544] border-[#D4B499]/35 dark:text-[#D4B499]',
  Koordinator:
    'bg-zinc-900/10 text-zinc-800 border-zinc-200/80 dark:bg-white/10 dark:text-zinc-100 dark:border-white/10',
  Admin:
    'bg-zinc-100 text-zinc-700 border-zinc-200/80 dark:bg-white/[0.06] dark:text-zinc-300 dark:border-white/10',
  Secondline:
    'bg-teal-500/15 text-teal-700 border-teal-500/30 dark:text-teal-300',
  Talent:
    'bg-sky-500/15 text-sky-700 border-sky-500/30 dark:text-sky-300',
};

function getDisplayRoleBadgeStyle(displayRole: string, fallbackRole: ViewerRole): string {
  const trimmed = displayRole.trim();
  if (trimmed in ROLE_BADGE_STYLES) {
    return ROLE_BADGE_STYLES[trimmed as ViewerRole];
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('super admin')) return ROLE_BADGE_STYLES['Super Admin'];
  if (lower.includes('owner')) return ROLE_BADGE_STYLES.Owner;
  if (lower.includes('kepala unit')) return ROLE_BADGE_STYLES['Kepala Unit'];
  if (lower.includes('manajemen')) return ROLE_BADGE_STYLES.Manajemen;
  if (lower.includes('finance')) return ROLE_BADGE_STYLES.Finance;
  if (lower.includes('koordinator')) return ROLE_BADGE_STYLES.Koordinator;
  if (lower.includes('secondline')) return ROLE_BADGE_STYLES.Secondline;
  return ROLE_BADGE_STYLES[fallbackRole] ?? ROLE_BADGE_STYLES.Admin;
}

const INPUT_CLASS =
  'w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-[#161419] px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 transition-colors focus:border-[#845E7D] dark:focus:border-[#C99EC2] focus:outline-none';

interface ToastMessage {
  id: string;
  text: string;
  tone: 'emerald' | 'rose';
}

function inferTierPresetKey(user: ViewerProfile): TierRolePresetKey {
  const tier = getViewerTier(user);
  if (tier === 1) return 'tier1_super';
  if (tier === 2) return 'tier2_kru';
  if (tier === 3) {
    return user.role === 'Secondline' ? 'tier3_secondline' : 'tier3_koor';
  }
  if (user.role === 'Talent') return 'talent_produksi';
  return 'tier4_admin';
}

function tierBadgeLabel(tier: ViewerTier, role: ViewerRole): string {
  if (tier === 1) return 'Tier 1 · Super';
  if (tier === 2) return 'Tier 2 · KRU';
  if (tier === 3) return 'Tier 3 · Studio Lead';
  if (role === 'Talent') return 'Talent';
  return 'Tier 4 · Admin';
}

const RUMAH_TANGGA_OPTIONS: ReadonlyArray<{
  id: RumahUsahaUnitId;
  label: string;
}> = [
  { id: 'santer', label: 'Financial Rumah Tangga' },
] as const;

export default function SuperAdminPage() {
  const {
    store,
    viewerProfiles,
    isTier1Super,
    monthlyPeriods,
    activePeriodKey,
    moduleVisibility,
    moduleVisibilityMigrationPending,
    maintenanceMode,
    ensureAdminUsersLoaded,
    lockOrUnlockPeriod,
    createOrOpenPeriod,
    deleteMonthlyPeriod,
    updateModuleVisibility,
    updateMaintenanceMode,
    startPovPreview,
    updateStudioProfile,
    addStudioProfile,
    updateUserRoleAndAccess,
    createManagedUser,
    updatePersonAvatar,
  } = useWorkspaceStore();

  useEffect(() => {
    void ensureAdminUsersLoaded();
  }, [ensureAdminUsersLoaded]);

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [userSearch, setUserSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | '1' | '2' | '3' | '4'>('ALL');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Datalog & Audit Trail states (Tab 3)
  const [auditLogs, setAuditLogs] = useState<DbAuditLogRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditPeriodFilter, setAuditPeriodFilter] = useState('ALL');
  const [auditTableFilter, setAuditTableFilter] = useState('ALL');
  const [auditUserFilter, setAuditUserFilter] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);

  // Tutup Buku / Period Management state (Tab 4)
  const [lockingPeriodKey, setLockingPeriodKey] = useState<string | null>(null);
  const [newOpenPeriodKey, setNewOpenPeriodKey] = useState('');
  const [newOpenPeriodFxRate, setNewOpenPeriodFxRate] = useState<number>(17000);
  const [creatingNewPeriod, setCreatingNewPeriod] = useState(false);
  const [deletingPeriodKey, setDeletingPeriodKey] = useState<string | null>(null);
  const [deletePeriodModal, setDeletePeriodModal] = useState<{
    periodKey: string;
    label: string;
    requiresForce: boolean;
    totalRows: number;
    breakdown: Record<string, number>;
    error: string | null;
  } | null>(null);

  // Mode Maintenance (Pause Website) state (Tab 5)
  const [maintTitle, setMaintTitle] = useState(maintenanceMode.title);
  const [maintMessage, setMaintMessage] = useState(maintenanceMode.message);
  const [maintEstimatedEnd, setMaintEstimatedEnd] = useState(
    maintenanceMode.estimatedEnd
  );
  const [maintBgGifUrl, setMaintBgGifUrl] = useState(
    maintenanceMode.backgroundGifUrl ?? ''
  );
  const [maintBgBlurPx, setMaintBgBlurPx] = useState<number>(
    normalizeMaintenanceBlurPx(maintenanceMode.backgroundBlurPx)
  );
  const [maintPreviewFailed, setMaintPreviewFailed] = useState(false);
  const [uploadingMaintGif, setUploadingMaintGif] = useState(false);
  const [savingMaintenance, setSavingMaintenance] = useState(false);
  const [confirmMaintenanceOnOpen, setConfirmMaintenanceOnOpen] =
    useState(false);

  useEffect(() => {
    setMaintTitle(maintenanceMode.title);
    setMaintMessage(maintenanceMode.message);
    setMaintEstimatedEnd(maintenanceMode.estimatedEnd);
    setMaintBgGifUrl(maintenanceMode.backgroundGifUrl ?? '');
    setMaintBgBlurPx(
      normalizeMaintenanceBlurPx(
        maintenanceMode.backgroundBlurPx ?? DEFAULT_MAINTENANCE_BLUR_PX
      )
    );
    setMaintPreviewFailed(false);
  }, [
    maintenanceMode.title,
    maintenanceMode.message,
    maintenanceMode.estimatedEnd,
    maintenanceMode.backgroundGifUrl,
    maintenanceMode.backgroundBlurPx,
  ]);

  // Module Visibility state (Tab 5)
  const [togglingModuleKey, setTogglingModuleKey] =
    useState<ModuleVisibilityKey | null>(null);
  const { isBusy: isLockingPeriodBusy, runLocked: runLockPeriodLocked } =
    useSubmitLock();
  const { isBusy: isSavingAdminForm, runLocked: runAdminSaveLocked } =
    useSubmitLock();
  const { isBusy: isUploadingLogoLocked, runLocked: runLogoUploadLocked } =
    useSubmitLock();
  const { isBusy: isMutatingPeriodBusy, runLocked: runPeriodMutationLocked } =
    useSubmitLock();
  const { isBusy: isRevokingSessionBusy, runLocked: runRevokeSessionLocked } =
    useSubmitLock();
  const { isBusy: isSavingMaintBusy, runLocked: runMaintSaveLocked } =
    useSubmitLock();
  const [uploadingStudioLogo, setUploadingStudioLogo] = useState(false);

  // Quick Grant New User Form states
  const [showGrantForm, setShowGrantForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newPresetKey, setNewPresetKey] = useState<TierRolePresetKey>('tier3_koor');
  const [newStudioSlug, setNewStudioSlug] = useState<StudioScopeSlug>('synestra');
  const [formError, setFormError] = useState<string | null>(null);

  // ================= TASK 3: EDIT USER ROLE & ACCESS MODAL =================
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [revokingUserId, setRevokingUserId] = useState<string | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserTitle, setEditUserTitle] = useState('');
  const [editUserStatus, setEditUserStatus] = useState<'Active' | 'Inactive'>('Active');
  const [editUserPresetKey, setEditUserPresetKey] = useState<TierRolePresetKey>('tier3_koor');
  const [editUserStudios, setEditUserStudios] = useState<StudioScopeSlug[]>(['synestra']);
  const [editUserFinanceStudios, setEditUserFinanceStudios] = useState<StudioScopeSlug[]>([]);
  const [editUserHouseholdAccess, setEditUserHouseholdAccess] = useState<RumahUsahaUnitId[]>([]);
  const [editUserAccounts, setEditUserAccounts] = useState<string[]>([]);
  const [editUserRoutes, setEditUserRoutes] = useState<string[]>([]);
  const [editRoutesCustomized, setEditRoutesCustomized] = useState(false);
  const [editUserAvatarUrl, setEditUserAvatarUrl] = useState<string | null>(null);
  const [pendingUserAvatarRawUrl, setPendingUserAvatarRawUrl] = useState<string | null>(null);

  // ================= TASK 2: ADMINISTRASI STUDIO MODAL =================
  const [editingStudioId, setEditingStudioId] = useState<string | null>(null);
  const [studioName, setStudioName] = useState('');
  const [studioType, setStudioType] = useState<StudioUnitType>('studio');
  const [studioCoordinator, setStudioCoordinator] = useState('');
  const [studioNiche, setStudioNiche] = useState('');
  const [studioMarkets, setStudioMarkets] = useState<string[]>([]);
  const [studioStatus, setStudioStatus] = useState<'Aktif' | 'Arsip'>('Aktif');
  const [studioLogoUrl, setStudioLogoUrl] = useState('');
  const [isAddStudioModalOpen, setIsAddStudioModalOpen] = useState(false);
  const [showCoordPicker, setShowCoordPicker] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadAuditLogs = React.useCallback(async () => {
    setAuditLoading(true);
    try {
      const rows = await fetchAuditLogsFromSupabase({
        periodKey: auditPeriodFilter,
        tableName: auditTableFilter,
        userEmail: auditUserFilter,
        limit: 150,
      });
      setAuditLogs(rows);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal memuat audit logs.',
        'rose'
      );
    } finally {
      setAuditLoading(false);
    }
  }, [auditPeriodFilter, auditTableFilter, auditUserFilter]);

  useEffect(() => {
    if (activeTab === 'datalog') {
      void loadAuditLogs();
    }
  }, [activeTab, loadAuditLogs]);

  const sortedMonthlyPeriods = useMemo(
    () => sortPeriodsDescending(monthlyPeriods),
    [monthlyPeriods]
  );

  const suggestedNextPeriodKey = useMemo(() => {
    const newest = sortedMonthlyPeriods[0]?.period_key ?? '2026-11';
    return getNextPeriodKey(newest);
  }, [sortedMonthlyPeriods]);

  const hiddenModuleCount = useMemo(
    () =>
      MODULE_VISIBILITY_META.filter((m) => moduleVisibility[m.key] === false)
        .length,
    [moduleVisibility]
  );

  async function handleCreateNewPeriod(explicitKey?: string) {
    if (!isTier1Super) {
      showToast('Hanya Tier 1 Super Admin yang dapat membuka bulan baru.', 'rose');
      return;
    }
    const targetKey = (explicitKey || newOpenPeriodKey || suggestedNextPeriodKey).trim();
    if (!isValidPeriodKey(targetKey)) {
      showToast('Format periode harus YYYY-MM (contoh: 2026-12).', 'rose');
      return;
    }
    await runPeriodMutationLocked(async () => {
      setCreatingNewPeriod(true);
      try {
        const created = await createOrOpenPeriod({
          periodKey: targetKey,
          fxRate: newOpenPeriodFxRate || 17000,
          switchToNew: false,
        });
        setNewOpenPeriodKey('');
        showToast(
          `Periode ${created.label} (${created.period_key}) berhasil dibuka (status OPEN).`,
          'emerald'
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Gagal membuka bulan baru.',
          'rose'
        );
      } finally {
        setCreatingNewPeriod(false);
      }
    });
  }

  async function handleToggleModuleVisibility(
    key: ModuleVisibilityKey,
    nextEnabled: boolean
  ) {
    if (!isTier1Super) {
      showToast('Hanya Tier 1 Super Admin yang dapat mengubah visibilitas modul.', 'rose');
      return;
    }
    setTogglingModuleKey(key);
    try {
      const res = await updateModuleVisibility({ [key]: nextEnabled });
      const meta = MODULE_VISIBILITY_META.find((m) => m.key === key);
      const label = meta?.label ?? key;
      showToast(
        res.migrationPending
          ? `${label} ${nextEnabled ? 'diaktifkan' : 'disembunyikan'} sementara di sesi ini. Jalankan migrasi 20261127_app_settings_module_visibility.sql agar permanen.`
          : `${label} sekarang ${nextEnabled ? 'AKTIF (ditampilkan)' : 'NONAKTIF (disembunyikan)'} untuk seluruh user.`,
        'emerald'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menyimpan visibilitas modul.',
        'rose'
      );
    } finally {
      setTogglingModuleKey(null);
    }
  }

  async function handleTogglePeriodLock(
    periodKey: string,
    targetStatus: 'OPEN' | 'LOCKED'
  ) {
    if (!isTier1Super) {
      showToast('Hanya Tier 1 Super Access yang dapat melakukan Tutup Buku.', 'rose');
      return;
    }
    await runLockPeriodLocked(async () => {
      setLockingPeriodKey(periodKey);
      try {
        await lockOrUnlockPeriod(periodKey, targetStatus);
        showToast(
          targetStatus === 'LOCKED'
            ? `Periode ${periodKey} berhasil di-LOCK (Tutup Buku) & snapshot tersimpan ke monthly_snapshots.`
            : `Periode ${periodKey} dibuka kembali ke status OPEN (auto-lock override aktif).`,
          'emerald'
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Gagal mengubah status periode.',
          'rose'
        );
      } finally {
        setLockingPeriodKey(null);
      }
    });
  }

  async function handleConfirmDeletePeriod(force = false) {
    if (!isTier1Super || !deletePeriodModal) return;
    const { periodKey, label } = deletePeriodModal;
    await runPeriodMutationLocked(async () => {
      setDeletingPeriodKey(periodKey);
      try {
        const res = await deleteMonthlyPeriod(periodKey, { force });
        if (!res.ok && res.requiresForce) {
          setDeletePeriodModal({
            periodKey,
            label,
            requiresForce: true,
            totalRows: res.totalRows,
            breakdown: res.breakdown,
            error: res.error,
          });
          return;
        }
        if (res.ok) {
          setDeletePeriodModal(null);
          showToast(
            res.deletedRowsCount > 0
              ? `Periode ${label} (${periodKey}) beserta ${res.deletedRowsCount} baris data berhasil dihapus permanen.`
              : `Periode ${label} (${periodKey}) berhasil dihapus.`,
            'emerald'
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Gagal menghapus periode bulanan.',
          'rose'
        );
      } finally {
        setDeletingPeriodKey(null);
      }
    });
  }

  async function handleMaintenanceGifFileChange(
    e: ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.gif$/i.test(file.name)) {
      showToast('Pilih file GIF atau gambar yang valid.', 'rose');
      return;
    }

    setUploadingMaintGif(true);
    try {
      const uploaded = await uploadMaintenanceBackgroundToStorage(file);
      setMaintBgGifUrl(uploaded.url);
      setMaintPreviewFailed(false);
      showToast(
        `GIF "${file.name}" berhasil diunggah ke Supabase Storage. Klik "Simpan Pengaturan Maintenance" untuk menerapkan.`,
        'emerald'
      );
      return;
    } catch (storageErr) {
      // Fallback to inline Base64 ONLY for lightweight files (<= 2 MB) so PATCH JSON never fails silently
      const maxBase64FallbackBytes = 2 * 1024 * 1024;
      if (file.size > maxBase64FallbackBytes) {
        const mb = (file.size / (1024 * 1024)).toFixed(1);
        showToast(
          `${storageErr instanceof Error ? storageErr.message : 'Upload Storage gagal.'} File ${mb} MB terlalu besar (> 2 MB) untuk fallback Base64 — perkecil GIF atau letakkan di public/maintenance-bg.gif.`,
          'rose'
        );
        return;
      }

      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });

      if (!dataUrl) {
        showToast('Gagal membaca file GIF.', 'rose');
        return;
      }
      setMaintBgGifUrl(dataUrl);
      setMaintPreviewFailed(false);
      showToast(
        `Background "${file.name}" siap diterapkan (fallback inline). Klik "Simpan Pengaturan Maintenance" untuk menyimpan.`,
        'emerald'
      );
    } finally {
      setUploadingMaintGif(false);
    }
  }

  async function handleCommitMaintenanceUpdate(patch: {
    enabled?: boolean;
    title?: string;
    message?: string;
    estimatedEnd?: string;
    backgroundGifUrl?: string;
    backgroundBlurPx?: number;
  }) {
    if (!isTier1Super) {
      showToast(
        'Hanya Tier 1 Super Admin yang dapat mengatur Maintenance Mode.',
        'rose'
      );
      return;
    }
    await runMaintSaveLocked(async () => {
      setSavingMaintenance(true);
      try {
        const res = await updateMaintenanceMode(patch);
        setConfirmMaintenanceOnOpen(false);
        if (patch.enabled === true) {
          showToast(
            'Maintenance Mode AKTIF — Seluruh akses Tier 2–4 sekarang dibekukan sementara.',
            'emerald'
          );
        } else if (patch.enabled === false) {
          showToast(
            'Maintenance Mode DIMATIKAN — Seluruh pengguna kembali dapat mengakses dashboard.',
            'emerald'
          );
        } else {
          showToast(
            `Pesan Maintenance berhasil disimpan (${res.maintenance.enabled ? 'Aktif' : 'Nonaktif'}).`,
            'emerald'
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan pengaturan Maintenance Mode.',
          'rose'
        );
      } finally {
        setSavingMaintenance(false);
      }
    });
  }

  function showToast(text: string, tone: 'emerald' | 'rose' = 'emerald') {
    setToast({ id: `${Date.now()}`, text, tone });
  }

  // Merge all studio profiles (11 Studios + 1 Project Graviora + any custom added)
  const studioProfilesList = useMemo<StudioAdminProfile[]>(() => {
    const map = store.studioProfiles ?? buildSeedStudioProfiles();
    const coreList: StudioAdminProfile[] = STUDIO_LIST.map((stId) => {
      const p = map[stId];
      if (p) return p;
      return buildSeedStudioProfiles()[stId];
    });
    const customList = Object.values(map).filter(
      (p) => !STUDIO_LIST.includes(p.id as StudioId)
    );
    return [...coreList, ...customList];
  }, [store.studioProfiles]);

  const activeUsersCount = useMemo(
    () => viewerProfiles.filter((u) => (u.status ?? 'Active') === 'Active').length,
    [viewerProfiles]
  );
  const inactiveUsersCount = viewerProfiles.length - activeUsersCount;

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return viewerProfiles.filter((user) => {
      const tier = getViewerTier(user);
      if (tierFilter !== 'ALL' && String(tier) !== tierFilter) return false;
      if (!q) return true;
      const scopesText = [
        ...(user.allowedStudios ?? []),
        ...(user.financeStudios ?? []),
      ]
        .map((s) => STUDIO_SLUG_TO_ID[s] ?? s)
        .join(' ')
        .toLowerCase();
      return (
        user.name.toLowerCase().includes(q) ||
        (user.email ?? '').toLowerCase().includes(q) ||
        (user.title ?? '').toLowerCase().includes(q) ||
        user.role.toLowerCase().includes(q) ||
        scopesText.includes(q)
      );
    });
  }, [viewerProfiles, userSearch, tierFilter]);

  const activeTierOption = useMemo(
    () =>
      TIER_ROLE_OPTIONS.find((o) => o.key === editUserPresetKey) ??
      TIER_ROLE_OPTIONS[2],
    [editUserPresetKey]
  );

  // Marketplace accounts available in the single assigned studio (for Tier 4 Admin account checklist)
  const editStudioAccounts = useMemo(() => {
    const primarySlug = editUserStudios[0];
    if (!primarySlug) return [];
    const stId = STUDIO_SLUG_TO_ID[primarySlug];
    if (!stId) return [];
    return store.records[store.activeMonth]?.[stId]?.accounts ?? [];
  }, [editUserStudios, store.records, store.activeMonth]);

  // Open Edit Role & Akses Modal for an existing user
  function openEditUserModal(user: ViewerProfile) {
    const presetKey = inferTierPresetKey(user);
    const tier = getViewerTier(user);
    const currentScopes = (user.allowedStudios ?? []).filter(
      (s): s is StudioScopeSlug => Boolean(STUDIO_SLUG_TO_ID[s])
    );

    // Pull existing assignedAccounts from viewer or matching studioAdmins record
    const matchedDynAdmin = (store.studioAdmins ?? []).find(
      (a) =>
        a.id === user.id ||
        (user.email && a.email.toLowerCase() === user.email.toLowerCase())
    );
    const existingAssignedRaw = Array.from(
      new Set([
        ...(user.assignedAccounts ?? []),
        ...(matchedDynAdmin?.assignedAccounts ?? []),
      ])
    );
    const primarySlug = currentScopes[0];
    const primaryStudioId = primarySlug ? STUDIO_SLUG_TO_ID[primarySlug] : undefined;
    const primaryAccounts = primaryStudioId
      ? (store.records[store.activeMonth]?.[primaryStudioId]?.accounts ?? [])
      : [];
    const existingAssigned = canonicalizeAssignedAccountIds(
      existingAssignedRaw,
      primaryAccounts
    );

    setEditingUserId(user.id);
    setEditUserName(user.name);
    setEditUserEmail(user.email ?? '');
    setEditUserTitle(getViewerDisplayRole(user));
    setEditUserStatus(user.status ?? 'Active');
    setEditUserPresetKey(presetKey);
    // Preserve [] cleanly for Dedicated Finance PICs (studio_ids = [])
    setEditUserStudios(tier === 1 ? [...STUDIO_SLUG_LIST] : currentScopes);
    setEditUserFinanceStudios(user.financeStudios ?? []);
    setEditUserHouseholdAccess(
      tier === 1
        ? ['santer']
        : [...(user.householdAccess ?? [])]
    );
    setEditUserAccounts(existingAssigned);
    setEditUserAvatarUrl(
      (isRealAvatarPhotoUrl(user.avatarUrl) ? user.avatarUrl : undefined) ??
        resolvePersonAvatarUrl(
          store,
          {
            id: user.id,
            email: user.email,
            name: user.name,
          },
          viewerProfiles
        ) ??
        null
    );
    setPendingUserAvatarRawUrl(null);

    if (user.allowedRoutesOverride && user.allowedRoutesOverride.length > 0) {
      setEditUserRoutes(user.allowedRoutesOverride);
      setEditRoutesCustomized(true);
    } else {
      setEditUserRoutes(getDefaultRoutesForTier(tier));
      setEditRoutesCustomized(false);
    }
  }

  function handleTierPresetSelect(nextKey: TierRolePresetKey) {
    setEditUserPresetKey(nextKey);
    const opt = TIER_ROLE_OPTIONS.find((o) => o.key === nextKey);
    if (!opt) return;
    // Automatically pre-fill allowed menus for the newly selected Tier
    setEditUserRoutes(getDefaultRoutesForTier(opt.tier));
    setEditRoutesCustomized(false);

    if (opt.tier === 1) {
      setEditUserStudios([...STUDIO_SLUG_LIST]);
      setEditUserHouseholdAccess(['santer']);
    } else if (opt.tier === 2) {
      setEditUserStudios((prev) =>
        prev.length >= 2 && prev.length < STUDIO_SLUG_LIST.length
          ? prev
          : ['synestra', 'imajiro']
      );
    } else {
      setEditUserStudios((prev) =>
        prev.length < STUDIO_SLUG_LIST.length
          ? prev
          : prev[0]
            ? [prev[0]]
            : []
      );
    }
  }

  function setPrimaryEditUserStudio(nextPrimary: StudioScopeSlug | '') {
    if (!nextPrimary) {
      setEditUserStudios([]);
      return;
    }
    setEditUserStudios((prev) => {
      const companions = prev.slice(1).filter((s) => s !== nextPrimary);
      return [nextPrimary, ...companions];
    });
  }

  function toggleCompanionEditUserStudio(slug: StudioScopeSlug) {
    setEditUserStudios((prev) => {
      const primary = prev[0];
      if (!primary || slug === primary) return prev;
      const companions = prev.slice(1);
      const nextCompanions = companions.includes(slug)
        ? companions.filter((s) => s !== slug)
        : [...companions, slug];
      return [primary, ...nextCompanions];
    });
  }

  function toggleEditUserFinanceStudio(slug: StudioScopeSlug) {
    setEditUserFinanceStudios((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  }

  function toggleEditUserHouseholdUnit(unit: RumahUsahaUnitId) {
    setEditUserHouseholdAccess((prev) =>
      prev.includes(unit) ? prev.filter((u) => u !== unit) : [...prev, unit]
    );
  }

  function toggleEditUserAccount(accountId: string, accountName?: string) {
    const idLow = accountId.trim().toLowerCase();
    const nameLow = (accountName ?? '').trim().toLowerCase();
    setEditUserAccounts((prev) => {
      const isSelected = prev.some((entry) => {
        const entryLow = entry.trim().toLowerCase();
        return entryLow === idLow || (Boolean(nameLow) && entryLow === nameLow);
      });
      if (isSelected) {
        return prev.filter((entry) => {
          const entryLow = entry.trim().toLowerCase();
          return (
            entryLow !== idLow && (!nameLow || entryLow !== nameLow)
          );
        });
      }
      return [...prev, accountId.trim()];
    });
  }

  function toggleEditUserRoute(href: string) {
    setEditRoutesCustomized(true);
    setEditUserRoutes((prev) =>
      prev.includes(href) ? prev.filter((r) => r !== href) : [...prev, href]
    );
  }

  async function handleUserAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingUserId) return;
    if (!file.type.startsWith('image/')) {
      showToast('File foto harus berupa gambar (JPG / PNG / WEBP).', 'rose');
      return;
    }
    try {
      const objectUrl = URL.createObjectURL(file);
      setPendingUserAvatarRawUrl(objectUrl);
    } catch {
      showToast('Gagal membaca file foto profil.', 'rose');
    }
  }

  function handleSaveCroppedUserAvatar(compressed: string) {
    if (!editingUserId) return;
    setEditUserAvatarUrl(compressed);
    setPendingUserAvatarRawUrl(null);
    updatePersonAvatar(
      {
        id: editingUserId,
        email: editUserEmail,
        name: editUserName,
      },
      compressed
    );
    showToast(
      `Foto profil ${editUserName} (512×512 HD) berhasil diperbarui & tersinkron ke HR Database.`,
      'emerald'
    );
  }

  function handleUserAvatarRemove() {
    if (!editingUserId) return;
    setEditUserAvatarUrl(null);
    setPendingUserAvatarRawUrl(null);
    updatePersonAvatar(
      {
        id: editingUserId,
        email: editUserEmail,
        name: editUserName,
      },
      null
    );
    showToast(`Foto profil ${editUserName} dihapus.`, 'rose');
  }

  function handleSaveUserAccess(e: FormEvent) {
    e.preventDefault();
    if (!editingUserId) return;
    const prevUser = viewerProfiles.find((u) => u.id === editingUserId);
    const prevStatus: 'Active' | 'Inactive' = prevUser?.status ?? 'Active';
    void runAdminSaveLocked(
      async () => {
        const opt = activeTierOption;
        const finalStudios: StudioScopeSlug[] =
          opt.tier === 1
            ? [...STUDIO_SLUG_LIST]
            : Array.from(new Set(editUserStudios));
        const finalHouseholdAccess: RumahUsahaUnitId[] =
          opt.tier === 1
            ? ['santer']
            : editUserHouseholdAccess;

        const defaultForTier = getDefaultRoutesForTier(opt.tier);
        const isSameAsDefault =
          !editRoutesCustomized ||
          (editUserRoutes.length === defaultForTier.length &&
            defaultForTier.every((r) => editUserRoutes.includes(r)));

        const cleanDisplayRole = editUserTitle.trim() || opt.role;
        const resolvedBaseRole: ViewerRole =
          cleanDisplayRole in ROLE_BADGE_STYLES
            ? (cleanDisplayRole as ViewerRole)
            : opt.role;

        updateUserRoleAndAccess(editingUserId, {
          name: editUserName.trim() || 'User',
          email: editUserEmail.trim().toLowerCase(),
          displayRole: cleanDisplayRole,
          title: cleanDisplayRole,
          status: editUserStatus,
          role: resolvedBaseRole,
          roles: [resolvedBaseRole],
          isCustomTier: opt.tier,
          allowedStudios: finalStudios,
          financeStudios: opt.tier === 1 ? [] : editUserFinanceStudios,
          householdAccess: finalHouseholdAccess,
          assignedAccounts:
            opt.tier === 4 && finalStudios.length > 0
              ? canonicalizeAssignedAccountIds(editUserAccounts, editStudioAccounts)
              : [],
          allowedRoutesOverride: isSameAsDefault ? undefined : editUserRoutes,
        });

        if (editUserStatus === 'Inactive') {
          try {
            const res = await fetch('/api/admin/revoke-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                targetUserId: editingUserId,
                targetEmail: editUserEmail.trim().toLowerCase(),
                deactivate: true,
              }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
            };
            if (!res.ok || !data.ok) {
              throw new Error(
                data.error ||
                  `Gagal mencabut sesi & menonaktifkan akun ${editUserName.trim()} (${res.status}).`
              );
            }
          } catch (err) {
            updateUserRoleAndAccess(editingUserId, { status: prevStatus });
            setEditUserStatus(prevStatus);
            showToast(
              err instanceof Error
                ? err.message
                : 'Gagal menonaktifkan akun di server — status dikembalikan.',
              'rose'
            );
            return;
          }
        }

        showToast(
          `Role & akses ${editUserName.trim()} berhasil diperbarui (${cleanDisplayRole} · Tier ${opt.tier}).`,
          'emerald'
        );
        setEditingUserId(null);
      },
      { minLockMs: 250 }
    );
  }

  async function handleRevokeUserSession(
    target: { id: string; name: string; email?: string },
    deactivate: boolean
  ) {
    await runRevokeSessionLocked(async () => {
      setRevokingUserId(target.id);
      try {
        const res = await fetch('/api/admin/revoke-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUserId: target.id,
            targetEmail: target.email?.trim().toLowerCase(),
            deactivate,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          showToast(
            data.error ||
              `Gagal ${deactivate ? 'menonaktifkan' : 'mencabut sesi'} ${target.name}.`,
            'rose'
          );
          return;
        }

        if (deactivate) {
          updateUserRoleAndAccess(target.id, { status: 'Inactive' });
          if (editingUserId === target.id) {
            setEditUserStatus('Inactive');
          }
        }

        showToast(
          deactivate
            ? `Akun ${target.name} dinonaktifkan & seluruh sesi aktif dicabut.`
            : `Seluruh sesi aktif ${target.name} berhasil dicabut dari semua perangkat.`,
          deactivate ? 'rose' : 'emerald'
        );
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Gagal menghubungi server untuk mencabut sesi.',
          'rose'
        );
      } finally {
        setRevokingUserId(null);
      }
    });
  }

  function handleGrantNewUser(e: FormEvent) {
    e.preventDefault();
    const cleanName = newName.trim();
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanName) {
      setFormError('Nama lengkap wajib diisi.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Masukkan email yang valid (contoh: nama@gmail.com).');
      return;
    }
    void runAdminSaveLocked(
      () => {
        const opt =
          TIER_ROLE_OPTIONS.find((o) => o.key === newPresetKey) ??
          TIER_ROLE_OPTIONS[2];
        const studios: StudioScopeSlug[] =
          opt.tier === 1 ? [...STUDIO_SLUG_LIST] : [newStudioSlug];

        createManagedUser({
          name: cleanName,
          email: cleanEmail,
          title: newTitle.trim() || opt.role,
          role: opt.role,
          roles: [opt.role],
          isCustomTier: opt.tier,
          allowedStudios: studios,
        });

        setFormError(null);
        setNewName('');
        setNewEmail('');
        setNewTitle('');
        setShowGrantForm(false);
        showToast(`User baru ${cleanName} (${opt.role}) berhasil ditambahkan.`, 'emerald');
      },
      { minLockMs: 250 }
    );
  }

  // ================= TASK 2: STUDIO ADMIN HANDLERS =================
  const coordinatorCandidates = useMemo(() => {
    const byKey = new Map<
      string,
      { name: string; role: string; studioLabel: string }
    >();
    for (const u of viewerProfiles) {
      if ((u.status ?? 'Active') === 'Inactive') continue;
      const cleanName = sanitizeCoordinatorDisplayName(u.name);
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (byKey.has(key)) continue;
      const studioLabel = (u.allowedStudios ?? [])
        .map((s) => STUDIO_SLUG_TO_ID[s] ?? s)
        .slice(0, 2)
        .join(', ');
      byKey.set(key, {
        name: cleanName,
        role: getViewerDisplayRole(u),
        studioLabel,
      });
    }
    for (const hr of store.hrMembers ?? []) {
      const cleanName = sanitizeCoordinatorDisplayName(hr.name);
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (byKey.has(key)) continue;
      byKey.set(key, {
        name: cleanName,
        role: hr.role || 'Member',
        studioLabel: hr.studioId,
      });
    }
    const query = studioCoordinator.trim().toLowerCase();
    const editingTarget = (editingStudioId ?? '').trim().toLowerCase();
    return Array.from(byKey.values())
      .filter(
        (c) =>
          !query ||
          c.name.toLowerCase().includes(query) ||
          c.role.toLowerCase().includes(query) ||
          c.studioLabel.toLowerCase().includes(query)
      )
      .sort((a, b) => {
        const aMatch =
          editingTarget && a.studioLabel.toLowerCase().includes(editingTarget)
            ? 0
            : 1;
        const bMatch =
          editingTarget && b.studioLabel.toLowerCase().includes(editingTarget)
            ? 0
            : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        return a.name.localeCompare(b.name);
      });
  }, [viewerProfiles, store.hrMembers, studioCoordinator, editingStudioId]);

  function openEditStudioModal(studio: StudioAdminProfile) {
    setEditingStudioId(studio.id);
    setStudioName(studio.name);
    setStudioType(studio.unitType);
    setStudioCoordinator(sanitizeCoordinatorDisplayName(studio.coordinator));
    setStudioNiche(studio.niche);
    setStudioMarkets([...studio.activeMarkets]);
    setStudioStatus(normalizeStudioStatus(studio.status));
    setStudioLogoUrl(studio.logoUrl ?? '');
    setIsAddStudioModalOpen(false);
    setShowCoordPicker(false);
  }

  function openAddStudioModal() {
    setEditingStudioId(null);
    setStudioName('');
    setStudioType('studio');
    setStudioCoordinator('');
    setStudioNiche('');
    setStudioMarkets(['VGen']);
    setStudioStatus('Aktif');
    setStudioLogoUrl('');
    setIsAddStudioModalOpen(true);
    setShowCoordPicker(false);
  }

  async function handleLogoFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runLogoUploadLocked(async () => {
      setUploadingStudioLogo(true);
      try {
        const studioSlug = (editingStudioId ?? studioName ?? 'unit')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-');
        const uploaded = await uploadCompressedWebpToStorage({
          file,
          bucket: 'logos',
          studioId: studioSlug || 'unit',
          periodKey: activePeriodKey || '2026-10',
          profile: 'logo',
        });
        setStudioLogoUrl(uploaded.url);
        showToast('Logo berhasil dikompresi WebP & diunggah ke Supabase Storage (logos).', 'emerald');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Gagal mengunggah logo ke Supabase Storage.',
          'rose'
        );
      } finally {
        setUploadingStudioLogo(false);
      }
    });
  }

  function toggleStudioMarket(market: string) {
    setStudioMarkets((prev) =>
      prev.includes(market)
        ? prev.filter((m) => m !== market)
        : [...prev, market]
    );
  }

  function handleSaveStudioModal(e: FormEvent) {
    e.preventDefault();
    const cleanName = studioName.trim();
    if (!cleanName) return;

    void runAdminSaveLocked(
      async () => {
        if (isAddStudioModalOpen) {
          const res = await addStudioProfile({
            name: cleanName,
            unitType: studioType,
            coordinator:
              sanitizeCoordinatorDisplayName(studioCoordinator) || '-',
            niche: studioNiche.trim() || 'Creative Studio',
            activeMarkets: studioMarkets.length > 0 ? studioMarkets : ['VGen'],
            status: studioStatus,
            logoUrl: studioLogoUrl.trim() || undefined,
          });
          if (!res.ok) {
            showToast(
              res.error || `Gagal menyimpan unit "${cleanName}" ke database.`,
              'rose'
            );
            return;
          }
          setIsAddStudioModalOpen(false);
          setShowCoordPicker(false);
          showToast(
            `Unit baru "${cleanName}" berhasil disimpan ke Supabase & tersinkron ke Overview, HR & Reports.`,
            'emerald'
          );
          return;
        }

        if (editingStudioId) {
          const res = await updateStudioProfile(editingStudioId, {
            name: cleanName,
            unitType: studioType,
            coordinator:
              sanitizeCoordinatorDisplayName(studioCoordinator) || '-',
            niche: studioNiche.trim(),
            activeMarkets: studioMarkets.length > 0 ? studioMarkets : ['VGen'],
            status: studioStatus,
            logoUrl: studioLogoUrl.trim(),
          });
          if (!res.ok) {
            showToast(
              res.error || `Gagal menyimpan perubahan ${cleanName} ke database.`,
              'rose'
            );
            return;
          }
          setEditingStudioId(null);
          setShowCoordPicker(false);
          showToast(
            `Profil & PIC ${cleanName} tersimpan ke Supabase dan tersinkron ke Overview, Leaderboard, HR & Reports.`,
            'emerald'
          );
        }
      },
      { minLockMs: 250 }
    );
  }

  const studioModalOpen = Boolean(editingStudioId) || isAddStudioModalOpen;

  return (
    <div className="pb-10 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto space-y-3.5 sm:space-y-4 xl:space-y-5">
        {/* ================= HEADER ================= */}
        <header className="space-y-2.5 sm:space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="sw-greeting text-lg sm:text-xl xl:text-2xl font-semibold tracking-tight">
                Super Admin
              </h1>
              <span className="glass-pill text-[11px] xl:text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {store.currentViewer.role} · {formatEcosystemUnitSummary(STUDIO_LIST)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs font-medium tabular-nums">
              <span className="rounded-full bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] px-2.5 py-0.5 text-[11px]">
                {activeUsersCount} Active
              </span>
              {inactiveUsersCount > 0 && (
                <span className="glass-pill text-zinc-600 dark:text-zinc-300">
                  {inactiveUsersCount} Nonaktif
                </span>
              )}
              <input
                type="text"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  if (activeTab !== 'users') setActiveTab('users');
                }}
                placeholder="Cari nama, email, role, atau studio..."
                aria-label="Cari user Super Admin"
                className="h-8 sm:h-9 w-full sm:w-56 xl:w-64 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/95 dark:bg-[#161419] px-3.5 text-xs font-normal placeholder:text-zinc-400 focus:border-[#845E7D] focus:outline-none focus:ring-2 focus:ring-[#845E7D]/25"
              />
              <DynamicIslandConfigSync
                studioScopeLabel="Super Admin"
                allowStudioSwitch={false}
                showMonthSelector={false}
                periodLabel="RBAC & Studio"
              />
            </div>
          </div>

          {/* Horizontal Tab Strip: Manajemen User & Akses | Administrasi Studio | Datalog | Periode | Visibilitas */}
          <div className="flex overflow-x-auto no-scrollbar items-center gap-1.5 whitespace-nowrap pb-1">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={
                activeTab === 'users'
                  ? 'glass-pill-active px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-semibold'
                  : 'glass-pill px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-medium'
              }
            >
              1. Manajemen User ({viewerProfiles.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('studios')}
              className={
                activeTab === 'studios'
                  ? 'glass-pill-active px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-semibold'
                  : 'glass-pill px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-medium'
              }
            >
              2. Administrasi Studio ({studioProfilesList.length} Unit)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('datalog')}
              className={
                activeTab === 'datalog'
                  ? 'glass-pill-active px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-semibold'
                  : 'glass-pill px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-medium'
              }
            >
              3. Datalog &amp; Audit Trail
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('periods')}
              className={
                activeTab === 'periods'
                  ? 'glass-pill-active px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-semibold'
                  : 'glass-pill px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-medium'
              }
            >
              4. Manajemen Periode ({monthlyPeriods.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('visibility')}
              className={
                activeTab === 'visibility'
                  ? 'glass-pill-active px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-semibold inline-flex items-center gap-1.5'
                  : 'glass-pill px-3 py-1 sm:px-3.5 sm:py-1.5 text-xs font-medium inline-flex items-center gap-1.5'
              }
            >
              <span>
                5. Maintenance &amp; Visibilitas
                {hiddenModuleCount > 0 ? ` (${hiddenModuleCount} Off)` : ''}
              </span>
              {maintenanceMode.enabled && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[9px] font-bold uppercase text-white animate-pulse">
                  PAUSED
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Toast Notification */}
        {toast && (
          <div
            role={toast.tone === 'rose' ? 'alert' : 'status'}
            aria-live={toast.tone === 'rose' ? 'assertive' : 'polite'}
            className={`glass-card flex items-center justify-between gap-3 px-4 py-3 text-xs font-medium ${
              toast.tone === 'emerald'
                ? 'border-[#7CA982]/35 text-[#4E7A56] dark:text-[#7CA982]'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Tutup notifikasi"
              className="p-1 opacity-75 hover:opacity-100"
            >
              &times;
            </button>
          </div>
        )}

        {/* =====================================================================
            TAB 1: MANAJEMEN USER & AKSES (EDIT ROLE & AKSES + EXPLICIT LIHAT POV)
        ===================================================================== */}
        {activeTab === 'users' && (
          <div className="space-y-5">
            {/* Search, Tier Filter & + Tambah User Bar */}
            <section className="glass-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex overflow-x-auto no-scrollbar items-center gap-1.5 whitespace-nowrap pb-1 md:pb-0">
                  {(
                    [
                      { id: 'ALL', label: `Semua (${viewerProfiles.length})` },
                      { id: '1', label: 'Tier 1 · Super' },
                      { id: '2', label: 'Tier 2 · KRU' },
                      { id: '3', label: 'Tier 3 · Koor/2nd' },
                      { id: '4', label: 'Tier 4 · Admin/Talent' },
                    ] as const
                  ).map((tf) => (
                    <button
                      key={tf.id}
                      type="button"
                      onClick={() => setTierFilter(tf.id)}
                      className={
                        tierFilter === tf.id
                          ? 'glass-pill-active px-3 py-1 text-[11px]'
                          : 'glass-pill px-3 py-1 text-[11px]'
                      }
                    >
                      {tf.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowGrantForm((p) => !p)}
                    className="h-9 shrink-0 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 text-xs font-semibold text-white transition-colors"
                  >
                    {showGrantForm ? 'Tutup Form' : '+ Tambah User Baru'}
                  </button>
                </div>
              </div>

              {showGrantForm && (
                <form
                  onSubmit={handleGrantNewUser}
                  className="border-t border-zinc-200/60 dark:border-white/[0.06] pt-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-3">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Nama Lengkap
                      </label>
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Contoh: Ardi Pratama"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="lg:col-span-3">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Email Google
                      </label>
                      <input
                        type="email"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="nama@gmail.com"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="lg:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Tier &amp; Role
                      </label>
                      <select
                        value={newPresetKey}
                        onChange={(e) =>
                          setNewPresetKey(e.target.value as TierRolePresetKey)
                        }
                        className={INPUT_CLASS}
                      >
                        {TIER_ROLE_OPTIONS.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label.split('(')[0].trim()}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="lg:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Studio Awal
                      </label>
                      <select
                        value={newStudioSlug}
                        onChange={(e) =>
                          setNewStudioSlug(e.target.value as StudioScopeSlug)
                        }
                        disabled={newPresetKey === 'tier1_super'}
                        className={INPUT_CLASS}
                      >
                        {STUDIO_SLUG_LIST.map((slug) => (
                          <option key={slug} value={slug}>
                            {STUDIO_SLUG_TO_ID[slug]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="lg:col-span-2 flex items-end">
                      <button
                        type="submit"
                        disabled={isSavingAdminForm}
                        className="w-full rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                      >
                        {isSavingAdminForm ? 'Menyimpan...' : 'Simpan User'}
                      </button>
                    </div>
                  </div>
                  {formError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">
                      {formError}
                    </p>
                  )}
                </form>
              )}
            </section>

            {/* Access Roster Table — NO accidental row-click impersonation! */}
            <section className="glass-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] px-4 sm:px-6 py-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Daftar Personil &amp; Hak Akses RBAC
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Klik <strong>Edit Role &amp; Akses</strong> untuk promosi/demosi langsung tanpa buat ulang akun, atau <strong>Lihat POV</strong> untuk simulasi tampilan user.
                  </p>
                </div>
                <span className="md:hidden text-[10px] font-medium text-zinc-400">
                  Geser tabel &rarr;
                </span>
              </div>

              <div className="w-full overflow-x-auto sw-table-scroll">
                <table className="w-full min-w-[740px] text-left text-xs xl:text-[13px] border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[10.5px] xl:text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="px-3 py-2.5 xl:px-4 xl:py-3">User &amp; Email</th>
                      <th className="px-2.5 py-2.5 xl:px-3.5 xl:py-3">Tier &amp; Role</th>
                      <th className="px-2.5 py-2.5 xl:px-3.5 xl:py-3">Studio Scope</th>
                      <th className="px-2.5 py-2.5 xl:px-3.5 xl:py-3">Status</th>
                      <th className="px-3 py-2.5 xl:px-4 xl:py-3 text-right">Action</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {filteredUsers.map((user) => {
                      const tier = getViewerTier(user);
                      const isActive = (user.status ?? 'Active') === 'Active';
                      const isCurrentViewer = store.currentViewer.id === user.id;

                      return (
                        <tr
                          key={user.id}
                          className={`transition-colors ${
                            isCurrentViewer
                              ? 'bg-[#845E7D]/[0.07] dark:bg-[#845E7D]/[0.12]'
                              : 'hover:bg-white/70 dark:hover:bg-[#1C1920]'
                          }`}
                        >
                          <td className="px-3 py-2 xl:px-4 xl:py-3">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar
                                name={user.name}
                                email={user.email}
                                userId={user.id}
                                avatarUrl={user.avatarUrl ?? null}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                    {user.name}
                                  </p>
                                  {isCurrentViewer && (
                                    <span className="rounded-full bg-[#7E5A79] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                                      Aktif
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                  {user.email ?? ''}
                                  {user.title ? ` · ${user.title}` : ''}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3.5">
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getDisplayRoleBadgeStyle(
                                  getViewerDisplayRole(user),
                                  user.role
                                )}`}
                              >
                                {getViewerDisplayRole(user)}
                              </span>
                              <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                                {tierBadgeLabel(tier, user.role)}
                                {user.allowedRoutesOverride
                                  ? ` · Custom (${user.allowedRoutesOverride.length} menu)`
                                  : ''}
                              </span>
                            </div>
                          </td>

                          <td className="px-4 py-3.5">
                            {tier === 1 ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#845E7D]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#7E5A79] dark:text-[#C8A2C0]">
                                Semua Studio (Global Access)
                              </span>
                            ) : (() => {
                              const opScopes = (user.allowedStudios ?? []).filter(
                                (s): s is StudioScopeSlug => Boolean(STUDIO_SLUG_TO_ID[s])
                              );
                              const finScopes = (user.financeStudios ?? []).filter(
                                (s): s is StudioScopeSlug => Boolean(STUDIO_SLUG_TO_ID[s])
                              );
                              const hasAllFinance =
                                finScopes.length >= STUDIO_SLUG_LIST.length;

                              return (
                                <div className="space-y-1">
                                  {opScopes.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {opScopes.map((slug, idx) => {
                                        const stId = STUDIO_SLUG_TO_ID[slug];
                                        const isCompanion = tier >= 3 && idx > 0;
                                        return (
                                          <span
                                            key={`op-${slug}`}
                                            title={
                                              isCompanion
                                                ? `Studio Pendamping Operasional: ${stId}`
                                                : `Studio Operasional: ${stId}`
                                            }
                                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                                              isCompanion
                                                ? 'border-[#845E7D]/30 bg-[#845E7D]/[0.08] text-[#6D4764] dark:border-[#C8A2C0]/25 dark:bg-[#845E7D]/15 dark:text-[#DFC5DA]'
                                                : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] text-zinc-700 dark:text-zinc-200'
                                            }`}
                                          >
                                            <StudioAvatar
                                              studioId={stId}
                                              sizeClass="w-4 h-4"
                                              roundedClass="rounded-md"
                                              textClass="text-[7px] font-bold"
                                            />
                                            <span>{stId}</span>
                                            {isCompanion && (
                                              <span className="rounded-full bg-[#845E7D]/15 px-1 text-[8.5px] font-semibold uppercase tracking-wide text-[#7E5A79] dark:text-[#DFC5DA]">
                                                Pendamping
                                              </span>
                                            )}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {finScopes.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {hasAllFinance ? (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/35 px-2.5 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                                          <span>Finance:</span>
                                          <span>All 12 Units</span>
                                        </span>
                                      ) : (
                                        finScopes.map((slug) => {
                                          const stId = STUDIO_SLUG_TO_ID[slug];
                                          return (
                                            <span
                                              key={`fin-${slug}`}
                                              title={`PIC Keuangan Scope: ${stId}`}
                                              className="inline-flex items-center gap-1 rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/10 px-2 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]"
                                            >
                                              <span className="text-[9px] uppercase tracking-wide opacity-85">
                                                Finance:
                                              </span>
                                              <span>{stId}</span>
                                            </span>
                                          );
                                        })
                                      )}
                                    </div>
                                  )}

                                  {opScopes.length === 0 && finScopes.length === 0 && (
                                    <span className="inline-flex items-center rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                                      Tidak Terikat Studio
                                    </span>
                                  )}

                                  {Array.isArray(user.householdAccess) &&
                                    user.householdAccess.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {user.householdAccess.map((unit) => (
                                          <span
                                            key={`rt-${unit}`}
                                            className="inline-flex items-center rounded-full border border-[#D4B499]/40 bg-[#D4B499]/15 px-2 py-0.5 text-[9.5px] font-semibold text-[#8A6544] dark:text-[#D4B499]"
                                          >
                                            Financial Rumah Tangga
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                isActive
                                  ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isActive ? 'bg-[#5E9E7E]' : 'bg-rose-500'
                                }`}
                              />
                              {isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </td>

                          <td className="px-5 py-3.5 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              {/* Action 1: Edit Role & Akses */}
                              <button
                                type="button"
                                onClick={() => openEditUserModal(user)}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
                              >
                                <svg
                                  className="h-3.5 w-3.5"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M12 20h9" />
                                  <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                                </svg>
                                <span>Edit Role &amp; Akses</span>
                              </button>

                              {/* Action 2: Explicit Lihat POV */}
                              <button
                                type="button"
                                onClick={() => {
                                  startPovPreview(user.id);
                                  showToast(
                                    `Masuk ke Mode Preview POV: ${user.name} (${user.role}).`,
                                    'emerald'
                                  );
                                }}
                                disabled={isCurrentViewer}
                                title={`Preview dashboard sebagai ${user.name}`}
                                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:text-zinc-200 px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-45"
                              >
                                <svg
                                  className="h-3.5 w-3.5"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                                <span>Lihat POV</span>
                              </button>

                              {/* Action 3: Cabut Sesi */}
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRevokeUserSession(
                                    { id: user.id, name: user.name, email: user.email },
                                    false
                                  )
                                }
                                disabled={revokingUserId === user.id}
                                title={`Cabut semua sesi login aktif ${user.name}`}
                                className="inline-flex items-center gap-1 rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-300 px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-45"
                              >
                                <span>
                                  {revokingUserId === user.id ? 'Mencabut...' : 'Cabut Sesi'}
                                </span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 2: ADMINISTRASI STUDIO (11 STUDIOS + 1 PROJECT GRAVIORA + CUSTOM)
        ===================================================================== */}
        {activeTab === 'studios' && (
          <div className="space-y-5">
            <section className="glass-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Administrasi Studio &amp; Project ({studioProfilesList.length} Unit)
                  </h2>
                  <span className="rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/12 px-2.5 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                    Single Source of Truth · Overview, HR &amp; Reports ✓
                  </span>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Kelola nama resmi, logo, PIC Koordinator, niche, dan fokus market — langsung tersinkron ke Overview, Leaderboard, HR Database, Switcher &amp; Monthly Report.
                </p>
              </div>
              <button
                type="button"
                onClick={openAddStudioModal}
                className="shrink-0 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 py-2 text-xs font-semibold text-white transition-colors"
              >
                + Tambah Studio / Project Baru
              </button>
            </section>

            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {studioProfilesList.map((studio) => {
                const isProj = studio.unitType === 'project';
                const isArchived = studio.status === 'Arsip';
                return (
                  <div
                    key={studio.id}
                    className={`glass-card p-4 sm:p-5 flex flex-col justify-between gap-4 transition-opacity ${
                      isArchived ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <StudioAvatar
                            studioId={studio.id}
                            logoUrlOverride={studio.logoUrl}
                            sizeClass="w-14 h-14"
                            roundedClass="rounded-xl"
                            textClass="text-sm font-bold"
                          />
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                              {studio.name}
                            </h3>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold uppercase ${
                                  isProj
                                    ? 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499]'
                                    : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0]'
                                }`}
                              >
                                {isProj ? 'Project' : 'Studio'}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${
                                  isArchived
                                    ? 'bg-zinc-200/80 text-zinc-600 dark:bg-white/10 dark:text-zinc-400'
                                    : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                }`}
                              >
                                {studio.status}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        <p className="text-zinc-600 dark:text-zinc-300">
                          <span className="text-zinc-400">PIC:</span>{' '}
                          <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {studio.coordinator}
                          </strong>
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2 min-h-[30px]">
                          {studio.niche || 'Belum ada deskripsi niche'}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {studio.activeMarkets.map((mkt) => (
                          <span
                            key={mkt}
                            className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-700 dark:text-zinc-300"
                          >
                            {mkt}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-zinc-200/60 dark:border-white/[0.06] flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-zinc-400 truncate">
                        {studio.logoUrl ? 'Logo resmi aktif ✓' : 'Inisial default'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditStudioModal(studio)}
                        className="shrink-0 rounded-full bg-zinc-100 hover:bg-[#7E5A79] hover:text-white dark:bg-white/[0.07] dark:hover:bg-[#8E6889] px-3.5 py-1.5 text-[11px] font-semibold text-zinc-800 dark:text-zinc-100 transition-colors"
                      >
                        Kelola Studio
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 3: DATALOG & AUDIT TRAIL (public.audit_logs)
        ===================================================================== */}
        {activeTab === 'datalog' && (
          <div className="space-y-5">
            <section className="glass-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Datalog &amp; Audit Trail (WIB)
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Rekam jejak otomatis setiap perubahan data (INSERT / UPDATE / DELETE) pada tabel operasional &amp; keuangan dari <code>public.audit_logs</code>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs()}
                  disabled={auditLoading}
                  className="shrink-0 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-4 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                >
                  {auditLoading ? 'Memuat...' : '↻ Refresh Datalog'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={auditPeriodFilter}
                  onChange={(e) => setAuditPeriodFilter(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="ALL">Semua Periode</option>
                  {monthlyPeriods.map((p) => (
                    <option key={p.period_key} value={p.period_key}>
                      {p.label} ({p.period_key})
                    </option>
                  ))}
                </select>
                <select
                  value={auditTableFilter}
                  onChange={(e) => setAuditTableFilter(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="ALL">Semua Tabel</option>
                  {[
                    'order_entries',
                    'outsource_projects',
                    'ff_items',
                    'equity_records',
                    'household_journals',
                    'manifests',
                    'payslips',
                    'monthly_periods',
                    'users',
                  ].map((tbl) => (
                    <option key={tbl} value={tbl}>
                      {tbl}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={auditUserFilter}
                  onChange={(e) => setAuditUserFilter(e.target.value)}
                  placeholder="Filter email user..."
                  className={INPUT_CLASS}
                />
              </div>
            </section>

            <section className="glass-card overflow-hidden">
              <div className="w-full overflow-x-auto sw-table-scroll">
                <table className="w-full min-w-[760px] text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/60 dark:border-white/[0.06] bg-white/60 dark:bg-[#1C1920] text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="px-4 py-3">Waktu (WIB)</th>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Aksi</th>
                      <th className="px-4 py-3">Tabel</th>
                      <th className="px-4 py-3">Periode / Studio</th>
                      <th className="px-4 py-3 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 dark:divide-white/[0.06]">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400"
                        >
                          {auditLoading
                            ? 'Mengambil catatan audit dari Supabase...'
                            : 'Belum ada log audit yang cocok dengan filter saat ini.'}
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <React.Fragment key={log.id}>
                          <tr className="hover:bg-white/60 dark:hover:bg-[#1C1920]">
                            <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                              {log.created_at_wib}
                            </td>
                            <td className="px-4 py-2.5 text-[11px] text-zinc-800 dark:text-zinc-200 truncate max-w-[180px]">
                              {log.user_email || '-'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  log.action === 'DELETE'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : log.action === 'INSERT'
                                      ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                                      : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0]'
                                }`}
                              >
                                {log.action}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-700 dark:text-zinc-300">
                              {log.table_name}
                            </td>
                            <td className="px-4 py-2.5 text-[11px] text-zinc-600 dark:text-zinc-400">
                              {log.period_key || '-'}
                              {log.studio_id ? ` · ${log.studio_id}` : ''}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedAuditId((prev) =>
                                    prev === log.id ? null : log.id
                                  )
                                }
                                className="rounded-full border border-zinc-200/80 dark:border-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
                              >
                                {expandedAuditId === log.id ? 'Tutup' : 'JSON'}
                              </button>
                            </td>
                          </tr>
                          {expandedAuditId === log.id && (
                            <tr className="bg-zinc-50/80 dark:bg-black/30">
                              <td colSpan={6} className="px-4 py-3">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] font-mono">
                                  <div>
                                    <p className="mb-1 text-[10px] font-semibold uppercase text-zinc-500">
                                      Old Data
                                    </p>
                                    <pre className="max-h-48 overflow-auto rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#141217] p-2.5 text-[10.5px]">
                                      {JSON.stringify(log.old_data, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1 text-[10px] font-semibold uppercase text-zinc-500">
                                      New Data
                                    </p>
                                    <pre className="max-h-48 overflow-auto rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#141217] p-2.5 text-[10.5px]">
                                      {JSON.stringify(log.new_data, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 4: MANAJEMEN PERIODE BULANAN (+ BUKA BULAN BARU & LOCK/UNLOCK)
        ===================================================================== */}
        {activeTab === 'periods' && (
          <div className="space-y-5">
            <section className="glass-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Manajemen Periode Bulanan &amp; Tutup Buku (Tier 1 Only)
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Auto-lock bulan sebelumnya setiap tanggal 10 WIB. Bulan berjalan WIB dibuat otomatis, dan Super Admin dapat membuka bulan lebih awal, mengunci/membuka kunci manual (tidak dikunci ulang otomatis), atau menghapus bulan OPEN.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={creatingNewPeriod || !isTier1Super}
                  onClick={() => void handleCreateNewPeriod(suggestedNextPeriodKey)}
                  className="shrink-0 rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-45"
                >
                  {creatingNewPeriod
                    ? 'Membuka...'
                    : `+ Buka ${formatPeriodKeyToIndonesianLabel(suggestedNextPeriodKey)}`}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end border-t border-zinc-200/60 dark:border-white/[0.06] pt-3.5">
                <div className="sm:col-span-5">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Buka Bulan Kustom (YYYY-MM)
                  </label>
                  <input
                    type="month"
                    value={newOpenPeriodKey || suggestedNextPeriodKey}
                    onChange={(e) => setNewOpenPeriodKey(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Kurs Default (Rp / USD)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={100}
                    value={newOpenPeriodFxRate}
                    onChange={(e) =>
                      setNewOpenPeriodFxRate(
                        Math.max(1, Math.round(Number(e.target.value) || 17000))
                      )
                    }
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    disabled={
                      creatingNewPeriod || isMutatingPeriodBusy || !isTier1Super
                    }
                    onClick={() => void handleCreateNewPeriod()}
                    className="w-full rounded-full border border-[#845E7D]/35 bg-[#845E7D]/12 hover:bg-[#845E7D] text-[#7E5A79] hover:text-white dark:text-[#DFC5DA] dark:hover:text-white px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-45"
                  >
                    {creatingNewPeriod || isMutatingPeriodBusy
                      ? 'Memproses...'
                      : '+ Buka Bulan Ini'}
                  </button>
                </div>
              </div>
            </section>

            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sortedMonthlyPeriods.map((period) => {
                const isLocked = period.status === 'LOCKED';
                const isActive = period.period_key === activePeriodKey;
                const busy =
                  isLockingPeriodBusy ||
                  lockingPeriodKey === period.period_key ||
                  deletingPeriodKey === period.period_key;
                const canDelete =
                  isTier1Super && !isLocked && sortedMonthlyPeriods.length > 1;
                return (
                  <div
                    key={period.period_key}
                    className={`glass-card p-5 flex flex-col justify-between gap-4 ${
                      isActive ? 'ring-1 ring-[#845E7D]/45' : ''
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                              {period.label}
                            </h3>
                            {isActive && (
                              <span className="rounded-full bg-[#845E7D]/15 px-2 py-0.2 text-[9.5px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                                Aktif
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                            {period.period_key} · Kurs Rp{' '}
                            {period.fx_rate.toLocaleString('id-ID')}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                            isLocked
                              ? 'bg-slate-500/15 text-slate-700 dark:bg-slate-400/15 dark:text-slate-200 border border-slate-400/30'
                              : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/30'
                          }`}
                        >
                          {isLocked ? '🔒 LOCKED' : '● OPEN'}
                        </span>
                      </div>

                      {period.locked_at ? (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Dikunci pada:{' '}
                          {new Date(period.locked_at).toLocaleString('id-ID', {
                            timeZone: 'Asia/Jakarta',
                          })}{' '}
                          WIB
                        </p>
                      ) : (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Auto-lock bulan sebelumnya setiap tanggal 10 WIB
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-zinc-200/60 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={!canDelete || busy}
                        onClick={() =>
                          setDeletePeriodModal({
                            periodKey: period.period_key,
                            label: period.label,
                            requiresForce: false,
                            totalRows: 0,
                            breakdown: {},
                            error: null,
                          })
                        }
                        title={
                          isLocked
                            ? 'Unlock periode terlebih dahulu sebelum menghapus'
                            : sortedMonthlyPeriods.length <= 1
                              ? 'Tidak dapat menghapus satu-satunya periode yang tersisa'
                              : `Hapus periode ${period.label}`
                        }
                        className="rounded-full border border-rose-200/80 dark:border-rose-500/25 bg-rose-50/70 hover:bg-rose-600 hover:text-white dark:bg-rose-500/10 dark:hover:bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 transition-colors disabled:opacity-35 disabled:pointer-events-none"
                      >
                        Hapus
                      </button>

                      {isLocked ? (
                        <button
                          type="button"
                          disabled={busy || !isTier1Super}
                          onClick={() =>
                            void handleTogglePeriodLock(period.period_key, 'OPEN')
                          }
                          className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-100 hover:bg-zinc-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] px-3.5 py-1.5 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 transition-colors disabled:opacity-45"
                        >
                          {busy ? 'Memproses...' : '🔓 Buka Kunci'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || !isTier1Super}
                          onClick={() =>
                            void handleTogglePeriodLock(period.period_key, 'LOCKED')
                          }
                          className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-4 py-1.5 text-[11px] font-semibold text-white transition-colors disabled:opacity-45"
                        >
                          {busy ? 'Mengunci & Snapshot...' : '🔒 Kunci Bulan'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {/* =====================================================================
            TAB 5: MODE MAINTENANCE (PAUSE WEBSITE) & KONTROL VISIBILITAS MODUL
        ===================================================================== */}
        {activeTab === 'visibility' && (
          <div className="space-y-5">
            {/* Dedicated Mode Maintenance (Pause Website) Card — Tier 1 Super Admin Only */}
            <section
              className={`glass-card p-5 space-y-4 border ${
                maintenanceMode.enabled
                  ? 'border-amber-500/45 bg-amber-500/[0.04] dark:bg-amber-500/[0.06]'
                  : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200/60 dark:border-white/[0.06] pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Mode Maintenance (Pause Website)
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                        maintenanceMode.enabled
                          ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/35'
                          : 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982] border border-[#7CA982]/30'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          maintenanceMode.enabled
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-[#5E9E7E]'
                        }`}
                      />
                      {maintenanceMode.enabled
                        ? 'AKTIF · Tier 2–4 Dibekukan'
                        : 'NONAKTIF · Operasional Normal'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Bekukan sementara seluruh akses Tier 2 (Kepala RU), Tier 3 (Koordinator), dan Tier 4 (Admin &amp; Finance) dengan layar pemeliharaan penuh. Tier 1 Super Admin tetap dapat mengakses seluruh sistem secara normal.
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={maintenanceMode.enabled}
                    aria-label="Toggle Maintenance Mode"
                    disabled={
                      savingMaintenance || isSavingMaintBusy || !isTier1Super
                    }
                    onClick={() => {
                      if (maintenanceMode.enabled) {
                        void handleCommitMaintenanceUpdate({ enabled: false });
                      } else {
                        setConfirmMaintenanceOnOpen(true);
                      }
                    }}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus:outline-none disabled:opacity-50 ${
                      maintenanceMode.enabled
                        ? 'bg-amber-500 border-transparent'
                        : 'bg-zinc-200 border-zinc-300 dark:bg-white/10 dark:border-white/15'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                        maintenanceMode.enabled
                          ? 'translate-x-6'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    disabled={
                      savingMaintenance || isSavingMaintBusy || !isTier1Super
                    }
                    onClick={() => {
                      if (maintenanceMode.enabled) {
                        void handleCommitMaintenanceUpdate({ enabled: false });
                      } else {
                        setConfirmMaintenanceOnOpen(true);
                      }
                    }}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      maintenanceMode.enabled
                        ? 'bg-amber-500 hover:bg-amber-600 text-white'
                        : 'border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500 text-amber-800 hover:text-white dark:text-amber-300'
                    }`}
                  >
                    {savingMaintenance || isSavingMaintBusy
                      ? 'Menyimpan...'
                      : maintenanceMode.enabled
                        ? 'Matikan Maintenance'
                        : 'Aktifkan Maintenance'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
                <div className="md:col-span-4">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Judul Layar Maintenance
                  </label>
                  <input
                    type="text"
                    value={maintTitle}
                    onChange={(e) => setMaintTitle(e.target.value)}
                    placeholder="Website Sedang Pemeliharaan"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Pesan Maintenance
                  </label>
                  <input
                    type="text"
                    value={maintMessage}
                    onChange={(e) => setMaintMessage(e.target.value)}
                    placeholder="Tim teknis sedang melakukan perbaikan sistem..."
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Estimasi Selesai (Opsional)
                  </label>
                  <input
                    type="text"
                    value={maintEstimatedEnd}
                    onChange={(e) => setMaintEstimatedEnd(e.target.value)}
                    placeholder="Contoh: 15 menit / 18:30 WIB"
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              {/* Background GIF (Opsional · Blur Tipis) */}
              <div className="rounded-2xl border border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/75 dark:bg-white/[0.025] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-[11.5px] font-semibold text-zinc-800 dark:text-zinc-100">
                      Background GIF (Opsional · Blur Tipis)
                    </label>
                    <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                      Masukkan URL GIF / path publik (mis. <code>/maintenance-bg.gif</code>) atau unggah file GIF kecil. Kosongkan untuk latar gelap default.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400 mr-0.5">
                      Blur:
                    </span>
                    {(
                      [
                        { px: 2, label: '2px Tipis' },
                        { px: 3, label: '3px Sedang' },
                        { px: 5, label: '5px Soft' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.px}
                        type="button"
                        disabled={savingMaintenance || !isTier1Super}
                        onClick={() => setMaintBgBlurPx(opt.px)}
                        className={`rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
                          maintBgBlurPx === opt.px
                            ? 'bg-[#7E5A79] text-white dark:bg-[#8E6889]'
                            : 'border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={maintBgGifUrl}
                    onChange={(e) => {
                      setMaintBgGifUrl(e.target.value);
                      setMaintPreviewFailed(false);
                    }}
                    placeholder="/maintenance-bg.gif atau https://media.giphy.com/.../giphy.gif"
                    className={`${INPUT_CLASS} flex-1`}
                  />
                  <label
                    className={`inline-flex cursor-pointer items-center justify-center rounded-full border border-[#845E7D]/35 bg-[#845E7D]/10 hover:bg-[#845E7D]/20 px-3.5 py-2 text-[11px] font-semibold text-[#6D4764] dark:text-[#DFC5DA] transition-colors shrink-0 ${
                      uploadingMaintGif ? 'opacity-55 pointer-events-none' : ''
                    }`}
                  >
                    <span>
                      {uploadingMaintGif ? 'Mengunggah GIF...' : 'Pilih File GIF'}
                    </span>
                    <input
                      type="file"
                      accept="image/gif,image/*"
                      disabled={
                        savingMaintenance || uploadingMaintGif || !isTier1Super
                      }
                      onChange={(e) => void handleMaintenanceGifFileChange(e)}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={
                      savingMaintenance || uploadingMaintGif || !isTier1Super
                    }
                    onClick={() => {
                      setMaintBgGifUrl('/maintenance-bg.gif');
                      setMaintPreviewFailed(false);
                    }}
                    title="Gunakan asset lokal public/maintenance-bg.gif"
                    className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-white hover:bg-zinc-100 dark:bg-[#161419] dark:hover:bg-white/[0.08] px-3 py-2 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 transition-colors shrink-0 disabled:opacity-45"
                  >
                    /maintenance-bg.gif
                  </button>
                  {maintBgGifUrl.trim() && (
                    <button
                      type="button"
                      disabled={
                        savingMaintenance || uploadingMaintGif || !isTier1Super
                      }
                      onClick={() => {
                        setMaintBgGifUrl('');
                        setMaintPreviewFailed(false);
                      }}
                      className="rounded-full border border-rose-300/60 dark:border-rose-500/30 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 px-3.5 py-2 text-[11px] font-semibold text-rose-700 dark:text-rose-300 transition-colors shrink-0 disabled:opacity-45"
                    >
                      Hapus GIF
                    </button>
                  )}
                </div>

                {maintBgGifUrl.trim() &&
                  !sanitizeMaintenanceBackgroundGifUrl(maintBgGifUrl) && (
                    <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                      Format URL tidak valid. Gunakan link <code>https://...</code>, path lokal <code>/maintenance-bg.gif</code>, atau unggah langsung lewat tombol <strong>Pilih File GIF</strong>.
                    </div>
                  )}

                {sanitizeMaintenanceBackgroundGifUrl(maintBgGifUrl) &&
                  maintPreviewFailed && (
                    <div className="rounded-xl border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                      Gagal memuat gambar/GIF dari sumber tersebut (<code>onError</code>). Pastikan URL publik mengarah langsung ke file <code>.gif</code> / gambar yang bisa diakses, file ada di <code>public/</code>, atau unggah langsung via <strong>Pilih File GIF</strong>.
                    </div>
                  )}

                {sanitizeMaintenanceBackgroundGifUrl(maintBgGifUrl) &&
                  !maintPreviewFailed && (
                    <div className="relative h-28 w-full overflow-hidden rounded-xl border border-zinc-200/80 dark:border-white/10 bg-slate-950">
                      <img
                        key={maintBgGifUrl}
                        src={sanitizeMaintenanceBackgroundGifUrl(maintBgGifUrl)}
                        alt="Preview Background Maintenance"
                        onError={() => setMaintPreviewFailed(true)}
                        style={{ filter: `blur(${maintBgBlurPx}px)` }}
                        className="h-full w-full object-cover scale-105"
                      />
                      <div className="absolute inset-0 bg-slate-950/55 flex items-center justify-center px-3">
                        <span className="rounded-full border border-white/20 bg-black/45 px-3 py-1 text-[10.5px] font-semibold text-white backdrop-blur-sm">
                          Preview Backdrop · Blur {maintBgBlurPx}px · Overlay 55%
                        </span>
                      </div>
                    </div>
                  )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-zinc-400">
                  {maintenanceMode.updatedAt
                    ? `Terakhir diperbarui oleh ${maintenanceMode.updatedBy || 'Super Admin'} pada ${new Date(
                        maintenanceMode.updatedAt
                      ).toLocaleString('id-ID', {
                        timeZone: 'Asia/Jakarta',
                      })} WIB`
                    : 'Belum pernah diubah pada sesi ini.'}
                </span>
                <button
                  type="button"
                  disabled={
                    savingMaintenance || isSavingMaintBusy || !isTier1Super
                  }
                  onClick={() =>
                    void handleCommitMaintenanceUpdate({
                      title: maintTitle,
                      message: maintMessage,
                      estimatedEnd: maintEstimatedEnd,
                      backgroundGifUrl: maintBgGifUrl.trim(),
                      backgroundBlurPx: maintBgBlurPx,
                    })
                  }
                  className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-4 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-45"
                >
                  {savingMaintenance || isSavingMaintBusy
                    ? 'Menyimpan...'
                    : 'Simpan Pengaturan Maintenance'}
                </button>
              </div>
            </section>

            <section className="glass-card p-4 sm:p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Kontrol Visibilitas Tab &amp; Modul (Global · Non-Destruktif)
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Sembunyikan atau tampilkan tab pada Sidebar Desktop, Mobile Nav, Command Search (⌘K), dan Dynamic Island secara global tanpa menghapus halaman maupun data di database.
                  </p>
                </div>
                <span className="rounded-full bg-[#845E7D]/12 border border-[#845E7D]/25 px-3 py-1 text-[11px] font-semibold text-[#7E5A79] dark:text-[#DFC5DA]">
                  {MODULE_VISIBILITY_META.length - hiddenModuleCount} Aktif ·{' '}
                  {hiddenModuleCount} Disembunyikan
                </span>
              </div>

              {moduleVisibilityMigrationPending && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-amber-800 dark:text-amber-200">
                  Tabel <code>public.app_settings</code> belum ditemukan di database. Default <strong>Rumah Usaha = Disembunyikan</strong> sudah aktif otomatis; jalankan migrasi <code>20261127_app_settings_module_visibility.sql</code> di Supabase SQL Editor agar perubahan toggle tersimpan permanen lintas restart.
                </div>
              )}
            </section>

            <section className="glass-card divide-y divide-zinc-200/60 dark:divide-white/[0.06] overflow-hidden">
              {MODULE_VISIBILITY_META.map((item) => {
                const enabled = moduleVisibility[item.key] !== false;
                const busy = togglingModuleKey === item.key;
                return (
                  <div
                    key={item.key}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 hover:bg-white/60 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                          {item.label}
                        </h3>
                        <span className="rounded-full bg-zinc-100 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                          {item.group}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            enabled
                              ? 'bg-[#5E9E7E]/15 text-[#4E7A56] dark:text-[#7CA982]'
                              : 'bg-zinc-200/80 text-zinc-600 dark:bg-white/10 dark:text-zinc-300'
                          }`}
                        >
                          {enabled ? 'Aktif' : 'Nonaktif / Disembunyikan'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {item.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={`Toggle ${item.label}`}
                      disabled={busy || !isTier1Super}
                      onClick={() =>
                        void handleToggleModuleVisibility(item.key, !enabled)
                      }
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus:outline-none disabled:opacity-50 ${
                        enabled
                          ? 'bg-[#7E5A79] border-transparent dark:bg-[#8E6889]'
                          : 'bg-zinc-200 border-zinc-300 dark:bg-white/10 dark:border-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </section>
          </div>
        )}
      </div>

      {/* =====================================================================
          MODAL 0A: KONFIRMASI AKTIFKAN MAINTENANCE MODE
      ===================================================================== */}
      {confirmMaintenanceOnOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
          onClick={() => !savingMaintenance && setConfirmMaintenanceOnOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Konfirmasi Aktifkan Maintenance Mode"
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-md rounded-[24px] border border-amber-500/35 bg-white dark:bg-[#111319] p-6 shadow-2xl space-y-4"
          >
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                ⚠ Konfirmasi Pause Website
              </span>
              <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                Aktifkan Maintenance Mode?
              </h3>
              <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                Seluruh Koordinator, Admin, dan Finance akan melihat layar
                pemeliharaan sementara dan tidak dapat melakukan input data
                sampai Anda mematikannya kembali. Tier 1 Super Admin tetap dapat
                mengakses seluruh halaman.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
              <button
                type="button"
                disabled={savingMaintenance}
                onClick={() => setConfirmMaintenanceOnOpen(false)}
                className="rounded-full border border-zinc-200/80 dark:border-white/10 px-4 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingMaintenance || isSavingMaintBusy}
                onClick={() =>
                  void handleCommitMaintenanceUpdate({
                    enabled: true,
                    title: maintTitle,
                    message: maintMessage,
                    estimatedEnd: maintEstimatedEnd,
                    backgroundGifUrl: maintBgGifUrl.trim(),
                    backgroundBlurPx: maintBgBlurPx,
                  })
                }
                className="rounded-full bg-amber-500 hover:bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50"
              >
                {savingMaintenance || isSavingMaintBusy
                  ? 'Mengaktifkan...'
                  : 'Ya, Aktifkan Maintenance'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 0B: KONFIRMASI HAPUS PERIODE BULANAN (WITH 409 FORCE WARNING)
      ===================================================================== */}
      {deletePeriodModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
          onClick={() => !deletingPeriodKey && setDeletePeriodModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Hapus Periode ${deletePeriodModal.label}`}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-md rounded-[24px] border border-rose-500/35 bg-white dark:bg-[#111319] p-6 shadow-2xl space-y-4"
          >
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                {deletePeriodModal.requiresForce
                  ? '⚠ Peringatan Data Tidak Kosong'
                  : 'Konfirmasi Hapus Periode'}
              </span>
              <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                Hapus Periode {deletePeriodModal.label} (
                {deletePeriodModal.periodKey})?
              </h3>
              {deletePeriodModal.requiresForce ? (
                <div className="space-y-2.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  <p className="font-medium text-rose-600 dark:text-rose-300">
                    Periode ini masih memiliki{' '}
                    <strong>{deletePeriodModal.totalRows} baris data</strong>{' '}
                    tersimpan di database:
                  </p>
                  <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3 space-y-1 text-[11px] font-mono">
                    {Object.entries(deletePeriodModal.breakdown).map(
                      ([table, count]) => (
                        <div
                          key={table}
                          className="flex items-center justify-between"
                        >
                          <span>{table}</span>
                          <strong>{count} baris</strong>
                        </div>
                      )
                    )}
                  </div>
                  <p>
                    Menghapus paksa akan menghapus permanen seluruh baris data
                    tersebut beserta periode{' '}
                    <strong>{deletePeriodModal.label}</strong>. Tindakan ini
                    tidak dapat dibatalkan.
                  </p>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  Periode <strong>{deletePeriodModal.label}</strong> (status
                  OPEN) akan dihapus dari daftar bulan aktif. Jika masih ada
                  data tersimpan di dalamnya, sistem akan menampilkan rincian
                  peringatan sebelum menghapus permanen.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/10">
              <button
                type="button"
                disabled={Boolean(deletingPeriodKey)}
                onClick={() => setDeletePeriodModal(null)}
                className="rounded-full border border-zinc-200/80 dark:border-white/10 px-4 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(deletingPeriodKey) || isMutatingPeriodBusy}
                onClick={() =>
                  void handleConfirmDeletePeriod(deletePeriodModal.requiresForce)
                }
                className="rounded-full bg-rose-600 hover:bg-rose-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50"
              >
                {deletingPeriodKey || isMutatingPeriodBusy
                  ? 'Menghapus...'
                  : deletePeriodModal.requiresForce
                    ? `Hapus Permanen (${deletePeriodModal.totalRows} Data)`
                    : 'Ya, Hapus Periode'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 1 (TASK 3): EDIT USER ROLE & AKSES MODAL
      ===================================================================== */}
      {editingUserId && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={() => setEditingUserId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit Role & Akses User"
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border text-zinc-900 dark:text-[#F3EEF2]"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] px-5 py-4 shrink-0">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  Edit Role &amp; Akses — {editUserName}
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Promosi, demosi, ubah cakupan studio, akun marketplace, atau override menu secara langsung.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUserId(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>

            {/* Modal Scrollable Form */}
            <form
              onSubmit={handleSaveUserAccess}
              className="flex-1 overflow-y-auto px-5 py-4 space-y-5"
            >
              {/* 1. Profil Dasar + Synced Profile Photo */}
              <div className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                  1. Profil Dasar &amp; Foto Profil
                </h3>
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] p-4">
                  <label className="group relative cursor-pointer rounded-full shrink-0 self-start sm:self-center">
                    <UserAvatar
                      name={editUserName}
                      email={editUserEmail}
                      userId={editingUserId}
                      avatarUrl={editUserAvatarUrl}
                      size="xl"
                    />
                    <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                      Upload
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUserAvatarUpload}
                      className="sr-only"
                    />
                  </label>
                  <div className="flex-1 space-y-2 min-w-0">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-white">
                        Foto Profil Personil (512×512 HD)
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Tersinkron dua arah dengan HR &amp; Database, Topbar, dan seluruh modul.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="cursor-pointer rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors">
                        Upload Foto
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUserAvatarUpload}
                          className="sr-only"
                        />
                      </label>
                      {editUserAvatarUrl && (
                        <button
                          type="button"
                          onClick={handleUserAvatarRemove}
                          className="rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                        >
                          Hapus Foto
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {pendingUserAvatarRawUrl && (
                  <AvatarCropEditor
                    rawImageUrl={pendingUserAvatarRawUrl}
                    personName={editUserName || 'Personil'}
                    onSave={handleSaveCroppedUserAvatar}
                    onCancel={() => setPendingUserAvatarRawUrl(null)}
                  />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Nama Lengkap
                    </label>
                    <input
                      type="text"
                      required
                      value={editUserName}
                      onChange={(e) => setEditUserName(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Email
                    </label>
                    <input
                      type="email"
                      required
                      value={editUserEmail}
                      onChange={(e) => setEditUserEmail(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-2">
                    <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Role / Jabatan (Display Label — Terpisah dari Access Tier)
                    </label>
                    <input
                      type="text"
                      value={editUserTitle}
                      onChange={(e) => setEditUserTitle(e.target.value)}
                      placeholder="Ketik jabatan kustom atau pilih preset di bawah..."
                      className={INPUT_CLASS}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {DISPLAY_ROLE_PRESETS.map((preset) => {
                        const active =
                          editUserTitle.trim().toLowerCase() ===
                          preset.toLowerCase();
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setEditUserTitle(preset)}
                            className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium border transition-colors ${
                              active
                                ? 'bg-[#845E7D] text-white border-transparent'
                                : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-700 dark:text-zinc-300 border-zinc-200/80 dark:border-white/10 hover:border-[#845E7D]/50'
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Status Akun
                    </label>
                    <select
                      value={editUserStatus}
                      onChange={(e) =>
                        setEditUserStatus(e.target.value as 'Active' | 'Inactive')
                      }
                      className={INPUT_CLASS}
                    >
                      <option value="Active">Aktif</option>
                      <option value="Inactive">Nonaktif</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* 2. Tier & Role Selector (Promosi / Demosi Instan) */}
              <div className="space-y-2.5 border-t border-zinc-200/70 dark:border-white/[0.08] pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                  2. Tier &amp; Role Selector (Promosi / Demosi Instan)
                </h3>
                <select
                  value={editUserPresetKey}
                  onChange={(e) =>
                    handleTierPresetSelect(e.target.value as TierRolePresetKey)
                  }
                  className={INPUT_CLASS}
                >
                  {TIER_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {activeTierOption.description}
                </p>
              </div>

              {/* 3. Studio Assignment */}
              <div className="space-y-4 border-t border-zinc-200/70 dark:border-white/[0.08] pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                  3. Studio Assignment
                </h3>
                {activeTierOption.tier === 1 ? (
                  <div className="rounded-xl border border-[#845E7D]/30 bg-[#845E7D]/10 px-3.5 py-2.5 text-xs font-semibold text-[#6D4764] dark:text-[#E7D4E3]">
                    Semua Studio (Global Access — 11 Studio • 1 Project)
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* 3A-1. Studio Utama (studio_ids[0]) */}
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Studio Utama (Disimpan sebagai item pertama <code>studio_ids</code>)
                      </label>
                      <select
                        value={editUserStudios[0] ?? ''}
                        onChange={(e) => {
                          setPrimaryEditUserStudio(
                            (e.target.value || '') as StudioScopeSlug | ''
                          );
                          setEditUserAccounts([]);
                        }}
                        className={INPUT_CLASS}
                      >
                        <option value="">
                          Tidak Terikat Studio (Khusus Finance / Support)
                        </option>
                        {STUDIO_SLUG_LIST.map((slug) => (
                          <option key={slug} value={slug}>
                            {STUDIO_SLUG_TO_ID[slug]}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* 3A-2. Akses Studio Pendamping / Tambahan (studio_ids) */}
                    {editUserStudios.length > 0 ? (
                      <div className="space-y-2 rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/70 dark:bg-white/[0.02] p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">
                            Akses Studio Pendamping / Tambahan (<code>studio_ids</code>)
                          </span>
                          <span className="text-[10.5px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                            {Math.max(0, editUserStudios.length - 1)} studio tambahan
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Membuka akses operasional (Daily, Weekly, Monthly, Renstra, dll.) di studio tambahan — bukan akses keuangan.
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {STUDIO_SLUG_LIST.filter(
                            (slug) => slug !== editUserStudios[0]
                          ).map((slug) => {
                            const stId = STUDIO_SLUG_TO_ID[slug];
                            const checked = editUserStudios.slice(1).includes(slug);
                            return (
                              <label
                                key={`op-add-${slug}`}
                                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-[#845E7D] bg-[#845E7D]/12 font-semibold text-zinc-900 dark:text-white'
                                    : 'border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] text-zinc-700 dark:text-zinc-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleCompanionEditUserStudio(slug)}
                                  className="h-3.5 w-3.5 accent-[#845E7D]"
                                />
                                <StudioAvatar
                                  studioId={stId}
                                  sizeClass="h-4 w-4"
                                  textClass="text-[7px] font-bold"
                                />
                                <span className="truncate">{stId}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3.5 py-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        User tidak terikat studio operasional (<code>studio_ids = []</code>). Pilih Studio Utama di atas bila ingin membuka menu operasional studio.
                      </div>
                    )}

                    {/* 3B. PIC Keuangan Scope (finance_studio_ids) */}
                    <div className="space-y-2 rounded-2xl border border-[#7CA982]/30 bg-[#5E9E7E]/[0.04] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                          PIC Keuangan Scope (<code>finance_studio_ids</code>)
                        </span>
                        <span className="text-[10.5px] font-medium text-[#4E7A56] dark:text-[#7CA982]">
                          {editUserFinanceStudios.length} studio dipilih
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Hanya membuka menu Finance (Kas, FF, Kalender, Slip Gaji) untuk studio terpilih.
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {STUDIO_SLUG_LIST.map((slug) => {
                          const stId = STUDIO_SLUG_TO_ID[slug];
                          const checked = editUserFinanceStudios.includes(slug);
                          return (
                            <label
                              key={`fin-${slug}`}
                              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#5E9E7E] bg-[#5E9E7E]/15 font-semibold text-zinc-900 dark:text-white'
                                  : 'border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleEditUserFinanceStudio(slug)}
                                className="h-3.5 w-3.5 accent-[#5E9E7E]"
                              />
                              <span className="truncate">{stId}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* 3C. Akses Rumah Tangga (RU) — household_access */}
                    <div className="space-y-2 rounded-2xl border border-[#D4B499]/35 bg-[#D4B499]/[0.06] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#8A6544] dark:text-[#D4B499]">
                          Akses Rumah Tangga (RU) · <code>household_access</code>
                        </span>
                        <span className="text-[10.5px] font-medium text-[#8A6544] dark:text-[#D4B499]">
                          {editUserHouseholdAccess.length}/3 unit
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {RUMAH_TANGGA_OPTIONS.map((rt) => {
                          const checked = editUserHouseholdAccess.includes(rt.id);
                          return (
                            <label
                              key={rt.id}
                              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#845E7D] bg-[#845E7D]/15 font-semibold text-zinc-900 dark:text-white'
                                  : 'border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleEditUserHouseholdUnit(rt.id)}
                                className="h-3.5 w-3.5 accent-[#845E7D]"
                              />
                              <span className="truncate">{rt.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 4. Assigned Marketplace Accounts (strictly for Tier 4 — Admin with Studio Utama) */}
              {editUserPresetKey === 'tier4_admin' && editUserStudios.length > 0 && (
                <div className="space-y-2.5 border-t border-zinc-200/70 dark:border-white/[0.08] pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                      4. Assigned Marketplace Accounts ({STUDIO_SLUG_TO_ID[editUserStudios[0] ?? 'synestra']})
                    </h3>
                    <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                      {editUserAccounts.length} akun dipilih
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Centang akun marketplace yang boleh diakses Admin ini di Daily Sheet Admin &amp; Weekly Report:
                  </p>
                  {editStudioAccounts.length === 0 ? (
                    <p className="text-xs text-zinc-400 italic">
                      Belum ada akun marketplace di studio ini.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {editStudioAccounts.map((acc) => {
                        const accIdLow = acc.id.trim().toLowerCase();
                        const accNameLow = acc.name.trim().toLowerCase();
                        const checked = editUserAccounts.some((entry) => {
                          const entryLow = entry.trim().toLowerCase();
                          return entryLow === accIdLow || entryLow === accNameLow;
                        });
                        return (
                          <label
                            key={acc.id}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-[#845E7D] bg-[#845E7D]/12 font-semibold text-zinc-900 dark:text-white'
                                : 'border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleEditUserAccount(acc.id, acc.name)}
                                className="h-3.5 w-3.5 accent-[#845E7D]"
                              />
                              <span className="truncate">{acc.name}</span>
                            </span>
                            <span className="shrink-0 rounded-full bg-zinc-200/70 dark:bg-white/10 px-2 py-0.5 text-[10px] font-medium">
                              {acc.platform}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 5. Granular Module Access Preview / Override */}
              <div className="space-y-2.5 border-t border-zinc-200/70 dark:border-white/[0.08] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                    {editUserPresetKey === 'tier4_admin' && editUserStudios.length > 0 ? '5.' : '4.'} Granular Module Access ({editUserRoutes.length}/{DASHBOARD_MODULE_ROUTES.length} Menu)
                  </h3>
                  {editRoutesCustomized && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditUserRoutes(getDefaultRoutesForTier(activeTierOption.tier));
                        setEditRoutesCustomized(false);
                      }}
                      className="text-[11px] font-semibold text-[#7E5A79] dark:text-[#C8A2C0] hover:underline"
                    >
                      Reset ke Default Tier {activeTierOption.tier}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {DASHBOARD_MODULE_ROUTES.map((mod) => {
                    const checked = editUserRoutes.includes(mod.href);
                    return (
                      <label
                        key={mod.href}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#845E7D]/45 bg-[#845E7D]/10 text-zinc-900 dark:text-white'
                            : 'border-zinc-200/70 dark:border-white/[0.07] bg-zinc-50/70 dark:bg-white/[0.02] text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEditUserRoute(mod.href)}
                            className="h-3.5 w-3.5 accent-[#845E7D]"
                          />
                          <span className="truncate font-medium">{mod.label}</span>
                        </span>
                        <span className="shrink-0 text-[9.5px] uppercase tracking-wider opacity-65">
                          {mod.group}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#161419] pt-4 pb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      revokingUserId === editingUserId || isRevokingSessionBusy
                    }
                    onClick={() =>
                      void handleRevokeUserSession(
                        {
                          id: editingUserId,
                          name: editUserName || 'User',
                          email: editUserEmail,
                        },
                        false
                      )
                    }
                    className="rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors disabled:opacity-50"
                  >
                    {revokingUserId === editingUserId || isRevokingSessionBusy
                      ? 'Memproses...'
                      : 'Cabut Sesi'}
                  </button>
                  <button
                    type="button"
                    disabled={
                      revokingUserId === editingUserId || isRevokingSessionBusy
                    }
                    onClick={() =>
                      void handleRevokeUserSession(
                        {
                          id: editingUserId,
                          name: editUserName || 'User',
                          email: editUserEmail,
                        },
                        true
                      )
                    }
                    className="rounded-full bg-rose-600 hover:bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                  >
                    Nonaktifkan
                  </button>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEditingUserId(null)}
                    className="rounded-full border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAdminForm}
                    className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] disabled:opacity-50 px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors"
                  >
                    {isSavingAdminForm ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 2 (TASK 2): EDIT / TAMBAH STUDIO MODAL
      ===================================================================== */}
      {studioModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-0 sm:p-4"
          onClick={() => {
            setEditingStudioId(null);
            setIsAddStudioModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isAddStudioModalOpen ? 'Tambah Studio / Project Baru' : 'Kelola Studio'}
            onClick={(e) => e.stopPropagation()}
            className="sw-modal-surface w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border text-zinc-900 dark:text-[#F3EEF2]"
          >
            <div className="flex items-center justify-between border-b border-zinc-200/80 dark:border-white/[0.08] px-5 py-4 shrink-0">
              <div className="min-w-0 pr-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                    {isAddStudioModalOpen
                      ? 'Tambah Studio / Project Baru'
                      : `Kelola Studio — ${studioName}`}
                  </h2>
                  <span className="rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/12 px-2 py-0.5 text-[9.5px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                    Live Sync · Overview, HR &amp; Reports
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Perubahan tersimpan permanen ke <code>public.studios</code> &amp; langsung memperbarui Overview, Leaderboard, HR Database, Switcher, &amp; Monthly Report.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingStudioId(null);
                  setIsAddStudioModalOpen(false);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-300"
              >
                &times;
              </button>
            </div>

            <form
              onSubmit={handleSaveStudioModal}
              className="flex-1 overflow-y-auto px-5 py-4 space-y-5"
            >
              {/* 1. Upload / Ganti Logo Studio */}
              <div className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                  1. Upload / Ganti Logo Studio
                </h3>
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.03] p-4">
                  <StudioAvatar
                    studioId={editingStudioId ?? (studioName || 'CL')}
                    logoUrlOverride={studioLogoUrl}
                    sizeClass="h-16 w-16"
                    roundedClass="rounded-2xl"
                    textClass="text-lg font-bold"
                  />
                  <div className="flex-1 space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className={`cursor-pointer rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] px-3.5 py-1.5 text-[11px] font-semibold text-white transition-colors ${uploadingStudioLogo || isUploadingLogoLocked ? 'opacity-60 pointer-events-none' : ''}`}>
                        {uploadingStudioLogo || isUploadingLogoLocked
                          ? 'Mengonversi & mengunggah...'
                          : 'Upload Gambar Logo'}
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploadingStudioLogo || isUploadingLogoLocked}
                          onChange={handleLogoFileChange}
                          className="sr-only"
                        />
                      </label>
                      {studioLogoUrl && (
                        <button
                          type="button"
                          onClick={() => setStudioLogoUrl('')}
                          className="rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                        >
                          Reset / Hapus Logo
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={studioLogoUrl.startsWith('data:') ? '(Uploaded Image DataURL)' : studioLogoUrl}
                      onChange={(e) => setStudioLogoUrl(e.target.value)}
                      placeholder="/logos/nama-studio.png atau URL gambar"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
              </div>

              {/* 2. Identitas Studio */}
              <div className="space-y-3 border-t border-zinc-200/70 dark:border-white/[0.08] pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                  2. Identitas Studio / Project
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Nama Studio / Project
                    </label>
                    <input
                      type="text"
                      required
                      value={studioName}
                      onChange={(e) => setStudioName(e.target.value)}
                      placeholder="Contoh: Synestra / Graviora"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Tipe Unit
                    </label>
                    <select
                      value={studioType}
                      onChange={(e) =>
                        setStudioType(e.target.value as StudioUnitType)
                      }
                      className={INPUT_CLASS}
                    >
                      <option value="studio">Studio</option>
                      <option value="project">Project</option>
                    </select>
                  </div>
                  <div className="relative">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Koordinator / PIC Utama
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowCoordPicker((p) => !p)}
                        className="text-[10.5px] font-semibold text-[#7E5A79] hover:underline dark:text-[#C8A2C0]"
                      >
                        {showCoordPicker ? 'Tutup Pilihan HR' : 'Pilih dari HR ▾'}
                      </button>
                    </div>
                    <input
                      type="text"
                      list="studio-pic-hr-datalist"
                      value={studioCoordinator}
                      onFocus={() => setShowCoordPicker(true)}
                      onChange={(e) => {
                        setStudioCoordinator(e.target.value);
                        setShowCoordPicker(true);
                      }}
                      placeholder="Ketik atau pilih PIC Koordinator..."
                      className={INPUT_CLASS}
                    />
                    <datalist id="studio-pic-hr-datalist">
                      {coordinatorCandidates.map((c) => (
                        <option key={c.name} value={c.name}>
                          {`${c.role}${c.studioLabel ? ` · ${c.studioLabel}` : ''}`}
                        </option>
                      ))}
                    </datalist>
                    {showCoordPicker && coordinatorCandidates.length > 0 && (
                      <div className="mt-1 max-h-40 w-full overflow-y-auto rounded-xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-[#1E1B24] shadow-lg divide-y divide-zinc-100 dark:divide-white/[0.06]">
                        {coordinatorCandidates.slice(0, 12).map((cand) => (
                          <button
                            key={cand.name}
                            type="button"
                            onClick={() => {
                              setStudioCoordinator(cand.name);
                              setShowCoordPicker(false);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-[#845E7D]/10 flex items-center justify-between gap-2 transition-colors"
                          >
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {cand.name}
                            </span>
                            <span className="text-[10px] text-zinc-500 dark:text-zinc-400 shrink-0 truncate max-w-[140px]">
                              {cand.role}
                              {cand.studioLabel ? ` · ${cand.studioLabel}` : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Status
                    </label>
                    <select
                      value={studioStatus}
                      onChange={(e) =>
                        setStudioStatus(e.target.value as 'Aktif' | 'Arsip')
                      }
                      className={INPUT_CLASS}
                    >
                      <option value="Aktif">Aktif</option>
                      <option value="Arsip">Arsip</option>
                    </select>
                  </div>
                </div>

                {studioStatus === 'Arsip' && (
                  <div
                    role="note"
                    className="rounded-xl border border-amber-500/35 bg-amber-500/12 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200"
                  >
                    {STUDIO_ARCHIVE_ADMIN_NOTICE}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Niche / Deskripsi Layanan
                  </label>
                  <input
                    type="text"
                    value={studioNiche}
                    onChange={(e) => setStudioNiche(e.target.value)}
                    placeholder="Contoh: Music & Audio Production / Live2D Rigging..."
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Fokus Market (Multi-Tag)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {MARKET_TAG_OPTIONS.map((mkt) => {
                      const active = studioMarkets.includes(mkt);
                      return (
                        <button
                          key={mkt}
                          type="button"
                          onClick={() => toggleStudioMarket(mkt)}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors border ${
                            active
                              ? 'bg-[#7E5A79] dark:bg-[#8E6889] text-white border-transparent'
                              : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border-zinc-200/80 dark:bg-white/[0.05] dark:text-zinc-300 dark:border-white/10'
                          }`}
                        >
                          {active ? '✓ ' : ''}
                          {mkt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="sticky bottom-0 flex items-center justify-end gap-2.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-[var(--sw-modal-bg)] pt-4 pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditingStudioId(null);
                    setIsAddStudioModalOpen(false);
                  }}
                  className="rounded-full border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/[0.06] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingAdminForm}
                  className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] dark:hover:bg-[#9D7698] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50"
                >
                  {isSavingAdminForm
                    ? 'Menyimpan...'
                    : isAddStudioModalOpen
                      ? 'Tambah Unit'
                      : 'Simpan Studio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
