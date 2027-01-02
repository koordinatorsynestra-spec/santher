'use client';

/**
 * Weekly Report — "Template Studio" layout.
 *
 * Recreates the studio's own Canva weekly/monthly report deck (16:9):
 *   Cover → Progress Omset → per account [Cover, Activity Orders, Last 7 Day,
 *   Renstra/KPI] → Personal Team cover → one page per member → Terima Kasih.
 *
 * Numbers come from the same deck data builder as the classic weekly PDF
 * (`buildStudioAccountBreakdownDeckData`), so both layouts always agree.
 * Only the "Teknis / Non Teknis" notes per team member are typed by the user
 * right before download (see WeeklyPersonalNotesDialog).
 */

import React from 'react';
import {
  Circle,
  Defs,
  Document,
  Font,
  Image,
  Line,
  Page,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Svg,
  Text,
  View,
  pdf,
} from '@react-pdf/renderer';
import type { MrgChartPoint } from '@/lib/monthly-deck-templates';
import {
  buildStudioAccountBreakdownDeckData,
  type StudioAccountBreakdownDeckData,
  type StudioAccountSpotlightSlideData,
  type StudioDeckDynamicKpiItem,
  type StudioDeckKpiItemInput,
  type StudioDeckOmsetMatrixRow,
  type StudioDeckTeamMember,
} from '@/lib/studio-report-deck-data';
import {
  describeSvgArcPath,
  formatEditorialIdr,
  formatEditorialUsd,
} from '@/lib/visual-export-data';
import {
  isRasterImageUrl,
  preloadImageForPdfRenderer,
} from './monthly-report-pdf';
import type { StudioWeeklyReportPdfProps } from './studio-weekly-report-pdf';

// ============================================================================
// CANVAS & DESIGN TOKENS (taken from the studio's Canva template)
// ============================================================================

const PAGE_W = 960;
const PAGE_H = 540;
const MARGIN_X = 56;

const C = {
  ink: '#111111',
  text: '#2A2A2A',
  muted: '#6B6B6B',
  rule: '#8E8E8E',
  softRule: '#D9D9D9',
  white: '#FFFFFF',
  cyan: '#00E5FF',
  delivered: '#00E27A',
  inProgress: '#00E5FF',
  inRevision: '#FF2E2E',
  waitlist: '#FFC24A',
  pill: '#3550E8',
  pillEdge: '#2238C9',
  personal: '#3D5AFE',
  dark: '#0C1214',
  darkAccent: '#2BB3C0',
  checkTeal: '#13B58A',
};

/** Account name colors, cycled per account like the template (green, grey…). */
const ACCOUNT_COLORS = ['#5B8F74', '#555555', '#3D5AFE', '#7A5675', '#C2410C'];

export interface WeeklyPersonalNote {
  teknis: string;
  nonTeknis: string;
}

export type WeeklyPersonalNotes = Readonly<Record<string, WeeklyPersonalNote>>;

export interface StudioWeeklyCanvaPdfProps extends StudioWeeklyReportPdfProps {
  personalNotes?: WeeklyPersonalNotes;
  canvaFont?: CanvaFontFamily;
}

type CanvaFontFamily = 'Poppins' | 'Helvetica';

interface FontSet {
  reg: { fontFamily: string; fontWeight?: number };
  med: { fontFamily: string; fontWeight?: number };
  semi: { fontFamily: string; fontWeight?: number };
  bold: { fontFamily: string; fontWeight?: number };
  black: { fontFamily: string; fontWeight?: number };
}

function buildFontSet(family: CanvaFontFamily): FontSet {
  if (family === 'Poppins') {
    return {
      reg: { fontFamily: 'Poppins', fontWeight: 400 },
      med: { fontFamily: 'Poppins', fontWeight: 500 },
      semi: { fontFamily: 'Poppins', fontWeight: 600 },
      bold: { fontFamily: 'Poppins', fontWeight: 700 },
      black: { fontFamily: 'Poppins', fontWeight: 800 },
    };
  }
  return {
    reg: { fontFamily: 'Helvetica' },
    med: { fontFamily: 'Helvetica' },
    semi: { fontFamily: 'Helvetica-Bold' },
    bold: { fontFamily: 'Helvetica-Bold' },
    black: { fontFamily: 'Helvetica-Bold' },
  };
}

// ============================================================================
// SMALL HELPERS
// ============================================================================

const MONTHS: Record<string, number> = {
  januari: 0, january: 0, jan: 0,
  februari: 1, february: 1, feb: 1,
  maret: 2, march: 2, mar: 2,
  april: 3, apr: 3,
  mei: 4, may: 4,
  juni: 5, june: 5, jun: 5,
  juli: 6, july: 6, jul: 6,
  agustus: 7, august: 7, agu: 7, aug: 7,
  september: 8, sep: 8,
  oktober: 9, october: 9, okt: 9, oct: 9,
  november: 10, nov: 10,
  desember: 11, december: 11, des: 11, dec: 11,
};

const MONTH_LABEL_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function parseMonth(activeMonth: string): { monthIdx: number; year: number } | null {
  const parts = String(activeMonth ?? '').trim().split(/\s+/);
  if (parts.length < 2) return null;
  const monthIdx = MONTHS[parts[0].toLowerCase()];
  const year = Number(parts[parts.length - 1]);
  if (monthIdx === undefined || !Number.isFinite(year)) return null;
  return { monthIdx, year };
}

/** Month name only, e.g. "November". */
export function monthNameOf(activeMonth: string): string {
  const parsed = parseMonth(activeMonth);
  return parsed ? MONTH_LABEL_ID[parsed.monthIdx] : String(activeMonth ?? '').split(/\s+/)[0] || '';
}

/** "22 - 30 November 2026" for week 4, "1 - 7 November 2026" for week 1. */
export function weekDateRangeLabel(activeMonth: string, week: number): string {
  const parsed = parseMonth(activeMonth);
  if (!parsed) return `${activeMonth} · Week ${week}`;
  const lastDay = new Date(parsed.year, parsed.monthIdx + 1, 0).getDate();
  const w = Math.min(4, Math.max(1, Math.round(week)));
  const start = (w - 1) * 7 + 1;
  const end = w === 4 ? lastDay : w * 7;
  return `${start} - ${end} ${MONTH_LABEL_ID[parsed.monthIdx]} ${parsed.year}`;
}

function clamp(raw: string, max: number): string {
  const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function usd(value: number): string {
  return value > 0 ? formatEditorialUsd(value) : '-';
}

function splitLines(raw?: string): string[] {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter(Boolean);
}

function resolveImg(
  raw: string | undefined,
  map?: Readonly<Record<string, string>>
): string | undefined {
  if (!raw) return undefined;
  const mapped = map?.[raw];
  if (isRasterImageUrl(mapped)) return mapped;
  if (isRasterImageUrl(raw)) return raw;
  return undefined;
}

function initials(name: string): string {
  return (
    String(name ?? '')
      .replace(/[^A-Za-z0-9 ]/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] ?? '')
      .join('')
      .toUpperCase() || '?'
  );
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ============================================================================
// DECK DATA (shared with the notes dialog so both see the same team list)
// ============================================================================

export function buildCanvaWeeklyDeckData(
  props: StudioWeeklyReportPdfProps
): StudioAccountBreakdownDeckData {
  const scope: 'studio' | 'account' =
    props.scopeMode ?? (props.focusedAccountId ? 'account' : 'studio');
  return buildStudioAccountBreakdownDeckData({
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
    scopeAccountId: scope === 'account' ? props.focusedAccountId : null,
    scopeMode: scope,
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
    pagesPerAccount: 2,
  });
}

/** Team members shown on the Personal Team pages, in report order. */
export function getCanvaWeeklyTeamMembers(
  props: StudioWeeklyReportPdfProps
): StudioDeckTeamMember[] {
  return buildCanvaWeeklyDeckData(props).teamMembers;
}

// ============================================================================
// SHARED PAGE PIECES
// ============================================================================

function Asterisk({ color, size = 11 }: { color: string; size?: number }) {
  const c = size / 2;
  const r = size / 2 - 0.5;
  const spokes = [0, 45, 90, 135].map((deg) => {
    const rad = (deg * Math.PI) / 180;
    return {
      x1: c - r * Math.cos(rad),
      y1: c - r * Math.sin(rad),
      x2: c + r * Math.cos(rad),
      y2: c + r * Math.sin(rad),
    };
  });
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {spokes.map((s, i) => (
        <Line key={i} {...s} stroke={color} strokeWidth={1.6} />
      ))}
    </Svg>
  );
}

/** "✱ Studio Name ———————— ◀" header strip used on every content page. */
function HeaderStrip({
  studioName,
  F,
  dark = false,
}: {
  studioName: string;
  F: FontSet;
  dark?: boolean;
}) {
  const color = dark ? C.white : C.ink;
  return (
    <View
      style={{
        position: 'absolute',
        top: 52,
        left: 112,
        right: 112,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      {!dark ? <Asterisk color={color} /> : null}
      <Text style={{ ...F.reg, fontSize: 11, color, marginLeft: dark ? 0 : 7 }}>
        {studioName}
      </Text>
      <View
        style={{
          flex: 1,
          height: 1,
          backgroundColor: dark ? 'rgba(255,255,255,0.7)' : C.rule,
          marginLeft: 36,
          marginRight: 14,
        }}
      />
      <Svg width={8} height={10} viewBox="0 0 8 10">
        <Path d="M 8 0 L 0 5 L 8 10 Z" fill={color} />
      </Svg>
    </View>
  );
}

function PageTitle({ children, F }: { children: string; F: FontSet }) {
  return (
    <Text
      style={{
        ...F.bold,
        position: 'absolute',
        top: 112,
        left: MARGIN_X,
        right: MARGIN_X,
        fontSize: 28,
        color: C.ink,
      }}
    >
      {children}
    </Text>
  );
}

function SectionLabel({
  children,
  F,
  size = 14,
  color = C.ink,
}: {
  children: string;
  F: FontSet;
  size?: number;
  color?: string;
}) {
  return (
    <Text style={{ ...F.bold, fontSize: size, color, textTransform: 'uppercase' }}>
      {children}
    </Text>
  );
}

function Bullet({
  children,
  F,
  size = 10.5,
  color = C.text,
}: {
  children: string;
  F: FontSet;
  size?: number;
  color?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', marginTop: 2.5 }}>
      <Text style={{ ...F.reg, fontSize: size, color, width: 10 }}>•</Text>
      <Text style={{ ...F.reg, fontSize: size, color, flex: 1, lineHeight: 1.35 }}>
        {children}
      </Text>
    </View>
  );
}

/** Soft teal light blobs on the dark pages (vector, clipped to its box). */
function GlowBackdrop({
  width,
  height,
  blobs,
}: {
  width: number;
  height: number;
  blobs: ReadonlyArray<{ cx: number; cy: number; r: number; opacity: number }>;
}) {
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', left: 0, top: 0 }}
    >
      <Defs>
        {blobs.map((b, i) => (
          <RadialGradient key={i} id={`glow-${i}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={C.darkAccent} stopOpacity={b.opacity} />
            <Stop offset="100%" stopColor={C.darkAccent} stopOpacity={0} />
          </RadialGradient>
        ))}
      </Defs>
      {blobs.map((b, i) => (
        <Circle key={i} cx={b.cx} cy={b.cy} r={b.r} fill={`url(#glow-${i})`} />
      ))}
    </Svg>
  );
}

/** Dark cover / closing page: glow backdrop, big display title, date rule. */
function DarkHeroPage({
  studioName,
  eyebrow,
  titleLines,
  dateLabel,
  logoUrl,
  F,
}: {
  studioName: string;
  eyebrow?: string;
  titleLines: string[];
  dateLabel: string;
  logoUrl?: string;
  F: FontSet;
}) {
  const bigSize = titleLines.some((l) => l.length > 10) ? 64 : 76;
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.dark }}>
      <GlowBackdrop
        width={PAGE_W}
        height={PAGE_H}
        blobs={[
          { cx: 760, cy: 220, r: 380, opacity: 0.5 },
          { cx: 50, cy: 530, r: 310, opacity: 0.28 },
        ]}
      />
      {logoUrl ? (
        <Image
          src={logoUrl}
          style={{
            position: 'absolute',
            right: 90,
            top: 150,
            width: 240,
            height: 240,
            objectFit: 'contain',
            opacity: 0.92,
          }}
        />
      ) : null}

      <HeaderStrip studioName={studioName} F={F} dark />

      <View style={{ position: 'absolute', left: 80, top: eyebrow ? 178 : 215, right: 360 }}>
        {eyebrow ? (
          <Text style={{ ...F.reg, fontSize: 30, color: C.white, marginBottom: 6 }}>{eyebrow}</Text>
        ) : null}
        {titleLines.map((line, idx) => (
          <Text
            key={idx}
            style={{
              ...F.black,
              fontSize: bigSize,
              lineHeight: 1.02,
              color: C.white,
              letterSpacing: 2,
              textTransform: 'uppercase',
            }}
          >
            {line}
          </Text>
        ))}
      </View>

      <View
        style={{
          position: 'absolute',
          left: 130,
          right: 56,
          bottom: 50,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.75)', marginRight: 14 }} />
        <Text style={{ ...F.reg, fontSize: 10, color: C.white }}>{dateLabel}</Text>
      </View>
    </Page>
  );
}

/** Splits a studio name into at most two display lines ("SYNESTRA / STUDIO"). */
function coverTitleLines(studioName: string): string[] {
  const base = String(studioName ?? '').trim() || 'Studio';
  const withStudio = /studio|project/i.test(base) ? base : `${base} Studio`;
  const words = withStudio.split(/\s+/);
  if (words.length === 1) return words;
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

// ============================================================================
// PAGE: PROGRESS OMSET (table + Monthly Revenue Growth)
// ============================================================================

function OmsetTable({
  rows,
  totals,
  monthName,
  F,
  showWeeklyRow,
}: {
  rows: StudioDeckOmsetMatrixRow[];
  totals: StudioAccountBreakdownDeckData['totals'];
  monthName: string;
  F: FontSet;
  showWeeklyRow: boolean;
}) {
  const rowH = rows.length > 7 ? 24 : 32;
  const fontSize = rows.length > 7 ? 9 : 10;
  const cols = [
    { key: 'name', label: 'Akun / Pengelola', w: 128 },
    { key: 'w1', label: 'Week 1', w: 54 },
    { key: 'w2', label: 'Week 2', w: 54 },
    { key: 'w3', label: 'Week 3', w: 54 },
    { key: 'w4', label: 'Week 4', w: 54 },
    { key: 'total', label: 'TOTAL', w: 66 },
  ];
  const cell = (
    content: string,
    w: number,
    opts: { bold?: boolean; bg?: string; align?: 'left' | 'center'; last?: boolean } = {}
  ) => (
    <View
      style={{
        width: w,
        height: rowH,
        backgroundColor: opts.bg,
        borderRightWidth: opts.last ? 0 : 1,
        borderRightColor: C.ink,
        justifyContent: 'center',
        paddingHorizontal: 5,
      }}
    >
      <Text
        style={{
          ...(opts.bold ? F.bold : F.semi),
          fontSize,
          color: C.ink,
          textAlign: opts.align ?? 'center',
        }}
      >
        {content}
      </Text>
    </View>
  );

  return (
    <View>
      <Text style={{ ...F.bold, fontSize: 13, color: C.ink, marginBottom: 14 }}>
        In {monthName}
      </Text>
      <View style={{ borderWidth: 1, borderColor: C.ink }}>
        <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.ink }}>
          {cols.map((c, i) =>
            cell(c.label, c.w, {
              bold: true,
              bg: c.key === 'total' ? C.cyan : undefined,
              align: c.key === 'name' ? 'left' : 'center',
              last: i === cols.length - 1,
            })
          )}
        </View>
        {rows.map((r, idx) => (
          <View
            key={`${r.accountId}-${idx}`}
            style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.ink }}
          >
            {cell(
              clamp(r.picName ? `${r.accountName} / ${r.picName}` : r.accountName, 30),
              cols[0].w,
              { bold: true, align: 'left' }
            )}
            {cell(usd(r.w1), cols[1].w)}
            {cell(usd(r.w2), cols[2].w)}
            {cell(usd(r.w3), cols[3].w)}
            {cell(usd(r.w4), cols[4].w)}
            {cell(usd(r.totalUsd), cols[5].w, { bold: true, bg: C.cyan, last: true })}
          </View>
        ))}
        {showWeeklyRow ? (
          <View style={{ flexDirection: 'row', backgroundColor: C.cyan }}>
            {cell('WEEKLY', cols[0].w, { bold: true, align: 'left' })}
            {cell(usd(totals.w1Usd), cols[1].w, { bold: true })}
            {cell(usd(totals.w2Usd), cols[2].w, { bold: true })}
            {cell(usd(totals.w3Usd), cols[3].w, { bold: true })}
            {cell(usd(totals.w4Usd), cols[4].w, { bold: true })}
            {cell(usd(totals.totalUsd), cols[5].w, { bold: true, last: true })}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function RevenueBarChart({ points, F }: { points: MrgChartPoint[]; F: FontSet }) {
  const W = 390;
  const H = 210;
  const padL = 40;
  const padB = 20;
  const plotW = W - padL - 6;
  const plotH = H - padB - 8;
  const maxVal = Math.max(1, ...points.map((p) => p.val));
  const step = maxVal <= 1000 ? 250 : maxVal <= 2000 ? 500 : maxVal <= 6000 ? 500 : 1000;
  const top = Math.ceil(maxVal / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  const slot = plotW / Math.max(1, points.length);
  const barW = Math.min(64, slot * 0.82);
  const yOf = (v: number) => 8 + plotH - (v / top) * plotH;

  return (
    <View>
      <Text style={{ ...F.bold, fontSize: 13, color: C.ink, marginBottom: 14 }}>
        Monthly Revenue Growth
      </Text>
      <View style={{ width: W, height: H, position: 'relative' }}>
        <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
          {ticks.map((t) => (
            <Line
              key={`g-${t}`}
              x1={padL}
              x2={W}
              y1={yOf(t)}
              y2={yOf(t)}
              stroke={C.softRule}
              strokeWidth={0.6}
            />
          ))}
          {points.map((p, i) => {
            const h = Math.max(0, yOf(0) - yOf(p.val));
            const x = padL + slot * i + (slot - barW) / 2;
            return <Rect key={`b-${i}`} x={x} y={yOf(p.val)} width={barW} height={h} fill={C.cyan} />;
          })}
        </Svg>
        {ticks.map((t) => (
          <Text
            key={`t-${t}`}
            style={{
              ...F.reg,
              position: 'absolute',
              left: 0,
              width: padL - 6,
              top: yOf(t) - 5,
              fontSize: 7,
              color: C.muted,
              textAlign: 'right',
            }}
          >
            {`$${t.toLocaleString('en-US')}`}
          </Text>
        ))}
        {points.map((p, i) => {
          const x = padL + slot * i;
          const barTop = yOf(p.val);
          return (
            <React.Fragment key={`l-${i}`}>
              {p.val > 0 ? (
                <Text
                  style={{
                    ...F.med,
                    position: 'absolute',
                    left: x,
                    width: slot,
                    top: barTop + 8,
                    fontSize: 9,
                    color: C.ink,
                    textAlign: 'center',
                  }}
                >
                  {formatEditorialUsd(p.val)}
                </Text>
              ) : null}
              <Text
                style={{
                  ...F.reg,
                  position: 'absolute',
                  left: x,
                  width: slot,
                  top: H - padB + 5,
                  fontSize: 7.5,
                  color: C.muted,
                  textAlign: 'center',
                }}
              >
                {p.label}
              </Text>
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}

// ============================================================================
// PAGE: ACCOUNT COVER
// ============================================================================

function PlatformMark({ platform, F }: { platform: string; F: FontSet }) {
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1.5,
        borderColor: C.ink,
        borderRadius: 10,
        paddingHorizontal: 9,
        paddingVertical: 2,
        backgroundColor: '#C8F560',
      }}
    >
      <Text style={{ ...F.black, fontSize: 13, color: C.ink }}>{platform || 'Market'}</Text>
    </View>
  );
}

function AccountCoverPage({
  studioName,
  acc,
  color,
  dateLabel,
  avatar,
  F,
}: {
  studioName: string;
  acc: StudioAccountSpotlightSlideData;
  color: string;
  dateLabel: string;
  avatar?: string;
  F: FontSet;
}) {
  const nameSize = acc.accountName.length > 14 ? 46 : 60;
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <HeaderStrip studioName={studioName} F={F} />
      <View style={{ position: 'absolute', left: MARGIN_X, top: 168, right: 400 }}>
        <PlatformMark platform={acc.platform} F={F} />
        <Text
          style={{
            ...F.black,
            fontSize: nameSize,
            color,
            letterSpacing: 1.5,
            marginTop: 6,
            textTransform: 'uppercase',
          }}
        >
          {clamp(acc.accountName, 22)}
        </Text>
        {acc.picName ? (
          <Text style={{ ...F.med, fontSize: 12, color: C.muted, marginTop: 4 }}>
            Admin: {acc.picName}
          </Text>
        ) : null}
      </View>
      <Text
        style={{ ...F.reg, position: 'absolute', left: MARGIN_X + 4, bottom: 56, fontSize: 10, color }}
      >
        {dateLabel}
      </Text>

      <View
        style={{
          position: 'absolute',
          right: 60,
          bottom: 0,
          width: 330,
          height: 400,
          borderTopLeftRadius: 18,
          borderTopRightRadius: 18,
          overflow: 'hidden',
          backgroundColor: '#EEF2EF',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {avatar ? (
          <Image src={avatar} style={{ width: 330, height: 400, objectFit: 'cover' }} />
        ) : (
          <Text style={{ ...F.black, fontSize: 110, color }}>{initials(acc.picName || acc.accountName)}</Text>
        )}
      </View>
    </Page>
  );
}

// ============================================================================
// PAGE: ACTIVITY ORDERS DETAIL (donut + active orders + earn + potensi)
// ============================================================================

function OrdersDonut({
  acc,
  F,
}: {
  acc: StudioAccountSpotlightSlideData;
  F: FontSet;
}) {
  const size = 270;
  const stroke = 70;
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - stroke) / 2;
  const segs = [
    { label: 'DELIVERED', value: acc.orderCounts.deliveredCount, color: C.delivered },
    { label: 'IN PROGRESS', value: acc.orderCounts.inProgressCount, color: C.inProgress },
    { label: 'IN REVISION', value: acc.orderCounts.inRevisionCount, color: C.inRevision },
    { label: 'WAITLIST', value: acc.orderCounts.waitlistCount, color: C.waitlist },
  ].filter((s) => s.value > 0);
  const total = segs.reduce((s, x) => s + x.value, 0);

  // Canva places DELIVERED on the left and the active slices on the right:
  // start at 0deg (top) clockwise with IN PROGRESS first, DELIVERED last.
  const ordered = [
    ...segs.filter((s) => s.label !== 'DELIVERED'),
    ...segs.filter((s) => s.label === 'DELIVERED'),
  ];

  let cursor = 0;
  const arcs = ordered.map((s) => {
    const sweep = total > 0 ? (s.value / total) * 360 : 0;
    const start = cursor;
    cursor += sweep;
    return { ...s, start, end: cursor, mid: start + sweep / 2 };
  });

  const W = 420;
  const offsetX = (W - size) / 2;
  return (
    <View style={{ width: W, height: size + 20, position: 'relative' }}>
      <View style={{ position: 'absolute', left: offsetX, top: 10 }}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {total <= 0 ? (
            <Circle cx={cx} cy={cy} r={r} stroke={C.softRule} strokeWidth={stroke} fill="none" />
          ) : null}
          {arcs.map((a, i) =>
            a.end - a.start >= 359.5 ? (
              <Circle key={i} cx={cx} cy={cy} r={r} stroke={a.color} strokeWidth={stroke} fill="none" />
            ) : (
              <Path
                key={i}
                d={describeSvgArcPath(cx, cy, r, a.start, a.end)}
                stroke={a.color}
                strokeWidth={stroke}
                fill="none"
              />
            )
          )}
          <Circle cx={cx} cy={cy} r={r - stroke / 2} fill={C.white} />
        </Svg>
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: size,
            height: size,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ ...F.black, fontSize: 64, color: C.ink }}>
            {String(acc.orderCounts.activeCount)}
          </Text>
        </View>
      </View>
      {arcs.map((a, i) => {
        const rad = ((a.mid - 90) * Math.PI) / 180;
        const lx = offsetX + cx + (size / 2 + 14) * Math.cos(rad);
        const ly = 10 + cy + (size / 2 + 10) * Math.sin(rad);
        const onLeft = Math.cos(rad) < -0.15;
        return (
          <View
            key={`lbl-${i}`}
            style={{
              position: 'absolute',
              top: ly - 12,
              left: onLeft ? lx - 90 : lx,
              width: 90,
            }}
          >
            <Text style={{ ...F.med, fontSize: 9, color: C.ink, textAlign: onLeft ? 'right' : 'left' }}>
              {a.label}
            </Text>
            <Text style={{ ...F.med, fontSize: 9, color: C.ink, textAlign: onLeft ? 'right' : 'left' }}>
              {String(a.value)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function ActivityOrdersPage({
  studioName,
  acc,
  monthName,
  F,
}: {
  studioName: string;
  acc: StudioAccountSpotlightSlideData;
  monthName: string;
  F: FontSet;
}) {
  const maxItems = 6;
  const items = acc.activeOrdersByProduct.slice(0, maxItems);
  const more = acc.activeOrdersByProduct.length - items.length;
  const fin = acc.financial;
  const potentialTag =
    fin.potentialSourceMode === 'partial'
      ? `(${fin.potentialSourceLabel || 'Partial'})`
      : `(${fin.queueCount} QUEUE)`;
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <HeaderStrip studioName={studioName} F={F} />
      <PageTitle F={F}>MARKET (ADMIN) - Activity Orders Detail</PageTitle>
      <View style={{ position: 'absolute', left: 40, top: 178 }}>
        <OrdersDonut acc={acc} F={F} />
      </View>
      <View style={{ position: 'absolute', left: 580, top: 168, right: 40 }}>
        <SectionLabel F={F} size={13}>Active Order</SectionLabel>
        <View style={{ marginTop: 2 }}>
          {items.length > 0 ? (
            items.map((it, i) => (
              <Bullet key={i} F={F} size={10}>{`${it.count} - ${clamp(it.label, 40)}`}</Bullet>
            ))
          ) : (
            <Bullet F={F} size={10}>Belum ada order aktif</Bullet>
          )}
          {more > 0 ? <Bullet F={F} size={10}>{`+${more} jenis lainnya`}</Bullet> : null}
        </View>

        <View style={{ marginTop: 12 }}>
          <SectionLabel F={F} size={13}>{`Earn in ${monthName}`}</SectionLabel>
          <Bullet F={F} size={10}>{`Real: ${formatEditorialUsd(fin.realEarnUsd)}`}</Bullet>
          <Bullet F={F} size={10}>{`${formatEditorialIdr(fin.realEarnIdr)} (Estimated)`}</Bullet>
        </View>

        <View style={{ marginTop: 18 }}>
          <SectionLabel F={F} size={13}>Potensi Pendapatan</SectionLabel>
          <Bullet F={F} size={10}>{`${formatEditorialUsd(fin.potentialQueueUsd)} ${potentialTag}`}</Bullet>
          <Bullet F={F} size={10}>{`${formatEditorialIdr(fin.potentialQueueIdr)} (Estimated)`}</Bullet>
        </View>
      </View>
    </Page>
  );
}

// ============================================================================
// PAGE: MARKET (ADMIN) - LAST 7 DAY
// ============================================================================

function Last7DayPage({
  studioName,
  acc,
  F,
}: {
  studioName: string;
  acc: StudioAccountSpotlightSlideData;
  F: FontSet;
}) {
  const l7 = acc.last7Days;
  const itemList = (list: { label: string; count: number }[]) =>
    list.slice(0, 6).map((it, i) => (
      <Bullet key={i} F={F} size={10}>{`${it.count} - ${clamp(it.label, 34)}`}</Bullet>
    ));
  const notes = l7.adminNotes.slice(0, 7);
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <HeaderStrip studioName={studioName} F={F} />
      <PageTitle F={F}>MARKET (ADMIN) - Last 7 Day</PageTitle>
      <View style={{ position: 'absolute', left: MARGIN_X, right: MARGIN_X, top: 212, flexDirection: 'row' }}>
        <View style={{ flex: 1, paddingRight: 16 }}>
          <SectionLabel F={F} size={13}>{`New Chat - ${l7.newChatCount}`}</SectionLabel>
          <View style={{ marginTop: 3 }}>{itemList(l7.newChatItems)}</View>
        </View>
        <View style={{ flex: 1, paddingRight: 16 }}>
          <SectionLabel F={F} size={13}>{`New Order - ${l7.newOrderCount}`}</SectionLabel>
          <View style={{ marginTop: 3 }}>{itemList(l7.newOrderItems)}</View>
        </View>
        <View style={{ flex: 1 }}>
          <SectionLabel F={F} size={13}>{`Completed - ${l7.completedCount}`}</SectionLabel>
          <View style={{ marginTop: 3 }}>
            <Bullet F={F} size={10}>{`Earn: ${formatEditorialUsd(l7.completedEarnUsd)}`}</Bullet>
            <Bullet F={F} size={10}>{`Tip: ${formatEditorialUsd(l7.completedTipUsd)}`}</Bullet>
          </View>
        </View>
      </View>
      <View style={{ position: 'absolute', left: MARGIN_X, right: MARGIN_X, top: 388 }}>
        <SectionLabel F={F} size={13}>Catatan Admin</SectionLabel>
        <View style={{ marginTop: 4 }}>
          {(notes.length > 0 ? notes : ['']).map((n, i) => (
            <View key={i} style={{ flexDirection: 'row', marginTop: 2 }}>
              <Text style={{ ...F.reg, fontSize: 10, color: C.text, width: 18, textAlign: 'right', marginRight: 6 }}>
                {`${i + 1}.`}
              </Text>
              <Text style={{ ...F.reg, fontSize: 10, color: C.text, flex: 1 }}>{clamp(n, 150)}</Text>
            </View>
          ))}
        </View>
      </View>
    </Page>
  );
}

// ============================================================================
// PAGE: RENSTRA / KPI (4 blue pills on a rule + checklist columns)
// ============================================================================

interface KpiColumn {
  title: string;
  items: StudioDeckDynamicKpiItem[];
}

function CheckBox({ done }: { done: boolean }) {
  return (
    <Svg width={22} height={20} viewBox="0 0 22 20">
      <Rect x={1} y={5} width={13} height={13} stroke="#222222" strokeWidth={1} fill="none" />
      {done ? (
        <Path d="M 3 11 L 7.5 16 L 20 1" stroke={C.checkTeal} strokeWidth={2.4} fill="none" />
      ) : null}
    </Svg>
  );
}

function RenstraPage({
  studioName,
  title,
  columns,
  F,
}: {
  studioName: string;
  title: string;
  columns: KpiColumn[];
  F: FontSet;
}) {
  const n = Math.max(1, columns.length);
  const pillW = n >= 4 ? 166 : 190;
  const colW = (PAGE_W - 2 * 40) / n;
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <HeaderStrip studioName={studioName} F={F} />
      <PageTitle F={F}>{title}</PageTitle>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 200, height: 1, backgroundColor: C.rule }} />
      <View style={{ position: 'absolute', left: 40, right: 40, top: 184, flexDirection: 'row' }}>
        {columns.map((col, idx) => (
          <View key={idx} style={{ width: colW, alignItems: 'center' }}>
            <View
              style={{
                width: pillW,
                height: 32,
                borderRadius: 16,
                backgroundColor: C.pill,
                borderWidth: 1.5,
                borderColor: C.pillEdge,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ ...F.med, fontSize: 13, color: C.white }}>{clamp(col.title, 20)}</Text>
            </View>
            <View style={{ width: colW - 14, marginTop: 14 }}>
              {col.items.map((it, i) => (
                <View key={i} style={{ flexDirection: 'row', marginBottom: 9 }}>
                  <CheckBox done={it.done} />
                  <Text style={{ ...F.reg, fontSize: 9.5, color: C.text, marginLeft: 4, width: 8 }}>•</Text>
                  <Text style={{ ...F.reg, fontSize: 9.5, color: C.text, flex: 1, lineHeight: 1.3 }}>
                    {clamp(it.targetMetric ? `${it.text} - ${it.targetMetric}` : it.text, 90)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
    </Page>
  );
}

/** Paginates pillars into pages of max 4 columns × max 6 items each. */
function paginateKpiColumns(
  pillars: ReadonlyArray<{ title: string; items: StudioDeckDynamicKpiItem[] }>
): KpiColumn[][] {
  const MAX_ITEMS = 6;
  const cols: KpiColumn[] = [];
  for (const p of pillars) {
    if (p.items.length === 0) continue;
    const parts = chunk(p.items, MAX_ITEMS);
    parts.forEach((items, idx) =>
      cols.push({ title: idx === 0 ? p.title : `${p.title} (lanj.)`, items })
    );
  }
  return chunk(cols, 4);
}

// ============================================================================
// PAGES: PERSONAL TEAM
// ============================================================================

function PersonalTeamCoverPage({
  dateLabel,
  logoUrl,
  F,
}: {
  dateLabel: string;
  logoUrl?: string;
  F: FontSet;
}) {
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: PAGE_W,
          height: 312,
          backgroundColor: C.dark,
          overflow: 'hidden',
        }}
      >
        <GlowBackdrop width={PAGE_W} height={312} blobs={[{ cx: 640, cy: 120, r: 380, opacity: 0.5 }]} />
        {logoUrl ? (
          <Image
            src={logoUrl}
            style={{ position: 'absolute', left: PAGE_W / 2 - 90, top: 66, width: 180, height: 180, objectFit: 'contain' }}
          />
        ) : null}
      </View>
      <View style={{ position: 'absolute', left: 34, top: 384 }}>
        <Text style={{ ...F.black, fontSize: 56, lineHeight: 1.05, color: C.personal, letterSpacing: 2 }}>PERSONAL</Text>
        <Text style={{ ...F.black, fontSize: 56, lineHeight: 1.05, color: C.personal, letterSpacing: 2 }}>TEAM</Text>
      </View>
      <View
        style={{
          position: 'absolute',
          left: 250,
          right: 56,
          bottom: 30,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <View style={{ flex: 1, height: 1, backgroundColor: C.personal, marginRight: 14 }} />
        <Text style={{ ...F.reg, fontSize: 10, color: C.personal }}>{dateLabel}</Text>
      </View>
    </Page>
  );
}

function Stripes() {
  return (
    <Svg width={40} height={120} viewBox="0 0 40 120">
      {[0, 1, 2, 3, 4].map((i) => (
        <Line key={`h-${i}`} x1={i * 9} y1={0} x2={i * 9 + 14} y2={14} stroke={C.personal} strokeWidth={3.2} />
      ))}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <Line key={`v-${i}`} x1={0} y1={i * 14} x2={12} y2={i * 14 + 12} stroke={C.personal} strokeWidth={3.2} />
      ))}
    </Svg>
  );
}

function MemberPage({
  studioName,
  member,
  note,
  avatar,
  F,
}: {
  studioName: string;
  member: StudioDeckTeamMember;
  note?: WeeklyPersonalNote;
  avatar?: string;
  F: FontSet;
}) {
  const isLead = member.isPic || /koordinator|coordinator|lead/i.test(member.role);
  const heading = isLead ? member.name : `Team - ${member.name}`;
  const teknis = splitLines(note?.teknis).slice(0, 7);
  const nonTeknis = splitLines(note?.nonTeknis).slice(0, 6);
  return (
    <Page size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
      <HeaderStrip studioName={studioName} F={F} />
      <Text
        style={{
          ...F.bold,
          position: 'absolute',
          left: MARGIN_X,
          right: MARGIN_X,
          top: 104,
          fontSize: heading.length > 34 ? 24 : 30,
          color: C.ink,
        }}
      >
        {clamp(heading, 48)}
      </Text>
      <View
        style={{
          position: 'absolute',
          left: MARGIN_X,
          top: 154,
          width: 290,
          height: 22,
          borderRadius: 11,
          backgroundColor: C.pill,
          borderWidth: 1.5,
          borderColor: C.pillEdge,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ ...F.reg, fontSize: 8.5, color: C.white, letterSpacing: 0.8 }}>
          {clamp(member.role || 'Anggota Tim', 44)}
        </Text>
      </View>

      <View style={{ position: 'absolute', left: 70, top: 208 }}>
        <Stripes />
      </View>
      <View
        style={{
          position: 'absolute',
          left: 82,
          top: 222,
          width: 252,
          height: 272,
          borderRadius: 12,
          overflow: 'hidden',
          backgroundColor: '#E8E8EE',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {avatar ? (
          <Image src={avatar} style={{ width: 252, height: 272, objectFit: 'cover' }} />
        ) : (
          <Text style={{ ...F.black, fontSize: 80, color: C.personal }}>{initials(member.name)}</Text>
        )}
      </View>

      <View style={{ position: 'absolute', left: 380, right: 60, top: 176 }}>
        <Text style={{ ...F.bold, fontSize: 14, color: C.ink }}>Teknis</Text>
        {(teknis.length > 0 ? teknis : ['']).map((t, i) => (
          <Bullet key={`t-${i}`} F={F} size={10}>{clamp(t, 110)}</Bullet>
        ))}
      </View>
      <View style={{ position: 'absolute', left: 380, right: 60, top: 372 }}>
        <Text style={{ ...F.bold, fontSize: 14, color: C.ink }}>Non Teknis</Text>
        {(nonTeknis.length > 0 ? nonTeknis : ['']).map((t, i) => (
          <Bullet key={`n-${i}`} F={F} size={10}>{clamp(t, 110)}</Bullet>
        ))}
      </View>
    </Page>
  );
}

// ============================================================================
// DOCUMENT
// ============================================================================

export function StudioWeeklyCanvaPdfDocument(props: StudioWeeklyCanvaPdfProps) {
  const F = buildFontSet(props.canvaFont ?? 'Helvetica');
  const data = buildCanvaWeeklyDeckData(props);
  const studioName = data.studioName;
  const monthName = monthNameOf(data.activeMonth);
  const dateLabel = weekDateRangeLabel(data.activeMonth, data.selectedWeek);
  const avatarMap = props.preloadedAvatarMap;

  const OMSET_ROWS_PER_PAGE = 9;
  const omsetPages = chunk(
    data.omsetMatrixRows.length > 0 ? data.omsetMatrixRows : data.omsetMatrixDisplayRows,
    OMSET_ROWS_PER_PAGE
  );
  if (omsetPages.length === 0) omsetPages.push([]);

  const studioRenstraPages = data.studioRenstra.hasContent
    ? paginateKpiColumns(
        data.studioRenstra.pillars.map((p) => ({
          title: p.title,
          items: p.items.map((it) => ({ id: it.id, text: it.title, done: Boolean(it.completed) })),
        }))
      )
    : [];

  return (
    <Document
      title={`Weekly Report — ${studioName} — ${dateLabel}`}
      author="Santher"
      subject={`Weekly Report ${studioName} (${data.activeMonth} · Week ${data.selectedWeek})`}
    >
      <DarkHeroPage
        studioName={studioName}
        eyebrow="Weekly Report"
        titleLines={coverTitleLines(studioName)}
        dateLabel={dateLabel}
        logoUrl={props.studioLogoUrl}
        F={F}
      />

      {omsetPages.map((rows, idx) => (
        <Page key={`omset-${idx}`} size={[PAGE_W, PAGE_H]} style={{ backgroundColor: C.white }}>
          <HeaderStrip studioName={studioName} F={F} />
          <PageTitle F={F}>{idx === 0 ? 'Progress Omset' : 'Progress Omset (lanjutan)'}</PageTitle>
          <View style={{ position: 'absolute', left: MARGIN_X, top: 196 }}>
            <OmsetTable
              rows={rows}
              totals={data.totals}
              monthName={monthName}
              F={F}
              showWeeklyRow={idx === omsetPages.length - 1}
            />
          </View>
          {idx === 0 ? (
            <View style={{ position: 'absolute', left: 512, top: 196 }}>
              <RevenueBarChart points={data.rollingMrg.points} F={F} />
            </View>
          ) : null}
        </Page>
      ))}

      {studioRenstraPages.map((cols, idx) => (
        <RenstraPage
          key={`studio-renstra-${idx}`}
          studioName={studioName}
          title={`Renstra / KPI ${studioName} - ${monthName}`}
          columns={cols}
          F={F}
        />
      ))}

      {data.accountSpotlights.map((acc, accIdx) => {
        const color = ACCOUNT_COLORS[accIdx % ACCOUNT_COLORS.length];
        const kpiPages = paginateKpiColumns(acc.kpiPillarList);
        return (
          <React.Fragment key={`acc-${acc.accountId}-${accIdx}`}>
            <AccountCoverPage
              studioName={studioName}
              acc={acc}
              color={color}
              dateLabel={dateLabel}
              avatar={resolveImg(acc.picAvatarUrl, avatarMap)}
              F={F}
            />
            <ActivityOrdersPage studioName={studioName} acc={acc} monthName={monthName} F={F} />
            <Last7DayPage studioName={studioName} acc={acc} F={F} />
            {kpiPages.map((cols, pIdx) => (
              <RenstraPage
                key={`kpi-${pIdx}`}
                studioName={studioName}
                title={`Renstra / KPI ${acc.accountName} - ${monthName}`}
                columns={cols}
                F={F}
              />
            ))}
          </React.Fragment>
        );
      })}

      {data.teamMembers.length > 0 ? (
        <PersonalTeamCoverPage dateLabel={dateLabel} logoUrl={props.studioLogoUrl} F={F} />
      ) : null}
      {data.teamMembers.map((m) => (
        <MemberPage
          key={`member-${m.id}`}
          studioName={studioName}
          member={m}
          note={props.personalNotes?.[m.id]}
          avatar={resolveImg(m.avatarUrl, avatarMap)}
          F={F}
        />
      ))}

      <DarkHeroPage
        studioName={studioName}
        titleLines={['Terima Kasih']}
        dateLabel={dateLabel}
        F={F}
      />
    </Document>
  );
}

// ============================================================================
// GENERATOR
// ============================================================================

let poppinsRegisteredFor: string | null = null;

function registerPoppins(origin: string): boolean {
  const base = origin.replace(/\/$/, '');
  if (poppinsRegisteredFor === base) return true;
  try {
    Font.register({
      family: 'Poppins',
      fonts: [
        { src: `${base}/fonts/Poppins-Regular.ttf`, fontWeight: 400 },
        { src: `${base}/fonts/Poppins-Medium.ttf`, fontWeight: 500 },
        { src: `${base}/fonts/Poppins-SemiBold.ttf`, fontWeight: 600 },
        { src: `${base}/fonts/Poppins-Bold.ttf`, fontWeight: 700 },
        { src: `${base}/fonts/Poppins-ExtraBold.ttf`, fontWeight: 800 },
      ],
    });
    Font.registerHyphenationCallback((word) => [word]);
    poppinsRegisteredFor = base;
    return true;
  } catch {
    return false;
  }
}

export async function generateStudioWeeklyCanvaPdfBlob(
  props: StudioWeeklyCanvaPdfProps
): Promise<Blob> {
  const origin = typeof window !== 'undefined' ? window.location.origin : undefined;

  let canvaFont: CanvaFontFamily = 'Helvetica';
  if (origin && typeof fetch !== 'undefined') {
    try {
      const res = await fetch(`${origin}/fonts/Poppins-Regular.ttf`, { method: 'HEAD' });
      if (res.ok && registerPoppins(origin)) canvaFont = 'Poppins';
    } catch {
      canvaFont = 'Helvetica';
    }
  }

  const resolveUrl = (raw?: string | null): string | undefined => {
    if (!raw || !raw.trim()) return undefined;
    const t = raw.trim();
    if (t.startsWith('http://') || t.startsWith('https://') || t.startsWith('data:image/')) return t;
    if (t.startsWith('/') && origin) return `${origin}${t}`;
    return t;
  };

  const avatarUrls = new Set<string>();
  for (const m of props.hrMembers ?? []) {
    const u = resolveUrl(m.avatar_url ?? m.avatarUrl);
    if (u) avatarUrls.add(u);
  }
  for (const t of props.hrTalents ?? []) {
    const u = resolveUrl(t.avatar_url ?? t.avatarUrl);
    if (u) avatarUrls.add(u);
  }

  const [studioLogoUrl, avatarEntries] = await Promise.all([
    preloadImageForPdfRenderer(resolveUrl(props.studioLogoUrl)),
    Promise.all(
      Array.from(avatarUrls).map(async (u) => [u, await preloadImageForPdfRenderer(u)] as const)
    ),
  ]);
  const preloadedAvatarMap: Record<string, string> = { ...(props.preloadedAvatarMap ?? {}) };
  for (const [u, converted] of avatarEntries) {
    if (converted) preloadedAvatarMap[u] = converted;
  }

  const normalized: StudioWeeklyCanvaPdfProps = {
    ...props,
    studioLogoUrl,
    preloadedAvatarMap,
  };

  try {
    return await pdf(<StudioWeeklyCanvaPdfDocument {...normalized} canvaFont={canvaFont} />).toBlob();
  } catch {
    return await pdf(<StudioWeeklyCanvaPdfDocument {...normalized} canvaFont="Helvetica" />).toBlob();
  }
}
