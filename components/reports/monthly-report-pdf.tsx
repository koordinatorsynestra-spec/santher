'use client';

import React from 'react';
import {
  Circle,
  Document,
  Font,
  Image,
  Line,
  Page,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  pdf,
} from '@react-pdf/renderer';
import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  formatIDR,
  formatUSD,
  getEquityItemProofList,
  isEquityItemCountedValid,
  isRealProofImageUrl,
  safeIDR,
  safeUSD,
  type EquityItemCategory,
  type EquityProofShot,
  type MonthKey,
  type StudioEquityItem,
} from '@/lib/workspace-store';
import type { ExecutiveUnitRecord } from '@/lib/executive-report-engine';
import {
  calculateStudioFFSummary,
  roundIdr,
  summarizeStudioMonthly,
} from '@/lib/finance-engine';
import {
  buildDetailedStudioCpmLayout,
  buildSmoothRadialGlowPngDataUri,
  buildStudioRollingMrgSeries,
  buildStudioWeeklySeries,
  buildWeeklyRevenueStreamsForStudio,
  computeNotesTypography,
  computeOverviewScaleSummary,
  computeRevenueBlockLayout,
  computeStudioBottomRightMetrics,
  computeStudioVerticalProportions,
  computeWeeklyMarketBreakdown,
  getWeekUsdFromValues,
  resolveMonthlyDeckFontSpec,
  resolveMonthlyDeckTemplate,
  resolveWeeklyStudioNotes,
  type DetailedCpmCategoryBlock,
  type LiveRevenueByPeriodAndStudio,
  type MonthlyDeckFontMode,
  type MonthlyDeckFontSpec,
  type MonthlyDeckPalette,
  type MonthlyDeckStyleTokens,
  type MonthlyDeckTemplateId,
  type MonthlyDeckTemplateSpec,
  type MrgChartPoint,
  type ReportDeckCadence,
  type ReportDeckWeekNumber,
  type WeeklyAccountBreakdownItem,
} from '@/lib/monthly-deck-templates';

Font.registerHyphenationCallback((word) => [word]);

export type MonthlyReportFontFamily = 'Geist' | 'Helvetica';

let registeredOrigin: string | null = null;
let geistReady = false;

export function registerMonthlyReportFonts(
  origin?: string
): MonthlyReportFontFamily {
  if (!origin) return geistReady ? 'Geist' : 'Helvetica';
  const base = origin.replace(/\/$/, '');
  if (registeredOrigin === base && geistReady) {
    return 'Geist';
  }
  try {
    Font.register({
      family: 'Geist',
      fonts: [
        { src: `${base}/fonts/Geist-Regular.ttf`, fontWeight: 400 },
        { src: `${base}/fonts/Geist-Medium.ttf`, fontWeight: 500 },
        { src: `${base}/fonts/Geist-SemiBold.ttf`, fontWeight: 600 },
        { src: `${base}/fonts/Geist-Bold.ttf`, fontWeight: 700 },
      ],
    });
    Font.registerHyphenationCallback((word) => [word]);
    registeredOrigin = base;
    geistReady = true;
    return 'Geist';
  } catch {
    return 'Helvetica';
  }
}

export interface MonthlyReportMarketItem {
  market: string;
  usd: number;
  pct: number;
  accountCount: number;
}

export interface MonthlyReportStudioSlideItem extends ExecutiveUnitRecord {
  logoUrl?: string;
  equityItems?: readonly StudioEquityItem[];
  weeklyAccounts?: readonly WeeklyAccountBreakdownItem[];
  weeklyNotes?: readonly string[];
  prevMonthW4Usd?: number;
}

export interface MonthlyReportPdfProps {
  activeMonth: MonthKey;
  activePeriodKey?: string;
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio;
  reportCadence?: ReportDeckCadence;
  selectedWeek?: ReportDeckWeekNumber;
  templateId?: MonthlyDeckTemplateId;
  fontMode?: MonthlyDeckFontMode;
  brandLogoUrl?: string;
  teamCoverUrl?: string;
  fontFamily?: MonthlyReportFontFamily;
  fxRate?: number;
  units: readonly MonthlyReportStudioSlideItem[];
  markets: readonly MonthlyReportMarketItem[];
  totalUsahaLabel: string;
  totalTeamMembers: number;
  includeCoverAndOverview?: boolean;
  includeOmsetTable?: boolean;
  includeKasEquityTable?: boolean;
  includeStudioSlides?: boolean;
  includeProofAppendix?: boolean;
}

// ============================================================================
// EXACT 16:9 WIDESCREEN CANVAS (297mm x 167mm = 841.89pt x 473.56pt)
// ============================================================================
const PAGE_W = 842;
const PAGE_H = 474;

export function isRasterImageUrl(url?: string | null): url is string {
  if (!isRealProofImageUrl(url)) return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('/') ||
    lower.startsWith('data:image/')
  );
}

export function isProofVerified(item: StudioEquityItem): boolean {
  return isEquityItemCountedValid(item);
}

function getInitials(name: string): string {
  return name
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 2)
    .toUpperCase();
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

/**
 * Legacy helper preserved for backward-compatible unit test imports.
 */
export function computeOverviewDonutMetrics(
  units: readonly MonthlyReportStudioSlideItem[],
  markets: readonly MonthlyReportMarketItem[]
): Array<{
  id: string;
  label: string;
  sub: string;
  pct: number;
  color: string;
}> {
  const sortedByRev = [...units].sort(
    (a, b) => b.activeMonthUsd - a.activeMonthUsd
  );
  const totalUsd = safeUSD(
    sortedByRev.reduce((s, u) => s + u.activeMonthUsd, 0)
  );
  const vgen =
    markets.find((m) => m.market.toLowerCase() === 'vgen') ?? markets[0];
  const vgenPct =
    vgen && totalUsd > 0
      ? Math.min(100, Math.round((vgen.usd / totalUsd) * 100))
      : 0;
  const top3Usd = sortedByRev
    .slice(0, 3)
    .reduce((s, u) => s + u.activeMonthUsd, 0);
  const top3Pct =
    totalUsd > 0 ? Math.min(100, Math.round((top3Usd / totalUsd) * 100)) : 0;

  let totalPos = 0;
  let verifiedPos = 0;
  for (const u of units) {
    const items = u.equityItems ?? [];
    totalPos += items.length;
    verifiedPos += items.filter(isEquityItemCountedValid).length;
  }
  const verifiedPct =
    totalPos > 0 ? Math.round((verifiedPos / totalPos) * 100) : 100;

  const surplusUnits = units.filter((u) => {
    const ff = calculateStudioFFSummary(
      [{ nominal: u.ffPengeluaranIDR }],
      [{ nominal: u.ffPendapatanIDR }]
    );
    return ff.netProfitIdr >= 0;
  }).length;
  const surplusPct =
    units.length > 0 ? Math.round((surplusUnits / units.length) * 100) : 0;

  return [
    {
      id: 'vgen',
      label: `Dominasi ${vgen?.market ?? 'VGen'}`,
      sub: formatUSD(vgen?.usd ?? 0),
      pct: vgenPct,
      color: '#7E5A79',
    },
    {
      id: 'top3',
      label: 'Kontribusi Top 3',
      sub: formatUSD(top3Usd),
      pct: top3Pct,
      color: '#9B7696',
    },
    {
      id: 'ss',
      label: 'Pos Terverifikasi',
      sub: `${verifiedPos}/${totalPos || units.length} Pos`,
      pct: verifiedPct,
      color: '#1F7A5A',
    },
    {
      id: 'surplus',
      label: 'Unit Surplus FF',
      sub: `${surplusUnits}/${units.length} Unit Surplus`,
      pct: surplusPct,
      color: '#6E5A8A',
    },
  ];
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

export interface CondensedFFGroup {
  id: string;
  title: string;
  subtotalIdr: number;
  rolledUp: boolean;
  itemCount: number;
  paidCount: number;
  rows: Array<{
    id: string;
    label: string;
    amountIdr: number;
    isPaid: boolean;
  }>;
}

/**
 * Preserved export for backward compatibility with existing tests.
 */
export function buildAntiOverflowFFGroups(
  groups: ExecutiveUnitRecord['ffExpenseGroups'],
  maxTotalLines = 21
): CondensedFFGroup[] {
  const normalized: CondensedFFGroup[] = groups
    .map((g) => {
      const subtotalIdr = roundIdr(
        g.items.reduce((s, it) => s + safeIDR(it.amount), 0)
      );
      const paidCount = g.items.filter((it) => it.isPaid).length;
      return {
        id: g.id,
        title: g.title,
        subtotalIdr,
        rolledUp: false,
        itemCount: g.items.length,
        paidCount,
        rows: g.items.map((it) => ({
          id: it.id,
          label: it.subGroup ? `${it.subGroup} · ${it.name}` : it.name,
          amountIdr: safeIDR(it.amount),
          isPaid: it.isPaid,
        })),
      };
    })
    .filter((g) => g.itemCount > 0 || g.subtotalIdr > 0);

  const countLines = (list: CondensedFFGroup[]) =>
    list.reduce((sum, g) => sum + 1 + (g.rolledUp ? 0 : g.rows.length), 0);

  if (countLines(normalized) <= maxTotalLines) {
    return normalized;
  }

  const condensed = normalized.map((g) => ({ ...g, rows: [...g.rows] }));
  const byLargest = [...condensed].sort(
    (a, b) => b.rows.length - a.rows.length
  );

  for (const target of byLargest) {
    if (countLines(condensed) <= maxTotalLines) break;
    if (target.rows.length <= 2) continue;
    target.rolledUp = true;
    target.rows = [];
  }

  return condensed;
}

interface PdfFontHelpers {
  hReg: { fontFamily: string };
  hBold: { fontFamily: string; fontWeight?: number };
  hItalic: { fontFamily: string };
  bReg: { fontFamily: string };
  bSemi: { fontFamily: string; fontWeight?: number };
  bBold: { fontFamily: string; fontWeight?: number };
  nReg: { fontFamily: string };
  nBold: { fontFamily: string; fontWeight?: number };
}

function buildFontHelpers(F: MonthlyDeckFontSpec): PdfFontHelpers {
  return {
    hReg: { fontFamily: F.pdfHeadingRegular },
    hBold: {
      fontFamily: F.pdfHeadingBold,
      ...(F.pdfHeadingBoldWeight ? { fontWeight: F.pdfHeadingBoldWeight } : {}),
    },
    hItalic: { fontFamily: F.pdfHeadingItalic },
    bReg: { fontFamily: F.pdfBodyRegular },
    bSemi: {
      fontFamily: F.pdfBodySemiBold,
      ...(F.pdfBodySemiWeight ? { fontWeight: F.pdfBodySemiWeight } : {}),
    },
    bBold: {
      fontFamily: F.pdfBodyBold,
      ...(F.pdfBodyBoldWeight ? { fontWeight: F.pdfBodyBoldWeight } : {}),
    },
    nReg: { fontFamily: F.pdfNumericRegular },
    nBold: {
      fontFamily: F.pdfNumericBold,
      ...(F.pdfNumericBoldWeight ? { fontWeight: F.pdfNumericBoldWeight } : {}),
    },
  };
}

function createStyles(tpl: MonthlyDeckTemplateSpec, F: MonthlyDeckFontSpec) {
  const P = tpl.palette;
  const ST = tpl.style;
  const fh = buildFontHelpers(F);

  return {
    fh,
    s: StyleSheet.create({
      pageCanvas: {
        width: PAGE_W,
        height: PAGE_H,
        backgroundColor: P.canvasBg,
        fontFamily: F.pdfBodyRegular,
        color: P.ink,
        overflow: 'hidden',
        position: 'relative',
      },
      splitRow: {
        width: PAGE_W,
        height: PAGE_H,
        flexDirection: 'row',
        overflow: 'hidden',
      },
      eyebrowAccent: {
        fontSize: 7.4,
        ...fh.nBold,
        color: P.accent,
        letterSpacing: 1.5,
        textTransform: 'uppercase',
      },
      titleDark: {
        fontSize: 18,
        ...fh.hBold,
        color: P.ink,
        letterSpacing: -0.2,
      },
      periodPill: {
        backgroundColor: P.accentSurface,
        borderRadius: ST.pillRadiusPt,
        borderWidth: ST.borderWidthPt,
        borderColor: P.accentSurfaceBorder,
        paddingHorizontal: 10,
        paddingVertical: 3.5,
      },
      periodPillText: {
        fontSize: 8,
        ...fh.nBold,
        color: P.accentDeep,
      },
      whiteCard: {
        backgroundColor: P.cardBg,
        borderRadius: ST.cardRadiusPt,
        borderWidth: ST.borderWidthPt,
        borderColor: P.border,
        ...(ST.topAccentWidthPt > 0
          ? {
              borderTopWidth: ST.topAccentWidthPt,
              borderTopColor: P.accent,
            }
          : {}),
      },
      subtleCard: {
        backgroundColor: P.subtleSurface,
        borderRadius: ST.cardRadiusPt,
        borderWidth: ST.borderWidthPt,
        borderColor: P.border,
      },
      tableHead: {
        flexDirection: 'row',
        backgroundColor: P.accentSurface,
        borderBottomWidth: ST.borderWidthPt,
        borderBottomColor: P.border,
        paddingHorizontal: 9,
        height: 22,
        alignItems: 'center',
      },
      thText: {
        fontSize: 6.7,
        ...fh.nBold,
        color: P.accentDeep,
        letterSpacing: 0.4,
        textTransform: 'uppercase',
      },
      tableRowEven: {
        flexDirection: 'row',
        borderBottomWidth: 0.8,
        borderBottomColor: P.borderSoft,
        paddingHorizontal: 9,
        height: 24.5,
        alignItems: 'center',
      },
      tableRowAlt: {
        backgroundColor: P.porcelain,
      },
      tableFooter: {
        flexDirection: 'row',
        backgroundColor: P.accentSurface,
        borderTopWidth: 1.5,
        borderTopColor: P.accent,
        paddingHorizontal: 9,
        height: 26,
        alignItems: 'center',
      },
      tdBold: {
        fontSize: 7.7,
        ...fh.bSemi,
        color: P.ink,
      },
      tdNumBold: {
        fontSize: 7.7,
        ...fh.nBold,
        color: P.ink,
      },
      tdMuted: {
        fontSize: 7.4,
        ...fh.bReg,
        color: P.inkSecondary,
      },
      tdNumMuted: {
        fontSize: 7.4,
        ...fh.nReg,
        color: P.inkSecondary,
      },
    }),
  };
}

function CornerBracketsSvg({
  width,
  height,
  color,
}: {
  width: number;
  height: number;
  color: string;
}) {
  const len = 22;
  const sw = 2;
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', top: 0, left: 0 }}
    >
      <Line x1={2} y1={2} x2={len} y2={2} stroke={color} strokeWidth={sw} />
      <Line x1={2} y1={2} x2={2} y2={len} stroke={color} strokeWidth={sw} />
      <Line
        x1={width - len}
        y1={2}
        x2={width - 2}
        y2={2}
        stroke={color}
        strokeWidth={sw}
      />
      <Line
        x1={width - 2}
        y1={2}
        x2={width - 2}
        y2={len}
        stroke={color}
        strokeWidth={sw}
      />
      <Line
        x1={2}
        y1={height - 2}
        x2={len}
        y2={height - 2}
        stroke={color}
        strokeWidth={sw}
      />
      <Line
        x1={2}
        y1={height - len}
        x2={2}
        y2={height - 2}
        stroke={color}
        strokeWidth={sw}
      />
      <Line
        x1={width - len}
        y1={height - 2}
        x2={width - 2}
        y2={height - 2}
        stroke={color}
        strokeWidth={sw}
      />
      <Line
        x1={width - 2}
        y1={height - len}
        x2={width - 2}
        y2={height - 2}
        stroke={color}
        strokeWidth={sw}
      />
    </Svg>
  );
}

function CompactLeftMrgChart({
  julUsd,
  aguUsd,
  sepUsd,
  oktUsd,
  points: customPoints,
  activeMonth,
  fh,
  palette: P,
  styleTokens: ST,
  svgHeight = 84,
  headerGapPt = 3,
  chartW = 172,
}: {
  julUsd: number;
  aguUsd: number;
  sepUsd: number;
  oktUsd: number;
  points?: readonly MrgChartPoint[];
  activeMonth: MonthKey;
  fh: PdfFontHelpers;
  palette: MonthlyDeckPalette;
  styleTokens: MonthlyDeckStyleTokens;
  svgHeight?: number;
  headerGapPt?: number;
  chartW?: number;
}) {
  const points =
    customPoints && customPoints.length > 0
      ? customPoints
      : [
          {
            label: 'Jul',
            monthKey: 'Juli 2026',
            val: julUsd,
            active: activeMonth === 'Juli 2026',
          },
          {
            label: 'Agu',
            monthKey: 'Agustus 2026',
            val: aguUsd,
            active: activeMonth === 'Agustus 2026',
          },
          {
            label: 'Sep',
            monthKey: 'September 2026',
            val: sepUsd,
            active: activeMonth === 'September 2026',
          },
          {
            label: 'Okt',
            monthKey: 'Oktober 2026',
            val: oktUsd,
            active: activeMonth === 'Oktober 2026',
          },
        ];

  const plotTop = 12;
  const plotBottom = svgHeight - 2;
  const plotH = Math.max(36, plotBottom - plotTop);
  const colW = chartW / points.length;
  const barW = points.length >= 5 ? 17 : 22;
  const valFontSize = points.length >= 5 ? 5.6 : 6.1;
  const barRx = Math.min(3.5, ST.innerRadiusPt);
  const maxVal = Math.max(100, ...points.map((p) => p.val));

  const bars = points.map((pt, idx) => {
    const cx = colW * idx + colW / 2;
    const x = cx - barW / 2;
    const barH = pt.val > 0 ? Math.max(5, (pt.val / maxVal) * plotH) : 3;
    const y = plotBottom - barH;
    return { ...pt, idx, x, y, barH };
  });

  return (
    <View
      style={{ width: chartW, alignSelf: 'center', marginTop: headerGapPt }}
    >
      <View style={{ position: 'relative', width: chartW, height: svgHeight }}>
        <Svg
          width={chartW}
          height={svgHeight}
          viewBox={`0 0 ${chartW} ${svgHeight}`}
        >
          {[0, 0.5, 1].map((r, idx) => {
            const y = plotBottom - plotH * r;
            return (
              <Line
                key={idx}
                x1={3}
                y1={y}
                x2={chartW - 3}
                y2={y}
                stroke={r === 0 ? P.border : P.borderSoft}
                strokeWidth={r === 0 ? 1 : 0.7}
              />
            );
          })}
          {bars.map((b) => (
            <Rect
              key={`bar-${b.periodKey ?? b.monthKey}-${b.label}`}
              x={b.x}
              y={b.y}
              width={barW}
              height={b.barH}
              rx={barRx}
              ry={barRx}
              fill={b.active ? P.accent : P.barMuted}
            />
          ))}
        </Svg>

        {bars.map((b) => (
          <View
            key={`lbl-${b.periodKey ?? b.monthKey}-${b.label}`}
            style={{
              position: 'absolute',
              left: b.idx * colW,
              top: Math.max(0, b.y - 10.5),
              width: colW,
              alignItems: 'center',
            }}
          >
            <Text
              style={{
                fontSize: valFontSize,
                ...fh.nBold,
                color: b.active ? P.accentDeep : P.inkSecondary,
                textAlign: 'center',
              }}
            >
              {formatUSD(b.val)}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', width: chartW, marginTop: 2 }}>
        {points.map((pt) => (
          <View
            key={`m-${pt.periodKey ?? pt.monthKey}-${pt.label}`}
            style={{ width: colW }}
          >
            <Text
              style={{
                fontSize: 6.3,
                ...(pt.active ? fh.nBold : fh.bReg),
                color: pt.active ? P.accentDeep : P.inkMicro,
                textAlign: 'center',
              }}
            >
              {pt.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function UnitLogoBox({
  logoUrl,
  name,
  size = 28,
  fh,
  palette: P,
  styleTokens: ST,
}: {
  logoUrl?: string;
  name: string;
  size?: number;
  fh: PdfFontHelpers;
  palette: MonthlyDeckPalette;
  styleTokens: MonthlyDeckStyleTokens;
}) {
  const inner = Math.max(12, size - 6);
  const rad =
    ST.cardRadiusPt === 0 ? 0 : Math.min(ST.innerRadiusPt, Math.round(size * 0.24));

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: rad,
        backgroundColor: '#FFFFFF',
        borderWidth: ST.borderWidthPt,
        borderColor: P.border,
        padding: 2.5,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {isRasterImageUrl(logoUrl) ? (
        <Image
          src={logoUrl}
          style={{ width: inner, height: inner, objectFit: 'contain' }}
        />
      ) : (
        <Text
          style={{
            fontSize: Math.max(7, Math.round(size * 0.32)),
            ...fh.hBold,
            color: P.accentDeep,
          }}
        >
          {getInitials(name)}
        </Text>
      )}
    </View>
  );
}

function StudioColumn3ProofGallery({
  items,
  studioName,
  fh,
  palette: P,
  styleTokens: ST,
  availableHeight = 330,
}: {
  items: readonly StudioEquityItem[];
  studioName: string;
  fh: PdfFontHelpers;
  palette: MonthlyDeckPalette;
  styleTokens: MonthlyDeckStyleTokens;
  availableHeight?: number;
}) {
  const ordered = sortEquityItemsByOrder(items);

  if (ordered.length === 0) {
    return (
      <View
        style={{
          height: availableHeight,
          borderRadius: ST.innerRadiusPt,
          borderWidth: 1,
          borderColor: P.border,
          backgroundColor: P.porcelain,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
        }}
      >
        <Text
          style={{
            fontSize: 7.5,
            ...fh.bReg,
            color: P.inkSecondary,
            textAlign: 'center',
          }}
        >
          Belum ada Pos Saldo tercatat untuk {studioName}.
        </Text>
      </View>
    );
  }

  type GalleryRow =
    | { kind: 'multi'; item: StudioEquityItem; shots: EquityProofShot[] }
    | {
        kind: 'pair';
        entries: Array<{ item: StudioEquityItem; shots: EquityProofShot[] }>;
      };

  const rows: GalleryRow[] = [];
  let pendingPair: Array<{ item: StudioEquityItem; shots: EquityProofShot[] }> =
    [];

  const flushPair = () => {
    if (pendingPair.length > 0) {
      rows.push({ kind: 'pair', entries: pendingPair });
      pendingPair = [];
    }
  };

  for (const item of ordered) {
    const shots = getEquityItemProofList(item);
    if (shots.length >= 2 || ordered.length <= 2) {
      flushPair();
      if (shots.length >= 2) {
        rows.push({ kind: 'multi', item, shots });
      } else {
        rows.push({ kind: 'pair', entries: [{ item, shots }] });
      }
    } else {
      pendingPair.push({ item, shots });
      if (pendingPair.length === 2) {
        flushPair();
      }
    }
  }
  flushPair();

  const rowGap = rows.length >= 5 ? 3.5 : 4.5;
  const totalGaps = Math.max(0, rows.length - 1) * rowGap;
  const usableRowsH = Math.max(120, availableHeight - totalGaps);

  const weights = rows.map((r) => {
    if (r.kind === 'multi') return 1.35;
    const hasShot = r.entries.some((e) => e.shots.length > 0);
    return hasShot ? 1.2 : 0.58;
  });
  const sumWeights = weights.reduce((a, b) => a + b, 0) || 1;

  const isHighDensity =
    ordered.length >= 9 || rows.length >= 5 || availableHeight < 300;
  const headerFont = isHighDensity ? 6.0 : 6.6;
  const amtFont = isHighDensity ? 6.3 : 7.0;
  const padCard = isHighDensity ? 3.2 : 4.5;
  const itemRad = ST.innerRadiusPt;
  const mediaRad = Math.max(0, ST.innerRadiusPt - 2);

  return (
    <View style={{ height: availableHeight, gap: rowGap, overflow: 'hidden' }}>
      {rows.map((row, rIdx) => {
        const allocatedRowH = Math.floor(
          (weights[rIdx] / sumWeights) * usableRowsH
        );

        if (row.kind === 'multi') {
          const { item, shots } = row;
          const mediaH = Math.max(24, allocatedRowH - (padCard * 2 + 13));
          return (
            <View
              key={`mrow-${item.id}`}
              style={{
                height: allocatedRowH,
                borderRadius: itemRad,
                borderWidth: 1,
                borderColor: P.border,
                backgroundColor: '#FFFFFF',
                padding: padCard,
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Text
                  style={{
                    fontSize: headerFont,
                    ...fh.bBold,
                    color: P.ink,
                    flex: 1,
                    maxLines: 1,
                  }}
                >
                  {item.institutionName}
                </Text>
                <Text
                  style={{
                    fontSize: amtFont,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  {formatIDR(item.amountIDR)}
                </Text>
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  gap: 4,
                  height: mediaH,
                }}
              >
                {shots.slice(0, 3).map((shot, sIdx) => (
                  <View
                    key={`${item.id}-s-${sIdx}`}
                    style={{
                      flex: 1,
                      height: mediaH,
                      borderRadius: mediaRad,
                      borderWidth: 1,
                      borderColor: P.borderSoft,
                      backgroundColor: P.porcelain,
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                      padding: 1.5,
                    }}
                  >
                    <Image
                      src={shot.url}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                      }}
                    />
                  </View>
                ))}
              </View>
            </View>
          );
        }

        return (
          <View
            key={`prow-${rIdx}`}
            style={{
              height: allocatedRowH,
              flexDirection: 'row',
              gap: 4.5,
            }}
          >
            {row.entries.map(({ item, shots }) => {
              const hasRealShot = shots.length > 0;
              const verified = isEquityItemCountedValid(item);
              const mediaH = Math.max(20, allocatedRowH - (padCard * 2 + 13));

              if (hasRealShot) {
                return (
                  <View
                    key={item.id}
                    style={{
                      flex: 1,
                      height: allocatedRowH,
                      borderRadius: itemRad,
                      borderWidth: 1,
                      borderColor: P.border,
                      backgroundColor: '#FFFFFF',
                      padding: padCard,
                      justifyContent: 'space-between',
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 3,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: headerFont,
                          ...fh.bBold,
                          color: P.ink,
                          flex: 1,
                          maxLines: 1,
                        }}
                      >
                        {item.institutionName}
                      </Text>
                      <Text
                        style={{
                          fontSize: amtFont - 0.2,
                          ...fh.nBold,
                          color: P.accentDeep,
                        }}
                      >
                        {formatIDR(item.amountIDR)}
                      </Text>
                    </View>

                    <View
                      style={{
                        width: '100%',
                        height: mediaH,
                        borderRadius: mediaRad,
                        borderWidth: 1,
                        borderColor: P.borderSoft,
                        backgroundColor: P.porcelain,
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                        padding: 1.5,
                      }}
                    >
                      <Image
                        src={shots[0].url}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                        }}
                      />
                    </View>
                  </View>
                );
              }

              return (
                <View
                  key={item.id}
                  style={{
                    flex: 1,
                    height: allocatedRowH,
                    borderRadius: itemRad,
                    borderWidth: 1,
                    borderColor: P.border,
                    backgroundColor: '#FFFFFF',
                    paddingHorizontal: padCard + 2,
                    paddingVertical: padCard,
                    justifyContent: 'space-between',
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 3,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 5.5,
                        ...fh.nBold,
                        color: P.accentDeep,
                        backgroundColor: P.accentSurface,
                        paddingHorizontal: 4.5,
                        paddingVertical: 1.2,
                        borderRadius: mediaRad,
                      }}
                    >
                      {categoryTag(item.category)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 5.5,
                        ...fh.nBold,
                        color: verified ? P.surplusInk : P.inkMicro,
                        backgroundColor: verified
                          ? P.surplusBg
                          : P.subtleSurface,
                        paddingHorizontal: 4.5,
                        paddingVertical: 1.2,
                        borderRadius: mediaRad,
                      }}
                    >
                      {verified ? 'TERCATAT ✓' : 'NON-SS'}
                    </Text>
                  </View>

                  <View>
                    <Text
                      style={{
                        fontSize: headerFont,
                        ...fh.bSemi,
                        color: P.inkSecondary,
                        maxLines: 1,
                      }}
                    >
                      {item.institutionName}
                    </Text>
                    <Text
                      style={{
                        fontSize: amtFont + 0.3,
                        ...fh.nBold,
                        color: P.ink,
                        marginTop: 1,
                        maxLines: 1,
                      }}
                    >
                      {formatIDR(item.amountIDR)}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

function PdfCpmCategoryColumn({
  blocks,
  headerFontPt,
  rowFontPt,
  rowHeightPt,
  fh,
  palette: P,
}: {
  blocks: readonly DetailedCpmCategoryBlock[];
  headerFontPt: number;
  rowFontPt: number;
  rowHeightPt: number;
  fh: PdfFontHelpers;
  palette: MonthlyDeckPalette;
}) {
  const safeHeaderTitlePt = Math.min(headerFontPt, 6.2);
  const safeHeaderPctPt = Math.max(5.0, safeHeaderTitlePt - 0.8);
  const safeHeaderAmtPt = Math.min(headerFontPt, 6.3);

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      {blocks.map((cat) => (
        <View key={cat.key}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: P.subtleSurface,
              paddingHorizontal: 7,
              height: rowHeightPt + 2,
              borderBottomWidth: 0.6,
              borderBottomColor: P.border,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 2.5,
                flex: 1,
                minWidth: 0,
                paddingRight: 6,
                overflow: 'hidden',
              }}
            >
              <Text
                style={{
                  fontSize: safeHeaderTitlePt,
                  ...fh.bBold,
                  color: P.accentDeep,
                  flexShrink: 1,
                  maxLines: 1,
                  textOverflow: 'ellipsis',
                }}
              >
                {cat.title}
              </Text>
              <Text
                style={{
                  fontSize: safeHeaderPctPt,
                  ...fh.nReg,
                  color: P.inkMicro,
                  flexShrink: 0,
                }}
              >
                ({cat.sharePct.toFixed(1)}%)
              </Text>
            </View>
            <Text
              style={{
                fontSize: safeHeaderAmtPt,
                ...fh.nBold,
                color: cat.isZeroCollapsed ? P.inkMicro : P.ink,
                flexShrink: 0,
                textAlign: 'right',
              }}
            >
              {formatIDR(cat.subtotalIdr)}
            </Text>
          </View>

          {cat.rows.map((it) => {
            if (it.isMutedZeroSummary) {
              return (
                <View
                  key={it.id}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingHorizontal: 7.5,
                    height: rowHeightPt - 1,
                    borderBottomWidth: 0.5,
                    borderBottomColor: P.borderSoft,
                  }}
                >
                  <Text
                    style={{
                      fontSize: Math.max(5.5, rowFontPt - 0.3),
                      ...fh.bReg,
                      color: P.inkMicro,
                      flex: 1,
                      maxLines: 1,
                    }}
                  >
                    · {it.label}
                  </Text>
                  <Text
                    style={{
                      fontSize: Math.max(5.5, rowFontPt - 0.3),
                      ...fh.nReg,
                      color: P.inkMicro,
                    }}
                  >
                    Rp 0
                  </Text>
                </View>
              );
            }

            return (
              <View
                key={it.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingHorizontal: 7.5,
                  height: rowHeightPt,
                  borderBottomWidth: 0.5,
                  borderBottomColor: P.borderSoft,
                  backgroundColor: it.isTailRollup ? P.porcelain : undefined,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 2.5,
                    flex: 1,
                    paddingRight: 3,
                  }}
                >
                  <Text
                    style={{
                      fontSize: Math.max(5.4, rowFontPt - 0.4),
                      ...fh.bBold,
                      color: it.isPaid ? P.surplusInk : P.inkMicro,
                    }}
                  >
                    {it.isPaid ? '✓' : '·'}
                  </Text>
                  <Text
                    style={{
                      fontSize: rowFontPt,
                      ...(it.isTailRollup || it.isAggregatedAllowance
                        ? fh.bSemi
                        : fh.bReg),
                      color: it.isTailRollup
                        ? P.accentDeep
                        : it.isAggregatedAllowance
                          ? P.ink
                          : P.inkSecondary,
                      flex: 1,
                      maxLines: 1,
                    }}
                  >
                    {it.label}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: rowFontPt,
                    ...(it.isTailRollup || it.isAggregatedAllowance
                      ? fh.nBold
                      : fh.nReg),
                    color: P.ink,
                  }}
                >
                  {formatIDR(it.amountIdr)}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function MonthlyReportPdfDocument({
  activeMonth,
  activePeriodKey,
  liveRevenueByPeriodAndStudio,
  reportCadence = 'monthly',
  selectedWeek = 1,
  templateId = 'helios',
  fontMode = 'auto',
  brandLogoUrl,
  fontFamily = 'Helvetica',
  fxRate = 17000,
  units,
  markets,
  totalUsahaLabel,
  totalTeamMembers,
  includeCoverAndOverview = true,
  includeOmsetTable = true,
  includeKasEquityTable = true,
  includeStudioSlides = true,
  includeProofAppendix = false,
}: MonthlyReportPdfProps) {
  const tpl = resolveMonthlyDeckTemplate(templateId);
  const F = resolveMonthlyDeckFontSpec(tpl.id, fontMode, {
    customSansFamily: fontFamily,
  });
  const P = tpl.palette;
  const ST = tpl.style;
  const isBoardroom = tpl.id === 'boardroom';
  const isMinimal = tpl.id === 'minimal';
  const isEditorial = tpl.id === 'editorial';
  const isNordic = tpl.id === 'nordic';
  const isLedger = tpl.id === 'ledger';
  const { s, fh } = createStyles(tpl, F);
  const smoothGlowUri = buildSmoothRadialGlowPngDataUri(P.accent);

  const isWeekly = reportCadence === 'weekly';
  const weekNum: ReportDeckWeekNumber = selectedWeek;
  const weekLabel = `Week ${weekNum}`;
  const periodDisplayLabel = isWeekly
    ? `${activeMonth} · ${weekLabel}`
    : activeMonth;
  const periodUpperLabel = isWeekly
    ? `${activeMonth.toUpperCase()} · WEEK ${weekNum}`
    : activeMonth.toUpperCase();
  const cadenceUpperLabel = isWeekly ? 'WEEKLY REPORT' : 'MONTHLY REPORT';
  const omzetHeroLabel = isWeekly
    ? `Total Omzet Mingguan (${weekLabel})`
    : 'Total Omzet Bulanan';
  const omzetHeroSubtitle = isWeekly
    ? `Akumulasi realisasi omzet seluruh unit Santer Workspace (${weekLabel} · ${activeMonth})`
    : `Akumulasi realisasi omzet seluruh unit Santer Workspace (${activeMonth})`;

  const getUnitHeadlineUsd = (u: MonthlyReportStudioSlideItem): number =>
    isWeekly
      ? getWeekUsdFromValues(
          { w1: u.w1Usd, w2: u.w2Usd, w3: u.w3Usd, w4: u.w4Usd },
          weekNum
        )
      : u.activeMonthUsd;

  const omsetSorted = [...units].sort(
    (a, b) => getUnitHeadlineUsd(b) - getUnitHeadlineUsd(a)
  );
  const equitySorted = [...units].sort((a, b) => b.totalEquity - a.totalEquity);
  const studioDeckOrder = sortUnitsForMonthlyDeck(units);

  const monthlyAgg = summarizeStudioMonthly(
    omsetSorted.map((u) => ({
      w1: u.w1Usd,
      w2: u.w2Usd,
      w3: u.w3Usd,
      w4: u.w4Usd,
    })),
    fxRate
  );
  const w1Sum = monthlyAgg.w1Usd;
  const w2Sum = monthlyAgg.w2Usd;
  const w3Sum = monthlyAgg.w3Usd;
  const w4Sum = monthlyAgg.w4Usd;
  const totalOmzetUsd = isWeekly
    ? getWeekUsdFromValues({ w1: w1Sum, w2: w2Sum, w3: w3Sum, w4: w4Sum }, weekNum)
    : monthlyAgg.totalUsd;
  const totalOmzetIdr = isWeekly
    ? roundIdr(totalOmzetUsd * fxRate)
    : monthlyAgg.totalIdr;
  const maxUnitUsd = Math.max(
    1,
    omsetSorted[0] ? getUnitHeadlineUsd(omsetSorted[0]) : 1
  );

  const hasWeeklyAccounts = units.some(
    (u) => Array.isArray(u.weeklyAccounts) && u.weeklyAccounts.length > 0
  );
  const effectiveMarkets: readonly MonthlyReportMarketItem[] =
    isWeekly && hasWeeklyAccounts
      ? computeWeeklyMarketBreakdown({ units, selectedWeek: weekNum })
      : markets;

  const totalKasTabunganIdr = roundIdr(
    equitySorted.reduce((sum, u) => sum + u.kasTabungan, 0)
  );
  const totalKasEkuitasIdr = roundIdr(
    equitySorted.reduce((sum, u) => sum + u.totalEquity, 0)
  );
  const totalDanaLainIdr = roundIdr(
    Math.max(0, totalKasEkuitasIdr - totalKasTabunganIdr)
  );
  const kasLikuidPct =
    totalKasEkuitasIdr > 0
      ? Math.round((totalKasTabunganIdr / totalKasEkuitasIdr) * 100)
      : 0;
  const danaTertahanPct = Math.max(0, 100 - kasLikuidPct);

  const totalCpmIdr = calculateStudioFFSummary(
    equitySorted.map((u) => ({ nominal: u.cpmIdr })),
    []
  ).totalCpmIdr;

  const overviewScale = computeOverviewScaleSummary({
    units,
    totalKasEkuitasIdr,
    totalCpmIdr,
    totalTeamMembers,
  });

  const renderOverviewKpiCards = (cardHeight: number, isFourColRow = false) => {
    const numFontSize = isFourColRow ? 15.5 : 19;
    const pad = isFourColRow ? 12 : 15;
    const idxPrefix = (n: string) => (ST.sectionNumberPrefix ? `[${n}] ` : '');

    const cardKas = (
      <View
        style={[
          s.whiteCard,
          {
            flex: 1,
            height: cardHeight,
            padding: pad,
            justifyContent: 'space-between',
            borderTopWidth: isLedger ? ST.borderWidthPt : 3,
            borderTopColor: isLedger ? P.border : P.accent,
            backgroundColor: '#FFFFFF',
          },
        ]}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              fontSize: 7.4,
              ...fh.nBold,
              color: P.inkSecondary,
              textTransform: 'uppercase',
              letterSpacing: 0.6,
            }}
          >
            {idxPrefix('02')}Total Kas + Ekuitas
          </Text>
          <Text
            style={{
              fontSize: 6.6,
              ...fh.nBold,
              color: P.surplusInk,
              backgroundColor: P.surplusBg,
              paddingHorizontal: 6,
              paddingVertical: 1.8,
              borderRadius: ST.pillRadiusPt,
            }}
          >
            {kasLikuidPct}% Likuid
          </Text>
        </View>
        <View>
          <Text
            style={{
              fontSize: numFontSize,
              ...fh.nBold,
              color: P.ink,
            }}
          >
            {formatIDR(totalKasEkuitasIdr)}
          </Text>
          <Text
            style={{
              fontSize: 7.4,
              ...fh.bReg,
              color: P.inkSecondary,
              marginTop: 4,
              lineHeight: 1.3,
            }}
          >
            Kas tabungan likuid &amp; dana tertahan ({overviewScale.totalUnits}{' '}
            unit)
          </Text>
        </View>
      </View>
    );

    const cardCpm = (
      <View
        style={[
          s.whiteCard,
          {
            flex: 1,
            height: cardHeight,
            padding: pad,
            justifyContent: 'space-between',
            borderTopWidth: isLedger ? ST.borderWidthPt : 3,
            borderTopColor: isLedger ? P.border : P.barMuted,
            backgroundColor: '#FFFFFF',
          },
        ]}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Text
            style={{
              fontSize: 7.4,
              ...fh.nBold,
              color: P.inkSecondary,
              textTransform: 'uppercase',
              letterSpacing: 0.6,
            }}
          >
            {idxPrefix('03')}Total Pengeluaran (CPM)
          </Text>
          <Text
            style={{
              fontSize: 6.3,
              ...fh.nBold,
              color: P.accentDeep,
              backgroundColor: P.accentSurface,
              borderWidth: 1,
              borderColor: P.accentSurfaceBorder,
              paddingHorizontal: 5.5,
              paddingVertical: 1.6,
              borderRadius: ST.pillRadiusPt,
            }}
          >
            {overviewScale.globalRunwayLabel}
          </Text>
        </View>
        <View>
          <Text
            style={{
              fontSize: numFontSize,
              ...fh.nBold,
              color: P.ink,
            }}
          >
            {formatIDR(totalCpmIdr)}
          </Text>
          <Text
            style={{
              fontSize: 7.4,
              ...fh.bReg,
              color: P.inkSecondary,
              marginTop: 4,
              lineHeight: 1.3,
            }}
          >
            Cost Per Month seluruh unit aktif
          </Text>
        </View>
      </View>
    );

    const cardUsaha = (
      <View
        style={[
          s.whiteCard,
          {
            flex: 1,
            height: cardHeight,
            padding: pad,
            justifyContent: 'space-between',
            borderTopWidth: isLedger ? ST.borderWidthPt : 3,
            borderTopColor: isLedger ? P.border : P.accent,
            backgroundColor: P.porcelain,
          },
        ]}
      >
        <Text
          style={{
            fontSize: 7.4,
            ...fh.nBold,
            color: P.inkSecondary,
            textTransform: 'uppercase',
            letterSpacing: 0.6,
          }}
        >
          {idxPrefix('04')}Total Usaha Aktif
        </Text>
        <View>
          <Text
            style={{
              fontSize: isFourColRow ? 18 : 21.5,
              ...fh.nBold,
              color: P.ink,
            }}
          >
            {overviewScale.totalUnits} Unit
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              marginTop: 5,
            }}
          >
            <Text
              style={{
                fontSize: 7,
                ...fh.nBold,
                color: P.accentDeep,
                backgroundColor: P.accentSurface,
                borderWidth: 1,
                borderColor: P.accentSurfaceBorder,
                paddingHorizontal: 6.5,
                paddingVertical: 2,
                borderRadius: ST.pillRadiusPt,
              }}
            >
              {overviewScale.studioCount} Studio
            </Text>
            {overviewScale.projectCount > 0 && (
              <Text
                style={{
                  fontSize: 7,
                  ...fh.nBold,
                  color: P.sandInk,
                  backgroundColor: P.sandBg,
                  paddingHorizontal: 6.5,
                  paddingVertical: 2,
                  borderRadius: ST.pillRadiusPt,
                }}
              >
                {overviewScale.projectCount} Project
              </Text>
            )}
          </View>
          <View
            style={{
              width: '100%',
              height: 4,
              borderRadius: ST.pillRadiusPt,
              backgroundColor: P.borderSoft,
              flexDirection: 'row',
              overflow: 'hidden',
              marginTop: 7,
            }}
          >
            <View
              style={{
                width: `${overviewScale.studioSharePct}%`,
                height: 4,
                backgroundColor: P.accent,
              }}
            />
            <View
              style={{
                width: `${overviewScale.projectSharePct}%`,
                height: 4,
                backgroundColor: P.sandInk,
              }}
            />
          </View>
        </View>
      </View>
    );

    const cardTeam = (
      <View
        style={[
          s.whiteCard,
          {
            flex: 1,
            height: cardHeight,
            padding: pad,
            justifyContent: 'space-between',
            borderTopWidth: isLedger ? ST.borderWidthPt : 3,
            borderTopColor: isLedger ? P.border : P.surplusInk,
            backgroundColor: P.porcelain,
          },
        ]}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              fontSize: 7.4,
              ...fh.nBold,
              color: P.inkSecondary,
              textTransform: 'uppercase',
              letterSpacing: 0.6,
            }}
          >
            {idxPrefix('05')}Total Team Member
          </Text>
          <Text
            style={{
              fontSize: 6.3,
              ...fh.nBold,
              color: P.surplusInk,
              backgroundColor: P.surplusBg,
              paddingHorizontal: 5.5,
              paddingVertical: 1.6,
              borderRadius: ST.pillRadiusPt,
            }}
          >
            Live HR Sync
          </Text>
        </View>
        <View>
          <Text
            style={{
              fontSize: isFourColRow ? 18 : 21.5,
              ...fh.nBold,
              color: P.ink,
            }}
          >
            {overviewScale.totalTeamMembers} Orang
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              marginTop: 5,
            }}
          >
            <Text
              style={{
                fontSize: 7,
                ...fh.nBold,
                color: P.inkSecondary,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: P.border,
                paddingHorizontal: 6.5,
                paddingVertical: 2,
                borderRadius: ST.pillRadiusPt,
              }}
            >
              ~{overviewScale.avgMembersPerUnit.toFixed(1)} org / unit
            </Text>
            <Text
              style={{
                fontSize: 7,
                ...fh.bReg,
                color: P.inkSecondary,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: P.border,
                paddingHorizontal: 6.5,
                paddingVertical: 2,
                borderRadius: ST.pillRadiusPt,
              }}
            >
              {overviewScale.totalUnits} unit aktif
            </Text>
          </View>
        </View>
      </View>
    );

    if (isFourColRow) {
      return (
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {cardKas}
          {cardCpm}
          {cardUsaha}
          {cardTeam}
        </View>
      );
    }

    return (
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {cardKas}
          {cardCpm}
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {cardUsaha}
          {cardTeam}
        </View>
      </View>
    );
  };

  return (
    <Document
      title={`Santer Workspace ${isWeekly ? 'Weekly' : 'Monthly'} Report - ${periodDisplayLabel}`}
      author="Santer Workspace"
      subject={`Executive 16:9 ${isWeekly ? 'Weekly' : 'Monthly'} Report (${periodDisplayLabel})`}
    >
      {/* =================================================================== */}
      {/* PAGE 1 — EDITORIAL COVER                                            */}
      {/* =================================================================== */}
      {includeCoverAndOverview && (
        <Page
          size={{ width: PAGE_W, height: PAGE_H }}
          wrap={false}
          style={[
            s.pageCanvas,
            {
              backgroundColor: isMinimal || isLedger ? '#FFFFFF' : '#FAF9FB',
            },
          ]}
        >
          {/* Crisp off-white canvas + silky-smooth feathered top-right radial aura */}
          <Image
            src={smoothGlowUri}
            style={{
              position: 'absolute',
              top: -70,
              right: -50,
              width: 420,
              height: 420,
            }}
          />

          <View
            style={{
              width: PAGE_W,
              height: PAGE_H,
              paddingHorizontal: 52,
              paddingTop: 40,
              paddingBottom: 28,
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            {/* Top-Left Brand Lockup */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 11,
              }}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 999,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: P.borderSoft,
                  padding: 5.5,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isRasterImageUrl(brandLogoUrl) ? (
                  <Image
                    src={brandLogoUrl}
                    style={{ width: 22, height: 22, objectFit: 'contain' }}
                  />
                ) : (
                  <Text
                    style={{
                      fontSize: 9,
                      ...fh.nBold,
                      color: P.accentDeep,
                    }}
                  >
                    SW
                  </Text>
                )}
              </View>
              <Text
                style={{
                  fontSize: 10.5,
                  ...fh.nBold,
                  color: '#141218',
                  letterSpacing: 2.6,
                }}
              >
                SANTER WORKSPACE
              </Text>
            </View>

            {/* Middle-Left Hero Block */}
            <View
              style={{
                paddingVertical: 14,
                maxWidth: 520,
              }}
            >
              <Text
                style={{
                  fontSize: 9.2,
                  ...fh.nBold,
                  color: P.accent,
                  letterSpacing: 2.4,
                  textTransform: 'uppercase',
                  marginBottom: 14,
                }}
              >
                EXECUTIVE REPORT
              </Text>
              <Text
                style={{
                  fontSize: 60,
                  ...fh.hBold,
                  color: '#141218',
                  lineHeight: 0.94,
                  letterSpacing: -1.4,
                }}
              >
                {isWeekly ? 'Weekly' : 'Monthly'}
              </Text>
              <Text
                style={{
                  fontSize: 60,
                  ...fh.hBold,
                  color: '#141218',
                  lineHeight: 0.94,
                  letterSpacing: -1.4,
                }}
              >
                Report
              </Text>
              <Text
                style={{
                  fontSize: 16.5,
                  ...fh.bReg,
                  color: '#64748B',
                  marginTop: 14,
                }}
              >
                {periodDisplayLabel}
              </Text>
            </View>

            {/* Bottom Hairline Divider & 2-Side Footer */}
            <View
              style={{
                borderTopWidth: 0.9,
                borderTopColor: '#E5E7EB',
                paddingTop: 13,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text
                style={{
                  fontSize: 8.8,
                  ...fh.bReg,
                  color: '#64748B',
                }}
              >
                Santer Workspace
              </Text>
              <Text
                style={{
                  fontSize: 8.8,
                  ...fh.nBold,
                  color: '#141218',
                }}
              >
                {totalUsahaLabel} · {totalTeamMembers} Personil
              </Text>
            </View>
          </View>
        </Page>
      )}

      {/* =================================================================== */}
      {/* PAGE 2 — OVERVIEW SANTER WORKSPACE (6 DISTINCT TEMPLATE LAYOUTS)    */}
      {/* =================================================================== */}
      {includeCoverAndOverview && (
        <Page
          size={{ width: PAGE_W, height: PAGE_H }}
          wrap={false}
          style={s.pageCanvas}
        >
          {tpl.layout.overviewMode === 'top_banner' ? (
            /* MINIMAL: Top Full-Width Swiss Hero Banner + 4-Col KPI Row */
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                backgroundColor: '#FFFFFF',
                padding: 24,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={[
                  s.subtleCard,
                  {
                    height: 170,
                    paddingHorizontal: 26,
                    paddingVertical: 20,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderLeftWidth: 4,
                    borderLeftColor: P.accent,
                  },
                ]}
              >
                <View style={{ justifyContent: 'space-between', height: '100%' }}>
                  <View>
                    <Text style={s.eyebrowAccent}>
                      {cadenceUpperLabel} · {periodUpperLabel}
                    </Text>
                    <Text
                      style={{
                        fontSize: 22,
                        ...fh.hBold,
                        color: P.ink,
                        marginTop: 5,
                      }}
                    >
                      Posisi Keuangan &amp; Skala Usaha
                    </Text>
                    <Text
                      style={{
                        fontSize: 8.4,
                        ...fh.bReg,
                        color: P.inkSecondary,
                        marginTop: 4,
                      }}
                    >
                      {omzetHeroSubtitle}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 7.5,
                      ...fh.nReg,
                      color: P.inkMicro,
                    }}
                  >
                    Kurs Acuan {formatIDR(fxRate)}/USD · Konsolidasi Eksekutif
                  </Text>
                </View>

                <View style={{ alignItems: 'flex-end' }}>
                  <Text
                    style={{
                      fontSize: 8,
                      ...fh.nBold,
                      color: P.inkMicro,
                      textTransform: 'uppercase',
                      letterSpacing: 0.9,
                      marginBottom: 3,
                    }}
                  >
                    {omzetHeroLabel}
                  </Text>
                  <Text
                    style={{
                      fontSize: 38,
                      ...fh.nBold,
                      color: P.ink,
                      letterSpacing: -0.6,
                    }}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 10,
                      ...fh.nBold,
                      color: P.accentDeep,
                      marginTop: 3,
                    }}
                  >
                    &asymp; {formatIDR(totalOmzetIdr)}
                  </Text>
                </View>
              </View>

              {renderOverviewKpiCards(236, true)}
            </View>
          ) : tpl.layout.overviewMode === 'boardroom_band' ? (
            /* BOARDROOM: High-Contrast Dark Header Band + Symmetrical 2x2 Light KPI Grid */
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                backgroundColor: P.canvasBg,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  width: PAGE_W,
                  height: 158,
                  backgroundColor: P.headerBandBg,
                  paddingHorizontal: 28,
                  paddingVertical: 20,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderBottomWidth: 3,
                  borderBottomColor: P.accent,
                }}
              >
                <View style={{ justifyContent: 'space-between', height: '100%' }}>
                  <View>
                    <Text
                      style={{
                        fontSize: 8,
                        ...fh.nBold,
                        color: P.headerBandAccent,
                        letterSpacing: 1.8,
                        textTransform: 'uppercase',
                      }}
                    >
                      {cadenceUpperLabel} · {periodUpperLabel}
                    </Text>
                    <Text
                      style={{
                        fontSize: 23,
                        ...fh.hBold,
                        color: P.headerBandInk,
                        marginTop: 5,
                      }}
                    >
                      Posisi Keuangan &amp; Skala Usaha
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 8.5,
                      ...fh.bReg,
                      color: P.headerBandMuted,
                    }}
                  >
                    {omzetHeroSubtitle}
                  </Text>
                </View>

                <View style={{ alignItems: 'flex-end' }}>
                  <Text
                    style={{
                      fontSize: 8,
                      ...fh.nBold,
                      color: P.headerBandMuted,
                      textTransform: 'uppercase',
                      letterSpacing: 1,
                    }}
                  >
                    {omzetHeroLabel}
                  </Text>
                  <Text
                    style={{
                      fontSize: 38,
                      ...fh.nBold,
                      color: '#FFFFFF',
                      letterSpacing: -0.6,
                      marginTop: 2,
                    }}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 10,
                      ...fh.nBold,
                      color: '#FDE68A',
                      marginTop: 3,
                    }}
                  >
                    &asymp; {formatIDR(totalOmzetIdr)}
                  </Text>
                </View>
              </View>

              <View style={{ paddingHorizontal: 26, paddingVertical: 18 }}>
                {renderOverviewKpiCards(134, false)}
              </View>
            </View>
          ) : tpl.layout.overviewMode === 'editorial_masthead' ? (
            /* EDITORIAL: Investor Magazine Masthead + Double Rules + Print Grid */
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                backgroundColor: P.canvasBg,
                paddingHorizontal: 28,
                paddingVertical: 20,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  borderTopWidth: 2,
                  borderTopColor: P.accent,
                  borderBottomWidth: 1,
                  borderBottomColor: P.border,
                  paddingVertical: 9,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View>
                  <Text style={s.eyebrowAccent}>
                    {cadenceUpperLabel} · {periodUpperLabel}
                  </Text>
                  <Text
                    style={{
                      fontSize: 22,
                      ...fh.hBold,
                      color: P.ink,
                      marginTop: 3,
                    }}
                  >
                    Posisi Keuangan &amp; Skala Usaha
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 9.5,
                    ...fh.hItalic,
                    color: P.accentDeep,
                  }}
                >
                  Kurs Acuan {formatIDR(fxRate)}/USD
                </Text>
              </View>

              <View style={{ flexDirection: 'row', gap: 16 }}>
                <View
                  style={[
                    s.whiteCard,
                    {
                      width: 268,
                      height: 356,
                      padding: 20,
                      justifyContent: 'space-between',
                      backgroundColor: P.porcelain,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 8.5,
                      ...fh.hItalic,
                      color: P.inkSecondary,
                    }}
                  >
                    {isWeekly
                      ? `Ikhtisar Pendapatan Mingguan (${weekLabel})`
                      : 'Ikhtisar Pendapatan Bulanan'}
                  </Text>
                  <View>
                    <Text
                      style={{
                        fontSize: 7.5,
                        ...fh.nBold,
                        color: P.accent,
                        letterSpacing: 1.2,
                        textTransform: 'uppercase',
                        marginBottom: 4,
                      }}
                    >
                      {omzetHeroLabel}
                    </Text>
                    <Text
                      style={{
                        fontSize: 38,
                        ...fh.hBold,
                        color: P.ink,
                      }}
                    >
                      {formatUSD(totalOmzetUsd)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 10,
                        ...fh.nBold,
                        color: P.accentDeep,
                        marginTop: 4,
                      }}
                    >
                      &asymp; {formatIDR(totalOmzetIdr)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 8,
                        ...fh.bReg,
                        color: P.inkSecondary,
                        marginTop: 8,
                        lineHeight: 1.4,
                      }}
                    >
                      {omzetHeroSubtitle}.
                    </Text>
                  </View>
                  <View
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: P.border,
                      paddingTop: 8,
                    }}
                  >
                    <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkMicro }}>
                      {totalUsahaLabel} · {totalTeamMembers} Personil Aktif
                    </Text>
                  </View>
                </View>

                <View style={{ flex: 1 }}>
                  {renderOverviewKpiCards(172, false)}
                </View>
              </View>
            </View>
          ) : tpl.layout.overviewMode === 'nordic_bento' ? (
            /* NORDIC: Calm Mist Bento Canvas + Rounded Ocean Hero Card + Soft Pill 2x2 */
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                backgroundColor: P.canvasBg,
                padding: 20,
                flexDirection: 'row',
                gap: 14,
              }}
            >
              <View
                style={{
                  width: 286,
                  height: PAGE_H - 40,
                  borderRadius: ST.cardRadiusPt,
                  backgroundColor: P.accentDeep,
                  padding: 24,
                  justifyContent: 'space-between',
                }}
              >
                <View
                  style={{
                    alignSelf: 'flex-start',
                    backgroundColor: 'rgba(255,255,255,0.14)',
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 7.4,
                      ...fh.nBold,
                      color: '#E0F2FE',
                      letterSpacing: 1.2,
                      textTransform: 'uppercase',
                    }}
                  >
                    {cadenceUpperLabel} · {periodUpperLabel}
                  </Text>
                </View>

                <View>
                  <Text
                    style={{
                      fontSize: 8.5,
                      ...fh.nBold,
                      color: '#BAE6FD',
                      textTransform: 'uppercase',
                      letterSpacing: 1,
                      marginBottom: 6,
                    }}
                  >
                    {omzetHeroLabel}
                  </Text>
                  <Text
                    style={{
                      fontSize: 40,
                      ...fh.nBold,
                      color: '#FFFFFF',
                      letterSpacing: -0.7,
                    }}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 10,
                      ...fh.nBold,
                      color: '#99F6E4',
                      marginTop: 5,
                    }}
                  >
                    &asymp; {formatIDR(totalOmzetIdr)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 8.2,
                      ...fh.bReg,
                      color: '#E0F2FE',
                      marginTop: 9,
                      lineHeight: 1.4,
                    }}
                  >
                    {omzetHeroSubtitle}
                  </Text>
                </View>

                <Text style={{ fontSize: 7.5, ...fh.nReg, color: '#BAE6FD' }}>
                  Kurs Acuan {formatIDR(fxRate)}/USD
                </Text>
              </View>

              <View
                style={{
                  flex: 1,
                  height: PAGE_H - 40,
                  justifyContent: 'space-between',
                }}
              >
                <View
                  style={[
                    s.whiteCard,
                    {
                      paddingHorizontal: 18,
                      paddingVertical: 12,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    },
                  ]}
                >
                  <View>
                    <Text style={s.eyebrowAccent}>Overview Santer Workspace</Text>
                    <Text style={[s.titleDark, { fontSize: 17, marginTop: 2 }]}>
                      Posisi Keuangan &amp; Skala Usaha
                    </Text>
                  </View>
                  <View style={s.periodPill}>
                    <Text style={s.periodPillText}>{periodDisplayLabel}</Text>
                  </View>
                </View>

                {renderOverviewKpiCards(178, false)}
              </View>
            </View>
          ) : tpl.layout.overviewMode === 'ledger_dossier' ? (
            /* LEDGER: Crisp Square Financial Audit Dossier ([00]–[05]) */
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                backgroundColor: '#FFFFFF',
                padding: 20,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  height: 44,
                  backgroundColor: P.porcelain,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  paddingHorizontal: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text
                    style={{
                      fontSize: 8,
                      ...fh.nBold,
                      color: '#FFFFFF',
                      backgroundColor: P.ink,
                      paddingHorizontal: 6,
                      paddingVertical: 2.5,
                    }}
                  >
                    [00] {isWeekly ? `WEEKLY W${weekNum}` : 'AUDIT DOSSIER'}
                  </Text>
                  <Text style={{ fontSize: 14, ...fh.hBold, color: P.ink }}>
                    Posisi Keuangan &amp; Skala Usaha
                  </Text>
                </View>
                <Text style={{ fontSize: 8, ...fh.nBold, color: P.accent }}>
                  PERIODE: {periodUpperLabel} // FX {formatIDR(fxRate)}
                </Text>
              </View>

              <View
                style={{
                  height: 126,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  backgroundColor: '#FFFFFF',
                  paddingHorizontal: 20,
                  paddingVertical: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ justifyContent: 'space-between', height: '100%' }}>
                  <Text
                    style={{
                      fontSize: 7.8,
                      ...fh.nBold,
                      color: P.accent,
                      textTransform: 'uppercase',
                    }}
                  >
                    [01]{' '}
                    {isWeekly
                      ? `TOTAL OMZET MINGGUAN (WEEK ${weekNum})`
                      : 'TOTAL OMZET KONSOLIDASI BULANAN'}
                  </Text>
                  <Text
                    style={{
                      fontSize: 8.5,
                      ...fh.bReg,
                      color: P.inkSecondary,
                    }}
                  >
                    {omzetHeroSubtitle}
                  </Text>
                  <Text style={{ fontSize: 7.4, ...fh.nReg, color: P.inkMicro }}>
                    STATUS REKONSILIASI: VERIFIED // {overviewScale.totalUnits}{' '}
                    UNIT
                  </Text>
                </View>

                <View style={{ alignItems: 'flex-end' }}>
                  <Text
                    style={{
                      fontSize: 36,
                      ...fh.nBold,
                      color: P.ink,
                    }}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 9.8,
                      ...fh.nBold,
                      color: P.accent,
                      marginTop: 3,
                    }}
                  >
                    &asymp; {formatIDR(totalOmzetIdr)}
                  </Text>
                </View>
              </View>

              {renderOverviewKpiCards(240, true)}
            </View>
          ) : (
            /* HELIOS (DEFAULT): Clean Left Hero Column + Symmetrical 2x2 Right Bento Grid */
            <View style={s.splitRow}>
              <View
                style={{
                  width: 304,
                  height: PAGE_H,
                  backgroundColor: P.subtleSurface,
                  borderRightWidth: ST.borderWidthPt,
                  borderRightColor: P.border,
                  padding: 28,
                  justifyContent: 'space-between',
                }}
              >
                <View>
                  <Text style={s.eyebrowAccent}>
                    {cadenceUpperLabel} · {periodUpperLabel}
                  </Text>
                  <View
                    style={{
                      width: 32,
                      height: 2.5,
                      backgroundColor: P.accent,
                      borderRadius: 99,
                      marginTop: 8,
                    }}
                  />
                </View>

                <View>
                  <Text
                    style={{
                      fontSize: 9,
                      ...fh.nBold,
                      color: P.inkMicro,
                      textTransform: 'uppercase',
                      letterSpacing: 1.1,
                      marginBottom: 6,
                    }}
                  >
                    {omzetHeroLabel}
                  </Text>
                  <Text
                    style={{
                      fontSize: 40,
                      ...fh.nBold,
                      color: P.ink,
                      letterSpacing: -0.6,
                    }}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 10,
                      ...fh.nBold,
                      color: P.accentDeep,
                      marginTop: 5,
                    }}
                  >
                    &asymp; {formatIDR(totalOmzetIdr)}
                  </Text>
                  <Text
                    style={{
                      fontSize: 8.4,
                      ...fh.bReg,
                      color: P.inkSecondary,
                      marginTop: 8,
                      lineHeight: 1.4,
                    }}
                  >
                    {omzetHeroSubtitle}
                  </Text>
                </View>

                <View
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: P.border,
                    paddingTop: 12,
                  }}
                >
                  <Text style={{ fontSize: 7.6, ...fh.bReg, color: P.inkMicro }}>
                    Kurs Acuan {formatIDR(fxRate)}/USD · Konsolidasi Eksekutif
                  </Text>
                </View>
              </View>

              <View
                style={{
                  width: 538,
                  height: PAGE_H,
                  backgroundColor: '#FFFFFF',
                  padding: 26,
                  justifyContent: 'space-between',
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <View>
                    <Text style={s.eyebrowAccent}>Overview Santer Workspace</Text>
                    <Text style={[s.titleDark, { marginTop: 2 }]}>
                      Posisi Keuangan &amp; Skala Usaha
                    </Text>
                  </View>
                  <View style={s.periodPill}>
                    <Text style={s.periodPillText}>{periodDisplayLabel}</Text>
                  </View>
                </View>

                {renderOverviewKpiCards(170, false)}
              </View>
            </View>
          )}
        </Page>
      )}

      {/* =================================================================== */}
      {/* PAGE 3 — PERFORMA OMZET (USD ONLY)                                  */}
      {/* =================================================================== */}
      {includeOmsetTable && (
        <Page
          size={{ width: PAGE_W, height: PAGE_H }}
          wrap={false}
          style={s.pageCanvas}
        >
          <View style={s.splitRow}>
            <View
              style={{
                width: 540,
                height: PAGE_H,
                backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
                paddingHorizontal: 20,
                paddingVertical: 18,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View>
                  <Text style={s.eyebrowAccent}>
                    {isLedger
                      ? '[01] PERFORMA OMZET (USD)'
                      : 'Performa Omzet (USD Only)'}
                  </Text>
                  <Text style={[s.titleDark, { marginTop: 1.5 }]}>
                    Omzet Studio &amp; Project
                  </Text>
                </View>
                <View style={s.periodPill}>
                  <Text style={s.periodPillText}>{periodDisplayLabel}</Text>
                </View>
              </View>

              <View style={[s.whiteCard, { overflow: 'hidden' }]}>
                <View
                  style={[
                    s.tableHead,
                    isBoardroom ? { backgroundColor: P.headerBandBg } : {},
                  ]}
                >
                  <Text
                    style={[
                      s.thText,
                      { width: '5%' },
                      isBoardroom ? { color: '#FDE68A' } : {},
                    ]}
                  >
                    NO
                  </Text>
                  <Text
                    style={[
                      s.thText,
                      { width: '23%' },
                      isBoardroom ? { color: '#FFFFFF' } : {},
                    ]}
                  >
                    STUDIO / PROJECT
                  </Text>
                  <Text
                    style={[
                      s.thText,
                      { width: '21%' },
                      isBoardroom ? { color: '#D1CEE0' } : {},
                    ]}
                  >
                    KOORDINATOR
                  </Text>
                  {([1, 2, 3, 4] as const).map((wk) => {
                    const isHighlightedWk = isWeekly && weekNum === wk;
                    return (
                      <Text
                        key={`th-w${wk}`}
                        style={[
                          s.thText,
                          { width: '9.5%', textAlign: 'right' },
                          isHighlightedWk
                            ? { color: isBoardroom ? '#FDE68A' : P.accent }
                            : isBoardroom
                              ? { color: '#D1CEE0' }
                              : {},
                        ]}
                      >
                        W{wk}
                      </Text>
                    );
                  })}
                  <Text
                    style={[
                      s.thText,
                      { width: '13%', textAlign: 'right' },
                      isBoardroom ? { color: '#FDE68A' } : {},
                    ]}
                  >
                    {isWeekly ? `WEEK ${weekNum} ($)` : 'TOTAL ($)'}
                  </Text>
                </View>

                {omsetSorted.map((u, idx) => {
                  const rowHeadlineUsd = getUnitHeadlineUsd(u);
                  const barPct = Math.max(
                    4,
                    Math.round((rowHeadlineUsd / maxUnitUsd) * 100)
                  );
                  return (
                    <View
                      key={u.id}
                      style={[
                        s.tableRowEven,
                        idx % 2 === 1 ? s.tableRowAlt : {},
                      ]}
                    >
                      <Text style={[s.tdNumMuted, { width: '5%' }]}>
                        {idx + 1}
                      </Text>
                      <Text
                        style={[
                          s.tdBold,
                          { width: '23%', paddingRight: 4, maxLines: 1 },
                        ]}
                      >
                        {u.name}
                      </Text>
                      <Text
                        style={[
                          s.tdMuted,
                          { width: '21%', paddingRight: 4, maxLines: 1 },
                        ]}
                      >
                        {u.coordinator}
                      </Text>
                      {[u.w1Usd, u.w2Usd, u.w3Usd, u.w4Usd].map((wVal, wIdx) => {
                        const isHighlightedWk =
                          isWeekly && weekNum === wIdx + 1;
                        return (
                          <Text
                            key={`${u.id}-w${wIdx + 1}`}
                            style={[
                              isHighlightedWk ? s.tdNumBold : s.tdNumMuted,
                              {
                                width: '9.5%',
                                textAlign: 'right',
                                ...(isHighlightedWk
                                  ? {
                                      color: P.accentDeep,
                                      backgroundColor: P.accentSurface,
                                    }
                                  : {}),
                              },
                            ]}
                          >
                            {formatUSD(wVal)}
                          </Text>
                        );
                      })}
                      <View
                        style={{
                          width: '13%',
                          paddingLeft: 5,
                          alignItems: 'flex-end',
                        }}
                      >
                        <Text
                          style={[
                            s.tdNumBold,
                            { color: P.accentDeep, textAlign: 'right' },
                          ]}
                        >
                          {formatUSD(rowHeadlineUsd)}
                        </Text>
                        <View
                          style={{
                            width: '100%',
                            height: 2,
                            borderRadius: ST.pillRadiusPt,
                            backgroundColor: P.borderSoft,
                            marginTop: 1.5,
                            overflow: 'hidden',
                            alignItems: 'flex-end',
                          }}
                        >
                          <View
                            style={{
                              width: `${barPct}%`,
                              height: 2,
                              backgroundColor: P.accent,
                              borderRadius: ST.pillRadiusPt,
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}

                <View style={s.tableFooter}>
                  <Text style={[s.tdBold, { width: '5%' }]} />
                  <Text
                    style={[s.tdBold, { width: '44%', color: P.accentDeep }]}
                  >
                    TOTAL OMZET ({omsetSorted.length} UNIT)
                  </Text>
                  {[w1Sum, w2Sum, w3Sum, w4Sum].map((wSum, wIdx) => {
                    const isHighlightedWk = isWeekly && weekNum === wIdx + 1;
                    return (
                      <Text
                        key={`ft-w${wIdx + 1}`}
                        style={[
                          s.tdNumBold,
                          {
                            width: '9.5%',
                            textAlign: 'right',
                            ...(isHighlightedWk ? { color: P.accentDeep } : {}),
                          },
                        ]}
                      >
                        {formatUSD(wSum)}
                      </Text>
                    );
                  })}
                  <Text
                    style={[
                      s.tdNumBold,
                      {
                        width: '13%',
                        textAlign: 'right',
                        color: P.accentDeep,
                        fontSize: 8.3,
                      },
                    ]}
                  >
                    {formatUSD(totalOmzetUsd)}
                  </Text>
                </View>
              </View>
            </View>

            <View
              style={{
                width: 302,
                height: PAGE_H,
                backgroundColor: P.subtleSurface,
                borderLeftWidth: ST.borderWidthPt,
                borderLeftColor: P.border,
                padding: 22,
                justifyContent: 'space-between',
              }}
            >
              <View>
                <Text style={s.eyebrowAccent}>
                  {isLedger ? '[02] DISTRIBUSI MARKET' : 'Distribusi Market'}
                </Text>
                <Text style={[s.titleDark, { marginTop: 3 }]}>
                  Omzet per Market (USD)
                </Text>
                <Text
                  style={{
                    fontSize: 8,
                    ...fh.bReg,
                    color: P.inkSecondary,
                    marginTop: 3,
                  }}
                >
                  {isWeekly
                    ? `Kontribusi pendapatan platform marketplace (${weekLabel})`
                    : 'Kontribusi pendapatan tiap platform marketplace aktif'}
                </Text>
              </View>

              <View
                style={[
                  s.whiteCard,
                  {
                    flex: 1,
                    marginVertical: 12,
                    padding: 14,
                    justifyContent: 'space-around',
                  },
                ]}
              >
                {effectiveMarkets.slice(0, 7).map((m) => (
                  <View key={m.market}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 4,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 8.8,
                            ...fh.bBold,
                            color: P.ink,
                          }}
                        >
                          {m.market}
                        </Text>
                        {m.accountCount > 0 && (
                          <Text
                            style={{
                              fontSize: 7,
                              ...fh.bReg,
                              color: P.inkMicro,
                            }}
                          >
                            ({m.accountCount} akun)
                          </Text>
                        )}
                      </View>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 8.8,
                            ...fh.nBold,
                            color: P.ink,
                          }}
                        >
                          {formatUSD(m.usd)}
                        </Text>
                        <Text
                          style={{
                            fontSize: 7,
                            ...fh.nBold,
                            color: P.accentDeep,
                            backgroundColor: P.accentSurface,
                            paddingHorizontal: 5.5,
                            paddingVertical: 1.5,
                            borderRadius: ST.pillRadiusPt,
                          }}
                        >
                          {m.pct.toFixed(1)}%
                        </Text>
                      </View>
                    </View>
                    <View
                      style={{
                        width: '100%',
                        height: 5.5,
                        borderRadius: ST.pillRadiusPt,
                        backgroundColor: P.borderSoft,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.min(100, Math.max(m.usd > 0 ? 3 : 0, m.pct))}%`,
                          height: 5.5,
                          borderRadius: ST.pillRadiusPt,
                          backgroundColor: m.usd > 0 ? P.accent : P.barMuted,
                        }}
                      />
                    </View>
                  </View>
                ))}
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderTopWidth: 1,
                  borderTopColor: P.border,
                  paddingTop: 10,
                }}
              >
                <Text
                  style={{
                    fontSize: 8,
                    ...fh.bSemi,
                    color: P.inkSecondary,
                  }}
                >
                  Total Seluruh Market
                </Text>
                <Text
                  style={{
                    fontSize: 10.8,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  {formatUSD(totalOmzetUsd)} (100%)
                </Text>
              </View>
            </View>
          </View>
        </Page>
      )}

      {/* =================================================================== */}
      {/* PAGE 4 — POSISI KAS + EKUITAS USAHA                                 */}
      {/* =================================================================== */}
      {includeKasEquityTable && (
        <Page
          size={{ width: PAGE_W, height: PAGE_H }}
          wrap={false}
          style={[
            s.pageCanvas,
            {
              backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
              paddingHorizontal: 22,
              paddingVertical: 15,
              justifyContent: 'space-between',
            },
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <View>
              <Text style={s.eyebrowAccent}>
                {isLedger
                  ? '[03] NERACA LIKUIDITAS & EKUITAS'
                  : 'Keuangan Usaha · Full-Width Rekap'}
              </Text>
              <Text style={[s.titleDark, { fontSize: 16.5, marginTop: 1 }]}>
                Posisi Kas + Ekuitas Usaha
              </Text>
            </View>
            <View style={s.periodPill}>
              <Text style={s.periodPillText}>{periodDisplayLabel}</Text>
            </View>
          </View>

          <View style={{ gap: 5 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View
                style={[
                  s.subtleCard,
                  {
                    flex: 1,
                    backgroundColor: P.accentSurface,
                    borderColor: P.accentSurfaceBorder,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  },
                ]}
              >
                <View>
                  <Text
                    style={{
                      fontSize: 6.7,
                      ...fh.nBold,
                      color: P.accentDeep,
                      textTransform: 'uppercase',
                    }}
                  >
                    Total Kas + Ekuitas
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      ...fh.nBold,
                      color: P.ink,
                      marginTop: 1.5,
                    }}
                  >
                    {formatIDR(totalKasEkuitasIdr)}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 7.2,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  {equitySorted.length} Unit
                </Text>
              </View>

              <View
                style={[
                  s.whiteCard,
                  {
                    flex: 1,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  },
                ]}
              >
                <View>
                  <Text
                    style={{
                      fontSize: 6.7,
                      ...fh.nBold,
                      color: P.inkSecondary,
                      textTransform: 'uppercase',
                    }}
                  >
                    Kas Tabungan Likuid
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      ...fh.nBold,
                      color: P.ink,
                      marginTop: 1.5,
                    }}
                  >
                    {formatIDR(totalKasTabunganIdr)}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.surplusInk,
                    backgroundColor: P.surplusBg,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    borderRadius: ST.pillRadiusPt,
                  }}
                >
                  {kasLikuidPct}% Likuid
                </Text>
              </View>

              <View
                style={[
                  s.whiteCard,
                  {
                    flex: 1,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  },
                ]}
              >
                <View>
                  <Text
                    style={{
                      fontSize: 6.7,
                      ...fh.nBold,
                      color: P.inkSecondary,
                      textTransform: 'uppercase',
                    }}
                  >
                    Dana Tertahan &amp; Aset Lain
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      ...fh.nBold,
                      color: P.ink,
                      marginTop: 1.5,
                    }}
                  >
                    {formatIDR(totalDanaLainIdr)}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.accentDeep,
                    backgroundColor: P.accentSurface,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    borderRadius: ST.pillRadiusPt,
                  }}
                >
                  {danaTertahanPct}% Tertahan
                </Text>
              </View>
            </View>

            <View
              style={{
                width: '100%',
                height: 4.5,
                borderRadius: ST.pillRadiusPt,
                backgroundColor: P.borderSoft,
                flexDirection: 'row',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  width: `${kasLikuidPct}%`,
                  height: 4.5,
                  backgroundColor: P.surplusInk,
                }}
              />
              <View
                style={{
                  width: `${danaTertahanPct}%`,
                  height: 4.5,
                  backgroundColor: P.accent,
                }}
              />
            </View>
          </View>

          <View style={[s.whiteCard, { overflow: 'hidden' }]}>
            <View
              style={[
                s.tableHead,
                { height: 21 },
                isBoardroom ? { backgroundColor: P.headerBandBg } : {},
              ]}
            >
              <Text
                style={[
                  s.thText,
                  { width: '4%' },
                  isBoardroom ? { color: '#FDE68A' } : {},
                ]}
              >
                NO
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '21%' },
                  isBoardroom ? { color: '#FFFFFF' } : {},
                ]}
              >
                STUDIO / UNIT
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '17%' },
                  isBoardroom ? { color: '#D1CEE0' } : {},
                ]}
              >
                KOORDINATOR
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '16%', textAlign: 'right' },
                  isBoardroom ? { color: '#D1CEE0' } : {},
                ]}
              >
                KAS TABUNGAN (LIKUID)
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '16%', textAlign: 'right' },
                  isBoardroom ? { color: '#D1CEE0' } : {},
                ]}
              >
                DANA TERTAHAN &amp; ASET
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '16%', textAlign: 'right' },
                  isBoardroom ? { color: '#FDE68A' } : {},
                ]}
              >
                TOTAL KAS + EKUITAS
              </Text>
              <Text
                style={[
                  s.thText,
                  { width: '10%', textAlign: 'right' },
                  isBoardroom ? { color: '#D1CEE0' } : {},
                ]}
              >
                PORSI %
              </Text>
            </View>

            {equitySorted.map((u, idx) => {
              const heldIdr = roundIdr(
                Math.max(0, u.totalEquity - u.kasTabungan)
              );
              const sharePct =
                totalKasEkuitasIdr > 0
                  ? (u.totalEquity / totalKasEkuitasIdr) * 100
                  : 0;
              return (
                <View
                  key={u.id}
                  style={[
                    s.tableRowEven,
                    { height: 23.5 },
                    idx % 2 === 1 ? s.tableRowAlt : {},
                  ]}
                >
                  <Text style={[s.tdNumMuted, { width: '4%' }]}>{idx + 1}</Text>
                  <View
                    style={{
                      width: '21%',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingRight: 4,
                    }}
                  >
                    <UnitLogoBox
                      logoUrl={u.logoUrl}
                      name={u.name}
                      size={17}
                      fh={fh}
                      palette={P}
                      styleTokens={ST}
                    />
                    <Text style={[s.tdBold, { flex: 1, maxLines: 1 }]}>
                      {u.name}
                    </Text>
                  </View>
                  <Text
                    style={[
                      s.tdMuted,
                      { width: '17%', paddingRight: 4, maxLines: 1 },
                    ]}
                  >
                    {u.coordinator}
                  </Text>
                  <Text
                    style={[
                      s.tdNumMuted,
                      { width: '16%', textAlign: 'right' },
                    ]}
                  >
                    {formatIDR(u.kasTabungan)}
                  </Text>
                  <Text
                    style={[
                      s.tdNumMuted,
                      { width: '16%', textAlign: 'right' },
                    ]}
                  >
                    {formatIDR(heldIdr)}
                  </Text>
                  <Text
                    style={[
                      s.tdNumBold,
                      { width: '16%', textAlign: 'right', color: P.accentDeep },
                    ]}
                  >
                    {formatIDR(u.totalEquity)}
                  </Text>
                  <View
                    style={{
                      width: '10%',
                      paddingLeft: 6,
                      alignItems: 'flex-end',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 6.9,
                        ...fh.nBold,
                        color: P.inkSecondary,
                      }}
                    >
                      {sharePct.toFixed(1)}%
                    </Text>
                    <View
                      style={{
                        width: '100%',
                        height: 2.5,
                        borderRadius: ST.pillRadiusPt,
                        backgroundColor: P.borderSoft,
                        marginTop: 1.5,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.min(100, Math.max(3, sharePct * 2.5))}%`,
                          height: 2.5,
                          backgroundColor: P.accent,
                        }}
                      />
                    </View>
                  </View>
                </View>
              );
            })}

            <View style={[s.tableFooter, { height: 25 }]}>
              <Text style={[s.tdBold, { width: '4%' }]} />
              <Text style={[s.tdBold, { width: '38%', color: P.accentDeep }]}>
                TOTAL KAS + EKUITAS ({equitySorted.length} UNIT)
              </Text>
              <Text
                style={[s.tdNumBold, { width: '16%', textAlign: 'right' }]}
              >
                {formatIDR(totalKasTabunganIdr)}
              </Text>
              <Text
                style={[s.tdNumBold, { width: '16%', textAlign: 'right' }]}
              >
                {formatIDR(totalDanaLainIdr)}
              </Text>
              <Text
                style={[
                  s.tdNumBold,
                  {
                    width: '16%',
                    textAlign: 'right',
                    color: P.accentDeep,
                    fontSize: 8.2,
                  },
                ]}
              >
                {formatIDR(totalKasEkuitasIdr)}
              </Text>
              <Text
                style={[
                  s.tdNumBold,
                  { width: '10%', textAlign: 'right', color: P.accentDeep },
                ]}
              >
                100%
              </Text>
            </View>
          </View>
        </Page>
      )}

      {/* =================================================================== */}
      {/* PAGE 5 — SECTION DIVIDER 02: STUDIO REPORT                          */}
      {/* =================================================================== */}
      {includeStudioSlides && studioDeckOrder.length > 0 && (
        <Page
          size={{ width: PAGE_W, height: PAGE_H }}
          wrap={false}
          style={s.pageCanvas}
        >
          <View style={s.splitRow}>
            <View
              style={{
                width: 338,
                height: PAGE_H,
                backgroundColor: isBoardroom ? P.headerBandBg : P.subtleSurface,
                borderRightWidth: ST.borderWidthPt,
                borderRightColor: P.border,
                padding: 32,
                justifyContent: 'space-between',
              }}
            >
              <Text
                style={{
                  fontSize: 98,
                  ...fh.nBold,
                  color: isBoardroom ? '#2A2438' : P.barSoft,
                  lineHeight: 1,
                }}
              >
                02
              </Text>

              <View>
                <View
                  style={{
                    width: 38,
                    height: 3,
                    backgroundColor: P.accent,
                    borderRadius: ST.pillRadiusPt,
                    marginBottom: 12,
                  }}
                />
                <Text
                  style={[
                    s.eyebrowAccent,
                    isBoardroom ? { color: '#F59E0B' } : {},
                  ]}
                >
                  SANTER WORKSPACE
                </Text>
                <Text
                  style={{
                    fontSize: 34,
                    ...fh.hBold,
                    color: isBoardroom ? '#FFFFFF' : P.ink,
                    marginTop: 5,
                    marginBottom: 10,
                  }}
                >
                  Studio Report
                </Text>
                <View style={[s.periodPill, { alignSelf: 'flex-start' }]}>
                  <Text style={s.periodPillText}>{periodDisplayLabel}</Text>
                </View>
              </View>

              <Text
                style={{
                  fontSize: 8.4,
                  ...fh.bReg,
                  color: isBoardroom ? '#D1CEE0' : P.inkSecondary,
                }}
              >
                {totalUsahaLabel} · Rincian Pengeluaran (CPM), Notes &amp; Bukti
                SS
              </Text>
            </View>

            <View
              style={{
                width: 504,
                height: PAGE_H,
                backgroundColor: isEditorial ? P.canvasBg : '#FFFFFF',
                padding: 24,
                justifyContent: 'center',
              }}
            >
              <Text style={[s.eyebrowAccent, { marginBottom: 10 }]}>
                Daftar Unit ({studioDeckOrder.length})
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                {studioDeckOrder.map((u) => (
                  <View
                    key={u.id}
                    style={[
                      s.whiteCard,
                      {
                        width: 146,
                        height: 88,
                        padding: 10,
                        justifyContent: 'space-between',
                        backgroundColor: P.porcelain,
                      },
                    ]}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <UnitLogoBox
                        logoUrl={u.logoUrl}
                        name={u.name}
                        size={27}
                        fh={fh}
                        palette={P}
                        styleTokens={ST}
                      />
                      <Text
                        style={{
                          fontSize: 6.6,
                          ...fh.nBold,
                          color:
                            u.unitType === 'project' ? P.sandInk : P.accentDeep,
                          backgroundColor:
                            u.unitType === 'project'
                              ? P.sandBg
                              : P.accentSurface,
                          paddingHorizontal: 5.5,
                          paddingVertical: 1.8,
                          borderRadius: ST.pillRadiusPt,
                        }}
                      >
                        {u.unitType === 'project' ? 'Project' : 'Studio'}
                      </Text>
                    </View>

                    <View>
                      <Text
                        style={{
                          fontSize: 8.8,
                          ...fh.hBold,
                          color: P.ink,
                          maxLines: 1,
                        }}
                      >
                        {u.name}
                      </Text>
                      <Text
                        style={{
                          fontSize: 7.1,
                          ...fh.bReg,
                          color: P.inkSecondary,
                          marginTop: 1.5,
                          maxLines: 1,
                        }}
                      >
                        {u.coordinator}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </Page>
      )}

      {/* =================================================================== */}
      {/* PAGES 6–17 — PER-STUDIO SLIDES (2-ZONE WIDE NOTES + TIGHT MRG)      */}
      {/* =================================================================== */}
      {includeStudioSlides &&
        studioDeckOrder.map((u, studioIdx) => {
          const studioHeadlineUsd = getUnitHeadlineUsd(u);
          const mrgSeries = buildStudioRollingMrgSeries({
            studioSlug: u.slug,
            studioId: u.studioId,
            activePeriodKey,
            activeMonth,
            activeMonthUsd: u.activeMonthUsd,
            liveRevenueByPeriodAndStudio,
          });
          const weeklySeries = isWeekly
            ? buildStudioWeeklySeries({
                w1Usd: u.w1Usd,
                w2Usd: u.w2Usd,
                w3Usd: u.w3Usd,
                w4Usd: u.w4Usd,
                selectedWeek: weekNum,
                prevMonthW4Usd: u.prevMonthW4Usd,
              })
            : null;
          const growthSeriesPoints = weeklySeries
            ? weeklySeries.points
            : mrgSeries.points;
          const growthDeltaBadge = weeklySeries
            ? weeklySeries.wowDelta
            : mrgSeries.momDelta;
          const effectiveStudioNotes = isWeekly
            ? resolveWeeklyStudioNotes({
                weeklyNotes: u.weeklyNotes,
                fallbackMonthlyNotes: u.notes,
              })
            : u.notes;
          const teamMembersCompact = Array.from(
            new Set(
              [...u.adminMarketing, ...u.talentProduksi].filter(
                (n) =>
                  n.trim().toLowerCase() !== u.coordinator.trim().toLowerCase()
              )
            )
          );

          const eqItems = sortEquityItemsByOrder(u.equityItems ?? []);
          const totalShotsCount = eqItems.reduce(
            (acc, it) => acc + getEquityItemProofList(it).length,
            0
          );

          const cpmLayout = buildDetailedStudioCpmLayout({
            groups: u.ffExpenseGroups ?? [],
            fallbackCpmIdr: u.cpmIdr || u.ffPengeluaranIDR,
            fxRate,
          });
          const notesLayout = computeNotesTypography(effectiveStudioNotes);
          const brMetrics = computeStudioBottomRightMetrics({
            activeMonthUsd: studioHeadlineUsd,
            realizedIdr: isWeekly
              ? roundIdr(studioHeadlineUsd * fxRate)
              : u.ffPendapatanIDR,
            totalCpmIdr: cpmLayout.totalCpmIdr,
            totalEquityIdr: u.totalEquity,
            fxRate,
          });

          const hasTopStudioHeader = tpl.layout.studioMode !== 'classic_bento';
          const hasNordicKpiStrip =
            tpl.layout.studioMode === 'nordic_kpi_strip';
          const topStripH = hasTopStudioHeader ? (isNordic ? 40 : 44) : 0;

          const cpmLeftRows = cpmLayout.leftColumn.reduce(
            (sum, c) => sum + c.rows.length,
            0
          );
          const cpmRightRows = cpmLayout.rightColumn.reduce(
            (sum, c) => sum + c.rows.length,
            0
          );
          const effectiveRevenueItems =
            isWeekly && u.weeklyAccounts && u.weeklyAccounts.length > 0
              ? buildWeeklyRevenueStreamsForStudio({
                  weeklyAccounts: u.weeklyAccounts,
                  selectedWeek: weekNum,
                  fxRate,
                })
              : (u.ffRevenueStreams ?? []);
          const revenueLayout = computeRevenueBlockLayout({
            revenueItems: effectiveRevenueItems,
            notesTier: notesLayout.tier,
            cpmMaxRows: Math.max(cpmLeftRows, cpmRightRows),
            fxRate,
          });
          const proportions = computeStudioVerticalProportions({
            notes: effectiveStudioNotes,
            cpmLeftRows,
            cpmRightRows,
            revenueRowCount: revenueLayout.visualRowCount,
            templateId: tpl.id,
          });

          const workspacePadH = proportions.slidePadHPt;
          const workspacePadV = proportions.slidePadVPt;
          const bodyH = PAGE_H - topStripH - workspacePadV * 2;
          const proofGalleryH = bodyH - 76 - 10 - 32;

          // Dynamically adapt CPM row height & compact MRG bar height in lockstep with NOTES UPDATE + ESTIMASI PENDAPATAN
          const kpiStripReservePt = hasNordicKpiStrip ? 46 : 0;
          const availableTopRowH = Math.max(
            200,
            bodyH - kpiStripReservePt - notesLayout.recommendedBoxHeightPt - 10
          );
          const estimatedCpmBodyH = Math.max(
            105,
            availableTopRowH -
              proportions.pdfRevenueBlockHeightPt -
              proportions.revenueToCpmGapPt -
              42
          );
          const leftLines = cpmLayout.leftColumn.reduce(
            (sum, c) => sum + 1.15 + c.rows.length,
            0
          );
          const rightLines = cpmLayout.rightColumn.reduce(
            (sum, c) => sum + 1.15 + c.rows.length,
            0
          );
          const maxColLines = Math.max(1, leftLines, rightLines);
          const fittedRowHeightPt = Math.min(
            proportions.pdfCpmRowHeightPt,
            Math.max(
              9.2,
              Math.floor(((estimatedCpmBodyH - 4) / maxColLines) * 10) / 10
            )
          );
          const fittedRowFontPt = Math.min(
            proportions.cpmFontSize,
            Math.max(5.5, fittedRowHeightPt - 4.8)
          );
          const fittedHeaderFontPt = Math.min(
            proportions.cpmHeaderFontPt,
            fittedRowFontPt + 0.3
          );

          const fixedLeftColumnOverheadPt = !hasTopStudioHeader ? 264 : 178;
          const maxSafeMrgSvgH = Math.max(
            62,
            Math.floor(availableTopRowH - fixedLeftColumnOverheadPt)
          );
          const mrgSvgH = Math.min(proportions.mrgSvgHeight, maxSafeMrgSvgH);

          return (
            <React.Fragment key={u.id}>
              <Page
                size={{ width: PAGE_W, height: PAGE_H }}
                wrap={false}
                style={[
                  s.pageCanvas,
                  {
                    backgroundColor:
                      isMinimal || isLedger
                        ? '#FFFFFF'
                        : isEditorial || isNordic
                          ? P.canvasBg
                          : P.subtleSurface,
                    flexDirection: 'column',
                  },
                ]}
              >
                {/* OPTIONAL FULL-WIDTH TOP STUDIO IDENTITY STRIP */}
                {hasTopStudioHeader && (
                  <View
                    style={{
                      width: PAGE_W,
                      height: topStripH,
                      backgroundColor: isBoardroom
                        ? P.headerBandBg
                        : isEditorial
                          ? P.canvasBg
                          : isLedger
                            ? P.porcelain
                            : P.headerBandBg,
                      borderBottomWidth: isBoardroom
                        ? 2.5
                        : isEditorial
                          ? 2
                          : ST.borderWidthPt,
                      borderBottomColor:
                        isBoardroom || isEditorial ? P.accent : P.border,
                      paddingHorizontal: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      {isLedger && (
                        <Text
                          style={{
                            fontSize: 7,
                            ...fh.nBold,
                            color: '#FFFFFF',
                            backgroundColor: P.ink,
                            paddingHorizontal: 5.5,
                            paddingVertical: 2.5,
                          }}
                        >
                          [U{String(studioIdx + 1).padStart(2, '0')}]
                        </Text>
                      )}
                      <UnitLogoBox
                        logoUrl={u.logoUrl}
                        name={u.name}
                        size={28}
                        fh={fh}
                        palette={P}
                        styleTokens={ST}
                      />
                      <View>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              ...fh.hBold,
                              color: isBoardroom ? '#FFFFFF' : P.ink,
                            }}
                          >
                            {u.name}
                          </Text>
                          <Text
                            style={{
                              fontSize: 6.4,
                              ...fh.nBold,
                              color: isBoardroom ? '#FDE68A' : P.accentDeep,
                              backgroundColor: isBoardroom
                                ? '#262235'
                                : P.accentSurface,
                              paddingHorizontal: 6,
                              paddingVertical: 1.6,
                              borderRadius: ST.pillRadiusPt,
                            }}
                          >
                            {u.unitType === 'project' ? 'Project' : 'Studio'} ·{' '}
                            {u.niche}
                          </Text>
                        </View>
                        <Text
                          style={{
                            fontSize: 6.8,
                            ...fh.bReg,
                            color: isBoardroom ? '#D1CEE0' : P.inkSecondary,
                            marginTop: 1.5,
                            maxLines: 1,
                          }}
                        >
                          Koor: {u.coordinator}
                          {teamMembersCompact.length > 0
                            ? ` · Tim: ${teamMembersCompact.join(', ')}`
                            : ''}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      {u.markets.slice(0, 3).map((m) => (
                        <Text
                          key={m}
                          style={{
                            fontSize: 6.4,
                            ...fh.nReg,
                            color: isBoardroom ? '#D1CEE0' : P.inkSecondary,
                            backgroundColor: isBoardroom
                              ? '#221E2E'
                              : '#FFFFFF',
                            borderWidth: 1,
                            borderColor: isBoardroom ? '#352E47' : P.border,
                            paddingHorizontal: 6,
                            paddingVertical: 1.8,
                            borderRadius: ST.pillRadiusPt,
                          }}
                        >
                          {m}
                        </Text>
                      ))}
                      <View
                        style={{
                          backgroundColor: P.headerPillBg,
                          borderWidth: ST.borderWidthPt,
                          borderColor: P.headerPillBorder,
                          borderRadius: ST.pillRadiusPt,
                          paddingHorizontal: 8.5,
                          paddingVertical: 2.5,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 7.2,
                            ...fh.nBold,
                            color: P.headerPillInk,
                          }}
                        >
                          {periodDisplayLabel}
                        </Text>
                      </View>
                    </View>
                  </View>
                )}

                {/* ========================================================= */}
                {/* 2-ZONE STUDIO WORKSPACE (MAIN ZONE 534pt + RIGHT 260pt)   */}
                {/* ========================================================= */}
                <View
                  style={{
                    width: PAGE_W,
                    height: PAGE_H - topStripH,
                    paddingHorizontal: workspacePadH,
                    paddingVertical: workspacePadV,
                    flexDirection: 'row',
                    gap: 12,
                  }}
                >
                  {/* ======================================================= */}
                  {/* LEFT + CENTER MAIN ZONE (534pt WIDTH)                   */}
                  {/* ======================================================= */}
                  <View
                    style={{
                      width: 534,
                      height: bodyH,
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    {/* NORDIC ONLY: TOP 4-METRIC SOFT BENTO KPI STRIP */}
                    {hasNordicKpiStrip && (
                      <View
                        style={{
                          width: 534,
                          height: 36,
                          flexDirection: 'row',
                          gap: 8,
                          flexShrink: 0,
                        }}
                      >
                        {[
                          {
                            label: 'Kas Likuid',
                            val: formatIDR(u.kasTabungan),
                            bg: '#FFFFFF',
                            ink: P.ink,
                          },
                          {
                            label: 'Total Equity',
                            val: formatIDR(u.totalEquity),
                            bg: P.accentSurface,
                            ink: P.accentDeep,
                          },
                          {
                            label: isWeekly ? 'WRG / Weekly (USD)' : 'MRG (USD)',
                            val: formatUSD(studioHeadlineUsd),
                            bg: '#FFFFFF',
                            ink: P.accent,
                          },
                          {
                            label: 'Total CPM',
                            val: formatIDR(cpmLayout.totalCpmIdr),
                            bg: '#FFFFFF',
                            ink: P.ink,
                          },
                        ].map((kpi) => (
                          <View
                            key={kpi.label}
                            style={{
                              flex: 1,
                              borderRadius: 11,
                              backgroundColor: kpi.bg,
                              borderWidth: 1,
                              borderColor: P.border,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              justifyContent: 'center',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 5.7,
                                ...fh.nBold,
                                color: P.inkMicro,
                                textTransform: 'uppercase',
                              }}
                            >
                              {kpi.label}
                            </Text>
                            <Text
                              style={{
                                fontSize: 8.2,
                                ...fh.nBold,
                                color: kpi.ink,
                                marginTop: 1,
                              }}
                            >
                              {kpi.val}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}

                    {/* TOP ROW: LEFT SUB-COLUMN (192pt) + CENTER SUB-COLUMN (331pt) */}
                    <View
                      style={{
                        flexGrow: 1,
                        flexShrink: 1,
                        minHeight: 0,
                        flexDirection: 'row',
                        gap: proportions.columnGapPt,
                      }}
                    >
                      {/* LEFT SUB-COLUMN (192pt): PROMINENT KAS + EQUITY + COMPACT MRG */}
                      <View
                        style={{
                          width: 192,
                          flexDirection: 'column',
                          justifyContent: 'flex-start',
                          gap: proportions.pdfStackGapPt,
                        }}
                      >
                        {/* Inline Studio Identity Card (Classic Bento / Helios) */}
                        {!hasTopStudioHeader && (
                          <View
                            style={[
                              s.whiteCard,
                              {
                                padding: 7.5,
                                gap: 3.5,
                              },
                            ]}
                          >
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6.5,
                              }}
                            >
                              <UnitLogoBox
                                logoUrl={u.logoUrl}
                                name={u.name}
                                size={26}
                                fh={fh}
                                palette={P}
                                styleTokens={ST}
                              />
                              <View style={{ flex: 1 }}>
                                <Text
                                  style={{
                                    fontSize: 10.6,
                                    ...fh.hBold,
                                    color: P.ink,
                                    maxLines: 1,
                                  }}
                                >
                                  {u.name}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 6.4,
                                    ...fh.bReg,
                                    color: P.inkMicro,
                                  }}
                                >
                                  {periodDisplayLabel}
                                </Text>
                              </View>
                            </View>

                            <View
                              style={{
                                flexDirection: 'row',
                                flexWrap: 'wrap',
                                gap: 3,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 5.9,
                                  ...fh.nBold,
                                  color: P.accentDeep,
                                  backgroundColor: P.accentSurface,
                                  paddingHorizontal: 5,
                                  paddingVertical: 1.4,
                                  borderRadius: ST.pillRadiusPt,
                                }}
                              >
                                {u.unitType === 'project'
                                  ? 'Project'
                                  : 'Studio'}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 5.9,
                                  ...fh.bReg,
                                  color: P.inkSecondary,
                                  backgroundColor: P.subtleSurface,
                                  borderWidth: 1,
                                  borderColor: P.border,
                                  paddingHorizontal: 5,
                                  paddingVertical: 1.2,
                                  borderRadius: ST.pillRadiusPt,
                                }}
                              >
                                {u.niche}
                              </Text>
                              {u.markets.slice(0, 3).map((m) => (
                                <Text
                                  key={m}
                                  style={{
                                    fontSize: 5.7,
                                    ...fh.nReg,
                                    color: P.inkSecondary,
                                    backgroundColor: P.porcelain,
                                    borderWidth: 1,
                                    borderColor: P.borderSoft,
                                    paddingHorizontal: 4.5,
                                    paddingVertical: 1.2,
                                    borderRadius: ST.pillRadiusPt,
                                  }}
                                >
                                  {m}
                                </Text>
                              ))}
                            </View>

                            <View
                              style={{
                                borderTopWidth: 0.8,
                                borderTopColor: P.borderSoft,
                                paddingTop: 3,
                                gap: 1,
                              }}
                            >
                              <View
                                style={{
                                  flexDirection: 'row',
                                  gap: 2.5,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 6.3,
                                    ...fh.bBold,
                                    color: P.accentDeep,
                                  }}
                                >
                                  Koor:
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 6.3,
                                    ...fh.bReg,
                                    color: P.ink,
                                    flex: 1,
                                    maxLines: 1,
                                  }}
                                >
                                  {u.coordinator}
                                </Text>
                              </View>
                              {teamMembersCompact.length > 0 && (
                                <Text
                                  style={{
                                    fontSize: 5.9,
                                    ...fh.bReg,
                                    color: P.inkSecondary,
                                    lineHeight: 1.22,
                                    maxLines: 2,
                                  }}
                                >
                                  Tim: {teamMembersCompact.join(', ')}
                                </Text>
                              )}
                            </View>
                          </View>
                        )}

                        {/* Prominent Total Kas Tabungan + Total Equity Anchor Cards */}
                        <View
                          style={{
                            borderRadius: ST.innerRadiusPt,
                            backgroundColor: P.accentSurface,
                            borderWidth: ST.borderWidthPt,
                            borderColor: P.accentSurfaceBorder,
                            paddingHorizontal: 11,
                            paddingVertical: proportions.pdfKasEquityPadYPt,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 6.5,
                              ...fh.nBold,
                              color: P.accentDeep,
                              textTransform: 'uppercase',
                              letterSpacing: 0.65,
                            }}
                          >
                            {isLedger ? '[01A] ' : ''}Total Kas Tabungan (Likuid)
                          </Text>
                          <Text
                            style={{
                              fontSize: hasNordicKpiStrip ? 14.5 : 15.5,
                              ...fh.nBold,
                              color: P.ink,
                              marginTop: 2.5,
                              maxLines: 1,
                            }}
                          >
                            {formatIDR(u.kasTabungan)}
                          </Text>
                        </View>

                        <View
                          style={{
                            borderRadius: ST.innerRadiusPt,
                            backgroundColor: P.equityHighlightBg,
                            borderWidth: isLedger ? ST.borderWidthPt : 0,
                            borderColor: P.border,
                            paddingHorizontal: 11,
                            paddingVertical: proportions.pdfKasEquityPadYPt + 0.5,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 6.5,
                              ...fh.nBold,
                              color: P.equityHighlightSub,
                              textTransform: 'uppercase',
                              letterSpacing: 0.65,
                            }}
                          >
                            {isLedger ? '[01B] ' : ''}Total Equity (Kas +
                            Ditahan)
                          </Text>
                          <Text
                            style={{
                              fontSize: hasNordicKpiStrip ? 15.2 : 16.5,
                              ...fh.nBold,
                              color: P.equityHighlightInk,
                              marginTop: 2.5,
                              maxLines: 1,
                            }}
                          >
                            {formatIDR(u.totalEquity)}
                          </Text>
                        </View>

                        {/* COMPACT SECONDARY MRG (USD) CARD */}
                        <View
                          style={[
                            s.whiteCard,
                            {
                              flexShrink: 0,
                              paddingHorizontal: 8.5,
                              paddingVertical: Math.max(
                                5.5,
                                proportions.pdfCardPadYPt
                              ),
                              justifyContent: 'flex-start',
                            },
                          ]}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <View>
                              <Text
                                style={{
                                  fontSize: 6.3,
                                  ...fh.nBold,
                                  color: P.accentDeep,
                                  textTransform: 'uppercase',
                                  letterSpacing: 0.5,
                                }}
                              >
                                {isLedger ? '[01C] ' : ''}
                                {isWeekly ? 'WRG / WEEKLY (USD)' : 'MRG (USD)'}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 9.6,
                                  ...fh.nBold,
                                  color: P.ink,
                                  marginTop: 1,
                                }}
                              >
                                {formatUSD(studioHeadlineUsd)}
                              </Text>
                            </View>
                            {growthDeltaBadge && (
                              <View
                                style={{
                                  backgroundColor: growthDeltaBadge.positive
                                    ? P.surplusBg
                                    : P.deficitBg,
                                  borderWidth: 1,
                                  borderColor: growthDeltaBadge.positive
                                    ? P.surplusBorder
                                    : P.deficitBorder,
                                  borderRadius: ST.pillRadiusPt,
                                  paddingHorizontal: 5,
                                  paddingVertical: 1.5,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 6.0,
                                    ...fh.nBold,
                                    color: growthDeltaBadge.positive
                                      ? P.surplusInk
                                      : P.deficitInk,
                                  }}
                                >
                                  {growthDeltaBadge.label}
                                </Text>
                              </View>
                            )}
                          </View>

                          <CompactLeftMrgChart
                            julUsd={mrgSeries.julUsd}
                            aguUsd={mrgSeries.aguUsd}
                            sepUsd={mrgSeries.sepUsd}
                            oktUsd={mrgSeries.oktUsd}
                            points={growthSeriesPoints}
                            activeMonth={activeMonth}
                            fh={fh}
                            palette={P}
                            styleTokens={ST}
                            svgHeight={mrgSvgH}
                            headerGapPt={proportions.pdfMrgHeaderGapPt}
                            chartW={172}
                          />
                        </View>
                      </View>

                      {/* CENTER SUB-COLUMN (331pt): SEPARATED PENDAPATAN CARD + 2-COL CPM CARD */}
                      <View
                        style={{
                          width: 331,
                          flexDirection: 'column',
                          gap: proportions.revenueToCpmGapPt,
                        }}
                      >
                        {/* DISTINCT TOP CARD: ESTIMASI PENDAPATAN */}
                        <View
                          style={[
                            s.whiteCard,
                            {
                              overflow: 'hidden',
                              backgroundColor: '#FFFFFF',
                              flexShrink: 0,
                            },
                          ]}
                        >
                          <View
                            style={{
                              height: 20,
                              backgroundColor: P.surplusBg,
                              borderBottomWidth: ST.borderWidthPt,
                              borderBottomColor: P.surplusBorder,
                              paddingHorizontal: 10,
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 6.7,
                                  ...fh.nBold,
                                  color: P.surplusInk,
                                  textTransform: 'uppercase',
                                  letterSpacing: 0.5,
                                }}
                              >
                                {isWeekly
                                  ? `Estimasi Pendapatan (Week ${weekNum})`
                                  : 'Estimasi Pendapatan'}
                              </Text>
                              <View
                                style={{
                                  backgroundColor: '#FFFFFF',
                                  borderWidth: 0.7,
                                  borderColor: P.surplusBorder,
                                  borderRadius: ST.pillRadiusPt,
                                  paddingHorizontal: 4.5,
                                  paddingVertical: 0.8,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 5.5,
                                    ...fh.nBold,
                                    color: P.surplusInk,
                                  }}
                                >
                                  {revenueLayout.accountCount} akun
                                </Text>
                              </View>
                            </View>
                            <View
                              style={{
                                backgroundColor: '#FFFFFF',
                                borderWidth: 0.7,
                                borderColor: P.surplusBorder,
                                borderRadius: ST.pillRadiusPt,
                                paddingHorizontal: 5.5,
                                paddingVertical: 1,
                                flexShrink: 0,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 5.6,
                                  ...fh.nBold,
                                  color: P.accentDeep,
                                }}
                              >
                                Kurs {formatIDR(fxRate)}/USD
                              </Text>
                            </View>
                          </View>

                          <View
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 3.5,
                              backgroundColor: '#FFFFFF',
                            }}
                          >
                            {revenueLayout.isEmpty ? (
                              <View
                                style={{
                                  height: proportions.pdfRevenueRowHeightPt,
                                  justifyContent: 'center',
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 6.0,
                                    ...fh.bReg,
                                    color: P.inkMicro,
                                  }}
                                >
                                  {revenueLayout.emptyLabel}
                                </Text>
                              </View>
                            ) : revenueLayout.columns === 1 ? (
                              revenueLayout.items.map((it, idx) => (
                                <View
                                  key={it.id}
                                  style={{
                                    height: proportions.pdfRevenueRowHeightPt,
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    borderBottomWidth:
                                      idx < revenueLayout.items.length - 1
                                        ? 0.5
                                        : 0,
                                    borderBottomColor: P.borderSoft,
                                  }}
                                >
                                  <View
                                    style={{
                                      flexDirection: 'row',
                                      alignItems: 'center',
                                      gap: 3,
                                      flex: 1,
                                      paddingRight: 6,
                                    }}
                                  >
                                    <Text
                                      style={{
                                        fontSize: 6.1,
                                        ...fh.bSemi,
                                        color: P.ink,
                                        maxLines: 1,
                                      }}
                                    >
                                      {it.name}
                                    </Text>
                                    {it.platform ? (
                                      <Text
                                        style={{
                                          fontSize: 5.7,
                                          ...fh.bReg,
                                          color: P.inkSecondary,
                                          maxLines: 1,
                                        }}
                                      >
                                        &middot; {it.platform}
                                      </Text>
                                    ) : null}
                                    <Text
                                      style={{
                                        fontSize: 5.7,
                                        ...fh.nReg,
                                        color: P.inkMicro,
                                        maxLines: 1,
                                      }}
                                    >
                                      &middot; {formatUSD(it.usd)}
                                    </Text>
                                  </View>
                                  <Text
                                    style={{
                                      fontSize: 6.2,
                                      ...fh.nBold,
                                      color: P.ink,
                                      flexShrink: 0,
                                    }}
                                  >
                                    {formatIDR(it.idr)}
                                  </Text>
                                </View>
                              ))
                            ) : (
                              <View style={{ flexDirection: 'row' }}>
                                <View
                                  style={{
                                    width: '50%',
                                    paddingRight: 5,
                                    borderRightWidth: 0.7,
                                    borderRightColor: P.borderSoft,
                                  }}
                                >
                                  {revenueLayout.leftItems.map((it, idx) => (
                                    <View
                                      key={it.id}
                                      style={{
                                        height:
                                          proportions.pdfRevenueRowHeightPt,
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        borderBottomWidth:
                                          idx <
                                          revenueLayout.leftItems.length - 1
                                            ? 0.5
                                            : 0,
                                        borderBottomColor: P.borderSoft,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          fontSize: 5.7,
                                          ...fh.bSemi,
                                          color: P.ink,
                                          flex: 1,
                                          paddingRight: 4,
                                          maxLines: 1,
                                        }}
                                      >
                                        {it.name}
                                        {it.platform ? ` \u00B7 ${it.platform}` : ''}
                                      </Text>
                                      <View
                                        style={{
                                          flexShrink: 0,
                                          flexDirection: 'row',
                                          alignItems: 'center',
                                          gap: 2.5,
                                        }}
                                      >
                                        <Text
                                          style={{
                                            fontSize: 5.3,
                                            ...fh.nReg,
                                            color: P.inkMicro,
                                          }}
                                        >
                                          {formatUSD(it.usd)}
                                        </Text>
                                        <Text
                                          style={{
                                            fontSize: 5.8,
                                            ...fh.nBold,
                                            color: P.ink,
                                          }}
                                        >
                                          {formatIDR(it.idr)}
                                        </Text>
                                      </View>
                                    </View>
                                  ))}
                                </View>
                                <View
                                  style={{
                                    width: '50%',
                                    paddingLeft: 5,
                                  }}
                                >
                                  {revenueLayout.rightItems.map((it, idx) => (
                                    <View
                                      key={it.id}
                                      style={{
                                        height:
                                          proportions.pdfRevenueRowHeightPt,
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        borderBottomWidth:
                                          idx <
                                          revenueLayout.rightItems.length - 1
                                            ? 0.5
                                            : 0,
                                        borderBottomColor: P.borderSoft,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          fontSize: 5.7,
                                          ...fh.bSemi,
                                          color: P.ink,
                                          flex: 1,
                                          paddingRight: 4,
                                          maxLines: 1,
                                        }}
                                      >
                                        {it.name}
                                        {it.platform ? ` \u00B7 ${it.platform}` : ''}
                                      </Text>
                                      <View
                                        style={{
                                          flexShrink: 0,
                                          flexDirection: 'row',
                                          alignItems: 'center',
                                          gap: 2.5,
                                        }}
                                      >
                                        <Text
                                          style={{
                                            fontSize: 5.3,
                                            ...fh.nReg,
                                            color: P.inkMicro,
                                          }}
                                        >
                                          {formatUSD(it.usd)}
                                        </Text>
                                        <Text
                                          style={{
                                            fontSize: 5.8,
                                            ...fh.nBold,
                                            color: P.ink,
                                          }}
                                        >
                                          {formatIDR(it.idr)}
                                        </Text>
                                      </View>
                                    </View>
                                  ))}
                                </View>
                              </View>
                            )}
                          </View>

                          <View
                            style={{
                              height: 20,
                              backgroundColor: P.surplusBg,
                              borderTopWidth: 1.1,
                              borderTopColor: P.surplusBorder,
                              paddingHorizontal: 10,
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 6.7,
                                ...fh.bBold,
                                color: P.surplusInk,
                              }}
                            >
                              {isWeekly
                                ? `Total Pendapatan Week ${weekNum}`
                                : 'Total Estimasi Pendapatan'}
                            </Text>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                flexShrink: 0,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 7.3,
                                  ...fh.nBold,
                                  color: P.surplusInk,
                                }}
                              >
                                {formatIDR(revenueLayout.totalIdr)}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 6.2,
                                  ...fh.nReg,
                                  color: P.inkSecondary,
                                }}
                              >
                                (&asymp; {formatUSD(revenueLayout.totalUsd)})
                              </Text>
                            </View>
                          </View>
                        </View>

                        {/* DISTINCT BOTTOM CARD: RINCIAN PENGELUARAN (CPM) */}
                        <View
                          style={[
                            s.whiteCard,
                            {
                              flex: 1,
                              overflow: 'hidden',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              backgroundColor: '#FFFFFF',
                            },
                          ]}
                        >
                          <View
                            style={{
                              height: 20,
                              backgroundColor: isBoardroom
                                ? P.headerBandBg
                                : P.porcelain,
                              borderBottomWidth: ST.borderWidthPt,
                              borderBottomColor: P.border,
                              paddingHorizontal: 10,
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 6.7,
                                ...fh.nBold,
                                color: isBoardroom ? '#FFFFFF' : P.accentDeep,
                                textTransform: 'uppercase',
                                letterSpacing: 0.55,
                              }}
                            >
                              {isLedger
                                ? '[02] RINCIAN PENGELUARAN (CPM)'
                                : 'Rincian Pengeluaran (CPM)'}
                            </Text>
                            <Text
                              style={{
                                fontSize: 5.6,
                                ...fh.nReg,
                                color: isBoardroom ? '#D1D5DB' : P.inkMicro,
                              }}
                            >
                              6 Kategori &middot; 2 Kolom
                            </Text>
                          </View>

                          <View
                            style={{
                              flex: 1,
                              flexDirection: 'row',
                              overflow: 'hidden',
                            }}
                          >
                            <View
                              style={{
                                width: '50%',
                                height: '100%',
                                borderRightWidth: 1,
                                borderRightColor: P.border,
                              }}
                            >
                              <PdfCpmCategoryColumn
                                blocks={cpmLayout.leftColumn}
                                headerFontPt={fittedHeaderFontPt}
                                rowFontPt={fittedRowFontPt}
                                rowHeightPt={fittedRowHeightPt}
                                fh={fh}
                                palette={P}
                              />
                            </View>
                            <View style={{ width: '50%', height: '100%' }}>
                              <PdfCpmCategoryColumn
                                blocks={cpmLayout.rightColumn}
                                headerFontPt={fittedHeaderFontPt}
                                rowFontPt={fittedRowFontPt}
                                rowHeightPt={fittedRowHeightPt}
                                fh={fh}
                                palette={P}
                              />
                            </View>
                          </View>

                          <View
                            style={{
                              height: 21,
                              backgroundColor: P.accentSurface,
                              borderTopWidth: 1.2,
                              borderTopColor: P.accent,
                              paddingHorizontal: 10,
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 6.8,
                                ...fh.bBold,
                                color: P.accentDeep,
                              }}
                            >
                              Total Pengeluaran (CPM)
                            </Text>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 7.4,
                                  ...fh.nBold,
                                  color: P.ink,
                                }}
                              >
                                {formatIDR(cpmLayout.totalCpmIdr)}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 6.3,
                                  ...fh.nReg,
                                  color: P.inkSecondary,
                                }}
                              >
                                (&asymp; {formatUSD(cpmLayout.totalCpmUsd)})
                              </Text>
                            </View>
                          </View>
                        </View>
                      </View>
                    </View>

                    {/* ===================================================== */}
                    {/* BOTTOM ROW: 100%-SPAN NOTES UPDATE (ZERO OVERLAP!)    */}
                    {/* ===================================================== */}
                    <View
                      style={[
                        s.whiteCard,
                        {
                          width: 534,
                          flexShrink: 0,
                          backgroundColor: '#FFFFFF',
                          borderLeftWidth: isLedger
                            ? ST.borderWidthPt
                            : isEditorial
                              ? 1
                              : 3.5,
                          borderLeftColor: isLedger ? P.border : P.accent,
                          paddingHorizontal: 11,
                          paddingVertical: 7.5,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: ST.italicNotesHeader ? 8.2 : 6.9,
                          ...(ST.italicNotesHeader ? fh.hItalic : fh.nBold),
                          color: P.accentDeep,
                          textTransform: ST.italicNotesHeader
                            ? undefined
                            : 'uppercase',
                          letterSpacing: ST.italicNotesHeader ? 0.2 : 0.7,
                          marginBottom: 4,
                        }}
                      >
                        {isLedger
                          ? `[03] NOTES UPDATE // ${periodUpperLabel}`
                          : ST.italicNotesHeader
                            ? `Notes Update — ${periodDisplayLabel}`
                            : `Notes Update · ${periodDisplayLabel}`}
                      </Text>

                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        {notesLayout.columnLists.map((colBullets, cIdx) => (
                          <View
                            key={`ncol-${cIdx}`}
                            style={{
                              flex: 1,
                              flexDirection: 'column',
                              gap: 4,
                            }}
                          >
                            {colBullets.map((noteText, bIdx) => (
                              <View
                                key={`nb-${cIdx}-${bIdx}`}
                                style={{
                                  flexDirection: 'row',
                                  gap: 4,
                                  alignItems: 'flex-start',
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: notesLayout.fontSizePt,
                                    ...fh.bBold,
                                    color: P.accent,
                                    lineHeight: notesLayout.lineHeight,
                                  }}
                                >
                                  •
                                </Text>
                                <Text
                                  style={{
                                    fontSize: notesLayout.fontSizePt,
                                    ...fh.bReg,
                                    color: P.ink,
                                    lineHeight: notesLayout.lineHeight,
                                    flex: 1,
                                  }}
                                >
                                  {noteText}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ))}
                      </View>
                    </View>
                  </View>

                  {/* ======================================================= */}
                  {/* RIGHT ZONE (260pt WIDTH): FULL-HEIGHT BUKTI SS          */}
                  {/* ======================================================= */}
                  <View
                    style={{
                      width: 260,
                      height: bodyH,
                      gap: 10,
                      justifyContent: 'space-between',
                    }}
                  >
                    <View
                      style={[
                        s.whiteCard,
                        {
                          height: bodyH - 76 - 10,
                          padding: 9,
                          justifyContent: 'space-between',
                          backgroundColor: P.porcelain,
                        },
                      ]}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          height: 17,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 6.8,
                            ...fh.nBold,
                            color: P.accentDeep,
                            textTransform: 'uppercase',
                            letterSpacing: 0.5,
                          }}
                        >
                          {isLedger
                            ? '[04] BUKTI SALDO & VERIFIKASI'
                            : 'Bukti Saldo & Verifikasi'}
                        </Text>
                        <View
                          style={{
                            backgroundColor: P.accentSurface,
                            borderRadius: ST.pillRadiusPt,
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 6.1,
                              ...fh.nBold,
                              color: P.accentDeep,
                            }}
                          >
                            {eqItems.length} Pos · {totalShotsCount} Bukti SS
                          </Text>
                        </View>
                      </View>

                      <StudioColumn3ProofGallery
                        items={eqItems}
                        studioName={u.name}
                        fh={fh}
                        palette={P}
                        styleTokens={ST}
                        availableHeight={proofGalleryH}
                      />
                    </View>

                    {/* Bottom-Right Summary Box (Realisasi Omzet, Total CPM, Selisih + Runway) */}
                    <View
                      style={[
                        s.whiteCard,
                        {
                          height: 76,
                          paddingHorizontal: 9.5,
                          paddingVertical: 6.5,
                          justifyContent: 'space-between',
                          backgroundColor: '#FFFFFF',
                        },
                      ]}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 6.6,
                            ...fh.bReg,
                            color: P.inkSecondary,
                          }}
                        >
                          {isWeekly
                            ? `Realisasi Omzet W${weekNum}`
                            : 'Realisasi Omzet'}
                        </Text>
                        <Text
                          style={{
                            fontSize: 7.2,
                            ...fh.nBold,
                            color: P.ink,
                          }}
                        >
                          {formatUSD(brMetrics.realisasiOmzetUsd)} · &asymp;{' '}
                          {formatIDR(brMetrics.realisasiOmzetIdr)}
                        </Text>
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 6.6,
                            ...fh.bReg,
                            color: P.inkSecondary,
                          }}
                        >
                          Total Pengeluaran (CPM)
                        </Text>
                        <Text
                          style={{
                            fontSize: 7.2,
                            ...fh.nBold,
                            color: P.inkSecondary,
                          }}
                        >
                          {formatIDR(brMetrics.totalCpmIdr)}
                        </Text>
                      </View>

                      <View
                        style={{
                          borderRadius: ST.innerRadiusPt,
                          backgroundColor: brMetrics.isSurplus
                            ? P.surplusBg
                            : P.deficitBg,
                          borderWidth: 1,
                          borderColor: brMetrics.isSurplus
                            ? P.surplusBorder
                            : P.deficitBorder,
                          paddingHorizontal: 7,
                          paddingVertical: 3.5,
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 6.6,
                              ...fh.bBold,
                              color: brMetrics.isSurplus
                                ? P.surplusInk
                                : P.deficitInk,
                            }}
                          >
                            Selisih
                          </Text>
                          <Text
                            style={{
                              fontSize: 5.9,
                              ...fh.nBold,
                              color: P.accentDeep,
                              backgroundColor: '#FFFFFF',
                              paddingHorizontal: 4.5,
                              paddingVertical: 1,
                              borderRadius: ST.pillRadiusPt,
                            }}
                          >
                            {brMetrics.runwayLabel}
                          </Text>
                        </View>
                        <Text
                          style={{
                            fontSize: 7.8,
                            ...fh.nBold,
                            color: brMetrics.isSurplus
                              ? P.surplusInk
                              : P.deficitInk,
                          }}
                        >
                          {brMetrics.isSurplus ? '+' : '-'}
                          {formatIDR(Math.abs(brMetrics.selisihIdr))}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              </Page>

              {/* OPTIONAL FULL-SIZE PROOF APPENDIX */}
              {includeProofAppendix && eqItems.length > 0 && (
                <Page
                  size={{ width: PAGE_W, height: PAGE_H }}
                  wrap={false}
                  style={s.pageCanvas}
                >
                  <View
                    style={{
                      width: PAGE_W,
                      height: 48,
                      backgroundColor: isBoardroom
                        ? P.headerBandBg
                        : P.subtleSurface,
                      borderBottomWidth: ST.borderWidthPt,
                      borderBottomColor: P.border,
                      paddingHorizontal: 22,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 9,
                      }}
                    >
                      <UnitLogoBox
                        logoUrl={u.logoUrl}
                        name={u.name}
                        size={28}
                        fh={fh}
                        palette={P}
                        styleTokens={ST}
                      />
                      <View>
                        <Text
                          style={{
                            fontSize: 12,
                            ...fh.hBold,
                            color: isBoardroom ? '#FFFFFF' : P.ink,
                          }}
                        >
                          Lampiran Bukti SS Full-Size — {u.name}
                        </Text>
                        <Text
                          style={{
                            fontSize: 7.2,
                            ...fh.bReg,
                            color: isBoardroom ? '#D1CEE0' : P.inkSecondary,
                          }}
                        >
                          {periodDisplayLabel} · Seluruh Pos Saldo Terverifikasi
                        </Text>
                      </View>
                    </View>
                    <View style={s.periodPill}>
                      <Text style={s.periodPillText}>
                        {eqItems.length} Pos · {totalShotsCount} Bukti SS
                      </Text>
                    </View>
                  </View>

                  <View
                    style={{
                      width: PAGE_W,
                      height: PAGE_H - 48,
                      padding: 16,
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: 10,
                    }}
                  >
                    {eqItems.slice(0, 6).map((item) => {
                      const shots = getEquityItemProofList(item);
                      const cols = eqItems.length <= 4 ? 2 : 3;
                      const cardW = cols === 2 ? 399 : 263;
                      const cardH = eqItems.length <= 2 ? 390 : 190;
                      const mediaH = cardH - 36;

                      return (
                        <View
                          key={`appx-${item.id}`}
                          style={[
                            s.whiteCard,
                            {
                              width: cardW,
                              height: cardH,
                              padding: 8,
                              justifyContent: 'space-between',
                            },
                          ]}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 8,
                                ...fh.bBold,
                                color: P.ink,
                              }}
                            >
                              {item.institutionName}
                            </Text>
                            <Text
                              style={{
                                fontSize: 8,
                                ...fh.nBold,
                                color: P.accentDeep,
                              }}
                            >
                              {formatIDR(item.amountIDR)}
                            </Text>
                          </View>

                          {shots.length > 0 ? (
                            <View
                              style={{
                                flexDirection: 'row',
                                gap: 4,
                                height: mediaH,
                              }}
                            >
                              {shots.slice(0, 2).map((sh, i) => (
                                <View
                                  key={i}
                                  style={{
                                    flex: 1,
                                    height: mediaH,
                                    borderRadius: ST.innerRadiusPt,
                                    backgroundColor: P.porcelain,
                                    borderWidth: 1,
                                    borderColor: P.borderSoft,
                                    padding: 2,
                                  }}
                                >
                                  <Image
                                    src={sh.url}
                                    style={{
                                      width: '100%',
                                      height: '100%',
                                      objectFit: 'contain',
                                    }}
                                  />
                                </View>
                              ))}
                            </View>
                          ) : (
                            <View
                              style={{
                                height: mediaH,
                                borderRadius: ST.innerRadiusPt,
                                backgroundColor: P.subtleSurface,
                                borderWidth: 1,
                                borderColor: P.border,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 12,
                                  ...fh.nBold,
                                  color: P.ink,
                                }}
                              >
                                {formatIDR(item.amountIDR)}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 7.5,
                                  ...fh.bReg,
                                  color: P.inkSecondary,
                                  marginTop: 3,
                                }}
                              >
                                {item.accountHolder ||
                                  'Pos Saldo Tercatat (Non-SS)'}
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                </Page>
              )}
            </React.Fragment>
          );
        })}

      {/* =================================================================== */}
      {/* PAGE 18 — EDITORIAL CLOSING SLIDE (MATCHES SLIDE 1 COVER)           */}
      {/* =================================================================== */}
      <Page
        size={{ width: PAGE_W, height: PAGE_H }}
        wrap={false}
        style={[
          s.pageCanvas,
          {
            backgroundColor: isMinimal || isLedger ? '#FFFFFF' : '#FAF9FB',
          },
        ]}
      >
        {/* Crisp off-white canvas + silky-smooth feathered top-right radial aura */}
        <Image
          src={smoothGlowUri}
          style={{
            position: 'absolute',
            top: -70,
            right: -50,
            width: 420,
            height: 420,
          }}
        />

        <View
          style={{
            width: PAGE_W,
            height: PAGE_H,
            paddingHorizontal: 52,
            paddingTop: 40,
            paddingBottom: 28,
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          {/* Top-Left Brand Lockup */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 11,
            }}
          >
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 999,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: P.borderSoft,
                padding: 5.5,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isRasterImageUrl(brandLogoUrl) ? (
                <Image
                  src={brandLogoUrl}
                  style={{ width: 22, height: 22, objectFit: 'contain' }}
                />
              ) : (
                <Text
                  style={{
                    fontSize: 9,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  SW
                </Text>
              )}
            </View>
            <Text
              style={{
                fontSize: 10.5,
                ...fh.nBold,
                color: '#141218',
                letterSpacing: 2.6,
              }}
            >
              SANTER WORKSPACE
            </Text>
          </View>

          {/* Middle-Left Hero Block */}
          <View
            style={{
              paddingVertical: 14,
              maxWidth: 520,
            }}
          >
            <Text
              style={{
                fontSize: 9.2,
                ...fh.nBold,
                color: P.accent,
                letterSpacing: 2.4,
                textTransform: 'uppercase',
                marginBottom: 14,
              }}
            >
              EXECUTIVE REPORT
            </Text>
            <Text
              style={{
                fontSize: 60,
                ...fh.hBold,
                color: '#141218',
                lineHeight: 0.94,
                letterSpacing: -1.4,
              }}
            >
              Terima
            </Text>
            <Text
              style={{
                fontSize: 60,
                ...fh.hBold,
                color: '#141218',
                lineHeight: 0.94,
                letterSpacing: -1.4,
              }}
            >
              Kasih
            </Text>
            <Text
              style={{
                fontSize: 16.5,
                ...fh.bReg,
                color: '#64748B',
                marginTop: 14,
              }}
            >
              {periodDisplayLabel}
            </Text>
          </View>

          {/* Bottom Hairline Divider & 2-Side Footer */}
          <View
            style={{
              borderTopWidth: 0.9,
              borderTopColor: '#E5E7EB',
              paddingTop: 13,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text
              style={{
                fontSize: 8.8,
                ...fh.bReg,
                color: '#64748B',
              }}
            >
              Santer Workspace
            </Text>
            <Text
              style={{
                fontSize: 8.8,
                ...fh.nBold,
                color: '#141218',
              }}
            >
              {totalUsahaLabel} · {totalTeamMembers} Personil
            </Text>
          </View>
        </View>
      </Page>
    </Document>
  );
}

export async function preloadImageForPdfRenderer(
  url?: string | null
): Promise<string | undefined> {
  if (!isRasterImageUrl(url)) return undefined;
  if (typeof window === 'undefined') return url;
  if (url.startsWith('data:image/png') || url.startsWith('data:image/jpeg')) {
    return url;
  }

  return new Promise<string | undefined>((resolve) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        if (!img.complete || img.naturalWidth === 0) {
          resolve(url);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(url);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(url);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = url;
  });
}

export async function generateMonthlyReportPdfBlob(
  props: Omit<MonthlyReportPdfProps, 'fontFamily'>
): Promise<Blob> {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  let fontFamily: MonthlyReportFontFamily = 'Helvetica';
  if (origin && typeof fetch !== 'undefined') {
    try {
      const fontRes = await fetch(`${origin}/fonts/Geist-Regular.ttf`, {
        method: 'HEAD',
      });
      if (fontRes.ok) {
        fontFamily = registerMonthlyReportFonts(origin);
      }
    } catch {
      fontFamily = 'Helvetica';
    }
  }

  const effectiveBrandLogo = props.brandLogoUrl ?? SANTER_BRAND_MARK_PNG_DATA_URI;
  const uniqueUrls = new Set<string>();
  if (isRasterImageUrl(effectiveBrandLogo)) {
    uniqueUrls.add(effectiveBrandLogo);
  }
  for (const u of props.units) {
    if (isRasterImageUrl(u.logoUrl)) uniqueUrls.add(u.logoUrl);
    for (const eq of u.equityItems ?? []) {
      for (const shot of getEquityItemProofList(eq)) {
        if (isRasterImageUrl(shot.url)) uniqueUrls.add(shot.url);
      }
    }
  }

  const normalizedMap = new Map<string, string | undefined>();
  await Promise.all(
    Array.from(uniqueUrls).map(async (rawUrl) => {
      const converted = await preloadImageForPdfRenderer(rawUrl);
      normalizedMap.set(rawUrl, converted);
    })
  );

  const normalizedLogo =
    normalizedMap.get(effectiveBrandLogo) ?? effectiveBrandLogo;

  const normalizedUnits: MonthlyReportStudioSlideItem[] = props.units.map(
    (u) => ({
      ...u,
      logoUrl: u.logoUrl ? normalizedMap.get(u.logoUrl) ?? u.logoUrl : undefined,
      equityItems: (u.equityItems ?? []).map((eq) => {
        const shots = getEquityItemProofList(eq)
          .map((sh) => {
            const norm = normalizedMap.get(sh.url) ?? sh.url;
            return norm ? { ...sh, url: norm } : null;
          })
          .filter((s): s is EquityProofShot => Boolean(s));
        return {
          ...eq,
          proofUrls: shots,
          proofImageUrl: shots[0]?.url ?? null,
        };
      }),
    })
  );

  try {
    return await pdf(
      <MonthlyReportPdfDocument
        {...props}
        brandLogoUrl={normalizedLogo}
        units={normalizedUnits}
        fontFamily={fontFamily}
      />
    ).toBlob();
  } catch {
    // Guaranteed offline Standard-14 fallback (Helvetica / Times-Roman / Courier)
    return await pdf(
      <MonthlyReportPdfDocument
        {...props}
        brandLogoUrl={normalizedLogo}
        units={normalizedUnits}
        fontFamily="Helvetica"
      />
    ).toBlob();
  }
}
