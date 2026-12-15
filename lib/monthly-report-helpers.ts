/**
 * Lightweight pure helper utilities shared between General Report preview UI
 * and Monthly Report PDF renderer so preview pages never pull `@react-pdf/renderer`
 * into the initial JS bundle.
 */

import type {
  EquityItemCategory,
  MonthKey,
  StudioEquityItem,
} from '@/lib/workspace-store';
import type { ExecutiveUnitRecord } from '@/lib/executive-report-engine';

export interface MonthlyReportMarketItem {
  market: string;
  usd: number;
  pct: number;
  accountCount: number;
}

export interface MonthlyReportStudioSlideItem extends ExecutiveUnitRecord {
  logoUrl?: string;
  equityItems?: readonly StudioEquityItem[];
}

export function categoryTag(cat: EquityItemCategory): string {
  switch (cat) {
    case 'bank':
      return 'BANK';
    case 'market_hold':
      return 'HOLD';
    case 'safety_fund':
      return 'ASET';
    case 'receivable':
      return 'PIUTANG';
    case 'payable':
      return 'HUTANG';
    default:
      return 'SALDO';
  }
}

export function sortEquityItemsByOrder(
  items: readonly StudioEquityItem[]
): StudioEquityItem[] {
  return [...items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export function sortUnitsForMonthlyDeck<T extends ExecutiveUnitRecord>(
  units: readonly T[]
): T[] {
  return [...units].sort((a, b) => {
    const aIsProj = a.unitType === 'project' ? 1 : 0;
    const bIsProj = b.unitType === 'project' ? 1 : 0;
    if (aIsProj !== bIsProj) return aIsProj - bIsProj;
    return b.activeMonthUsd - a.activeMonthUsd;
  });
}

export function computeMomDelta(
  u: ExecutiveUnitRecord,
  activeMonth: MonthKey
): { label: string; positive: boolean } | null {
  let prev = 0;
  if (activeMonth === 'Oktober 2026') prev = u.sepUsd;
  else if (activeMonth === 'September 2026') prev = u.aguUsd;
  else if (activeMonth === 'Agustus 2026') prev = u.julUsd;
  else if (activeMonth === 'November 2026') prev = u.oktUsd;
  if (prev <= 0) return null;
  const pct = Math.round(((u.activeMonthUsd - prev) / prev) * 100);
  return {
    label: `${pct >= 0 ? '+' : ''}${pct}% MoM`,
    positive: pct >= 0,
  };
}
