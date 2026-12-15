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
  buildEquityVisualExportData,
  EDITORIAL_PALETTE,
  formatEditorialIdr,
  formatEditorialIdrCompact,
  formatEditorialUsd,
  type DonutSliceDatum,
  type EquityVisualExportData,
  type EquityVisualExportInput,
  type RankedBarDatum,
} from '@/lib/visual-export-data';
import { renderPosterToPng, renderVectorPdf } from '@/lib/visual-export-runner';
import {
  DonutBreakdownChart,
  HorizontalRankedBarChart,
  PosterHeaderStrip,
  RingGaugeChart,
  StackedProportionBar,
  VisualPosterFrame,
} from '@/components/reports/visual-export-kit';
import {
  PdfDonutBreakdownChart,
  PdfHorizontalRankedBarChart,
  PdfRingGaugeChart,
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

export const PDF_EQUITY_MAX_DONUT_SLICES = 6;
export const PDF_EQUITY_MAX_RANKED_ROWS = 5;
export const PDF_EQUITY_MAX_COMPOSITION_SEGMENTS = 4;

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

export function capEquityDonutSlicesForPdf(
  slices: readonly DonutSliceDatum[],
  maxSlices: number = PDF_EQUITY_MAX_DONUT_SLICES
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

export function capEquityRankedBalancesForPdf(
  items: readonly RankedBarDatum[],
  maxRows: number = PDF_EQUITY_MAX_RANKED_ROWS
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
      formattedValue: formatEditorialIdr(othersVal),
      sharePct: totalVal > 0 ? Math.round((othersVal / totalVal) * 100) : 0,
      subtitle: `${overflow.length} item lainnya`,
      isOthersAggregate: true,
    },
  ];
}

// ============================================================================
// 1. EQUITY VISUAL POSTER (1600x900 @2x RETINA PNG)
// ============================================================================

export function EquityVisualPoster({ data }: { data: EquityVisualExportData }) {
  return (
    <VisualPosterFrame
      footerLeft={`Santer Workspace · Posisi Kas & Ekuitas · ${data.studioId}`}
      footerRight={`Kurs Referensi ${formatEditorialIdr(data.fxRate)} / USD`}
    >
      <PosterHeaderStrip
        studioId={data.studioId}
        studioLogoUrl={data.studioLogoUrl}
        title="Posisi Kas & Ekuitas · Verifikasi Aset Studio"
        scopeBadge={`${data.verification.totalCount} Pos Saldo`}
        platformBadge={`${data.verification.totalScreenshots} Bukti SS`}
        periodLabel={data.activeMonth}
        picLabel={`Koordinator: ${data.coordinator}`}
      />

      {/* TOP HERO ROW: LEFT 58% DARK WEALTH COMPOSITION + RIGHT 42% SS VERIFICATION GAUGE */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '58fr 42fr',
          gap: 20,
        }}
      >
        {/* Left 58%: Dark Editorial Card */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.heroDark,
            color: EDITORIAL_PALETTE.heroText,
            padding: '26px 30px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                Total Kekayaan / Equity Terverifikasi
              </span>
              <span
                style={{
                  fontSize: 40,
                  fontWeight: 700,
                  lineHeight: 1.05,
                  letterSpacing: '-0.03em',
                  color: EDITORIAL_PALETTE.heroText,
                }}
              >
                {formatEditorialIdr(data.totalEquityIdr)}
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.heroSubtext,
                }}
              >
                ≈ {formatEditorialUsd(data.totalEquityUsd)} bersih setelah kewajiban
              </span>
            </div>

            <span
              style={{
                padding: '6px 14px',
                borderRadius: 999,
                backgroundColor: EDITORIAL_PALETTE.heroDarkMuted,
                color: EDITORIAL_PALETTE.heroText,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              Kas Likuid {formatEditorialIdrCompact(data.kasBankIdr)}
            </span>
          </div>

          <div
            style={{
              paddingTop: 14,
              borderTop: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <StackedProportionBar
              title="Komposisi Kekayaan"
              segments={data.compositionSegments}
              darkSurface
            />
          </div>
        </div>

        {/* Right 42%: White Card — Status Verifikasi Bukti SS */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '26px 28px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 22,
          }}
        >
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 14,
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
                Status Verifikasi Bukti SS
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                {data.verification.validCount} dari {data.verification.totalCount} pos telah valid
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div
                style={{
                  borderRadius: 12,
                  backgroundColor: EDITORIAL_PALETTE.successSoft,
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.successInk,
                  }}
                >
                  ✓ Pos Terverifikasi
                </span>
                <span
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.successInk,
                  }}
                >
                  {data.verification.validCount} Pos
                </span>
              </div>

              <div
                style={{
                  borderRadius: 12,
                  backgroundColor: EDITORIAL_PALETTE.warningSoft,
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.warningInk,
                  }}
                >
                  Menunggu Bukti SS
                </span>
                <span
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.warningInk,
                  }}
                >
                  {data.verification.pendingCount} Pos
                </span>
              </div>
            </div>
          </div>

          <RingGaugeChart
            pct={data.verification.validPct}
            caption={`${data.verification.validCount}/${data.verification.totalCount} Valid`}
            size={156}
            strokeWidth={14}
          />
        </div>
      </div>

      {/* BOTTOM VISUAL ROW: LEFT 46% DONUT SEBARAN ASET + RIGHT 54% SALDO UTAMA PER REKENING/MARKET */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '46fr 54fr',
          gap: 20,
        }}
      >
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
              Sebaran Aset
            </span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Proporsi rekening bank operasional &amp; akun market
            </span>
          </div>

          <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
            <DonutBreakdownChart
              slices={data.assetDonutSlices}
              centerValue={formatEditorialIdrCompact(
                data.kasBankIdr + data.danaTertahanIdr + data.piutangIdr
              )}
              centerLabel="Total Aset"
              size={200}
            />
          </div>
        </div>

        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 28px',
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
              Saldo Utama per Rekening / Market
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Top Pos &amp; Status Validasi
            </span>
          </div>

          <HorizontalRankedBarChart
            items={data.accountBalanceRanked}
            compact
            emptyMessage="Belum ada pos saldo tercatat pada studio ini."
          />
        </div>
      </div>
    </VisualPosterFrame>
  );
}

// ============================================================================
// 2. EQUITY VECTOR PDF DOCUMENT (16:9 842x474pt @react-pdf/renderer)
// ============================================================================

export function EquityVisualPdfDocument({
  data,
  fontFamily = 'Helvetica',
}: {
  data: EquityVisualExportData;
  fontFamily?: MonthlyReportFontFamily;
}) {
  const cappedComposition = data.compositionSegments.slice(
    0,
    PDF_EQUITY_MAX_COMPOSITION_SEGMENTS
  );
  const cappedAssetSlices = capEquityDonutSlicesForPdf(data.assetDonutSlices);
  const cappedBalanceRanked = capEquityRankedBalancesForPdf(
    data.accountBalanceRanked
  );

  return (
    <Document
      title={`Posisi Kas & Ekuitas — ${data.studioId} — ${data.activeMonth}`}
    >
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
                      {data.verification.totalCount} Pos Saldo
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
                      {data.verification.totalScreenshots} Bukti SS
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
                  Posisi Kas &amp; Ekuitas · Verifikasi Aset Studio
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
                  {clampText(data.activeMonth, 24)}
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
                Koordinator: {clampText(data.coordinator, 28)}
              </Text>
            </View>
          </View>

          {/* TOP HERO ROW: LEFT 58% DARK CARD + RIGHT 42% WHITE CARD */}
          <View style={{ flexDirection: 'row', gap: 11, height: 158, overflow: 'hidden' }}>
            <View
              style={{
                width: '58%',
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.heroDark,
                padding: 16,
                flexDirection: 'column',
                justifyContent: 'space-between',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flexDirection: 'column', gap: 3 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.heroSubtext,
                      textTransform: 'uppercase',
                    }}
                  >
                    TOTAL KEKAYAAN / EQUITY TERVERIFIKASI
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 22,
                      color: EDITORIAL_PALETTE.heroText,
                    }}
                  >
                    {formatEditorialIdr(data.totalEquityIdr)}
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 500,
                      fontSize: 8,
                      color: EDITORIAL_PALETTE.heroSubtext,
                    }}
                  >
                    ≈ {formatEditorialUsd(data.totalEquityUsd)} bersih setelah kewajiban
                  </Text>
                </View>

                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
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
                    Kas {formatEditorialIdrCompact(data.kasBankIdr)}
                  </Text>
                </View>
              </View>

              <View
                style={{
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderTopColor: '#332A3C',
                }}
              >
                <PdfStackedProportionBar
                  title="Komposisi Kekayaan"
                  segments={cappedComposition}
                  darkSurface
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
                padding: 15,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  flex: 1,
                  height: '100%',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flexDirection: 'column', gap: 2 }}>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 700,
                      fontSize: 10,
                      color: EDITORIAL_PALETTE.ink,
                    }}
                  >
                    Status Verifikasi Bukti SS
                  </Text>
                  <Text
                    style={{
                      fontFamily,
                      fontWeight: 500,
                      fontSize: 7.5,
                      color: EDITORIAL_PALETTE.inkMuted,
                    }}
                  >
                    {data.verification.validCount}/{data.verification.totalCount} pos telah valid
                  </Text>
                </View>

                <View style={{ flexDirection: 'column', gap: 6 }}>
                  <View
                    style={{
                      borderRadius: 8,
                      backgroundColor: EDITORIAL_PALETTE.successSoft,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 8,
                        color: EDITORIAL_PALETTE.successInk,
                      }}
                    >
                      ✓ Valid
                    </Text>
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 9,
                        color: EDITORIAL_PALETTE.successInk,
                      }}
                    >
                      {data.verification.validCount} Pos
                    </Text>
                  </View>

                  <View
                    style={{
                      borderRadius: 8,
                      backgroundColor: EDITORIAL_PALETTE.warningSoft,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 8,
                        color: EDITORIAL_PALETTE.warningInk,
                      }}
                    >
                      Pending SS
                    </Text>
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 700,
                        fontSize: 9,
                        color: EDITORIAL_PALETTE.warningInk,
                      }}
                    >
                      {data.verification.pendingCount} Pos
                    </Text>
                  </View>
                </View>
              </View>

              <PdfRingGaugeChart
                pct={data.verification.validPct}
                caption={`${data.verification.validCount}/${data.verification.totalCount} Valid`}
                size={90}
                strokeWidth={8.5}
                fontFamily={fontFamily}
              />
            </View>
          </View>

          {/* BOTTOM VISUAL ROW: LEFT 46% DONUT SEBARAN ASET + RIGHT 54% SALDO UTAMA */}
          <View style={{ flex: 1, flexDirection: 'row', gap: 11, overflow: 'hidden' }}>
            <View
              style={{
                width: '46%',
                borderRadius: 14,
                backgroundColor: EDITORIAL_PALETTE.card,
                borderWidth: 1,
                borderColor: EDITORIAL_PALETTE.border,
                padding: 13,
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
                    fontSize: 10,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  Sebaran Aset
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 500,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  Proporsi rekening bank &amp; akun market
                </Text>
              </View>

              <PdfDonutBreakdownChart
                slices={cappedAssetSlices}
                centerValue={formatEditorialIdrCompact(
                  data.kasBankIdr + data.danaTertahanIdr + data.piutangIdr
                )}
                centerLabel="Total Aset"
                size={122}
                fontFamily={fontFamily}
              />
            </View>

            <View
              style={{
                flex: 1,
                borderRadius: 14,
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
                  marginBottom: 3,
                }}
              >
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 700,
                    fontSize: 10,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  Saldo Utama per Rekening / Market
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 7.5,
                    color: EDITORIAL_PALETTE.inkMuted,
                  }}
                >
                  Status Validasi
                </Text>
              </View>

              <PdfHorizontalRankedBarChart
                items={cappedBalanceRanked}
                fontFamily={fontFamily}
                emptyMessage="Belum ada pos saldo tercatat pada studio ini."
              />
            </View>
          </View>
        </View>

        {/* Footer */}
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
            Santer Workspace · Posisi Kas &amp; Ekuitas Vector Report · {clampText(data.studioId, 24)}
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
// 3. EXPORT RUNNERS
// ============================================================================

export async function exportEquityVisualPng(
  input: EquityVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const data = buildEquityVisualExportData(input);
  await renderPosterToPng(<EquityVisualPoster data={data} />, fileNameBase);
}

export async function exportEquityVisualPdf(
  input: EquityVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : undefined;
  const fontFamily = registerMonthlyReportFonts(origin);
  const studioLogoUrl = await preloadImageForPdfRenderer(input.studioLogoUrl);
  const data = buildEquityVisualExportData({
    ...input,
    studioLogoUrl,
  });
  await renderVectorPdf(
    <EquityVisualPdfDocument data={data} fontFamily={fontFamily} />,
    fileNameBase
  );
}
