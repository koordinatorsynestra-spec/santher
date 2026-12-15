/**
 * Global Non-Destructive Module / Tab Visibility configuration.
 * Zero React/Supabase runtime imports so Layout, Mobile Nav, Dynamic Island,
 * Admin UI, API routes, and Vitest suites share one canonical source of truth.
 */

export type ModuleVisibilityKey =
  | 'rumah_usaha'
  | 'info_dokumen'
  | 'renstra'
  | 'manifest'
  | 'sop'
  | 'kalender_pembayaran'
  | 'mutasi_gaji'
  | 'general_report';

export type ModuleVisibilityConfig = Record<ModuleVisibilityKey, boolean>;

export const DEFAULT_MODULE_VISIBILITY: ModuleVisibilityConfig = {
  rumah_usaha: false, // HIDDEN by default (Financial Rumah Tangga + Inventaris Studio)
  info_dokumen: true,
  renstra: true,
  manifest: true,
  sop: true,
  kalender_pembayaran: true,
  mutasi_gaji: true,
  general_report: true,
};

export interface ModuleVisibilityMetaItem {
  key: ModuleVisibilityKey;
  label: string;
  group: string;
  description: string;
  routes: readonly string[];
}

export const MODULE_VISIBILITY_META: readonly ModuleVisibilityMetaItem[] = [
  {
    key: 'rumah_usaha',
    label: 'Financial Rumah Tangga & Inventaris',
    group: 'Rumah Usaha',
    description:
      'Menyembunyikan grup Financial Rumah Tangga & Inventaris Studio dari sidebar dan navigasi tanpa menghapus data.',
    routes: [
      '/dashboard/rumah-usaha/santer',
      '/dashboard/rumah-tangga',
      '/dashboard/finance/household',
      '/dashboard/finance/inventory',
    ],
  },
  {
    key: 'info_dokumen',
    label: 'Info & Dokumen (Management Hub)',
    group: 'Operations',
    description: 'Pengumuman resmi dan tautan dokumen pusat untuk tim operasional.',
    routes: ['/dashboard/ops/hub'],
  },
  {
    key: 'renstra',
    label: 'Renstra (Rencana Strategis)',
    group: 'Operations',
    description: 'Target bulanan, action plan, dan catatan strategis per studio.',
    routes: ['/dashboard/ops/renstra', '/dashboard/rnd'],
  },
  {
    key: 'manifest',
    label: 'Manifest (Tgl 1)',
    group: 'Operations',
    description: 'Formulir manifestasi bulanan Koordinator setiap awal bulan.',
    routes: ['/dashboard/ops/manifest', '/dashboard/manifest'],
  },
  {
    key: 'sop',
    label: 'SOP & Aturan Studio',
    group: 'Operations',
    description: 'Panduan operasional, standar SLA, dan aturan studio.',
    routes: ['/dashboard/ops/sop'],
  },
  {
    key: 'kalender_pembayaran',
    label: 'Kalender Pembayaran',
    group: 'Finance',
    description: 'Jadwal tagihan rutin dan pengingat pembayaran operasional.',
    routes: ['/dashboard/finance/calendar'],
  },
  {
    key: 'mutasi_gaji',
    label: 'Mutasi Gaji & Invoice',
    group: 'Finance',
    description: 'Slip gaji, rekap payroll, dan invoice operasional.',
    routes: ['/dashboard/finance/payslip'],
  },
  {
    key: 'general_report',
    label: 'General Report Download',
    group: 'System',
    description: 'Ekspor laporan eksekutif bulanan PDF / laporan per studio.',
    routes: ['/dashboard/reports'],
  },
] as const;

export const VALID_MODULE_VISIBILITY_KEYS = new Set<ModuleVisibilityKey>(
  MODULE_VISIBILITY_META.map((m) => m.key)
);

/**
 * Safely merges partial/untrusted JSON with canonical defaults so unknown keys
 * are ignored and missing keys inherit safe defaults (`rumah_usaha: false`).
 */
export function normalizeModuleVisibility(
  raw: unknown
): ModuleVisibilityConfig {
  const result: ModuleVisibilityConfig = { ...DEFAULT_MODULE_VISIBILITY };
  if (!raw || typeof raw !== 'object') return result;
  const obj = raw as Record<string, unknown>;
  for (const meta of MODULE_VISIBILITY_META) {
    if (typeof obj[meta.key] === 'boolean') {
      result[meta.key] = obj[meta.key] as boolean;
    }
  }
  return result;
}

function normalizePath(pathname: string): string {
  if (!pathname) return '/';
  const trimmed = pathname.trim();
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    return trimmed.slice(0, -1);
  }
  return trimmed;
}

function matchesRoutePrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * Maps a dashboard route pathname to its toggleable module key (or `null` for core always-on modules
 * such as Overview, Leaderboard, Daily Sheet, Weekly/Monthly Report, Equity, FF, HR, and Super Admin).
 */
export function getModuleKeyForRoute(
  pathname: string
): ModuleVisibilityKey | null {
  const path = normalizePath(pathname);

  if (
    matchesRoutePrefix(path, '/dashboard/rumah-usaha') ||
    matchesRoutePrefix(path, '/dashboard/rumah-tangga') ||
    matchesRoutePrefix(path, '/dashboard/finance/household') ||
    matchesRoutePrefix(path, '/dashboard/finance/inventory')
  ) {
    return 'rumah_usaha';
  }
  if (matchesRoutePrefix(path, '/dashboard/ops/hub')) {
    return 'info_dokumen';
  }
  if (
    matchesRoutePrefix(path, '/dashboard/ops/renstra') ||
    matchesRoutePrefix(path, '/dashboard/rnd')
  ) {
    return 'renstra';
  }
  if (
    matchesRoutePrefix(path, '/dashboard/ops/manifest') ||
    matchesRoutePrefix(path, '/dashboard/manifest')
  ) {
    return 'manifest';
  }
  if (matchesRoutePrefix(path, '/dashboard/ops/sop')) {
    return 'sop';
  }
  if (matchesRoutePrefix(path, '/dashboard/finance/calendar')) {
    return 'kalender_pembayaran';
  }
  if (matchesRoutePrefix(path, '/dashboard/finance/payslip')) {
    return 'mutasi_gaji';
  }
  if (matchesRoutePrefix(path, '/dashboard/reports')) {
    return 'general_report';
  }

  return null;
}

/**
 * Returns `true` if the given pathname is visible under the active global module visibility config.
 */
export function isRouteVisibleByModuleConfig(
  pathname: string,
  config: ModuleVisibilityConfig
): boolean {
  const key = getModuleKeyForRoute(pathname);
  if (!key) return true;
  return config[key] !== false;
}
