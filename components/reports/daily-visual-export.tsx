'use client';

import React from 'react';
import {
  Document,
  Image,
  Page,
  Text,
  View,
} from '@react-pdf/renderer';
import {
  buildDailyVisualExportData,
  EDITORIAL_PALETTE,
  formatEditorialIdr,
  formatEditorialUsd,
  type DailyVisualExportData,
  type DailyVisualExportInput,
  type ProportionSegmentDatum,
  type RankedBarDatum,
} from '@/lib/visual-export-data';
import { renderPosterToPng, renderVectorPdf } from '@/lib/visual-export-runner';
import {
  HorizontalRankedBarChart,
  PosterHeaderStrip,
  RingGaugeChart,
  StackedProportionBar,
  VerticalBarChart,
  VisualPosterFrame,
} from '@/components/reports/visual-export-kit';
import {
  PdfHorizontalRankedBarChart,
  PdfRingGaugeChart,
  PdfStackedProportionBar,
  PdfVerticalBarChart,
} from '@/components/reports/pdf-vector-charts';
import {
  isRasterImageUrl,
  preloadImageForPdfRenderer,
  registerMonthlyReportFonts,
  type MonthlyReportFontFamily,
} from '@/components/reports/monthly-report-pdf';

const PAGE_W = 842;
const PAGE_H = 474;

export const PDF_DAILY_MAX_RANKED_ROWS = 4;
export const PDF_DAILY_MAX_RAIL_SEGMENTS = 4;
export const PDF_DAILY_MAX_WEEKLY_BARS = 4;
export const PDF_DAILY_MAX_WORKLOAD_SEGMENTS = 4;
export const PDF_DAILY_MAX_SECONDARY_PILLS = 3;

function getMonogram(label: string): string {
  return (
    label
      .replace(/[^A-Za-z0-9 ]/g, '')
      .trim()
      .slice(0, 2)
      .toUpperCase() || 'CL'
  );
}

function clampText(raw: string, maxLen: number): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function capDailyRankedItemsForPdf(
  items: readonly RankedBarDatum[],
  maxRows: number = PDF_DAILY_MAX_RANKED_ROWS
): RankedBarDatum[] {
  const cap = Math.max(1, Math.trunc(maxRows));
  if (items.length <= cap) return [...items];
  const keepCount = Math.max(1, cap - 1);
  const visible = items.slice(0, keepCount);
  const overflow = items.slice(keepCount);
  const totalVal = items.reduce((s, item) => s + Math.max(0, item.valueUsd), 0);
  const othersVal =
    Math.round(
      overflow.reduce((s, item) => s + Math.max(0, item.valueUsd), 0) * 100
    ) / 100;
  return [
    ...visible,
    {
      label: `+${overflow.length} lainnya`,
      valueUsd: othersVal,
      formattedValue: formatEditorialUsd(othersVal),
      sharePct: totalVal > 0 ? Math.round((othersVal / totalVal) * 100) : 0,
      subtitle: `${overflow.length} item lainnya`,
      isOthersAggregate: true,
    },
  ];
}

export function capDailyProportionSegmentsForPdf(
  segments: readonly ProportionSegmentDatum[],
  maxSegments: number = PDF_DAILY_MAX_RAIL_SEGMENTS
): ProportionSegmentDatum[] {
  const cap = Math.max(1, Math.trunc(maxSegments));
  if (segments.length <= cap) {
    return segments.map((seg) => ({
      ...seg,
      label: clampText(seg.label, 20),
    }));
  }
  const keepCount = Math.max(1, cap - 1);
  const visible = segments.slice(0, keepCount).map((seg) => ({
    ...seg,
    label: clampText(seg.label, 20),
  }));
  const overflow = segments.slice(keepCount);
  const totalVal = segments.reduce((s, item) => s + Math.max(0, item.value), 0);
  const othersVal =
    Math.round(
      overflow.reduce((s, item) => s + Math.max(0, item.value), 0) * 100
    ) / 100;
  return [
    ...visible,
    {
      label: `+${overflow.length} lainnya`,
      value: othersVal,
      displayValue: formatEditorialUsd(othersVal),
      color: EDITORIAL_PALETTE.inkMuted,
      pct: totalVal > 0 ? Math.round((othersVal / totalVal) * 100) : 0,
    },
  ];
}

// ============================================================================
// 1. DAILY VISUAL POSTER (1600x900 @2x RETINA PNG)
// ============================================================================

export function DailyVisualPoster({ data }: { data: DailyVisualExportData }) {
  return (
    <VisualPosterFrame
      footerLeft={`Santer Workspace · Daily Sheet Visual Snapshot · ${data.studioId}`}
      footerRight={`Kurs Referensi ${formatEditorialIdr(data.fxRate)} / USD`}
    >
      <PosterHeaderStrip
        studioId={data.studioId}
        studioLogoUrl={data.studioLogoUrl}
        title={data.headerTitle}
        scopeBadge={data.scopeBadge}
        platformBadge={data.platformBadge}
        periodLabel={data.periodLabel}
        picLabel={data.picLabel}
      />

      {/* BENTO ROW 1: HERO DARK CARD (42%) + WEEKLY BAR & RAIL SPLIT (58%) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '42fr 58fr',
          gap: 20,
          minHeight: 0,
        }}
      >
        {/* Left 42%: Dark Editorial Hero Card */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.heroDark,
            color: EDITORIAL_PALETTE.heroText,
            padding: '28px 30px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 20,
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 12,
              minWidth: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                Omzet Terealisasi
              </span>
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.heroDarkMuted,
                  fontSize: 12,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.heroText,
                }}
              >
                {data.counter.realizedEarnCount} order
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span
                style={{
                  fontSize: 42,
                  fontWeight: 700,
                  lineHeight: 1.05,
                  letterSpacing: '-0.03em',
                  color: EDITORIAL_PALETTE.heroText,
                }}
              >
                {formatEditorialUsd(data.realizedEarnUsd)}
              </span>
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                ≈ {formatEditorialIdr(data.realizedEarnIdr)}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                Target Bulanan
              </span>
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  color: EDITORIAL_PALETTE.heroText,
                }}
              >
                {formatEditorialUsd(data.monthlyTargetUsd)}
              </span>
            </div>
          </div>

          <RingGaugeChart
            pct={data.targetProgressPct}
            caption="Target Tercapai"
            size={150}
            strokeWidth={13}
            darkSurface
          />
        </div>

        {/* Right 58%: W1-W4 Trend + Payment Rail Split */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '22px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              Tren Omzet Mingguan
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              W1 – W4 ({data.periodLabel})
            </span>
          </div>

          <VerticalBarChart data={data.weeklyTrend} height={152} />

          <div
            style={{
              paddingTop: 12,
              borderTop: `1px solid ${EDITORIAL_PALETTE.border}`,
            }}
          >
            <StackedProportionBar
              title={
                data.scopeMode === 'studio' && data.paymentRailSegments.length > 1
                  ? 'Payment per Market (Non-LTK)'
                  : 'Jalur Pembayaran'
              }
              segments={data.paymentRailSegments}
              rightBadge={`Total ${formatEditorialUsd(
                data.paymentRailSegments.reduce((s, item) => s + item.value, 0)
              )}`}
            />
          </div>
        </div>
      </div>

      {/* BENTO ROW 2: WORKLOAD & PILLS (45%) + RANKED BAR (55%) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '45fr 55fr',
          gap: 20,
        }}
      >
        {/* Left 45%: Workload + 3 Clean Metric Pills */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 700,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                Beban Kerja
              </span>
              <span
                style={{
                  padding: '4px 12px',
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                  fontSize: 12,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkSecondary,
                }}
              >
                Backlog {formatEditorialUsd(data.workloadSummary.queueValueUsd)}
              </span>
            </div>

            <StackedProportionBar
              segments={data.workloadSegments}
              rightBadge={`${data.workloadSummary.wipCount} WIP · ${data.workloadSummary.revisionCount} Rev · ${data.workloadSummary.waitlistCount} Wait`}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.max(1, data.secondaryPills.length)}, minmax(0, 1fr))`,
              gap: 14,
            }}
          >
            {data.secondaryPills.map((pill) => (
              <div
                key={pill.label}
                style={{
                  borderRadius: 14,
                  backgroundColor: EDITORIAL_PALETTE.canvas,
                  border: `1px solid ${EDITORIAL_PALETTE.border}`,
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: EDITORIAL_PALETTE.inkMuted,
                    }}
                  >
                    {pill.label}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: EDITORIAL_PALETTE.primary,
                    }}
                  >
                    {pill.count}x
                  </span>
                </div>
                <span
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {formatEditorialUsd(pill.valueUsd)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Right 55%: Ranked Account / Product Chart */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 14,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <span
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              {data.rankedSectionTitle}
            </span>
            {data.conversionBadge ? (
              <span
                style={{
                  padding: '4px 12px',
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.primarySoft,
                  color: EDITORIAL_PALETTE.primary,
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                {data.conversionBadge}
              </span>
            ) : (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                Peringkat Omzet Terealisasi
              </span>
            )}
          </div>

          <HorizontalRankedBarChart items={data.rankedItems} />
        </div>
      </div>
    </VisualPosterFrame>
  );
}

// ============================================================================
// 2. DAILY VECTOR PDF DOCUMENT (16:9 842x474pt @react-pdf/renderer)
// ============================================================================

export function DailyVisualPdfDocument({
  data,
  fontFamily = 'Helvetica',
}: {
  data: DailyVisualExportData;
  fontFamily?: MonthlyReportFontFamily;
}) {
  const cappedWeeklyTrend = data.weeklyTrend.slice(
    0,
    PDF_DAILY_MAX_WEEKLY_BARS
  );
  const cappedRailSegments = capDailyProportionSegmentsForPdf(
    data.paymentRailSegments
  );
  const cappedWorkloadSegments = data.workloadSegments.slice(
    0,
    PDF_DAILY_MAX_WORKLOAD_SEGMENTS
  );
  const cappedPills = data.secondaryPills.slice(
    0,
    PDF_DAILY_MAX_SECONDARY_PILLS
  );
  const cappedRankedItems = capDailyRankedItemsForPdf(data.rankedItems);

  return (
    <Document title={`Daily Sheet — ${data.studioId} — ${data.periodLabel}`}>
      <Page
        size={{ width: PAGE_W, height: PAGE_H }}
        wrap={false}
        style={{
          width: PAGE_W,
          height: PAGE_H,
          backgroundColor: EDITORIAL_PALETTE.canvas,
          paddingHorizontal: 26,
          paddingVertical: 20,
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <View style={{ flex: 1, flexDirection: 'column', gap: 11, overflow: 'hidden' }}>
          {/* Header Strip */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingBottom: 9,
              borderBottomWidth: 1,
              borderBottomColor: EDITORIAL_PALETTE.border,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  backgroundColor: EDITORIAL_PALETTE.card,
                  borderWidth: 1,
                  borderColor: EDITORIAL_PALETTE.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isRasterImageUrl(data.studioLogoUrl) ? (
                  <Image
                    src={data.studioLogoUrl}
                    style={{ width: 22, height: 22, objectFit: 'contain' }}
                  />
                ) : (
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 10,
                      color: EDITORIAL_PALETTE.primary,
                    }}
                  >
                    {getMonogram(data.studioId)}
                  </Text>
                )}
              </View>

              <View style={{ flexDirection: 'column', gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 14,
                      color: EDITORIAL_PALETTE.ink,
                    }}
                  >
                    {clampText(data.studioId, 24)}
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.primarySoft,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 7.5,
                        color: EDITORIAL_PALETTE.primary,
                      }}
                    >
                      {clampText(data.scopeBadge, 28)}
                    </Text>
                  </View>
                  {data.platformBadge ? (
                    <View
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 99,
                        backgroundColor: EDITORIAL_PALETTE.heroDark,
                      }}
                    >
                      <Text
                        style={{
                          fontFamily,
                          fontWeight: 600,
                          fontSize: 7.5,
                          color: EDITORIAL_PALETTE.heroText,
                        }}
                      >
                        {clampText(data.platformBadge, 18)}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 500,
                    fontSize: 8,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  {clampText(data.headerTitle, 52)}
                </Text>
              </View>
            </View>

            <View style={{ alignItems: 'flex-end', gap: 3 }}>
              <View
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 3,
                  borderRadius: 99,
                  backgroundColor: EDITORIAL_PALETTE.card,
                  borderWidth: 1,
                  borderColor: EDITORIAL_PALETTE.border,
                }}
              >
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 8.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {clampText(data.periodLabel, 24)}
                </Text>
              </View>
              <Text
                style={{
                  fontFamily,
                  fontWeight: 500,
                  fontSize: 7.5,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                {clampText(data.picLabel, 34)}
              </Text>
            </View>
          </View>

          {/* Bento Row 1: Dark Hero (42%) + Weekly Trend & Rail Split (58%) */}
          <View style={{ flexDirection: 'row', gap: 11, height: 184, overflow: 'hidden' }}>
            <View
              style={{
                width: '42%',
                borderRadius: 12,
                backgroundColor: EDITORIAL_PALETTE.heroDark,
                padding: 16,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flex: 1,
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  height: '100%',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.heroSubtext,
                      textTransform: 'uppercase',
                    }}
                  >
                    OMZET TEREALISASI
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 1.5,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.heroDarkMuted,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 7.5,
                        color: EDITORIAL_PALETTE.heroText,
                      }}
                    >
                      {data.counter.realizedEarnCount} order
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'column', gap: 3 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 24,
                      color: EDITORIAL_PALETTE.heroText,
                    }}
                  >
                    {formatEditorialUsd(data.realizedEarnUsd)}
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 500,
                      fontSize: 8.5,
                      color: EDITORIAL_PALETTE.heroSubtext,
                    }}
                  >
                    ≈ {formatEditorialIdr(data.realizedEarnIdr)}
                  </Text>
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingTop: 7,
                    borderTopWidth: 1,
                    borderTopColor: '#332A3C',
                  }}
                >
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 500,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.heroSubtext,
                    }}
                  >
                    Target Bulanan:
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 8.5,
                      color: EDITORIAL_PALETTE.heroText,
                    }}
                  >
                    {formatEditorialUsd(data.monthlyTargetUsd)}
                  </Text>
                </View>
              </View>

              <PdfRingGaugeChart
                pct={data.targetProgressPct}
                caption="Target"
                size={88}
                strokeWidth={8}
                darkSurface
                fontFamily={fontFamily}
              />
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 12,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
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
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 700,
                    fontSize: 9.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  Tren Omzet Mingguan
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  W1 – W4
                </Text>
              </View>

              <PdfVerticalBarChart
                data={cappedWeeklyTrend}
                width={420}
                height={96}
                fontFamily={fontFamily}
              />

              <View
                style={{
                  paddingTop: 7,
                  borderTopWidth: 1,
                  borderTopColor: EDITORIAL_PALETTE.border,
                }}
              >
                <PdfStackedProportionBar
                  title={
                    data.scopeMode === 'studio' &&
                    data.paymentRailSegments.length > 1
                      ? 'Payment per Market (Non-LTK)'
                      : 'Jalur Pembayaran'
                  }
                  segments={cappedRailSegments}
                  rightBadge={`Total ${formatEditorialUsd(
                    data.paymentRailSegments.reduce((s, item) => s + item.value, 0)
                  )}`}
                  fontFamily={fontFamily}
                />
              </View>
            </View>
          </View>

          {/* Bento Row 2: Workload + Pills (45%) & Ranked Chart (55%) */}
          <View style={{ flex: 1, flexDirection: 'row', gap: 11, overflow: 'hidden' }}>
            <View
              style={{
                width: '45%',
                borderRadius: 12,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
                padding: 12,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View style={{ flexDirection: 'column', gap: 8 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 9.5,
                      color: EDITORIAL_PALETTE.ink,
                    }}
                  >
                    Beban Kerja
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 7.5,
                        color: EDITORIAL_PALETTE.inkSecondary,
                      }}
                    >
                      Backlog {formatEditorialUsd(data.workloadSummary.queueValueUsd)}
                    </Text>
                  </View>
                </View>

                <PdfStackedProportionBar
                  segments={cappedWorkloadSegments}
                  rightBadge={`${data.workloadSummary.wipCount} WIP · ${data.workloadSummary.revisionCount} Rev · ${data.workloadSummary.waitlistCount} Wait`}
                  fontFamily={fontFamily}
                />
              </View>

              <View style={{ flexDirection: 'row', gap: 7 }}>
                {cappedPills.map((pill) => (
                  <View
                    key={pill.label}
                    style={{
                      flex: 1,
                      borderRadius: 9,
                      backgroundColor: EDITORIAL_PALETTE.canvas,
                      borderWidth: 1,
                      borderColor: EDITORIAL_PALETTE.border,
                      paddingHorizontal: 9,
                      paddingVertical: 8,
                      flexDirection: 'column',
                      gap: 4,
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
                          fontFamily,
                          fontWeight: 600,
                          fontSize: 7.5,
                          color: EDITORIAL_PALETTE.inkMuted,
                        }}
                      >
                        {clampText(pill.label, 16)}
                      </Text>
                      <Text
                        style={{
                          fontFamily,
                          fontWeight: 700,
                          fontSize: 7,
                          color: EDITORIAL_PALETTE.primary,
                        }}
                      >
                        {pill.count}x
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 11.5,
                        color: EDITORIAL_PALETTE.ink,
                      }}
                    >
                      {formatEditorialUsd(pill.valueUsd)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 12,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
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
                  marginBottom: 4,
                }}
              >
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 700,
                    fontSize: 9.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {clampText(data.rankedSectionTitle, 32)}
                </Text>
                {data.conversionBadge ? (
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.primarySoft,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 7.5,
                        color: EDITORIAL_PALETTE.primary,
                      }}
                    >
                      {clampText(data.conversionBadge, 32)}
                    </Text>
                  </View>
                ) : (
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 600,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.inkMuted,
                    }}
                  >
                    Peringkat Omzet
                  </Text>
                )}
              </View>

              <PdfHorizontalRankedBarChart
                items={cappedRankedItems}
                fontFamily={fontFamily}
              />
            </View>
          </View>
        </View>

        {/* Clean Footer */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 7,
            marginTop: 7,
            borderTopWidth: 1,
            borderTopColor: EDITORIAL_PALETTE.border,
          }}
        >
          <Text
            style={{
              fontFamily,
              fontWeight: 500,
              fontSize: 7.5,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Santer Workspace · Daily Sheet Vector Report · {clampText(data.studioId, 24)}
          </Text>
          <Text
            style={{
              fontFamily,
              fontWeight: 500,
              fontSize: 7.5,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Kurs Referensi {formatEditorialIdr(data.fxRate)} / USD
          </Text>
        </View>
      </Page>
    </Document>
  );
}

// ============================================================================
// 3. EXPORT RUNNER HELPERS
// ============================================================================

export async function exportDailyVisualPng(
  input: DailyVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const data = buildDailyVisualExportData(input);
  await renderPosterToPng(<DailyVisualPoster data={data} />, fileNameBase);
}

export async function exportDailyVisualPdf(
  input: DailyVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : undefined;
  const fontFamily = registerMonthlyReportFonts(origin);
  const preloadedStudioLogo = await preloadImageForPdfRenderer(
    input.studioLogoUrl
  );
  const data = buildDailyVisualExportData({
    ...input,
    studioLogoUrl: preloadedStudioLogo,
  });
  await renderVectorPdf(
    <DailyVisualPdfDocument data={data} fontFamily={fontFamily} />,
    fileNameBase
  );
}
