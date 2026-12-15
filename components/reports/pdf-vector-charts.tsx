'use client';

import React from 'react';
import {
  Circle,
  Line,
  Path,
  Rect,
  Svg,
  Text,
  View,
} from '@react-pdf/renderer';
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
import type { MonthlyReportFontFamily } from './monthly-report-pdf';

function clampLabel(raw: string, maxLen: number): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function getPdfBadgeStyle(tone?: RankedBadgeTone): { bg: string; fg: string } {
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

export interface PdfRingGaugeChartProps {
  pct: number;
  caption?: string;
  size?: number;
  strokeWidth?: number;
  darkSurface?: boolean;
  fontFamily: MonthlyReportFontFamily;
}

export function PdfRingGaugeChart({
  pct,
  caption = 'Target',
  size = 86,
  strokeWidth = 8,
  darkSurface = false,
  fontFamily,
}: PdfRingGaugeChartProps) {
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
  const trackColor = darkSurface ? '#332A3C' : EDITORIAL_PALETTE.subtleSurface;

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
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {clamped >= 100 ? (
          <Circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={arcColor}
            strokeWidth={strokeWidth}
            fill="none"
          />
        ) : clamped > 0 ? (
          <Path
            d={describeSvgArcPath(cx, cy, r, 0, sweep)}
            stroke={arcColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}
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
        }}
      >
        <Text
          style={{
            fontFamily,
            fontWeight: 700,
            fontSize: 16,
            color: darkSurface
              ? EDITORIAL_PALETTE.heroText
              : EDITORIAL_PALETTE.ink,
          }}
        >
          {clamped}%
        </Text>
        <Text
          style={{
            fontFamily,
            fontWeight: 600,
            fontSize: 7,
            color: darkSurface
              ? EDITORIAL_PALETTE.heroSubtext
              : EDITORIAL_PALETTE.inkMuted,
            marginTop: 1,
          }}
        >
          {caption}
        </Text>
      </View>
    </View>
  );
}

export interface PdfVerticalBarChartProps {
  data: readonly VerticalBarDatum[];
  width?: number;
  height?: number;
  fontFamily: MonthlyReportFontFamily;
}

export function PdfVerticalBarChart({
  data,
  width = 390,
  height = 104,
  fontFamily,
}: PdfVerticalBarChartProps) {
  const maxVal = Math.max(1, ...data.map((d) => d.valueUsd));
  const peakVal = Math.max(...data.map((d) => d.valueUsd), 0);
  const hasExplicitActive = data.some((d) => d.isActive);
  const count = Math.max(1, data.length);
  const padX = 16;
  const topLabelArea = 16;
  const bottomLabelArea = 18;
  const plotHeight = Math.max(30, height - topLabelArea - bottomLabelArea);
  const slotWidth = (width - padX * 2) / count;
  const barWidth = Math.min(44, slotWidth * 0.56);

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {[0, 0.5, 1].map((ratio, idx) => {
          const y = topLabelArea + plotHeight * ratio;
          return (
            <Line
              key={idx}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke={EDITORIAL_PALETTE.border}
              strokeWidth={0.75}
              strokeDasharray="3 3"
            />
          );
        })}

        {data.map((item, idx) => {
          const isHighlighted = hasExplicitActive
            ? Boolean(item.isActive)
            : item.valueUsd > 0 && item.valueUsd === peakVal;
          const barHeight =
            item.valueUsd > 0
              ? Math.max(7, (item.valueUsd / maxVal) * plotHeight)
              : 3;
          const x = padX + idx * slotWidth + (slotWidth - barWidth) / 2;
          const y = topLabelArea + plotHeight - barHeight;
          const fill =
            item.valueUsd <= 0
              ? EDITORIAL_PALETTE.subtleSurface
              : isHighlighted
                ? EDITORIAL_PALETTE.primary
                : EDITORIAL_PALETTE.primaryLight;

          return (
            <Rect
              key={item.label}
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx={5}
              ry={5}
              fill={fill}
            />
          );
        })}
      </Svg>

      <View
        style={{
          position: 'absolute',
          left: padX,
          right: padX,
          top: 0,
          flexDirection: 'row',
        }}
      >
        {data.map((item) => {
          const isHighlighted = hasExplicitActive
            ? Boolean(item.isActive)
            : item.valueUsd > 0 && item.valueUsd === peakVal;
          return (
            <View
              key={item.label}
              style={{
                width: slotWidth,
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  fontFamily,
                  fontWeight: 700,
                  fontSize: 8,
                  color: isHighlighted
                    ? EDITORIAL_PALETTE.primary
                    : EDITORIAL_PALETTE.ink,
                }}
              >
                {item.formattedValue ?? formatEditorialUsd(item.valueUsd)}
              </Text>
            </View>
          );
        })}
      </View>

      <View
        style={{
          position: 'absolute',
          left: padX,
          right: padX,
          bottom: 0,
          flexDirection: 'row',
        }}
      >
        {data.map((item) => {
          const isHighlighted = hasExplicitActive
            ? Boolean(item.isActive)
            : item.valueUsd > 0 && item.valueUsd === peakVal;
          return (
            <View
              key={item.label}
              style={{
                width: slotWidth,
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  fontFamily,
                  fontWeight: isHighlighted ? 700 : 600,
                  fontSize: 8,
                  color: isHighlighted
                    ? EDITORIAL_PALETTE.primary
                    : EDITORIAL_PALETTE.inkMuted,
                }}
              >
                {item.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export interface PdfHorizontalRankedBarChartProps {
  items: readonly RankedBarDatum[];
  fontFamily: MonthlyReportFontFamily;
  emptyMessage?: string;
}

export function PdfHorizontalRankedBarChart({
  items,
  fontFamily,
  emptyMessage = 'Belum ada data transaksi.',
}: PdfHorizontalRankedBarChartProps) {
  if (items.length === 0) {
    return (
      <View
        style={{
          padding: 14,
          borderRadius: 8,
          backgroundColor: EDITORIAL_PALETTE.canvas,
          borderWidth: 1,
          borderColor: EDITORIAL_PALETTE.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={{
            fontFamily,
            fontSize: 8.5,
            color: EDITORIAL_PALETTE.inkMuted,
          }}
        >
          {emptyMessage}
        </Text>
      </View>
    );
  }

  const maxVal = Math.max(1, ...items.map((item) => item.valueUsd));

  return (
    <View style={{ flexDirection: 'column', gap: 6.5 }}>
      {items.map((item, idx) => {
        const widthPct =
          item.valueUsd > 0
            ? Math.max(5, Math.round((item.valueUsd / maxVal) * 100))
            : 0;
        const barColor = item.isOthersAggregate
          ? EDITORIAL_PALETTE.inkMuted
          : idx === 0
            ? EDITORIAL_PALETTE.primary
            : CHART_PALETTE[idx % CHART_PALETTE.length]!;
        const badgeStyle = getPdfBadgeStyle(item.badgeTone);

        return (
          <View
            key={`${item.label}-${idx}`}
            style={{ flexDirection: 'column', gap: 3 }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  flex: 1,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: barColor,
                  }}
                />
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 8.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {clampLabel(item.label, 24)}
                </Text>
                {item.badge ? (
                  <View
                    style={{
                      paddingHorizontal: 5,
                      paddingVertical: 1.5,
                      borderRadius: 99,
                      backgroundColor: badgeStyle.bg,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily,
                        fontWeight: 600,
                        fontSize: 7,
                        color: badgeStyle.fg,
                      }}
                    >
                      {clampLabel(item.badge, 22)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 700,
                    fontSize: 8.5,
                    color: EDITORIAL_PALETTE.ink,
                  }}
                >
                  {item.formattedValue ?? formatEditorialUsd(item.valueUsd)}
                </Text>
                <Text
                  style={{
                    fontFamily,
                    fontWeight: 600,
                    fontSize: 8,
                    color: EDITORIAL_PALETTE.inkMuted,
                    width: 24,
                    textAlign: 'right',
                  }}
                >
                  {item.sharePct}%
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
                  width: `${widthPct}%`,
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
  );
}

export interface PdfDonutBreakdownChartProps {
  slices: readonly DonutSliceDatum[];
  centerValue: string;
  centerLabel?: string;
  size?: number;
  fontFamily: MonthlyReportFontFamily;
}

export function PdfDonutBreakdownChart({
  slices,
  centerValue,
  centerLabel = 'Total Omzet',
  size = 128,
  fontFamily,
}: PdfDonutBreakdownChartProps) {
  const positiveSlices = slices.filter((s) => s.valueUsd > 0);
  const total = positiveSlices.reduce((acc, s) => acc + s.valueUsd, 0);
  const strokeWidth = 18;
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - strokeWidth) / 2 - 3;

  let cursorDeg = 0;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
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
            fill="none"
            stroke={EDITORIAL_PALETTE.subtleSurface}
            strokeWidth={strokeWidth}
          />
          {positiveSlices.length === 1 ? (
            <Circle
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
                <Path
                  key={slice.label}
                  d={describeSvgArcPath(cx, cy, r, startDeg, endDeg)}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={strokeWidth}
                />
              );
            })
          )}
        </Svg>
        <View
          style={{
            position: 'absolute',
            left: 10,
            right: 10,
            top: 0,
            bottom: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontFamily,
              fontWeight: 700,
              fontSize: centerValue.length > 10 ? 10.5 : 12.5,
              color: EDITORIAL_PALETTE.ink,
              textAlign: 'center',
            }}
          >
            {centerValue}
          </Text>
          <Text
            style={{
              fontFamily,
              fontWeight: 600,
              fontSize: 7,
              color: EDITORIAL_PALETTE.inkMuted,
              marginTop: 1,
            }}
          >
            {centerLabel}
          </Text>
        </View>
      </View>

      <View style={{ flex: 1, flexDirection: 'column', gap: 6 }}>
        {slices.map((slice) => (
          <View
            key={slice.label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
            >
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: slice.color,
                }}
              />
              <Text
                style={{
                  fontFamily,
                  fontWeight: 600,
                  fontSize: 8,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                {clampLabel(slice.label, 18)}
              </Text>
            </View>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
            >
              <Text
                style={{
                  fontFamily,
                  fontWeight: 700,
                  fontSize: 8,
                  color: EDITORIAL_PALETTE.ink,
                }}
              >
                {slice.formattedValue ?? formatEditorialUsd(slice.valueUsd)}
              </Text>
              <Text
                style={{
                  fontFamily,
                  fontWeight: 600,
                  fontSize: 7.5,
                  color: EDITORIAL_PALETTE.inkMuted,
                  width: 22,
                  textAlign: 'right',
                }}
              >
                {slice.sharePct}%
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export interface PdfStackedProportionBarProps {
  title?: string;
  segments: readonly ProportionSegmentDatum[];
  rightBadge?: string;
  darkSurface?: boolean;
  fontFamily: MonthlyReportFontFamily;
}

export function PdfStackedProportionBar({
  title,
  segments,
  rightBadge,
  darkSurface = false,
  fontFamily,
}: PdfStackedProportionBarProps) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const titleInk = darkSurface
    ? EDITORIAL_PALETTE.heroText
    : EDITORIAL_PALETTE.ink;
  const mutedInk = darkSurface
    ? EDITORIAL_PALETTE.heroSubtext
    : EDITORIAL_PALETTE.inkMuted;
  const trackBg = darkSurface ? '#332A3C' : EDITORIAL_PALETTE.subtleSurface;

  return (
    <View style={{ flexDirection: 'column', gap: 6 }}>
      {title || rightBadge ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {title ? (
            <Text
              style={{
                fontFamily,
                fontWeight: 700,
                fontSize: 9,
                color: titleInk,
              }}
            >
              {title}
            </Text>
          ) : (
            <View />
          )}
          {rightBadge ? (
            <Text
              style={{
                fontFamily,
                fontWeight: 600,
                fontSize: 8,
                color: mutedInk,
              }}
            >
              {rightBadge}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View
        style={{
          width: '100%',
          height: 8,
          borderRadius: 99,
          backgroundColor: trackBg,
          overflow: 'hidden',
          flexDirection: 'row',
        }}
      >
        {total > 0
          ? segments
              .filter((s) => s.value > 0)
              .map((seg) => (
                <View
                  key={seg.label}
                  style={{
                    width: `${(seg.value / total) * 100}%`,
                    height: '100%',
                    backgroundColor: seg.color,
                  }}
                />
              ))
          : null}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {segments.map((seg) => (
          <View
            key={seg.label}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: seg.color,
              }}
            />
            <Text
              style={{
                fontFamily,
                fontWeight: 600,
                fontSize: 7.5,
                color: mutedInk,
              }}
            >
              {seg.label}:
            </Text>
            <Text
              style={{
                fontFamily,
                fontWeight: 700,
                fontSize: 7.5,
                color: titleInk,
              }}
            >
              {seg.displayValue}
            </Text>
            <Text
              style={{
                fontFamily,
                fontWeight: 600,
                fontSize: 7,
                color: mutedInk,
              }}
            >
              ({seg.pct}%)
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
