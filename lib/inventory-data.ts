import type { StudioId, StudioSlug } from '@/lib/workspace-store';

export type InventoryCategory =
  | 'Perabotan'
  | 'Alat Makan'
  | 'Alat Masak'
  | 'Alat Kebersihan'
  | 'Elektronik'
  | 'Perkakas'
  | 'Printilan'
  | 'Lain-lain';

export type InventoryCondition =
  | 'Masih Bagus'
  | 'Rusak Ringan'
  | 'Perlu Ganti'
  | '-';

export type InventoryLocation =
  | 'Jogja'
  | 'Yogyakarta'
  | 'Muntilan'
  | 'Salatiga'
  | 'Borobudur'
  | 'Magelang'
  | 'Dijual'
  | '-';

export interface StudioInventoryItem {
  id: string;
  studioId: StudioSlug;
  name: string;
  category: InventoryCategory;
  qty: number | string;
  unitPrice: number;
  totalValue: number;
  condition: InventoryCondition;
  location: InventoryLocation;
  documented: boolean;
  notes: string;
}

export const INVENTORY_CATEGORIES: readonly InventoryCategory[] = [
  'Elektronik',
  'Perabotan',
  'Alat Makan',
  'Alat Masak',
  'Alat Kebersihan',
  'Perkakas',
  'Printilan',
  'Lain-lain',
] as const;

export const INVENTORY_CONDITIONS: readonly InventoryCondition[] = [
  'Masih Bagus',
  'Rusak Ringan',
  'Perlu Ganti',
  '-',
] as const;

export const INVENTORY_LOCATIONS: readonly InventoryLocation[] = [
  'Magelang',
  'Jogja',
  'Yogyakarta',
  'Muntilan',
  'Salatiga',
  'Borobudur',
  'Dijual',
  '-',
] as const;

export const INVENTORY_OFFICIAL_LINKS = {
  driveDocsUrl:
    'https://drive.google.com/drive/u/0/search?q=Dokumentasi%20Inventaris%20Santer',
  masterSheetUrl:
    'https://docs.google.com/spreadsheets/u/0/?q=DATA%20INVENTARIS%20SANTER%20WORKSPACE',
} as const;

export function parseNumericQty(qty: number | string): number {
  if (typeof qty === 'number') {
    return Number.isFinite(qty) && qty >= 0 ? qty : 0;
  }
  const match = String(qty).replace(',', '.').match(/[\d.]+/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export const INITIAL_STUDIO_INVENTORY: Record<StudioSlug, StudioInventoryItem[]> = {
  synestra: [],
  imajiro: [],
  clove: [],
  graviora: [],
};

export const INVENTORY_STORAGE_KEY = 'sw_inventory_v1';

export function buildEmptyInventoryMap(): Record<StudioSlug, StudioInventoryItem[]> {
  return {
    synestra: [],
    imajiro: [],
    clove: [],
    graviora: [],
  };
}

export function getInventoryStorageStudioSlug(studioId: StudioId): StudioSlug {
  switch (studioId) {
    case 'Synestra':
      return 'synestra';
    case 'Imajiro':
      return 'imajiro';
    case 'Clove':
      return 'clove';
    case 'Graviora':
      return 'graviora';
  }
}
