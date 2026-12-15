'use client';

import React from 'react';
import {
  buildMonthlyVisualExportData,
  EDITORIAL_PALETTE,
  formatEditorialIdr,
  formatEditorialUsd,
  type MonthlyVisualExportData,
  type MonthlyVisualExportInput,
} from '@/lib/visual-export-data';
import { renderPosterToPng } from '@/lib/visual-export-runner';
import {
  DonutBreakdownChart,
  PosterHeaderStrip,
  VerticalBarChart,
  VisualPosterFrame,
} from '@/components/reports/visual-export-kit';

export function MonthlyVisualPoster({
  data,
}: {
  data: MonthlyVisualExportData;
}) {
  const labaColor = data.heroKpis.isSurplus
    ? EDITORIAL_PALETTE.successInk
    : EDITORIAL_PALETTE.danger;
  const labaPillBg = data.heroKpis.isSurplus
    ? EDITORIAL_PALETTE.successSoft
    : EDITORIAL_PALETTE.dangerSoft;

  return (
    <VisualPosterFrame
      footerLeft={`Santer Workspace · Monthly Visual Summary · ${data.studioId} (${data.niche})`}
      footerRight={`Kurs Referensi ${formatEditorialIdr(data.fxRate)} / USD`}
    >
      <PosterHeaderStrip
        studioId={data.studioId}
        studioLogoUrl={data.studioLogoUrl}
        title={`Monthly Report · ${data.niche}`}
        scopeBadge={`${data.teamSize} Anggota Tim`}
        periodLabel={data.activeMonth}
        picLabel={`Koordinator: ${data.coordinator}`}
      />

      {/* TOP 3 HERO CARDS: TOTAL OMZET ($) | KAS + EKUITAS (Rp) | ESTIMASI LABA (Rp) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 20,
        }}
      >
        {/* Card 1: Dark Editorial Hero — Total Omzet */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.heroDark,
            color: EDITORIAL_PALETTE.heroText,
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10,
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
                padding: '3px 10px',
                borderRadius: 999,
                backgroundColor: EDITORIAL_PALETTE.heroDarkMuted,
                color: EDITORIAL_PALETTE.heroText,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {data.activeMonth}
            </span>
          </div>

          <span
            style={{
              fontSize: 40,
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

        {/* Card 2: Kas + Ekuitas */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10,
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
            Kas + Ekuitas
          </span>

          <span
            style={{
              fontSize: 34,
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: '-0.025em',
              color: EDITORIAL_PALETTE.ink,
            }}
          >
            {formatEditorialIdr(data.heroKpis.kasEquityIdr)}
          </span>

          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Saldo likuid &amp; aset tertahan terverifikasi
          </span>
        </div>

        {/* Card 3: Estimasi Laba / Defisit */}
        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10,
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
                fontWeight: 700,
                letterSpacing: '0.07em',
                textTransform: 'uppercase',
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Estimasi Laba
            </span>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                backgroundColor: labaPillBg,
                color: labaColor,
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              {data.heroKpis.isSurplus ? 'Surplus' : 'Defisit'}
            </span>
          </div>

          <span
            style={{
              fontSize: 34,
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: '-0.025em',
              color: labaColor,
            }}
          >
            {data.heroKpis.estimasiLabaIdr >= 0 ? '+' : ''}
            {formatEditorialIdr(data.heroKpis.estimasiLabaIdr)}
          </span>

          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            Beban CPM {formatEditorialIdr(data.heroKpis.cpmIdr)}
          </span>
        </div>
      </div>

      {/* BENTO MAIN ROW: LEFT 56% GROWTH 4 BULAN + RIGHT 44% OMZET PER MARKET DONUT */}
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
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span
                style={{
                  fontSize: 17,
                  fontWeight: 700,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                Growth Omzet 4 Bulan
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: EDITORIAL_PALETTE.inkMuted,
                }}
              >
                Perbandingan tren pendapatan lintas periode berjalan
              </span>
            </div>

            <span
              style={{
                padding: '6px 14px',
                borderRadius: 999,
                backgroundColor:
                  data.momGrowthPct >= 0
                    ? EDITORIAL_PALETTE.successSoft
                    : EDITORIAL_PALETTE.dangerSoft,
                color:
                  data.momGrowthPct >= 0
                    ? EDITORIAL_PALETTE.successInk
                    : EDITORIAL_PALETTE.danger,
                fontSize: 13,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {data.momBadgeLabel}
            </span>
          </div>

          <VerticalBarChart data={data.growthBars} height={330} />
        </div>

        <div
          style={{
            borderRadius: 20,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            padding: '26px 30px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 18,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span
              style={{
                fontSize: 17,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.ink,
              }}
            >
              Omzet per Market
            </span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: EDITORIAL_PALETTE.inkMuted,
              }}
            >
              Distribusi kontribusi platform di {data.studioId}
            </span>
          </div>

          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <DonutBreakdownChart
              slices={data.marketDonutSlices}
              centerValue={formatEditorialUsd(data.heroKpis.totalOmzetUsd)}
              centerLabel="Total Omzet"
              size={220}
            />
          </div>

          <div
            style={{
              paddingTop: 14,
              borderTop: `1px solid ${EDITORIAL_PALETTE.border}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 12,
              fontWeight: 600,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            <span>Platform Aktif: {data.marketDonutSlices.length} market</span>
            <span>{data.topAccountRanked.length} kelompok akun tercatat</span>
          </div>
        </div>
      </div>
    </VisualPosterFrame>
  );
}

export async function exportMonthlyVisualPng(
  input: MonthlyVisualExportInput,
  fileNameBase: string
): Promise<void> {
  const data = buildMonthlyVisualExportData(input);
  await renderPosterToPng(<MonthlyVisualPoster data={data} />, fileNameBase);
}
