import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  DEFAULT_FX_RATE,
  formatEcosystemUnitSummary,
  formatIDR,
  formatUSD,
  getAccountMonthlyIdr,
  getAccountMonthlyUsd,
  getStudioCpmIdr,
  getStudioExpenseTotalsIdr,
  getStudioMonthlyIdr,
  getStudioMonthlyUsd,
  getStudioTotalEquityIdr,
  getStudioWeeklyUsd,
  getTotalActiveTeamMembers,
  safeIDR,
  safeNonNegNum,
  safeUSD,
  STUDIO_CLUSTERS,
  STUDIO_COORDINATORS,
  STUDIO_ID_TO_SLUG,
  STUDIO_LIST,
  STUDIO_ROSTERS,
  STUDIO_SHORT_NAMES,
  STUDIO_UNIT_TYPES,
  type HrMemberRecord,
  type InboxProgressEntry,
  type MonthKey,
  type OrderProgressEntry,
  type StudioId,
  type StudioMonthlyRecord,
  type StudioRenstraProfile,
  type StudioSlug,
  type StudioUnitType,
} from '@/lib/workspace-store';
import {
  INITIAL_STUDIO_INVENTORY,
  INVENTORY_STORAGE_KEY,
  type StudioInventoryItem,
} from '@/lib/inventory-data';
import { normalizePlatformDisplay } from '@/lib/finance-engine';
import {
  getRollingFiveMonthKeys,
  monthLabelToRollingPeriodKey,
  periodKeyToFullLabel,
  periodKeyToShortLabel,
} from '@/lib/monthly-deck-templates';
import {
  formatPeriodKeyToIndonesianLabel,
  getPreviousPeriodKeyFromKey,
} from '@/lib/period-utils';
import {
  filterActiveStudios,
  isStudioArchived,
  type StudioStatusSource,
} from '@/lib/studio-archive-guard';

export { formatIDR, formatUSD, safeUSD };

export interface DocSectionSpec {
  heading: string;
  metrics?: ReadonlyArray<{ label: string; value: string }>;
  tableHeaders?: readonly string[];
  tableRows?: ReadonlyArray<ReadonlyArray<string | number>>;
  notes?: readonly string[];
}

export interface ExecutiveSparkPoint {
  label: string;
  value: number;
  displayValue: string;
  highlight?: boolean;
}

export interface ExecutiveHeroCard {
  variant: 'royal' | 'blue' | 'lime' | 'emerald' | 'slate';
  label: string;
  value: string;
  subValue?: string;
  badge?: string;
  sparkBars?: ReadonlyArray<ExecutiveSparkPoint>;
}

export interface ExecutiveTableSpec {
  title?: string;
  subtitle?: string;
  columns: ReadonlyArray<{
    label: string;
    align?: 'left' | 'right' | 'center';
  }>;
  rows: ReadonlyArray<ReadonlyArray<string | number>>;
  footerRow?: ReadonlyArray<string | number>;
}

export interface ExecutiveTwoColumnSpec {
  leftTitle: string;
  leftBadge?: string;
  leftItems: ReadonlyArray<{
    label: string;
    value: string;
    sub?: string;
    tone?: 'positive' | 'negative' | 'neutral';
  }>;
  leftTotal?: { label: string; value: string };
  rightTitle: string;
  rightBadge?: string;
  rightItems: ReadonlyArray<{
    label: string;
    value: string;
    sub?: string;
    tone?: 'positive' | 'negative' | 'neutral';
  }>;
  rightTotal?: { label: string; value: string };
}

export interface ExecutiveBarChartSpec {
  title: string;
  subtitle?: string;
  items: ReadonlyArray<{
    label: string;
    subLabel?: string;
    value: number;
    displayValue: string;
    pct: number;
    tone?: 'royal' | 'emerald' | 'slate';
  }>;
}

export interface ExecutiveRosterBlock {
  studioName: string;
  categoryLabel: string;
  niche: string;
  markets: readonly string[];
  koordinator: string;
  adminMarketing: readonly string[];
  talentProduksi: readonly string[];
  notes: readonly string[];
  kasTabungan: number;
  totalEquity: number;
  estimasiPendapatanIDR: number;
  estimasiPengeluaranIDR: number;
  estimasiLabaIDR: number;
  monthlyTrend: readonly ExecutiveSparkPoint[];
}

export interface CoverSlideData {
  brandName: string;
  monthLabel: string;
  title: string;
  logoUrl: string;
}

export interface OverviewSlideData {
  topCards: readonly ExecutiveHeroCard[];
  bottomCards: readonly ExecutiveHeroCard[];
}

export interface BoxToBoxSlideData {
  totalUsd: number;
  unitSummary: string;
  units: ReadonlyArray<{
    name: string;
    unitType: StudioUnitType;
    coordinator: string;
    usd: number;
    pct: number;
  }>;
  markets: ReadonlyArray<{
    market: string;
    usd: number;
    pct: number;
    accountCount: number;
  }>;
}

export interface StudioDetailSlideData {
  name: string;
  unitType: StudioUnitType;
  niche: string;
  coordinator: string;
  omzetUsd: number;
  kasEquityIdr: number;
  cpmIdr: number;
  markets: ReadonlyArray<{ market: string; usd: number; pct: number }>;
  trend: readonly ExecutiveSparkPoint[];
  adminMarketing: readonly string[];
  talentProduksi: readonly string[];
  monthlyGoal: string;
  actionPlan: readonly string[];
  notes: readonly string[];
}

export interface ExecutiveSlideSpec {
  id: string;
  layout?: 'cover' | 'overview' | 'box_to_box' | 'studio_detail' | 'standard';
  badge: string;
  title: string;
  subtitle?: string;
  periodLabel: string;
  coverData?: CoverSlideData;
  overviewData?: OverviewSlideData;
  boxToBoxData?: BoxToBoxSlideData;
  studioDetailData?: StudioDetailSlideData;
  heroCards?: readonly ExecutiveHeroCard[];
  tables?: readonly ExecutiveTableSpec[];
  twoColumn?: ExecutiveTwoColumnSpec;
  barChart?: ExecutiveBarChartSpec;
  rosters?: readonly ExecutiveRosterBlock[];
  notes?: readonly string[];
}

export type ReportModuleId =
  | 'cover_global'
  | 'omset_rekap'
  | 'kas_ekuitas'
  | 'studio_ff_notes'
  | 'studio_team_growth'
  | 'household_kas'
  | 'asset_inventory';

export interface ReportModuleMeta {
  id: ReportModuleId;
  number: string;
  label: string;
  description: string;
}

export const EXECUTIVE_REPORT_MODULES: ReadonlyArray<ReportModuleMeta> = [
  {
    id: 'cover_global',
    number: '01',
    label: 'Cover & Overview Laporan Bulanan',
    description:
      'Halaman Cover bersih + Overview (Total Omzet, Kas + Equity, Total CPM, Total Usaha & Total Team Member).',
  },
  {
    id: 'omset_rekap',
    number: '02',
    label: 'Box-to-Box Santer Workspace & Omzet per Market ($ Only)',
    description:
      'Perbandingan omzet tiap studio/project dalam USD ($) saja beserta rincian Omzet per Market (VGen, Fiverr, Etsy, Ko-fi, LTK).',
  },
  {
    id: 'studio_ff_notes',
    number: '03',
    label: 'Detail Per Studio / Project (1 Halaman = 1 Unit)',
    description:
      'Halaman penuh per studio & project Graviora: Omzet ($), Kas + Equity, CPM Bulan Ini, Tim Kerja, & Renstra Notes.',
  },
  {
    id: 'kas_ekuitas',
    number: '04',
    label: 'Ringkasan Kas + Equity & CPM per Unit',
    description:
      'Tabel kas tabungan, dana tertahan, Kas + Equity, dan CPM bulanan seluruh studio & project.',
  },
  {
    id: 'asset_inventory',
    number: '05',
    label: 'Rekap Inventaris Aset Studio',
    description:
      'Valuasi aset fisik & inventaris unit Santer Workspace.',
  },
] as const;

export interface ExecutiveUnitRecord {
  id: string;
  studioId: StudioId;
  slug: StudioSlug;
  unitType: StudioUnitType;
  name: string;
  shortName: string;
  clusterLabel: string;
  coordinator: string;
  niche: string;
  markets: readonly string[];
  marketBreakdownUsd: ReadonlyArray<{
    market: string;
    usd: number;
    pct: number;
    accountCount: number;
  }>;
  adminMarketing: readonly string[];
  talentProduksi: readonly string[];
  teamCount: number;
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  activeMonthUsd: number;
  julUsd: number;
  aguUsd: number;
  sepUsd: number;
  oktUsd: number;
  prevMonthUsd?: number;
  rollingTrend?: ReadonlyArray<{
    periodKey: string;
    label: string;
    monthKey: string;
    usd: number;
    active: boolean;
  }>;
  kasTabungan: number;
  danaTertahan: number;
  totalEquity: number;
  cpmIdr: number;
  ffPengeluaranIDR: number;
  ffPendapatanIDR: number;
  ffLabaIDR: number;
  ffExpenseGroups: ReadonlyArray<{
    id: string;
    title: string;
    items: ReadonlyArray<{
      id: string;
      name: string;
      amount: number;
      isPaid: boolean;
      subGroup?: string;
    }>;
  }>;
  ffRevenueStreams: ReadonlyArray<{
    id: string;
    name: string;
    platform: string;
    usd: number;
    idr: number;
  }>;
  monthlyGoal: string;
  actionPlan: readonly string[];
  notes: readonly string[];
}

export function normalizeMarketBucket(platform: string): string {
  return normalizePlatformDisplay(platform);
}

export function computeMarketBreakdownAcrossUnits(
  units: ReadonlyArray<ExecutiveUnitRecord>
): Array<{ market: string; usd: number; pct: number; accountCount: number }> {
  const CORE_MARKETS = [
    'VGen',
    'Website',
    'Fiverr',
    'LTK',
    'Etsy',
    'Ko-fi',
    'Lain-lain',
  ];
  const map = new Map<string, { usd: number; accountCount: number }>();
  for (const m of CORE_MARKETS) {
    map.set(m, { usd: 0, accountCount: 0 });
  }
  for (const u of units) {
    for (const mb of u.marketBreakdownUsd) {
      const cur = map.get(mb.market) ?? { usd: 0, accountCount: 0 };
      cur.usd = safeUSD(cur.usd + mb.usd);
      cur.accountCount += mb.accountCount;
      map.set(mb.market, cur);
    }
  }
  const totalUsd = safeUSD(
    Array.from(map.values()).reduce((s, v) => s + v.usd, 0)
  );
  return Array.from(map.entries())
    .map(([market, v]) => ({
      market,
      usd: v.usd,
      pct: totalUsd > 0 ? Math.round((v.usd / totalUsd) * 1000) / 10 : 0,
      accountCount: v.accountCount,
    }))
    .filter((m) => CORE_MARKETS.includes(m.market) || m.usd > 0)
    .sort((a, b) => b.usd - a.usd);
}

export function buildExecutiveUnitsFromStore(params: {
  studioIds: readonly StudioId[];
  records: Record<MonthKey, Record<StudioId, StudioMonthlyRecord>> | undefined;
  activeMonth: MonthKey;
  fxRate?: number;
  renstraByStudio?: Partial<Record<StudioId, StudioRenstraProfile>>;
  studioProfiles?: StudioStatusSource;
}): ExecutiveUnitRecord[] {
  const fx = params.fxRate && params.fxRate > 0 ? params.fxRate : DEFAULT_FX_RATE;
  const activePeriodKey = monthLabelToRollingPeriodKey(params.activeMonth);
  const prevPeriodKey = getPreviousPeriodKeyFromKey(activePeriodKey);
  const prevMonthLabel = formatPeriodKeyToIndonesianLabel(prevPeriodKey) as MonthKey;
  const rollingPeriodKeys = getRollingFiveMonthKeys(activePeriodKey);
  const effectiveStudioIds = params.studioProfiles
    ? filterActiveStudios(params.studioIds, params.studioProfiles)
    : params.studioIds;

  return effectiveStudioIds.map((studioId) => {
    const slug = STUDIO_ID_TO_SLUG[studioId];
    const id = slug;
    const unitType: StudioUnitType = STUDIO_UNIT_TYPES[studioId] ?? 'studio';
    const roster = STUDIO_ROSTERS[studioId];
    const rec = params.records?.[params.activeMonth]?.[studioId];

    const w1Usd = rec ? getStudioWeeklyUsd(rec, 'w1') : 0;
    const w2Usd = rec ? getStudioWeeklyUsd(rec, 'w2') : 0;
    const w3Usd = rec ? getStudioWeeklyUsd(rec, 'w3') : 0;
    const w4Usd = rec ? getStudioWeeklyUsd(rec, 'w4') : 0;
    const activeMonthUsd = rec ? getStudioMonthlyUsd(rec) : 0;

    // Market breakdown (USD only) from live accounts
    const mMap = new Map<string, { usd: number; accountCount: number }>();
    for (const acc of rec?.accounts ?? []) {
      const bucket = normalizeMarketBucket(acc.platform);
      const cur = mMap.get(bucket) ?? { usd: 0, accountCount: 0 };
      cur.usd = safeUSD(cur.usd + getAccountMonthlyUsd(acc));
      cur.accountCount += 1;
      mMap.set(bucket, cur);
    }
    const marketBreakdownUsd = Array.from(mMap.entries())
      .map(([market, v]) => ({
        market,
        usd: v.usd,
        pct:
          activeMonthUsd > 0
            ? Math.round((v.usd / activeMonthUsd) * 1000) / 10
            : 0,
        accountCount: v.accountCount,
      }))
      .sort((a, b) => b.usd - a.usd);

    const julRec = params.records?.['Juli 2026']?.[studioId];
    const aguRec = params.records?.['Agustus 2026']?.[studioId];
    const sepRec = params.records?.['September 2026']?.[studioId];
    const oktRec = params.records?.['Oktober 2026']?.[studioId];

    const julUsd = julRec ? getStudioMonthlyUsd(julRec) : 0;
    const aguUsd = aguRec ? getStudioMonthlyUsd(aguRec) : 0;
    const sepUsd = sepRec ? getStudioMonthlyUsd(sepRec) : 0;
    const oktUsd = oktRec ? getStudioMonthlyUsd(oktRec) : 0;
    const prevRec = params.records?.[prevMonthLabel]?.[studioId];
    const prevMonthUsd = prevRec ? getStudioMonthlyUsd(prevRec) : 0;
    const rollingTrend = rollingPeriodKeys.map((pk) => {
      const mk = periodKeyToFullLabel(pk) as MonthKey;
      const r = params.records?.[mk]?.[studioId];
      return {
        periodKey: pk,
        label: periodKeyToShortLabel(pk),
        monthKey: mk,
        usd: pk === activePeriodKey ? activeMonthUsd : r ? getStudioMonthlyUsd(r) : 0,
        active: pk === activePeriodKey,
      };
    });

    const kasTabungan = rec ? safeIDR(rec.equity.kas_bank) : 0;
    const danaTertahan = rec ? safeIDR(rec.equity.aset_tertahan) : 0;
    const totalEquity = rec ? getStudioTotalEquityIdr(rec.equity) : 0;

    const ffPendapatanIDR = rec
      ? getStudioMonthlyIdr(rec, fx)
      : safeIDR(activeMonthUsd * fx);
    const cpmIdr = rec ? getStudioCpmIdr(rec) : 0;
    const ffPengeluaranIDR = cpmIdr;
    const ffLabaIDR = safeIDR(ffPendapatanIDR - ffPengeluaranIDR);

    const ffExpenseGroups = (rec?.expenseGroups ?? []).map((grp) => ({
      id: grp.id,
      title: grp.title,
      items: grp.items.map((it) => ({
        id: it.id,
        name: it.name,
        amount: safeIDR(it.amount),
        isPaid: Boolean(it.is_paid),
        subGroup: it.subGroup,
      })),
    }));

    const ffRevenueStreams = (rec?.accounts ?? []).map((acc) => ({
      id: acc.id,
      name: acc.name,
      platform: String(acc.platform),
      usd: getAccountMonthlyUsd(acc),
      idr: getAccountMonthlyIdr(acc, fx),
    }));

    const renstra = params.renstraByStudio?.[studioId];
    const renstraNotes = (renstra?.strategicNotes ?? [])
      .map((t) => t.trim())
      .filter(Boolean);
    const liveNotes =
      rec?.notes?.map((n) => n.text.trim()).filter(Boolean) ?? [];
    const notes =
      renstraNotes.length > 0
        ? renstraNotes
        : liveNotes.length > 0
          ? liveNotes
          : [`Operasional ${studioId} berjalan sesuai target ${params.activeMonth}.`];

    const coordinator = rec?.coordinator || STUDIO_COORDINATORS[studioId];
    const adminMarketing = roster?.adminMarketing ?? [coordinator];
    const talentProduksi = roster?.talentProduksi ?? [];
    const uniqueTeam = new Set(
      [coordinator, ...adminMarketing, ...talentProduksi]
        .map((n) => n.trim().toLowerCase())
        .filter(Boolean)
    );

    return {
      id,
      studioId,
      slug,
      unitType,
      name: studioId,
      shortName: STUDIO_SHORT_NAMES[studioId],
      clusterLabel: STUDIO_CLUSTERS[studioId],
      coordinator,
      niche: roster?.niche ?? 'Santer Workspace Unit',
      markets: roster?.activeMarkets ?? ['VGen', 'Fiverr'],
      marketBreakdownUsd,
      adminMarketing,
      talentProduksi,
      teamCount: uniqueTeam.size,
      w1Usd,
      w2Usd,
      w3Usd,
      w4Usd,
      activeMonthUsd,
      julUsd,
      aguUsd,
      sepUsd,
      oktUsd,
      prevMonthUsd,
      rollingTrend,
      kasTabungan,
      danaTertahan,
      totalEquity,
      cpmIdr,
      ffPengeluaranIDR,
      ffPendapatanIDR,
      ffLabaIDR,
      ffExpenseGroups,
      ffRevenueStreams,
      monthlyGoal:
        renstra?.monthlyGoal?.trim() ||
        `Jaga performa omzet ${studioId} di atas CPM bulanan.`,
      actionPlan:
        renstra?.actionPlan && renstra.actionPlan.length > 0
          ? renstra.actionPlan
          : [
              `Peningkatan market aktif (${(roster?.activeMarkets ?? ['VGen']).join(', ')})`,
              `Review kas, equity & efisiensi CPM bulanan`,
            ],
      notes,
    };
  });
}

export function buildSingleStudioDetailSlide(
  unit: ExecutiveUnitRecord,
  activeMonth: MonthKey
): ExecutiveSlideSpec {
  const trend =
    unit.rollingTrend && unit.rollingTrend.length > 0
      ? unit.rollingTrend.map((pt) => ({
          label: pt.label,
          value: pt.usd,
          displayValue: formatUSD(pt.usd),
          highlight: pt.active,
        }))
      : [
          { label: 'Jul', value: unit.julUsd, displayValue: formatUSD(unit.julUsd) },
          { label: 'Agu', value: unit.aguUsd, displayValue: formatUSD(unit.aguUsd) },
          { label: 'Sep', value: unit.sepUsd, displayValue: formatUSD(unit.sepUsd) },
          {
            label: 'Okt',
            value: unit.oktUsd,
            displayValue: formatUSD(unit.oktUsd),
            highlight: true,
          },
        ];

  return {
    id: `studio-detail-${unit.slug}`,
    layout: 'studio_detail',
    badge: unit.unitType === 'project' ? 'PROJECT DETAIL' : 'STUDIO DETAIL',
    title: unit.name,
    subtitle: `${unit.niche} · PIC: ${unit.coordinator}`,
    periodLabel: activeMonth,
    studioDetailData: {
      name: unit.name,
      unitType: unit.unitType,
      niche: unit.niche,
      coordinator: unit.coordinator,
      omzetUsd: unit.activeMonthUsd,
      kasEquityIdr: unit.totalEquity,
      cpmIdr: unit.cpmIdr,
      markets: unit.marketBreakdownUsd.map((m) => ({
        market: m.market,
        usd: m.usd,
        pct: m.pct,
      })),
      trend,
      adminMarketing: unit.adminMarketing,
      talentProduksi: unit.talentProduksi,
      monthlyGoal: unit.monthlyGoal,
      actionPlan: unit.actionPlan,
      notes: unit.notes,
    },
  };
}

export interface HouseholdReportSnapshot {
  estimasiPengeluaran: number;
  kontribusiStudio: number;
  estimasiLaba: number;
  kasAwalJenius: number;
  danaTerpakai: number;
  totalKasRumahTangga: number;
  tabunganJenius: number;
  tabunganTunai: number;
  expenseCategories: ReadonlyArray<{ category: string; estimasi: number; aktual: number }>;
  incomeItems: ReadonlyArray<{ label: string; amount: number; checked: boolean }>;
  journalCount: number;
}

const DEFAULT_HOUSEHOLD_EXPENSE_CATS: ReadonlyArray<{
  category: string;
  estimasi: number;
  aktual: number;
}> = [
  { category: 'Biaya Utilitas & Tagihan Rumah', estimasi: 0, aktual: 0 },
  { category: 'Biaya Kebutuhan Rumah Tangga', estimasi: 0, aktual: 0 },
  { category: 'Biaya Maintanence & Perawatan Rumah', estimasi: 0, aktual: 0 },
  { category: 'Biaya Konsumsi', estimasi: 0, aktual: 0 },
  { category: 'Biaya Entertainment', estimasi: 0, aktual: 0 },
  { category: 'Biaya Operasional & Administrasi', estimasi: 0, aktual: 0 },
  { category: 'Biaya Lain-lain', estimasi: 0, aktual: 0 },
];

const DEFAULT_HOUSEHOLD_INCOMES: ReadonlyArray<{
  label: string;
  amount: number;
  checked: boolean;
}> = [
  { label: 'Kontribusi Synestra Studio', amount: 0, checked: false },
  { label: 'Kontribusi Imajiro Studio', amount: 0, checked: false },
  { label: 'Kontribusi Clove Studio', amount: 0, checked: false },
  { label: 'Kontribusi Graviora Project', amount: 0, checked: false },
];

export function readGlobalHouseholdSnapshot(): HouseholdReportSnapshot {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('sw_household_state_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          expenses?: Array<{ category: string; amount: number; checked: boolean }>;
          incomes?: Array<{ label: string; amount: number; checked: boolean }>;
          kasAwalRumahTangga?: number;
          biayaAdminBankJenius?: number;
          tunai?: number;
          tabunganJeniusRumahTangga?: number;
          tabunganTunai?: number;
          journal?: Array<{ posting: string; kredit: number }>;
        };
        if (Array.isArray(parsed.expenses) && Array.isArray(parsed.incomes)) {
          const estimasiPengeluaran = parsed.expenses.reduce(
            (s, e) => s + Math.max(0, safeIDR(e.amount)),
            0
          );
          const kontribusiStudio = parsed.incomes.reduce(
            (s, i) => s + Math.max(0, safeIDR(i.amount)),
            0
          );
          const checkedIncome = parsed.incomes
            .filter((i) => i.checked)
            .reduce((s, i) => s + Math.max(0, safeIDR(i.amount)), 0);
          const danaTerpakai = parsed.expenses
            .filter((e) => e.checked)
            .reduce((s, e) => s + Math.max(0, safeIDR(e.amount)), 0);
          const kasAwalJenius = safeIDR(parsed.kasAwalRumahTangga ?? 0);
          const biayaAdmin = safeIDR(parsed.biayaAdminBankJenius ?? 0);
          const tunai = safeIDR(parsed.tunai ?? 0);
          const estimasiLaba = kontribusiStudio - estimasiPengeluaran;
          const totalKasRumahTangga =
            kasAwalJenius + checkedIncome - biayaAdmin - danaTerpakai + tunai;

          const catMap = new Map<string, { estimasi: number; aktual: number }>();
          for (const e of parsed.expenses) {
            const cur = catMap.get(e.category) ?? { estimasi: 0, aktual: 0 };
            cur.estimasi += Math.max(0, safeIDR(e.amount));
            if (e.checked) cur.aktual += Math.max(0, safeIDR(e.amount));
            catMap.set(e.category, cur);
          }

          return {
            estimasiPengeluaran,
            kontribusiStudio,
            estimasiLaba,
            kasAwalJenius,
            danaTerpakai,
            totalKasRumahTangga,
            tabunganJenius: safeIDR(parsed.tabunganJeniusRumahTangga ?? kasAwalJenius),
            tabunganTunai: safeIDR(parsed.tabunganTunai ?? tunai),
            expenseCategories: Array.from(catMap.entries()).map(([category, v]) => ({
              category,
              estimasi: v.estimasi,
              aktual: v.aktual,
            })),
            incomeItems: parsed.incomes,
            journalCount: Array.isArray(parsed.journal) ? parsed.journal.length : 0,
          };
        }
      }
    } catch {
      // Fallback safely to empty defaults
    }
  }

  return {
    estimasiPengeluaran: 0,
    kontribusiStudio: 0,
    estimasiLaba: 0,
    kasAwalJenius: 0,
    danaTerpakai: 0,
    totalKasRumahTangga: 0,
    tabunganJenius: 0,
    tabunganTunai: 0,
    expenseCategories: DEFAULT_HOUSEHOLD_EXPENSE_CATS,
    incomeItems: DEFAULT_HOUSEHOLD_INCOMES,
    journalCount: 0,
  };
}

export interface StudioInventoryReportRow {
  slug: StudioSlug;
  studioLabel: string;
  itemCount: number;
  documentedCount: number;
  totalValueIDR: number;
  topCategories: string;
}

export function readStudioInventorySnapshot(): ReadonlyArray<StudioInventoryReportRow> {
  const byStudio: Record<string, StudioInventoryItem[]> = {
    ...INITIAL_STUDIO_INVENTORY,
  };
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(INVENTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, StudioInventoryItem[]>;
        for (const [slug, items] of Object.entries(parsed)) {
          if (Array.isArray(items)) {
            byStudio[slug] = items;
          }
        }
      }
    } catch {
      // Ignore parse failures
    }
  }

  const labels: Array<{ slug: StudioSlug; label: string }> = [
    { slug: 'synestra', label: 'Synestra Studio' },
    { slug: 'imajiro', label: 'Imajiro Studio' },
    { slug: 'clove', label: 'Clove Studio' },
    { slug: 'graviora', label: 'Graviora Project' },
  ];

  return labels.map(({ slug, label }) => {
    const items = byStudio[slug] ?? [];
    const totalValueIDR = items.reduce(
      (s, it) => s + Math.max(0, safeIDR(it.totalValue)),
      0
    );
    const documentedCount = items.filter((it) => it.documented).length;
    const catSet = Array.from(new Set(items.map((it) => it.category))).slice(0, 3);
    return {
      slug,
      studioLabel: label,
      itemCount: items.length,
      documentedCount,
      totalValueIDR,
      topCategories: catSet.join(', ') || '-',
    };
  });
}

export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    out.push(items.slice(i, i + chunkSize));
  }
  return out;
}

// ============================================================================
// GENERAL REPORT DOWNLOAD (/dashboard/reports) COMPILER
// ============================================================================

export function buildGeneralReportExportPackage(params: {
  selectedModules: readonly ReportModuleId[];
  units: ReadonlyArray<ExecutiveUnitRecord>;
  activeMonth: MonthKey;
  fxRate?: number;
  viewerName: string;
  viewerRole: string;
  hrMembers?: readonly HrMemberRecord[];
  isAllStudiosSelected?: boolean;
  studioProfiles?: StudioStatusSource;
  totalTeamMembers?: number;
}): {
  slides: ExecutiveSlideSpec[];
  csvRows: Array<Record<string, string | number>>;
  docTitle: string;
  docSubtitle: string;
  docSections: DocSectionSpec[];
} {
  const fx = params.fxRate && params.fxRate > 0 ? params.fxRate : DEFAULT_FX_RATE;
  const units = params.studioProfiles
    ? params.units.filter(
        (u) =>
          !isStudioArchived(u.studioId, params.studioProfiles) &&
          !isStudioArchived(u.slug, params.studioProfiles)
      )
    : params.units;
  const inventoryRows = readStudioInventorySnapshot();
  const unitSummaryLabel = formatEcosystemUnitSummary(
    units.map((u) => u.studioId)
  );
  const totalTeamMembers =
    typeof params.totalTeamMembers === 'number' && params.totalTeamMembers >= 0
      ? params.totalTeamMembers
      : getTotalActiveTeamMembers(params.hrMembers ?? [], params.studioProfiles);

  const totalJul = safeUSD(units.reduce((s, u) => s + u.julUsd, 0));
  const totalAgu = safeUSD(units.reduce((s, u) => s + u.aguUsd, 0));
  const totalSep = safeUSD(units.reduce((s, u) => s + u.sepUsd, 0));
  const totalOkt = safeUSD(units.reduce((s, u) => s + u.oktUsd, 0));
  const totalActiveUsd = safeUSD(
    units.reduce((s, u) => s + u.activeMonthUsd, 0)
  );
  const totalOmsetIdr = safeIDR(totalActiveUsd * fx);

  const activePeriodKey = monthLabelToRollingPeriodKey(params.activeMonth);
  const prevPeriodKey = getPreviousPeriodKeyFromKey(activePeriodKey);
  const rollingPeriodKeys = getRollingFiveMonthKeys(activePeriodKey);

  const hasRollingTrend = units.some(
    (u) => Array.isArray(u.rollingTrend) && u.rollingTrend.length > 0
  );

  const rollingSparkBars = rollingPeriodKeys.map((pk) => {
    let val = 0;
    if (hasRollingTrend) {
      val = safeUSD(
        units.reduce(
          (sum, u) =>
            sum + (u.rollingTrend?.find((pt) => pt.periodKey === pk)?.usd ?? 0),
          0
        )
      );
    } else if (pk === activePeriodKey) {
      val = totalActiveUsd;
    } else if (pk === '2026-07') {
      val = totalJul;
    } else if (pk === '2026-08') {
      val = totalAgu;
    } else if (pk === '2026-09') {
      val = totalSep;
    } else if (pk === '2026-10') {
      val = totalOkt;
    }
    return {
      periodKey: pk,
      label: periodKeyToShortLabel(pk),
      value: val,
      displayValue: formatUSD(val),
      highlight: pk === activePeriodKey,
    };
  });

  const hasPrevMonthField = units.some((u) => u.prevMonthUsd !== undefined);
  const prevTotalUsd = hasPrevMonthField
    ? safeUSD(units.reduce((s, u) => s + (u.prevMonthUsd ?? 0), 0))
    : (rollingSparkBars.find((b) => b.periodKey === prevPeriodKey)?.value ?? 0);
  const momPctBadge =
    prevTotalUsd > 0
      ? `${totalActiveUsd >= prevTotalUsd ? '+' : ''}${(
          ((totalActiveUsd - prevTotalUsd) / prevTotalUsd) *
          100
        ).toFixed(1)}% vs bulan lalu`
      : 'Periode Awal';

  const totalKasEquity = safeIDR(
    units.reduce((s, u) => s + u.totalEquity, 0)
  );
  const totalKasTabungan = safeIDR(units.reduce((s, u) => s + u.kasTabungan, 0));
  const totalDanaTertahan = safeIDR(
    units.reduce((s, u) => s + u.danaTertahan, 0)
  );
  const totalCpmIdr = safeIDR(units.reduce((s, u) => s + u.cpmIdr, 0));

  const marketBreakdown = computeMarketBreakdownAcrossUnits(units);

  const slides: ExecutiveSlideSpec[] = [];
  const docSections: DocSectionSpec[] = [];
  const csvRows: Array<Record<string, string | number>> = [];

  const modSet = new Set(params.selectedModules);

  // Page 1 (Cover) & Page 2 (Overview)
  if (modSet.has('cover_global')) {
    // PAGE 1 — Clean Minimal Friendly Cover (Logo, Name, Month/Year, Monthly Report ONLY)
    slides.push({
      id: 'cover-page',
      layout: 'cover',
      badge: 'LAPORAN BULANAN',
      title: 'Monthly Report',
      periodLabel: params.activeMonth,
      coverData: {
        brandName: 'Santer Workspace',
        monthLabel: params.activeMonth,
        title: 'Monthly Report',
        logoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
      },
    });

    // PAGE 2 — Overview (Top 3: Total Omzet, Kas + Equity, Total CPM | Bottom 2: Total Usaha, Total Team Member)
    slides.push({
      id: 'overview-page',
      layout: 'overview',
      badge: 'OVERVIEW',
      title: 'Laporan Bulanan Santer Workspace',
      subtitle: `Ringkasan performa ${unitSummaryLabel} untuk periode ${params.activeMonth}`,
      periodLabel: params.activeMonth,
      overviewData: {
        topCards: [
          {
            variant: 'royal',
            label: 'Total Omzet',
            value: formatUSD(totalActiveUsd),
            subValue: formatIDR(totalOmsetIdr),
            badge: momPctBadge,
            sparkBars: rollingSparkBars.map(({ label, value, displayValue, highlight }) => ({
              label,
              value,
              displayValue,
              highlight,
            })),
          },
          {
            variant: 'emerald',
            label: 'Kas + Equity',
            value: formatIDR(totalKasEquity),
            subValue: `Kas Tabungan ${formatIDR(totalKasTabungan)} · Tertahan ${formatIDR(totalDanaTertahan)}`,
            badge: `≈ ${formatUSD(safeUSD(totalKasEquity / fx))}`,
          },
          {
            variant: 'lime',
            label: 'Total CPM',
            value: formatIDR(totalCpmIdr),
            subValue: `Total beban operasional bulanan (${params.activeMonth})`,
            badge:
              totalCpmIdr > 0
                ? `Runway ${(totalKasEquity / totalCpmIdr).toFixed(1)} bln`
                : 'FF Synced',
          },
        ],
        bottomCards: [
          {
            variant: 'slate',
            label: 'Total Usaha',
            value: unitSummaryLabel,
            subValue: `${units.length} unit aktif terpantau dalam laporan bulan ini`,
            badge: `${units.length} Unit`,
          },
          {
            variant: 'slate',
            label: 'Total Team Member',
            value: `${totalTeamMembers} Anggota`,
            subValue: 'Koordinator, Admin Marketing & Talent Produksi aktif di Santer Workspace',
            badge: 'Tim Aktif',
          },
        ],
      },
    });

    docSections.push({
      heading: `01. Overview Laporan Bulanan (${params.activeMonth})`,
      metrics: [
        {
          label: 'Total Omzet',
          value: `${formatUSD(totalActiveUsd)} (${formatIDR(totalOmsetIdr)})`,
        },
        {
          label: 'Kas + Equity',
          value: formatIDR(totalKasEquity),
        },
        {
          label: 'Total CPM',
          value: formatIDR(totalCpmIdr),
        },
        {
          label: 'Total Usaha',
          value: unitSummaryLabel,
        },
        {
          label: 'Total Team Member',
          value: `${totalTeamMembers} Anggota`,
        },
      ],
    });
  }

  // Page 3 — Box-to-Box Santer Workspace (USD ONLY + Omzet per Market, ZERO Rupiah!)
  if (modSet.has('omset_rekap')) {
    const omsetSorted = [...units].sort(
      (a, b) => b.activeMonthUsd - a.activeMonthUsd
    );
    const maxUnitUsd = Math.max(1, omsetSorted[0]?.activeMonthUsd ?? 1);

    slides.push({
      id: 'box-to-box-santer',
      layout: 'box_to_box',
      badge: 'BOX-TO-BOX SANTER WORKSPACE',
      title: `Box-to-Box Santer Workspace — ${params.activeMonth}`,
      subtitle: `Perbandingan omzet tiap unit (${unitSummaryLabel}) & Omzet per Market dalam USD ($)`,
      periodLabel: params.activeMonth,
      boxToBoxData: {
        totalUsd: totalActiveUsd,
        unitSummary: unitSummaryLabel,
        units: omsetSorted.map((u) => ({
          name: u.name,
          unitType: u.unitType,
          coordinator: u.coordinator,
          usd: u.activeMonthUsd,
          pct: Math.round((u.activeMonthUsd / maxUnitUsd) * 100),
        })),
        markets: marketBreakdown,
      },
    });

    docSections.push({
      heading: `02. Box-to-Box Santer Workspace & Omzet per Market — ${params.activeMonth} (USD Only)`,
      tableHeaders: [
        'No',
        'Studio / Project',
        'Tipe',
        'PIC Koordinator',
        'W1 ($)',
        'W2 ($)',
        'W3 ($)',
        'W4 ($)',
        'Total Omzet ($)',
      ],
      tableRows: [
        ...omsetSorted.map((u, idx) => [
          idx + 1,
          u.name,
          u.unitType === 'project' ? 'Project' : 'Studio',
          u.coordinator,
          formatUSD(u.w1Usd),
          formatUSD(u.w2Usd),
          formatUSD(u.w3Usd),
          formatUSD(u.w4Usd),
          formatUSD(u.activeMonthUsd),
        ]),
        [
          '-',
          `TOTAL (${unitSummaryLabel})`,
          '',
          '',
          formatUSD(safeUSD(omsetSorted.reduce((s, u) => s + u.w1Usd, 0))),
          formatUSD(safeUSD(omsetSorted.reduce((s, u) => s + u.w2Usd, 0))),
          formatUSD(safeUSD(omsetSorted.reduce((s, u) => s + u.w3Usd, 0))),
          formatUSD(safeUSD(omsetSorted.reduce((s, u) => s + u.w4Usd, 0))),
          formatUSD(totalActiveUsd),
        ],
      ],
    });
  }

  // Page 4 onwards — Strictly 1 Page = 1 Studio / Project Detail
  if (modSet.has('studio_ff_notes') || modSet.has('studio_team_growth')) {
    for (const u of units) {
      slides.push(buildSingleStudioDetailSlide(u, params.activeMonth));
    }

    docSections.push({
      heading: `03. Rincian Per Studio & Project (${unitSummaryLabel})`,
      tableHeaders: [
        'Studio / Project',
        'Tipe',
        'PIC',
        'Total Omzet ($)',
        'Kas + Equity (Rp)',
        'CPM Bulan Ini (Rp)',
        'Tim Kerja',
        'Renstra & Notes Update',
      ],
      tableRows: units.map((u) => [
        u.name,
        u.unitType === 'project' ? 'Project' : 'Studio',
        u.coordinator,
        formatUSD(u.activeMonthUsd),
        formatIDR(u.totalEquity),
        formatIDR(u.cpmIdr),
        `${u.teamCount} orang`,
        u.notes.join(' | '),
      ]),
    });
  }

  // Optional Module: Posisi Kas + Equity & CPM per Unit
  if (modSet.has('kas_ekuitas')) {
    const eqSorted = [...units].sort((a, b) => b.totalEquity - a.totalEquity);
    slides.push({
      id: 'kas-equity-summary',
      layout: 'standard',
      badge: 'KAS + EQUITY & CPM',
      title: `Posisi Kas + Equity & CPM (${unitSummaryLabel})`,
      subtitle: `Saldo tabungan, dana tertahan, Kas + Equity, dan CPM bulanan periode ${params.activeMonth}`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: 'royal',
          label: 'Kas + Equity',
          value: formatIDR(totalKasEquity),
          subValue: `Setara ${formatUSD(safeUSD(totalKasEquity / fx))}`,
          badge: unitSummaryLabel,
        },
        {
          variant: 'emerald',
          label: 'Total CPM',
          value: formatIDR(totalCpmIdr),
          subValue: `Beban operasional bulanan seluruh unit`,
        },
        {
          variant: 'slate',
          label: 'Kas Tabungan',
          value: formatIDR(totalKasTabungan),
          subValue: `Dana tertahan: ${formatIDR(totalDanaTertahan)}`,
        },
      ],
      tables: [
        {
          title: `Ringkasan Kas + Equity & CPM (${unitSummaryLabel})`,
          columns: [
            { label: 'NO', align: 'center' },
            { label: 'STUDIO / PROJECT', align: 'left' },
            { label: 'PIC', align: 'left' },
            { label: 'KAS TABUNGAN', align: 'right' },
            { label: 'DANA TERTAHAN', align: 'right' },
            { label: 'KAS + EQUITY', align: 'right' },
            { label: 'CPM BULAN INI', align: 'right' },
          ],
          rows: eqSorted.map((u, idx) => [
            idx + 1,
            u.unitType === 'project' ? `${u.name} (Project)` : u.name,
            u.coordinator,
            formatIDR(u.kasTabungan),
            formatIDR(u.danaTertahan),
            formatIDR(u.totalEquity),
            formatIDR(u.cpmIdr),
          ]),
          footerRow: [
            '',
            `TOTAL (${unitSummaryLabel})`,
            '',
            formatIDR(totalKasTabungan),
            formatIDR(totalDanaTertahan),
            formatIDR(totalKasEquity),
            formatIDR(totalCpmIdr),
          ],
        },
      ],
    });

    docSections.push({
      heading: `04. Posisi Kas + Equity & CPM (${unitSummaryLabel})`,
      tableHeaders: [
        'No',
        'Studio / Project',
        'PIC',
        'Kas Tabungan',
        'Dana Tertahan',
        'Kas + Equity (Rp)',
        'CPM Bulan Ini (Rp)',
      ],
      tableRows: [
        ...eqSorted.map((u, idx) => [
          idx + 1,
          u.name,
          u.coordinator,
          formatIDR(u.kasTabungan),
          formatIDR(u.danaTertahan),
          formatIDR(u.totalEquity),
          formatIDR(u.cpmIdr),
        ]),
        [
          '-',
          `TOTAL (${unitSummaryLabel})`,
          '',
          formatIDR(totalKasTabungan),
          formatIDR(totalDanaTertahan),
          formatIDR(totalKasEquity),
          formatIDR(totalCpmIdr),
        ],
      ],
    });
  }

  // Optional Module: Rekap Inventaris Aset Studio
  if (modSet.has('asset_inventory')) {
    const totalInvItems = inventoryRows.reduce((s, r) => s + r.itemCount, 0);
    const totalInvDocs = inventoryRows.reduce(
      (s, r) => s + r.documentedCount,
      0
    );
    const totalInvValue = inventoryRows.reduce(
      (s, r) => s + r.totalValueIDR,
      0
    );

    slides.push({
      id: 'asset-inventory',
      layout: 'standard',
      badge: 'INVENTARIS ASET',
      title: 'Rekap Inventaris Aset & Peralatan Santer Workspace',
      subtitle: `${totalInvItems} Item Tercatat · ${totalInvDocs} Terdokumentasi Foto`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: 'royal',
          label: 'Total Valuasi Aset',
          value: formatIDR(totalInvValue),
          subValue: `Setara ${formatUSD(safeUSD(totalInvValue / fx))}`,
          badge: `${totalInvItems} Aset`,
        },
        {
          variant: 'emerald',
          label: 'Kelengkapan Dokumentasi',
          value: `${totalInvItems > 0 ? Math.round((totalInvDocs / totalInvItems) * 100) : 0}%`,
          subValue: `${totalInvDocs} dari ${totalInvItems} item terdokumentasi`,
        },
        {
          variant: 'slate',
          label: 'Lokasi Basecamp Aktif',
          value: `${inventoryRows.length} Grup Inventaris`,
          subValue: 'Synestra, Imajiro, Clove, Graviora',
        },
      ],
      tables: [
        {
          title: 'Ringkasan Valuasi Inventaris per Lokasi',
          columns: [
            { label: 'LOKASI / STUDIO', align: 'left' },
            { label: 'JUMLAH ITEM', align: 'center' },
            { label: 'TERDOKUMENTASI', align: 'center' },
            { label: 'KATEGORI UTAMA', align: 'left' },
            { label: 'TOTAL VALUASI (Rp)', align: 'right' },
          ],
          rows: inventoryRows.map((r) => [
            r.studioLabel,
            r.itemCount,
            `${r.documentedCount}/${r.itemCount}`,
            r.topCategories,
            formatIDR(r.totalValueIDR),
          ]),
          footerRow: [
            'TOTAL INVENTARIS',
            totalInvItems,
            `${totalInvDocs}/${totalInvItems}`,
            '',
            formatIDR(totalInvValue),
          ],
        },
      ],
    });

    docSections.push({
      heading: '05. Rekap Inventaris Aset Studio',
      tableHeaders: [
        'Lokasi / Studio',
        'Jumlah Item',
        'Terdokumentasi',
        'Valuasi (Rp)',
      ],
      tableRows: [
        ...inventoryRows.map((r) => [
          r.studioLabel,
          r.itemCount,
          `${r.documentedCount}/${r.itemCount}`,
          formatIDR(r.totalValueIDR),
        ]),
        [
          'TOTAL INVENTARIS',
          totalInvItems,
          `${totalInvDocs}/${totalInvItems}`,
          formatIDR(totalInvValue),
        ],
      ],
    });
  }

  // Master CSV
  for (const u of units) {
    csvRows.push({
      Unit: u.name,
      Tipe: u.unitType === 'project' ? 'Project' : 'Studio',
      Koordinator: u.coordinator,
      Periode: params.activeMonth,
      W1_USD: u.w1Usd,
      W2_USD: u.w2Usd,
      W3_USD: u.w3Usd,
      W4_USD: u.w4Usd,
      Total_Omzet_USD: u.activeMonthUsd,
      Kas_Equity_IDR: u.totalEquity,
      CPM_Bulan_Ini_IDR: u.cpmIdr,
      Jumlah_Tim: u.teamCount,
      Renstra_Notes: u.notes.join(' | '),
    });
  }
  csvRows.push({
    Unit: `TOTAL (${unitSummaryLabel})`,
    Tipe: 'SUMMARY',
    Koordinator: `${totalTeamMembers} Team Members`,
    Periode: params.activeMonth,
    W1_USD: safeUSD(units.reduce((s, u) => s + u.w1Usd, 0)),
    W2_USD: safeUSD(units.reduce((s, u) => s + u.w2Usd, 0)),
    W3_USD: safeUSD(units.reduce((s, u) => s + u.w3Usd, 0)),
    W4_USD: safeUSD(units.reduce((s, u) => s + u.w4Usd, 0)),
    Total_Omzet_USD: totalActiveUsd,
    Kas_Equity_IDR: totalKasEquity,
    CPM_Bulan_Ini_IDR: totalCpmIdr,
    Jumlah_Tim: totalTeamMembers,
    Renstra_Notes: `Laporan Bulanan ${params.activeMonth}`,
  });

  return {
    slides,
    csvRows,
    docTitle: `Santer Workspace — Laporan Bulanan (${params.activeMonth})`,
    docSubtitle: `${unitSummaryLabel} · ${totalTeamMembers} Team Member · Disiapkan oleh ${params.viewerName}`,
    docSections,
  };
}

// ============================================================================
// PAGE-SPECIFIC SLIDE BUILDERS FOR UNIVERSAL PNG | PDF | CSV | DOC TOOLBARS
// ============================================================================

export function buildLeaderboardExportSlides(params: {
  periodLabel: string;
  fxRate: number;
  standings: ReadonlyArray<{
    studioId: StudioId;
    coordinator: string;
    w1Usd: number;
    w2Usd: number;
    w3Usd: number;
    w4Usd: number;
    periodRevenueUsd: number;
    periodRevenueIdr: number;
    platforms: readonly string[];
  }>;
  monthlyTotals?: ReadonlyArray<{ label: string; usd: number }>;
  topAccountName: string;
  topAccountUsd: number;
}): ExecutiveSlideSpec[] {
  const totalUsd = safeUSD(
    params.standings.reduce((s, r) => s + r.periodRevenueUsd, 0)
  );
  const totalIdr = safeIDR(totalUsd * params.fxRate);
  const totalW1 = safeUSD(params.standings.reduce((s, r) => s + r.w1Usd, 0));
  const totalW2 = safeUSD(params.standings.reduce((s, r) => s + r.w2Usd, 0));
  const totalW3 = safeUSD(params.standings.reduce((s, r) => s + r.w3Usd, 0));
  const totalW4 = safeUSD(params.standings.reduce((s, r) => s + r.w4Usd, 0));

  const fallbackKeys = getRollingFiveMonthKeys(
    monthLabelToRollingPeriodKey(params.periodLabel)
  ).slice(-4);
  const defaultWeights = [0.71, 0.79, 0.88, 1];
  const trend =
    params.monthlyTotals && params.monthlyTotals.length > 0
      ? params.monthlyTotals
      : fallbackKeys.map((pk, idx) => ({
          label: periodKeyToShortLabel(pk),
          usd: safeUSD(totalUsd * (defaultWeights[idx] ?? 1)),
        }));
  const trendRangeLabel =
    trend.length >= 2
      ? `${trend[0].label.toUpperCase()}–${trend[trend.length - 1].label.toUpperCase()}`
      : params.periodLabel.toUpperCase();

  const topStudio = params.standings[0];

  return [
    {
      id: 'leaderboard-omset',
      badge: 'LEADERBOARD & OMSET MATRIX',
      title: `Omset Studio (W1–W4) — ${params.periodLabel}`,
      subtitle: `Standarisasi Kurs Rp ${params.fxRate.toLocaleString('id-ID')} / USD`,
      periodLabel: params.periodLabel,
      heroCards: [
        {
          variant: 'royal',
          label: 'Global Revenue',
          value: formatUSD(totalUsd),
          subValue: formatIDR(totalIdr),
          badge: `${params.standings.length} Studio`,
          sparkBars: trend.map((t, idx) => ({
            label: t.label,
            value: t.usd,
            displayValue: formatUSD(t.usd),
            highlight: idx === trend.length - 1,
          })),
        },
        {
          variant: 'lime',
          label: 'Top Performing Studio',
          value: topStudio?.studioId ?? '-',
          subValue: `${formatUSD(topStudio?.periodRevenueUsd ?? 0)} (${formatIDR(topStudio?.periodRevenueIdr ?? 0)})`,
          badge: '#1 Rank',
        },
        {
          variant: 'slate',
          label: 'Top Market Account',
          value: formatUSD(params.topAccountUsd),
          subValue: params.topAccountName,
        },
      ],
      tables: [
        {
          title: 'Ranking Omset W1–W4, Total USD & Total IDR',
          columns: [
            { label: 'RANK', align: 'center' },
            { label: 'STUDIO', align: 'left' },
            { label: 'KOORDINATOR', align: 'left' },
            { label: 'W1', align: 'right' },
            { label: 'W2', align: 'right' },
            { label: 'W3', align: 'right' },
            { label: 'W4', align: 'right' },
            { label: 'TOTAL (USD)', align: 'right' },
            { label: 'TOTAL (IDR)', align: 'right' },
          ],
          rows: params.standings.map((r, idx) => [
            `#${idx + 1}`,
            r.studioId,
            r.coordinator,
            formatUSD(r.w1Usd),
            formatUSD(r.w2Usd),
            formatUSD(r.w3Usd),
            formatUSD(r.w4Usd),
            formatUSD(r.periodRevenueUsd),
            formatIDR(r.periodRevenueIdr),
          ]),
          footerRow: [
            '',
            `TOTAL (${params.standings.length} Studio)`,
            '',
            formatUSD(totalW1),
            formatUSD(totalW2),
            formatUSD(totalW3),
            formatUSD(totalW4),
            formatUSD(totalUsd),
            formatIDR(totalIdr),
          ],
        },
      ],
    },
    {
      id: 'leaderboard-growth',
      badge: `MONTHLY REVENUE GROWTH (${trendRangeLabel})`,
      title: 'Revenue Growth Distribution & Studio Benchmark',
      subtitle: 'Grafik Batang Komparasi Kontribusi Omset Studio & Tren Rolling Bulanan',
      periodLabel: params.periodLabel,
      barChart: {
        title: 'Studio Revenue Ranking (USD & IDR)',
        items: params.standings.map((r, idx) => ({
          label: r.studioId,
          subLabel: r.platforms.join(', '),
          value: r.periodRevenueUsd,
          displayValue: `${formatUSD(r.periodRevenueUsd)} · ${formatIDR(r.periodRevenueIdr)}`,
          pct: Math.round(
            (r.periodRevenueUsd / Math.max(1, topStudio?.periodRevenueUsd ?? 1)) * 100
          ),
          tone: idx === 0 ? 'royal' : idx < 3 ? 'emerald' : 'slate',
        })),
      },
    },
  ];
}

export function buildOverviewExportSlides(params: {
  periodLabel: string;
  fxRate: number;
  rows: ReadonlyArray<{
    no: number;
    studioId: StudioId;
    coordinator: string;
    kasTabunganIdr: number;
    danaTertahanIdr: number;
    totalEquityIdr: number;
  }>;
  totalProjects: number;
  inProgress: number;
  delivered: number;
}): ExecutiveSlideSpec[] {
  const totalKas = safeIDR(params.rows.reduce((s, r) => s + r.kasTabunganIdr, 0));
  const totalTertahan = safeIDR(
    params.rows.reduce((s, r) => s + r.danaTertahanIdr, 0)
  );
  const totalEq = safeIDR(params.rows.reduce((s, r) => s + r.totalEquityIdr, 0));

  return [
    {
      id: 'overview-kas-equity',
      badge: 'EXECUTIVE OVERVIEW · POSISI KAS & EKUITAS',
      title: `Posisi Kas + Ekuitas Usaha — ${params.periodLabel}`,
      subtitle: `Ranking Konsolidasi Kas Tabungan, Dana Tertahan & Total Equity`,
      periodLabel: params.periodLabel,
      heroCards: [
        {
          variant: 'royal',
          label: 'Total Kas + Ekuitas Usaha',
          value: formatIDR(totalEq),
          subValue: `Setara ${formatUSD(safeUSD(totalEq / params.fxRate))}`,
          badge: `${params.rows.length} Studio`,
        },
        {
          variant: 'emerald',
          label: 'Kas Tabungan / Bank',
          value: formatIDR(totalKas),
          subValue: `Tertahan Platform: ${formatIDR(totalTertahan)}`,
        },
        {
          variant: 'slate',
          label: 'Skala Operasional',
          value: `${params.totalProjects} Orders`,
          subValue: `${params.delivered} Done · ${params.inProgress} WIP`,
        },
      ],
      tables: [
        {
          title: 'Tabel Posisi Kas + Ekuitas Usaha',
          columns: [
            { label: 'NO', align: 'center' },
            { label: 'STUDIO', align: 'left' },
            { label: 'KOORDINATOR', align: 'left' },
            { label: 'KAS TABUNGAN', align: 'right' },
            { label: 'DANA TERTAHAN', align: 'right' },
            { label: 'TOTAL EQUITY (Rp)', align: 'right' },
            { label: 'Ekuivalen ($)', align: 'right' },
          ],
          rows: params.rows.map((r) => [
            String(r.no).padStart(2, '0'),
            r.studioId,
            r.coordinator,
            formatIDR(r.kasTabunganIdr),
            formatIDR(r.danaTertahanIdr),
            formatIDR(r.totalEquityIdr),
            formatUSD(safeUSD(r.totalEquityIdr / params.fxRate)),
          ]),
          footerRow: [
            '',
            `GRAND TOTAL (${params.rows.length} Studio)`,
            '',
            formatIDR(totalKas),
            formatIDR(totalTertahan),
            formatIDR(totalEq),
            formatUSD(safeUSD(totalEq / params.fxRate)),
          ],
        },
      ],
    },
  ];
}

export function buildForecastingExportSlides(params: {
  studioId: StudioId;
  activeMonth: MonthKey;
  fxRate: number;
  record: StudioMonthlyRecord;
  totalEquityIdr: number;
  totalRevenueUsd: number;
  totalRevenueIdr: number;
  expenseTotalIdr: number;
  projectedNetIdr: number;
}): ExecutiveSlideSpec[] {
  return [
    {
      id: 'ff-two-col',
      badge: `FINANCIAL FORECASTING · ${params.studioId}`,
      title: `Financial Forecasting — ${params.studioId} (${params.activeMonth})`,
      subtitle: `Koordinator: ${params.record.coordinator} · Standarisasi Kurs Rp ${params.fxRate.toLocaleString('id-ID')}/USD`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: params.projectedNetIdr >= 0 ? 'royal' : 'slate',
          label: 'Estimasi Laba (Net Cashflow)',
          value: formatIDR(params.projectedNetIdr),
          subValue: `Omset ${formatIDR(params.totalRevenueIdr)} − Pengeluaran ${formatIDR(params.expenseTotalIdr)}`,
          badge: params.projectedNetIdr >= 0 ? 'PROFIT' : 'DEFISIT',
        },
        {
          variant: 'emerald',
          label: 'Total Kas Tabungan (Bank)',
          value: formatIDR(params.record.equity.kas_bank),
          subValue: `Dana Tertahan: ${formatIDR(params.record.equity.aset_tertahan)}`,
        },
        {
          variant: 'lime',
          label: 'Total Equity Studio',
          value: formatIDR(params.totalEquityIdr),
          subValue: `Setara ${formatUSD(safeUSD(params.totalEquityIdr / params.fxRate))}`,
        },
      ],
      twoColumn: {
        leftTitle: 'Estimasi Pengeluaran Bulanan',
        leftBadge: formatIDR(params.expenseTotalIdr),
        leftItems: params.record.expenseGroups.map((grp) => {
          const sum = grp.items.reduce((s, it) => s + safeNonNegNum(it.amount), 0);
          const paid = grp.items
            .filter((i) => i.is_paid)
            .reduce((s, i) => s + safeNonNegNum(i.amount), 0);
          return {
            label: `${grp.title} (${grp.items.length} pos)`,
            value: formatIDR(sum),
            sub: `Paid: ${formatIDR(paid)}`,
            tone: 'neutral',
          };
        }),
        leftTotal: {
          label: 'TOTAL PENGELUARAN',
          value: formatIDR(params.expenseTotalIdr),
        },
        rightTitle: 'Estimasi Pendapatan (W1–W4 Accounts)',
        rightBadge: `${formatUSD(params.totalRevenueUsd)} (${formatIDR(params.totalRevenueIdr)})`,
        rightItems: params.record.accounts.map((acc) => {
          const mUsd = getAccountMonthlyUsd(acc);
          return {
            label: `${acc.name} (${acc.platform})`,
            value: formatUSD(mUsd),
            sub: `${formatIDR(mUsd * params.fxRate)} · W1 $${acc.w1} · W2 $${acc.w2} · W3 $${acc.w3} · W4 $${acc.w4}`,
            tone: 'positive',
          };
        }),
        rightTotal: {
          label: 'TOTAL PENDAPATAN',
          value: `${formatUSD(params.totalRevenueUsd)} (${formatIDR(params.totalRevenueIdr)})`,
        },
      },
      notes:
        params.record.notes.map((n) => n.text).filter(Boolean).length > 0
          ? params.record.notes.map((n) => n.text).filter(Boolean)
          : [`Belum ada catatan tambahan untuk ${params.studioId}.`],
    },
  ];
}

export function buildDailySheetExportSlides(params: {
  studioId: StudioId;
  activeMonth: MonthKey;
  fxRate: number;
  accountScopeLabel: string;
  earnUSD: number;
  boostUSD: number;
  partialUSD: number;
  milestoneUSD: number;
  queueCount: number;
  doneCount: number;
  vgenPaymentsUSD: number;
  paypalUSD: number;
  inboxEntries: ReadonlyArray<InboxProgressEntry>;
  orderEntries: ReadonlyArray<OrderProgressEntry>;
  accountPlatforms: Record<string, string>;
}): ExecutiveSlideSpec[] {
  const totalPay = safeUSD(params.vgenPaymentsUSD + params.paypalUSD);
  const vgenPct =
    totalPay > 0 ? Math.round((params.vgenPaymentsUSD / totalPay) * 100) : 0;
  const paypalPct = totalPay > 0 ? 100 - vgenPct : 0;

  return [
    {
      id: 'daily-counter',
      badge: `DAILY SHEET ADMIN · ${params.studioId}`,
      title: `Studio Order Auto-Counter & Payment Share (${params.accountScopeLabel})`,
      subtitle: `${params.activeMonth} · Auto Fee: VGen -10%, PayPal (VGen) -10%, Fiverr -20%, Etsy -35%`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: 'royal',
          label: 'Milestone Total (Earn + Partial + Boost)',
          value: formatUSD(params.milestoneUSD),
          subValue: formatIDR(params.milestoneUSD * params.fxRate),
          badge: `${params.doneCount} Done · ${params.queueCount} Queue`,
        },
        {
          variant: 'emerald',
          label: 'Earn (Completed Orders)',
          value: formatUSD(params.earnUSD),
          subValue: `Boost/Tip: ${formatUSD(params.boostUSD)} · Partial: ${formatUSD(params.partialUSD)}`,
        },
        {
          variant: 'lime',
          label: 'VGen vs PayPal Share',
          value: `VGen ${vgenPct}% / PayPal ${paypalPct}%`,
          subValue: `VGen ${formatUSD(params.vgenPaymentsUSD)} · PayPal ${formatUSD(params.paypalUSD)}`,
        },
      ],
      barChart: {
        title: 'Payment Rail Distribution (VGen Payments vs PayPal)',
        items: [
          {
            label: 'VGen Payments',
            subLabel: `${vgenPct}% Share (-10% VGen Fee)`,
            value: params.vgenPaymentsUSD,
            displayValue: `${formatUSD(params.vgenPaymentsUSD)} (${formatIDR(params.vgenPaymentsUSD * params.fxRate)})`,
            pct: vgenPct,
            tone: 'royal',
          },
          {
            label: 'PayPal (VGen Rail)',
            subLabel: `${paypalPct}% Share (-10% VGen PayPal Cut)`,
            value: params.paypalUSD,
            displayValue: `${formatUSD(params.paypalUSD)} (${formatIDR(params.paypalUSD * params.fxRate)})`,
            pct: paypalPct,
            tone: 'emerald',
          },
        ],
      },
    },
    {
      id: 'daily-inbox-orders',
      badge: `INBOX & ORDER RECAP · ${params.studioId}`,
      title: 'Inbox Progress (Auto-Fee Net) & Active Order Pipeline',
      subtitle: `Potongan Fee Otomatis Berdasar Platform & Payment Rail`,
      periodLabel: params.activeMonth,
      tables: [
        {
          title: 'Inbox Progress (Agreed -> Net Real After Fee)',
          columns: [
            { label: 'WEEK', align: 'center' },
            { label: 'CLIENT', align: 'left' },
            { label: 'PRODUCT', align: 'left' },
            { label: 'RAIL', align: 'left' },
            { label: 'AGREED ($)', align: 'right' },
            { label: 'FEE RULE', align: 'center' },
            { label: 'NET REAL ($)', align: 'right' },
            { label: 'STATUS', align: 'center' },
          ],
          rows: params.inboxEntries.slice(0, 8).map((inb) => {
            const plat = params.accountPlatforms[inb.accountId] ?? 'VGen';
            const feeBadge =
              plat === 'Fiverr'
                ? '-20% Fiverr'
                : plat === 'Etsy'
                  ? '-35% Etsy'
                  : inb.paymentMethod === 'Paypal'
                    ? '-10% VGen (PayPal)'
                    : '-10% VGen';
            return [
              `W${inb.week}`,
              inb.clientName,
              inb.product,
              inb.paymentMethod,
              formatUSD(inb.agreedValueUSD),
              feeBadge,
              formatUSD(inb.realValueUSD),
              inb.status,
            ];
          }),
        },
        {
          title: 'Order Progress Snapshot',
          columns: [
            { label: 'CLIENT', align: 'left' },
            { label: 'PRODUCT', align: 'left' },
            { label: 'EXECUTOR', align: 'left' },
            { label: 'DEADLINE', align: 'center' },
            { label: 'REAL ($)', align: 'right' },
            { label: 'STATUS', align: 'center' },
          ],
          rows: params.orderEntries.slice(0, 8).map((o) => [
            o.clientName,
            o.product,
            `${o.executorType} (${o.talent1})`,
            o.deadlineDate,
            formatUSD(o.realValueUSD),
            o.isDone ? 'DONE ✓' : o.status,
          ]),
        },
      ],
    },
  ];
}

export function buildHouseholdExportSlides(params: {
  activeMonth: MonthKey;
  fxRate: number;
  totalEstimasiPengeluaran: number;
  totalEstimasiPendapatan: number;
  estimasiLaba: number;
  kasAwalJenius: number;
  danaTerpakai: number;
  totalKasRumahTangga: number;
  tabunganJenius: number;
  tabunganTunai: number;
  expenseCategories: ReadonlyArray<{ category: string; estimasi: number; aktual: number }>;
  incomes: ReadonlyArray<{ label: string; amount: number; checked: boolean }>;
}): ExecutiveSlideSpec[] {
  return [
    {
      id: 'household-ff',
      badge: 'FINANCIAL RUMAH TANGGA SANTER WORKSPACE',
      title: 'FF Rumah Tangga Santer Workspace — Pengeluaran vs Kontribusi Unit',
      subtitle: `Periode ${params.activeMonth} · Kurs Rp ${params.fxRate.toLocaleString('id-ID')}/USD`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: 'royal',
          label: 'Total Kas Rumah Tangga',
          value: formatIDR(params.totalKasRumahTangga),
          subValue: `Jenius ${formatIDR(params.tabunganJenius)} · Tunai ${formatIDR(params.tabunganTunai)}`,
          badge: `Kas Awal ${formatIDR(params.kasAwalJenius)}`,
        },
        {
          variant: 'emerald',
          label: 'Estimasi Laba FF Rumah Tangga',
          value: formatIDR(params.estimasiLaba),
          subValue: `Kontribusi ${formatIDR(params.totalEstimasiPendapatan)} − Estimasi ${formatIDR(params.totalEstimasiPengeluaran)}`,
          badge: params.estimasiLaba >= 0 ? 'SURPLUS' : 'DEFISIT',
        },
        {
          variant: 'lime',
          label: 'Dana Terpakai / Realisasi',
          value: formatIDR(params.danaTerpakai),
          subValue: `Tersinkron ke Kas Operasional Rumah Tangga`,
        },
      ],
      twoColumn: {
        leftTitle: 'Estimasi Pengeluaran (7 Kategori)',
        leftBadge: formatIDR(params.totalEstimasiPengeluaran),
        leftItems: params.expenseCategories.map((c) => ({
          label: c.category,
          value: formatIDR(c.estimasi),
          sub: `Posting Aktual: ${formatIDR(c.aktual)}`,
          tone: c.aktual > 0 ? 'negative' : 'neutral',
        })),
        leftTotal: {
          label: 'TOTAL ESTIMASI PENGELUARAN',
          value: formatIDR(params.totalEstimasiPengeluaran),
        },
        rightTitle: 'Kontribusi Unit Santer Workspace',
        rightBadge: formatIDR(params.totalEstimasiPendapatan),
        rightItems: params.incomes.map((inc) => ({
          label: inc.label,
          value: formatIDR(inc.amount),
          sub: inc.checked ? 'Sudah Disetor ✓' : 'Belum Disetor',
          tone: 'positive',
        })),
        rightTotal: {
          label: 'TOTAL KONTRIBUSI STUDIO',
          value: formatIDR(params.totalEstimasiPendapatan),
        },
      },
    },
  ];
}

export function buildWeeklyExportSlides(params: {
  studioId: StudioId;
  activeMonth: MonthKey;
  activeWeekLabel: string;
  fxRate: number;
  accounts: StudioMonthlyRecord['accounts'];
  monthlyTrend: ReadonlyArray<{ label: string; usd: number }>;
  studioTotalUsd: number;
}): ExecutiveSlideSpec[] {
  const totalIdr = safeIDR(params.studioTotalUsd * params.fxRate);
  return [
    {
      id: 'weekly-omset',
      badge: `WEEKLY REPORT · ${params.studioId}`,
      title: `Omset Mingguan (W1–W4) — ${params.studioId} (${params.activeMonth})`,
      subtitle: `Fokus ${params.activeWeekLabel} · Kurs Rp ${params.fxRate.toLocaleString('id-ID')}/USD`,
      periodLabel: `${params.activeWeekLabel} · ${params.activeMonth}`,
      heroCards: [
        {
          variant: 'royal',
          label: `Total Omset ${params.studioId}`,
          value: formatUSD(params.studioTotalUsd),
          subValue: formatIDR(totalIdr),
          badge: `${params.accounts.length} Akun`,
          sparkBars: params.monthlyTrend.map((t, i) => ({
            label: t.label,
            value: t.usd,
            displayValue: formatUSD(t.usd),
            highlight: i === params.monthlyTrend.length - 1,
          })),
        },
        {
          variant: 'emerald',
          label: 'Top Akun Studio',
          value:
            [...params.accounts].sort(
              (a, b) => getAccountMonthlyUsd(b) - getAccountMonthlyUsd(a)
            )[0]?.name ?? '-',
          subValue: formatUSD(
            Math.max(0, ...params.accounts.map((a) => getAccountMonthlyUsd(a)))
          ),
        },
      ],
      tables: [
        {
          title: 'Breakdown Omset Akun (W1–W4)',
          columns: [
            { label: 'AKUN / PIC', align: 'left' },
            { label: 'PLATFORM', align: 'left' },
            { label: 'W1', align: 'right' },
            { label: 'W2', align: 'right' },
            { label: 'W3', align: 'right' },
            { label: 'W4', align: 'right' },
            { label: 'TOTAL (USD)', align: 'right' },
            { label: 'TOTAL (IDR)', align: 'right' },
          ],
          rows: params.accounts.map((acc) => {
            const mUsd = getAccountMonthlyUsd(acc);
            return [
              acc.name,
              acc.platform,
              formatUSD(acc.w1),
              formatUSD(acc.w2),
              formatUSD(acc.w3),
              formatUSD(acc.w4),
              formatUSD(mUsd),
              formatIDR(mUsd * params.fxRate),
            ];
          }),
          footerRow: [
            `TOTAL ${params.studioId}`,
            '',
            formatUSD(params.accounts.reduce((s, a) => s + a.w1, 0)),
            formatUSD(params.accounts.reduce((s, a) => s + a.w2, 0)),
            formatUSD(params.accounts.reduce((s, a) => s + a.w3, 0)),
            formatUSD(params.accounts.reduce((s, a) => s + a.w4, 0)),
            formatUSD(params.studioTotalUsd),
            formatIDR(totalIdr),
          ],
        },
      ],
    },
  ];
}

export function buildMonthlyExportSlides(params: {
  studioId: StudioId;
  activeMonth: MonthKey;
  fxRate: number;
  record: StudioMonthlyRecord;
  monthlyTrend: ReadonlyArray<{ label: string; usd: number }>;
  totalUsd: number;
  totalEquityIdr: number;
}): ExecutiveSlideSpec[] {
  const totalIdr = safeIDR(params.totalUsd * params.fxRate);
  const expTotal = getStudioExpenseTotalsIdr(params.record.expenseGroups).total;
  const w1 = getStudioWeeklyUsd(params.record, 'w1');
  const w2 = getStudioWeeklyUsd(params.record, 'w2');
  const w3 = getStudioWeeklyUsd(params.record, 'w3');
  const w4 = getStudioWeeklyUsd(params.record, 'w4');
  const trendRangeText =
    params.monthlyTrend.length >= 2
      ? `${params.monthlyTrend[0].label}–${params.monthlyTrend[params.monthlyTrend.length - 1].label}`
      : params.activeMonth;

  return [
    {
      id: 'monthly-omset-growth',
      badge: `MONTHLY REPORT · ${params.studioId}`,
      title: `Monthly Performance & Growth (${trendRangeText}) — ${params.studioId}`,
      subtitle: `Koordinator: ${params.record.coordinator} · Kurs Rp ${params.fxRate.toLocaleString('id-ID')}/USD`,
      periodLabel: params.activeMonth,
      heroCards: [
        {
          variant: 'royal',
          label: `Total Omset (${params.activeMonth})`,
          value: formatUSD(params.totalUsd),
          subValue: formatIDR(totalIdr),
          badge: `${params.record.accounts.length} Akun`,
          sparkBars: params.monthlyTrend.map((t, idx) => ({
            label: t.label,
            value: t.usd,
            displayValue: formatUSD(t.usd),
            highlight: idx === params.monthlyTrend.length - 1,
          })),
        },
        {
          variant: 'emerald',
          label: 'Total Equity Studio',
          value: formatIDR(params.totalEquityIdr),
          subValue: `Estimasi Beban: ${formatIDR(expTotal)}`,
        },
        {
          variant: 'lime',
          label: 'Akumulasi Mingguan',
          value: `W1–W4`,
          subValue: `${formatUSD(w1)} / ${formatUSD(w2)} / ${formatUSD(w3)} / ${formatUSD(w4)}`,
        },
      ],
      tables: [
        {
          title: `Omset per Akun (${params.activeMonth})`,
          columns: [
            { label: 'AKUN / LEAD', align: 'left' },
            { label: 'PLATFORM', align: 'left' },
            { label: 'W1', align: 'right' },
            { label: 'W2', align: 'right' },
            { label: 'W3', align: 'right' },
            { label: 'W4', align: 'right' },
            { label: 'TOTAL (USD)', align: 'right' },
            { label: 'TOTAL (IDR)', align: 'right' },
          ],
          rows: params.record.accounts.map((acc) => {
            const mUsd = getAccountMonthlyUsd(acc);
            return [
              acc.name,
              acc.platform,
              formatUSD(acc.w1),
              formatUSD(acc.w2),
              formatUSD(acc.w3),
              formatUSD(acc.w4),
              formatUSD(mUsd),
              formatIDR(mUsd * params.fxRate),
            ];
          }),
          footerRow: [
            'TOTAL STUDIO',
            '',
            formatUSD(w1),
            formatUSD(w2),
            formatUSD(w3),
            formatUSD(w4),
            formatUSD(params.totalUsd),
            formatIDR(totalIdr),
          ],
        },
      ],
      notes: params.record.notes.map((n) => n.text).filter(Boolean),
    },
  ];
}

export function buildFallbackSlidesFromDocSections(params: {
  docTitle: string;
  docSubtitle?: string;
  docSections: readonly DocSectionSpec[];
}): ExecutiveSlideSpec[] {
  if (params.docSections.length === 0) {
    return [
      {
        id: 'summary-fallback',
        badge: 'SANTER WORKSPACE • LAPORAN BULANAN',
        title: params.docTitle,
        subtitle: params.docSubtitle,
        periodLabel: 'Laporan Bulanan',
      },
    ];
  }

  return params.docSections.map((sec, idx) => ({
    id: `fallback-${idx + 1}`,
    badge: `HALAMAN ${String(idx + 1).padStart(2, '0')}`,
    title: idx === 0 ? params.docTitle : sec.heading,
    subtitle: idx === 0 ? `${sec.heading}${params.docSubtitle ? ` · ${params.docSubtitle}` : ''}` : params.docSubtitle,
    periodLabel: `Slide ${idx + 1} / ${params.docSections.length}`,
    heroCards: sec.metrics
      ?.slice(0, 3)
      .map((m, mIdx) => ({
        variant: mIdx === 0 ? 'royal' : mIdx === 1 ? 'emerald' : 'slate',
        label: m.label,
        value: m.value,
      })),
    tables:
      sec.tableHeaders && sec.tableRows && sec.tableHeaders.length > 0
        ? [
            {
              title: sec.heading,
              columns: sec.tableHeaders.map((h) => ({
                label: h,
                align: /idr|usd|total|nominal|estimasi|jumlah|valuasi/i.test(h)
                  ? 'right'
                  : 'left',
              })),
              rows: sec.tableRows.slice(0, 16),
            },
          ]
        : undefined,
    notes: sec.notes,
  }));
}
