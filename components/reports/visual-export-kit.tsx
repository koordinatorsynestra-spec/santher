'use client';

import React from 'react';
import {
  CHART_PALETTE,
  describeSvgArcPath,
  EDITORIAL_PALETTE,
  formatEditorialUsd,
  type DonutSliceDatum,
  type ProportionSegmentDatum,
  type RankedBadgeTone,
  type RankedBarDatum,
  type VerticalBarDatum,
} from '@/lib/visual-export-data';

const FONT_STACK =
  '"Geist", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function getMonogram(label: string): string {
  return (
    label
      .replace(/[^A-Za-z0-9 ]/g, '')
      .trim()
      .slice(0, 2)
      .toUpperCase() || 'CL'
  );
}

function getBadgeStyle(tone?: RankedBadgeTone): {
  bg: string;
  fg: string;
} {
  if (tone === 'success') {
    return {
      bg: EDITORIAL_PALETTE.successSoft,
      fg: EDITORIAL_PALETTE.successInk,
    };
  }
  if (tone === 'warning') {
    return {
      bg: EDITORIAL_PALETTE.warningSoft,
      fg: EDITORIAL_PALETTE.warningInk,
    };
  }
  if (tone === 'primary') {
    return {
      bg: EDITORIAL_PALETTE.primarySoft,
      fg: EDITORIAL_PALETTE.primary,
    };
  }
  return {
    bg: EDITORIAL_PALETTE.subtleSurface,
    fg: EDITORIAL_PALETTE.inkSecondary,
  };
}

export interface VisualPosterFrameProps {
  children: React.ReactNode;
  footerLeft?: string;
  footerRight?: string;
}

export function VisualPosterFrame({
  children,
  footerLeft = 'Santer Workspace · Executive Visual Report',
  footerRight,
}: VisualPosterFrameProps) {
  return (
    <div
      style={{
        width: 1600,
        height: 900,
        boxSizing: 'border-box',
        backgroundColor: EDITORIAL_PALETTE.canvas,
        color: EDITORIAL_PALETTE.ink,
        fontFamily: FONT_STACK,
        fontVariantNumeric: 'tabular-nums',
        padding: '36px 42px 28px 42px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        position: 'relative',
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        {children}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: 12,
          marginTop: 14,
          borderTop: `1px solid ${EDITORIAL_PALETTE.border}`,
          fontSize: 12,
          fontWeight: 500,
          color: EDITORIAL_PALETTE.inkMuted,
          letterSpacing: '0.01em',
        }}
      >
        <span>{footerLeft}</span>
        <span>{footerRight ?? '16:9 Retina Editorial Snapshot'}</span>
      </div>
    </div>
  );
}

export interface PosterHeaderStripProps {
  studioId: string;
  studioLogoUrl?: string;
  title: string;
  scopeBadge: string;
  platformBadge?: string;
  periodLabel: string;
  picLabel: string;
}

export function PosterHeaderStrip({
  studioId,
  studioLogoUrl,
  title,
  scopeBadge,
  platformBadge,
  periodLabel,
  picLabel,
}: PosterHeaderStripProps) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingBottom: 16,
        borderBottom: `1px solid ${EDITORIAL_PALETTE.border}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {studioLogoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={studioLogoUrl}
              alt={studioId}
              style={{ width: 40, height: 40, objectFit: 'contain' }}
            />
          ) : (
            <span
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: EDITORIAL_PALETTE.primary,
              }}
            >
              {getMonogram(studioId)}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: EDITORIAL_PALETTE.ink,
                lineHeight: 1.1,
              }}
            >
              {studioId}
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
              {scopeBadge}
            </span>
            {platformBadge ? (
              <span
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  backgroundColor: EDITORIAL_PALETTE.heroDark,
                  color: EDITORIAL_PALETTE.heroText,
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                {platformBadge}
              </span>
            ) : null}
          </div>
          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            {title}
          </span>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 6,
        }}
      >
        <span
          style={{
            padding: '5px 14px',
            borderRadius: 999,
            backgroundColor: EDITORIAL_PALETTE.card,
            border: `1px solid ${EDITORIAL_PALETTE.border}`,
            fontSize: 13,
            fontWeight: 600,
            color: EDITORIAL_PALETTE.ink,
          }}
        >
          {periodLabel}
        </span>
        <span
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: EDITORIAL_PALETTE.inkMuted,
          }}
        >
          {picLabel}
        </span>
      </div>
    </div>
  );
}

export interface RingGaugeChartProps {
  pct: number;
  caption?: string;
  size?: number;
  strokeWidth?: number;
  darkSurface?: boolean;
}

export function RingGaugeChart({
  pct,
  caption = 'Target Tercapai',
  size = 148,
  strokeWidth = 13,
  darkSurface = false,
}: RingGaugeChartProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2 - 2;
  const sweep = (clamped / 100) * 360;
  const arcColor =
    clamped >= 100
      ? EDITORIAL_PALETTE.success
      : darkSurface
        ? '#D9B9D4'
        : EDITORIAL_PALETTE.primary;
  const trackColor = darkSurface
    ? 'rgba(255,255,255,0.12)'
    : EDITORIAL_PALETTE.subtleSurface;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        flexShrink: 0,
      }}
    >
      <div style={{ position: 'relative', width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
          />
          {clamped >= 100 ? (
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={arcColor}
              strokeWidth={strokeWidth}
            />
          ) : clamped > 0 ? (
            <path
              d={describeSvgArcPath(cx, cy, r, 0, sweep)}
              fill="none"
              stroke={arcColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
          ) : null}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span
            style={{
              fontSize: 28,
              fontWeight: 700,
              lineHeight: 1,
              color: darkSurface
                ? EDITORIAL_PALETTE.heroText
                : EDITORIAL_PALETTE.ink,
            }}
          >
            {clamped}%
          </span>
          <span
            style={{
              marginTop: 4,
              fontSize: 11,
              fontWeight: 600,
              color: darkSurface
                ? EDITORIAL_PALETTE.heroSubtext
                : EDITORIAL_PALETTE.inkMuted,
            }}
          >
            {caption}
          </span>
        </div>
      </div>
    </div>
  );
}

export interface VerticalBarChartProps {
  data: readonly VerticalBarDatum[];
  height?: number;
}

export function VerticalBarChart({
  data,
  height = 176,
}: VerticalBarChartProps) {
  const maxVal = Math.max(1, ...data.map((d) => d.valueUsd));
  const peakValue = Math.max(...data.map((d) => d.valueUsd), 0);
  const hasExplicitActive = data.some((d) => d.isActive);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        height,
        position: 'relative',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: '20px 0 30px 0',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          pointerEvents: 'none',
        }}
      >
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            style={{
              width: '100%',
              borderTop: `1px dashed ${EDITORIAL_PALETTE.border}`,
            }}
          />
        ))}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${Math.max(1, data.length)}, minmax(0, 1fr))`,
          gap: 20,
          alignItems: 'end',
          height: '100%',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {data.map((bar) => {
          const isHighlighted = hasExplicitActive
            ? Boolean(bar.isActive)
            : bar.valueUsd > 0 && bar.valueUsd === peakValue;
          const barHeightPx =
            bar.valueUsd > 0
              ? Math.max(12, Math.round((bar.valueUsd / maxVal) * (height - 64)))
              : 6;

          return (
            <div
              key={bar.label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'flex-end',
                height: '100%',
                gap: 8,
              }}
            >
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: isHighlighted
                    ? EDITORIAL_PALETTE.primary
                    : EDITORIAL_PALETTE.ink,
                }}
              >
                {bar.formattedValue ?? formatEditorialUsd(bar.valueUsd)}
              </span>

              <div
                style={{
                  width: '62%',
                  maxWidth: 72,
                  height: barHeightPx,
                  borderRadius: '10px 10px 4px 4px',
                  backgroundColor:
                    bar.valueUsd <= 0
                      ? EDITORIAL_PALETTE.subtleSurface
                      : isHighlighted
                        ? EDITORIAL_PALETTE.primary
                        : EDITORIAL_PALETTE.primaryLight,
                }}
              />

              <span
                style={{
                  fontSize: 12,
                  fontWeight: isHighlighted ? 700 : 600,
                  color: isHighlighted
                    ? EDITORIAL_PALETTE.primary
                    : EDITORIAL_PALETTE.inkMuted,
                }}
              >
                {bar.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface HorizontalRankedBarChartProps {
  items: readonly RankedBarDatum[];
  emptyMessage?: string;
  compact?: boolean;
}

export function HorizontalRankedBarChart({
  items,
  emptyMessage = 'Belum ada data transaksi pada periode ini.',
  compact = false,
}: HorizontalRankedBarChartProps) {
  if (items.length === 0) {
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 12,
          backgroundColor: EDITORIAL_PALETTE.canvas,
          border: `1px dashed ${EDITORIAL_PALETTE.borderStrong}`,
          padding: 20,
          fontSize: 13,
          color: EDITORIAL_PALETTE.inkMuted,
        }}
      >
        {emptyMessage}
      </div>
    );
  }

  const maxVal = Math.max(1, ...items.map((item) => item.valueUsd));

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 9 : 12,
      }}
    >
      {items.map((item, idx) => {
        const widthPct =
          item.valueUsd > 0
            ? Math.max(6, Math.round((item.valueUsd / maxVal) * 100))
            : 0;
        const barColor = item.isOthersAggregate
          ? EDITORIAL_PALETTE.inkMuted
          : idx === 0
            ? EDITORIAL_PALETTE.primary
            : CHART_PALETTE[idx % CHART_PALETTE.length]!;
        const badgeStyle = getBadgeStyle(item.badgeTone);

        return (
          <div
            key={`${item.label}-${idx}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 999,
                    backgroundColor: barColor,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.ink,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {item.label}
                </span>
                {item.badge ? (
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      backgroundColor: badgeStyle.bg,
                      color: badgeStyle.fg,
                      fontSize: 11,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {item.formattedValue ?? formatEditorialUsd(item.valueUsd)}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: EDITORIAL_PALETTE.inkMuted,
                    minWidth: 34,
                    textAlign: 'right',
                  }}
                >
                  {item.sharePct}%
                </span>
              </div>
            </div>

            <div
              style={{
                width: '100%',
                height: compact ? 7 : 8,
                borderRadius: 999,
                backgroundColor: EDITORIAL_PALETTE.subtleSurface,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${widthPct}%`,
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
  );
}

export interface DonutBreakdownChartProps {
  slices: readonly DonutSliceDatum[];
  centerValue: string;
  centerLabel?: string;
  size?: number;
}

export function DonutBreakdownChart({
  slices,
  centerValue,
  centerLabel = 'Total Omzet',
  size = 180,
}: DonutBreakdownChartProps) {
  const positiveSlices = slices.filter((s) => s.valueUsd > 0);
  const total = positiveSlices.reduce((acc, s) => acc + s.valueUsd, 0);
  const strokeWidth = 26;
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2 - 4;

  let cursorDeg = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
      <div
        style={{
          position: 'relative',
          width: size,
          height: size,
          flexShrink: 0,
        }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={EDITORIAL_PALETTE.subtleSurface}
            strokeWidth={strokeWidth}
          />
          {positiveSlices.length === 1 ? (
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={positiveSlices[0]!.color}
              strokeWidth={strokeWidth}
            />
          ) : (
            positiveSlices.map((slice) => {
              const sweep = total > 0 ? (slice.valueUsd / total) * 360 : 0;
              const startDeg = cursorDeg;
              const endDeg = startDeg + sweep;
              cursorDeg = endDeg;
              if (sweep <= 0.2) return null;
              return (
                <path
                  key={slice.label}
                  d={describeSvgArcPath(cx, cy, r, startDeg, endDeg)}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={strokeWidth}
                />
              );
            })
          )}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 18,
            textAlign: 'center',
          }}
        >
          <span
            style={{
              fontSize: centerValue.length > 10 ? 16 : 19,
              fontWeight: 700,
              color: EDITORIAL_PALETTE.ink,
              lineHeight: 1.1,
            }}
          >
            {centerValue}
          </span>
          <span
            style={{
              marginTop: 3,
              fontSize: 11,
              fontWeight: 600,
              color: EDITORIAL_PALETTE.inkMuted,
            }}
          >
            {centerLabel}
          </span>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 9,
        }}
      >
        {slices.map((slice) => (
          <div
            key={slice.label}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minWidth: 0,
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  backgroundColor: slice.color,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.ink,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {slice.label}
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                {slice.formattedValue ?? formatEditorialUsd(slice.valueUsd)}
              </span>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: EDITORIAL_PALETTE.inkMuted,
                  minWidth: 34,
                  textAlign: 'right',
                }}
              >
                {slice.sharePct}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface StackedProportionBarProps {
  title?: string;
  segments: readonly ProportionSegmentDatum[];
  rightBadge?: string;
  darkSurface?: boolean;
}

export function StackedProportionBar({
  title,
  segments,
  rightBadge,
  darkSurface = false,
}: StackedProportionBarProps) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const titleInk = darkSurface
    ? EDITORIAL_PALETTE.heroText
    : EDITORIAL_PALETTE.ink;
  const mutedInk = darkSurface
    ? EDITORIAL_PALETTE.heroSubtext
    : EDITORIAL_PALETTE.inkMuted;
  const trackBg = darkSurface
    ? 'rgba(255,255,255,0.12)'
    : EDITORIAL_PALETTE.subtleSurface;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {title || rightBadge ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {title ? (
            <span
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: titleInk,
              }}
            >
              {title}
            </span>
          ) : (
            <span />
          )}
          {rightBadge ? (
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: mutedInk,
              }}
            >
              {rightBadge}
            </span>
          ) : null}
        </div>
      ) : null}

      <div
        style={{
          width: '100%',
          height: 12,
          borderRadius: 999,
          backgroundColor: trackBg,
          overflow: 'hidden',
          display: 'flex',
        }}
      >
        {total > 0
          ? segments
              .filter((s) => s.value > 0)
              .map((seg) => (
                <div
                  key={seg.label}
                  style={{
                    width: `${(seg.value / total) * 100}%`,
                    height: '100%',
                    backgroundColor: seg.color,
                  }}
                />
              ))
          : null}
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 16,
        }}
      >
        {segments.map((seg) => (
          <div
            key={seg.label}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: 999,
                backgroundColor: seg.color,
                flexShrink: 0,
              }}
            />
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: mutedInk,
              }}
            >
              {seg.label}:
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: titleInk,
              }}
            >
              {seg.displayValue}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: mutedInk,
              }}
            >
              ({seg.pct}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
