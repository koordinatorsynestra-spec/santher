'use client';

import React from 'react';
import {
  buildWeeklyVisualExportData,
  EDITORIAL_PALETTE,
  formatEditorialIdr,
  formatEditorialUsd,
  type WeeklyVisualExportData,
  type WeeklyVisualExportInput,
} from '@/lib/visual-export-data';
import { renderPosterToPng } from '@/lib/visual-export-runner';
import {
  HorizontalRankedBarChart,
  PosterHeaderStrip,
  StackedProportionBar,
  VerticalBarChart,
  VisualPosterFrame,
} from '@/components/reports/visual-export-kit';

export function WeeklyVisualPoster({ data }: { data: WeeklyVisualExportData }) {
  return (
    <VisualPosterFrame
      footerLeft={`Santer Workspace · Weekly Visual Report · ${data.studioId}`}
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

      {/* TOP ROW: 3 HERO KPI CARDS ONLY */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 20,
        }}
      >
        {/* Card 1 (Dark Hero): Total Omzet */}
        <div
          style={{
            borderRadius: 18,
            backgroundColor: EDITORIAL_PALETTE.heroDark,
            color: EDITORIAL_PALETTE.heroText,
            padding: '22px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: EDITORIAL_PALETTE.heroSubtext,
            }}
          >
            Total Omzet
          </span>
          <span
            style={{
              fontSize: 38,
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: '-0.03em',
              color: EDITORIAL_PALETTE.heroText,
            }}
          >
            {formatEditorialUsd(data.heroKpis.totalOmzetUsd)}
          </span>
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.heroSubtext,
            }}
          >
            ≈ {formatEditorialIdr(data.heroKpis.totalOmzetIdr)}
          </span>
        </div>

        {/* Card 2: Rata-rata / Minggu */}
        <div
          style={{
            borderRadius: 18,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '22px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Rata-rata / Minggu
          </span>
          <span
            style={{
              fontSize: 36,
              fontWeight: 700,
              lineHeight: 1.05,
              letterSpacing: '-0.03em',
              color: EDITORIAL_PALETTE.ink,
            }}
          >
            {formatEditorialUsd(data.heroKpis.avgPerWeekUsd)}
          </span>
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Dihitung dari {Math.max(1, data.heroKpis.activeWeeksCount)} minggu aktif
          </span>
        </div>

        {/* Card 3: Pipeline Order (Done vs Aktif) */}
        <div
          style={{
            borderRadius: 18,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '22px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Pipeline Order
          </span>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <span
              style={{
                fontSize: 34,
                fontWeight: 700,
                lineHeight: 1.05,
                color: EDITORIAL_PALETTE.success,
              }}
            >
              {data.heroKpis.doneCount}{' '}
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                Done
              </span>
            </span>
            <span style={{ color: EDITORIAL_PALETTE.borderStrong, fontSize: 22 }}>
              /
            </span>
            <span
              style={{
                fontSize: 34,
                fontWeight: 700,
                lineHeight: 1.05,
                color: EDITORIAL_PALETTE.primary,
              }}
            >
              {data.heroKpis.activeQueueCount}{' '}
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                Aktif
              </span>
            </span>
          </div>
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Potensi antrean {formatEditorialUsd(data.heroKpis.potentialQueueUsd)}
          </span>
        </div>
      </div>

      {/* MIDDLE BENTO: LEFT 56% W1-W4 BAR + RIGHT 44% RANKED ACCOUNTS / PRODUCTS */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: '56fr 44fr',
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
              Performa Mingguan (W1 – W4)
            </span>
            <span
              style={{
                padding: '4px 12px',
                borderRadius: 999,
                backgroundColor: EDITORIAL_PALETTE.primarySoft,
                color: EDITORIAL_PALETTE.primary,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {data.periodLabel}
            </span>
          </div>

          <VerticalBarChart data={data.weeklyBars} height={240} />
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
              {data.rankedTitle}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Kontribusi Omzet
            </span>
          </div>

          <HorizontalRankedBarChart items={data.rankedItems} />
        </div>
      </div>

      {/* BOTTOM STRIP: STACKED STATUS BAR + 1-LINE HIGHLIGHT NOTE */}
      <div
        style={{
          borderRadius: 18,
          backgroundColor: EDITORIAL_PALETTE.card,
          border: `1px solid ${EDITORIAL_PALETTE.border}`,
          padding: '18px 26px',
          display: 'grid',
          gridTemplateColumns: '62fr 38fr',
          alignItems: 'center',
          gap: 24,
        }}
      >
        <StackedProportionBar
          title="Distribusi Status Pekerjaan"
          segments={data.statusSegments}
        />

        <div
          style={{
            borderLeft: `1px solid ${EDITORIAL_PALETTE.border}`,
            paddingLeft: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: EDITORIAL_PALETTE.primary,
            }}
          >
            Sorotan Eksekutif
          </span>
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkSecondary,
              lineHeight: 1.4,
            }}
          >
            {data.highlightNote}
          </span>
        </div>
      </div>
    </VisualPosterFrame>
  );
}

export async function exportWeeklyVisualPng(
  input: WeeklyVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const data = buildWeeklyVisualExportData(input);
  await renderPosterToPng(<WeeklyVisualPoster data={data} />, fileNameBase);
}
