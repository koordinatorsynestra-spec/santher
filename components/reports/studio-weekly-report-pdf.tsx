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
import type { KpiCategory, MonthKey, StudioId, WeekKey } from '@/lib/workspace-store';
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
  type ReportDeckWeekNumber,
} from '@/lib/monthly-deck-templates';
import {
  buildStudioAccountBreakdownDeckData,
  STUDIO_DECK_ORDER_STATUS_COLORS,
  type StudioAccountBreakdownDeckData,
  type StudioAccountSpotlightSlideData,
  type StudioDeckAccountInput,
  type StudioDeckDynamicKpiPage,
  type StudioDeckDynamicKpiPillarSlice,
  type StudioDeckHrMemberInput,
  type StudioDeckHrTalentInput,
  type StudioDeckKpiItemInput,
  type StudioDeckOrderEntryInput,
  type StudioDeckRenstraColumnInput,
  type StudioDeckRenstraPagePillarSlice,
  type StudioDeckRenstraSlidePage,
  type StudioDeckStudioProfileLike,
  type StudioDeckTeamMember,
} from '@/lib/studio-report-deck-data';
import {
  describeSvgArcPath,
  formatEditorialIdr,
  formatEditorialUsd,
  type WeeklyVisualInboxRow,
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

export interface StudioWeeklyKpiInput {
  category: KpiCategory | (string & {});
  title: string;
  targetMetric?: string;
  completed: boolean;
}

export interface StudioWeeklyReportPdfProps {
  studioId: StudioId | string;
  studioSlug?: string;
  studioName?: string;
  niche?: string;
  coordinator?: string;
  adminCoordinator?: string;
  studioProfiles?: Record<string, StudioDeckStudioProfileLike> | null;
  activePeriodKey?: string;
  activeMonth: MonthKey | string;
  activeWeek: WeekKey | ReportDeckWeekNumber | string;
  fxRate?: number;
  studioLogoUrl?: string;
  brandLogoUrl?: string;
  accounts: readonly StudioDeckAccountInput[];
  kpiItems?: readonly StudioWeeklyKpiInput[];
  monthlyGoal?: string;
  studioNotes?: readonly string[];
  renstraBoardColumns?: readonly StudioDeckRenstraColumnInput[];
  renstraActionPlan?: readonly string[];
  scopeLabel?: string;
  fontFamily?: MonthlyReportFontFamily;
  templateId?: MonthlyDeckTemplateId | string;
  fontMode?: MonthlyDeckFontMode | string;
  scopeMode?: 'studio' | 'account';
  focusedAccountId?: string;
  focusedAccountName?: string;
  focusedAccountPlatform?: string;
  orderEntries?: readonly StudioDeckOrderEntryInput[];
  inboxEntries?: readonly WeeklyVisualInboxRow[];
  hrMembers?: readonly StudioDeckHrMemberInput[];
  hrTalents?: readonly StudioDeckHrTalentInput[];
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio | null;
  fallbackByPeriodKey?: Readonly<Record<string, number>> | null;
  preloadedAvatarMap?: Readonly<Record<string, string>>;
}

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
// SHARED SLIDE CHROME (FIXED HEIGHT, ZERO OVERFLOW)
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
            <Text
              style={{
                fontSize: 14,
                ...fh.hBold,
                color: P.ink,
              }}
            >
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
                <Text
                  style={{
                    fontSize: 7.5,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  {badgeText}
                </Text>
              </View>
            ) : null}
          </View>
          <Text
            style={{
              fontSize: 8.2,
              ...fh.bReg,
              color: P.inkSecondary,
            }}
          >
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
        height: 24,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 6,
        paddingBottom: 2,
        borderTopWidth: 1,
        borderTopColor: P.border,
      }}
    >
      <Text style={{ fontSize: 7.5, ...fh.bReg, color: P.inkMicro }}>
        Santer Workspace · Studio Weekly Report · {studioName} · Koordinator: {coordinator}
      </Text>
      <Text style={{ fontSize: 7.5, ...fh.nReg, color: P.inkMicro }}>
        Kurs Referensi {formatEditorialIdr(fxRate)} / USD
      </Text>
    </View>
  );
}

// ============================================================================
// VECTOR CHARTS (PURE SVG, ZERO EXTERNAL FONT WEIGHT ISSUES)
// ============================================================================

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
  const svgH = Math.max(90, height - 18);
  const plotTop = 18;
  const plotBottom = svgH - 4;
  const plotH = Math.max(40, plotBottom - plotTop);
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
// EDITORIAL COVER & CLOSING SLIDE (1:1 PARITY WITH GENERAL REPORT DOWNLOAD)
// ============================================================================

function EditorialCoverOrClosingSlide({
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
  const isAccountScope = data.scopeMode === 'account';
  const singleAcc = isAccountScope ? data.accountSpotlights[0] : undefined;
  const footerLeft = isAccountScope && singleAcc
    ? `PIC: ${singleAcc.picName} · ${singleAcc.platform}`
    : `Koordinator: ${data.coordinator}`;
  const footerRight = isAccountScope
    ? `${data.studioName} · ${data.activeMonth}`
    : `${data.accountCount} Akun · ${data.teamCount} Personil`;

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
      {/* Silky-smooth feathered top-right radial glow */}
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
            {mode === 'cover' ? 'STUDIO WEEKLY REPORT' : 'SANTER WORKSPACE'}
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
            {mode === 'cover' ? 'Weekly' : 'Terima'}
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
              ? data.periodSubtitle
              : `${data.studioName} · ${data.periodSubtitle}`}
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
            {footerLeft}
          </Text>
          <Text style={{ fontSize: 9.5, ...fh.nBold, color: '#141218' }}>
            {footerRight}
          </Text>
        </View>
      </View>
    </Page>
  );
}

// ============================================================================
// SLIDES 4..N: 1 AKUN = 2 PAGES (1/2 OVERVIEW & L7D, 2/2 RENSTRA 4 PILAR)
// ============================================================================

function AccountSlideHeader({
  account,
  accountIdx,
  totalAccounts,
  pageTag,
  slideNumber,
  totalSlides,
  data,
  picAvatar,
  P,
  ST,
  fh,
}: {
  account: StudioAccountSpotlightSlideData;
  accountIdx: number;
  totalAccounts: number;
  pageTag: string;
  slideNumber: number;
  totalSlides: number;
  data: StudioAccountBreakdownDeckData;
  picAvatar?: string;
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
            {data.activeMonth} · {data.selectedWeekLabel}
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
            {`Akun ${accountIdx + 1}/${totalAccounts} · ${pageTag}`}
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
            {`${slideNumber}/${totalSlides}`}
          </Text>
        </View>
      </View>
    </View>
  );
}

function Last7DaysDetailTile({
  title,
  sourceHint,
  summaryText,
  subSummaryText,
  items,
  emptyLabel,
  P,
  innerRad,
  fh,
}: {
  title: string;
  sourceHint: string;
  summaryText: string;
  subSummaryText?: string;
  items: ReadonlyArray<{ label: string; count: number; isOthers?: boolean }>;
  emptyLabel: string;
  P: MonthlyDeckPalette;
  innerRad: number;
  fh: PdfFontHelpers;
}) {
  return (
    <View
      style={{
        flex: 1,
        height: 106,
        backgroundColor: P.porcelain,
        borderWidth: 0.8,
        borderColor: P.border,
        borderRadius: innerRad,
        paddingHorizontal: 9,
        paddingVertical: 7,
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          paddingBottom: 4,
          marginBottom: 4,
          borderBottomWidth: 0.6,
          borderBottomColor: P.borderSoft,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 4,
          }}
        >
          <Text
            style={{
              fontSize: 7,
              ...fh.nBold,
              color: P.inkMicro,
              textTransform: 'uppercase',
              letterSpacing: 0.4,
            }}
          >
            {title}
          </Text>
          <Text style={{ fontSize: 9.8, ...fh.nBold, color: P.ink }}>
            {clampText(summaryText, 20)}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 1,
          }}
        >
          <Text style={{ fontSize: 6.2, ...fh.bReg, color: P.inkMicro }}>
            {sourceHint}
          </Text>
          {subSummaryText ? (
            <Text style={{ fontSize: 6.5, ...fh.nBold, color: P.accentDeep }}>
              {clampText(subSummaryText, 26)}
            </Text>
          ) : null}
        </View>
      </View>

      {items.length === 0 ? (
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 7, ...fh.bReg, color: P.inkMicro }}>
            {emptyLabel}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'column', gap: 2.6, overflow: 'hidden' }}>
          {items.slice(0, 4).map((item, idx) =>
            item.isOthers ? (
              <Text
                key={`${title}-item-${idx}`}
                style={{
                  fontSize: 6.8,
                  ...fh.nBold,
                  color: P.accentDeep,
                }}
              >
                {item.label}
              </Text>
            ) : (
              <View
                key={`${title}-item-${idx}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <Text
                  style={{
                    fontSize: 7.2,
                    ...fh.bReg,
                    color: P.inkSecondary,
                    flex: 1,
                  }}
                >
                  {`• ${clampText(item.label, 30)}`}
                </Text>
                <Text
                  style={{
                    fontSize: 7.3,
                    ...fh.nBold,
                    color: P.accentDeep,
                  }}
                >
                  {item.count}×
                </Text>
              </View>
            )
          )}
        </View>
      )}
    </View>
  );
}

function AccountSpotlightOverviewSlide({
  account,
  accountIdx,
  totalAccounts,
  pageTag,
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
  pageTag: string;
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

  const weekPills: Array<{ label: string; wk: 1 | 2 | 3 | 4; usd: number }> = [
    { label: 'W1', wk: 1, usd: account.financial.w1 },
    { label: 'W2', wk: 2, usd: account.financial.w2 },
    { label: 'W3', wk: 3, usd: account.financial.w3 },
    { label: 'W4', wk: 4, usd: account.financial.w4 },
  ];

  const completedSubLine =
    account.last7Days.completedTipUsd > 0
      ? `Earn ${formatEditorialUsd(account.last7Days.completedEarnUsd)} · Tip ${formatEditorialUsd(account.last7Days.completedTipUsd)}`
      : `Earn ${formatEditorialUsd(account.last7Days.completedEarnUsd)}`;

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
          paddingTop: 16,
          paddingBottom: 22,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <AccountSlideHeader
          account={account}
          accountIdx={accountIdx}
          totalAccounts={totalAccounts}
          pageTag={pageTag}
          slideNumber={slideNumber}
          totalSlides={totalSlides}
          data={data}
          picAvatar={picAvatar}
          P={P}
          ST={ST}
          fh={fh}
        />

        {/* Main 2-Column Bento (416pt) */}
        <View
          style={{
            height: 416,
            flexDirection: 'row',
            gap: 12,
            overflow: 'hidden',
          }}
        >
          {/* LEFT COLUMN (37%): Activity Orders + Active Order Products + Earn Real & Potensi Pendapatan */}
          <View
            style={{
              width: '37%',
              height: 416,
              flexDirection: 'column',
              gap: 10,
              overflow: 'hidden',
            }}
          >
            {/* Card 1: Activity Orders Detail (154pt) */}
            <View
              style={{
                height: 154,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 11,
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
                  Activity Orders Detail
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
                  size={102}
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

            {/* Card 2: Active Order (Per Produk) (154pt) */}
            <View
              style={{
                height: 154,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                padding: 11,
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
                      key={`prod-${idx}-${item.label}`}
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
                      <Text
                        style={{
                          fontSize: 8,
                          ...fh.nBold,
                          color: P.accentDeep,
                        }}
                      >
                        {item.count} ×
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Card 3: 2-Up Value Strip (88pt) */}
            <View
              style={{
                height: 88,
                flexDirection: 'row',
                gap: 8,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flex: 1,
                  backgroundColor: P.equityHighlightBg,
                  borderRadius: cardRad,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 6.8,
                    ...fh.nBold,
                    color: P.equityHighlightSub,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                  }}
                >
                  {`Earn Real (${data.selectedWeekLabel})`}
                </Text>
                <Text
                  style={{
                    fontSize: 14.5,
                    ...fh.nBold,
                    color: P.equityHighlightInk,
                  }}
                >
                  {formatEditorialUsd(account.financial.activeWeekUsd)}
                </Text>
                <Text
                  style={{
                    fontSize: 7,
                    ...fh.nReg,
                    color: P.equityHighlightSub,
                  }}
                >
                  MTD {formatEditorialUsd(account.financial.realEarnUsd)}
                </Text>
              </View>

              <View
                style={{
                  flex: 1,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: 6.5,
                    ...fh.nBold,
                    color: P.inkMicro,
                    textTransform: 'uppercase',
                    letterSpacing: 0.4,
                  }}
                >
                  Potensi Pendapatan ($)
                </Text>
                <Text style={{ fontSize: 14.5, ...fh.nBold, color: P.ink }}>
                  {formatEditorialUsd(account.financial.potentialQueueUsd)}
                </Text>
                <View style={{ flexDirection: 'column', gap: 1 }}>
                  <Text style={{ fontSize: 6.5, ...fh.nBold, color: P.accentDeep }}>
                    {`${account.financial.potentialSourceLabel}${
                      account.financial.potentialItemCount > 0
                        ? ` · ${account.financial.potentialItemCount} order`
                        : ''
                    }`}
                  </Text>
                  <Text style={{ fontSize: 6.5, ...fh.nReg, color: P.inkSecondary }}>
                    ≈ {formatEditorialIdr(account.financial.potentialQueueIdr)}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {/* RIGHT COLUMN (63%): Top Last 7 Days Activity (4 itemized boxes) + Bottom Catatan Admin */}
          <View
            style={{
              flex: 1,
              height: 416,
              flexDirection: 'column',
              gap: 10,
              overflow: 'hidden',
            }}
          >
            {/* Top Card: Last 7 Days Activity (272pt) */}
            <View
              style={{
                height: 272,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              {/* Header + Week Scope Pill + Inline W1..W4 Pills */}
              <View
                style={{
                  height: 20,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  marginBottom: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 8.4,
                      ...fh.nBold,
                      color: P.ink,
                      textTransform: 'uppercase',
                      letterSpacing: 0.6,
                    }}
                  >
                    Last 7 Days Activity
                  </Text>
                  <View
                    style={{
                      backgroundColor: P.accentSurface,
                      borderRadius: ST.pillRadiusPt,
                      paddingHorizontal: 6.5,
                      paddingVertical: 1.5,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 6.8,
                        ...fh.nBold,
                        color: P.accentDeep,
                      }}
                    >
                      {data.selectedWeekLabel}
                    </Text>
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {weekPills.map((wp) => {
                    const isAct = wp.wk === data.selectedWeek;
                    return (
                      <View
                        key={wp.label}
                        style={{
                          backgroundColor: isAct ? P.accent : P.subtleSurface,
                          borderRadius: ST.pillRadiusPt,
                          paddingHorizontal: 6,
                          paddingVertical: 1.8,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 6.8,
                            ...fh.nBold,
                            color: isAct ? '#FFFFFF' : P.inkSecondary,
                          }}
                        >
                          {wp.label}: {formatEditorialUsd(wp.usd)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* 2x2 Itemized Last 7 Days Boxes */}
              <View style={{ flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
                <View style={{ height: 106, flexDirection: 'row', gap: 8 }}>
                  <Last7DaysDetailTile
                    title="New Chat"
                    sourceHint="Inbox excl. Partial"
                    summaryText={String(account.last7Days.newChatCount)}
                    items={account.last7Days.newChatItems}
                    emptyLabel="Belum ada chat baru"
                    P={P}
                    innerRad={innerRad}
                    fh={fh}
                  />
                  <Last7DaysDetailTile
                    title="New Order"
                    sourceHint="Status Place Order"
                    summaryText={String(account.last7Days.newOrderCount)}
                    items={account.last7Days.newOrderItems}
                    emptyLabel="Belum ada place order"
                    P={P}
                    innerRad={innerRad}
                    fh={fh}
                  />
                </View>
                <View style={{ height: 106, flexDirection: 'row', gap: 8 }}>
                  <Last7DaysDetailTile
                    title="New Payment"
                    sourceHint="Status Partial"
                    summaryText={
                      account.last7Days.newPaymentTotalUsd > 0
                        ? `${account.last7Days.newPaymentCount} · ${formatEditorialUsd(account.last7Days.newPaymentTotalUsd)}`
                        : String(account.last7Days.newPaymentCount)
                    }
                    items={account.last7Days.newPaymentItems}
                    emptyLabel="Belum ada DP / Partial"
                    P={P}
                    innerRad={innerRad}
                    fh={fh}
                  />
                  <Last7DaysDetailTile
                    title="Completed"
                    sourceHint="Order Done"
                    summaryText={`${account.last7Days.completedCount} order`}
                    subSummaryText={completedSubLine}
                    items={account.last7Days.completedItems}
                    emptyLabel="Belum ada order selesai"
                    P={P}
                    innerRad={innerRad}
                    fh={fh}
                  />
                </View>
              </View>
            </View>

            {/* Bottom Card: Catatan Admin (134pt) */}
            <View
              style={{
                height: 134,
                backgroundColor: P.cardBg,
                borderWidth: ST.borderWidthPt,
                borderColor: P.border,
                borderRadius: cardRad,
                paddingHorizontal: 12,
                paddingVertical: 9,
                flexDirection: 'column',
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
                    fontSize: 8,
                    ...fh.nBold,
                    color: P.accentDeep,
                    textTransform: 'uppercase',
                    letterSpacing: 0.6,
                  }}
                >
                  {`Catatan Admin (${data.selectedWeekLabel})`}
                </Text>
                {account.last7Days.adminNotes.length > 0 ? (
                  <Text style={{ fontSize: 6.8, ...fh.nReg, color: P.inkMicro }}>
                    {account.last7Days.adminNotes.length} catatan
                  </Text>
                ) : null}
              </View>

              <View style={{ flex: 1, overflow: 'hidden' }}>
                {account.last7Days.adminNotes.length === 0 ? (
                  <View
                    style={{
                      flex: 1,
                      backgroundColor: P.subtleSurface,
                      borderRadius: innerRad,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ fontSize: 7.8, ...fh.bReg, color: P.inkMicro }}>
                      Belum ada catatan admin minggu ini untuk akun {account.accountName}.
                    </Text>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'column', gap: 3.5 }}>
                    {account.last7Days.adminNotes.slice(0, 5).map((line, idx) => (
                      <Text
                        key={`note-${idx}`}
                        style={{
                          fontSize: 7.7,
                          ...fh.bReg,
                          color: P.inkSecondary,
                          lineHeight: 1.32,
                        }}
                      >
                        {`• ${clampText(line, 130)}`}
                      </Text>
                    ))}
                  </View>
                )}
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

function renderDynamicKpiPillarCard(
  pillar: StudioDeckDynamicKpiPillarSlice,
  key: string,
  P: MonthlyDeckPalette,
  ST: MonthlyDeckStyleTokens,
  innerRad: number,
  fh: PdfFontHelpers,
  isCompactFont = false
) {
  return (
    <View
      key={key}
      style={{
        flex: 1,
        backgroundColor: P.porcelain,
        borderWidth: 0.8,
        borderColor: P.border,
        borderRadius: innerRad,
        paddingHorizontal: 11,
        paddingVertical: 9,
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: 5,
          marginBottom: 6,
          borderBottomWidth: 0.7,
          borderBottomColor: P.borderSoft,
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            fontSize: 8.4,
            ...fh.nBold,
            color: P.accentDeep,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
          }}
        >
          {pillar.isContinuation ? `${pillar.title} (lanjutan)` : pillar.title}
        </Text>
        <View
          style={{
            backgroundColor: P.subtleSurface,
            borderRadius: ST.pillRadiusPt,
            paddingHorizontal: 7,
            paddingVertical: 1.5,
          }}
        >
          <Text
            style={{
              fontSize: 7,
              ...fh.nBold,
              color: P.inkSecondary,
            }}
          >
            {`${pillar.doneCount}/${pillar.totalCount} Tercapai`}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'column', gap: 3.5 }}>
        {pillar.items.map((item, kIdx) => {
          const fullLabel = item.targetMetric
            ? `${item.text} (${item.targetMetric})`
            : item.text;
          return (
            <View
              key={`${pillar.pillarId}-k-${kIdx}`}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 5,
              }}
            >
              <Text
                style={{
                  fontSize: isCompactFont ? 7.5 : 8,
                  ...fh.nBold,
                  color: item.done ? P.surplusInk : P.inkMicro,
                  lineHeight: 1.26,
                }}
              >
                {item.done ? '✓' : '○'}
              </Text>
              <Text
                style={{
                  fontSize: isCompactFont ? 7.5 : 8,
                  ...fh.bReg,
                  color: item.done ? P.ink : P.inkSecondary,
                  lineHeight: 1.26,
                  flex: 1,
                }}
              >
                {fullLabel}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function AccountSpotlightKpiSlide({
  account,
  accountIdx,
  totalAccounts,
  kpiPage,
  pageTag,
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
  kpiPage: StudioDeckDynamicKpiPage;
  pageTag: string;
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
  const pillarCount = account.kpiPillarList.length;
  const headingLabel =
    pillarCount > 0
      ? `Renstra / KPI Akun (${pillarCount} Pilar)`
      : 'Renstra / KPI Akun';
  const isTwoByTwo = kpiPage.layoutCols === 2 && kpiPage.pillars.length > 2;
  const isCompactFont = kpiPage.layoutCols === 4;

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
          paddingTop: 16,
          paddingBottom: 22,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <AccountSlideHeader
          account={account}
          accountIdx={accountIdx}
          totalAccounts={totalAccounts}
          pageTag={pageTag}
          slideNumber={slideNumber}
          totalSlides={totalSlides}
          data={data}
          picAvatar={picAvatar}
          P={P}
          ST={ST}
          fh={fh}
        />

        {/* Full-Page Dynamic Renstra / KPI Akun Container (416pt) */}
        <View
          style={{
            height: 416,
            backgroundColor: P.cardBg,
            borderWidth: ST.borderWidthPt,
            borderColor: P.border,
            borderRadius: cardRad,
            padding: 13,
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: 24,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 9,
              flexShrink: 0,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text
                style={{
                  fontSize: 9.5,
                  ...fh.nBold,
                  color: P.ink,
                  textTransform: 'uppercase',
                  letterSpacing: 0.6,
                }}
              >
                {headingLabel}
              </Text>
              <Text style={{ fontSize: 7.5, ...fh.bReg, color: P.inkMicro }}>
                {kpiPage.totalKpiPages > 1
                  ? `Target & progres KPI ${account.accountName} (${data.activeMonth} · Bagian ${kpiPage.pageIndex + 1}/${kpiPage.totalKpiPages})`
                  : `Target & progres KPI ${account.accountName} (${data.activeMonth})`}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: P.surplusBg,
                borderWidth: 0.8,
                borderColor: P.surplusBorder,
                borderRadius: ST.pillRadiusPt,
                paddingHorizontal: 9,
                paddingVertical: 2.5,
              }}
            >
              <Text style={{ fontSize: 7.8, ...fh.nBold, color: P.surplusInk }}>
                {`${account.doneKpiCount}/${account.totalKpiCount} Tercapai`}
              </Text>
            </View>
          </View>

          {kpiPage.pillars.length === 0 ? (
            <View
              style={{
                flex: 1,
                backgroundColor: P.porcelain,
                borderWidth: 0.8,
                borderColor: P.border,
                borderRadius: innerRad,
                alignItems: 'center',
                justifyContent: 'center',
                padding: 20,
              }}
            >
              <Text style={{ fontSize: 9, ...fh.bSemi, color: P.inkSecondary }}>
                Belum ada KPI terdaftar untuk akun {account.accountName} pada periode {data.activeMonth}.
              </Text>
            </View>
          ) : isTwoByTwo ? (
            <View
              style={{
                height: 356,
                flexDirection: 'column',
                gap: 10,
                overflow: 'hidden',
              }}
            >
              {[kpiPage.pillars.slice(0, 2), kpiPage.pillars.slice(2, 4)].map(
                (pair, rIdx) => (
                  <View
                    key={`kpi-row-${rIdx}`}
                    style={{ flex: 1, flexDirection: 'row', gap: 10 }}
                  >
                    {pair.map((pSlice, cIdx) =>
                      renderDynamicKpiPillarCard(
                        pSlice,
                        `${pSlice.pillarId}-${rIdx}-${cIdx}`,
                        P,
                        ST,
                        innerRad,
                        fh,
                        false
                      )
                    )}
                  </View>
                )
              )}
            </View>
          ) : (
            <View
              style={{
                height: 356,
                flexDirection: 'row',
                gap: 10,
                overflow: 'hidden',
              }}
            >
              {kpiPage.pillars.map((pSlice, cIdx) =>
                renderDynamicKpiPillarCard(
                  pSlice,
                  `${pSlice.pillarId}-${cIdx}`,
                  P,
                  ST,
                  innerRad,
                  fh,
                  isCompactFont
                )
              )}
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
}

function renderRenstraPillarCard(
  pillar: StudioDeckRenstraPagePillarSlice,
  key: string,
  P: MonthlyDeckPalette,
  ST: MonthlyDeckStyleTokens,
  innerRad: number,
  fh: PdfFontHelpers,
  density: 'normal' | 'dense' = 'normal',
  cols: 1 | 2 | 3 | 4 = 2
) {
  const isDense = density === 'dense' || cols >= 3;
  return (
    <View
      key={key}
      style={{
        flex: 1,
        backgroundColor: P.porcelain,
        borderWidth: 0.8,
        borderColor: P.border,
        borderRadius: innerRad,
        paddingHorizontal: isDense ? 7 : 8.5,
        paddingVertical: isDense ? 5 : 6.5,
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: 3,
          marginBottom: 4.5,
          borderBottomWidth: 0.7,
          borderBottomColor: P.borderSoft,
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            fontSize: isDense ? 7.8 : 8.2,
            ...fh.nBold,
            color: P.accentDeep,
            textTransform: 'uppercase',
            letterSpacing: 0.45,
          }}
        >
          {pillar.isContinuation ? `${pillar.title} (lanjutan)` : pillar.title}
        </Text>
        <View
          style={{
            backgroundColor: P.subtleSurface,
            borderRadius: ST.pillRadiusPt,
            paddingHorizontal: 6,
            paddingVertical: 1,
          }}
        >
          <Text style={{ fontSize: 6.5, ...fh.nBold, color: P.inkSecondary }}>
            {`${pillar.totalCount} Item`}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'column', gap: isDense ? 2.5 : 3.5 }}>
        {pillar.items.map((item, idx) => (
          <View
            key={`${pillar.pillarId}-${item.id}-${idx}`}
            style={{
              backgroundColor: P.cardBg,
              borderWidth: 0.6,
              borderColor: P.borderSoft,
              borderRadius: Math.max(3, innerRad - 2),
              paddingHorizontal: isDense ? 5.5 : 6.5,
              paddingVertical: isDense ? 3 : 4,
              gap: 1.5,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 4,
              }}
            >
              <Text
                style={{
                  fontSize: isDense ? 6.9 : 7.5,
                  ...fh.bBold,
                  color: P.ink,
                  lineHeight: 1.18,
                  flex: 1,
                }}
              >
                {item.title}
              </Text>
              {item.label ? (
                <View
                  style={{
                    backgroundColor: P.accentSurface,
                    borderRadius: ST.pillRadiusPt,
                    paddingHorizontal: 4.5,
                    paddingVertical: 1,
                    flexShrink: 0,
                  }}
                >
                  <Text
                    style={{
                      fontSize: isDense ? 5.6 : 6,
                      ...fh.nBold,
                      color: P.accentDeep,
                    }}
                  >
                    {item.label}
                  </Text>
                </View>
              ) : null}
            </View>
            {item.description &&
            item.description !== 'Inisiatif siap dieksekusi oleh PIC terkait.' ? (
              <Text
                style={{
                  fontSize: isDense ? 6.4 : 7,
                  ...fh.bReg,
                  color: P.inkSecondary,
                  lineHeight: 1.18,
                }}
              >
                {item.description}
              </Text>
            ) : null}
            {item.pic || item.dueDate ? (
              <Text
                style={{
                  fontSize: isDense ? 5.9 : 6.3,
                  ...fh.nReg,
                  color: P.inkMicro,
                }}
              >
                {[
                  item.pic ? `PIC: ${item.pic}` : '',
                  item.dueDate ? `Target: ${item.dueDate}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

function StudioRenstraSlide({
  renstraPage,
  slideNumber,
  totalSlides,
  data,
  P,
  ST,
  fh,
}: {
  renstraPage: StudioDeckRenstraSlidePage;
  slideNumber: number;
  totalSlides: number;
  data: StudioAccountBreakdownDeckData;
  P: MonthlyDeckPalette;
  ST: MonthlyDeckStyleTokens;
  fh: PdfFontHelpers;
}) {
  const cardRad = ST.cardRadiusPt;
  const innerRad = ST.innerRadiusPt;
  const density = renstraPage.density ?? 'normal';
  const isTwoByTwo =
    renstraPage.layoutCols === 2 && renstraPage.pillars.length > 2;
  const badgeParts = [
    renstraPage.totalPages > 1
      ? `Hal ${renstraPage.pageIndex + 1}/${renstraPage.totalPages}`
      : '1/1',
    `${data.studioRenstra.totalItems} Inisiatif`,
  ].filter(Boolean);

  const actionMid = Math.ceil(renstraPage.actionPlan.length / 2);
  const leftActionPlan = renstraPage.actionPlan.slice(0, actionMid);
  const rightActionPlan = renstraPage.actionPlan.slice(actionMid);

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
          paddingTop: 16,
          paddingBottom: 22,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <SlideHeader
          title={`Renstra Studio · ${data.studioName}`}
          subtitle="Arah strategis, pilar eksekusi, dan rencana aksi studio"
          badgeText={badgeParts.join(' · ')}
          slideNumber={slideNumber}
          totalSlides={totalSlides}
          studioLogoUrl={data.studioLogoUrl}
          studioName={data.studioName}
          periodLabel={`${data.activeMonth} · ${data.selectedWeekLabel}`}
          P={P}
          ST={ST}
          fh={fh}
        />

        {/* Body (416pt) */}
        <View
          style={{
            height: 416,
            flexDirection: 'column',
            gap: 7,
            overflow: 'hidden',
          }}
        >
          {renstraPage.showGoalBanner && data.studioRenstra.monthlyGoal ? (
            <View
              style={{
                backgroundColor: P.accentSurface,
                borderWidth: 1,
                borderColor: P.accentSurfaceBorder,
                borderRadius: cardRad,
                paddingHorizontal: 11,
                paddingVertical: 6.5,
                flexShrink: 0,
              }}
            >
              <Text
                style={{
                  fontSize: 6.6,
                  ...fh.nBold,
                  color: P.accentDeep,
                  textTransform: 'uppercase',
                  letterSpacing: 0.55,
                  marginBottom: 1.5,
                }}
              >
                Studio Strategic Goal / Arah Strategis
              </Text>
              <Text
                style={{
                  fontSize: 8.3,
                  ...fh.bBold,
                  color: P.ink,
                  lineHeight: 1.24,
                }}
              >
                {data.studioRenstra.monthlyGoal}
              </Text>
            </View>
          ) : null}

          <View
            style={{
              flex: 1,
              backgroundColor: P.cardBg,
              borderWidth: ST.borderWidthPt,
              borderColor: P.border,
              borderRadius: cardRad,
              padding: 10,
              flexDirection: 'column',
              gap: 7,
              overflow: 'hidden',
            }}
          >
            {renstraPage.pillars.length === 0 ? (
              renstraPage.actionPlan.length === 0 ? (
                <View
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: 8.5, ...fh.bReg, color: P.inkMicro }}>
                    Belum ada inisiatif pilar Renstra pada periode {data.activeMonth}.
                  </Text>
                </View>
              ) : null
            ) : isTwoByTwo ? (
              <View style={{ flex: 1, flexDirection: 'column', gap: 8 }}>
                {[
                  renstraPage.pillars.slice(0, 2),
                  renstraPage.pillars.slice(2, 4),
                ].map((pair, rIdx) => (
                  <View
                    key={`ren-row-${rIdx}`}
                    style={{ flex: 1, flexDirection: 'row', gap: 8 }}
                  >
                    {pair.map((pSlice, cIdx) =>
                      renderRenstraPillarCard(
                        pSlice,
                        `${pSlice.pillarId}-${rIdx}-${cIdx}`,
                        P,
                        ST,
                        innerRad,
                        fh,
                        density,
                        2
                      )
                    )}
                  </View>
                ))}
              </View>
            ) : (
              <View style={{ flex: 1, flexDirection: 'row', gap: 8 }}>
                {renstraPage.pillars.map((pSlice, cIdx) =>
                  renderRenstraPillarCard(
                    pSlice,
                    `${pSlice.pillarId}-${cIdx}`,
                    P,
                    ST,
                    innerRad,
                    fh,
                    density,
                    renstraPage.layoutCols
                  )
                )}
              </View>
            )}

            {renstraPage.actionPlan.length > 0 ? (
              <View
                style={{
                  backgroundColor: P.porcelain,
                  borderWidth: 0.7,
                  borderColor: P.borderSoft,
                  borderRadius: innerRad,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 6.8,
                    ...fh.nBold,
                    color: P.accentDeep,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                    marginBottom: 3,
                  }}
                >
                  Action Plan
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: 14,
                  }}
                >
                  {[leftActionPlan, rightActionPlan]
                    .filter((col) => col.length > 0)
                    .map((col, colIdx) => (
                      <View
                        key={`ren-act-col-${colIdx}`}
                        style={{
                          flex: 1,
                          flexDirection: 'column',
                          gap: 2,
                        }}
                      >
                        {col.map((act, aIdx) => (
                          <Text
                            key={`ren-act-${colIdx}-${aIdx}`}
                            style={{
                              fontSize: 7.1,
                              ...fh.bReg,
                              color: P.inkSecondary,
                              lineHeight: 1.2,
                            }}
                          >
                            • {act}
                          </Text>
                        ))}
                      </View>
                    ))}
                </View>
              </View>
            ) : null}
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

export function StudioWeeklyReportPdfDocument(
  props: StudioWeeklyReportPdfProps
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

  const inferredScope: 'studio' | 'account' =
    props.scopeMode ??
    (props.focusedAccountId ? 'account' : 'studio');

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
    selectedWeek: props.activeWeek,
    scopeAccountId: inferredScope === 'account' ? props.focusedAccountId : null,
    scopeMode: inferredScope,
    fxRate: props.fxRate,
    studioLogoUrl: props.studioLogoUrl,
    brandLogoUrl: props.brandLogoUrl,
    accounts: props.accounts,
    orderEntries: props.orderEntries,
    inboxEntries: props.inboxEntries,
    aggregationScope: 'week',
    kpiItems: props.kpiItems as readonly StudioDeckKpiItemInput[] | undefined,
    hrMembers: props.hrMembers,
    hrTalents: props.hrTalents,
    liveRevenueByPeriodAndStudio: props.liveRevenueByPeriodAndStudio,
    fallbackByPeriodKey: props.fallbackByPeriodKey,
    monthlyGoal: props.monthlyGoal,
    studioNotes: props.studioNotes,
    renstraBoardColumns: props.renstraBoardColumns,
    renstraActionPlan: props.renstraActionPlan,
    templateId: template.id,
    fontMode,
    pagesPerAccount: 2,
  });

  const totalSlides = data.totalSlides;
  const isStudioScope = data.scopeMode === 'studio';
  const cardRad = ST.cardRadiusPt;
  const innerRad = ST.innerRadiusPt;

  const matrixRowHeight =
    data.omsetMatrixDisplayRows.length >= 9
      ? 20
      : data.omsetMatrixDisplayRows.length >= 7
        ? 23
        : 26;

  // Slide 3 status segments
  const statusTotal = Math.max(1, data.totals.totalOrderCount);
  const statusBars = [
    {
      label: 'Done',
      count: data.totals.doneCount,
      pct: Math.round((data.totals.doneCount / statusTotal) * 100),
      color: STUDIO_DECK_ORDER_STATUS_COLORS.delivered,
    },
    {
      label: 'WIP',
      count: data.totals.inProgressCount,
      pct: Math.round((data.totals.inProgressCount / statusTotal) * 100),
      color: P.accent,
    },
    {
      label: 'Revisi',
      count: data.totals.inRevisionCount,
      pct: Math.round((data.totals.inRevisionCount / statusTotal) * 100),
      color: STUDIO_DECK_ORDER_STATUS_COLORS.inRevision,
    },
    {
      label: 'Waitlist',
      count: data.totals.waitlistCount,
      pct: Math.round((data.totals.waitlistCount / statusTotal) * 100),
      color: STUDIO_DECK_ORDER_STATUS_COLORS.waitlist,
    },
  ];

  // Slide 3 PIC top 6 + Lainnya
  const maxPicRows = 6;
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

  // Slide numbering offsets (Cover -> [Slide2, Slide3, Studio Renstra] -> Accounts -> Team -> Closing)
  const studioRenstraPages = isStudioScope ? data.studioRenstra.pages : [];
  let slideCursor = isStudioScope ? 4 : 2;
  const firstRenstraSlideNum = slideCursor;
  slideCursor += studioRenstraPages.length;
  const accountSlideStarts: number[] = [];
  for (const acc of data.accountSpotlights) {
    accountSlideStarts.push(slideCursor);
    slideCursor += 1 + Math.max(1, acc.kpiPages.length);
  }
  const firstTeamSlideNum = slideCursor;

  return (
    <Document
      title={`Weekly Report — ${data.studioName} — ${data.periodSubtitle}`}
      author="Santer Workspace"
      subject={`Studio Weekly Report ${data.studioName} (${data.periodSubtitle})`}
    >
      {/* =================================================================== */}
      {/* SLIDE 1 — EDITORIAL COVER                                           */}
      {/* =================================================================== */}
      <EditorialCoverOrClosingSlide
        mode="cover"
        data={data}
        smoothGlowUri={smoothGlowUri}
        isMinimalOrLedger={isMinimalOrLedger}
        P={P}
        ST={ST}
        fh={fh}
      />

      {/* =================================================================== */}
      {/* SLIDE 2 — PROGRESS OMSET & MRG STUDIO (STUDIO SCOPE ONLY)           */}
      {/* =================================================================== */}
      {isStudioScope ? (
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
              paddingTop: 16,
              paddingBottom: 22,
              flexDirection: 'column',
              justifyContent: 'space-between',
              overflow: 'hidden',
            }}
          >
            <SlideHeader
              title={`${data.studioName} · Progress Omset & MRG`}
              subtitle={`${data.niche} · Kontributor utama: ${data.topContributorLabel}`}
              badgeText={`${data.accountCount} Akun`}
              slideNumber={2}
              totalSlides={totalSlides}
              studioLogoUrl={data.studioLogoUrl}
              studioName={data.studioName}
              periodLabel={`${data.activeMonth} · ${data.selectedWeekLabel}`}
              P={P}
              ST={ST}
              fh={fh}
            />

            {/* Top 4 Compact KPI Pills (64pt) */}
            <View style={{ height: 64, flexDirection: 'row', gap: 10 }}>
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
                  Total Omzet ({data.activeMonth})
                </Text>
                <Text
                  style={{
                    fontSize: 17,
                    ...fh.nBold,
                    color: P.equityHighlightInk,
                  }}
                >
                  {formatEditorialUsd(data.totals.totalUsd)}
                </Text>
                <Text
                  style={{
                    fontSize: 7.4,
                    ...fh.nReg,
                    color: P.equityHighlightSub,
                  }}
                >
                  ≈ {formatEditorialIdr(data.totals.totalIdr)}
                </Text>
              </View>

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
                  Omzet {data.selectedWeekLabel}
                </Text>
                <Text style={{ fontSize: 17, ...fh.nBold, color: P.accentDeep }}>
                  {formatEditorialUsd(data.totals.selectedWeekUsd)}
                </Text>
                <Text style={{ fontSize: 7.4, ...fh.nReg, color: P.inkSecondary }}>
                  ≈ {formatEditorialIdr(data.totals.selectedWeekIdr)}
                </Text>
              </View>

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
                  Pipeline Order
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
                  <Text style={{ fontSize: 16, ...fh.nBold, color: P.surplusInk }}>
                    {data.totals.doneCount} Done
                  </Text>
                  <Text style={{ fontSize: 11, ...fh.bReg, color: P.inkMicro }}>/</Text>
                  <Text style={{ fontSize: 16, ...fh.nBold, color: P.accentDeep }}>
                    {data.totals.activeOrderCount} Aktif
                  </Text>
                </View>
                <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkSecondary }}>
                  Total {data.totals.totalOrderCount} order berjalan &amp; selesai
                </Text>
              </View>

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
                    fontSize: 6.8,
                    ...fh.nBold,
                    color: P.inkMicro,
                    textTransform: 'uppercase',
                  }}
                >
                  Potensi Pendapatan ($)
                </Text>
                <Text style={{ fontSize: 17, ...fh.nBold, color: P.ink }}>
                  {formatEditorialUsd(data.totals.potentialQueueUsd)}
                </Text>
                <Text style={{ fontSize: 7, ...fh.nReg, color: P.inkSecondary }}>
                  {data.totals.potentialSourceLabel} · ≈{' '}
                  {formatEditorialIdr(data.totals.potentialQueueIdr)}
                </Text>
              </View>
            </View>

            {/* Main 2-Col Row: Left 42% Rolling MRG + Right 58% Omset Matrix (342pt) */}
            <View
              style={{
                height: 342,
                flexDirection: 'row',
                gap: 12,
                overflow: 'hidden',
              }}
            >
              {/* Left 42%: 5-Month Rolling MRG */}
              <View
                style={{
                  width: '41%',
                  height: 342,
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
                    <Text
                      style={{
                        fontSize: 9.5,
                        ...fh.hBold,
                        color: P.ink,
                      }}
                    >
                      Monthly Revenue Growth (5 Bln)
                    </Text>
                    <Text style={{ fontSize: 7.4, ...fh.bReg, color: P.inkMicro }}>
                      Rolling 5 bulan terakhir ({data.studioName})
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
                  height={210}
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

              {/* Right 58%: Progress Omset Matrix */}
              <View
                style={{
                  flex: 1,
                  height: 342,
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
                      Diurutkan dari omzet tertinggi (USD)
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
                    <Text
                      style={{
                        width: '30%',
                        fontSize: 7.2,
                        ...fh.nBold,
                        color: P.inkSecondary,
                      }}
                    >
                      AKUN · MARKET
                    </Text>
                    <Text
                      style={{
                        width: '18%',
                        fontSize: 7.2,
                        ...fh.nBold,
                        color: P.inkSecondary,
                      }}
                    >
                      PIC
                    </Text>
                    {(['W1', 'W2', 'W3', 'W4'] as const).map((wkLbl, wIdx) => (
                      <Text
                        key={wkLbl}
                        style={{
                          width: '9.5%',
                          fontSize: 7.2,
                          ...fh.nBold,
                          color:
                            wIdx + 1 === data.selectedWeek
                              ? P.accentDeep
                              : P.inkSecondary,
                          textAlign: 'right',
                        }}
                      >
                        {wkLbl}
                      </Text>
                    ))}
                    <Text
                      style={{
                        width: '14%',
                        fontSize: 7.2,
                        ...fh.nBold,
                        color: P.ink,
                        textAlign: 'right',
                      }}
                    >
                      TOTAL ($)
                    </Text>
                  </View>

                  {/* Table Body */}
                  <View style={{ flexDirection: 'column', overflow: 'hidden' }}>
                    {data.omsetMatrixDisplayRows.map((row, rIdx) => (
                      <View
                        key={`mx-${row.accountId}-${rIdx}`}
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
                            width: '30%',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            paddingRight: 4,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 7.6,
                              ...(row.isRollup ? fh.bSemi : fh.bBold),
                              color: row.isRollup ? P.accentDeep : P.ink,
                            }}
                          >
                            {clampText(row.accountName, 17)}
                          </Text>
                          <Text
                            style={{
                              fontSize: 6.5,
                              ...fh.nReg,
                              color: P.inkMicro,
                            }}
                          >
                            · {clampText(row.platform, 8)}
                          </Text>
                        </View>
                        <Text
                          style={{
                            width: '18%',
                            fontSize: 7.2,
                            ...fh.bReg,
                            color: P.inkSecondary,
                            paddingRight: 4,
                          }}
                        >
                          {clampText(row.picName, 14)}
                        </Text>
                        {[row.w1, row.w2, row.w3, row.w4].map((val, wIdx) => (
                          <Text
                            key={`mx-w-${wIdx}`}
                            style={{
                              width: '9.5%',
                              fontSize: 7.3,
                              ...(wIdx + 1 === data.selectedWeek ? fh.nBold : fh.nReg),
                              color:
                                val > 0
                                  ? wIdx + 1 === data.selectedWeek
                                    ? P.accentDeep
                                    : P.ink
                                  : P.inkMicro,
                              textAlign: 'right',
                            }}
                          >
                            {val > 0 ? formatEditorialUsd(val) : '—'}
                          </Text>
                        ))}
                        <Text
                          style={{
                            width: '14%',
                            fontSize: 7.8,
                            ...fh.nBold,
                            color: row.totalUsd > 0 ? P.ink : P.inkMicro,
                            textAlign: 'right',
                          }}
                        >
                          {formatEditorialUsd(row.totalUsd)}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>

                {/* Bold Studio Total Footer */}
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
                      width: '48%',
                      fontSize: 7.8,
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
                      key={`tot-w-${wIdx}`}
                      style={{
                        width: '9.5%',
                        fontSize: 7.5,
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
                      width: '14%',
                      fontSize: 8.4,
                      ...fh.nBold,
                      color: P.accentDeep,
                      textAlign: 'right',
                    }}
                  >
                    {formatEditorialUsd(data.totals.totalUsd)}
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
      ) : null}

      {/* =================================================================== */}
      {/* SLIDE 3 — DISTRIBUSI MARKET & KONTRIBUSI ADMIN PIC (STUDIO SCOPE)   */}
      {/* =================================================================== */}
      {isStudioScope ? (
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
              paddingTop: 16,
              paddingBottom: 22,
              flexDirection: 'column',
              justifyContent: 'space-between',
              overflow: 'hidden',
            }}
          >
            <SlideHeader
              title={`${data.studioName} · Distribusi Market & Admin PIC`}
              subtitle="Proporsi realisasi omzet per platform dan kontribusi setiap penanggung jawab"
              badgeText={`${data.marketBreakdown.length} Market`}
              slideNumber={3}
              totalSlides={totalSlides}
              studioLogoUrl={data.studioLogoUrl}
              studioName={data.studioName}
              periodLabel={`${data.activeMonth} · ${data.selectedWeekLabel}`}
              P={P}
              ST={ST}
              fh={fh}
            />

            {/* Main 2-Col Row (416pt) */}
            <View
              style={{
                height: 416,
                flexDirection: 'row',
                gap: 12,
                overflow: 'hidden',
              }}
            >
              {/* Left 46%: Vector Donut Chart Omzet per Market */}
              <View
                style={{
                  width: '46%',
                  height: 416,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  padding: 16,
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
                    Distribusi realisasi seluruh platform aktif di {data.studioName}
                  </Text>
                </View>

                <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                  <VectorDonutRing
                    segments={data.marketBreakdown.map((m) => ({
                      value: m.amountUsd,
                      color: m.color,
                    }))}
                    size={154}
                    strokeWidth={20}
                    centerValue={formatEditorialUsd(data.totals.totalUsd)}
                    centerLabel="Total Studio"
                    P={P}
                    fh={fh}
                  />
                </View>

                <View style={{ flexDirection: 'column', gap: 5.5 }}>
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
                        paddingVertical: 4.2,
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

              {/* Right 54%: Ranked Kontribusi per Admin PIC + Status Stacked Bar */}
              <View
                style={{
                  flex: 1,
                  height: 416,
                  backgroundColor: P.cardBg,
                  borderWidth: ST.borderWidthPt,
                  borderColor: P.border,
                  borderRadius: cardRad,
                  padding: 16,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  overflow: 'hidden',
                }}
              >
                <View style={{ flex: 1, flexDirection: 'column', overflow: 'hidden' }}>
                  <View style={{ marginBottom: 10 }}>
                    <Text style={{ fontSize: 10.5, ...fh.hBold, color: P.ink }}>
                      Kontribusi per Admin PIC
                    </Text>
                    <Text style={{ fontSize: 7.8, ...fh.bReg, color: P.inkMicro, marginTop: 2 }}>
                      Diurutkan berdasarkan realisasi USD beserta jumlah order Done / Aktif
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'column', gap: 7.5 }}>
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
                          key={`pic-${idx}-${pic.picName}`}
                          style={{
                            backgroundColor: P.porcelain,
                            borderWidth: 0.8,
                            borderColor: P.border,
                            borderRadius: innerRad,
                            paddingHorizontal: 10,
                            paddingVertical: 7,
                            gap: 4.5,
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
                                gap: 7,
                                flex: 1,
                              }}
                            >
                              <AvatarBadge
                                avatarUrl={picAvatar}
                                name={pic.picName}
                                size={20}
                                P={P}
                                fh={fh}
                              />
                              <View style={{ flexDirection: 'column' }}>
                                <Text style={{ fontSize: 8.5, ...fh.bBold, color: P.ink }}>
                                  {clampText(pic.picName, 26)}
                                </Text>
                                <Text style={{ fontSize: 6.8, ...fh.bReg, color: P.inkMicro }}>
                                  {pic.accountCount} akun
                                  {pic.markets.length > 0
                                    ? ` · ${pic.markets.join(', ')}`
                                    : ''}
                                </Text>
                              </View>
                            </View>

                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                              <View
                                style={{
                                  backgroundColor: P.surplusBg,
                                  borderRadius: ST.pillRadiusPt,
                                  paddingHorizontal: 6,
                                  paddingVertical: 1.5,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 6.8,
                                    ...fh.nBold,
                                    color: P.surplusInk,
                                  }}
                                >
                                  {pic.doneCount} Done · {pic.activeCount} Aktif
                                </Text>
                              </View>
                              <Text style={{ fontSize: 8.8, ...fh.nBold, color: P.ink }}>
                                {formatEditorialUsd(pic.amountUsd)}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 7.5,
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
                              height: 4.5,
                              width: '100%',
                              backgroundColor: P.borderSoft,
                              borderRadius: 99,
                              overflow: 'hidden',
                            }}
                          >
                            {barPct > 0 ? (
                              <View
                                style={{
                                  height: 4.5,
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

                {/* Bottom Compact Stacked Status Bar (54pt) */}
                <View
                  style={{
                    paddingTop: 10,
                    borderTopWidth: 1,
                    borderTopColor: P.border,
                    gap: 5,
                  }}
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
                        fontSize: 7.5,
                        ...fh.nBold,
                        color: P.inkSecondary,
                        textTransform: 'uppercase',
                      }}
                    >
                      Distribusi Status Pekerjaan
                    </Text>
                    <Text style={{ fontSize: 7.2, ...fh.nReg, color: P.inkMicro }}>
                      Total {data.totals.totalOrderCount} order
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
                    {statusBars.map((sb) =>
                      sb.count > 0 ? (
                        <View
                          key={`stbar-${sb.label}`}
                          style={{
                            flex: sb.count,
                            height: 8,
                            backgroundColor: sb.color,
                          }}
                        />
                      ) : null
                    )}
                  </View>

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    {statusBars.map((sb) => (
                      <View
                        key={`stlbl-${sb.label}`}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                      >
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 99,
                            backgroundColor: sb.color,
                          }}
                        />
                        <Text style={{ fontSize: 7.2, ...fh.bReg, color: P.inkSecondary }}>
                          {sb.label}:
                        </Text>
                        <Text style={{ fontSize: 7.3, ...fh.nBold, color: P.ink }}>
                          {sb.count} ({sb.pct}%)
                        </Text>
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
      ) : null}

      {/* =================================================================== */}
      {/* SLIDE 3B+ — DEDICATED RENSTRA PER STUDIO SLIDE(S) (STUDIO SCOPE)    */}
      {/* =================================================================== */}
      {isStudioScope
        ? studioRenstraPages.map((renstraPage, rIdx) => (
            <StudioRenstraSlide
              key={`studio-renstra-page-${rIdx}`}
              renstraPage={renstraPage}
              slideNumber={firstRenstraSlideNum + rIdx}
              totalSlides={totalSlides}
              data={data}
              P={P}
              ST={ST}
              fh={fh}
            />
          ))
        : null}

      {/* =================================================================== */}
      {/* SLIDES 4..N — ACCOUNT OVERVIEW + PAGINATED DYNAMIC KPI/RENSTRA      */}
      {/* =================================================================== */}
      {data.accountSpotlights.flatMap((acc, idx) => {
        const startSlide = accountSlideStarts[idx] ?? 2;
        const totalAccPages = 1 + Math.max(1, acc.kpiPages.length);
        return [
          <AccountSpotlightOverviewSlide
            key={`acc-slide-${acc.accountId}-${idx}-p1`}
            account={acc}
            accountIdx={idx}
            totalAccounts={data.accountSpotlights.length}
            pageTag={`1/${totalAccPages}`}
            slideNumber={startSlide}
            totalSlides={totalSlides}
            data={data}
            preloadedAvatarMap={props.preloadedAvatarMap}
            P={P}
            ST={ST}
            fh={fh}
          />,
          ...acc.kpiPages.map((kpiPage, kIdx) => (
            <AccountSpotlightKpiSlide
              key={`acc-slide-${acc.accountId}-${idx}-kpi-${kIdx}`}
              account={acc}
              accountIdx={idx}
              totalAccounts={data.accountSpotlights.length}
              kpiPage={kpiPage}
              pageTag={`${kIdx + 2}/${totalAccPages}`}
              slideNumber={startSlide + 1 + kIdx}
              totalSlides={totalSlides}
              data={data}
              preloadedAvatarMap={props.preloadedAvatarMap}
              P={P}
              ST={ST}
              fh={fh}
            />
          )),
        ];
      })}

      {/* =================================================================== */}
      {/* PENULTIMATE SLIDE(S) — PERSONAL TEAM & EVALUASI STUDIO (STUDIO)     */}
      {/* =================================================================== */}
      {isStudioScope
        ? data.teamPages.map((pageMembers: StudioDeckTeamMember[], pageIdx) => {
            const topRow = pageMembers.slice(0, 3);
            const bottomRow = pageMembers.slice(3, 6);
            const midNotes = Math.ceil(data.studioNotes.length / 2);
            const leftNotes = data.studioNotes.slice(0, midNotes);
            const rightNotes = data.studioNotes.slice(midNotes);

            return (
              <Page
                key={`team-page-${pageIdx}`}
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
                    paddingTop: 16,
                    paddingBottom: 22,
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    overflow: 'hidden',
                  }}
                >
                  <SlideHeader
                    title={`${data.studioName} · Personal Team & Evaluasi Studio`}
                    subtitle="Susunan Tim Kerja aktif (Live HR Sync) beserta catatan & target strategis"
                    badgeText={
                      data.teamPages.length > 1
                        ? `Tim ${pageIdx + 1}/${data.teamPages.length} · ${data.teamCount} Personil`
                        : `${data.teamCount} Personil`
                    }
                    slideNumber={firstTeamSlideNum + pageIdx}
                    totalSlides={totalSlides}
                    studioLogoUrl={data.studioLogoUrl}
                    studioName={data.studioName}
                    periodLabel={`${data.activeMonth} · ${data.selectedWeekLabel}`}
                    P={P}
                    ST={ST}
                    fh={fh}
                  />

                  {/* Top 3x2 Team Grid (266pt) */}
                  <View
                    style={{
                      height: 266,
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
                          key={`trow-${rowIdx}`}
                          style={{
                            height: 128,
                            flexDirection: 'row',
                            gap: 10,
                          }}
                        >
                          {[0, 1, 2].map((colIdx) => {
                            const member = rowList[colIdx];
                            if (!member) {
                              return (
                                <View key={`empty-${rowIdx}-${colIdx}`} style={{ flex: 1 }} />
                              );
                            }
                            const roleStyle = getRoleBadgePalette(member.group, P);
                            const memberAvatar = resolveAvatarSrc(
                              member.avatarUrl,
                              props.preloadedAvatarMap
                            );
                            return (
                              <View
                                key={`mem-${member.id}`}
                                style={{
                                  flex: 1,
                                  height: 128,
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
                                    <Text
                                      style={{
                                        fontSize: 10,
                                        ...fh.hBold,
                                        color: P.ink,
                                      }}
                                    >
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
                                        <Text
                                          style={{
                                            fontSize: 7,
                                            ...fh.nBold,
                                            color: roleStyle.fg,
                                          }}
                                        >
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

                  {/* Bottom Card: Catatan & Evaluasi Studio (140pt) */}
                  <View
                    style={{
                      height: 140,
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
                        Catatan &amp; Evaluasi Studio
                      </Text>
                      {data.studioRenstra.hasContent ? (
                        <View
                          style={{
                            backgroundColor: P.accentSurface,
                            borderRadius: ST.pillRadiusPt,
                            paddingHorizontal: 9,
                            paddingVertical: 2.5,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 7.4,
                              ...fh.bSemi,
                              color: P.accentDeep,
                            }}
                          >
                            Arah Strategis · lihat Slide Renstra
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    {data.studioNotes.length === 0 ? (
                      <View
                        style={{
                          flex: 1,
                          justifyContent: 'center',
                        }}
                      >
                        <Text style={{ fontSize: 8.2, ...fh.bReg, color: P.inkMicro }}>
                          Belum ada catatan strategis atau evaluasi tambahan untuk {data.studioName} pada {data.activeMonth}.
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
                            key={`ncol-${cIdx}`}
                            style={{ flex: 1, flexDirection: 'column', gap: 4 }}
                          >
                            {col.map((note, nIdx) => (
                              <Text
                                key={`sn-${cIdx}-${nIdx}`}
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
          })
        : null}

      {/* =================================================================== */}
      {/* FINAL SLIDE — EDITORIAL CLOSING (TERIMA KASIH)                      */}
      {/* =================================================================== */}
      <EditorialCoverOrClosingSlide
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

export async function generateStudioWeeklyReportPdfBlob(
  props: StudioWeeklyReportPdfProps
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

  // Collect unique HR avatar URLs to preload safely into PNG data URIs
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

  const normalizedProps: StudioWeeklyReportPdfProps = {
    ...props,
    templateId: effectiveTemplateId,
    fontMode: effectiveFontMode,
    studioLogoUrl,
    brandLogoUrl,
    preloadedAvatarMap,
  };

  try {
    return await pdf(
      <StudioWeeklyReportPdfDocument
        {...normalizedProps}
        fontFamily={fontFamily}
      />
    ).toBlob();
  } catch {
    return await pdf(
      <StudioWeeklyReportPdfDocument
        {...normalizedProps}
        fontFamily="Helvetica"
      />
    ).toBlob();
  }
}
