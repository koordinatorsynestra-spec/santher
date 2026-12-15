'use client';

import React from 'react';
import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  Circle,
  Document,
  Image,
  Line,
  Page,
  Path,
  Rect,
  Svg,
  Text,
  View,
  pdf,
} from '@react-pdf/renderer';
import type { KpiCategory, MonthKey, StudioId } from '@/lib/workspace-store';
import { roundIdr } from '@/lib/finance-engine';
import type { StudioTimKerjaGroup } from '@/lib/hr-roster-utils';
import {
  buildSmoothRadialGlowPngDataUri,
  REPORT_DECK_FONT_STORAGE_KEY,
  REPORT_DECK_TEMPLATE_STORAGE_KEY,
  resolveMonthlyDeckFontMode,
  resolveMonthlyDeckFontSpec,
  resolveMonthlyDeckTemplate,
  type LiveRevenueByPeriodAndStudio,
  type MonthlyDeckFontMode,
  type MonthlyDeckPalette,
  type MonthlyDeckStyleTokens,
  type MonthlyDeckTemplateId,
  type MrgChartPoint,
} from '@/lib/monthly-deck-templates';
import {
  computeOutsourceTransferSplitPerArtist,
  type OutsourceArtistSlotLike,
} from '@/lib/outsource-utils';
import {
  buildStudioAccountBreakdownDeckData,
  STUDIO_DECK_ORDER_STATUS_COLORS,
  type StudioAccountBreakdownDeckData,
  type StudioAccountSpotlightSlideData,
  type StudioDeckAccountInput,
  type StudioDeckHrMemberInput,
  type StudioDeckHrTalentInput,
  type StudioDeckInboxEntryInput,
  type StudioDeckKpiItemInput,
  type StudioDeckOrderEntryInput,
  type StudioDeckStudioProfileLike,
  type StudioDeckTeamMember,
} from '@/lib/studio-report-deck-data';
import {
  describeSvgArcPath,
  formatEditorialIdr,
  formatEditorialIdrCompact,
  formatEditorialUsd,
  type MonthlyOutsourceVisualSummary,
} from '@/lib/visual-export-data';
import {
  isRasterImageUrl,
  preloadImageForPdfRenderer,
  registerMonthlyReportFonts,
  type MonthlyReportFontFamily,
} from './monthly-report-pdf';

// ============================================================================
// EXACT 16:9 WIDESCREEN CANVAS (960 x 540 pt, STRICT ANTI-OVERFLOW)
// ============================================================================
const PAGE_W = 960;
const PAGE_H = 540;

export interface StudioMonthlyTrendPoint {
  label: string;
  usd: number;
  isActive?: boolean;
}

export interface StudioMonthlyKpiInput {
  category: KpiCategory | (string & {});
  title: string;
  targetMetric?: string;
  completed: boolean;
}

export interface StudioMonthlyOutsourceSlotInput
  extends Omit<OutsourceArtistSlotLike, 'executorType'> {
  executorType?: 'Freelance Dalam' | 'Freelance Luar' | string | null;
}

export interface StudioMonthlyOutsourceEntryInput {
  id?: string;
  isPaid?: boolean;
  dealFeeIDR?: number;
  executorType?: 'Freelance Dalam' | 'Freelance Luar' | string | null;
  freelancers?: readonly StudioMonthlyOutsourceSlotInput[];
}

export interface StudioMonthlyReportPdfProps {
  studioId: StudioId | string;
  studioSlug?: string;
  studioName?: string;
  niche?: string;
  coordinator?: string;
  adminCoordinator?: string;
  studioProfiles?: Record<string, StudioDeckStudioProfileLike> | null;
  activePeriodKey?: string;
  activeMonth: MonthKey | string;
  fxRate?: number;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  accounts: readonly StudioDeckAccountInput[];
  orderEntries?: readonly StudioDeckOrderEntryInput[];
  inboxEntries?: readonly StudioDeckInboxEntryInput[];
  monthlyTrend?: readonly StudioMonthlyTrendPoint[];
  kasEquityIdr: number;
  kasTabunganIdr?: number;
  cpmIdr: number;
  netProfitIdr?: number;
  adminMarketing?: readonly string[];
  talentProduksi?: readonly string[];
  hrMembers?: readonly StudioDeckHrMemberInput[];
  hrTalents?: readonly StudioDeckHrTalentInput[];
  kpiItems?: readonly StudioMonthlyKpiInput[];
  monthlyGoal?: string;
  actionPlan?: readonly string[];
  studioNotes?: readonly string[];
  outsourceEntries?: readonly StudioMonthlyOutsourceEntryInput[];
  outsourceSummary?: MonthlyOutsourceVisualSummary;
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio | null;
  fallbackByPeriodKey?: Readonly<Record<string, number>> | null;
  templateId?: MonthlyDeckTemplateId | string;
  fontMode?: MonthlyDeckFontMode | string;
  fontFamily?: MonthlyReportFontFamily;
  preloadedAvatarMap?: Readonly<Record<string, string>>;
}

// ============================================================================
// PURE EXPORTED MONTHLY FINANCIAL & OUTSOURCE SUMMARY HELPERS (TESTABLE)
// ============================================================================

export interface StudioMonthlyFinancialSummary {
  totalOmzetUsd: number;
  totalOmzetIdr: number;
  kasEquityIdr: number;
  kasTabunganIdr: number;
  kasLikuidPct: number;
  cpmIdr: number;
  estimasiLabaIdr: number;
  isSurplus: boolean;
  runwayMonths: number | null;
  runwayLabel: string;
}

export function buildStudioMonthlyDeckFinancialSummary(params: {
  totalOmzetUsd: number;
  totalOmzetIdr: number;
  kasEquityIdr: number;
  kasTabunganIdr?: number;
  cpmIdr: number;
  netProfitIdr?: number;
}): StudioMonthlyFinancialSummary {
  const totalOmzetUsd = Math.max(0, Math.round(params.totalOmzetUsd * 100) / 100);
  const totalOmzetIdr = Math.max(0, roundIdr(params.totalOmzetIdr));
  const kasEquityIdr = roundIdr(params.kasEquityIdr);
  const kasTabunganIdr =
    params.kasTabunganIdr !== undefined
      ? Math.max(0, roundIdr(params.kasTabunganIdr))
      : Math.max(0, kasEquityIdr);
  const kasLikuidPct =
    kasEquityIdr > 0
      ? Math.min(100, Math.max(0, Math.round((kasTabunganIdr / kasEquityIdr) * 100)))
      : 0;
  const cpmIdr = Math.max(0, roundIdr(params.cpmIdr));
  const estimasiLabaIdr =
    params.netProfitIdr !== undefined
      ? roundIdr(params.netProfitIdr)
      : roundIdr(totalOmzetIdr - cpmIdr);
  const isSurplus = estimasiLabaIdr >= 0;
  const runwayMonths =
    cpmIdr > 0
      ? Math.round((Math.max(0, kasEquityIdr) / cpmIdr) * 10) / 10
      : null;

  return {
    totalOmzetUsd,
    totalOmzetIdr,
    kasEquityIdr,
    kasTabunganIdr,
    kasLikuidPct,
    cpmIdr,
    estimasiLabaIdr,
    isSurplus,
    runwayMonths,
    runwayLabel:
      runwayMonths !== null ? `Runway ${runwayMonths.toFixed(1)} bln` : 'Runway —',
  };
}

export interface StudioMonthlyOutsourceSummary {
  briefCount: number;
  totalDealIdr: number;
  paidCount: number;
  paidIdr: number;
  unpaidCount: number;
  unpaidIdr: number;
  dalamCount: number;
  luarCount: number;
  dalamPct: number;
  luarPct: number;
}

export function buildStudioMonthlyOutsourceBreakdown(params: {
  entries?: readonly StudioMonthlyOutsourceEntryInput[];
  fallbackSummary?: MonthlyOutsourceVisualSummary;
}): StudioMonthlyOutsourceSummary {
  const entries = params.entries ?? [];
  if (entries.length > 0) {
    const sanitizedForSplit = entries.map((entry) => ({
      isPaid: entry.isPaid,
      dealFeeIDR: entry.dealFeeIDR,
      freelancers: entry.freelancers?.map((slot) => ({
        ...slot,
        executorType: slot.executorType ?? undefined,
      })),
    }));
    const split = computeOutsourceTransferSplitPerArtist(sanitizedForSplit);
    let dalamCount = 0;
    let luarCount = 0;
    let totalDealIdr = 0;

    for (const entry of entries) {
      const slots: readonly StudioMonthlyOutsourceSlotInput[] =
        Array.isArray(entry.freelancers) && entry.freelancers.length > 0
          ? entry.freelancers
          : [
              {
                dealFeeIDR: entry.dealFeeIDR ?? 0,
                isPaid: Boolean(entry.isPaid),
                executorType: entry.executorType ?? 'Freelance Dalam',
              },
            ];

      for (const slot of slots) {
        totalDealIdr += Math.max(0, Math.round(Number(slot.dealFeeIDR) || 0));
        const execType = String(
          slot.executorType ?? entry.executorType ?? 'Freelance Dalam'
        )
          .trim()
          .toLowerCase();
        if (execType.includes('luar')) {
          luarCount += 1;
        } else {
          dalamCount += 1;
        }
      }
    }

    const totalExec = dalamCount + luarCount;
    const dalamPct = totalExec > 0 ? Math.round((dalamCount / totalExec) * 100) : 0;
    const luarPct = totalExec > 0 ? Math.max(0, 100 - dalamPct) : 0;

    return {
      briefCount: entries.length,
      totalDealIdr: Math.max(totalDealIdr, split.transferredIDR + split.belumTransferIDR),
      paidCount: split.transferredCount,
      paidIdr: split.transferredIDR,
      unpaidCount: split.belumTransferCount,
      unpaidIdr: split.belumTransferIDR,
      dalamCount,
      luarCount,
      dalamPct,
      luarPct,
    };
  }

  const fb = params.fallbackSummary;
  const dalamCount = Math.max(0, Math.round(fb?.dalamCount ?? 0));
  const luarCount = Math.max(0, Math.round(fb?.luarCount ?? 0));
  const totalExec = dalamCount + luarCount;
  const dalamPct = totalExec > 0 ? Math.round((dalamCount / totalExec) * 100) : 0;
  const luarPct = totalExec > 0 ? Math.max(0, 100 - dalamPct) : 0;

  return {
    briefCount: Math.max(0, Math.round(fb?.briefCount ?? 0)),
    totalDealIdr: Math.max(0, roundIdr(fb?.totalDealIdr ?? 0)),
    paidCount: Math.max(0, Math.round(fb?.paidCount ?? 0)),
    paidIdr: Math.max(0, roundIdr(fb?.paidIdr ?? 0)),
    unpaidCount: Math.max(0, Math.round(fb?.unpaidCount ?? 0)),
    unpaidIdr: Math.max(0, roundIdr(fb?.unpaidIdr ?? 0)),
    dalamCount,
    luarCount,
    dalamPct,
    luarPct,
  };
}

// ============================================================================
// FONT & UTILITY HELPERS (IDENTICAL TO STUDIO WEEKLY PDF)
// ============================================================================

interface PdfTextFontToken {
  fontFamily: string;
  fontWeight?: number;
}

interface PdfFontHelpers {
  hReg: PdfTextFontToken;
  hBold: PdfTextFontToken;
  bReg: PdfTextFontToken;
  bSemi: PdfTextFontToken;
  bBold: PdfTextFontToken;
  nReg: PdfTextFontToken;
  nBold: PdfTextFontToken;
}

function buildFontHelpers(
  templateId?: string | null,
  fontMode?: string | null,
  customSansFamily: 'Geist' | 'Helvetica' = 'Helvetica'
): PdfFontHelpers {
  const spec = resolveMonthlyDeckFontSpec(templateId, fontMode, {
    customSansFamily,
  });
  return {
    hReg: { fontFamily: spec.pdfHeadingRegular },
    hBold: {
      fontFamily: spec.pdfHeadingBold,
      ...(spec.pdfHeadingBoldWeight
        ? { fontWeight: spec.pdfHeadingBoldWeight }
        : {}),
    },
    bReg: { fontFamily: spec.pdfBodyRegular },
    bSemi: {
      fontFamily: spec.pdfBodySemiBold,
      ...(spec.pdfBodySemiWeight
        ? { fontWeight: spec.pdfBodySemiWeight }
        : {}),
    },
    bBold: {
      fontFamily: spec.pdfBodyBold,
      ...(spec.pdfBodyBoldWeight
        ? { fontWeight: spec.pdfBodyBoldWeight }
        : {}),
    },
    nReg: { fontFamily: spec.pdfNumericRegular },
    nBold: {
      fontFamily: spec.pdfNumericBold,
      ...(spec.pdfNumericBoldWeight
        ? { fontWeight: spec.pdfNumericBoldWeight }
        : {}),
    },
  };
}

function getInitials(label: string): string {
  const clean = (label || '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'CL';
  const parts = clean.split(' ');
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function clampText(raw: string, maxLen: number): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

function resolveAvatarSrc(
  rawUrl: string | undefined,
  preloadedMap?: Readonly<Record<string, string>>
): string | undefined {
  if (!rawUrl) return undefined;
  const mapped = preloadedMap?.[rawUrl];
  if (isRasterImageUrl(mapped)) return mapped;
  if (isRasterImageUrl(rawUrl)) return rawUrl;
  return undefined;
}

function getRoleBadgePalette(
  group: StudioTimKerjaGroup,
  P: MonthlyDeckPalette
): { bg: string; fg: string; border: string } {
  if (group === 'Koordinator') {
    return {
      bg: P.accentSurface,
      fg: P.accentDeep,
      border: P.accentSurfaceBorder,
    };
  }
  if (group === 'Second Line') {
    return {
      bg: '#EEF2FF',
      fg: '#3730A3',
      border: '#C7D2FE',
    };
  }
  if (group === 'Admin') {
    return {
      bg: P.surplusBg,
      fg: P.surplusInk,
      border: P.surplusBorder,
    };
  }
  return {
    bg: P.subtleSurface,
    fg: P.inkSecondary,
    border: P.border,
  };
}

// ============================================================================
// SHARED SLIDE CHROME & VECTOR CHARTS
// ============================================================================

function LogoChip({
  logoUrl,
  label,
  size,
  P,
  ST,
  fh,
  circular = false,
}: {
  logoUrl?: string;
  label: string;
  size: number;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
  circular?: boolean;
}) {
  const inner = Math.max(12, size - 8);
  const rad = circular ? 999 : ST.cardRadiusPt === 0 ? 0 : Math.min(9, ST.innerRadiusPt);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: rad,
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: P.border,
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
            fontSize: Math.max(7.5, Math.round(size * 0.3)),
            ...fh.nBold,
            color: P.accentDeep,
          }}
        >
          {getInitials(label)}
        </Text>
      )}
    </View>
  );
}

function AvatarBadge({
  avatarUrl,
  name,
  size,
  P,
  fh,
}: {
  avatarUrl?: string;
  name: string;
  size: number;
  P: MonthlyDeckPalette;
  fh: PdfFontHelpers;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        backgroundColor: P.accentSurface,
        borderWidth: 1,
        borderColor: P.accentSurfaceBorder,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {isRasterImageUrl(avatarUrl) ? (
        <Image
          src={avatarUrl}
          style={{ width: size, height: size, objectFit: 'cover' }}
        />
      ) : (
        <Text
          style={{
            fontSize: Math.max(7, Math.round(size * 0.34)),
            ...fh.nBold,
            color: P.accentDeep,
          }}
        >
          {getInitials(name)}
        </Text>
      )}
    </View>
  );
}

function SlideHeader({
  title,
  subtitle,
  badgeText,
  slideNumber,
  totalSlides,
  studioLogoUrl,
  studioName,
  periodLabel,
  P,
  ST,
  fh,
}: {
  title: string;
  subtitle: string;
  badgeText?: string;
  slideNumber: number;
  totalSlides: number;
  studioLogoUrl?: string;
  studioName: string;
  periodLabel: string;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  return (
    <View
      style={{
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: P.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <LogoChip
          logoUrl={studioLogoUrl}
          label={studioName}
          size={30}
          P={P}
          ST={ST}
          fh={fh}
        />
        <View style={{ flexDirection: 'column', gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Text style={{ fontSize: 14, ...fh.hBold, color: P.ink }}>
              {title}
            </Text>
            {badgeText ? (
              <View
                style={{
                  backgroundColor: P.accentSurface,
                  borderWidth: 1,
                  borderColor: P.accentSurfaceBorder,
                  borderRadius: ST.pillRadiusPt,
                  paddingHorizontal: 7,
                  paddingVertical: 1.5,
                }}
              >
                <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.accentDeep }}>
                  {badgeText}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={{ fontSize: 8.2, ...fh.bReg, color: P.inkSecondary }}>
            {subtitle}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View
          style={{
            backgroundColor: P.cardBg,
            borderWidth: 1,
            borderColor: P.border,
            borderRadius: ST.pillRadiusPt,
            paddingHorizontal: 9,
            paddingVertical: 3,
          }}
        >
          <Text style={{ fontSize: 8, ...fh.nBold, color: P.ink }}>
            {periodLabel}
          </Text>
        </View>
        <View
          style={{
            backgroundColor: P.subtleSurface,
            borderRadius: ST.pillRadiusPt,
            paddingHorizontal: 8,
            paddingVertical: 3,
          }}
        >
          <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.accentDeep }}>
            {slideNumber}/{totalSlides}
          </Text>
        </View>
      </View>
    </View>
  );
}

function SlideFooter({
  studioName,
  fxRate,
  coordinator,
  P,
  fh,
}: {
  studioName: string;
  fxRate: number;
  coordinator: string;
  P: MonthlyDeckPalette;
  fh: PdfFontHelpers;
}) {
  return (
    <View
      style={{
        height: 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 6,
        borderTopWidth: 1,
        borderTopColor: P.border,
      }}
    >
      <Text style={{ fontSize: 7.5, ...fh.bReg, color: P.inkMicro }}>
        Santer Workspace · Studio Monthly Report · {studioName} · Koordinator: {coordinator}
      </Text>
      <Text style={{ fontSize: 7.5, ...fh.nReg, color: P.inkMicro }}>
        Kurs Referensi {formatEditorialIdr(fxRate)} / USD
      </Text>
    </View>
  );
}

function RollingMrgVectorChart({
  points,
  width,
  height,
  P,
  ST,
  fh,
}: {
  points: readonly MrgChartPoint[];
  width: number;
  height: number;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  const safePts = points.length > 0 ? points : [];
  const count = Math.max(1, safePts.length);
  const svgH = Math.max(84, height - 18);
  const plotTop = 18;
  const plotBottom = svgH - 4;
  const plotH = Math.max(36, plotBottom - plotTop);
  const colW = width / count;
  const barW = Math.min(34, Math.max(18, colW * 0.46));
  const barRx = Math.min(4, ST.innerRadiusPt);
  const maxVal = Math.max(100, ...safePts.map((p) => p.val));

  const bars = safePts.map((pt, idx) => {
    const cx = colW * idx + colW / 2;
    const x = cx - barW / 2;
    const barH = pt.val > 0 ? Math.max(7, (pt.val / maxVal) * plotH) : 4;
    const y = plotBottom - barH;
    return { ...pt, idx, x, y, barH };
  });

  return (
    <View style={{ width, height }}>
      <View style={{ position: 'relative', width, height: svgH }}>
        <Svg width={width} height={svgH} viewBox={`0 0 ${width} ${svgH}`}>
          {[0, 0.5, 1].map((ratio, idx) => {
            const y = plotBottom - plotH * ratio;
            return (
              <Line
                key={`grid-${idx}`}
                x1={4}
                x2={width - 4}
                y1={y}
                y2={y}
                stroke={ratio === 0 ? P.border : P.borderSoft}
                strokeWidth={ratio === 0 ? 1 : 0.7}
              />
            );
          })}
          {bars.map((b) => (
            <Rect
              key={`mrg-bar-${b.periodKey ?? b.label}`}
              x={b.x}
              y={b.y}
              width={barW}
              height={b.barH}
              rx={barRx}
              ry={barRx}
              fill={b.active ? P.accent : b.val > 0 ? P.barMuted : P.borderSoft}
            />
          ))}
        </Svg>

        {bars.map((b) => (
          <View
            key={`mrg-val-${b.periodKey ?? b.label}`}
            style={{
              position: 'absolute',
              left: b.idx * colW,
              top: Math.max(0, b.y - 13),
              width: colW,
              alignItems: 'center',
            }}
          >
            <Text
              style={{
                fontSize: 7.2,
                ...fh.nBold,
                color: b.active ? P.accentDeep : P.inkSecondary,
                textAlign: 'center',
              }}
            >
              {formatEditorialUsd(b.val)}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', width, height: 16, marginTop: 2 }}>
        {safePts.map((pt) => (
          <View
            key={`mrg-lbl-${pt.periodKey ?? pt.label}`}
            style={{ width: colW, alignItems: 'center' }}
          >
            <Text
              style={{
                fontSize: 8,
                ...(pt.active ? fh.nBold : fh.bReg),
                color: pt.active ? P.accentDeep : P.inkMicro,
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

function MiniWeeklyBarsSvg({
  w1,
  w2,
  w3,
  w4,
  width,
  height,
  P,
  ST,
  fh,
}: {
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  width: number;
  height: number;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  const pts = [
    { label: 'W1', val: w1 },
    { label: 'W2', val: w2 },
    { label: 'W3', val: w3 },
    { label: 'W4', val: w4 },
  ];
  const peak = Math.max(0, ...pts.map((p) => p.val));
  const maxVal = Math.max(10, peak);
  const svgH = Math.max(52, height - 14);
  const plotTop = 14;
  const plotBottom = svgH - 3;
  const plotH = Math.max(24, plotBottom - plotTop);
  const colW = width / 4;
  const barW = Math.min(26, Math.max(14, colW * 0.48));
  const barRx = Math.min(3.5, ST.innerRadiusPt);

  const bars = pts.map((pt, idx) => {
    const cx = colW * idx + colW / 2;
    const x = cx - barW / 2;
    const barH = pt.val > 0 ? Math.max(6, (pt.val / maxVal) * plotH) : 3;
    const y = plotBottom - barH;
    const isPeak = pt.val > 0 && pt.val === peak;
    return { ...pt, idx, x, y, barH, isPeak };
  });

  return (
    <View style={{ width, height }}>
      <View style={{ position: 'relative', width, height: svgH }}>
        <Svg width={width} height={svgH} viewBox={`0 0 ${width} ${svgH}`}>
          <Line
            x1={2}
            x2={width - 2}
            y1={plotBottom}
            y2={plotBottom}
            stroke={P.border}
            strokeWidth={0.9}
          />
          {bars.map((b) => (
            <Rect
              key={`mw-${b.label}`}
              x={b.x}
              y={b.y}
              width={barW}
              height={b.barH}
              rx={barRx}
              ry={barRx}
              fill={
                b.val <= 0
                  ? P.borderSoft
                  : b.isPeak
                    ? P.accent
                    : P.barMuted
              }
            />
          ))}
        </Svg>

        {bars.map((b) => (
          <View
            key={`mw-v-${b.label}`}
            style={{
              position: 'absolute',
              left: b.idx * colW,
              top: Math.max(0, b.y - 11),
              width: colW,
              alignItems: 'center',
            }}
          >
            <Text
              style={{
                fontSize: 6.4,
                ...fh.nBold,
                color: b.isPeak ? P.accentDeep : P.inkSecondary,
              }}
            >
              {b.val > 0 ? formatEditorialUsd(b.val) : '$0'}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', width, height: 13, marginTop: 1 }}>
        {bars.map((b) => (
          <View
            key={`mw-l-${b.label}`}
            style={{ width: colW, alignItems: 'center' }}
          >
            <Text
              style={{
                fontSize: 6.8,
                ...(b.isPeak ? fh.nBold : fh.bReg),
                color: b.isPeak ? P.accentDeep : P.inkMicro,
              }}
            >
              {b.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function VectorDonutRing({
  segments,
  size,
  strokeWidth,
  centerValue,
  centerLabel,
  P,
  fh,
}: {
  segments: ReadonlyArray<{ value: number; color: string }>;
  size: number;
  strokeWidth: number;
  centerValue: string;
  centerLabel: string;
  P: MonthlyDeckPalette;
  fh: PdfFontHelpers;
}) {
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2 - 2;
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);

  let cursor = 0;
  const arcs: Array<{ d?: string; fullCircle?: boolean; color: string }> = [];
  if (total > 0) {
    for (const seg of segments) {
      const val = Math.max(0, seg.value);
      if (val <= 0) continue;
      const sweep = (val / total) * 360;
      if (sweep >= 359.5) {
        arcs.push({ fullCircle: true, color: seg.color });
      } else {
        arcs.push({
          d: describeSvgArcPath(cx, cy, r, cursor, cursor + sweep),
          color: seg.color,
        });
      }
      cursor += sweep;
    }
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        position: 'relative',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle
          cx={cx}
          cy={cy}
          r={r}
          stroke={P.borderSoft}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {arcs.map((arc, idx) =>
          arc.fullCircle ? (
            <Circle
              key={`arc-full-${idx}`}
              cx={cx}
              cy={cy}
              r={r}
              stroke={arc.color}
              strokeWidth={strokeWidth}
              fill="none"
            />
          ) : arc.d ? (
            <Path
              key={`arc-${idx}`}
              d={arc.d}
              stroke={arc.color}
              strokeWidth={strokeWidth}
              fill="none"
            />
          ) : null
        )}
      </Svg>

      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 6,
        }}
      >
        <Text
          style={{
            fontSize: size >= 130 ? 15 : 16,
            ...fh.nBold,
            color: P.ink,
            textAlign: 'center',
          }}
        >
          {centerValue}
        </Text>
        <Text
          style={{
            fontSize: 6.8,
            ...fh.bReg,
            color: P.inkMicro,
            textAlign: 'center',
            marginTop: 1,
          }}
        >
          {centerLabel}
        </Text>
      </View>
    </View>
  );
}

// ============================================================================
// EDITORIAL COVER & CLOSING SLIDE (1:1 TWIN OF STUDIO WEEKLY PDF)
// ============================================================================

function MonthlyCoverOrClosingSlide({
  mode,
  data,
  smoothGlowUri,
  isMinimalOrLedger,
  P,
  ST,
  fh,
}: {
  mode: 'cover' | 'closing';
  data: StudioAccountBreakdownDeckData;
  smoothGlowUri: string;
  isMinimalOrLedger: boolean;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  return (
    <Page
      size={[PAGE_W, PAGE_H]}
      wrap={false}
      style={{
        width: PAGE_W,
        height: PAGE_H,
        backgroundColor: isMinimalOrLedger ? '#FFFFFF' : '#FAF9FB',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <Image
        src={smoothGlowUri}
        style={{
          position: 'absolute',
          top: -85,
          right: -65,
          width: 470,
          height: 470,
        }}
      />

      <View
        style={{
          width: PAGE_W,
          height: PAGE_H,
          paddingHorizontal: 56,
          paddingTop: 42,
          paddingBottom: 30,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        {/* Top-Left Brand Lockup */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <LogoChip
            logoUrl={data.studioLogoUrl ?? data.brandLogoUrl}
            label={data.studioName}
            size={36}
            P={P}
            ST={ST}
            fh={fh}
            circular
          />
          <Text
            style={{
              fontSize: 10.5,
              ...fh.nBold,
              color: '#141218',
              letterSpacing: 2.2,
              textTransform: 'uppercase',
            }}
          >
            SANTER WORKSPACE · {data.studioName.toUpperCase()}
          </Text>
        </View>

        {/* Middle-Left Display Hero */}
        <View style={{ maxWidth: 620, paddingVertical: 10 }}>
          <Text
            style={{
              fontSize: 9.5,
              ...fh.nBold,
              color: P.accent,
              letterSpacing: 2.4,
              textTransform: 'uppercase',
              marginBottom: 14,
            }}
          >
            {mode === 'cover' ? 'STUDIO MONTHLY REPORT' : 'SANTER WORKSPACE'}
          </Text>
          <Text
            style={{
              fontSize: 64,
              ...fh.hBold,
              color: '#141218',
              lineHeight: 0.94,
              letterSpacing: -1.4,
            }}
          >
            {mode === 'cover' ? 'Monthly' : 'Terima'}
          </Text>
          <Text
            style={{
              fontSize: 64,
              ...fh.hBold,
              color: '#141218',
              lineHeight: 0.94,
              letterSpacing: -1.4,
            }}
          >
            {mode === 'cover' ? 'Report' : 'Kasih'}
          </Text>
          <Text
            style={{
              fontSize: 17,
              ...fh.bReg,
              color: '#64748B',
              marginTop: 16,
            }}
          >
            {mode === 'cover'
              ? data.activeMonth
              : `${data.studioName} · ${data.activeMonth}`}
          </Text>
        </View>

        {/* Bottom Hairline 2-Side Footer */}
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: '#E5E7EB',
            paddingTop: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Text style={{ fontSize: 9.5, ...fh.bReg, color: '#64748B' }}>
            Koordinator: {data.coordinator}
          </Text>
          <Text style={{ fontSize: 9.5, ...fh.nBold, color: '#141218' }}>
            {data.accountCount} Akun · {data.teamCount} Personil
          </Text>
        </View>
      </View>
    </Page>
  );
}

// ============================================================================
// SLIDES 4..N — 1 PAGE = 1 AKUN (ACCOUNT MONTHLY BREAKDOWN BENTO SLIDE)
// ============================================================================

function formatCompactMonthlyProductPreview(
  items: ReadonlyArray<{ label: string; count: number; isOthers?: boolean }> | undefined,
  maxItems = 2,
  maxChars = 24,
  emptyLabel = 'Belum ada item'
): string {
  if (!items || items.length === 0) return emptyLabel;
  const parts = items
    .slice(0, maxItems)
    .map((it) => `${it.count}× ${it.label}`);
  if (items.length > maxItems) {
    parts.push(`+${items.length - maxItems}`);
  }
  return clampText(parts.join(', '), maxChars);
}

function AccountMonthlySpotlightSlide({
  account,
  accountIdx,
  totalAccounts,
  slideNumber,
  totalSlides,
  data,
  preloadedAvatarMap,
  P,
  ST,
  fh,
}: {
  account: StudioAccountSpotlightSlideData;
  accountIdx: number;
  totalAccounts: number;
  slideNumber: number;
  totalSlides: number;
  data: StudioAccountBreakdownDeckData;
  preloadedAvatarMap?: Readonly<Record<string, string>>;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  const picAvatar = resolveAvatarSrc(account.picAvatarUrl, preloadedAvatarMap);
  const cardRad = ST.cardRadiusPt;
  const innerRad = ST.innerRadiusPt;
  const kpiPct =
    account.totalKpiCount > 0
      ? Math.round((account.doneKpiCount / account.totalKpiCount) * 100)
      : 0;

  const orderSegments = [
    {
      label: 'Delivered',
      value: account.orderCounts.deliveredCount,
      color: STUDIO_DECK_ORDER_STATUS_COLORS.delivered,
    },
    {
      label: 'In Progress',
      value: account.orderCounts.inProgressCount,
      color: P.accent,
    },
    {
      label: 'In Revision',
      value: account.orderCounts.inRevisionCount,
      color: STUDIO_DECK_ORDER_STATUS_COLORS.inRevision,
    },
    {
      label: 'Waitlist',
      value: account.orderCounts.waitlistCount,
      color: STUDIO_DECK_ORDER_STATUS_COLORS.waitlist,
    },
  ];

  const pillarRows: [
    ['Produksi', 'Marketing'],
    ['Finance', 'SDM'],
  ] = [
    ['Produksi', 'Marketing'],
    ['Finance', 'SDM'],
  ];

  return (
    <Page
      size={[PAGE_W, PAGE_H]}
      wrap={false}
      style={{
        width: PAGE_W,
        height: PAGE_H,
        backgroundColor: P.canvasBg,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: PAGE_W,
          height: PAGE_H,
          paddingHorizontal: 26,
          paddingVertical: 18,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        {/* Top Account Identity Bar (40pt) */}
        <View
          style={{
            height: 40,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingBottom: 8,
            borderBottomWidth: 1,
            borderBottomColor: P.border,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <View
              style={{
                backgroundColor: P.accent,
                borderRadius: ST.pillRadiusPt,
                paddingHorizontal: 9,
                paddingVertical: 3,
              }}
            >
              <Text style={{ fontSize: 8, ...fh.nBold, color: '#FFFFFF' }}>
                {account.platform}
              </Text>
            </View>
            <Text style={{ fontSize: 15.5, ...fh.hBold, color: P.ink }}>
              {clampText(account.accountName, 34)}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                backgroundColor: P.cardBg,
                borderWidth: 1,
                borderColor: P.border,
                borderRadius: ST.pillRadiusPt,
                paddingLeft: 3,
                paddingRight: 8,
                paddingVertical: 2,
              }}
            >
              <AvatarBadge
                avatarUrl={picAvatar}
                name={account.picName}
                size={16}
                P={P}
                fh={fh}
              />
              <Text style={{ fontSize: 7.8, ...fh.bSemi, color: P.inkSecondary }}>
                PIC: {clampText(account.picName, 24)}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                backgroundColor: P.cardBg,
                borderWidth: 1,
                borderColor: P.border,
                borderRadius: ST.pillRadiusPt,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Text style={{ fontSize: 7.8, ...fh.nBold, color: P.ink }}>
                {data.activeMonth} · Share {account.financial.sharePct}%
              </Text>
            </View>
            <View
              style={{
                backgroundColor: P.accentSurface,
                borderRadius: ST.pillRadiusPt,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.accentDeep }}>
                Akun {accountIdx + 1}/{totalAccounts}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: P.subtleSurface,
                borderRadius: ST.pillRadiusPt,
                paddingHorizontal: 7,
                paddingVertical: 3,
              }}
            >
              <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.inkSecondary }}>
                {slideNumber}/{totalSlides}
              </Text>
            </View>
          </View>
        </View>

        {/* Main 2-Column Monthly Bento (424pt) */}
        <View
          style={{
            height: 424,
            flexDirection: 'row',
            gap: 12,
            overflow: 'hidden',
          }}
        >
          {/* LEFT COLUMN (37%): Activity Orders Donut + Active Order Per Produk + Realisasi vs Potensi Queue */}
          <View
            style={{
              width: '37%',
              height: 424,
              flexDirection: 'column',
              gap: 10,
              overflow: 'hidden',
            }}
          >
            {/* Card 1: Activity Orders Detail (160pt) */}
            <View
              style={{
                height: 160,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 12,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 8.2,
                    ...fh.nBold,
                    color: P.ink,
                    textTransform: 'uppercase',
                    letterSpacing: 0.6,
                  }}
                >
                  Activity Orders
                </Text>
                <Text style={{ fontSize: 7.2, ...fh.nBold, color: P.accentDeep }}>
                  {account.orderCounts.activeCount} Aktif
                </Text>
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <VectorDonutRing
                  segments={orderSegments}
                  size={104}
                  strokeWidth={13}
                  centerValue={String(account.orderCounts.totalOrderCount)}
                  centerLabel="Total Order"
                  P={P}
                  fh={fh}
                />

                <View style={{ flex: 1, flexDirection: 'column', gap: 6 }}>
                  {orderSegments.map((seg) => (
                    <View
                      key={seg.label}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <View
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 99,
                            backgroundColor: seg.color,
                          }}
                        />
                        <Text style={{ fontSize: 8, ...fh.bReg, color: P.inkSecondary }}>
                          {seg.label}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 8.5, ...fh.nBold, color: P.ink }}>
                        {seg.value}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>

            {/* Card 2: Active Order Per Produk (160pt) */}
            <View
              style={{
                height: 160,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 12,
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 7,
                }}
              >
                <Text
                  style={{
                    fontSize: 8.2,
                    ...fh.nBold,
                    color: P.ink,
                    textTransform: 'uppercase',
                    letterSpacing: 0.6,
                  }}
                >
                  Active Order (Per Produk)
                </Text>
                <Text style={{ fontSize: 7.2, ...fh.nReg, color: P.inkMicro }}>
                  {account.activeOrdersByProduct.reduce((s, x) => s + x.count, 0)} slot
                </Text>
              </View>

              {account.activeOrdersByProduct.length === 0 ? (
                <View
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: P.subtleSurface,
                    borderRadius: innerRad,
                    padding: 10,
                  }}
                >
                  <Text style={{ fontSize: 8.2, ...fh.bReg, color: P.inkMicro }}>
                    Tidak ada order aktif
                  </Text>
                </View>
              ) : (
                <View style={{ flexDirection: 'column', gap: 4.5, overflow: 'hidden' }}>
                  {account.activeOrdersByProduct.slice(0, 7).map((item, idx) => (
                    <View
                      key={`mprod-${idx}-${item.label}`}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: item.isOthers ? P.subtleSurface : P.porcelain,
                        borderWidth: 0.7,
                        borderColor: P.borderSoft,
                        borderRadius: Math.max(3, innerRad - 2),
                        paddingHorizontal: 7,
                        paddingVertical: 3.2,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 7.8,
                          ...(item.isOthers ? fh.bSemi : fh.bReg),
                          color: item.isOthers ? P.accentDeep : P.ink,
                          flex: 1,
                          paddingRight: 6,
                        }}
                      >
                        {clampText(item.label, 34)}
                      </Text>
                      <Text style={{ fontSize: 8, ...fh.nBold, color: P.accentDeep }}>
                        {item.count} ×
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Card 3: Realisasi Bulan Ini vs Potensi Queue (84pt) */}
            <View style={{ height: 84, flexDirection: 'row', gap: 8, overflow: 'hidden' }}>
              <View
                style={{
                  flex: 1,
                  backgroundColor: P.equityHighlightBg,
                  borderRadius: cardRad,
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.equityHighlightSub,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                  }}
                >
                  Realisasi Bulan Ini
                </Text>
                <Text style={{ fontSize: 15, ...fh.nBold, color: P.equityHighlightInk }}>
                  {formatEditorialUsd(account.financial.realEarnUsd)}
                </Text>
                <Text style={{ fontSize: 7.2, ...fh.nReg, color: P.equityHighlightSub }}>
                  ≈ {formatEditorialIdr(account.financial.realEarnIdr)}
                </Text>
              </View>

              <View
                style={{
                  flex: 1,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.inkMicro,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                  }}
                >
                  Potensi Queue
                </Text>
                <Text style={{ fontSize: 15, ...fh.nBold, color: P.ink }}>
                  {formatEditorialUsd(account.financial.potentialQueueUsd)}
                </Text>
                <Text style={{ fontSize: 7.2, ...fh.nReg, color: P.inkSecondary }}>
                  {account.financial.queueCount} Queue · ≈{' '}
                  {formatEditorialIdr(account.financial.potentialQueueIdr)}
                </Text>
              </View>
            </View>
          </View>

          {/* RIGHT COLUMN (63%): W1-W4 Mini Vector Bar + Monthly Activity + Notes & 4-Pillar KPI */}
          <View
            style={{
              flex: 1,
              height: 424,
              flexDirection: 'column',
              gap: 10,
              overflow: 'hidden',
            }}
          >
            {/* Right Top Card (200pt): W1-W4 Mini Chart + 4 Monthly Activity Pills + Catatan Admin */}
            <View
              style={{
                height: 200,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 12,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 8.2,
                    ...fh.nBold,
                    color: P.ink,
                    textTransform: 'uppercase',
                    letterSpacing: 0.6,
                  }}
                >
                  Progress Mingguan (W1 – W4) &amp; Aktivitas Bulanan
                </Text>
                <Text style={{ fontSize: 7.4, ...fh.nBold, color: P.accentDeep }}>
                  Total {formatEditorialUsd(account.financial.realEarnUsd)}
                </Text>
              </View>

              {/* Upper Split: Left W1-W4 Mini Vector Bar + Right 2x2 Consolidated Activity Pills */}
              <View
                style={{
                  height: 92,
                  flexDirection: 'row',
                  gap: 10,
                  alignItems: 'center',
                  marginTop: 4,
                }}
              >
                <View
                  style={{
                    width: 212,
                    height: 92,
                    backgroundColor: P.porcelain,
                    borderWidth: 0.7,
                    borderColor: P.border,
                    borderRadius: innerRad,
                    paddingHorizontal: 6,
                    paddingVertical: 4,
                    justifyContent: 'center',
                  }}
                >
                  <MiniWeeklyBarsSvg
                    w1={account.financial.w1}
                    w2={account.financial.w2}
                    w3={account.financial.w3}
                    w4={account.financial.w4}
                    width={198}
                    height={82}
                    P={P}
                    ST={ST}
                    fh={fh}
                  />
                </View>

                <View style={{ flex: 1, height: 92, flexDirection: 'column', gap: 6 }}>
                  <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: P.porcelain,
                        borderWidth: 0.7,
                        borderColor: P.border,
                        borderRadius: innerRad,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        justifyContent: 'space-between',
                        overflow: 'hidden',
                      }}
                    >
                      <Text style={{ fontSize: 6.4, ...fh.nBold, color: P.inkMicro }}>
                        TOTAL CHAT
                      </Text>
                      <Text style={{ fontSize: 11, ...fh.nBold, color: P.ink }}>
                        {account.last7Days.newChatCount}
                      </Text>
                      <Text style={{ fontSize: 6.1, ...fh.bReg, color: P.inkSecondary }}>
                        {formatCompactMonthlyProductPreview(
                          account.last7Days.newChatItems,
                          2,
                          24,
                          'Belum ada chat'
                        )}
                      </Text>
                    </View>
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: P.porcelain,
                        borderWidth: 0.7,
                        borderColor: P.border,
                        borderRadius: innerRad,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        justifyContent: 'space-between',
                        overflow: 'hidden',
                      }}
                    >
                      <Text style={{ fontSize: 6.4, ...fh.nBold, color: P.inkMicro }}>
                        NEW ORDER
                      </Text>
                      <Text style={{ fontSize: 11, ...fh.nBold, color: P.ink }}>
                        {account.last7Days.newOrderCount}
                      </Text>
                      <Text style={{ fontSize: 6.1, ...fh.bReg, color: P.inkSecondary }}>
                        {formatCompactMonthlyProductPreview(
                          account.last7Days.newOrderItems,
                          2,
                          24,
                          'Belum ada order'
                        )}
                      </Text>
                    </View>
                  </View>

                  <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: P.porcelain,
                        borderWidth: 0.7,
                        borderColor: P.border,
                        borderRadius: innerRad,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        justifyContent: 'space-between',
                        overflow: 'hidden',
                      }}
                    >
                      <Text style={{ fontSize: 6.4, ...fh.nBold, color: P.inkMicro }}>
                        NEW PAYMENT
                      </Text>
                      <Text style={{ fontSize: 10.5, ...fh.nBold, color: P.ink }}>
                        {account.last7Days.newPaymentTotalUsd > 0
                          ? `${account.last7Days.newPaymentCount} · ${formatEditorialUsd(account.last7Days.newPaymentTotalUsd)}`
                          : String(account.last7Days.newPaymentCount)}
                      </Text>
                      <Text style={{ fontSize: 6.1, ...fh.bReg, color: P.inkSecondary }}>
                        {formatCompactMonthlyProductPreview(
                          account.last7Days.newPaymentItems,
                          2,
                          24,
                          'Belum ada payment'
                        )}
                      </Text>
                    </View>
                    <View
                      style={{
                        flex: 1,
                        backgroundColor: P.porcelain,
                        borderWidth: 0.7,
                        borderColor: P.border,
                        borderRadius: innerRad,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        justifyContent: 'space-between',
                        overflow: 'hidden',
                      }}
                    >
                      <Text style={{ fontSize: 6.4, ...fh.nBold, color: P.inkMicro }}>
                        COMPLETED + TIP
                      </Text>
                      <Text style={{ fontSize: 10.2, ...fh.nBold, color: P.surplusInk }}>
                        {account.last7Days.completedCount} ·{' '}
                        {formatEditorialUsd(account.last7Days.completedEarnUsd)}
                      </Text>
                      <Text style={{ fontSize: 6.1, ...fh.bReg, color: P.inkSecondary }}>
                        {account.last7Days.completedTipUsd > 0
                          ? `Tip ${formatEditorialUsd(account.last7Days.completedTipUsd)}`
                          : 'Done & Terkirim'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Catatan Admin (70pt bounded) */}
              <View
                style={{
                  height: 68,
                  marginTop: 6,
                  backgroundColor: P.subtleSurface,
                  borderRadius: innerRad,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  overflow: 'hidden',
                }}
              >
                <Text
                  style={{
                    fontSize: 6.8,
                    ...fh.nBold,
                    color: P.accentDeep,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                    marginBottom: 2.5,
                  }}
                >
                  Catatan Admin
                </Text>
                {account.last7Days.adminNotes.length === 0 ? (
                  <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkMicro }}>
                    Belum ada catatan admin untuk akun {account.accountName} pada {data.activeMonth}.
                  </Text>
                ) : (
                  <View style={{ flexDirection: 'column', gap: 2 }}>
                    {account.last7Days.adminNotes.slice(0, 3).map((line, idx) => (
                      <Text
                        key={`mnote-${idx}`}
                        style={{
                          fontSize: 7.4,
                          ...fh.bReg,
                          color: P.inkSecondary,
                          lineHeight: 1.25,
                        }}
                      >
                        • {clampText(line, 98)}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
            </View>

            {/* Right Bottom Card: Renstra / KPI Akun (4 Pilar) (214pt) */}
            <View
              style={{
                height: 214,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 12,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 6,
                }}
              >
                <Text
                  style={{
                    fontSize: 8.2,
                    ...fh.nBold,
                    color: P.ink,
                    textTransform: 'uppercase',
                    letterSpacing: 0.6,
                  }}
                >
                  Renstra / KPI Akun (4 Pilar)
                </Text>
                <View
                  style={{
                    backgroundColor: P.surplusBg,
                    borderRadius: ST.pillRadiusPt,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                  }}
                >
                  <Text style={{ fontSize: 7.2, ...fh.nBold, color: P.surplusInk }}>
                    {account.doneKpiCount}/{account.totalKpiCount} Tercapai ({kpiPct}%)
                  </Text>
                </View>
              </View>

              <View style={{ flex: 1, flexDirection: 'column', gap: 7 }}>
                {pillarRows.map((pair, rIdx) => (
                  <View
                    key={`mkpi-row-${rIdx}`}
                    style={{ flex: 1, flexDirection: 'row', gap: 8 }}
                  >
                    {pair.map((pillarKey) => {
                      const bucket = account.kpiPillars[pillarKey];
                      return (
                        <View
                          key={pillarKey}
                          style={{
                            flex: 1,
                            height: 82,
                            backgroundColor: P.porcelain,
                            borderWidth: 0.8,
                            borderColor: P.border,
                            borderRadius: innerRad,
                            paddingHorizontal: 9,
                            paddingVertical: 6,
                            overflow: 'hidden',
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginBottom: 3.5,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 7.5,
                                ...fh.nBold,
                                color: P.accentDeep,
                                textTransform: 'uppercase',
                              }}
                            >
                              {pillarKey}
                            </Text>
                            <Text style={{ fontSize: 6.8, ...fh.nReg, color: P.inkMicro }}>
                              {bucket.doneCount}/{bucket.totalCount}
                            </Text>
                          </View>

                          {bucket.items.length === 0 ? (
                            <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkMicro }}>
                              Belum ada item KPI
                            </Text>
                          ) : (
                            <View style={{ flexDirection: 'column', gap: 2.2 }}>
                              {bucket.items.slice(0, 3).map((item, kIdx) => (
                                <View
                                  key={`${pillarKey}-mk-${kIdx}`}
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'flex-start',
                                    gap: 4,
                                  }}
                                >
                                  <Text
                                    style={{
                                      fontSize: 7.2,
                                      ...fh.nBold,
                                      color: item.done ? P.surplusInk : P.inkMicro,
                                    }}
                                  >
                                    {item.done ? '✓' : '○'}
                                  </Text>
                                  <Text
                                    style={{
                                      fontSize: 7.2,
                                      ...fh.bReg,
                                      color: item.done ? P.ink : P.inkSecondary,
                                      flex: 1,
                                    }}
                                  >
                                    {clampText(
                                      item.targetMetric
                                        ? `${item.text} (${item.targetMetric})`
                                        : item.text,
                                      44
                                    )}
                                  </Text>
                                </View>
                              ))}
                              {bucket.totalCount > 3 ? (
                                <Text style={{ fontSize: 6.6, ...fh.nBold, color: P.accentDeep }}>
                                  +{bucket.totalCount - 3} lainnya
                                </Text>
                              ) : null}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          </View>
        </View>

        <SlideFooter
          studioName={data.studioName}
          fxRate={data.fxRate}
          coordinator={data.coordinator}
          P={P}
          fh={fh}
        />
      </View>
    </Page>
  );
}

// ============================================================================
// MAIN DOCUMENT COMPONENT
// ============================================================================

export function StudioMonthlyReportPdfDocument(
  props: StudioMonthlyReportPdfProps
) {
  const template = resolveMonthlyDeckTemplate(props.templateId);
  const fontMode = resolveMonthlyDeckFontMode(props.fontMode);
  const customSans: 'Geist' | 'Helvetica' =
    props.fontFamily === 'Geist' ? 'Geist' : 'Helvetica';
  const fh = buildFontHelpers(template.id, fontMode, customSans);
  const P = template.palette;
  const ST = template.style;
  const isMinimalOrLedger =
    template.id === 'minimal' || template.id === 'ledger';
  const smoothGlowUri = buildSmoothRadialGlowPngDataUri(P.accent);

  const combinedNotes = [
    ...(props.actionPlan ?? []).map((step) => `Action Plan: ${step}`),
    ...(props.studioNotes ?? []),
  ];

  const data = buildStudioAccountBreakdownDeckData({
    studioId: String(props.studioId),
    studioSlug: props.studioSlug,
    studioName: props.studioName,
    niche: props.niche,
    coordinator: props.coordinator,
    adminCoordinator: props.adminCoordinator,
    studioProfiles: props.studioProfiles,
    activePeriodKey: props.activePeriodKey,
    activeMonth: String(props.activeMonth),
    selectedWeek: 4,
    scopeMode: 'studio',
    fxRate: props.fxRate,
    studioLogoUrl: props.studioLogoUrl,
    brandLogoUrl: props.brandLogoUrl,
    accounts: props.accounts,
    orderEntries: props.orderEntries,
    inboxEntries: props.inboxEntries,
    aggregationScope: 'month',
    kpiItems: props.kpiItems as readonly StudioDeckKpiItemInput[] | undefined,
    hrMembers: props.hrMembers,
    hrTalents: props.hrTalents,
    liveRevenueByPeriodAndStudio: props.liveRevenueByPeriodAndStudio,
    fallbackByPeriodKey: props.fallbackByPeriodKey,
    monthlyGoal: props.monthlyGoal,
    studioNotes: combinedNotes,
    templateId: template.id,
    fontMode,
  });

  const financial = buildStudioMonthlyDeckFinancialSummary({
    totalOmzetUsd: data.totals.totalUsd,
    totalOmzetIdr: data.totals.totalIdr,
    kasEquityIdr: props.kasEquityIdr,
    kasTabunganIdr: props.kasTabunganIdr,
    cpmIdr: props.cpmIdr,
    netProfitIdr: props.netProfitIdr,
  });

  const outsource = buildStudioMonthlyOutsourceBreakdown({
    entries: props.outsourceEntries,
    fallbackSummary: props.outsourceSummary,
  });

  const totalSlides = data.totalSlides;
  const cardRad = ST.cardRadiusPt;
  const innerRad = ST.innerRadiusPt;

  const matrixRowHeight =
    data.omsetMatrixDisplayRows.length >= 9
      ? 20
      : data.omsetMatrixDisplayRows.length >= 7
        ? 23
        : 26;

  // Slide 3 PIC top 5 + Lainnya (leaves 140pt cleanly for Rekap Lempar Kerjaan)
  const maxPicRows = 5;
  const visiblePics =
    data.adminPicBreakdown.length > maxPicRows
      ? [
          ...data.adminPicBreakdown.slice(0, maxPicRows - 1),
          {
            picName: `+${data.adminPicBreakdown.length - (maxPicRows - 1)} PIC lainnya`,
            picAvatarUrl: undefined,
            amountUsd: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.amountUsd, 0),
            amountIdr: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.amountIdr, 0),
            sharePct: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.sharePct, 0),
            accountCount: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.accountCount, 0),
            markets: [],
            doneCount: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.doneCount, 0),
            activeCount: data.adminPicBreakdown
              .slice(maxPicRows - 1)
              .reduce((s, p) => s + p.activeCount, 0),
          },
        ]
      : data.adminPicBreakdown;
  const maxPicUsd = Math.max(1, ...visiblePics.map((p) => p.amountUsd));

  const firstAccountSlideNum = 4;
  const firstTeamSlideNum = firstAccountSlideNum + data.accountSpotlights.length;

  return (
    <Document
      title={`Monthly Report — ${data.studioName} — ${data.activeMonth}`}
      author="Santer Workspace"
      subject={`Studio Monthly Report ${data.studioName} (${data.activeMonth})`}
    >
      {/* =================================================================== */}
      {/* SLIDE 1 — EDITORIAL COVER                                           */}
      {/* =================================================================== */}
      <MonthlyCoverOrClosingSlide
        mode="cover"
        data={data}
        smoothGlowUri={smoothGlowUri}
        isMinimalOrLedger={isMinimalOrLedger}
        P={P}
        ST={ST}
        fh={fh}
      />

      {/* =================================================================== */}
      {/* SLIDE 2 — RINGKASAN BULANAN, TREN 5 BLN (MRG) & OMSET W1–W4         */}
      {/* =================================================================== */}
      <Page
        size={[PAGE_W, PAGE_H]}
        wrap={false}
        style={{
          width: PAGE_W,
          height: PAGE_H,
          backgroundColor: P.canvasBg,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: PAGE_W,
            height: PAGE_H,
            paddingHorizontal: 26,
            paddingVertical: 18,
            flexDirection: 'column',
            justifyContent: 'space-between',
            overflow: 'hidden',
          }}
        >
          <SlideHeader
            title={`${data.studioName} · Ringkasan Bulanan & Tren MRG`}
            subtitle={`${data.niche} · Kontributor utama: ${data.topContributorLabel}`}
            badgeText={`${data.accountCount} Akun`}
            slideNumber={2}
            totalSlides={totalSlides}
            studioLogoUrl={data.studioLogoUrl}
            studioName={data.studioName}
            periodLabel={data.activeMonth}
            P={P}
            ST={ST}
            fh={fh}
          />

          {/* Top 4 Monthly KPI Cards (66pt) */}
          <View style={{ height: 66, flexDirection: 'row', gap: 10 }}>
            {/* KPI 1: Total Omzet Bulanan */}
            <View
              style={{
                flex: 1,
                backgroundColor: P.equityHighlightBg,
                borderRadius: cardRad,
                paddingHorizontal: 13,
                paddingVertical: 9,
                justifyContent: 'space-between',
              }}
            >
              <Text
                style={{
                  fontSize: 7,
                  ...fh.nBold,
                  color: P.equityHighlightSub,
                  textTransform: 'uppercase',
                }}
              >
                Total Omzet Bulanan
              </Text>
              <Text style={{ fontSize: 17, ...fh.nBold, color: P.equityHighlightInk }}>
                {formatEditorialUsd(financial.totalOmzetUsd)}
              </Text>
              <Text style={{ fontSize: 7.4, ...fh.nReg, color: P.equityHighlightSub }}>
                ≈ {formatEditorialIdr(financial.totalOmzetIdr)}
              </Text>
            </View>

            {/* KPI 2: Total Kas + Ekuitas */}
            <View
              style={{
                flex: 1,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                paddingHorizontal: 13,
                paddingVertical: 9,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.inkMicro,
                    textTransform: 'uppercase',
                  }}
                >
                  Total Kas + Ekuitas
                </Text>
                <View
                  style={{
                    backgroundColor: P.surplusBg,
                    borderRadius: ST.pillRadiusPt,
                    paddingHorizontal: 6,
                    paddingVertical: 1.5,
                  }}
                >
                  <Text style={{ fontSize: 6.5, ...fh.nBold, color: P.surplusInk }}>
                    {financial.kasLikuidPct}% Likuid
                  </Text>
                </View>
              </View>
              <Text style={{ fontSize: 15.5, ...fh.nBold, color: P.ink }}>
                {formatEditorialIdr(financial.kasEquityIdr)}
              </Text>
              <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkSecondary }}>
                Kas tabungan &amp; ekuitas terverifikasi
              </Text>
            </View>

            {/* KPI 3: Total CPM (Pengeluaran) */}
            <View
              style={{
                flex: 1,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                paddingHorizontal: 13,
                paddingVertical: 9,
                justifyContent: 'space-between',
              }}
            >
              <Text
                style={{
                  fontSize: 7,
                  ...fh.nBold,
                  color: P.inkMicro,
                  textTransform: 'uppercase',
                }}
              >
                Total CPM (Pengeluaran)
              </Text>
              <Text style={{ fontSize: 15.5, ...fh.nBold, color: P.accentDeep }}>
                {formatEditorialIdr(financial.cpmIdr)}
              </Text>
              <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkSecondary }}>
                Cost Per Month · Financial Forecasting
              </Text>
            </View>

            {/* KPI 4: Estimasi Laba / Selisih + Runway */}
            <View
              style={{
                flex: 1,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                paddingHorizontal: 13,
                paddingVertical: 9,
                justifyContent: 'space-between',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nBold,
                    color: P.inkMicro,
                    textTransform: 'uppercase',
                  }}
                >
                  Estimasi Laba / Selisih
                </Text>
                <View
                  style={{
                    backgroundColor: P.accentSurface,
                    borderRadius: ST.pillRadiusPt,
                    paddingHorizontal: 6,
                    paddingVertical: 1.5,
                  }}
                >
                  <Text style={{ fontSize: 6.5, ...fh.nBold, color: P.accentDeep }}>
                    {financial.runwayLabel}
                  </Text>
                </View>
              </View>
              <Text
                style={{
                  fontSize: 15.5,
                  ...fh.nBold,
                  color: financial.isSurplus ? P.surplusInk : P.deficitInk,
                }}
              >
                {financial.estimasiLabaIdr >= 0 ? '+' : ''}
                {formatEditorialIdr(financial.estimasiLabaIdr)}
              </Text>
              <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkSecondary }}>
                {financial.isSurplus ? 'Surplus operasional bulanan' : 'Defisit operasional bulanan'}
              </Text>
            </View>
          </View>

          {/* Main 2-Col Row: Left 42% 5-Month MRG + Right 58% Full-Month Omset Matrix (346pt) */}
          <View
            style={{
              height: 346,
              flexDirection: 'row',
              gap: 12,
              overflow: 'hidden',
            }}
          >
            {/* Left 42%: 5-Month Rolling MRG */}
            <View
              style={{
                width: '41%',
                height: 346,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 14,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <View>
                  <Text style={{ fontSize: 9.5, ...fh.hBold, color: P.ink }}>
                    Monthly Revenue Growth (5 Bln)
                  </Text>
                  <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkMicro }}>
                    Historis Jul–Okt + Live Sync ({data.studioName})
                  </Text>
                </View>
                {data.rollingMrg.momDelta ? (
                  <View
                    style={{
                      backgroundColor: data.rollingMrg.momDelta.positive
                        ? P.surplusBg
                        : P.deficitBg,
                      borderWidth: 1,
                      borderColor: data.rollingMrg.momDelta.positive
                        ? P.surplusBorder
                        : P.deficitBorder,
                      borderRadius: ST.pillRadiusPt,
                      paddingHorizontal: 7,
                      paddingVertical: 2.5,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 7.4,
                        ...fh.nBold,
                        color: data.rollingMrg.momDelta.positive
                          ? P.surplusInk
                          : P.deficitInk,
                      }}
                    >
                      {data.rollingMrg.momDelta.label}
                    </Text>
                  </View>
                ) : null}
              </View>

              <RollingMrgVectorChart
                points={data.rollingMrg.points}
                width={338}
                height={214}
                P={P}
                ST={ST}
                fh={fh}
              />

              <View
                style={{
                  backgroundColor: P.subtleSurface,
                  borderRadius: innerRad,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontSize: 7.5, ...fh.bSemi, color: P.inkSecondary }}>
                  Kontributor Utama
                </Text>
                <Text style={{ fontSize: 7.8, ...fh.nBold, color: P.accentDeep }}>
                  {clampText(data.topContributorLabel, 34)}
                </Text>
              </View>
            </View>

            {/* Right 58%: Full-Month Progress Omset Matrix W1-W4 + Share % */}
            <View
              style={{
                flex: 1,
                height: 346,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 13,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View style={{ flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                  }}
                >
                  <Text style={{ fontSize: 9.5, ...fh.hBold, color: P.ink }}>
                    Progress Omset Matrix (W1 – W4)
                  </Text>
                  <Text style={{ fontSize: 7.4, ...fh.nReg, color: P.inkMicro }}>
                    Full-month breakdown (USD &amp; Share %)
                  </Text>
                </View>

                {/* Table Header */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: P.subtleSurface,
                    borderBottomWidth: 1,
                    borderBottomColor: P.border,
                    paddingHorizontal: 7,
                    height: 22,
                  }}
                >
                  <Text style={{ width: '27%', fontSize: 7, ...fh.nBold, color: P.inkSecondary }}>
                    AKUN · MARKET
                  </Text>
                  <Text style={{ width: '16%', fontSize: 7, ...fh.nBold, color: P.inkSecondary }}>
                    PIC
                  </Text>
                  {(['W1', 'W2', 'W3', 'W4'] as const).map((wkLbl) => (
                    <Text
                      key={wkLbl}
                      style={{
                        width: '9%',
                        fontSize: 7,
                        ...fh.nBold,
                        color: P.inkSecondary,
                        textAlign: 'right',
                      }}
                    >
                      {wkLbl}
                    </Text>
                  ))}
                  <Text
                    style={{
                      width: '13%',
                      fontSize: 7,
                      ...fh.nBold,
                      color: P.ink,
                      textAlign: 'right',
                    }}
                  >
                    TOTAL ($)
                  </Text>
                  <Text
                    style={{
                      width: '8%',
                      fontSize: 7,
                      ...fh.nBold,
                      color: P.accentDeep,
                      textAlign: 'right',
                    }}
                  >
                    %
                  </Text>
                </View>

                {/* Table Body */}
                <View style={{ flexDirection: 'column', overflow: 'hidden' }}>
                  {data.omsetMatrixDisplayRows.map((row, rIdx) => (
                    <View
                      key={`mmx-${row.accountId}-${rIdx}`}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        height: matrixRowHeight,
                        paddingHorizontal: 7,
                        borderBottomWidth: 0.6,
                        borderBottomColor: P.borderSoft,
                        backgroundColor: row.isRollup
                          ? P.subtleSurface
                          : rIdx % 2 === 1
                            ? P.porcelain
                            : P.cardBg,
                      }}
                    >
                      <View
                        style={{
                          width: '27%',
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 3,
                          paddingRight: 3,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 7.4,
                            ...(row.isRollup ? fh.bSemi : fh.bBold),
                            color: row.isRollup ? P.accentDeep : P.ink,
                          }}
                        >
                          {clampText(row.accountName, 15)}
                        </Text>
                        <Text style={{ fontSize: 6.3, ...fh.nReg, color: P.inkMicro }}>
                          · {clampText(row.platform, 7)}
                        </Text>
                      </View>
                      <Text
                        style={{
                          width: '16%',
                          fontSize: 7,
                          ...fh.bReg,
                          color: P.inkSecondary,
                          paddingRight: 3,
                        }}
                      >
                        {clampText(row.picName, 12)}
                      </Text>
                      {[row.w1, row.w2, row.w3, row.w4].map((val, wIdx) => (
                        <Text
                          key={`mmx-w-${wIdx}`}
                          style={{
                            width: '9%',
                            fontSize: 7.1,
                            ...fh.nReg,
                            color: val > 0 ? P.ink : P.inkMicro,
                            textAlign: 'right',
                          }}
                        >
                          {val > 0 ? formatEditorialUsd(val) : '—'}
                        </Text>
                      ))}
                      <Text
                        style={{
                          width: '13%',
                          fontSize: 7.6,
                          ...fh.nBold,
                          color: row.totalUsd > 0 ? P.ink : P.inkMicro,
                          textAlign: 'right',
                        }}
                      >
                        {formatEditorialUsd(row.totalUsd)}
                      </Text>
                      <Text
                        style={{
                          width: '8%',
                          fontSize: 7.1,
                          ...fh.nBold,
                          color: row.sharePct > 0 ? P.accentDeep : P.inkMicro,
                          textAlign: 'right',
                        }}
                      >
                        {row.sharePct}%
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              {/* Bold Studio Total Row */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  height: 25,
                  backgroundColor: P.accentSurface,
                  borderTopWidth: 1,
                  borderTopColor: P.accentSurfaceBorder,
                  borderRadius: Math.max(3, innerRad - 2),
                  paddingHorizontal: 7,
                }}
              >
                <Text
                  style={{
                    width: '43%',
                    fontSize: 7.6,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  TOTAL STUDIO ({data.accountCount} AKUN)
                </Text>
                {[
                  data.totals.w1Usd,
                  data.totals.w2Usd,
                  data.totals.w3Usd,
                  data.totals.w4Usd,
                ].map((val, wIdx) => (
                  <Text
                    key={`mtot-w-${wIdx}`}
                    style={{
                      width: '9%',
                      fontSize: 7.2,
                      ...fh.nBold,
                      color: P.accentDeep,
                      textAlign: 'right',
                    }}
                  >
                    {formatEditorialUsd(val)}
                  </Text>
                ))}
                <Text
                  style={{
                    width: '13%',
                    fontSize: 8,
                    ...fh.nBold,
                    color: P.accentDeep,
                    textAlign: 'right',
                  }}
                >
                  {formatEditorialUsd(data.totals.totalUsd)}
                </Text>
                <Text
                  style={{
                    width: '8%',
                    fontSize: 7.4,
                    ...fh.nBold,
                    color: P.accentDeep,
                    textAlign: 'right',
                  }}
                >
                  100%
                </Text>
              </View>
            </View>
          </View>

          <SlideFooter
            studioName={data.studioName}
            fxRate={data.fxRate}
            coordinator={data.coordinator}
            P={P}
            fh={fh}
          />
        </View>
      </Page>

      {/* =================================================================== */}
      {/* SLIDE 3 — DISTRIBUSI MARKET, ADMIN PIC & REKAP LEMPAR KERJAAN       */}
      {/* =================================================================== */}
      <Page
        size={[PAGE_W, PAGE_H]}
        wrap={false}
        style={{
          width: PAGE_W,
          height: PAGE_H,
          backgroundColor: P.canvasBg,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: PAGE_W,
            height: PAGE_H,
            paddingHorizontal: 26,
            paddingVertical: 18,
            flexDirection: 'column',
            justifyContent: 'space-between',
            overflow: 'hidden',
          }}
        >
          <SlideHeader
            title={`${data.studioName} · Market, Admin PIC & Lempar Kerjaan`}
            subtitle="Proporsi omzet per market, kontribusi penanggung jawab, dan rekap outsource bulanan"
            badgeText={`${data.marketBreakdown.length} Market`}
            slideNumber={3}
            totalSlides={totalSlides}
            studioLogoUrl={data.studioLogoUrl}
            studioName={data.studioName}
            periodLabel={data.activeMonth}
            P={P}
            ST={ST}
            fh={fh}
          />

          {/* Main 2-Col Row (424pt) */}
          <View
            style={{
              height: 424,
              flexDirection: 'row',
              gap: 12,
              overflow: 'hidden',
            }}
          >
            {/* Left 44%: Vector Donut Chart Omzet per Market */}
            <View
              style={{
                width: '44%',
                height: 424,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 15,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View>
                <Text style={{ fontSize: 10.5, ...fh.hBold, color: P.ink }}>
                  Omzet per Market
                </Text>
                <Text style={{ fontSize: 7.8, ...fh.bReg, color: P.inkMicro, marginTop: 2 }}>
                  Distribusi realisasi bulanan di {data.studioName}
                </Text>
              </View>

              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                <VectorDonutRing
                  segments={data.marketBreakdown.map((m) => ({
                    value: m.amountUsd,
                    color: m.color,
                  }))}
                  size={150}
                  strokeWidth={20}
                  centerValue={formatEditorialUsd(data.totals.totalUsd)}
                  centerLabel="Total Studio"
                  P={P}
                  fh={fh}
                />
              </View>

              <View style={{ flexDirection: 'column', gap: 5 }}>
                {data.marketBreakdown.slice(0, 7).map((mkt) => (
                  <View
                    key={mkt.market}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      backgroundColor: P.porcelain,
                      borderWidth: 0.7,
                      borderColor: P.borderSoft,
                      borderRadius: Math.max(3, innerRad - 2),
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 99,
                          backgroundColor: mkt.color,
                        }}
                      />
                      <Text style={{ fontSize: 8.2, ...fh.bBold, color: P.ink }}>
                        {mkt.market}
                      </Text>
                      <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkMicro }}>
                        ({mkt.accountCount} akun)
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Text style={{ fontSize: 8.4, ...fh.nBold, color: P.ink }}>
                        {formatEditorialUsd(mkt.amountUsd)}
                      </Text>
                      <Text
                        style={{
                          fontSize: 7.4,
                          ...fh.nBold,
                          color: P.accentDeep,
                          width: 28,
                          textAlign: 'right',
                        }}
                      >
                        {mkt.sharePct}%
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>

            {/* Right 56%: Top Kontribusi Admin PIC (274pt) + Bottom Rekap Lempar Kerjaan (140pt) */}
            <View
              style={{
                flex: 1,
                height: 424,
                flexDirection: 'column',
                gap: 10,
                overflow: 'hidden',
              }}
            >
              {/* Right Top: Ranked Kontribusi per Admin PIC (274pt) */}
              <View
                style={{
                  height: 274,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  padding: 14,
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 8,
                  }}
                >
                  <View>
                    <Text style={{ fontSize: 10, ...fh.hBold, color: P.ink }}>
                      Kontribusi per Admin PIC
                    </Text>
                    <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkMicro }}>
                      Diurutkan berdasarkan realisasi USD &amp; jumlah order Done / Aktif
                    </Text>
                  </View>
                  <Text style={{ fontSize: 7.4, ...fh.nBold, color: P.accentDeep }}>
                    {data.adminPicBreakdown.length} PIC
                  </Text>
                </View>

                <View style={{ flexDirection: 'column', gap: 6, overflow: 'hidden' }}>
                  {visiblePics.map((pic, idx) => {
                    const barPct =
                      pic.amountUsd > 0
                        ? Math.max(6, Math.round((pic.amountUsd / maxPicUsd) * 100))
                        : 0;
                    const picAvatar = resolveAvatarSrc(
                      pic.picAvatarUrl,
                      props.preloadedAvatarMap
                    );
                    return (
                      <View
                        key={`mpic-${idx}-${pic.picName}`}
                        style={{
                          backgroundColor: P.porcelain,
                          borderWidth: 0.7,
                          borderColor: P.border,
                          borderRadius: innerRad,
                          paddingHorizontal: 9,
                          paddingVertical: 5.5,
                          gap: 3.5,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              flex: 1,
                            }}
                          >
                            <AvatarBadge
                              avatarUrl={picAvatar}
                              name={pic.picName}
                              size={18}
                              P={P}
                              fh={fh}
                            />
                            <Text style={{ fontSize: 8.2, ...fh.bBold, color: P.ink }}>
                              {clampText(pic.picName, 24)}
                            </Text>
                            <Text style={{ fontSize: 6.8, ...fh.bReg, color: P.inkMicro }}>
                              ({pic.accountCount} akun)
                            </Text>
                          </View>

                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <View
                              style={{
                                backgroundColor: P.surplusBg,
                                borderRadius: ST.pillRadiusPt,
                                paddingHorizontal: 5.5,
                                paddingVertical: 1.2,
                              }}
                            >
                              <Text style={{ fontSize: 6.6, ...fh.nBold, color: P.surplusInk }}>
                                {pic.doneCount} Done · {pic.activeCount} Aktif
                              </Text>
                            </View>
                            <Text style={{ fontSize: 8.4, ...fh.nBold, color: P.ink }}>
                              {formatEditorialUsd(pic.amountUsd)}
                            </Text>
                            <Text
                              style={{
                                fontSize: 7.3,
                                ...fh.nBold,
                                color: P.accentDeep,
                                width: 26,
                                textAlign: 'right',
                              }}
                            >
                              {pic.sharePct}%
                            </Text>
                          </View>
                        </View>

                        <View
                          style={{
                            height: 4,
                            width: '100%',
                            backgroundColor: P.borderSoft,
                            borderRadius: 99,
                            overflow: 'hidden',
                          }}
                        >
                          {barPct > 0 ? (
                            <View
                              style={{
                                height: 4,
                                width: `${barPct}%`,
                                backgroundColor: idx === 0 ? P.accent : P.barMuted,
                                borderRadius: 99,
                              }}
                            />
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Right Bottom: Compact Rekap Lempar Kerjaan (Outsource) (140pt) */}
              <View
                style={{
                  height: 140,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  padding: 13,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <Text style={{ fontSize: 9.5, ...fh.hBold, color: P.ink }}>
                      Rekap Lempar Kerjaan (Outsource)
                    </Text>
                    <View
                      style={{
                        backgroundColor: P.accentSurface,
                        borderRadius: ST.pillRadiusPt,
                        paddingHorizontal: 7,
                        paddingVertical: 1.5,
                      }}
                    >
                      <Text style={{ fontSize: 7, ...fh.nBold, color: P.accentDeep }}>
                        {outsource.briefCount} Brief
                      </Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 10.5, ...fh.nBold, color: P.ink }}>
                    {formatEditorialIdr(outsource.totalDealIdr)}
                  </Text>
                </View>

                {/* Freelance Dalam vs Luar Stacked Proportion Bar */}
                <View style={{ gap: 4 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ fontSize: 7.4, ...fh.bSemi, color: P.inkSecondary }}>
                      Proporsi Eksekutor (Per-Artist Split)
                    </Text>
                    <Text style={{ fontSize: 7.4, ...fh.nBold, color: P.ink }}>
                      Dalam: {outsource.dalamCount} ({outsource.dalamPct}%) · Luar:{' '}
                      {outsource.luarCount} ({outsource.luarPct}%)
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 8,
                      width: '100%',
                      borderRadius: 99,
                      backgroundColor: P.borderSoft,
                      flexDirection: 'row',
                      overflow: 'hidden',
                    }}
                  >
                    {outsource.dalamCount > 0 ? (
                      <View
                        style={{
                          flex: outsource.dalamCount,
                          height: 8,
                          backgroundColor: P.accent,
                        }}
                      />
                    ) : null}
                    {outsource.luarCount > 0 ? (
                      <View
                        style={{
                          flex: outsource.luarCount,
                          height: 8,
                          backgroundColor: '#D97706',
                        }}
                      />
                    ) : null}
                  </View>
                </View>

                {/* Status Transfer Pills (Per-Artist Split: Paid vs Unpaid) */}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: P.surplusBg,
                      borderWidth: 0.8,
                      borderColor: P.surplusBorder,
                      borderRadius: innerRad,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View>
                      <Text style={{ fontSize: 6.8, ...fh.nBold, color: P.surplusInk }}>
                        TRANSFER LUNAS (PAID)
                      </Text>
                      <Text style={{ fontSize: 9.2, ...fh.nBold, color: P.surplusInk, marginTop: 1 }}>
                        {formatEditorialIdrCompact(outsource.paidIdr)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.surplusInk }}>
                      {outsource.paidCount} slot
                    </Text>
                  </View>

                  <View
                    style={{
                      flex: 1,
                      backgroundColor: P.sandBg,
                      borderWidth: 0.8,
                      borderColor: P.border,
                      borderRadius: innerRad,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View>
                      <Text style={{ fontSize: 6.8, ...fh.nBold, color: P.sandInk }}>
                        BELUM TRANSFER (UNPAID)
                      </Text>
                      <Text style={{ fontSize: 9.2, ...fh.nBold, color: P.sandInk, marginTop: 1 }}>
                        {formatEditorialIdrCompact(outsource.unpaidIdr)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 7.5, ...fh.nBold, color: P.sandInk }}>
                      {outsource.unpaidCount} slot
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          </View>

          <SlideFooter
            studioName={data.studioName}
            fxRate={data.fxRate}
            coordinator={data.coordinator}
            P={P}
            fh={fh}
          />
        </View>
      </Page>

      {/* =================================================================== */}
      {/* SLIDES 4..N — 1 PAGE = 1 AKUN (ACCOUNT MONTHLY BREAKDOWN BENTO)     */}
      {/* =================================================================== */}
      {data.accountSpotlights.map((acc, idx) => (
        <AccountMonthlySpotlightSlide
          key={`macc-slide-${acc.accountId}-${idx}`}
          account={acc}
          accountIdx={idx}
          totalAccounts={data.accountSpotlights.length}
          slideNumber={firstAccountSlideNum + idx}
          totalSlides={totalSlides}
          data={data}
          preloadedAvatarMap={props.preloadedAvatarMap}
          P={P}
          ST={ST}
          fh={fh}
        />
      ))}

      {/* =================================================================== */}
      {/* PENULTIMATE SLIDE(S) — PERSONAL TEAM & EVALUASI BULANAN STUDIO      */}
      {/* =================================================================== */}
      {data.teamPages.map((pageMembers: StudioDeckTeamMember[], pageIdx) => {
        const topRow = pageMembers.slice(0, 3);
        const bottomRow = pageMembers.slice(3, 6);
        const midNotes = Math.ceil(data.studioNotes.length / 2);
        const leftNotes = data.studioNotes.slice(0, midNotes);
        const rightNotes = data.studioNotes.slice(midNotes);

        return (
          <Page
            key={`mteam-page-${pageIdx}`}
            size={[PAGE_W, PAGE_H]}
            wrap={false}
            style={{
              width: PAGE_W,
              height: PAGE_H,
              backgroundColor: P.canvasBg,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                width: PAGE_W,
                height: PAGE_H,
                paddingHorizontal: 26,
                paddingVertical: 18,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <SlideHeader
                title={`${data.studioName} · Personal Team & Evaluasi Bulanan`}
                subtitle="Susunan Tim Kerja aktif (Live HR Sync) beserta evaluasi & rencana strategis bulanan"
                badgeText={
                  data.teamPages.length > 1
                    ? `Tim ${pageIdx + 1}/${data.teamPages.length} · ${data.teamCount} Personil`
                    : `${data.teamCount} Personil`
                }
                slideNumber={firstTeamSlideNum + pageIdx}
                totalSlides={totalSlides}
                studioLogoUrl={data.studioLogoUrl}
                studioName={data.studioName}
                periodLabel={data.activeMonth}
                P={P}
                ST={ST}
                fh={fh}
              />

              {/* Top 3x2 Team Grid (272pt) */}
              <View
                style={{
                  height: 272,
                  flexDirection: 'column',
                  gap: 10,
                  overflow: 'hidden',
                }}
              >
                {pageMembers.length === 0 ? (
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: P.cardBg,
                      borderWidth: ST.borderWidthPt,
                      borderColor: P.border,
                      borderRadius: cardRad,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ fontSize: 9, ...fh.bReg, color: P.inkMicro }}>
                      Belum ada anggota tim aktif terdaftar di HR &amp; Database.
                    </Text>
                  </View>
                ) : (
                  [topRow, bottomRow].map((rowList, rowIdx) => (
                    <View
                      key={`mtrow-${rowIdx}`}
                      style={{ height: 131, flexDirection: 'row', gap: 10 }}
                    >
                      {[0, 1, 2].map((colIdx) => {
                        const member = rowList[colIdx];
                        if (!member) {
                          return (
                            <View key={`mempty-${rowIdx}-${colIdx}`} style={{ flex: 1 }} />
                          );
                        }
                        const roleStyle = getRoleBadgePalette(member.group, P);
                        const memberAvatar = resolveAvatarSrc(
                          member.avatarUrl,
                          props.preloadedAvatarMap
                        );
                        return (
                          <View
                            key={`mmem-${member.id}`}
                            style={{
                              flex: 1,
                              height: 131,
                              backgroundColor: P.cardBg,
                              borderWidth: ST.borderWidthPt,
                              borderColor: member.isPic
                                ? P.accentSurfaceBorder
                                : P.border,
                              borderRadius: cardRad,
                              padding: 13,
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              overflow: 'hidden',
                            }}
                          >
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                              }}
                            >
                              <AvatarBadge
                                avatarUrl={memberAvatar}
                                name={member.name}
                                size={38}
                                P={P}
                                fh={fh}
                              />
                              <View style={{ flex: 1, gap: 3 }}>
                                <Text style={{ fontSize: 10, ...fh.hBold, color: P.ink }}>
                                  {clampText(member.name, 26)}
                                </Text>
                                <View style={{ flexDirection: 'row' }}>
                                  <View
                                    style={{
                                      backgroundColor: roleStyle.bg,
                                      borderWidth: 0.7,
                                      borderColor: roleStyle.border,
                                      borderRadius: ST.pillRadiusPt,
                                      paddingHorizontal: 6.5,
                                      paddingVertical: 1.8,
                                    }}
                                  >
                                    <Text style={{ fontSize: 7, ...fh.nBold, color: roleStyle.fg }}>
                                      {clampText(member.role, 24)}
                                    </Text>
                                  </View>
                                </View>
                              </View>
                            </View>

                            <View
                              style={{
                                backgroundColor: P.porcelain,
                                borderWidth: 0.7,
                                borderColor: P.borderSoft,
                                borderRadius: innerRad,
                                paddingHorizontal: 8,
                                paddingVertical: 5,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 6.6,
                                  ...fh.nBold,
                                  color: P.inkMicro,
                                  textTransform: 'uppercase',
                                }}
                              >
                                Akun / Fokus Tugas
                              </Text>
                              <Text
                                style={{
                                  fontSize: 7.5,
                                  ...fh.bSemi,
                                  color: P.inkSecondary,
                                  marginTop: 1.5,
                                }}
                              >
                                {member.accountsHandled.length > 0
                                  ? clampText(member.accountsHandled.join(', '), 38)
                                  : member.isPic
                                    ? `Koordinasi & operasional ${data.studioName}`
                                    : `Dukungan produksi ${data.studioName}`}
                              </Text>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ))
                )}
              </View>

              {/* Bottom Card: Catatan & Evaluasi Bulanan (142pt) */}
              <View
                style={{
                  height: 142,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  padding: 13,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    paddingBottom: 6,
                    borderBottomWidth: 0.8,
                    borderBottomColor: P.borderSoft,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 8.5,
                      ...fh.nBold,
                      color: P.ink,
                      textTransform: 'uppercase',
                      letterSpacing: 0.6,
                    }}
                  >
                    Catatan &amp; Evaluasi Bulanan
                  </Text>
                  {data.monthlyGoal ? (
                    <View
                      style={{
                        backgroundColor: P.accentSurface,
                        borderRadius: ST.pillRadiusPt,
                        paddingHorizontal: 9,
                        paddingVertical: 2.5,
                        maxWidth: 520,
                      }}
                    >
                      <Text style={{ fontSize: 7.4, ...fh.bSemi, color: P.accentDeep }}>
                        Goal: {clampText(data.monthlyGoal, 78)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {data.studioNotes.length === 0 ? (
                  <View style={{ flex: 1, justifyContent: 'center' }}>
                    <Text style={{ fontSize: 8.2, ...fh.bReg, color: P.inkMicro }}>
                      Belum ada catatan evaluasi bulanan untuk {data.studioName} pada{' '}
                      {data.activeMonth}.
                    </Text>
                  </View>
                ) : (
                  <View
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      gap: 16,
                      paddingTop: 6,
                      overflow: 'hidden',
                    }}
                  >
                    {[leftNotes, rightNotes].map((col, cIdx) => (
                      <View
                        key={`mncol-${cIdx}`}
                        style={{ flex: 1, flexDirection: 'column', gap: 4 }}
                      >
                        {col.map((note, nIdx) => (
                          <Text
                            key={`msn-${cIdx}-${nIdx}`}
                            style={{
                              fontSize: 8,
                              ...fh.bReg,
                              color: P.inkSecondary,
                              lineHeight: 1.32,
                            }}
                          >
                            • {clampText(note, 92)}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </View>
                )}
              </View>

              <SlideFooter
                studioName={data.studioName}
                fxRate={data.fxRate}
                coordinator={data.coordinator}
                P={P}
                fh={fh}
              />
            </View>
          </Page>
        );
      })}

      {/* =================================================================== */}
      {/* FINAL SLIDE — EDITORIAL CLOSING (TERIMA KASIH)                      */}
      {/* =================================================================== */}
      <MonthlyCoverOrClosingSlide
        mode="closing"
        data={data}
        smoothGlowUri={smoothGlowUri}
        isMinimalOrLedger={isMinimalOrLedger}
        P={P}
        ST={ST}
        fh={fh}
      />
    </Document>
  );
}

function readSavedDeckPreferences(): {
  templateId?: string;
  fontMode?: string;
} {
  if (typeof window === 'undefined') return {};
  try {
    return {
      templateId:
        window.localStorage.getItem(REPORT_DECK_TEMPLATE_STORAGE_KEY) ??
        undefined,
      fontMode:
        window.localStorage.getItem(REPORT_DECK_FONT_STORAGE_KEY) ?? undefined,
    };
  } catch {
    return {};
  }
}

export async function generateStudioMonthlyReportPdfBlob(
  props: StudioMonthlyReportPdfProps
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

  const savedPrefs = readSavedDeckPreferences();
  const effectiveTemplateId = props.templateId ?? savedPrefs.templateId;
  const effectiveFontMode = props.fontMode ?? savedPrefs.fontMode;

  const resolveUrl = (raw?: string | null): string | undefined => {
    if (!raw || !raw.trim()) return undefined;
    const trimmed = raw.trim();
    if (
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('data:image/')
    ) {
      return trimmed;
    }
    if (trimmed.startsWith('/') && origin) {
      return `${origin}${trimmed}`;
    }
    return trimmed;
  };

  const rawStudioLogo = resolveUrl(props.studioLogoUrl);
  const rawBrandLogo = resolveUrl(
    props.brandLogoUrl ?? SANTER_BRAND_MARK_PNG_DATA_URI
  );

  const avatarUrls = new Set<string>();
  for (const m of props.hrMembers ?? []) {
    const u = resolveUrl(m.avatar_url ?? m.avatarUrl);
    if (u) avatarUrls.add(u);
  }
  for (const t of props.hrTalents ?? []) {
    const u = resolveUrl(t.avatar_url ?? t.avatarUrl);
    if (u) avatarUrls.add(u);
  }

  const [studioLogoUrl, brandLogoUrl, preloadedAvatarEntries] =
    await Promise.all([
      preloadImageForPdfRenderer(rawStudioLogo),
      preloadImageForPdfRenderer(rawBrandLogo),
      Promise.all(
        Array.from(avatarUrls).map(async (u) => {
          const converted = await preloadImageForPdfRenderer(u);
          return [u, converted] as const;
        })
      ),
    ]);

  const preloadedAvatarMap: Record<string, string> = {};
  for (const [origUrl, converted] of preloadedAvatarEntries) {
    if (converted) {
      preloadedAvatarMap[origUrl] = converted;
    }
  }

  const normalizedProps: StudioMonthlyReportPdfProps = {
    ...props,
    templateId: effectiveTemplateId,
    fontMode: effectiveFontMode,
    studioLogoUrl,
    brandLogoUrl,
    preloadedAvatarMap,
  };

  try {
    return await pdf(
      <StudioMonthlyReportPdfDocument
        {...normalizedProps}
        fontFamily={fontFamily}
      />
    ).toBlob();
  } catch {
    return await pdf(
      <StudioMonthlyReportPdfDocument
        {...normalizedProps}
        fontFamily="Helvetica"
      />
    ).toBlob();
  }
}
