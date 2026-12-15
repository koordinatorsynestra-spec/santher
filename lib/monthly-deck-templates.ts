/**
 * Santer Workspace — Monthly Report Deck Templates (6 Distinct Layouts + Palettes),
 * Safe Font Pairing & Override System, Smart Category 1 Payroll/Allowance Grouping,
 * Zero-Overlap Multi-Column Notes Splitter & 6-Category 2-Column CPM Balancer.
 *
 * Pure TypeScript · Zero React / @react-pdf / DOM / Supabase runtime imports.
 * Shared 1:1 between `components/reports/monthly-report-pdf.tsx` (Vector PDF)
 * and `app/dashboard/reports/page.tsx` (Live 16:9 Slide Preview).
 */

export const REPORT_DECK_TEMPLATE_STORAGE_KEY =
  'sw_report_deck_template' as const;
export const REPORT_DECK_FONT_STORAGE_KEY = 'sw_report_deck_font' as const;

export type MonthlyDeckTemplateId =
  | 'helios'
  | 'minimal'
  | 'boardroom'
  | 'editorial'
  | 'nordic'
  | 'ledger';

export type MonthlyDeckFontMode = 'auto' | 'sans' | 'serif' | 'mono';

export type PdfBuiltInBaseFamily = 'Helvetica' | 'Times-Roman' | 'Courier';

export interface MonthlyDeckPalette {
  canvasBg: string;
  cardBg: string;
  porcelain: string;
  subtleSurface: string;
  accentSurface: string;
  accentSurfaceBorder: string;
  border: string;
  borderSoft: string;
  ink: string;
  inkSecondary: string;
  inkMicro: string;
  accent: string;
  accentDeep: string;
  barMuted: string;
  barSoft: string;
  headerBandBg: string;
  headerBandInk: string;
  headerBandMuted: string;
  headerBandAccent: string;
  headerPillBg: string;
  headerPillBorder: string;
  headerPillInk: string;
  equityHighlightBg: string;
  equityHighlightInk: string;
  equityHighlightSub: string;
  surplusInk: string;
  surplusBg: string;
  surplusBorder: string;
  deficitInk: string;
  deficitBg: string;
  deficitBorder: string;
  sandInk: string;
  sandBg: string;
}

export interface MonthlyDeckLayoutFlags {
  overviewMode:
    | 'split_sidebar'
    | 'top_banner'
    | 'boardroom_band'
    | 'editorial_masthead'
    | 'nordic_bento'
    | 'ledger_dossier';
  studioMode:
    | 'classic_bento'
    | 'top_identity_strip'
    | 'boardroom_dark_header'
    | 'editorial_masthead'
    | 'nordic_kpi_strip'
    | 'ledger_dossier';
}

export interface MonthlyDeckStyleTokens {
  cardRadiusPt: number;
  innerRadiusPt: number;
  pillRadiusPt: number;
  borderWidthPt: number;
  topAccentWidthPt: number;
  sectionNumberPrefix: boolean;
  italicNotesHeader: boolean;
}

export interface MonthlyDeckTemplateSpec {
  id: MonthlyDeckTemplateId;
  name: string;
  shortBadge: string;
  styleTag: string;
  subtitle: string;
  defaultFontPersonality: 'sans' | 'serif' | 'mono';
  swatches: readonly [string, string, string];
  layout: MonthlyDeckLayoutFlags;
  style: MonthlyDeckStyleTokens;
  palette: MonthlyDeckPalette;
}

export const MONTHLY_DECK_TEMPLATES: Record<
  MonthlyDeckTemplateId,
  MonthlyDeckTemplateSpec
> = {
  helios: {
    id: 'helios',
    name: 'Muted Helios',
    shortBadge: 'Signature Editorial',
    styleTag: 'Sans · Signature',
    subtitle: 'Warm Ivory-Plum · Soft Rounded Bento',
    defaultFontPersonality: 'sans',
    swatches: ['#FAF8FA', '#7E5A79', '#F5EFF8'],
    layout: {
      overviewMode: 'split_sidebar',
      studioMode: 'classic_bento',
    },
    style: {
      cardRadiusPt: 12,
      innerRadiusPt: 8,
      pillRadiusPt: 999,
      borderWidthPt: 1,
      topAccentWidthPt: 0,
      sectionNumberPrefix: false,
      italicNotesHeader: false,
    },
    palette: {
      canvasBg: '#FAF8FA',
      cardBg: '#FFFFFF',
      porcelain: '#FCFBFE',
      subtleSurface: '#F7F4F9',
      accentSurface: '#F5EFF8',
      accentSurfaceBorder: '#DFCFE6',
      border: '#E6E0EC',
      borderSoft: '#EFEAF3',
      ink: '#1F1926',
      inkSecondary: '#5D5468',
      inkMicro: '#857B92',
      accent: '#7E5A79',
      accentDeep: '#5C3D58',
      barMuted: '#D7C8D8',
      barSoft: '#EAE1EE',
      headerBandBg: '#F7F4F9',
      headerBandInk: '#1F1926',
      headerBandMuted: '#5D5468',
      headerBandAccent: '#7E5A79',
      headerPillBg: '#F5EFF8',
      headerPillBorder: '#DFCFE6',
      headerPillInk: '#5C3D58',
      equityHighlightBg: '#7E5A79',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#F3EAF2',
      surplusInk: '#1F7A5A',
      surplusBg: '#ECF8F3',
      surplusBorder: '#C7E8D8',
      deficitInk: '#B4435C',
      deficitBg: '#FDF0F3',
      deficitBorder: '#F3CED7',
      sandInk: '#8A6544',
      sandBg: '#F9F1E8',
    },
  },
  minimal: {
    id: 'minimal',
    name: 'Executive Clean',
    shortBadge: 'Swiss Mentor Grid',
    styleTag: 'Sans · Swiss',
    subtitle: 'Pure White · Slate Hairline · Sharp Grid',
    defaultFontPersonality: 'sans',
    swatches: ['#FFFFFF', '#0F172A', '#E2E8F0'],
    layout: {
      overviewMode: 'top_banner',
      studioMode: 'top_identity_strip',
    },
    style: {
      cardRadiusPt: 5,
      innerRadiusPt: 4,
      pillRadiusPt: 6,
      borderWidthPt: 1,
      topAccentWidthPt: 0,
      sectionNumberPrefix: false,
      italicNotesHeader: false,
    },
    palette: {
      canvasBg: '#FFFFFF',
      cardBg: '#FFFFFF',
      porcelain: '#F8FAFC',
      subtleSurface: '#F8FAFC',
      accentSurface: '#F1F5F9',
      accentSurfaceBorder: '#CBD5E1',
      border: '#E2E8F0',
      borderSoft: '#F1F5F9',
      ink: '#0F172A',
      inkSecondary: '#475569',
      inkMicro: '#64748B',
      accent: '#1E293B',
      accentDeep: '#0F172A',
      barMuted: '#CBD5E1',
      barSoft: '#E2E8F0',
      headerBandBg: '#F8FAFC',
      headerBandInk: '#0F172A',
      headerBandMuted: '#475569',
      headerBandAccent: '#1E293B',
      headerPillBg: '#FFFFFF',
      headerPillBorder: '#CBD5E1',
      headerPillInk: '#0F172A',
      equityHighlightBg: '#0F172A',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#CBD5E1',
      surplusInk: '#15803D',
      surplusBg: '#F0FDF4',
      surplusBorder: '#BBF7D0',
      deficitInk: '#BE123C',
      deficitBg: '#FFF1F2',
      deficitBorder: '#FECDD3',
      sandInk: '#92400E',
      sandBg: '#FEF3C7',
    },
  },
  boardroom: {
    id: 'boardroom',
    name: 'Boardroom Contrast',
    shortBadge: 'Dark-Header Pitch',
    styleTag: 'Display · Gold',
    subtitle: 'Charcoal #16141E · Amber Gold · Crisp Cards',
    defaultFontPersonality: 'sans',
    swatches: ['#16141E', '#D97706', '#FFFFFF'],
    layout: {
      overviewMode: 'boardroom_band',
      studioMode: 'boardroom_dark_header',
    },
    style: {
      cardRadiusPt: 10,
      innerRadiusPt: 7,
      pillRadiusPt: 999,
      borderWidthPt: 1,
      topAccentWidthPt: 0,
      sectionNumberPrefix: false,
      italicNotesHeader: false,
    },
    palette: {
      canvasBg: '#F4F3F8',
      cardBg: '#FFFFFF',
      porcelain: '#FAFAFC',
      subtleSurface: '#F1EFF6',
      accentSurface: '#FEF3C7',
      accentSurfaceBorder: '#FDE68A',
      border: '#E2DFEA',
      borderSoft: '#EFEDF5',
      ink: '#16141E',
      inkSecondary: '#524C61',
      inkMicro: '#7A7389',
      accent: '#D97706',
      accentDeep: '#16141E',
      barMuted: '#CBC6D8',
      barSoft: '#E4E0EE',
      headerBandBg: '#16141E',
      headerBandInk: '#FFFFFF',
      headerBandMuted: '#D1CEE0',
      headerBandAccent: '#F59E0B',
      headerPillBg: '#262235',
      headerPillBorder: '#D97706',
      headerPillInk: '#FDE68A',
      equityHighlightBg: '#16141E',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#FDE68A',
      surplusInk: '#1F7A5A',
      surplusBg: '#ECF8F3',
      surplusBorder: '#C7E8D8',
      deficitInk: '#B4435C',
      deficitBg: '#FDF0F3',
      deficitBorder: '#F3CED7',
      sandInk: '#92400E',
      sandBg: '#FEF3C7',
    },
  },
  editorial: {
    id: 'editorial',
    name: 'Classic Editorial',
    shortBadge: 'Investor Magazine',
    styleTag: 'Serif · Editorial',
    subtitle: 'Warm Cream #FAF7F2 · Forest Green · Print Rules',
    defaultFontPersonality: 'serif',
    swatches: ['#FAF7F2', '#244034', '#1C1917'],
    layout: {
      overviewMode: 'editorial_masthead',
      studioMode: 'editorial_masthead',
    },
    style: {
      cardRadiusPt: 2,
      innerRadiusPt: 2,
      pillRadiusPt: 3,
      borderWidthPt: 1,
      topAccentWidthPt: 2,
      sectionNumberPrefix: false,
      italicNotesHeader: true,
    },
    palette: {
      canvasBg: '#FAF7F2',
      cardBg: '#FFFFFF',
      porcelain: '#FDFBF7',
      subtleSurface: '#F3EFE6',
      accentSurface: '#EBF2EE',
      accentSurfaceBorder: '#C6D9CE',
      border: '#DED8CC',
      borderSoft: '#ECE7DC',
      ink: '#1C1917',
      inkSecondary: '#57534E',
      inkMicro: '#78716C',
      accent: '#244034',
      accentDeep: '#1A3026',
      barMuted: '#C7C0B3',
      barSoft: '#E4DFD3',
      headerBandBg: '#FAF7F2',
      headerBandInk: '#1C1917',
      headerBandMuted: '#57534E',
      headerBandAccent: '#244034',
      headerPillBg: '#EBF2EE',
      headerPillBorder: '#244034',
      headerPillInk: '#1A3026',
      equityHighlightBg: '#244034',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#D6E6DC',
      surplusInk: '#1B5E3A',
      surplusBg: '#ECF5F0',
      surplusBorder: '#C2DEC9',
      deficitInk: '#9F2D3A',
      deficitBg: '#FCF0F1',
      deficitBorder: '#EBC8CC',
      sandInk: '#7C5329',
      sandBg: '#F5ECDF',
    },
  },
  nordic: {
    id: 'nordic',
    name: 'Nordic Soft Bento',
    shortBadge: 'Calm Modern SaaS',
    styleTag: 'Pill · Nordic',
    subtitle: 'Cool Mist #F3F7FA · Ocean & Teal · 4-KPI Strip',
    defaultFontPersonality: 'sans',
    swatches: ['#F3F7FA', '#1E3A5F', '#0F766E'],
    layout: {
      overviewMode: 'nordic_bento',
      studioMode: 'nordic_kpi_strip',
    },
    style: {
      cardRadiusPt: 16,
      innerRadiusPt: 11,
      pillRadiusPt: 999,
      borderWidthPt: 1,
      topAccentWidthPt: 0,
      sectionNumberPrefix: false,
      italicNotesHeader: false,
    },
    palette: {
      canvasBg: '#F3F7FA',
      cardBg: '#FFFFFF',
      porcelain: '#F8FBFD',
      subtleSurface: '#EAF1F7',
      accentSurface: '#E6F4F1',
      accentSurfaceBorder: '#B9E2DA',
      border: '#D7E3EE',
      borderSoft: '#E7EFF6',
      ink: '#0F2942',
      inkSecondary: '#47627B',
      inkMicro: '#6E879E',
      accent: '#0F766E',
      accentDeep: '#1E3A5F',
      barMuted: '#BDD0E0',
      barSoft: '#DCE8F2',
      headerBandBg: '#EAF1F7',
      headerBandInk: '#0F2942',
      headerBandMuted: '#47627B',
      headerBandAccent: '#0F766E',
      headerPillBg: '#E6F4F1',
      headerPillBorder: '#B9E2DA',
      headerPillInk: '#0F766E',
      equityHighlightBg: '#1E3A5F',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#BAE6FD',
      surplusInk: '#0F766E',
      surplusBg: '#E6F4F1',
      surplusBorder: '#B9E2DA',
      deficitInk: '#BE123C',
      deficitBg: '#FFF1F2',
      deficitBorder: '#FECDD3',
      sandInk: '#0369A1',
      sandBg: '#E0F2FE',
    },
  },
  ledger: {
    id: 'ledger',
    name: 'Crisp Financial Ledger',
    shortBadge: 'Audit Dossier',
    styleTag: 'Mono · Ledger',
    subtitle: 'Pure White · 1.5px Charcoal · Indexed [01]–[04]',
    defaultFontPersonality: 'mono',
    swatches: ['#FFFFFF', '#18181B', '#3730A3'],
    layout: {
      overviewMode: 'ledger_dossier',
      studioMode: 'ledger_dossier',
    },
    style: {
      cardRadiusPt: 0,
      innerRadiusPt: 0,
      pillRadiusPt: 0,
      borderWidthPt: 1.5,
      topAccentWidthPt: 0,
      sectionNumberPrefix: true,
      italicNotesHeader: false,
    },
    palette: {
      canvasBg: '#FFFFFF',
      cardBg: '#FFFFFF',
      porcelain: '#F4F4F5',
      subtleSurface: '#F4F4F5',
      accentSurface: '#EEF2FF',
      accentSurfaceBorder: '#3730A3',
      border: '#18181B',
      borderSoft: '#D4D4D8',
      ink: '#18181B',
      inkSecondary: '#3F3F46',
      inkMicro: '#71717A',
      accent: '#3730A3',
      accentDeep: '#1E1B4B',
      barMuted: '#A1A1AA',
      barSoft: '#E4E4E7',
      headerBandBg: '#F4F4F5',
      headerBandInk: '#18181B',
      headerBandMuted: '#3F3F46',
      headerBandAccent: '#3730A3',
      headerPillBg: '#EEF2FF',
      headerPillBorder: '#18181B',
      headerPillInk: '#3730A3',
      equityHighlightBg: '#18181B',
      equityHighlightInk: '#FFFFFF',
      equityHighlightSub: '#C7D2FE',
      surplusInk: '#166534',
      surplusBg: '#F0FDF4',
      surplusBorder: '#166534',
      deficitInk: '#991B1B',
      deficitBg: '#FEF2F2',
      deficitBorder: '#991B1B',
      sandInk: '#3730A3',
      sandBg: '#EEF2FF',
    },
  },
};

export const MONTHLY_DECK_TEMPLATE_LIST: readonly MonthlyDeckTemplateSpec[] = [
  MONTHLY_DECK_TEMPLATES.helios,
  MONTHLY_DECK_TEMPLATES.minimal,
  MONTHLY_DECK_TEMPLATES.boardroom,
  MONTHLY_DECK_TEMPLATES.editorial,
  MONTHLY_DECK_TEMPLATES.nordic,
  MONTHLY_DECK_TEMPLATES.ledger,
];

export const MONTHLY_DECK_FONT_MODE_LIST: ReadonlyArray<{
  id: MonthlyDeckFontMode;
  shortLabel: string;
  label: string;
}> = [
  { id: 'auto', shortLabel: 'Auto', label: 'Auto (Sesuai Template)' },
  { id: 'sans', shortLabel: 'Sans', label: 'Modern Sans' },
  { id: 'serif', shortLabel: 'Serif', label: 'Classic Serif' },
  { id: 'mono', shortLabel: 'Mono', label: 'Financial Mono' },
];

/**
 * Resolves a valid `MonthlyDeckTemplateSpec`, defaulting safely to `'helios'`.
 */
export function resolveMonthlyDeckTemplate(
  rawId?: string | null
): MonthlyDeckTemplateSpec {
  const clean = (rawId ?? '').trim().toLowerCase();
  if (clean === 'minimal') return MONTHLY_DECK_TEMPLATES.minimal;
  if (clean === 'boardroom') return MONTHLY_DECK_TEMPLATES.boardroom;
  if (clean === 'editorial') return MONTHLY_DECK_TEMPLATES.editorial;
  if (clean === 'nordic') return MONTHLY_DECK_TEMPLATES.nordic;
  if (clean === 'ledger') return MONTHLY_DECK_TEMPLATES.ledger;
  return MONTHLY_DECK_TEMPLATES.helios;
}

/**
 * Resolves a valid `MonthlyDeckFontMode`, defaulting safely to `'auto'`.
 */
export function resolveMonthlyDeckFontMode(
  rawMode?: string | null
): MonthlyDeckFontMode {
  const clean = (rawMode ?? '').trim().toLowerCase();
  if (clean === 'sans') return 'sans';
  if (clean === 'serif') return 'serif';
  if (clean === 'mono') return 'mono';
  return 'auto';
}

// ============================================================================
// SAFE PDF & HTML FONT PAIRING RESOLVER (ZERO MISSING-FONT ERRORS!)
// ============================================================================

export interface MonthlyDeckFontSpec {
  mode: MonthlyDeckFontMode;
  effectivePersonality: 'sans' | 'serif' | 'mono';
  /** Guaranteed built-in @react-pdf/renderer primary family ('Helvetica' | 'Times-Roman' | 'Courier') */
  pdfPrimaryBuiltIn: PdfBuiltInBaseFamily;
  /** Heading PDF font tokens */
  pdfHeadingRegular: string;
  pdfHeadingBold: string;
  pdfHeadingItalic: string;
  pdfHeadingBoldWeight?: number;
  /** Body PDF font tokens */
  pdfBodyRegular: string;
  pdfBodySemiBold: string;
  pdfBodyBold: string;
  pdfBodySemiWeight?: number;
  pdfBodyBoldWeight?: number;
  /** Numeric / Section Tag PDF font tokens */
  pdfNumericRegular: string;
  pdfNumericBold: string;
  pdfNumericBoldWeight?: number;
  /** CSS font-family stacks for Live 16:9 Slide Preview */
  cssHeadingFont: string;
  cssBodyFont: string;
  cssNumericFont: string;
}

const CSS_SANS_STACK =
  "var(--font-geist-sans), 'Plus Jakarta Sans', Inter, system-ui, -apple-system, sans-serif";
const CSS_SERIF_STACK =
  "var(--font-newsreader), Georgia, 'Times New Roman', Times, serif";
const CSS_MONO_STACK =
  "var(--font-geist-mono), 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/**
 * Resolves 100% offline-safe PDF font families (`Helvetica`, `Times-Roman`, `Courier`
 * plus optional pre-verified `'Geist'` for Sans) and matching HTML CSS stacks.
 * Never sets numeric `fontWeight` or `fontStyle` on PDFKit Standard-14 fonts.
 */
export function resolveMonthlyDeckFontSpec(
  rawTemplateId?: string | null,
  rawFontMode?: string | null,
  options?: { customSansFamily?: 'Geist' | 'Helvetica' }
): MonthlyDeckFontSpec {
  const tpl = resolveMonthlyDeckTemplate(rawTemplateId);
  const mode = resolveMonthlyDeckFontMode(rawFontMode);
  const effectivePersonality: 'sans' | 'serif' | 'mono' =
    mode === 'auto' ? tpl.defaultFontPersonality : mode;

  const useGeist = options?.customSansFamily === 'Geist';
  const sansReg = useGeist ? 'Geist' : 'Helvetica';
  const sansSemi = useGeist ? 'Geist' : 'Helvetica-Bold';
  const sansSemiW = useGeist ? 600 : undefined;
  const sansBold = useGeist ? 'Geist' : 'Helvetica-Bold';
  const sansBoldW = useGeist ? 700 : undefined;

  if (effectivePersonality === 'serif') {
    const isEditorialHybrid = mode === 'auto' && tpl.id === 'editorial';
    return {
      mode,
      effectivePersonality: 'serif',
      pdfPrimaryBuiltIn: 'Times-Roman',
      pdfHeadingRegular: 'Times-Roman',
      pdfHeadingBold: 'Times-Bold',
      pdfHeadingItalic: 'Times-Italic',
      pdfHeadingBoldWeight: undefined,
      pdfBodyRegular: isEditorialHybrid ? sansReg : 'Times-Roman',
      pdfBodySemiBold: isEditorialHybrid ? sansSemi : 'Times-Bold',
      pdfBodyBold: isEditorialHybrid ? sansBold : 'Times-Bold',
      pdfBodySemiWeight: isEditorialHybrid ? sansSemiW : undefined,
      pdfBodyBoldWeight: isEditorialHybrid ? sansBoldW : undefined,
      pdfNumericRegular: isEditorialHybrid ? sansReg : 'Times-Roman',
      pdfNumericBold: isEditorialHybrid ? sansBold : 'Times-Bold',
      pdfNumericBoldWeight: isEditorialHybrid ? sansBoldW : undefined,
      cssHeadingFont: CSS_SERIF_STACK,
      cssBodyFont: isEditorialHybrid ? CSS_SANS_STACK : CSS_SERIF_STACK,
      cssNumericFont: isEditorialHybrid ? CSS_SANS_STACK : CSS_SERIF_STACK,
    };
  }

  if (effectivePersonality === 'mono') {
    const isLedgerHybrid = mode === 'auto' && tpl.id === 'ledger';
    return {
      mode,
      effectivePersonality: 'mono',
      pdfPrimaryBuiltIn: 'Courier',
      pdfHeadingRegular: isLedgerHybrid ? sansReg : 'Courier',
      pdfHeadingBold: isLedgerHybrid ? sansBold : 'Courier-Bold',
      pdfHeadingItalic: 'Courier-Oblique',
      pdfHeadingBoldWeight: isLedgerHybrid ? sansBoldW : undefined,
      pdfBodyRegular: isLedgerHybrid ? sansReg : 'Courier',
      pdfBodySemiBold: 'Courier-Bold',
      pdfBodyBold: 'Courier-Bold',
      pdfBodySemiWeight: undefined,
      pdfBodyBoldWeight: undefined,
      pdfNumericRegular: 'Courier',
      pdfNumericBold: 'Courier-Bold',
      pdfNumericBoldWeight: undefined,
      cssHeadingFont: isLedgerHybrid ? CSS_SANS_STACK : CSS_MONO_STACK,
      cssBodyFont: isLedgerHybrid ? CSS_SANS_STACK : CSS_MONO_STACK,
      cssNumericFont: CSS_MONO_STACK,
    };
  }

  return {
    mode,
    effectivePersonality: 'sans',
    pdfPrimaryBuiltIn: 'Helvetica',
    pdfHeadingRegular: sansReg,
    pdfHeadingBold: sansBold,
    pdfHeadingItalic: 'Helvetica-Oblique',
    pdfHeadingBoldWeight: sansBoldW,
    pdfBodyRegular: sansReg,
    pdfBodySemiBold: sansSemi,
    pdfBodyBold: sansBold,
    pdfBodySemiWeight: sansSemiW,
    pdfBodyBoldWeight: sansBoldW,
    pdfNumericRegular: sansReg,
    pdfNumericBold: sansBold,
    pdfNumericBoldWeight: sansBoldW,
    cssHeadingFont: CSS_SANS_STACK,
    cssBodyFont: CSS_SANS_STACK,
    cssNumericFont: CSS_SANS_STACK,
  };
}

// ============================================================================
// TASK 2: PERMANENT ZERO-OVERLAP & ZERO-TRUNCATION MULTI-COLUMN NOTES SPLITTER
// ============================================================================

export type NotesTypographyTier = 'short' | 'medium' | 'long';

export interface NotesTypographyLayout {
  tier: NotesTypographyTier;
  bullets: string[];
  /** Explicit 1, 2, or 3 balanced side-by-side columns with ZERO truncation */
  columnLists: string[][];
  columns: 1 | 2 | 3;
  /** Preserved 2-way helpers for legacy callers */
  leftBullets: string[];
  rightBullets: string[];
  totalChars: number;
  fontSizePt: number;
  lineHeight: number;
  bulletGapPt: number;
  recommendedBoxHeightPt: number;
  previewTextClass: string;
}

/**
 * Formats studio strategic notes into clean, natural bullets WITHOUT ever truncating
 * or appending `'...'`. Splits multi-line text and inline numbered sub-points cleanly.
 */
export function parseUntruncatedNoteBullets(
  rawNotes: readonly string[] | null | undefined
): string[] {
  if (!rawNotes || rawNotes.length === 0) return [];
  const results: string[] = [];

  for (const entry of rawNotes) {
    if (typeof entry !== 'string') continue;
    const rawLines = entry.split(/\r?\n/);

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const withoutLeadingGlyph = trimmed
        .replace(/^(?:[•●▪◦‣*-])\s+/, '')
        .trim();
      if (!withoutLeadingGlyph) continue;

      const subParts = withoutLeadingGlyph
        .split(
          /(?:(?<=[.:;!?])\s+(?=\d{1,2}[.)]\s+[A-Za-z])|\s+(?=\d{1,2}\)\s+[A-Za-z]))/g
        )
        .map((p) => p.trim())
        .filter(Boolean);

      if (subParts.length > 1) {
        results.push(...subParts);
      } else {
        results.push(withoutLeadingGlyph);
      }
    }
  }

  return results;
}

export function resolveNotesColumnCount(
  noteCount: number,
  requestedColCount?: number
): 1 | 2 | 3 {
  if (noteCount <= 1) return 1;
  if (
    typeof requestedColCount === 'number' &&
    Number.isFinite(requestedColCount)
  ) {
    const clamped = Math.max(1, Math.min(3, Math.round(requestedColCount)));
    return Math.min(clamped, noteCount) as 1 | 2 | 3;
  }
  if (noteCount === 2) return 2;
  return 3;
}

/**
 * Splits notes into explicit side-by-side Flexbox/Grid columns:
 * - 1 col for 1 note
 * - 2 cols for 2 notes
 * - 3 balanced cols for 3+ notes (unless overridden via `colCount`)
 * Preserves sequential reading order and 100% of every character (ZERO `...` clipping).
 */
export function splitNotesIntoColumns(
  rawNotes: readonly string[] | null | undefined,
  colCount?: number
): string[][] {
  const bullets = parseUntruncatedNoteBullets(rawNotes);
  if (bullets.length === 0) return [];

  const k = resolveNotesColumnCount(bullets.length, colCount);
  if (k === 1) return [bullets];

  if (k === 2) {
    if (bullets.length === 2) {
      return [[bullets[0]], [bullets[1]]];
    }
    const totalChars = bullets.reduce((s, b) => s + b.length, 0);
    const half = totalChars / 2;
    let bestIdx = 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    let acc = 0;
    for (let i = 0; i < bullets.length - 1; i++) {
      acc += bullets[i].length;
      const diff = Math.abs(acc - half);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i + 1;
      }
    }
    return [bullets.slice(0, bestIdx), bullets.slice(bestIdx)];
  }

  // k === 3
  if (bullets.length === 3) {
    return [[bullets[0]], [bullets[1]], [bullets[2]]];
  }

  // Partition >= 4 bullets into 3 contiguous non-empty columns minimizing max column character load
  let bestI = 1;
  let bestJ = 2;
  let bestSpread = Number.POSITIVE_INFINITY;
  let bestMax = Number.POSITIVE_INFINITY;

  const prefix: number[] = [0];
  for (const b of bullets) {
    prefix.push(prefix[prefix.length - 1] + b.length);
  }
  const n = bullets.length;

  for (let i = 1; i <= n - 2; i++) {
    for (let j = i + 1; j <= n - 1; j++) {
      const c1 = prefix[i];
      const c2 = prefix[j] - prefix[i];
      const c3 = prefix[n] - prefix[j];
      const maxC = Math.max(c1, c2, c3);
      const minC = Math.min(c1, c2, c3);
      const spread = maxC - minC;
      if (maxC < bestMax || (maxC === bestMax && spread < bestSpread)) {
        bestMax = maxC;
        bestSpread = spread;
        bestI = i;
        bestJ = j;
      }
    }
  }

  return [
    bullets.slice(0, bestI),
    bullets.slice(bestI, bestJ),
    bullets.slice(bestJ),
  ];
}

function estimateMaxColumnWrappedLines(columnLists: readonly string[][]): number {
  if (columnLists.length === 0) return 1;
  const colCount = columnLists.length;
  const charsPerWrappedLine = colCount === 1 ? 100 : colCount === 2 ? 48 : 28;

  let maxColLines = 1;
  for (const col of columnLists) {
    const wrappedLines = col.reduce(
      (sum, txt) => sum + Math.max(1, Math.ceil(txt.length / charsPerWrappedLine)),
      0
    );
    const interBulletSpace = Math.max(0, col.length - 1) * 0.5;
    maxColLines = Math.max(maxColLines, Math.ceil(wrappedLines + interBulletSpace));
  }
  return maxColLines;
}

/**
 * Computes responsive typography & 1/2/3-column flow for full-width NOTES UPDATE
 * (`~546pt` span across Left + Center Main Zone) with ZERO vertical overlap & ZERO clipping.
 */
export function computeNotesTypography(
  rawNotes: readonly string[] | null | undefined,
  requestedColCount?: number
): NotesTypographyLayout {
  const bullets = parseUntruncatedNoteBullets(rawNotes);
  const columnLists = splitNotesIntoColumns(bullets, requestedColCount);
  const columns = (columnLists.length || 1) as 1 | 2 | 3;
  const totalChars = bullets.reduce((sum, b) => sum + b.length, 0);
  const maxLinesInAnyCol = estimateMaxColumnWrappedLines(columnLists);

  let tier: NotesTypographyTier;
  let fontSizePt: number;
  const lineHeight = 1.32;
  const bulletGapPt = 4;
  let previewTextClass: string;

  if (maxLinesInAnyCol <= 3) {
    tier = 'short';
    fontSizePt = 8.0;
    previewTextClass = 'text-[10.5px] leading-[1.34]';
  } else if (maxLinesInAnyCol <= 7) {
    tier = 'medium';
    fontSizePt = 7.5;
    previewTextClass = 'text-[10px] leading-[1.32]';
  } else {
    tier = 'long';
    fontSizePt = 7.2;
    previewTextClass = 'text-[9.5px] leading-[1.32]';
  }

  const recommendedBoxHeightPt = Math.max(
    46,
    Math.round(24 + maxLinesInAnyCol * fontSizePt * lineHeight)
  );

  const twoCol = splitNotesIntoColumns(bullets, 2);

  return {
    tier,
    bullets,
    columnLists,
    columns,
    leftBullets: twoCol[0] ?? bullets,
    rightBullets: twoCol[1] ?? [],
    totalChars,
    fontSizePt,
    lineHeight,
    bulletGapPt,
    recommendedBoxHeightPt,
    previewTextClass,
  };
}

export interface RevenueStreamInput {
  id?: string;
  name: string;
  platform?: string | null;
  usd?: number | null;
  idr?: number | null;
}

export interface NormalizedRevenueRow {
  id: string;
  name: string;
  platform: string;
  usd: number;
  idr: number;
}

export interface RevenueBlockLayoutInput {
  revenueItems: readonly RevenueStreamInput[] | null | undefined;
  notesTier: NotesTypographyTier;
  cpmMaxRows: number;
  fxRate?: number;
}

export interface RevenueBlockLayout {
  columns: 1 | 2;
  items: readonly NormalizedRevenueRow[];
  leftItems: readonly NormalizedRevenueRow[];
  rightItems: readonly NormalizedRevenueRow[];
  totalIdr: number;
  totalUsd: number;
  accountCount: number;
  isEmpty: boolean;
  emptyLabel: string;
  visualRowCount: number;
}

const EMPTY_REVENUE_LABEL = 'Belum ada estimasi pendapatan tercatat — Rp 0';

/**
 * Pure, deterministic Smart `ESTIMASI PENDAPATAN` layout helper:
 * - Single-column (`columns: 1`) by default when <= 3 accounts, or 4 accounts
 *   with short/medium notes and normal CPM (< 16 rows).
 * - Automatically switches to balanced 2-column (`columns: 2`) when >= 5 accounts,
 *   or 4 accounts with `long` notes or dense CPM (>= 16 rows).
 */
export function computeRevenueBlockLayout(
  params: RevenueBlockLayoutInput
): RevenueBlockLayout {
  const safeFx =
    Number.isFinite(params.fxRate) && (params.fxRate ?? 0) > 0
      ? Number(params.fxRate)
      : 17000;

  const normalized: NormalizedRevenueRow[] = [];
  (params.revenueItems ?? []).forEach((item, idx) => {
    const rawUsd = Number(item.usd ?? 0);
    const rawIdr = Number(item.idr ?? 0);
    const validUsd = Number.isFinite(rawUsd) && rawUsd > 0 ? rawUsd : 0;
    const validIdr = Number.isFinite(rawIdr) && rawIdr > 0 ? rawIdr : 0;

    const idr =
      validIdr > 0
        ? Math.round(validIdr)
        : validUsd > 0
          ? Math.round(validUsd * safeFx)
          : 0;
    const usd =
      validUsd > 0
        ? Math.round(validUsd * 100) / 100
        : idr > 0
          ? Math.round((idr / safeFx) * 100) / 100
          : 0;

    if (idr <= 0 && usd <= 0) return;

    normalized.push({
      id: (item.id ?? '').trim() || `rev-${idx + 1}`,
      name: (item.name ?? '').trim() || 'Akun Pendapatan',
      platform: (item.platform ?? '').trim(),
      usd,
      idr,
    });
  });

  if (normalized.length === 0) {
    return {
      columns: 1,
      items: [],
      leftItems: [],
      rightItems: [],
      totalIdr: 0,
      totalUsd: 0,
      accountCount: 0,
      isEmpty: true,
      emptyLabel: EMPTY_REVENUE_LABEL,
      visualRowCount: 1,
    };
  }

  const sorted = [...normalized].sort(
    (a, b) =>
      b.idr - a.idr || b.usd - a.usd || a.name.localeCompare(b.name)
  );

  const totalIdr = sorted.reduce((sum, row) => sum + row.idr, 0);
  const totalUsd =
    Math.round(sorted.reduce((sum, row) => sum + row.usd, 0) * 100) / 100;

  const cpmRows = Math.max(0, Math.round(Number(params.cpmMaxRows) || 0));
  const shouldUseTwoCols =
    sorted.length >= 5 ||
    (sorted.length === 4 && (params.notesTier === 'long' || cpmRows >= 16));
  const columns: 1 | 2 = shouldUseTwoCols ? 2 : 1;

  if (columns === 2) {
    const splitIdx = Math.ceil(sorted.length / 2);
    return {
      columns: 2,
      items: sorted,
      leftItems: sorted.slice(0, splitIdx),
      rightItems: sorted.slice(splitIdx),
      totalIdr,
      totalUsd,
      accountCount: sorted.length,
      isEmpty: false,
      emptyLabel: EMPTY_REVENUE_LABEL,
      visualRowCount: splitIdx,
    };
  }

  return {
    columns: 1,
    items: sorted,
    leftItems: sorted,
    rightItems: [],
    totalIdr,
    totalUsd,
    accountCount: sorted.length,
    isEmpty: false,
    emptyLabel: EMPTY_REVENUE_LABEL,
    visualRowCount: sorted.length,
  };
}

export interface StudioVerticalProportionsInput {
  notes: readonly string[] | null | undefined;
  cpmLeftRows?: number;
  cpmRightRows?: number;
  revenueRowCount?: number;
  templateId?: MonthlyDeckTemplateId | string | null;
}

export interface StudioVerticalProportions {
  notesTier: NotesTypographyTier;
  estimatedNoteLines: number;
  noteColumnCount: 1 | 2 | 3;
  maxCpmColumnRows: number;
  revenueRowCount: number;
  /** Outer horizontal slide padding (pt for PDF) */
  slidePadHPt: number;
  /** Outer vertical slide padding (pt for PDF) */
  slidePadVPt: number;
  /** Horizontal gap between studio columns (pt for PDF) */
  columnGapPt: number;
  /** Clear vertical separation between ESTIMASI PENDAPATAN and RINCIAN PENGELUARAN (CPM) */
  revenueToCpmGapPt: number;
  revenueToCpmGapPx: number;
  /** PDF `ESTIMASI PENDAPATAN` row height (pt) */
  pdfRevenueRowHeightPt: number;
  /** Total estimated height (pt) of the `ESTIMASI PENDAPATAN` block stacked above CPM */
  pdfRevenueBlockHeightPt: number;
  /** PDF <Svg> bar plot height (pt) — compact ~72-96pt so Kas & Equity lead visually */
  mrgSvgHeight: number;
  /** HTML Preview bar plot height (px) — compact ~74-96px */
  mrgBarMaxPx: number;
  /** HTML card vertical padding (px) for prominent Kas & Equity cards */
  cardPadY: number;
  /** PDF card vertical padding (pt) for prominent Kas & Equity cards (10–13pt) */
  pdfKasEquityPadYPt: number;
  /** PDF card vertical padding (pt) for compact secondary MRG card */
  pdfCardPadYPt: number;
  /** HTML vertical stack gap (px) in the Left Sub-Column (10–12px) */
  stackGap: number;
  /** PDF vertical stack gap (pt) in the Left Sub-Column (10–11pt) */
  pdfStackGapPt: number;
  /** Fixed small gap between MRG $ / MoM header and bars (NEVER space-between!) */
  mrgHeaderGapPx: number;
  pdfMrgHeaderGapPt: number;
  /** CPM row vertical padding (px) for HTML Preview */
  cpmRowPaddingY: number;
  /** CPM row height (pt) for @react-pdf/renderer */
  pdfCpmRowHeightPt: number;
  /** CPM row font size (pt for PDF) */
  cpmFontSize: number;
  /** CPM row font size (px for HTML Preview) */
  cpmPreviewFontPx: number;
  /** CPM category header font size (pt for PDF) */
  cpmHeaderFontPt: number;
}

/**
 * Pure, deterministic Automatic Vertical Proportion Engine:
 * Scales the Left (`Kas + Equity + compact MRG`) and Center (`ESTIMASI PENDAPATAN` + gap + `CPM`)
 * columns in exact lockstep with the rendered line density of `NOTES UPDATE`:
 * - Prominent Kas & Equity cards (`pdfKasEquityPadYPt` 10–12.5pt, `cardPadY` 10–14px)
 * - Compact secondary MRG bar chart (`mrgSvgHeight` 72–94pt, `mrgBarMaxPx` 74–96px)
 * - Airy outer padding (`slidePadHPt` 18pt) and clear column/card gaps (`10–12pt`)
 * Softly clamps `mrgSvgHeight` when `max(cpmLeftRows, cpmRightRows) >= 18` while preserving
 * strict monotonicity (`short.mrgSvgHeight > medium.mrgSvgHeight > long.mrgSvgHeight`).
 */
export function computeStudioVerticalProportions(
  params: StudioVerticalProportionsInput
): StudioVerticalProportions {
  const tpl = resolveMonthlyDeckTemplate(params.templateId);
  const isNordicKpi = tpl.layout.studioMode === 'nordic_kpi_strip';
  const hasTopHeader = tpl.layout.studioMode !== 'classic_bento';

  const columnLists = splitNotesIntoColumns(params.notes);
  const noteColumnCount = (columnLists.length || 1) as 1 | 2 | 3;
  const estimatedNoteLines = estimateMaxColumnWrappedLines(columnLists);

  let notesTier: NotesTypographyTier;
  if (estimatedNoteLines <= 3) {
    notesTier = 'short';
  } else if (estimatedNoteLines <= 7) {
    notesTier = 'medium';
  } else {
    notesTier = 'long';
  }

  const leftRows = Math.max(0, Math.round(Number(params.cpmLeftRows ?? 10) || 0));
  const rightRows = Math.max(
    0,
    Math.round(Number(params.cpmRightRows ?? 10) || 0)
  );
  const maxCpmColumnRows = Math.max(leftRows, rightRows);
  const revRows = Math.max(
    0,
    Math.round(Number(params.revenueRowCount ?? 0) || 0)
  );
  const effectiveCpmRows = maxCpmColumnRows + Math.ceil(revRows * 0.9);

  let baseMrgSvg: number;
  let baseMrgBarPx: number;
  let cardPadY: number;
  let pdfKasEquityPadYPt: number;
  let pdfCardPadYPt: number;
  let stackGap: number;
  let pdfStackGapPt: number;
  let mrgHeaderGapPx: number;
  let pdfMrgHeaderGapPt: number;

  if (notesTier === 'short') {
    baseMrgSvg = isNordicKpi ? 88 : 94;
    baseMrgBarPx = isNordicKpi ? 90 : 96;
    cardPadY = 14;
    pdfKasEquityPadYPt = isNordicKpi ? 11.0 : 12.5;
    pdfCardPadYPt = isNordicKpi ? 6.5 : 7.5;
    stackGap = 12;
    pdfStackGapPt = 11;
    mrgHeaderGapPx = 6;
    pdfMrgHeaderGapPt = 4.0;
  } else if (notesTier === 'medium') {
    baseMrgSvg = isNordicKpi ? 80 : 84;
    baseMrgBarPx = isNordicKpi ? 82 : 86;
    cardPadY = 12;
    pdfKasEquityPadYPt = isNordicKpi ? 10.5 : 11.5;
    pdfCardPadYPt = isNordicKpi ? 5.8 : 6.8;
    stackGap = 11;
    pdfStackGapPt = 10.5;
    mrgHeaderGapPx = 5.5;
    pdfMrgHeaderGapPt = 3.5;
  } else {
    baseMrgSvg = isNordicKpi ? 72 : 74;
    baseMrgBarPx = isNordicKpi ? 75 : 78;
    cardPadY = 10;
    pdfKasEquityPadYPt = isNordicKpi ? 10.0 : 10.5;
    pdfCardPadYPt = isNordicKpi ? 5.0 : 6.0;
    stackGap = 10;
    pdfStackGapPt = 10;
    mrgHeaderGapPx = 5;
    pdfMrgHeaderGapPt = 3.0;
  }

  // Soft clamp when a single CPM column has >= 18 rows so Left column never outgrows Center CPM
  const highRowTrim =
    maxCpmColumnRows >= 18 ? Math.min(10, (maxCpmColumnRows - 17) * 2) : 0;
  const mrgSvgHeight = Math.max(62, baseMrgSvg - highRowTrim);
  const mrgBarMaxPx = Math.max(66, baseMrgBarPx - highRowTrim);

  let cpmRowPaddingY: number;
  let pdfCpmRowHeightPt: number;
  let cpmFontSize: number;
  let cpmPreviewFontPx: number;
  let cpmHeaderFontPt: number;

  if (notesTier === 'short' && effectiveCpmRows <= 12) {
    cpmRowPaddingY = 5.0;
    pdfCpmRowHeightPt = 15.2;
    cpmFontSize = 7.2;
    cpmPreviewFontPx = 10.5;
    cpmHeaderFontPt = 7.5;
  } else if (
    (notesTier === 'short' && effectiveCpmRows <= 17) ||
    (notesTier === 'medium' && effectiveCpmRows <= 13)
  ) {
    cpmRowPaddingY = 3.8;
    pdfCpmRowHeightPt = 13.6;
    cpmFontSize = 6.9;
    cpmPreviewFontPx = 10.0;
    cpmHeaderFontPt = 7.2;
  } else if (
    (notesTier === 'medium' && effectiveCpmRows <= 17) ||
    (notesTier === 'long' && effectiveCpmRows <= 13)
  ) {
    cpmRowPaddingY = 2.6;
    pdfCpmRowHeightPt = 12.0;
    cpmFontSize = 6.5;
    cpmPreviewFontPx = 9.5;
    cpmHeaderFontPt = 6.8;
  } else {
    cpmRowPaddingY = 1.8;
    pdfCpmRowHeightPt = effectiveCpmRows >= 20 ? 10.4 : 11.2;
    cpmFontSize = effectiveCpmRows >= 20 ? 6.0 : 6.3;
    cpmPreviewFontPx = 9.2;
    cpmHeaderFontPt = 6.6;
  }

  const pdfRevenueRowHeightPt =
    notesTier === 'short' && revRows <= 3 && maxCpmColumnRows <= 12
      ? 11.8
      : notesTier === 'long' || effectiveCpmRows >= 18
        ? 9.8
        : 10.8;
  const pdfRevenueBlockHeightPt =
    revRows > 0
      ? Math.round((40 + revRows * pdfRevenueRowHeightPt + 7) * 10) / 10
      : 0;

  return {
    notesTier,
    estimatedNoteLines,
    noteColumnCount,
    maxCpmColumnRows,
    revenueRowCount: revRows,
    slidePadHPt: 18,
    slidePadVPt: hasTopHeader ? 14 : 18,
    columnGapPt: 11,
    revenueToCpmGapPt: 10,
    revenueToCpmGapPx: 12,
    pdfRevenueRowHeightPt,
    pdfRevenueBlockHeightPt,
    mrgSvgHeight,
    mrgBarMaxPx,
    cardPadY,
    pdfKasEquityPadYPt,
    pdfCardPadYPt,
    stackGap,
    pdfStackGapPt,
    mrgHeaderGapPx,
    pdfMrgHeaderGapPt,
    cpmRowPaddingY,
    pdfCpmRowHeightPt,
    cpmFontSize,
    cpmPreviewFontPx,
    cpmHeaderFontPt,
  };
}

// ============================================================================
// OVERVIEW SCALE & RUNWAY SUMMARY HELPER
// ============================================================================

export interface OverviewScaleSummary {
  totalUnits: number;
  studioCount: number;
  projectCount: number;
  studioSharePct: number;
  projectSharePct: number;
  splitBadgeLabel: string;
  globalRunwayMonths: number | null;
  globalRunwayLabel: string;
  totalTeamMembers: number;
  avgMembersPerUnit: number;
  teamDistributionLabel: string;
}

export function computeOverviewScaleSummary(params: {
  units: ReadonlyArray<{ unitType?: string; teamCount?: number }>;
  totalKasEkuitasIdr: number;
  totalCpmIdr: number;
  totalTeamMembers: number;
}): OverviewScaleSummary {
  const totalUnits = params.units.length;
  const projectCount = params.units.filter(
    (u) => u.unitType === 'project'
  ).length;
  const studioCount = Math.max(0, totalUnits - projectCount);
  const studioSharePct =
    totalUnits > 0 ? Math.round((studioCount / totalUnits) * 100) : 100;
  const projectSharePct = Math.max(0, 100 - studioSharePct);

  const splitParts: string[] = [];
  if (studioCount > 0) splitParts.push(`${studioCount} Studio`);
  if (projectCount > 0) splitParts.push(`${projectCount} Project`);
  const splitBadgeLabel =
    splitParts.length > 0 ? splitParts.join(' · ') : `${totalUnits} Unit`;

  const globalRunwayMonths =
    params.totalCpmIdr > 0
      ? Math.round((params.totalKasEkuitasIdr / params.totalCpmIdr) * 10) / 10
      : null;
  const globalRunwayLabel =
    globalRunwayMonths !== null
      ? `Runway Global: ${globalRunwayMonths.toFixed(1)} bln`
      : 'Runway Global: —';

  const avgMembersPerUnit =
    totalUnits > 0
      ? Math.round((params.totalTeamMembers / totalUnits) * 10) / 10
      : 0;

  return {
    totalUnits,
    studioCount,
    projectCount,
    studioSharePct,
    projectSharePct,
    splitBadgeLabel,
    globalRunwayMonths,
    globalRunwayLabel,
    totalTeamMembers: params.totalTeamMembers,
    avgMembersPerUnit,
    teamDistributionLabel:
      totalUnits > 0
        ? `Rata-rata ${avgMembersPerUnit.toFixed(1)} org/unit · ${totalUnits} unit aktif`
        : `${params.totalTeamMembers} personil aktif`,
  };
}

// ============================================================================
// TASK 1: SMART CATEGORY 1 GROUPING + 6-CATEGORY 2-COLUMN CPM BALANCER
// ============================================================================

export type CanonicalCpmCategoryKey =
  | 'tim_internal'
  | 'pendamping'
  | 'shu_pendamping'
  | 'support_system'
  | 'subscription'
  | 'lainnya';

export interface DetailedCpmInputItem {
  id: string;
  name: string;
  amount: number;
  isPaid: boolean;
  subGroup?: string;
}

export interface DetailedCpmInputGroup {
  id: string;
  title: string;
  items: readonly DetailedCpmInputItem[];
}

export interface DetailedCpmRow {
  id: string;
  label: string;
  amountIdr: number;
  isPaid: boolean;
  isTailRollup?: boolean;
  isAggregatedAllowance?: boolean;
  isMutedZeroSummary?: boolean;
}

export interface DetailedCpmCategoryBlock {
  key: CanonicalCpmCategoryKey;
  orderNumber: number;
  title: string;
  subtotalIdr: number;
  sharePct: number;
  rawItemCount: number;
  isZeroCollapsed: boolean;
  rows: DetailedCpmRow[];
}

export interface DetailedStudioCpmLayout {
  categories: DetailedCpmCategoryBlock[];
  leftColumn: DetailedCpmCategoryBlock[];
  rightColumn: DetailedCpmCategoryBlock[];
  totalCpmIdr: number;
  totalCpmUsd: number;
  totalRawRowCount: number;
  totalRenderedRowCount: number;
  density: 'comfortable' | 'compact' | 'tight';
  headerFontPt: number;
  rowFontPt: number;
  rowHeightPt: number;
}

const CANONICAL_CPM_CATEGORY_DEFS: ReadonlyArray<{
  key: CanonicalCpmCategoryKey;
  orderNumber: number;
  title: string;
}> = [
  {
    key: 'tim_internal',
    orderNumber: 1,
    title: '1. Tim Internal & Tunjangan',
  },
  {
    key: 'pendamping',
    orderNumber: 2,
    title: '2. Pendamping / Mentor',
  },
  {
    key: 'shu_pendamping',
    orderNumber: 3,
    title: '3. SHU Pendamping / Mentor',
  },
  {
    key: 'support_system',
    orderNumber: 4,
    title: '4. Support System',
  },
  {
    key: 'subscription',
    orderNumber: 5,
    title: '5. Subscription / Langganan',
  },
  {
    key: 'lainnya',
    orderNumber: 6,
    title: '6. Lainnya',
  },
];

const ROLE_PARENTHETICAL_RE =
  /\b(koordinator|koor|admin|rigger|rigging|produks?i|talent|ilustrator|illustrator|arranger|composer|second\s*line|secondline|mentor|pendamping|magang|probation|marketing|keuangan|finance|studio|project\s*manager|lead|staff|karyawan|artist|editor|animator)\b/i;

const SALARY_KEYWORD_RE =
  /\b(gaji|uang\s*saku|honor|fee\s*tim|bonus|thr|insentif|komisi|lembur|penyesuaian\s*gaji|shu)\b/i;

const ALLOWANCE_KEYWORD_RE =
  /\b(tunjangan|subsidi|makan(\s*siang)?|uang\s*makan|konsumsi|komunikasi|pulsa|kuota|paket\s*data|internet|transport|transportasi|laundry|bbm|bensin|kesehatan|bpjs|medis|kost?|uang\s*kost?|kontrakan|tempat\s*tinggal|beras|sembako)\b/i;

const GENERIC_TIM_SUBGROUP_RE =
  /^(tim\s*internal|tim\s*inti|tim\s*studio|karyawan|gaji|tunjangan|sdm|payroll)$/i;

/**
 * Strips trailing role designations (e.g. `" — Admin"` or `" (Koordinator)"`)
 * while preserving genuine person nicknames such as `"Anisa Nurhariya Laila (Caca)"`.
 */
function stripRoleFromPersonLabel(rawPerson: string): string {
  let cleaned = (rawPerson ?? '').trim();
  if (!cleaned) return '';

  // Strip trailing " — Role" or " - Role" outside parentheses
  cleaned = cleaned.replace(/\s+(?:—|–|-)\s+[^()]+$/, '').trim();

  // Strip trailing "(Role)" ONLY when parentheses contain job/role keywords (never strip nicknames like "(Caca)")
  const parenMatch = cleaned.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch && ROLE_PARENTHETICAL_RE.test(parenMatch[2])) {
    cleaned = parenMatch[1].trim();
  }

  return cleaned;
}

function extractTimInternalPersonAndComponent(
  subGroup: string | undefined,
  rawName: string
): { personName: string; componentLabel: string } {
  const cleanSub = (subGroup ?? '').trim();
  const cleanName = (rawName ?? '').trim();

  if (cleanSub && !GENERIC_TIM_SUBGROUP_RE.test(cleanSub)) {
    const personName = stripRoleFromPersonLabel(cleanSub);
    return { personName, componentLabel: cleanName };
  }

  // Check primary dot/dash delimiters first (e.g. "Aqila Nofal Aflakhi · Gaji"), then fallback " - " outside parens
  const delimMatch =
    cleanName.match(/^(.+?)\s*(?:·|•|—|–)\s*(.+)$/) ??
    cleanName.match(/^([^()]+(?:\([^()]*\)[^()]*)*?)\s+(?:-|:)\s+(.+)$/);
  if (delimMatch) {
    const left = delimMatch[1].trim();
    const right = delimMatch[2].trim();
    const leftIsPureKeyword =
      /^(gaji(\s+pokok)?|uang\s*saku|bonus|komisi|lembur|thr|honor|tunjangan.*)$/i.test(
        left
      );
    if (leftIsPureKeyword && !SALARY_KEYWORD_RE.test(right)) {
      return {
        personName: stripRoleFromPersonLabel(right),
        componentLabel: left,
      };
    }
    return {
      personName: stripRoleFromPersonLabel(left),
      componentLabel: right,
    };
  }

  // Check prefix pattern without delimiter, e.g. "Gaji Pokok Aqila Nofal Aflakhi" or "Uang Saku Albertus"
  const prefixSalaryMatch = cleanName.match(
    /^(gaji\s+pokok|gaji|uang\s+saku|honor|fee\s+tim)\s+(.+)$/i
  );
  if (prefixSalaryMatch) {
    return {
      personName: stripRoleFromPersonLabel(prefixSalaryMatch[2]),
      componentLabel: prefixSalaryMatch[1].trim(),
    };
  }

  return { personName: '', componentLabel: cleanName };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatSalaryComponentLabel(
  personName: string,
  componentLabel: string,
  fallbackRawName: string
): string {
  let comp = (componentLabel ?? '').trim();
  if (personName && comp) {
    const escapedPerson = escapeRegExp(personName);
    comp = comp
      .replace(new RegExp(`\\s+${escapedPerson}$`, 'i'), '')
      .replace(new RegExp(`^${escapedPerson}\\s*(?:·|-|:)?\\s*`, 'i'), '')
      .trim();
  }

  if (/^gaji(\s+pokok)?$/i.test(comp)) {
    comp = 'Gaji';
  } else if (/^uang\s+saku$/i.test(comp)) {
    comp = 'Uang Saku';
  }

  if (!comp) comp = 'Gaji';
  if (personName) {
    return `${personName} · ${comp}`;
  }
  return comp || fallbackRawName || 'Gaji Tim';
}

function normalizeAllowanceBucket(componentLabel: string): {
  key: string;
  label: string;
  explicitCount: number | null;
} {
  let cleaned = (componentLabel ?? '').trim();
  let explicitCount: number | null = null;

  const countMatch = cleaned.match(/\((\d+)\s*(?:org|orang)\)/i);
  if (countMatch) {
    explicitCount = Number(countMatch[1]) || null;
    cleaned = cleaned.replace(/\s*\(\d+\s*(?:org|orang)\)/gi, '').trim();
  }

  if (/makan(\s*siang)?|uang\s*makan|konsumsi/i.test(cleaned)) {
    return {
      key: 'makan_siang',
      label: 'Tunjangan Makan Siang',
      explicitCount,
    };
  }
  if (/komunikasi|pulsa|kuota|paket\s*data/i.test(cleaned)) {
    return {
      key: 'komunikasi',
      label: 'Tunjangan Komunikasi',
      explicitCount,
    };
  }
  if (/transport|transportasi|bbm|bensin/i.test(cleaned)) {
    return {
      key: 'transport',
      label: 'Tunjangan Transport',
      explicitCount,
    };
  }
  if (/laundry/i.test(cleaned)) {
    return {
      key: 'laundry',
      label: 'Tunjangan Laundry',
      explicitCount,
    };
  }
  if (/kesehatan|bpjs|medis/i.test(cleaned)) {
    return {
      key: 'kesehatan',
      label: 'Tunjangan Kesehatan',
      explicitCount,
    };
  }
  if (/\bkost?\b|kontrakan|tempat\s*tinggal/i.test(cleaned)) {
    return {
      key: 'kos',
      label: 'Tunjangan Kos',
      explicitCount,
    };
  }
  if (/\bberas\b|sembako/i.test(cleaned)) {
    return {
      key: 'beras',
      label: 'Tunjangan Beras',
      explicitCount,
    };
  }

  const strippedPrefix = cleaned
    .replace(/^(?:tunjangan|subsidi)\s+/i, '')
    .trim();
  const prettySuffix = strippedPrefix || 'Operasional';
  return {
    key: `allowance_${prettySuffix.toLowerCase()}`,
    label: /^tunjangan\b/i.test(prettySuffix)
      ? prettySuffix
      : `Tunjangan ${prettySuffix}`,
    explicitCount,
  };
}

/**
 * Smart Category 1 (`1. Tim Internal & Tunjangan`) formatter:
 * 1. Keeps Person Name itemized ONLY on Salary / Base Pay / Incentive rows (`Rp 0` omitted).
 * 2. Aggregates ALL Allowance / Tunjangan rows by Allowance Type (`Tunjangan Makan Siang (2 org)`, etc.),
 *    skipping any allowance group whose summed total is `Rp 0`.
 * 3. Guarantees ZERO Rupiah drift (`sum(renderedRows) === sum(rawItems)`).
 */
export function formatTimInternalCategoryRows(
  rawItems: readonly DetailedCpmInputItem[]
): DetailedCpmRow[] {
  const salaryRows: DetailedCpmRow[] = [];
  const allowanceOrder: string[] = [];
  const allowanceByKey = new Map<
    string,
    {
      key: string;
      label: string;
      amountIdr: number;
      personKeys: Set<string>;
      anonCount: number;
      allPaid: boolean;
    }
  >();

  for (const it of rawItems) {
    const amt = Math.max(0, Math.round(Number(it.amount) || 0));
    if (amt <= 0) continue;

    const { personName, componentLabel } = extractTimInternalPersonAndComponent(
      it.subGroup,
      it.name
    );

    const isSalaryRow =
      SALARY_KEYWORD_RE.test(componentLabel) ||
      !ALLOWANCE_KEYWORD_RE.test(componentLabel);

    if (isSalaryRow) {
      salaryRows.push({
        id: it.id,
        label: formatSalaryComponentLabel(personName, componentLabel, it.name),
        amountIdr: amt,
        isPaid: Boolean(it.isPaid),
      });
    } else {
      const bucket = normalizeAllowanceBucket(componentLabel);
      let entry = allowanceByKey.get(bucket.key);
      if (!entry) {
        entry = {
          key: bucket.key,
          label: bucket.label,
          amountIdr: 0,
          personKeys: new Set<string>(),
          anonCount: 0,
          allPaid: true,
        };
        allowanceByKey.set(bucket.key, entry);
        allowanceOrder.push(bucket.key);
      }

      entry.amountIdr += amt;
      entry.allPaid = entry.allPaid && Boolean(it.isPaid);
      if (bucket.explicitCount && bucket.explicitCount > 0) {
        entry.anonCount += bucket.explicitCount;
      } else if (personName) {
        entry.personKeys.add(personName.toLowerCase());
      } else {
        entry.anonCount += 1;
      }
    }
  }

  const aggregatedAllowanceRows: DetailedCpmRow[] = [];
  for (const key of allowanceOrder) {
    const entry = allowanceByKey.get(key);
    if (!entry || entry.amountIdr <= 0) continue;
    const headcount = entry.personKeys.size + entry.anonCount;
    const displayLabel =
      headcount > 0 ? `${entry.label} (${headcount} org)` : entry.label;
    aggregatedAllowanceRows.push({
      id: `tim-agg-${entry.key}`,
      label: displayLabel,
      amountIdr: entry.amountIdr,
      isPaid: entry.allPaid,
      isAggregatedAllowance: true,
    });
  }

  return [...salaryRows, ...aggregatedAllowanceRows];
}

function classifyCpmItemBucket(
  groupTitle: string,
  subGroup: string | undefined,
  itemName: string
): CanonicalCpmCategoryKey {
  const gLow = (groupTitle ?? '').toLowerCase();
  const sLow = (subGroup ?? '').toLowerCase();
  const iLow = (itemName ?? '').toLowerCase();
  const combinedSubItem = `${sLow} ${iLow}`;

  // 1. Explicit Tim Internal / Tim Inti group ALWAYS stays in Category 1
  if (
    /(tim\s*internal|tim\s*inti|payroll|sdm|personel|karyawan)/i.test(gLow)
  ) {
    return 'tim_internal';
  }

  // 3. SHU Pendamping / Mentor (check before pendamping so "SHU Pendamping" goes to #3)
  if (/\bshu\b/i.test(gLow) || /\bshu\b/i.test(sLow)) {
    return 'shu_pendamping';
  }

  // 2. Pendamping / Mentor
  if (
    /(pendamping|mentor|secondline)/i.test(gLow) ||
    /(pendamping|mentor)/i.test(sLow)
  ) {
    return 'pendamping';
  }

  if (/\bgaji\b/i.test(gLow)) {
    return 'tim_internal';
  }

  // 6. Explicit Lainnya group
  if (/(lainnya|lain-lain|manual|misc)/i.test(gLow) || sLow === 'lainnya') {
    return 'lainnya';
  }

  // 5. Subscription / Langganan vs 4. Support System
  const isSubscriptionKeyword =
    /(subscription|langganan|saas|software|canva|adobe|chatgpt|openai|midjourney|figma|notion|capcut|zoom|google one|workspace|dropbox|icloud|hosting|domain|vgen plus|nitro|trello|splice|twitter|verified\s*x)/i.test(
      combinedSubItem
    );

  if (/(subscription|langganan)/i.test(gLow) && !/support/i.test(gLow)) {
    return 'subscription';
  }

  if (/support\s*system/i.test(gLow)) {
    if (/(subscription|langganan)/i.test(gLow) && isSubscriptionKeyword) {
      return 'subscription';
    }
    if (/(subscription|langganan)/i.test(sLow)) {
      return 'subscription';
    }
    return 'support_system';
  }

  if (isSubscriptionKeyword) {
    return 'subscription';
  }

  if (
    /(support|internet|wifi|indihome|biznet|listrik|pln|pdam|kebersihan|sewa|basecamp)/i.test(
      combinedSubItem
    )
  ) {
    return 'support_system';
  }

  return 'lainnya';
}

function cleanExpenseItemLabel(
  subGroup: string | undefined,
  name: string,
  bucket: CanonicalCpmCategoryKey
): string {
  const cleanName = (name ?? '').trim() || 'Pos Pengeluaran';
  const cleanSub = (subGroup ?? '').trim();
  if (!cleanSub) return cleanName;

  const subLow = cleanSub.toLowerCase();
  if (
    (bucket === 'shu_pendamping' && subLow === 'shu') ||
    (bucket === 'pendamping' &&
      (subLow === 'pendamping' ||
        subLow === 'mentor' ||
        subLow === 'pendamping / mentor')) ||
    (bucket === 'support_system' && subLow === 'support system') ||
    (bucket === 'subscription' &&
      (subLow === 'subscription' || subLow === 'langganan')) ||
    (bucket === 'lainnya' &&
      (subLow === 'lainnya' || subLow === 'lain-lain' || subLow === 'manual'))
  ) {
    return cleanName;
  }

  if (cleanName.toLowerCase().startsWith(subLow)) {
    return cleanName;
  }

  return `${cleanSub} · ${cleanName}`;
}

/**
 * Builds the full-width 2-column detailed CPM layout across all 6 canonical categories:
 * - Category 1 (`1. Tim Internal & Tunjangan`): keeps person names ONLY on Salary/Base rows and
 *   aggregates all Allowance rows by type (`Tunjangan Makan Siang (2 org)`, etc.) with ZERO drift.
 * - Categories 2–6: itemized cleanly when non-zero; any all-zero category (`Rp 0`) collapses cleanly
 *   into 1 muted line (`Belum ada alokasi (N pos Rp 0)` or `Belum ada alokasi`).
 */
export function buildDetailedStudioCpmLayout(params: {
  groups: readonly DetailedCpmInputGroup[] | null | undefined;
  fallbackCpmIdr?: number;
  fxRate?: number;
  maxSafeTotalRows?: number;
}): DetailedStudioCpmLayout {
  const fx = params.fxRate && params.fxRate > 0 ? params.fxRate : 17000;
  const maxSafeRows = params.maxSafeTotalRows ?? 40;

  const rawBucketItems: Record<
    CanonicalCpmCategoryKey,
    DetailedCpmInputItem[]
  > = {
    tim_internal: [],
    pendamping: [],
    shu_pendamping: [],
    support_system: [],
    subscription: [],
    lainnya: [],
  };

  for (const grp of params.groups ?? []) {
    for (const it of grp.items ?? []) {
      const amt = Math.max(0, Math.round(Number(it.amount) || 0));
      if (amt <= 0 && !(it.name ?? '').trim()) continue;
      const bucket = classifyCpmItemBucket(grp.title, it.subGroup, it.name);
      rawBucketItems[bucket].push({
        id: it.id,
        name: it.name,
        amount: amt,
        isPaid: Boolean(it.isPaid),
        subGroup: it.subGroup,
      });
    }
  }

  let computedSumIdr = Object.values(rawBucketItems).reduce(
    (sum, list) => sum + list.reduce((s, r) => s + r.amount, 0),
    0
  );

  const fallbackIdr = Math.max(
    0,
    Math.round(Number(params.fallbackCpmIdr) || 0)
  );
  if (computedSumIdr === 0 && fallbackIdr > 0) {
    rawBucketItems.lainnya.push({
      id: 'cpm-fallback-summary',
      name: 'Estimasi Beban Operasional Bulanan',
      amount: fallbackIdr,
      isPaid: false,
    });
    computedSumIdr = fallbackIdr;
  }

  const totalRawRowCount = Object.values(rawBucketItems).reduce(
    (sum, list) => sum + list.length,
    0
  );

  const categories: DetailedCpmCategoryBlock[] =
    CANONICAL_CPM_CATEGORY_DEFS.map((def) => {
      const rawList = rawBucketItems[def.key];
      const subtotalIdr = rawList.reduce((s, r) => s + r.amount, 0);
      const sharePct =
        computedSumIdr > 0
          ? Math.round((subtotalIdr / computedSumIdr) * 1000) / 10
          : 0;

      // Collapse any category whose total is Rp 0 (all rows are Rp 0) into 1 clean muted line
      if (subtotalIdr <= 0) {
        const zeroSummaryLabel =
          rawList.length > 0
            ? `Belum ada alokasi (${rawList.length} pos Rp 0)`
            : 'Belum ada alokasi';
        return {
          key: def.key,
          orderNumber: def.orderNumber,
          title: def.title,
          subtotalIdr: 0,
          sharePct: 0,
          rawItemCount: rawList.length,
          isZeroCollapsed: true,
          rows: [
            {
              id: `${def.key}-zero-summary`,
              label: zeroSummaryLabel,
              amountIdr: 0,
              isPaid: false,
              isMutedZeroSummary: true,
            },
          ],
        };
      }

      if (def.key === 'tim_internal') {
        const groupedTimRows = formatTimInternalCategoryRows(rawList);
        return {
          key: def.key,
          orderNumber: def.orderNumber,
          title: def.title,
          subtotalIdr,
          sharePct,
          rawItemCount: rawList.length,
          isZeroCollapsed: false,
          rows: groupedTimRows,
        };
      }

      // Categories 2–6 with > Rp 0 subtotal: keep non-zero rows itemized cleanly (omit Rp 0 clutter)
      const positiveRows: DetailedCpmRow[] = rawList
        .filter((it) => it.amount > 0)
        .map((it) => ({
          id: it.id,
          label: cleanExpenseItemLabel(it.subGroup, it.name, def.key),
          amountIdr: it.amount,
          isPaid: Boolean(it.isPaid),
        }));

      return {
        key: def.key,
        orderNumber: def.orderNumber,
        title: def.title,
        subtotalIdr,
        sharePct,
        rawItemCount: rawList.length,
        isZeroCollapsed: false,
        rows: positiveRows,
      };
    });

  // Extreme row count protection (> maxSafeRows ~40 rows after smart grouping)
  const countTotalRows = (cats: DetailedCpmCategoryBlock[]) =>
    cats.reduce((s, c) => s + c.rows.length, 0);

  if (countTotalRows(categories) > maxSafeRows) {
    const candidates = [...categories]
      .filter((c) => !c.isZeroCollapsed)
      .sort((a, b) => b.rows.length - a.rows.length);

    for (const cat of candidates) {
      const excess = countTotalRows(categories) - maxSafeRows;
      if (excess <= 0) break;
      const minKeep =
        cat.key === 'pendamping' || cat.key === 'shu_pendamping' ? 6 : 8;
      if (cat.rows.length <= minKeep + 1) continue;

      const sortedDesc = [...cat.rows].sort(
        (a, b) => b.amountIdr - a.amountIdr
      );
      const keepCount = Math.max(minKeep, cat.rows.length - (excess + 1));
      const kept = sortedDesc.slice(0, keepCount);
      const tail = sortedDesc.slice(keepCount);
      if (tail.length >= 2) {
        const tailSum = tail.reduce((s, r) => s + r.amountIdr, 0);
        const allTailPaid = tail.every((r) => r.isPaid);
        cat.rows = [
          ...kept,
          {
            id: `${cat.key}-tail-rollup`,
            label: `+${tail.length} pos lainnya`,
            amountIdr: tailSum,
            isPaid: allTailPaid,
            isTailRollup: true,
          },
        ];
      }
    }
  }

  const totalRenderedRowCount = countTotalRows(categories);

  let density: 'comfortable' | 'compact' | 'tight';
  let headerFontPt: number;
  let rowFontPt: number;
  let rowHeightPt: number;

  if (totalRenderedRowCount > 34) {
    density = 'tight';
    headerFontPt = 6.5;
    rowFontPt = 6.2;
    rowHeightPt = 10.6;
  } else if (totalRenderedRowCount > 20) {
    density = 'compact';
    headerFontPt = 6.8;
    rowFontPt = 6.5;
    rowHeightPt = 11.8;
  } else {
    density = 'comfortable';
    headerFontPt = 7.2;
    rowFontPt = 6.9;
    rowHeightPt = 13.2;
  }

  // Balanced 2-Column Partitioning across all 6 categories (Category #1 anchored in Left Column)
  const weights = categories.map((c) => 1.4 + Math.max(1, c.rows.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const targetHalf = totalWeight / 2;

  let bestMask = 0b000111;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (let mask = 1; mask < 63; mask++) {
    if ((mask & 1) === 0) continue;
    let leftCount = 0;
    let leftW = 0;
    for (let i = 0; i < 6; i++) {
      if ((mask & (1 << i)) !== 0) {
        leftCount += 1;
        leftW += weights[i];
      }
    }
    if (leftCount < 2 || leftCount > 4) continue;
    const delta = Math.abs(leftW - targetHalf);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestMask = mask;
    }
  }

  const leftColumn: DetailedCpmCategoryBlock[] = [];
  const rightColumn: DetailedCpmCategoryBlock[] = [];
  for (let i = 0; i < categories.length; i++) {
    if ((bestMask & (1 << i)) !== 0) {
      leftColumn.push(categories[i]);
    } else {
      rightColumn.push(categories[i]);
    }
  }

  const totalCpmUsd =
    Math.round((computedSumIdr / Math.max(1, fx)) * 100) / 100;

  return {
    categories,
    leftColumn,
    rightColumn,
    totalCpmIdr: computedSumIdr,
    totalCpmUsd,
    totalRawRowCount,
    totalRenderedRowCount,
    density,
    headerFontPt,
    rowFontPt,
    rowHeightPt,
  };
}

export interface StudioBottomRightMetrics {
  realisasiOmzetUsd: number;
  realisasiOmzetIdr: number;
  totalCpmIdr: number;
  selisihIdr: number;
  isSurplus: boolean;
  runwayMonths: number | null;
  runwayLabel: string;
}

export function computeStudioBottomRightMetrics(params: {
  activeMonthUsd: number;
  realizedIdr?: number;
  totalCpmIdr: number;
  totalEquityIdr: number;
  fxRate?: number;
}): StudioBottomRightMetrics {
  const fx = params.fxRate && params.fxRate > 0 ? params.fxRate : 17000;
  const realisasiOmzetUsd =
    Math.round((Number(params.activeMonthUsd) || 0) * 100) / 100;
  const realisasiOmzetIdr =
    typeof params.realizedIdr === 'number' && params.realizedIdr > 0
      ? Math.round(params.realizedIdr)
      : Math.round(realisasiOmzetUsd * fx);
  const totalCpmIdr = Math.max(0, Math.round(Number(params.totalCpmIdr) || 0));
  const selisihIdr = realisasiOmzetIdr - totalCpmIdr;
  const isSurplus = selisihIdr >= 0;
  const runwayMonths =
    totalCpmIdr > 0
      ? Math.round((Math.max(0, params.totalEquityIdr) / totalCpmIdr) * 10) / 10
      : null;

  return {
    realisasiOmzetUsd,
    realisasiOmzetIdr,
    totalCpmIdr,
    selisihIdr,
    isSurplus,
    runwayMonths,
    runwayLabel:
      runwayMonths !== null
        ? `Runway ${runwayMonths.toFixed(1)} bln`
        : 'Runway —',
  };
}

// ============================================================================
// OFFICIAL HISTORICAL MRG BASELINE (JUL–OKT 2026) FOR ALL 4 SANTER UNITS
// ============================================================================

export type CanonicalMrgStudioSlug =
  | 'synestra'
  | 'imajiro'
  | 'clove'
  | 'graviora';

export interface OfficialStudioMrg2026 {
  jul: number;
  agu: number;
  sep: number;
  okt: number;
}

export const OFFICIAL_STUDIO_MRG_2026: Readonly<
  Record<CanonicalMrgStudioSlug, OfficialStudioMrg2026>
> = {
  synestra: { jul: 4520, agu: 3124, sep: 2623, okt: 2203 },
  imajiro: { jul: 1281, agu: 2688, sep: 1678, okt: 2287 },
  clove: { jul: 2587, agu: 2678, sep: 3449, okt: 3286 },
  graviora: { jul: 1173, agu: 2973, sep: 2639, okt: 1870 },
};

const MRG_SLUG_ALIASES: Readonly<Record<string, CanonicalMrgStudioSlug>> = {
  synestra: 'synestra',
  'synestra studio': 'synestra',
  imajiro: 'imajiro',
  'imajiro studio': 'imajiro',
  clove: 'clove',
  'clove studio': 'clove',
  graviora: 'graviora',
  'project graviora': 'graviora',
  'graviora project': 'graviora',
};

/**
 * Normalizes studio IDs, slugs, and aliases into one of the 4 canonical
 * Santer Workspace MRG unit slugs (`synestra`, `imajiro`, `clove`, `graviora`).
 */
export function normalizeMrgStudioSlug(
  raw?: string | null
): CanonicalMrgStudioSlug | null {
  const clean = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!clean) return null;
  if (MRG_SLUG_ALIASES[clean]) {
    return MRG_SLUG_ALIASES[clean];
  }
  const stripped = clean
    .replace(/^(studio|project)\s+/i, '')
    .replace(/\s+(studio|project)$/i, '')
    .trim();
  return MRG_SLUG_ALIASES[stripped] ?? null;
}

export function resolveOfficialStudioMrg2026(
  studioKey?: string | null
): OfficialStudioMrg2026 | null {
  const slug = normalizeMrgStudioSlug(studioKey);
  return slug ? OFFICIAL_STUDIO_MRG_2026[slug] : null;
}

export interface MrgChartPoint {
  periodKey?: string;
  label: string;
  monthKey: string;
  val: number;
  active: boolean;
}

export interface MrgMomDelta {
  label: string;
  positive: boolean;
  pct: number;
  prevPeriodKey: string;
  prevLabel: string;
  prevUsd: number;
  currentUsd: number;
}

export type LiveRevenueByPeriodAndStudio = Readonly<
  Record<string, Readonly<Record<string, number>>>
>;

export interface ResolvedStudioMrgSeries {
  periodKeys: string[];
  activePeriodKey: string;
  julUsd: number;
  aguUsd: number;
  sepUsd: number;
  oktUsd: number;
  points: MrgChartPoint[];
  momDelta: MrgMomDelta | null;
}

const ID_MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const ID_MONTH_FULL = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

const MONTH_NAME_TO_NUMBER: Readonly<Record<string, number>> = {
  januari: 1,
  january: 1,
  jan: 1,
  februari: 2,
  february: 2,
  feb: 2,
  maret: 3,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  jun: 6,
  juli: 7,
  july: 7,
  jul: 7,
  agustus: 8,
  august: 8,
  agu: 8,
  aug: 8,
  september: 9,
  sep: 9,
  oktober: 10,
  october: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nov: 11,
  desember: 12,
  december: 12,
  des: 12,
  dec: 12,
};

const HISTORICAL_MRG_PERIOD_TO_FIELD: Readonly<
  Record<string, keyof OfficialStudioMrg2026>
> = {
  '2026-07': 'jul',
  '2026-08': 'agu',
  '2026-09': 'sep',
  '2026-10': 'okt',
};

function safeMrgNumber(raw: number | null | undefined): number {
  const num = Number(raw ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function parsePeriodKeyParts(
  periodKey: string
): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec((periodKey ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

/**
 * Normalizes either a `YYYY-MM` period key or an Indonesian/English month label
 * (e.g., `'Desember 2026'`, `'Januari 2027'`) into a canonical `YYYY-MM` key.
 */
export function monthLabelToRollingPeriodKey(input?: string | null): string {
  const clean = (input ?? '').trim();
  if (!clean) return '2026-10';
  if (parsePeriodKeyParts(clean)) return clean;

  const parts = clean.toLowerCase().split(/\s+/);
  if (parts.length >= 2) {
    const monthNum = MONTH_NAME_TO_NUMBER[parts[0]];
    const yearNum = Number(parts[parts.length - 1]);
    if (monthNum && Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 2100) {
      return `${yearNum}-${String(monthNum).padStart(2, '0')}`;
    }
  }
  return '2026-10';
}

export function periodKeyToShortLabel(periodKey: string): string {
  const parsed = parsePeriodKeyParts(periodKey);
  if (!parsed) return periodKey.slice(0, 3) || '—';
  return ID_MONTH_SHORT[parsed.month - 1];
}

export function periodKeyToFullLabel(periodKey: string): string {
  const parsed = parsePeriodKeyParts(periodKey);
  if (!parsed) return periodKey;
  return `${ID_MONTH_FULL[parsed.month - 1]} ${parsed.year}`;
}

/**
 * Pure rolling 5-month window calculator: `[active - 4, active - 3, active - 2, active - 1, active]`.
 * Handles cross-year rollovers cleanly:
 * - `'2026-11'` -> `['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']` (Jul, Agu, Sep, Okt, Nov)
 * - `'2026-12'` -> `['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']` (Agu, Sep, Okt, Nov, Des)
 * - `'2027-01'` -> `['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']` (Sep, Okt, Nov, Des, Jan)
 */
export function getRollingFiveMonthKeys(activePeriodKey: string): string[] {
  const canonical = monthLabelToRollingPeriodKey(activePeriodKey);
  const parsed = parsePeriodKeyParts(canonical) ?? { year: 2026, month: 10 };
  const activeAbsMonth = parsed.year * 12 + (parsed.month - 1);

  const keys: string[] = [];
  for (let offset = 4; offset >= 0; offset -= 1) {
    const absMonth = activeAbsMonth - offset;
    const year = Math.floor(absMonth / 12);
    const month = ((absMonth % 12) + 12) % 12 + 1;
    keys.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return keys;
}

export interface SupabaseRollingWeeklyRow {
  period_key?: string | null;
  studio_id?: string | null;
  week_1_usd?: number | null;
  week_2_usd?: number | null;
  week_3_usd?: number | null;
  week_4_usd?: number | null;
}

export interface SupabaseRollingSnapshotRow {
  period_key?: string | null;
  studio_id?: string | null;
  snapshot_data?: Record<string, unknown> | null;
}

/**
 * Aggregates live per-studio realized USD revenue across multiple `period_key`s
 * from Supabase `weekly_reports` (primary) and `monthly_snapshots` (fallback when
 * weekly rows are absent or zero). Normalizes studio aliases into canonical slugs.
 */
export function aggregateRollingRevenueFromSupabaseRows(params: {
  weeklyReports?: readonly SupabaseRollingWeeklyRow[] | null;
  monthlySnapshots?: readonly SupabaseRollingSnapshotRow[] | null;
}): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {};

  for (const row of params.weeklyReports ?? []) {
    const pk = (row.period_key ?? '').trim();
    const slug = normalizeMrgStudioSlug(row.studio_id);
    if (!pk || !slug) continue;

    const rowUsd =
      safeMrgNumber(row.week_1_usd) +
      safeMrgNumber(row.week_2_usd) +
      safeMrgNumber(row.week_3_usd) +
      safeMrgNumber(row.week_4_usd);

    if (!result[pk]) result[pk] = {};
    result[pk][slug] = safeMrgNumber((result[pk][slug] ?? 0) + rowUsd);
  }

  for (const snap of params.monthlySnapshots ?? []) {
    const pk = (snap.period_key ?? '').trim();
    const slug = normalizeMrgStudioSlug(snap.studio_id);
    if (!pk || !slug) continue;

    const existingWeekly = result[pk]?.[slug];
    if (existingWeekly !== undefined && existingWeekly > 0) continue;

    const sd =
      snap.snapshot_data && typeof snap.snapshot_data === 'object'
        ? (snap.snapshot_data as {
            totalOmzetUsd?: unknown;
            totalUsd?: unknown;
            activeMonthUsd?: unknown;
            revenueUsd?: unknown;
            accounts?: Array<{
              w1?: unknown;
              w2?: unknown;
              w3?: unknown;
              w4?: unknown;
            }>;
          })
        : null;
    if (!sd) continue;

    const readSnapshotNumericUsd = (raw: unknown): number | null => {
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        return safeMrgNumber(raw);
      }
      if (typeof raw === 'string' && raw.trim() !== '') {
        const parsed = Number(raw.trim());
        if (Number.isFinite(parsed)) {
          return safeMrgNumber(parsed);
        }
      }
      return null;
    };

    const explicitSummaryUsd =
      readSnapshotNumericUsd(sd.totalOmzetUsd) ??
      readSnapshotNumericUsd(sd.totalUsd) ??
      readSnapshotNumericUsd(sd.activeMonthUsd) ??
      readSnapshotNumericUsd(sd.revenueUsd);

    let snapUsd = 0;
    if (Array.isArray(sd.accounts) && sd.accounts.length > 0) {
      let accountsSumUsd = 0;
      for (const acc of sd.accounts) {
        accountsSumUsd +=
          safeMrgNumber(Number(acc?.w1 ?? 0)) +
          safeMrgNumber(Number(acc?.w2 ?? 0)) +
          safeMrgNumber(Number(acc?.w3 ?? 0)) +
          safeMrgNumber(Number(acc?.w4 ?? 0));
      }
      snapUsd =
        accountsSumUsd > 0 || explicitSummaryUsd === null
          ? safeMrgNumber(accountsSumUsd)
          : explicitSummaryUsd;
    } else if (explicitSummaryUsd !== null) {
      snapUsd = explicitSummaryUsd;
    }

    if (snapUsd > 0 || result[pk]?.[slug] === undefined) {
      if (!result[pk]) result[pk] = {};
      result[pk][slug] = safeMrgNumber(snapUsd);
    }
  }

  return result;
}

function lookupLiveRevenueForStudio(
  map: LiveRevenueByPeriodAndStudio | null | undefined,
  periodKey: string,
  canonicalSlug: CanonicalMrgStudioSlug | null,
  rawStudioSlug?: string | null,
  rawStudioId?: string | null
): number | undefined {
  const periodBucket = map?.[periodKey];
  if (!periodBucket) return undefined;

  const candidates: string[] = [];
  if (canonicalSlug) {
    candidates.push(canonicalSlug);
  }
  if (rawStudioSlug) {
    const clean = rawStudioSlug.trim().toLowerCase();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  }
  if (rawStudioId) {
    const clean = rawStudioId.trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
    const low = clean.toLowerCase();
    if (low && !candidates.includes(low)) candidates.push(low);
  }

  for (const key of candidates) {
    const val = periodBucket[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return safeMrgNumber(val);
    }
  }
  return undefined;
}

function computeMrgMomDeltaFromPoints(
  points: readonly MrgChartPoint[]
): MrgMomDelta | null {
  if (points.length < 2) return null;
  const activeIdx = points.findIndex((p) => p.active);
  const currIdx = activeIdx >= 1 ? activeIdx : points.length - 1;
  const prevIdx = currIdx - 1;
  if (prevIdx < 0) return null;

  const curr = points[currIdx];
  const prev = points[prevIdx];
  if (!curr || !prev || prev.val <= 0) return null;

  const pct = Math.round(((curr.val - prev.val) / prev.val) * 100);
  return {
    label: `${pct >= 0 ? '+' : ''}${pct}% MoM`,
    positive: pct >= 0,
    pct,
    prevPeriodKey: prev.periodKey ?? '',
    prevLabel: prev.label,
    prevUsd: prev.val,
    currentUsd: curr.val,
  };
}

/**
 * Builds the true rolling 5-month MRG series `[active - 4 .. active]` for a studio:
 * - Priority #1 (Live Data): uses live revenue from `liveRevenueByPeriodAndStudio`
 *   (or `activeMonthUsd` on the active period, or `fallbackByPeriodKey`) whenever present
 *   (any defined value for `'2026-11'` onward, or `> 0` for `'2026-07'..'2026-10'`).
 * - Priority #2 (Pre-Website Historical Baseline ONLY for `'2026-07'..'2026-10'`):
 *   falls back to `OFFICIAL_STUDIO_MRG_2026[studioSlug][periodKey]` when live data is missing/0.
 * - For `'2026-11'` onward, NEVER falls back to Jul–Okt seeds (displays `$0` if truly `$0`).
 * - Computes `momDelta` strictly comparing slot[4] (`active`) against slot[3] (`active - 1`).
 */
export function buildStudioRollingMrgSeries(params: {
  studioSlug?: string | null;
  studioId?: string | null;
  activePeriodKey?: string | null;
  activeMonth?: string | null;
  activeMonthUsd?: number | null;
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio | null;
  fallbackByPeriodKey?: Readonly<Record<string, number>> | null;
}): ResolvedStudioMrgSeries {
  const resolvedActivePeriodKey = monthLabelToRollingPeriodKey(
    params.activePeriodKey || params.activeMonth
  );
  const periodKeys = getRollingFiveMonthKeys(resolvedActivePeriodKey);
  const canonicalSlug =
    normalizeMrgStudioSlug(params.studioSlug) ??
    normalizeMrgStudioSlug(params.studioId);
  const official = canonicalSlug ? OFFICIAL_STUDIO_MRG_2026[canonicalSlug] : null;

  const resolveValueForPeriod = (pk: string): number => {
    const isHistoricalSeedPeriod = Boolean(HISTORICAL_MRG_PERIOD_TO_FIELD[pk]);
    const liveFromMap = lookupLiveRevenueForStudio(
      params.liveRevenueByPeriodAndStudio,
      pk,
      canonicalSlug,
      params.studioSlug,
      params.studioId
    );
    const liveFromActiveProp =
      pk === resolvedActivePeriodKey &&
      params.activeMonthUsd !== undefined &&
      params.activeMonthUsd !== null
        ? safeMrgNumber(params.activeMonthUsd)
        : undefined;
    const fallbackVal =
      typeof params.fallbackByPeriodKey?.[pk] === 'number' &&
      Number.isFinite(params.fallbackByPeriodKey[pk])
        ? safeMrgNumber(params.fallbackByPeriodKey[pk])
        : undefined;

    if (isHistoricalSeedPeriod) {
      const seedField = HISTORICAL_MRG_PERIOD_TO_FIELD[pk];
      // Closed pre-website historical baseline months (2026-07..2026-10):
      // always resolve directly from audited OFFICIAL_STUDIO_MRG_2026 so stale
      // pre-merge seed numbers ($306.75, $212, $248, etc.) never shadow official history.
      if (official) {
        return official[seedField];
      }
      if (liveFromActiveProp !== undefined && liveFromActiveProp > 0) {
        return liveFromActiveProp;
      }
      if (liveFromMap !== undefined && liveFromMap > 0) {
        return liveFromMap;
      }
      if (fallbackVal !== undefined && fallbackVal > 0) {
        return fallbackVal;
      }
      return 0;
    }

    // 2026-11 and every subsequent month (>= '2026-11'): 100% live synchronized data ($0 if truly $0, NEVER static overrides!)
    if (liveFromActiveProp !== undefined) return liveFromActiveProp;
    if (liveFromMap !== undefined) return liveFromMap;
    if (fallbackVal !== undefined) return fallbackVal;
    return 0;
  };

  const points: MrgChartPoint[] = periodKeys.map((pk) => ({
    periodKey: pk,
    label: periodKeyToShortLabel(pk),
    monthKey: periodKeyToFullLabel(pk),
    val: resolveValueForPeriod(pk),
    active: pk === resolvedActivePeriodKey,
  }));

  const momDelta = computeMrgMomDeltaFromPoints(points);

  return {
    periodKeys,
    activePeriodKey: resolvedActivePeriodKey,
    julUsd: resolveValueForPeriod('2026-07'),
    aguUsd: resolveValueForPeriod('2026-08'),
    sepUsd: resolveValueForPeriod('2026-09'),
    oktUsd: resolveValueForPeriod('2026-10'),
    points,
    momDelta,
  };
}

/**
 * Resolves the MRG series for any studio.
 * - When `activePeriodKey` or `liveRevenueByPeriodAndStudio` is supplied, or when viewing
 *   `Desember 2026` (`2026-12`) or later, delegates directly to the true rolling 5-month
 *   window (`buildStudioRollingMrgSeries`).
 * - Preserves legacy Jul–Okt official baseline behavior for `Oktober 2026` / `November 2026`
 *   callers that pass only `{ julUsd, aguUsd, sepUsd, oktUsd, activeMonth, activeMonthUsd }`.
 */
export function resolveStudioMrgSeries(params: {
  studioSlug?: string | null;
  studioId?: string | null;
  julUsd?: number | null;
  aguUsd?: number | null;
  sepUsd?: number | null;
  oktUsd?: number | null;
  activePeriodKey?: string | null;
  activeMonth?: string | null;
  activeMonthUsd?: number | null;
  liveRevenueByPeriodAndStudio?: LiveRevenueByPeriodAndStudio | null;
}): ResolvedStudioMrgSeries {
  const resolvedPeriodKey = monthLabelToRollingPeriodKey(
    params.activePeriodKey || params.activeMonth
  );

  if (
    params.liveRevenueByPeriodAndStudio ||
    params.activePeriodKey ||
    resolvedPeriodKey >= '2026-12'
  ) {
    return buildStudioRollingMrgSeries({
      studioSlug: params.studioSlug,
      studioId: params.studioId,
      activePeriodKey: resolvedPeriodKey,
      activeMonth: params.activeMonth,
      activeMonthUsd: params.activeMonthUsd,
      liveRevenueByPeriodAndStudio: params.liveRevenueByPeriodAndStudio,
    });
  }

  const official =
    resolveOfficialStudioMrg2026(params.studioSlug) ??
    resolveOfficialStudioMrg2026(params.studioId);

  const julUsd = official ? official.jul : safeMrgNumber(params.julUsd);
  const aguUsd = official ? official.agu : safeMrgNumber(params.aguUsd);
  const sepUsd = official ? official.sep : safeMrgNumber(params.sepUsd);
  const oktUsd = official ? official.okt : safeMrgNumber(params.oktUsd);

  const activeMonth = (params.activeMonth ?? '').trim();
  const points: MrgChartPoint[] = [
    {
      periodKey: '2026-07',
      label: 'Jul',
      monthKey: 'Juli 2026',
      val: julUsd,
      active: activeMonth === 'Juli 2026',
    },
    {
      periodKey: '2026-08',
      label: 'Agu',
      monthKey: 'Agustus 2026',
      val: aguUsd,
      active: activeMonth === 'Agustus 2026',
    },
    {
      periodKey: '2026-09',
      label: 'Sep',
      monthKey: 'September 2026',
      val: sepUsd,
      active: activeMonth === 'September 2026',
    },
    {
      periodKey: '2026-10',
      label: 'Okt',
      monthKey: 'Oktober 2026',
      val: oktUsd,
      active: activeMonth === 'Oktober 2026',
    },
  ];

  if (
    activeMonth &&
    activeMonth !== 'Juli 2026' &&
    activeMonth !== 'Agustus 2026' &&
    activeMonth !== 'September 2026' &&
    activeMonth !== 'Oktober 2026'
  ) {
    const shortLabel = periodKeyToShortLabel(resolvedPeriodKey);
    points.push({
      periodKey: resolvedPeriodKey,
      label: shortLabel,
      monthKey: activeMonth,
      val: safeMrgNumber(params.activeMonthUsd),
      active: true,
    });
  }

  return {
    periodKeys: points.map((p) => p.periodKey ?? ''),
    activePeriodKey: resolvedPeriodKey,
    julUsd,
    aguUsd,
    sepUsd,
    oktUsd,
    points,
    momDelta: computeMrgMomDeltaFromPoints(points),
  };
}

// ============================================================================
// PURE-JS SMOOTH RADIAL GLOW PNG GENERATOR (ZERO CONCENTRIC RINGS / ZERO DEPS)
// ============================================================================

const RADIAL_GLOW_PNG_CACHE = new Map<string, string>();
let crc32TableCache: Uint32Array | null = null;

function getCrc32Table(): Uint32Array {
  if (crc32TableCache) return crc32TableCache;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crc32TableCache = table;
  return table;
}

function computePngCrc32(bytes: Uint8Array): number {
  const table = getCrc32Table();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function computeAdler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return (((s2 << 16) | s1) >>> 0);
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeUint32BE(out, 0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = computePngCrc32(out.subarray(4, 8 + data.length));
  writeUint32BE(out, 8 + data.length, crc);
  return out;
}

function wrapZlibUncompressed(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  // Valid zlib header: CM=8 (deflate), CINFO=7 (32K), FCHECK=1 (0x7801 % 31 === 0)
  out[0] = 0x78;
  out[1] = 0x01;

  let inPos = 0;
  let outPos = 2;
  for (let b = 0; b < blockCount; b += 1) {
    const remaining = raw.length - inPos;
    const len = Math.min(MAX_BLOCK, remaining);
    const isFinal = b === blockCount - 1;
    const nlen = (~len) & 0xffff;

    out[outPos++] = isFinal ? 0x01 : 0x00;
    out[outPos++] = len & 0xff;
    out[outPos++] = (len >>> 8) & 0xff;
    out[outPos++] = nlen & 0xff;
    out[outPos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(inPos, inPos + len), outPos);
    inPos += len;
    outPos += len;
  }

  writeUint32BE(out, outPos, computeAdler32(raw));
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
    binary += String.fromCharCode(...Array.from(slice));
  }
  return btoa(binary);
}

function parseHexColorRgb(hexColor: string): [number, number, number] {
  const clean = (hexColor ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  return [0x7e, 0x5a, 0x79];
}

/**
 * Generates a silky-smooth 200x200 RGBA PNG data URI (`data:image/png;base64,...`)
 * with a continuous cosine-squared radial alpha falloff from `~0.22` at center
 * `(100, 100)` smoothly fading to `0.00` at radius `100` (zero concentric rings,
 * zero external dependencies, cached per hex color).
 */
export function buildSmoothRadialGlowPngDataUri(hexColor: string): string {
  const [r, g, b] = parseHexColorRgb(hexColor);
  const cacheKey = `${r},${g},${b}`;
  const cached = RADIAL_GLOW_PNG_CACHE.get(cacheKey);
  if (cached) return cached;

  const width = 200;
  const height = 200;
  const cx = 100;
  const cy = 100;
  const maxR = 100;
  const peakAlpha = 0.22;

  const stride = 1 + width * 4;
  const raw = new Uint8Array(height * stride);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0x00; // PNG filter type 0 (None)
    const dy = y + 0.5 - cy;
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - cx;
      const dist = Math.sqrt(dx * dx + dy * dy);
      let alphaByte = 0;
      if (dist < maxR) {
        const t = dist / maxR;
        const c = Math.cos(t * Math.PI * 0.5);
        const alphaFloat = peakAlpha * c * c;
        alphaByte = Math.round(Math.max(0, Math.min(255, alphaFloat * 255)));
      }
      const px = rowStart + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = alphaByte;
    }
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', wrapZlibUncompressed(raw));
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  png.set(sig, pos);
  pos += sig.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);

  const uri = `data:image/png;base64,${bytesToBase64(png)}`;
  RADIAL_GLOW_PNG_CACHE.set(cacheKey, uri);
  return uri;
}

// ============================================================================
// WEEKLY REPORT DECK MODE HELPERS (W1–W4 FORMAT PARITY WITH MONTHLY REPORT)
// ============================================================================

export type ReportDeckCadence = 'monthly' | 'weekly';
export type ReportDeckWeekNumber = 1 | 2 | 3 | 4;

export const REPORT_DECK_CADENCE_STORAGE_KEY = 'sw_report_deck_cadence';

export const REPORT_DECK_WEEK_OPTIONS: readonly ReportDeckWeekNumber[] = [
  1, 2, 3, 4,
] as const;

export function resolveReportDeckCadence(
  raw?: string | null
): ReportDeckCadence {
  const clean = (raw ?? '').trim().toLowerCase();
  return clean === 'weekly' ? 'weekly' : 'monthly';
}

/**
 * Resolves the default WIB week (1..4) for a given date/period:
 * - Days 1–7 -> W1
 * - Days 8–14 -> W2
 * - Days 15–21 -> W3
 * - Days 22–31 -> W4
 */
export function resolveDefaultWibWeekForPeriod(
  _activePeriodKey?: string | null,
  now: Date = new Date()
): ReportDeckWeekNumber {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  const day = wibDate.getUTCDate();
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  return 4;
}

export interface WeeklyAccountBreakdownItem {
  id: string;
  name: string;
  platform: string;
  w1: number;
  w2: number;
  w3: number;
  w4: number;
  adminNotes?: string | null;
}

export interface WeeklyWowDelta {
  label: string;
  positive: boolean;
  pct: number;
  prevLabel: string;
  prevUsd: number;
  currentUsd: number;
}

export interface StudioWeeklySeriesResult {
  selectedWeek: ReportDeckWeekNumber;
  activeWeekUsd: number;
  points: MrgChartPoint[];
  wowDelta: WeeklyWowDelta | null;
}

export interface WeeklyMarketBreakdownItem {
  market: string;
  usd: number;
  pct: number;
  accountCount: number;
}

export function getWeekUsdFromValues(
  values: {
    w1?: number | null;
    w2?: number | null;
    w3?: number | null;
    w4?: number | null;
  },
  week: ReportDeckWeekNumber
): number {
  if (week === 1) return safeMrgNumber(values.w1);
  if (week === 2) return safeMrgNumber(values.w2);
  if (week === 3) return safeMrgNumber(values.w3);
  return safeMrgNumber(values.w4);
}

/**
 * Builds the 4-bar W1..W4 weekly chart series and % WoW delta for a single studio:
 * - When `selectedWeek > 1`: compares `W<N>` against `W<N-1>`.
 * - When `selectedWeek === 1`: compares `W1` against `prevMonthW4Usd` (Week 4 of previous month) when > 0.
 */
export function buildStudioWeeklySeries(params: {
  w1Usd: number;
  w2Usd: number;
  w3Usd: number;
  w4Usd: number;
  selectedWeek: ReportDeckWeekNumber;
  prevMonthW4Usd?: number | null;
}): StudioWeeklySeriesResult {
  const vals: [number, number, number, number] = [
    safeMrgNumber(params.w1Usd),
    safeMrgNumber(params.w2Usd),
    safeMrgNumber(params.w3Usd),
    safeMrgNumber(params.w4Usd),
  ];
  const weekIdx = Math.max(0, Math.min(3, params.selectedWeek - 1));
  const activeWeekUsd = vals[weekIdx];

  const points: MrgChartPoint[] = [1, 2, 3, 4].map((wk, idx) => ({
    periodKey: `W${wk}`,
    label: `W${wk}`,
    monthKey: `Week ${wk}`,
    val: vals[idx],
    active: wk === params.selectedWeek,
  }));

  const prevUsd =
    params.selectedWeek > 1
      ? vals[weekIdx - 1]
      : safeMrgNumber(params.prevMonthW4Usd);
  const prevLabel =
    params.selectedWeek > 1 ? `W${params.selectedWeek - 1}` : 'W4 (Bln Lalu)';

  let wowDelta: WeeklyWowDelta | null = null;
  if (prevUsd > 0) {
    const pct = Math.round(((activeWeekUsd - prevUsd) / prevUsd) * 100);
    wowDelta = {
      label: `${pct >= 0 ? '+' : ''}${pct}% WoW`,
      positive: pct >= 0,
      pct,
      prevLabel,
      prevUsd,
      currentUsd: activeWeekUsd,
    };
  }

  return {
    selectedWeek: params.selectedWeek,
    activeWeekUsd,
    points,
    wowDelta,
  };
}

function normalizeMarketBucketName(raw: string): string {
  const clean = (raw ?? '').trim();
  if (!clean) return 'Lain-lain';
  const low = clean.toLowerCase();
  if (low.includes('vgen')) return 'VGen';
  if (low.includes('fiverr')) return 'Fiverr';
  if (low.includes('etsy')) return 'Etsy';
  if (low.includes('ko-fi') || low.includes('kofi')) return 'Ko-fi';
  if (low.includes('ltk')) return 'LTK';
  if (low.includes('web')) return 'Website';
  return clean;
}

/**
 * Aggregates marketplace revenue breakdown strictly for Week `<selectedWeek>`
 * from all selected studios' per-account `w1..w4` values, summing to exact
 * Total Seluruh Market for Week `<selectedWeek>`.
 */
export function computeWeeklyMarketBreakdown(params: {
  units: ReadonlyArray<{
    weeklyAccounts?: readonly WeeklyAccountBreakdownItem[];
  }>;
  selectedWeek: ReportDeckWeekNumber;
  normalizePlatform?: (raw: string) => string;
}): WeeklyMarketBreakdownItem[] {
  const norm = params.normalizePlatform ?? normalizeMarketBucketName;
  const buckets = new Map<string, { usd: number; accountCount: number }>();

  let totalUsd = 0;
  for (const unit of params.units ?? []) {
    for (const acc of unit.weeklyAccounts ?? []) {
      const market = norm(acc.platform || 'Lain-lain') || 'Lain-lain';
      const usd = getWeekUsdFromValues(acc, params.selectedWeek);
      const cur = buckets.get(market) ?? { usd: 0, accountCount: 0 };
      cur.usd = safeMrgNumber(cur.usd + usd);
      cur.accountCount += 1;
      buckets.set(market, cur);
      totalUsd = safeMrgNumber(totalUsd + usd);
    }
  }

  return Array.from(buckets.entries())
    .map(([market, data]) => ({
      market,
      usd: data.usd,
      pct:
        totalUsd > 0 ? Math.round((data.usd / totalUsd) * 1000) / 10 : 0,
      accountCount: data.accountCount,
    }))
    .sort((a, b) => b.usd - a.usd || b.accountCount - a.accountCount);
}

/**
 * Converts a studio's per-account weekly revenue (`w<selectedWeek>`) into
 * `RevenueStreamInput[]` so `computeRevenueBlockLayout` renders
 * `ESTIMASI PENDAPATAN (WEEK <N>)` with identical 1/2-column layout and footer.
 */
export function buildWeeklyRevenueStreamsForStudio(params: {
  weeklyAccounts?: readonly WeeklyAccountBreakdownItem[];
  selectedWeek: ReportDeckWeekNumber;
  fxRate?: number;
}): RevenueStreamInput[] {
  const fx = params.fxRate && params.fxRate > 0 ? params.fxRate : 17000;
  return (params.weeklyAccounts ?? []).map((acc, idx) => {
    const usd = getWeekUsdFromValues(acc, params.selectedWeek);
    return {
      id: acc.id || `wrev-${idx}`,
      name: (acc.name ?? '').trim() || `Akun ${idx + 1}`,
      platform: (acc.platform ?? '').trim() || undefined,
      usd,
      idr: Math.round(usd * fx),
    };
  });
}

/**
 * Resolves live weekly notes from `weekly_reports` (`last7Days.adminNotes` / weekly notes)
 * when present, falling back cleanly to the studio's active monthly/Renstra notes so
 * no weekly studio slide ever renders blank.
 */
export function resolveWeeklyStudioNotes(params: {
  weeklyNotes?: readonly string[] | string | null;
  fallbackMonthlyNotes?: readonly string[] | null;
}): string[] {
  const rawWeeklyList = Array.isArray(params.weeklyNotes)
    ? params.weeklyNotes
    : typeof params.weeklyNotes === 'string'
      ? [params.weeklyNotes]
      : [];
  const cleanWeekly = Array.from(
    new Set(
      rawWeeklyList
        .flatMap((n) => String(n ?? '').split(/\r?\n/))
        .map((line) => line.trim())
        .filter(Boolean)
    )
  );
  if (cleanWeekly.length > 0) return cleanWeekly;
  return (params.fallbackMonthlyNotes ?? [])
    .flatMap((n) => String(n ?? '').split(/\r?\n/))
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Aggregates `week_4_usd` per `(period_key, canonicalStudioSlug)` from Supabase
 * `weekly_reports` rows so Week 1 `% WoW` compares cleanly against previous month's W4.
 */
export function aggregatePrevMonthW4FromWeeklyRows(
  weeklyReports?: readonly SupabaseRollingWeeklyRow[] | null
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {};
  for (const row of weeklyReports ?? []) {
    const pk = (row.period_key ?? '').trim();
    const slug = normalizeMrgStudioSlug(row.studio_id);
    if (!pk || !slug) continue;
    const w4 = safeMrgNumber(row.week_4_usd);
    if (!result[pk]) result[pk] = {};
    result[pk][slug] = safeMrgNumber((result[pk][slug] ?? 0) + w4);
  }
  return result;
}

export function formatDeckPdfFilename(params: {
  cadence: ReportDeckCadence;
  activeMonth: string;
  selectedWeek: ReportDeckWeekNumber;
  templateId: MonthlyDeckTemplateId;
  fontMode: MonthlyDeckFontMode;
  includeProofAppendix?: boolean;
}): string {
  const safeMonth = (params.activeMonth || 'Report').trim().replace(/\s+/g, '_');
  const templateSuffix =
    params.templateId === 'helios' ? '' : `_${params.templateId}`;
  const fontSuffix = params.fontMode === 'auto' ? '' : `_${params.fontMode}`;
  const appendixSuffix = params.includeProofAppendix ? '_Full_Bukti_SS' : '';
  if (params.cadence === 'weekly') {
    return `Santer_Weekly_Report_${safeMonth}_W${params.selectedWeek}${templateSuffix}${fontSuffix}${appendixSuffix}.pdf`;
  }
  return `Santer_Monthly_Report_${safeMonth}${templateSuffix}${fontSuffix}${appendixSuffix}.pdf`;
}
