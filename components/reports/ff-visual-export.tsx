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
  buildFFVisualExportData,
  EDITORIAL_PALETTE,
  formatEditorialIdr,
  formatEditorialIdrCompact,
  formatEditorialUsd,
  type DonutSliceDatum,
  type FFCategorySummaryCardDatum,
  type FFVisualExportData,
  type FFVisualExportInput,
  type RankedBarDatum,
} from '@/lib/visual-export-data';
import { renderPosterToPng, renderVectorPdf } from '@/lib/visual-export-runner';
import {
  DonutBreakdownChart,
  HorizontalRankedBarChart,
  PosterHeaderStrip,
  StackedProportionBar,
  VisualPosterFrame,
} from '@/components/reports/visual-export-kit';
import {
  PdfDonutBreakdownChart,
  PdfHorizontalRankedBarChart,
  PdfStackedProportionBar,
} from '@/components/reports/pdf-vector-charts';
import {
  isRasterImageUrl,
  preloadImageForPdfRenderer,
  registerMonthlyReportFonts,
  type MonthlyReportFontFamily,
} from '@/components/reports/monthly-report-pdf';

const PAGE_W = 842;
const PAGE_H = 474;

export const PDF_FF_MAX_REVENUE_ROWS = 4;
export const PDF_FF_MAX_DONUT_SLICES = 6;
export const PDF_FF_MAX_COORDINATOR_NOTES = 2;
export const PDF_FF_MAX_NOTE_CHARS = 100;
export const PDF_FF_MAX_CATEGORY_CARDS = 6;
export const PDF_FF_MAX_CARD_ITEMS = 3;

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

export function capFFRankedItemsForPdf(
  items: readonly RankedBarDatum[],
  maxRows: number = PDF_FF_MAX_REVENUE_ROWS
): RankedBarDatum[] {
  const cap = Math.max(1, Math.trunc(maxRows));
  if (items.length <= cap) return [...items];
  const keepCount = Math.max(1, cap - 1);
  const visible = items.slice(0, keepCount);
  const overflow = items.slice(keepCount);
  const totalVal = items.reduce((s, item) => s + Math.max(0, item.valueUsd), 0);
  const othersVal = Math.round(
    overflow.reduce((s, item) => s + Math.max(0, item.valueUsd), 0)
  );
  return [
    ...visible,
    {
      label: `+${overflow.length} lainnya`,
      valueUsd: othersVal,
      formattedValue: formatEditorialIdrCompact(othersVal),
      sharePct: totalVal > 0 ? Math.round((othersVal / totalVal) * 100) : 0,
      subtitle: `${overflow.length} item lainnya`,
      isOthersAggregate: true,
    },
  ];
}

export function capFFDonutSlicesForPdf(
  slices: readonly DonutSliceDatum[],
  maxSlices: number = PDF_FF_MAX_DONUT_SLICES
): DonutSliceDatum[] {
  const cap = Math.max(1, Math.trunc(maxSlices));
  if (slices.length <= cap) {
    return slices.map((slice) => ({
      ...slice,
      label: clampText(slice.label, 22),
    }));
  }
  const keepCount = Math.max(1, cap - 1);
  const visible = slices.slice(0, keepCount).map((slice) => ({
    ...slice,
    label: clampText(slice.label, 22),
  }));
  const overflow = slices.slice(keepCount);
  const totalVal = slices.reduce((s, item) => s + Math.max(0, item.valueUsd), 0);
  const othersVal = Math.round(
    overflow.reduce((s, item) => s + Math.max(0, item.valueUsd), 0)
  );
  return [
    ...visible,
    {
      label: `+${overflow.length} lainnya`,
      valueUsd: othersVal,
      formattedValue: formatEditorialIdrCompact(othersVal),
      sharePct: totalVal > 0 ? Math.round((othersVal / totalVal) * 100) : 0,
      color: EDITORIAL_PALETTE.inkMuted,
    },
  ];
}

export function capFFCoordinatorNotesForPdf(
  notes: readonly string[],
  maxNotes: number = PDF_FF_MAX_COORDINATOR_NOTES,
  maxChars: number = PDF_FF_MAX_NOTE_CHARS
): { visibleNotes: string[]; overflowCount: number } {
  const cleaned = notes
    .map((note) => (note || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const cap = Math.max(1, Math.trunc(maxNotes));
  const charCap = Math.max(20, Math.trunc(maxChars));
  const visibleNotes = cleaned.slice(0, cap).map((n) => clampText(n, charCap));
  const overflowCount = Math.max(0, cleaned.length - visibleNotes.length);
  return { visibleNotes, overflowCount };
}

export type CappedFFCategoryCardDatum = FFCategorySummaryCardDatum & {
  visibleTopItems: FFCategorySummaryCardDatum['topItems'];
  overflowItemsCount: number;
};

export function capFFCategoryCardsForPdf(
  cards: readonly FFCategorySummaryCardDatum[],
  maxCards: number = PDF_FF_MAX_CATEGORY_CARDS,
  maxItemsPerCard: number = PDF_FF_MAX_CARD_ITEMS
): {
  visibleCards: CappedFFCategoryCardDatum[];
  overflowCardsCount: number;
} {
  const cardCap = Math.max(1, Math.trunc(maxCards));
  const itemCap = Math.max(1, Math.trunc(maxItemsPerCard));
  const sliced = cards.slice(0, cardCap);
  const visibleCards: CappedFFCategoryCardDatum[] = sliced.map((card) => {
    const visibleTopItems = card.topItems.slice(0, itemCap);
    const totalCount = Math.max(card.itemCount, card.topItems.length);
    const overflowItemsCount = Math.max(0, totalCount - visibleTopItems.length);
    return {
      ...card,
      visibleTopItems,
      overflowItemsCount,
    };
  });
  const overflowCardsCount = Math.max(0, cards.length - visibleCards.length);
  return { visibleCards, overflowCardsCount };
}

// ============================================================================
// 1. FINANCIAL FORECASTING VISUAL POSTER (1600x900 @2x RETINA PNG)
// ============================================================================

export function FFVisualPoster({ data }: { data: FFVisualExportData }) {
  const maxCompare = Math.max(1, data.totalEstRevenueIdr, data.totalCpmIdr);
  const revWidthPct =
    data.totalEstRevenueIdr > 0
      ? Math.max(8, Math.round((data.totalEstRevenueIdr / maxCompare) * 100))
      : 0;
  const cpmWidthPct =
    data.totalCpmIdr > 0
      ? Math.max(8, Math.round((data.totalCpmIdr / maxCompare) * 100))
      : 0;

  const netToneBg = data.isSurplus
    ? EDITORIAL_PALETTE.successSoft
    : EDITORIAL_PALETTE.dangerSoft;
  const netToneFg = data.isSurplus
    ? EDITORIAL_PALETTE.successInk
    : EDITORIAL_PALETTE.danger;

  return (
    <VisualPosterFrame
      footerLeft={`Santer Workspace · Financial Forecasting Snapshot · ${data.studioId}`}
      footerRight={`Kurs Referensi ${formatEditorialIdr(data.fxRate)} / USD`}
    >
      <PosterHeaderStrip
        studioId={data.studioId}
        studioLogoUrl={data.studioLogoUrl}
        title="Financial Forecasting · Proyeksi Pendapatan & Struktur Biaya (CPM)"
        scopeBadge={`Omzet ${formatEditorialUsd(data.totalEstRevenueUsd)}`}
        platformBadge={`${data.paidPct}% CPM Paid`}
        periodLabel={data.activeMonth}
        picLabel={`Koordinator: ${data.coordinator}`}
      />

      {/* TOP ROW: LEFT 56% REVENUE VS CPM + TRANSFER STATUS | RIGHT 44% 6-CATEGORY DONUT */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '56fr 44fr',
          gap: 20,
        }}
      >
        {/* Left 56%: Comparison Bars + Net Profit Pill + Transfer Status */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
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
                fontSize: 16,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              Estimasi Pendapatan vs Pengeluaran (CPM)
            </span>

            <span
              style={{
                padding: '6px 14px',
                borderRadius: 999,
                backgroundColor: netToneBg,
                color: netToneFg,
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              {data.isSurplus ? 'Estimasi Laba: +' : 'Estimasi Defisit: '}
              {formatEditorialIdr(data.netProfitIdr)}
            </span>
          </div>

          {/* 2 Big Comparison Bars */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.inkSecondary,
                  }}
                >
                  Estimasi Pendapatan ({formatEditorialUsd(data.totalEstRevenueUsd)})
                </span>
                <span
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {formatEditorialIdr(data.totalEstRevenueIdr)}
                </span>
              </div>
              <div
                style={{
                  width: '100%',
                  height: 16,
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${revWidthPct}%`,
                    height: '100%',
                    borderRadius: 999,
                    backgroundColor: EDITORIAL_PALETTE.success,
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.inkSecondary,
                  }}
                >
                  Total Pengeluaran / CPM (6 Kategori)
                </span>
                <span
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.primary,
                  }}
                >
                  {formatEditorialIdr(data.totalCpmIdr)}
                </span>
              </div>
              <div
                style={{
                  width: '100%',
                  height: 16,
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${cpmWidthPct}%`,
                    height: '100%',
                    borderRadius: 999,
                    backgroundColor: EDITORIAL_PALETTE.primary,
                  }}
                />
              </div>
            </div>
          </div>

          <div
            style={{
              paddingTop: 14,
              borderTop: `1px solid ${EDITORIAL_PALETTE.border}`,
            }}
          >
            <StackedProportionBar
              title="Status Transfer Pengeluaran"
              segments={data.transferSegments}
              rightBadge={`${data.paidPct}% Terealisasi`}
            />
          </div>
        </div>

        {/* Right 44%: Donut Struktur Biaya (CPM) 6 Categories */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              Struktur Biaya (CPM)
            </span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Ringkasan 6 kategori utama tanpa rincian mikro
            </span>
          </div>

          <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
            <DonutBreakdownChart
              slices={data.categoryDonutSlices}
              centerValue={formatEditorialIdrCompact(data.totalCpmIdr)}
              centerLabel="Total CPM"
              size={196}
            />
          </div>
        </div>
      </div>

      {/* BOTTOM ROW: LEFT 50% TARGET LEVEL LADDER + KAS/EQUITY | RIGHT 50% TOP 5 REVENUE + NOTES */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '50fr 50fr',
          gap: 20,
        }}
      >
        {/* Left 50%: Target Level Ladder + Total Kas & Equity Quick Strip */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '22px 26px',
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
            }}
          >
            <span
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              Target Level Ladder
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Pencapaian Omzet terhadap Milestone
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {data.targetLadder.map((step, idx) => {
              const barColor = step.isReached
                ? EDITORIAL_PALETTE.success
                : idx === 0
                  ? EDITORIAL_PALETTE.primary
                  : idx === 1
                    ? EDITORIAL_PALETTE.blue
                    : EDITORIAL_PALETTE.indigo;

              return (
                <div
                  key={step.levelLabel}
                  style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: EDITORIAL_PALETTE.ink,
                        }}
                      >
                        {step.levelLabel}
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: EDITORIAL_PALETTE.inkMuted,
                        }}
                      >
                        · {step.subtitle}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: EDITORIAL_PALETTE.ink,
                        }}
                      >
                        {formatEditorialIdrCompact(step.targetIdr)}
                      </span>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 999,
                          backgroundColor: step.isReached
                            ? EDITORIAL_PALETTE.successSoft
                            : EDITORIAL_PALETTE.subtleSurface,
                          color: step.isReached
                            ? EDITORIAL_PALETTE.successInk
                            : EDITORIAL_PALETTE.inkSecondary,
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {step.isReached ? '✓ Tercapai' : `${step.achievedPct}%`}
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      width: '100%',
                      height: 9,
                      borderRadius: 999,
                      backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.max(step.achievedPct > 0 ? 5 : 0, step.achievedPct)}%`,
                        height: '100%',
                        borderRadius: 999,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quick Kas & Equity Strip */}
          <div
            style={{
              borderRadius: 14,
              backgroundColor: EDITORIAL_PALETTE.heroDark,
              color: EDITORIAL_PALETTE.heroText,
              padding: '12px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                Total Kas &amp; Equity Terverifikasi
              </span>
              <span style={{ fontSize: 18, fontWeight: 700 }}>
                {formatEditorialIdr(data.kasEquityStrip.totalEquityIdr)}
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                fontSize: 12,
                fontWeight: 600,
                color: EDITORIAL_PALETTE.heroSubtext,
              }}
            >
              <span>Kas {formatEditorialIdrCompact(data.kasEquityStrip.kasIdr)}</span>
              <span>·</span>
              <span>
                Non-Kas {formatEditorialIdrCompact(data.kasEquityStrip.nonKasEquityIdr)}
              </span>
            </div>
          </div>
        </div>

        {/* Right 50%: Top 5 Revenue Sources + Notes Koordinator */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '22px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                Top 5 Sumber Pendapatan
              </span>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                Akun &amp; Market
              </span>
            </div>

            <HorizontalRankedBarChart
              items={data.topRevenueSources}
              compact
              emptyMessage="Belum ada estimasi pendapatan tercatat."
            />
          </div>

          <div
            style={{
              borderRadius: 14,
              backgroundColor: EDITORIAL_PALETTE.canvas,
              border: `1px solid ${EDITORIAL_PALETTE.border}`,
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: EDITORIAL_PALETTE.primary,
              }}
            >
              Catatan Koordinator
            </span>
            {data.coordinatorNotes.map((note, idx) => (
              <span
                key={idx}
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.inkSecondary,
                  lineHeight: 1.35,
                }}
              >
                • {note}
              </span>
            ))}
          </div>
        </div>
      </div>
    </VisualPosterFrame>
  );
}

// ============================================================================
// 2. FINANCIAL FORECASTING VECTOR PDF (16:9 842x474pt @react-pdf/renderer)
// ============================================================================

function PdfFFHeader({
  data,
  subtitle,
  slideTag,
  fontFamily,
}: {
  data: FFVisualExportData;
  subtitle: string;
  slideTag: string;
  fontFamily: MonthlyReportFontFamily;
}) {
  return (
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
                Omzet {formatEditorialUsd(data.totalEstRevenueUsd)}
              </Text>
            </View>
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
                {data.paidPct}% CPM Paid
              </Text>
            </View>
          </View>
          <Text
            style={{
              fontFamily,
              fontWeight: 500,
              fontSize: 8,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            {clampText(subtitle, 76)}
          </Text>
        </View>
      </View>

      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 2.5,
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
                fontSize: 8,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              {clampText(data.activeMonth, 24)}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 7,
              paddingVertical: 2.5,
              borderRadius: 99,
              backgroundColor: EDITORIAL_PALETTE.subtleSurface,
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
              {slideTag}
            </Text>
          </View>
        </View>
        <Text
          style={{
            fontFamily,
            fontWeight: 500,
            fontSize: 7.5,
            color: EDITORIAL_PALETTE.inkMuted,
          }}
        >
          Koordinator: {clampText(data.coordinator, 28)}
        </Text>
      </View>
    </View>
  );
}

function PdfFFFooter({
  data,
  fontFamily,
}: {
  data: FFVisualExportData;
  fontFamily: MonthlyReportFontFamily;
}) {
  return (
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
        Santer Workspace · Financial Forecasting Vector Report · {clampText(data.studioId, 24)}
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
  );
}

export function FFVisualPdfDocument({
  data,
  fontFamily = 'Helvetica',
}: {
  data: FFVisualExportData;
  fontFamily?: MonthlyReportFontFamily;
}) {
  const totalSlides = data.includeSlide2 ? 2 : 1;
  const maxCompare = Math.max(1, data.totalEstRevenueIdr, data.totalCpmIdr);
  const revWidthPct =
    data.totalEstRevenueIdr > 0
      ? Math.max(8, Math.round((data.totalEstRevenueIdr / maxCompare) * 100))
      : 0;
  const cpmWidthPct =
    data.totalCpmIdr > 0
      ? Math.max(8, Math.round((data.totalCpmIdr / maxCompare) * 100))
      : 0;

  const netToneBg = data.isSurplus
    ? EDITORIAL_PALETTE.successSoft
    : EDITORIAL_PALETTE.dangerSoft;
  const netToneFg = data.isSurplus
    ? EDITORIAL_PALETTE.successInk
    : EDITORIAL_PALETTE.danger;

  const cappedRevenueSources = capFFRankedItemsForPdf(data.topRevenueSources);
  const cappedDonutSlices = capFFDonutSlicesForPdf(data.categoryDonutSlices);
  const cappedTargetLadder = data.targetLadder.slice(0, 3);
  const cappedTransferSegments = data.transferSegments.slice(0, 3);
  const { visibleNotes, overflowCount: overflowNotesCount } =
    capFFCoordinatorNotesForPdf(data.coordinatorNotes);
  const { visibleCards, overflowCardsCount } = capFFCategoryCardsForPdf(
    data.categoryCards
  );
  const slide2Subtitle =
    overflowCardsCount > 0
      ? `Ringkasan Eksekutif 6 Kategori Pengeluaran (CPM) · +${overflowCardsCount} kategori lainnya`
      : 'Ringkasan Eksekutif 6 Kategori Pengeluaran (CPM) & Pos Terbesar';

  return (
    <Document
      title={`Financial Forecasting — ${data.studioId} — ${data.activeMonth}`}
    >
      {/* SLIDE 1: VISUAL FINANCIAL FORECAST SUMMARY */}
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
        <View style={{ flex: 1, flexDirection: 'column', gap: 10, overflow: 'hidden' }}>
          <PdfFFHeader
            data={data}
            subtitle="Financial Forecasting · Proyeksi Pendapatan & Struktur Biaya (CPM)"
            slideTag={`Slide 1/${totalSlides}`}
            fontFamily={fontFamily}
          />

          {/* TOP ROW: LEFT 56% COMPARISON + TRANSFER | RIGHT 44% DONUT 6 CATEGORIES */}
          <View style={{ flexDirection: 'row', gap: 11, height: 174, overflow: 'hidden' }}>
            <View
              style={{
                width: '56%',
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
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
                  gap: 8,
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
                  Pendapatan vs Pengeluaran (CPM)
                </Text>
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2.5,
                    borderRadius: 99,
                    backgroundColor: netToneBg,
                  }}
                >
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 7.5,
                      color: netToneFg,
                    }}
                  >
                    {data.isSurplus ? 'Laba: +' : 'Defisit: '}
                    {formatEditorialIdrCompact(data.netProfitIdr)}
                  </Text>
                </View>
              </View>

              <View style={{ flexDirection: 'column', gap: 8 }}>
                <View style={{ flexDirection: 'column', gap: 3 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 8,
                        color: EDITORIAL_PALETTE.inkSecondary,
                      }}
                    >
                      Estimasi Pendapatan ({formatEditorialUsd(data.totalEstRevenueUsd)})
                    </Text>
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 10.5,
                        color: EDITORIAL_PALETTE.ink,
                      }}
                    >
                      {formatEditorialIdr(data.totalEstRevenueIdr)}
                    </Text>
                  </View>
                  <View
                    style={{
                      width: '100%',
                      height: 9,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        width: `${revWidthPct}%`,
                        height: '100%',
                        borderRadius: 99,
                        backgroundColor: EDITORIAL_PALETTE.success,
                      }}
                    />
                  </View>
                </View>

                <View style={{ flexDirection: 'column', gap: 3 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 8,
                        color: EDITORIAL_PALETTE.inkSecondary,
                      }}
                    >
                      Total Pengeluaran / CPM (6 Kategori)
                    </Text>
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 10.5,
                        color: EDITORIAL_PALETTE.primary,
                      }}
                    >
                      {formatEditorialIdr(data.totalCpmIdr)}
                    </Text>
                  </View>
                  <View
                    style={{
                      width: '100%',
                      height: 9,
                      borderRadius: 99,
                      backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        width: `${cpmWidthPct}%`,
                        height: '100%',
                        borderRadius: 99,
                        backgroundColor: EDITORIAL_PALETTE.primary,
                      }}
                    />
                  </View>
                </View>
              </View>

              <View
                style={{
                  paddingTop: 7,
                  borderTopWidth: 1,
                  borderTopColor: EDITORIAL_PALETTE.border,
                }}
              >
                <PdfStackedProportionBar
                  title="Status Transfer"
                  segments={cappedTransferSegments}
                  rightBadge={`${data.paidPct}% Paid`}
                  fontFamily={fontFamily}
                />
              </View>
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
                padding: 14,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View style={{ flexDirection: 'column', gap: 2 }}>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 700,
                    fontSize: 9.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  Struktur Biaya (CPM)
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 500,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  Porsi pengeluaran per 6 kategori utama
                </Text>
              </View>

              <PdfDonutBreakdownChart
                slices={cappedDonutSlices}
                centerValue={formatEditorialIdrCompact(data.totalCpmIdr)}
                centerLabel="Total CPM"
                size={116}
                fontFamily={fontFamily}
              />
            </View>
          </View>

          {/* BOTTOM ROW: LEFT 50% TARGET LEVEL LADDER + KAS/EQUITY | RIGHT 50% TOP REVENUE + NOTES */}
          <View style={{ flex: 1, flexDirection: 'row', gap: 11, overflow: 'hidden' }}>
            <View
              style={{
                width: '50%',
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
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
                  Target Level Ladder
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  Milestone Studio
                </Text>
              </View>

              <View style={{ flexDirection: 'column', gap: 7 }}>
                {cappedTargetLadder.map((step, idx) => {
                  const barColor = step.isReached
                    ? EDITORIAL_PALETTE.success
                    : idx === 0
                      ? EDITORIAL_PALETTE.primary
                      : idx === 1
                        ? EDITORIAL_PALETTE.blue
                        : EDITORIAL_PALETTE.indigo;

                  return (
                    <View
                      key={step.levelLabel}
                      style={{ flexDirection: 'column', gap: 3 }}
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
                            fontSize: 8,
                            color: EDITORIAL_PALETTE.ink,
                          }}
                        >
                          {clampText(step.levelLabel, 22)}{' '}
                          <Text
                            style={{
                              fontFamily,
                              fontWeight: 500,
                              fontSize: 7.5,
                              color: EDITORIAL_PALETTE.inkMuted,
                            }}
                          >
                            · {clampText(step.subtitle, 28)}
                          </Text>
                        </Text>

                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <Text
                            style={{
                              fontFamily,
                              fontWeight: 700,
                              fontSize: 8,
                              color: EDITORIAL_PALETTE.ink,
                            }}
                          >
                            {formatEditorialIdrCompact(step.targetIdr)}
                          </Text>
                          <Text
                            style={{
                              fontFamily,
                              fontWeight: 700,
                              fontSize: 7.5,
                              color: step.isReached
                                ? EDITORIAL_PALETTE.successInk
                                : EDITORIAL_PALETTE.inkMuted,
                            }}
                          >
                            ({step.isReached ? '✓' : `${step.achievedPct}%`})
                          </Text>
                        </View>
                      </View>

                      <View
                        style={{
                          width: '100%',
                          height: 5.5,
                          borderRadius: 99,
                          backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                          overflow: 'hidden',
                        }}
                      >
                        <View
                          style={{
                            width: `${Math.max(step.achievedPct > 0 ? 5 : 0, step.achievedPct)}%`,
                            height: '100%',
                            borderRadius: 99,
                            backgroundColor: barColor,
                          }}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>

              <View
                style={{
                  borderRadius: 9,
                  backgroundColor: EDITORIAL_PALETTE.heroDark,
                  paddingHorizontal: 11,
                  paddingVertical: 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flexDirection: 'column', gap: 1 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 6.5,
                      color: EDITORIAL_PALETTE.heroSubtext,
                      textTransform: 'uppercase',
                    }}
                  >
                    TOTAL KAS &amp; EQUITY
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 10.5,
                      color: EDITORIAL_PALETTE.heroText,
                    }}
                  >
                    {formatEditorialIdr(data.kasEquityStrip.totalEquityIdr)}
                  </Text>
                </View>

                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.heroSubtext,
                  }}
                >
                  Kas {formatEditorialIdrCompact(data.kasEquityStrip.kasIdr)} · Non-Kas{' '}
                  {formatEditorialIdrCompact(data.kasEquityStrip.nonKasEquityIdr)}
                </Text>
              </View>
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
                padding: 11,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View style={{ flexDirection: 'column', gap: 5, overflow: 'hidden' }}>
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
                    Top Sumber Pendapatan
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 600,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.inkMuted,
                    }}
                  >
                    Akun &amp; Market
                  </Text>
                </View>

                <PdfHorizontalRankedBarChart
                  items={cappedRevenueSources}
                  fontFamily={fontFamily}
                  emptyMessage="Belum ada sumber pendapatan tercatat."
                />
              </View>

              <View
                style={{
                  borderRadius: 9,
                  backgroundColor: EDITORIAL_PALETTE.canvas,
                  borderWidth: 1,
                  borderColor: EDITORIAL_PALETTE.border,
                  paddingHorizontal: 9,
                  paddingVertical: 5.5,
                  maxHeight: 58,
                  flexDirection: 'column',
                  gap: 2,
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
                      fontSize: 7,
                      color: EDITORIAL_PALETTE.primary,
                      textTransform: 'uppercase',
                    }}
                  >
                    CATATAN KOORDINATOR
                  </Text>
                  {overflowNotesCount > 0 ? (
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 6.8,
                        color: EDITORIAL_PALETTE.inkMuted,
                      }}
                    >
                      +{overflowNotesCount} lainnya
                    </Text>
                  ) : null}
                </View>
                {visibleNotes.map((note, idx) => (
                  <Text
                    key={idx}
                    style={{
                      fontFamily,
                      fontWeight: 500,
                      fontSize: 7.4,
                      color: EDITORIAL_PALETTE.inkSecondary,
                      lineHeight: 1.25,
                    }}
                  >
                    • {note}
                  </Text>
                ))}
              </View>
            </View>
          </View>
        </View>

        <PdfFFFooter data={data} fontFamily={fontFamily} />
      </Page>

      {/* SLIDE 2: CLEAN 6-CATEGORY EXECUTIVE SUMMARY CARDS */}
      {data.includeSlide2 ? (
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
          <View style={{ flex: 1, flexDirection: 'column', gap: 10, overflow: 'hidden' }}>
            <PdfFFHeader
              data={data}
              subtitle={slide2Subtitle}
              slideTag="Slide 2/2"
              fontFamily={fontFamily}
            />

            {/* 2 Columns x 3 Rows Clean Category Cards */}
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignContent: 'space-between',
                rowGap: 10,
                overflow: 'hidden',
              }}
            >
              {visibleCards.map((card) => (
                <View
                  key={card.category}
                  style={{
                    width: '49.1%',
                    height: '31.5%',
                    borderRadius: 12,
                    backgroundColor: EDITORIAL_PALETTE.card,
                    borderWidth: 1,
                    borderColor: EDITORIAL_PALETTE.border,
                    paddingHorizontal: 13,
                    paddingVertical: 9,
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    overflow: 'hidden',
                  }}
                >
                  <View style={{ flexDirection: 'column', gap: 4 }}>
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
                        }}
                      >
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: card.color,
                          }}
                        />
                        <Text
                          style={{
                            fontFamily,
                            fontWeight: 700,
                            fontSize: 9.5,
                            color: EDITORIAL_PALETTE.ink,
                          }}
                        >
                          {clampText(card.category, 22)}
                        </Text>
                        <Text
                          style={{
                            fontFamily,
                            fontWeight: 500,
                            fontSize: 7.5,
                            color: EDITORIAL_PALETTE.inkMuted,
                          }}
                        >
                          ({card.itemCount} pos)
                        </Text>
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
                            fontFamily,
                            fontWeight: 700,
                            fontSize: 9.5,
                            color: EDITORIAL_PALETTE.ink,
                          }}
                        >
                          {formatEditorialIdrCompact(card.totalIdr)}
                        </Text>
                        <Text
                          style={{
                            fontFamily,
                            fontWeight: 600,
                            fontSize: 7.5,
                            color: EDITORIAL_PALETTE.inkMuted,
                          }}
                        >
                          ({card.sharePct}%)
                        </Text>
                      </View>
                    </View>

                    {/* Paid Ratio Bar */}
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <View
                        style={{
                          flex: 1,
                          height: 4.5,
                          borderRadius: 99,
                          backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                          overflow: 'hidden',
                        }}
                      >
                        <View
                          style={{
                            width: `${card.paidPct}%`,
                            height: '100%',
                            borderRadius: 99,
                            backgroundColor: EDITORIAL_PALETTE.success,
                          }}
                        />
                      </View>
                      <Text
                        style={{
                          fontFamily,
                          fontWeight: 600,
                          fontSize: 7.2,
                          color: EDITORIAL_PALETTE.inkMuted,
                        }}
                      >
                        {card.paidPct}% Paid
                      </Text>
                    </View>
                  </View>

                  {/* Top 3 Largest Items (+ overflow indicator) */}
                  <View style={{ flexDirection: 'column', gap: 2, overflow: 'hidden' }}>
                    {card.visibleTopItems.length === 0 ? (
                      <Text
                        style={{
                          fontFamily,
                          fontWeight: 500,
                          fontSize: 7.8,
                          color: EDITORIAL_PALETTE.inkMuted,
                        }}
                      >
                        Tidak ada pengeluaran pada kategori ini.
                      </Text>
                    ) : (
                      <>
                        {card.visibleTopItems.map((it, idx) => (
                          <View
                            key={`${it.label}-${idx}`}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                            }}
                          >
                            <Text
                              style={{
                                fontFamily,
                                fontWeight: 500,
                                fontSize: 7.8,
                                color: EDITORIAL_PALETTE.inkSecondary,
                              }}
                            >
                              {clampText(it.label, 30)}
                            </Text>
                            <Text
                              style={{
                                fontFamily,
                                fontWeight: 700,
                                fontSize: 7.8,
                                color: EDITORIAL_PALETTE.ink,
                              }}
                            >
                              {formatEditorialIdrCompact(it.amountIdr)}
                            </Text>
                          </View>
                        ))}
                        {card.overflowItemsCount > 0 ? (
                          <Text
                            style={{
                              fontFamily,
                              fontWeight: 600,
                              fontSize: 7,
                              color: EDITORIAL_PALETTE.inkMuted,
                            }}
                          >
                            +{card.overflowItemsCount} lainnya
                          </Text>
                        ) : null}
                      </>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </View>

          <PdfFFFooter data={data} fontFamily={fontFamily} />
        </Page>
      ) : null}
    </Document>
  );
}

// ============================================================================
// 3. EXPORT RUNNERS
// ============================================================================

export async function exportFFVisualPng(
  input: FFVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const data = buildFFVisualExportData(input);
  await renderPosterToPng(<FFVisualPoster data={data} />, fileNameBase);
}

export async function exportFFVisualPdf(
  input: FFVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : undefined;
  const fontFamily = registerMonthlyReportFonts(origin);
  const studioLogoUrl = await preloadImageForPdfRenderer(input.studioLogoUrl);
  const data = buildFFVisualExportData({
    ...input,
    studioLogoUrl,
  });
  await renderVectorPdf(
    <FFVisualPdfDocument data={data} fontFamily={fontFamily} />,
    fileNameBase
  );
}
