import { describe, expect, it } from 'vitest';
import { computeLiveHrTotalTeamMembers } from '@/lib/hr-roster-utils';
import {
  aggregatePrevMonthW4FromWeeklyRows,
  aggregateRollingRevenueFromSupabaseRows,
  buildDetailedStudioCpmLayout,
  buildSmoothRadialGlowPngDataUri,
  buildStudioRollingMrgSeries,
  buildStudioWeeklySeries,
  buildWeeklyRevenueStreamsForStudio,
  computeNotesTypography,
  computeOverviewScaleSummary,
  computeRevenueBlockLayout,
  computeStudioBottomRightMetrics,
  computeStudioVerticalProportions,
  computeWeeklyMarketBreakdown,
  formatDeckPdfFilename,
  formatTimInternalCategoryRows,
  getRollingFiveMonthKeys,
  getWeekUsdFromValues,
  MONTHLY_DECK_FONT_MODE_LIST,
  MONTHLY_DECK_TEMPLATE_LIST,
  normalizeMrgStudioSlug,
  OFFICIAL_STUDIO_MRG_2026,
  parseUntruncatedNoteBullets,
  periodKeyToShortLabel,
  REPORT_DECK_CADENCE_STORAGE_KEY,
  REPORT_DECK_FONT_STORAGE_KEY,
  REPORT_DECK_TEMPLATE_STORAGE_KEY,
  resolveDefaultWibWeekForPeriod,
  resolveMonthlyDeckFontMode,
  resolveMonthlyDeckFontSpec,
  resolveMonthlyDeckTemplate,
  resolveOfficialStudioMrg2026,
  resolveReportDeckCadence,
  resolveStudioMrgSeries,
  resolveWeeklyStudioNotes,
  splitNotesIntoColumns,
  type MonthlyDeckFontMode,
  type MonthlyDeckTemplateId,
} from '@/lib/monthly-deck-templates';

const VALID_PDF_FAMILIES = new Set([
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Courier',
  'Courier-Bold',
  'Courier-Oblique',
  'Geist',
]);

describe('Monthly Report Deck — Smart Category 1 Grouping, Wide Multi-Col Notes & 6 Templates + Font Modes', () => {
  describe('TASK 1: Smart Category 1 (Tim Internal & Tunjangan) Grouping & All-Zero Collapse', () => {
    it('keeps names ONLY on Synestra 3 Gaji rows (4.5M, 2M, 2M), aggregates Makan Siang (600k), Komunikasi (200k), Transport (200k), Kesehatan (200k), omits Rp 0 clutter, and equals exact Rp 9.700.000', () => {
      // Variant A: subGroup + component name (PayrollDatabase / Store format) + Rp 0 clutter rows
      const synestraStoreItems = [
        {
          id: 'syn-1',
          subGroup: 'Aqila Nofal Aflakhi (Koordinator)',
          name: 'Gaji',
          amount: 4_500_000,
          isPaid: true,
        },
        {
          id: 'syn-1-zero',
          subGroup: 'Aqila Nofal Aflakhi (Koordinator)',
          name: 'Makan Siang',
          amount: 0,
          isPaid: false,
        },
        {
          id: 'syn-2',
          subGroup: 'Ahmad Fauzi Ramadhan (Rigger)',
          name: 'Gaji',
          amount: 2_000_000,
          isPaid: true,
        },
        {
          id: 'syn-3',
          subGroup: 'Ahmad Fauzi Ramadhan (Rigger)',
          name: 'Makan Siang',
          amount: 300_000,
          isPaid: true,
        },
        {
          id: 'syn-4',
          subGroup: 'Ahmad Fauzi Ramadhan (Rigger)',
          name: 'Komunikasi',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-5',
          subGroup: 'Ahmad Fauzi Ramadhan (Rigger)',
          name: 'Laundry / Transport',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-6',
          subGroup: 'Ahmad Fauzi Ramadhan (Rigger)',
          name: 'Kesehatan',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-7',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Gaji Pokok',
          amount: 2_000_000,
          isPaid: true,
        },
        {
          id: 'syn-8',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Makan Siang',
          amount: 300_000,
          isPaid: true,
        },
        {
          id: 'syn-9',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Komunikasi',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-10',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Transport',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-11',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Kesehatan',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'syn-12-zero-kos',
          subGroup: 'Anisa Nurhariya Laila (Caca) — Admin',
          name: 'Tunjangan Kos',
          amount: 0,
          isPaid: false,
        },
      ];

      const layoutA = buildDetailedStudioCpmLayout({
        groups: [
          {
            id: 'grp-tim',
            title: '1. Tim Internal & Tunjangan',
            items: synestraStoreItems,
          },
        ],
        fxRate: 17000,
      });

      const cat1A = layoutA.categories.find((c) => c.key === 'tim_internal')!;
      expect(cat1A.subtotalIdr).toBe(9_700_000);
      expect(cat1A.isZeroCollapsed).toBe(false);
      expect(
        cat1A.rows.map((r) => ({ label: r.label, amountIdr: r.amountIdr }))
      ).toEqual([
        { label: 'Aqila Nofal Aflakhi · Gaji', amountIdr: 4_500_000 },
        { label: 'Ahmad Fauzi Ramadhan · Gaji', amountIdr: 2_000_000 },
        {
          label: 'Anisa Nurhariya Laila (Caca) · Gaji',
          amountIdr: 2_000_000,
        },
        { label: 'Tunjangan Makan Siang (2 org)', amountIdr: 600_000 },
        { label: 'Tunjangan Komunikasi (2 org)', amountIdr: 200_000 },
        { label: 'Tunjangan Transport (2 org)', amountIdr: 200_000 },
        { label: 'Tunjangan Kesehatan (2 org)', amountIdr: 200_000 },
      ]);

      // Zero Drift Guarantee: sum of rendered rows equals exact Rp 9.700.000
      const renderedSumA = cat1A.rows.reduce((s, r) => s + r.amountIdr, 0);
      expect(renderedSumA).toBe(9_700_000);

      // Variant B: inline "Person · Component" labels without subGroup
      const inlineRows = formatTimInternalCategoryRows([
        {
          id: 'b1',
          name: 'Aqila Nofal Aflakhi · Gaji',
          amount: 4_500_000,
          isPaid: true,
        },
        {
          id: 'b2',
          name: 'Ahmad Fauzi Ramadhan · Gaji',
          amount: 2_000_000,
          isPaid: true,
        },
        {
          id: 'b3',
          name: 'Anisa Nurhariya Laila (Caca) · Gaji',
          amount: 2_000_000,
          isPaid: true,
        },
        {
          id: 'b4',
          name: 'Ahmad Fauzi Ramadhan · Makan Siang',
          amount: 300_000,
          isPaid: true,
        },
        {
          id: 'b5',
          name: 'Anisa Nurhariya Laila (Caca) · Makan Siang',
          amount: 300_000,
          isPaid: true,
        },
        {
          id: 'b6',
          name: 'Ahmad Fauzi Ramadhan · Komunikasi',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b7',
          name: 'Anisa Nurhariya Laila (Caca) · Komunikasi',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b8',
          name: 'Ahmad Fauzi Ramadhan · Transport',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b9',
          name: 'Anisa Nurhariya Laila (Caca) · Transport',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b10',
          name: 'Ahmad Fauzi Ramadhan · Kesehatan',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b11',
          name: 'Anisa Nurhariya Laila (Caca) · Kesehatan',
          amount: 100_000,
          isPaid: true,
        },
        {
          id: 'b12',
          name: 'Ahmad Fauzi Ramadhan · Kos',
          amount: 0,
          isPaid: false,
        },
      ]);

      expect(
        inlineRows.map((r) => ({ label: r.label, amountIdr: r.amountIdr }))
      ).toEqual([
        { label: 'Aqila Nofal Aflakhi · Gaji', amountIdr: 4_500_000 },
        { label: 'Ahmad Fauzi Ramadhan · Gaji', amountIdr: 2_000_000 },
        {
          label: 'Anisa Nurhariya Laila (Caca) · Gaji',
          amountIdr: 2_000_000,
        },
        { label: 'Tunjangan Makan Siang (2 org)', amountIdr: 600_000 },
        { label: 'Tunjangan Komunikasi (2 org)', amountIdr: 200_000 },
        { label: 'Tunjangan Transport (2 org)', amountIdr: 200_000 },
        { label: 'Tunjangan Kesehatan (2 org)', amountIdr: 200_000 },
      ]);
      expect(inlineRows.reduce((s, r) => s + r.amountIdr, 0)).toBe(9_700_000);
    });

    it('collapses all-zero categories (e.g. 3. SHU Pendamping / Mentor with 7 Rp 0 rows) into 1 muted line while keeping non-zero categories itemized', () => {
      const layout = buildDetailedStudioCpmLayout({
        groups: [
          {
            id: 'g-tim',
            title: '1. Tim Internal & Tunjangan',
            items: [
              {
                id: 't1',
                subGroup: 'Dewansyah Putra (Koordinator)',
                name: 'Gaji',
                amount: 4_500_000,
                isPaid: true,
              },
            ],
          },
          {
            id: 'g-mentor',
            title: '2. Pendamping / Mentor',
            items: Array.from({ length: 6 }, (_, idx) => ({
              id: `m-${idx + 1}`,
              name: `Gaji Mentor #${idx + 1}`,
              amount: 1_000_000,
              isPaid: true,
            })),
          },
          {
            id: 'g-shu-zero',
            title: '3. SHU Pendamping / Mentor',
            items: Array.from({ length: 7 }, (_, idx) => ({
              id: `shu-z-${idx + 1}`,
              name: `SHU Penerima #${idx + 1}`,
              amount: 0,
              isPaid: false,
            })),
          },
          {
            id: 'g-support',
            title: '4. Support System & Langganan',
            items: [
              {
                id: 'sup-1',
                subGroup: 'Support System',
                name: 'Support Keuangan',
                amount: 500_000,
                isPaid: true,
              },
              {
                id: 'sub-1',
                subGroup: 'Subscription',
                name: 'Canva Pro',
                amount: 95_000,
                isPaid: true,
              },
            ],
          },
          {
            id: 'g-other',
            title: '6. Lainnya',
            items: [
              {
                id: 'oth-1',
                name: 'Tabungan THR',
                amount: 2_500_000,
                isPaid: true,
              },
            ],
          },
        ],
        fxRate: 17000,
      });

      const shuCat = layout.categories.find((c) => c.key === 'shu_pendamping')!;
      expect(shuCat.subtotalIdr).toBe(0);
      expect(shuCat.isZeroCollapsed).toBe(true);
      expect(shuCat.rows).toHaveLength(1);
      expect(shuCat.rows[0]?.isMutedZeroSummary).toBe(true);
      expect(shuCat.rows[0]?.label).toBe('Belum ada alokasi (7 pos Rp 0)');

      // Non-zero categories stay itemized cleanly
      const mentorCat = layout.categories.find((c) => c.key === 'pendamping')!;
      expect(mentorCat.isZeroCollapsed).toBe(false);
      expect(mentorCat.rows).toHaveLength(6);
      expect(mentorCat.subtotalIdr).toBe(6_000_000);

      const supportCat = layout.categories.find(
        (c) => c.key === 'support_system'
      )!;
      const subCat = layout.categories.find((c) => c.key === 'subscription')!;
      const otherCat = layout.categories.find((c) => c.key === 'lainnya')!;
      expect(supportCat.rows).toHaveLength(1);
      expect(subCat.rows).toHaveLength(1);
      expect(otherCat.rows).toHaveLength(1);

      expect(layout.totalCpmIdr).toBe(13_595_000);
    });
  });

  describe('TASK 2: Multi-Column Notes Splitter (Zero Overlap & Zero Truncation)', () => {
    it('splits 3 long multi-sentence Synestra notes into 3 balanced columns with 0 truncation', () => {
      const synestraNotes = [
        'Evaluasi operasional Synestra bulan Oktober pada akun Delulu, Neorubby, dan Noir berjalan fokus pada peningkatan konversi inquiry rigging Live2D kelas premium serta penjagaan SLA revisi klien internasional.',
        'Restrukturisasi pembagian beban kerja antara koordinator, admin marketing, dan rigger internal terbukti menstabilkan antrian WIP tanpa lembur berlebih sekaligus menekan ketergantungan pada slot freelance eksternal.',
        'Target strategis bulan November adalah memperluas portofolio showcase VGen, membuka tier paket kolaborasi ilustrasi + rigging terintegrasi, dan menjaga rasio efisiensi Cost Per Month di bawah realisasi omzet.',
      ];

      const cols = splitNotesIntoColumns(synestraNotes);
      expect(cols).toHaveLength(3);
      expect(cols[0]).toEqual([synestraNotes[0]]);
      expect(cols[1]).toEqual([synestraNotes[1]]);
      expect(cols[2]).toEqual([synestraNotes[2]]);

      const typography = computeNotesTypography(synestraNotes);
      expect(typography.columns).toBe(3);
      expect(typography.columnLists).toHaveLength(3);
      expect(typography.fontSizePt).toBeGreaterThanOrEqual(7.2);
      expect(typography.fontSizePt).toBeLessThanOrEqual(8.0);
      expect(typography.lineHeight).toBe(1.32);

      const flattened = typography.columnLists.flat();
      expect(flattened).toEqual(synestraNotes);
      for (const note of flattened) {
        expect(note.includes('...')).toBe(false);
      }
    });

    it('adapts column count cleanly for 1 note (1 col), 2 notes (2 cols), and 5+ notes (3 balanced cols)', () => {
      expect(splitNotesIntoColumns(['Satu catatan ringkas.'])).toHaveLength(1);
      expect(
        splitNotesIntoColumns(['Catatan pertama.', 'Catatan kedua.'])
      ).toHaveLength(2);

      const fiveNotes = [
        'Poin 1 evaluasi mingguan.',
        'Poin 2 capaian produksi.',
        'Poin 3 peningkatan katalog baru.',
        'Poin 4 audit biaya langganan.',
        'Poin 5 target pembukaan komisi bulan depan.',
      ];
      const threeCols = splitNotesIntoColumns(fiveNotes);
      expect(threeCols).toHaveLength(3);
      expect(threeCols.flat()).toEqual(fiveNotes);

      const inlineParsed = parseUntruncatedNoteBullets([
        'Agenda Desember: 1) Peningkatan SEO Etsy 2) Peluncuran showcase Website',
      ]);
      expect(inlineParsed).toEqual([
        'Agenda Desember:',
        '1) Peningkatan SEO Etsy',
        '2) Peluncuran showcase Website',
      ]);
    });
  });

  describe('TASK 3: 6 Complete Deck Templates + 4 Font Modes & Safe PDF Fonts', () => {
    it('resolves all 6 templates + all 4 font modes to valid PDF font families, layout modes, and border radii with safe fallback to helios + auto', () => {
      expect(REPORT_DECK_TEMPLATE_STORAGE_KEY).toBe('sw_report_deck_template');
      expect(REPORT_DECK_FONT_STORAGE_KEY).toBe('sw_report_deck_font');

      const expectedTemplateIds: MonthlyDeckTemplateId[] = [
        'helios',
        'minimal',
        'boardroom',
        'editorial',
        'nordic',
        'ledger',
      ];
      expect(MONTHLY_DECK_TEMPLATE_LIST.map((t) => t.id)).toEqual(
        expectedTemplateIds
      );

      const expectedFontModes: MonthlyDeckFontMode[] = [
        'auto',
        'sans',
        'serif',
        'mono',
      ];
      expect(MONTHLY_DECK_FONT_MODE_LIST.map((f) => f.id)).toEqual(
        expectedFontModes
      );

      // Verify distinct radii & structural layout flags per template
      const helios = resolveMonthlyDeckTemplate('helios');
      expect(helios.style.cardRadiusPt).toBe(12);
      expect(helios.layout).toEqual({
        overviewMode: 'split_sidebar',
        studioMode: 'classic_bento',
      });

      const minimal = resolveMonthlyDeckTemplate('minimal');
      expect(minimal.style.cardRadiusPt).toBe(5);
      expect(minimal.layout).toEqual({
        overviewMode: 'top_banner',
        studioMode: 'top_identity_strip',
      });

      const boardroom = resolveMonthlyDeckTemplate('boardroom');
      expect(boardroom.style.cardRadiusPt).toBe(10);
      expect(boardroom.palette.headerBandBg).toBe('#16141E');
      expect(boardroom.palette.accent).toBe('#D97706');
      expect(boardroom.layout).toEqual({
        overviewMode: 'boardroom_band',
        studioMode: 'boardroom_dark_header',
      });

      const editorial = resolveMonthlyDeckTemplate('editorial');
      expect(editorial.style.cardRadiusPt).toBe(2);
      expect(editorial.style.topAccentWidthPt).toBe(2);
      expect(editorial.style.italicNotesHeader).toBe(true);
      expect(editorial.palette.canvasBg).toBe('#FAF7F2');
      expect(editorial.palette.accent).toBe('#244034');
      expect(editorial.layout).toEqual({
        overviewMode: 'editorial_masthead',
        studioMode: 'editorial_masthead',
      });

      const nordic = resolveMonthlyDeckTemplate('nordic');
      expect(nordic.style.cardRadiusPt).toBe(16);
      expect(nordic.palette.canvasBg).toBe('#F3F7FA');
      expect(nordic.layout).toEqual({
        overviewMode: 'nordic_bento',
        studioMode: 'nordic_kpi_strip',
      });

      const ledger = resolveMonthlyDeckTemplate('ledger');
      expect(ledger.style.cardRadiusPt).toBe(0);
      expect(ledger.style.borderWidthPt).toBe(1.5);
      expect(ledger.style.sectionNumberPrefix).toBe(true);
      expect(ledger.palette.border).toBe('#18181B');
      expect(ledger.palette.accent).toBe('#3730A3');
      expect(ledger.layout).toEqual({
        overviewMode: 'ledger_dossier',
        studioMode: 'ledger_dossier',
      });

      // Verify all 6 templates x 4 font modes (both offline Helvetica and online Geist)
      for (const tplId of expectedTemplateIds) {
        for (const fMode of expectedFontModes) {
          const offlineSpec = resolveMonthlyDeckFontSpec(tplId, fMode);
          expect(['Helvetica', 'Times-Roman', 'Courier']).toContain(
            offlineSpec.pdfPrimaryBuiltIn
          );
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfHeadingRegular)).toBe(
            true
          );
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfHeadingBold)).toBe(true);
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfHeadingItalic)).toBe(
            true
          );
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfBodyRegular)).toBe(true);
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfBodyBold)).toBe(true);
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfNumericRegular)).toBe(
            true
          );
          expect(VALID_PDF_FAMILIES.has(offlineSpec.pdfNumericBold)).toBe(true);

          // Standard-14 fonts must NEVER carry numeric fontWeight in @react-pdf/renderer
          expect(offlineSpec.pdfHeadingBoldWeight).toBeUndefined();
          expect(offlineSpec.pdfBodyBoldWeight).toBeUndefined();
          expect(offlineSpec.pdfNumericBoldWeight).toBeUndefined();

          const onlineSpec = resolveMonthlyDeckFontSpec(tplId, fMode, {
            customSansFamily: 'Geist',
          });
          expect(VALID_PDF_FAMILIES.has(onlineSpec.pdfHeadingBold)).toBe(true);
          expect(VALID_PDF_FAMILIES.has(onlineSpec.pdfBodyRegular)).toBe(true);
          expect(VALID_PDF_FAMILIES.has(onlineSpec.pdfNumericBold)).toBe(true);
        }
      }

      // Specific signature font checks in 'auto' mode vs explicit overrides
      expect(
        resolveMonthlyDeckFontSpec('editorial', 'auto').pdfPrimaryBuiltIn
      ).toBe('Times-Roman');
      expect(
        resolveMonthlyDeckFontSpec('ledger', 'auto').pdfPrimaryBuiltIn
      ).toBe('Courier');
      expect(
        resolveMonthlyDeckFontSpec('helios', 'serif').pdfPrimaryBuiltIn
      ).toBe('Times-Roman');
      expect(
        resolveMonthlyDeckFontSpec('minimal', 'mono').pdfPrimaryBuiltIn
      ).toBe('Courier');
      expect(
        resolveMonthlyDeckFontSpec('ledger', 'sans').pdfPrimaryBuiltIn
      ).toBe('Helvetica');

      // Safe fallback to helios + auto on unknown/null/undefined inputs
      expect(resolveMonthlyDeckTemplate('unknown-id').id).toBe('helios');
      expect(resolveMonthlyDeckTemplate(null).id).toBe('helios');
      expect(resolveMonthlyDeckTemplate(undefined).id).toBe('helios');
      expect(resolveMonthlyDeckFontMode('unknown-font')).toBe('auto');
      expect(resolveMonthlyDeckFontMode(null)).toBe('auto');
      expect(resolveMonthlyDeckFontMode(undefined)).toBe('auto');
    });
  });

  describe('Overview Scale & Studio Bottom-Right Summary Parity', () => {
    it('computes 11 Studio · 1 Project split, Global Runway, Team distribution, and Studio Selisih accurately', () => {
      const units = [
        ...Array.from({ length: 11 }, () => ({ unitType: 'studio' })),
        { unitType: 'project' },
      ];
      const summary = computeOverviewScaleSummary({
        units,
        totalKasEkuitasIdr: 450_000_000,
        totalCpmIdr: 150_000_000,
        totalTeamMembers: 41,
      });

      expect(summary.totalUnits).toBe(12);
      expect(summary.studioCount).toBe(11);
      expect(summary.projectCount).toBe(1);
      expect(summary.splitBadgeLabel).toBe('11 Studio · 1 Project');
      expect(summary.globalRunwayMonths).toBe(3);
      expect(summary.globalRunwayLabel).toBe('Runway Global: 3.0 bln');
      expect(summary.totalTeamMembers).toBe(41);
      expect(summary.avgMembersPerUnit).toBe(3.4);

      const br = computeStudioBottomRightMetrics({
        activeMonthUsd: 2203,
        totalCpmIdr: 37_542_406,
        totalEquityIdr: 75_084_812,
        fxRate: 17000,
      });
      expect(br.realisasiOmzetIdr).toBe(37_451_000);
      expect(br.selisihIdr).toBe(-91_406);
      expect(br.isSurplus).toBe(false);
      expect(br.runwayMonths).toBe(2);
    });
  });

  describe('Auto-Proportional Vertical Engine & Kost/Kos Allowance Unification', () => {
    it('computes strictly monotonic MRG chart heights & coupled card/CPM spacing across short, medium, and long NOTES UPDATE on all 6 templates', () => {
      const shortNotes = [
        'Fokus peningkatan katalog komisi reguler dan penjagaan antrian produksi.',
      ];
      const mediumNotes = [
        'Evaluasi performa kuartal berjalan stabil dengan peningkatan rata-rata nilai pesanan per klien serta efisiensi waktu pengerjaan sketsa ke tahap pewarnaan akhir.',
        'Rencana bulan depan berfokus pada penambahan sampel showcase baru di VGen serta penataan jadwal rilis slot komisi gelombang pertama dan kedua.',
      ];
      const longNotes = [
        'Evaluasi operasional Synestra bulan Oktober pada akun Delulu, Neorubby, dan Noir berjalan fokus pada peningkatan konversi inquiry rigging Live2D kelas premium serta penjagaan SLA revisi klien internasional secara konsisten.',
        'Restrukturisasi pembagian beban kerja antara koordinator, admin marketing, dan rigger internal terbukti menstabilkan antrian WIP tanpa lembur berlebih sekaligus menekan ketergantungan pada slot freelance eksternal sepanjang bulan.',
        'Target strategis bulan November adalah memperluas portofolio showcase VGen, membuka tier paket kolaborasi ilustrasi + rigging terintegrasi, dan menjaga rasio efisiensi Cost Per Month tetap sehat di bawah realisasi omzet.',
      ];

      const templateIds: MonthlyDeckTemplateId[] = [
        'helios',
        'minimal',
        'boardroom',
        'editorial',
        'nordic',
        'ledger',
      ];

      for (const templateId of templateIds) {
        const shortP = computeStudioVerticalProportions({
          notes: shortNotes,
          cpmLeftRows: 8,
          cpmRightRows: 9,
          templateId,
        });
        const mediumP = computeStudioVerticalProportions({
          notes: mediumNotes,
          cpmLeftRows: 8,
          cpmRightRows: 9,
          templateId,
        });
        const longP = computeStudioVerticalProportions({
          notes: longNotes,
          cpmLeftRows: 8,
          cpmRightRows: 9,
          templateId,
        });

        expect(shortP.notesTier).toBe('short');
        expect(mediumP.notesTier).toBe('medium');
        expect(longP.notesTier).toBe('long');

        // Strict monotonicity: short > medium > long
        expect(shortP.mrgSvgHeight).toBeGreaterThan(mediumP.mrgSvgHeight);
        expect(mediumP.mrgSvgHeight).toBeGreaterThan(longP.mrgSvgHeight);
        expect(shortP.mrgBarMaxPx).toBeGreaterThan(mediumP.mrgBarMaxPx);
        expect(mediumP.mrgBarMaxPx).toBeGreaterThan(longP.mrgBarMaxPx);
        expect(shortP.cardPadY).toBeGreaterThan(mediumP.cardPadY);
        expect(mediumP.cardPadY).toBeGreaterThan(longP.cardPadY);
        expect(shortP.stackGap).toBeGreaterThan(mediumP.stackGap);
        expect(mediumP.stackGap).toBeGreaterThan(longP.stackGap);

        // CPM row breathing room scales inversely with notes density
        expect(shortP.cpmRowPaddingY).toBeGreaterThan(longP.cpmRowPaddingY);
        expect(shortP.cpmFontSize).toBeGreaterThan(longP.cpmFontSize);

        // High CPM row count (>= 18) softly clamps MRG while preserving strict monotonicity
        const shortDense = computeStudioVerticalProportions({
          notes: shortNotes,
          cpmLeftRows: 20,
          cpmRightRows: 12,
          templateId,
        });
        const mediumDense = computeStudioVerticalProportions({
          notes: mediumNotes,
          cpmLeftRows: 20,
          cpmRightRows: 12,
          templateId,
        });
        const longDense = computeStudioVerticalProportions({
          notes: longNotes,
          cpmLeftRows: 20,
          cpmRightRows: 12,
          templateId,
        });

        expect(shortDense.mrgSvgHeight).toBeLessThan(shortP.mrgSvgHeight);
        expect(shortDense.mrgSvgHeight).toBeGreaterThan(
          mediumDense.mrgSvgHeight
        );
        expect(mediumDense.mrgSvgHeight).toBeGreaterThan(
          longDense.mrgSvgHeight
        );
        expect(shortDense.cpmRowPaddingY).toBeLessThan(shortP.cpmRowPaddingY);
      }
    });

    it('merges Kost (with t), Kos, Uang Kost, and Tunjangan Kost into Tunjangan Kos (N org) with zero subtotal drift', () => {
      // Case 1: Synestra — 4 Kost rows (500k each = Rp 2.000.000) + Gaji rows
      const synestraLayout = buildDetailedStudioCpmLayout({
        groups: [
          {
            id: 'synestra-tim',
            title: '1. Tim Internal & Tunjangan',
            items: [
              {
                id: 'e1',
                name: 'Ihsan · Gaji',
                amount: 3_500_000,
                isPaid: true,
              },
              {
                id: 'e2',
                name: 'Farid · Gaji',
                amount: 2_500_000,
                isPaid: true,
              },
              {
                id: 'e3',
                name: 'Ihsan · Kost',
                amount: 500_000,
                isPaid: true,
              },
              {
                id: 'e4',
                name: 'Farid · Kost',
                amount: 500_000,
                isPaid: true,
              },
              {
                id: 'e5',
                subGroup: 'Satria (Produksi)',
                name: 'Uang Kost',
                amount: 500_000,
                isPaid: true,
              },
              {
                id: 'e6',
                subGroup: 'Fahmi',
                name: 'Tunjangan Kost',
                amount: 500_000,
                isPaid: true,
              },
            ],
          },
        ],
        fxRate: 17000,
      });

      const synestraCat1 = synestraLayout.categories.find(
        (c) => c.key === 'tim_internal'
      )!;
      expect(synestraCat1.subtotalIdr).toBe(8_000_000);
      expect(
        synestraCat1.rows.map((r) => ({ label: r.label, amountIdr: r.amountIdr }))
      ).toEqual([
        { label: 'Ihsan · Gaji', amountIdr: 3_500_000 },
        { label: 'Farid · Gaji', amountIdr: 2_500_000 },
        { label: 'Tunjangan Kos (4 org)', amountIdr: 2_000_000 },
      ]);
      expect(synestraCat1.rows.reduce((s, r) => s + r.amountIdr, 0)).toBe(
        8_000_000
      );

      // Case 2: Imajiro — mixed "Michael · Kost" (500k) + "Salma · Tunjangan Kos" (500k) -> Tunjangan Kos (2 org) = Rp 1.000.000
      const imajiroRows = formatTimInternalCategoryRows([
        {
          id: 'v1',
          name: 'Michael · Gaji',
          amount: 3_000_000,
          isPaid: true,
        },
        {
          id: 'v2',
          name: 'Michael · Kost',
          amount: 500_000,
          isPaid: true,
        },
        {
          id: 'v3',
          subGroup: 'Salma (Admin)',
          name: 'Tunjangan Kos',
          amount: 500_000,
          isPaid: true,
        },
      ]);

      expect(
        imajiroRows.map((r) => ({ label: r.label, amountIdr: r.amountIdr }))
      ).toEqual([
        { label: 'Michael · Gaji', amountIdr: 3_000_000 },
        { label: 'Tunjangan Kos (2 org)', amountIdr: 1_000_000 },
      ]);
      expect(imajiroRows.reduce((s, r) => s + r.amountIdr, 0)).toBe(4_000_000);
    });
  });

  describe('TASK 7: Smart ESTIMASI PENDAPATAN Layout Helper (computeRevenueBlockLayout)', () => {
    it('returns 1 column with muted placeholder row when 0 non-zero revenue items exist', () => {
      const emptyRes = computeRevenueBlockLayout({
        revenueItems: [],
        notesTier: 'short',
        cpmMaxRows: 8,
        fxRate: 17000,
      });

      expect(emptyRes.columns).toBe(1);
      expect(emptyRes.isEmpty).toBe(true);
      expect(emptyRes.accountCount).toBe(0);
      expect(emptyRes.totalIdr).toBe(0);
      expect(emptyRes.totalUsd).toBe(0);
      expect(emptyRes.visualRowCount).toBe(1);
      expect(emptyRes.emptyLabel).toBe(
        'Belum ada estimasi pendapatan tercatat — Rp 0'
      );

      const zeroOnlyRes = computeRevenueBlockLayout({
        revenueItems: [
          { id: 'z1', name: 'Idle Akun', platform: 'VGen', usd: 0, idr: 0 },
          { id: 'z2', name: 'Draft Akun', platform: 'Fiverr', usd: -10, idr: 0 },
        ],
        notesTier: 'long',
        cpmMaxRows: 18,
      });

      expect(zeroOnlyRes.columns).toBe(1);
      expect(zeroOnlyRes.isEmpty).toBe(true);
      expect(zeroOnlyRes.totalIdr).toBe(0);
      expect(zeroOnlyRes.visualRowCount).toBe(1);
    });

    it('keeps 1–3 revenue accounts strictly single-column sorted descending by IDR', () => {
      const res = computeRevenueBlockLayout({
        revenueItems: [
          { id: 'a1', name: 'Synestra Ko-fi', platform: 'Ko-fi', usd: 250, idr: 4_250_000 },
          { id: 'a2', name: 'Synestra VGen', platform: 'VGen', usd: 1_200, idr: 20_400_000 },
          { id: 'a3', name: 'Synestra Web', platform: 'Website', usd: 600, idr: 10_200_000 },
        ],
        notesTier: 'long',
        cpmMaxRows: 20,
        fxRate: 17000,
      });

      expect(res.columns).toBe(1);
      expect(res.isEmpty).toBe(false);
      expect(res.accountCount).toBe(3);
      expect(res.visualRowCount).toBe(3);
      expect(res.rightItems).toHaveLength(0);
      expect(res.leftItems.map((r) => r.id)).toEqual(['a2', 'a3', 'a1']);
      expect(res.totalIdr).toBe(34_850_000);
      expect(res.totalUsd).toBe(2050);
    });

    it('keeps 4 accounts in 1 column when notes are short/medium and cpmMaxRows < 16', () => {
      const fourItems = [
        { id: '1', name: 'Acc 1', platform: 'VGen', usd: 400 },
        { id: '2', name: 'Acc 2', platform: 'Fiverr', usd: 300 },
        { id: '3', name: 'Acc 3', platform: 'Etsy', usd: 200 },
        { id: '4', name: 'Acc 4', platform: 'Ko-fi', usd: 100 },
      ];

      const shortRes = computeRevenueBlockLayout({
        revenueItems: fourItems,
        notesTier: 'short',
        cpmMaxRows: 10,
        fxRate: 17000,
      });
      expect(shortRes.columns).toBe(1);
      expect(shortRes.visualRowCount).toBe(4);
      expect(shortRes.totalIdr).toBe(17_000_000);

      const medBoundary = computeRevenueBlockLayout({
        revenueItems: fourItems,
        notesTier: 'medium',
        cpmMaxRows: 15,
        fxRate: 17000,
      });
      expect(medBoundary.columns).toBe(1);
      expect(medBoundary.visualRowCount).toBe(4);
    });

    it('switches 4 accounts to balanced 2 columns when notesTier is long OR cpmMaxRows >= 16', () => {
      const fourItems = [
        { id: '1', name: 'Acc 1', platform: 'VGen', idr: 10_000_000 },
        { id: '2', name: 'Acc 2', platform: 'Fiverr', idr: 8_000_000 },
        { id: '3', name: 'Acc 3', platform: 'Etsy', idr: 5_000_000 },
        { id: '4', name: 'Acc 4', platform: 'Ko-fi', idr: 2_000_000 },
      ];

      const longNotesRes = computeRevenueBlockLayout({
        revenueItems: fourItems,
        notesTier: 'long',
        cpmMaxRows: 9,
        fxRate: 17000,
      });
      expect(longNotesRes.columns).toBe(2);
      expect(longNotesRes.leftItems).toHaveLength(2);
      expect(longNotesRes.rightItems).toHaveLength(2);
      expect(longNotesRes.visualRowCount).toBe(2);
      expect(longNotesRes.totalIdr).toBe(25_000_000);

      const denseCpmRes = computeRevenueBlockLayout({
        revenueItems: fourItems,
        notesTier: 'short',
        cpmMaxRows: 16,
        fxRate: 17000,
      });
      expect(denseCpmRes.columns).toBe(2);
      expect(denseCpmRes.leftItems).toHaveLength(2);
      expect(denseCpmRes.rightItems).toHaveLength(2);
      expect(denseCpmRes.totalIdr).toBe(25_000_000);
    });

    it('auto-splits 5+ accounts into balanced 2 columns preserving 100% of items & exact total IDR', () => {
      const sevenItems = Array.from({ length: 7 }, (_, i) => ({
        id: `acc-${i + 1}`,
        name: `Studio Account ${i + 1}`,
        platform: i % 2 === 0 ? 'VGen' : 'Fiverr',
        usd: (i + 1) * 100,
        idr: (i + 1) * 1_700_000,
      }));

      const res = computeRevenueBlockLayout({
        revenueItems: sevenItems,
        notesTier: 'short',
        cpmMaxRows: 6,
        fxRate: 17000,
      });

      expect(res.columns).toBe(2);
      expect(res.accountCount).toBe(7);
      expect(res.leftItems).toHaveLength(4);
      expect(res.rightItems).toHaveLength(3);
      expect(res.visualRowCount).toBe(4);
      const combined = [...res.leftItems, ...res.rightItems];
      expect(combined).toHaveLength(7);
      expect(combined.reduce((s, r) => s + r.idr, 0)).toBe(res.totalIdr);
      expect(res.totalIdr).toBe(47_600_000);
    });

    it('adapts computeStudioVerticalProportions with revenueRowCount while keeping MRG monotonicity across all 6 templates', () => {
      const shortNotes = ['Singkat saja.'];
      const mediumNotes = [
        'Line A fokus market VGen dan peningkatan konversi katalog.',
        'Line B menjaga utilisasi artist dan QA mingguan.',
        'Line C tambah 1 pipeline baru bulan depan.',
        'Line D evaluasi harga paket premium studio.',
      ];
      const longNotes = [
        'Point 1: Ekspansi pipeline 2D/3D dengan target omzet naik 25% di kuartal berjalan.',
        'Point 2: Rekrutmen dan onboarding 2 talent baru untuk memangkas antrean revisi klien.',
        'Point 3: Standardisasi QA dan template showcase agar repeat-order meningkat.',
        'Point 4: Penyesuaian paket bundling marketplace untuk klien enterprise.',
        'Point 5: Audit kas dan dana tertahan mingguan oleh koordinator unit.',
        'Point 6: Negosiasi ulang vendor tools untuk menekan CPM tetap.',
      ];

      const templateIds: MonthlyDeckTemplateId[] = [
        'helios',
        'minimal',
        'boardroom',
        'editorial',
        'nordic',
        'ledger',
      ];

      for (const templateId of templateIds) {
        const baseline = computeStudioVerticalProportions({
          notes: shortNotes,
          cpmLeftRows: 10,
          cpmRightRows: 10,
          revenueRowCount: 0,
          templateId,
        });
        const withRevenue = computeStudioVerticalProportions({
          notes: shortNotes,
          cpmLeftRows: 10,
          cpmRightRows: 10,
          revenueRowCount: 4,
          templateId,
        });
        const medWithRev = computeStudioVerticalProportions({
          notes: mediumNotes,
          cpmLeftRows: 10,
          cpmRightRows: 10,
          revenueRowCount: 4,
          templateId,
        });
        const longWithRev = computeStudioVerticalProportions({
          notes: longNotes,
          cpmLeftRows: 10,
          cpmRightRows: 10,
          revenueRowCount: 4,
          templateId,
        });

        expect(baseline.pdfRevenueBlockHeightPt).toBe(0);
        expect(withRevenue.pdfRevenueBlockHeightPt).toBeGreaterThan(50);
        expect(withRevenue.pdfCpmRowHeightPt).toBeLessThanOrEqual(
          baseline.pdfCpmRowHeightPt
        );
        expect(withRevenue.mrgSvgHeight).toBeGreaterThan(
          medWithRev.mrgSvgHeight
        );
        expect(medWithRev.mrgSvgHeight).toBeGreaterThan(
          longWithRev.mrgSvgHeight
        );
      }
    });
  });

  describe('TASK 3: Official Historical MRG (Jul–Okt 2026) & Refined Studio Spacing/MRG Bounds', () => {
    it('resolves exact official Jul–Okt 2026 MRG numbers for all 4 Santer units with zero $0 historical bars', () => {
      const expected: Record<
        string,
        { jul: number; agu: number; sep: number; okt: number }
      > = {
        synestra: { jul: 4520, agu: 3124, sep: 2623, okt: 2203 },
        imajiro: { jul: 1281, agu: 2688, sep: 1678, okt: 2287 },
        clove: { jul: 2587, agu: 2678, sep: 3449, okt: 3286 },
        graviora: { jul: 1173, agu: 2973, sep: 2639, okt: 1870 },
      };

      const slugs = Object.keys(OFFICIAL_STUDIO_MRG_2026);
      expect(slugs).toHaveLength(4);

      let zeroHistoricalCount = 0;
      for (const [slug, exp] of Object.entries(expected)) {
        const official = resolveOfficialStudioMrg2026(slug);
        expect(official).toEqual(exp);
        if (
          !official ||
          official.jul <= 0 ||
          official.agu <= 0 ||
          official.sep <= 0 ||
          official.okt <= 0
        ) {
          zeroHistoricalCount += 1;
        }
      }
      expect(zeroHistoricalCount).toBe(0);
    });

    it('normalizes studio slug aliases across the 4 Santer units and display names', () => {
      expect(normalizeMrgStudioSlug('synestra')).toBe('synestra');
      expect(normalizeMrgStudioSlug('Synestra Studio')).toBe('synestra');
      expect(normalizeMrgStudioSlug('imajiro')).toBe('imajiro');
      expect(normalizeMrgStudioSlug('Imajiro Studio')).toBe('imajiro');
      expect(normalizeMrgStudioSlug('Clove Studio')).toBe('clove');
      expect(normalizeMrgStudioSlug('Project Graviora')).toBe('graviora');
      expect(normalizeMrgStudioSlug('clove')).toBe('clove');
      expect(resolveOfficialStudioMrg2026('Synestra Studio')?.okt).toBe(2203);
      expect(resolveOfficialStudioMrg2026('Imajiro Studio')?.okt).toBe(2287);
    });

    it('overrides missing/$0/outdated Jul–Okt snapshot values and appends active Nov 2026 bar for accurate MoM vs October', () => {
      const imajiroSeries = resolveStudioMrgSeries({
        studioSlug: 'imajiro',
        julUsd: 0,
        aguUsd: 0,
        sepUsd: 0,
        oktUsd: 212, // stale snapshot value must be overridden by official 2287
        activeMonth: 'November 2026',
        activeMonthUsd: 2744,
      });

      expect(imajiroSeries.julUsd).toBe(1281);
      expect(imajiroSeries.aguUsd).toBe(2688);
      expect(imajiroSeries.sepUsd).toBe(1678);
      expect(imajiroSeries.oktUsd).toBe(2287);
      expect(imajiroSeries.points).toHaveLength(5);
      expect(imajiroSeries.points[4]).toEqual({
        periodKey: '2026-11',
        label: 'Nov',
        monthKey: 'November 2026',
        val: 2744,
        active: true,
      });
      // % MoM vs October: round((2744 - 2287) / 2287 * 100) = +20%
      const momPct = Math.round(
        ((2744 - imajiroSeries.oktUsd) / imajiroSeries.oktUsd) * 100
      );
      expect(momPct).toBe(20);

      // Viewing Oktober 2026 keeps 4 bars with Okt highlighted
      const gravioraOct = resolveStudioMrgSeries({
        studioId: 'Project Graviora',
        julUsd: 0,
        aguUsd: 0,
        sepUsd: 0,
        oktUsd: 248,
        activeMonth: 'Oktober 2026',
        activeMonthUsd: 1870,
      });
      expect(gravioraOct.points).toHaveLength(4);
      expect(gravioraOct.oktUsd).toBe(1870);
      expect(gravioraOct.points[3].active).toBe(true);
    });

    it('enforces compact MRG height bounds and clean breathing-space tokens across all 6 templates', () => {
      const templateIds: MonthlyDeckTemplateId[] = [
        'helios',
        'minimal',
        'boardroom',
        'editorial',
        'nordic',
        'ledger',
      ];

      for (const templateId of templateIds) {
        const p = computeStudioVerticalProportions({
          notes: ['Catatan operasional ringkas bulan ini.'],
          cpmLeftRows: 8,
          cpmRightRows: 8,
          revenueRowCount: 3,
          templateId,
        });

        // Compact MRG bounds (PDF 72-96pt, HTML preview 74-98px)
        expect(p.mrgSvgHeight).toBeGreaterThanOrEqual(72);
        expect(p.mrgSvgHeight).toBeLessThanOrEqual(96);
        expect(p.mrgBarMaxPx).toBeGreaterThanOrEqual(74);
        expect(p.mrgBarMaxPx).toBeLessThanOrEqual(98);

        // Clean breathing space & Kas/Equity prominence & Revenue-to-CPM gap
        expect(p.slidePadHPt).toBeGreaterThanOrEqual(18);
        expect(p.columnGapPt).toBeGreaterThanOrEqual(10);
        expect(p.revenueToCpmGapPt).toBeGreaterThanOrEqual(10);
        expect(p.revenueToCpmGapPx).toBeGreaterThanOrEqual(10);
        expect(p.pdfKasEquityPadYPt).toBeGreaterThanOrEqual(10);
        expect(p.pdfStackGapPt).toBeGreaterThanOrEqual(10);
        expect(p.stackGap).toBeGreaterThanOrEqual(10);
      }
    });
  });

  describe('TASK 4: Live HR & Database Total Team Member Sync (users + studio_talents)', () => {
    it('combines active login users and active non-login studio_talents cleanly (e.g., 41 users + 16 talents = 57) with deduplication and feeds Overview scale summary', () => {
      const activeUsers = Array.from({ length: 41 }, (_, idx) => ({
        id: `usr-${idx + 1}`,
        email: `member${idx + 1}@santer.workspace`,
        full_name: `Active Member ${idx + 1}`,
        is_active: true,
        studio_ids: [idx % 2 === 0 ? 'imajiro' : 'synestra'],
      }));

      // Include inactive users & duplicate email/id that must NOT inflate count
      const membersPayload = [
        ...activeUsers,
        {
          id: 'usr-inactive-1',
          email: 'resigned@santer.workspace',
          full_name: 'Resigned Staff',
          is_active: false,
          studio_ids: ['imajiro'],
        },
        {
          id: 'usr-1', // duplicate ID
          email: 'member1@santer.workspace',
          full_name: 'Active Member 1',
          is_active: true,
          studio_ids: ['imajiro'],
        },
      ];

      const activeTalents = Array.from({ length: 16 }, (_, idx) => ({
        id: `tal-${idx + 1}`,
        studio_id: idx % 3 === 0 ? 'clove' : 'graviora',
        full_name: `Production Artist ${idx + 1}`,
        is_active: true,
      }));

      // Include inactive talent, duplicate talent ID, and overlap with an active login user in same studio
      const talentsPayload = [
        ...activeTalents,
        {
          id: 'tal-inactive-1',
          studio_id: 'graviora',
          full_name: 'Inactive Artist',
          is_active: false,
        },
        {
          id: 'tal-1', // duplicate talent ID
          studio_id: 'clove',
          full_name: 'Production Artist 1',
          is_active: true,
        },
        {
          id: 'tal-dup-user',
          studio_id: 'imajiro',
          full_name: 'Active Member 1', // overlaps usr-1 in imajiro -> deduplicated
          is_active: true,
        },
      ];

      const totalTeamMembers = computeLiveHrTotalTeamMembers({
        members: membersPayload,
        talents: talentsPayload,
      });

      expect(totalTeamMembers).toBe(57);

      const scale = computeOverviewScaleSummary({
        units: [
          ...Array.from({ length: 11 }, () => ({ unitType: 'studio' })),
          { unitType: 'project' },
        ],
        totalKasEkuitasIdr: 250_000_000,
        totalCpmIdr: 50_000_000,
        totalTeamMembers,
      });

      expect(scale.totalTeamMembers).toBe(57);
      expect(scale.splitBadgeLabel).toBe('11 Studio · 1 Project');
      expect(scale.avgMembersPerUnit).toBe(4.8);
      expect(scale.teamDistributionLabel).toBe(
        'Rata-rata 4.8 org/unit · 12 unit aktif'
      );
    });
  });

  describe('TASK 5: True Rolling 5-Month MRG Window & Multi-Month Supabase Aggregation', () => {
    it('computes exact rolling 5-month period keys and short Indonesian labels for 2026-11, 2026-12, and cross-year 2027-01', () => {
      const novKeys = getRollingFiveMonthKeys('2026-11');
      expect(novKeys).toEqual([
        '2026-07',
        '2026-08',
        '2026-09',
        '2026-10',
        '2026-11',
      ]);
      expect(novKeys.map(periodKeyToShortLabel)).toEqual([
        'Jul',
        'Agu',
        'Sep',
        'Okt',
        'Nov',
      ]);

      const decKeys = getRollingFiveMonthKeys('2026-12');
      expect(decKeys).toEqual([
        '2026-08',
        '2026-09',
        '2026-10',
        '2026-11',
        '2026-12',
      ]);
      expect(decKeys.map(periodKeyToShortLabel)).toEqual([
        'Agu',
        'Sep',
        'Okt',
        'Nov',
        'Des',
      ]);

      const jan2027Keys = getRollingFiveMonthKeys('2027-01');
      expect(jan2027Keys).toEqual([
        '2026-09',
        '2026-10',
        '2026-11',
        '2026-12',
        '2027-01',
      ]);
      expect(jan2027Keys.map(periodKeyToShortLabel)).toEqual([
        'Sep',
        'Okt',
        'Nov',
        'Des',
        'Jan',
      ]);
    });

    it('drops Jul in Desember 2026, populates Nov with live Supabase November revenue, keeps Des in slot 5, and computes MoM strictly as Des vs Nov', () => {
      const aggregated = aggregateRollingRevenueFromSupabaseRows({
        weeklyReports: [
          // Live November 2026 weekly reports for synestra (alias -> synestra)
          {
            period_key: '2026-11',
            studio_id: 'Synestra Studio',
            week_1_usd: 1200,
            week_2_usd: 1500,
            week_3_usd: 1300,
            week_4_usd: 1000,
          },
          // Live December 2026 partial revenue
          {
            period_key: '2026-12',
            studio_id: 'synestra',
            week_1_usd: 2500,
            week_2_usd: 3500,
            week_3_usd: 0,
            week_4_usd: 0,
          },
        ],
        monthlySnapshots: [
          // Frozen snapshot for November on clove (used when weekly_reports absent)
          {
            period_key: '2026-11',
            studio_id: 'clove',
            snapshot_data: {
              accounts: [
                { w1: 800, w2: 900, w3: 700, w4: 600 },
              ],
            },
          },
        ],
      });

      expect(aggregated['2026-11']?.synestra).toBe(5000);
      expect(aggregated['2026-12']?.synestra).toBe(6000);
      expect(aggregated['2026-11']?.clove).toBe(3000);

      const decSeries = buildStudioRollingMrgSeries({
        studioSlug: 'Synestra Studio',
        activePeriodKey: '2026-12',
        activeMonthUsd: 6000,
        liveRevenueByPeriodAndStudio: aggregated,
      });

      expect(decSeries.periodKeys).toEqual([
        '2026-08',
        '2026-09',
        '2026-10',
        '2026-11',
        '2026-12',
      ]);
      expect(decSeries.points.map((p) => p.label)).toEqual([
        'Agu',
        'Sep',
        'Okt',
        'Nov',
        'Des',
      ]);
      // Aug–Oct fall back to OFFICIAL_STUDIO_MRG_2026.synestra; Nov & Des use live data
      expect(decSeries.points.map((p) => p.val)).toEqual([
        3124,
        2623,
        2203,
        5000,
        6000,
      ]);
      expect(decSeries.points[4].active).toBe(true);
      expect(decSeries.points[3].active).toBe(false);
      // MoM compares Des ($6,000) vs Nov ($5,000) = +20% MoM
      expect(decSeries.momDelta).toMatchObject({
        label: '+20% MoM',
        positive: true,
        pct: 20,
        prevPeriodKey: '2026-11',
        prevLabel: 'Nov',
        prevUsd: 5000,
        currentUsd: 6000,
      });

      // For 2026-11 and later with missing live data, NEVER fall back to Jul–Okt seeds (must be $0)
      const jan2027Empty = buildStudioRollingMrgSeries({
        studioSlug: 'clove',
        activePeriodKey: '2027-01',
        activeMonthUsd: 0,
        liveRevenueByPeriodAndStudio: aggregated,
      });
      expect(jan2027Empty.points.map((p) => p.label)).toEqual([
        'Sep',
        'Okt',
        'Nov',
        'Des',
        'Jan',
      ]);
      // Sep/Okt from official baseline, Nov from snapshot ($3,000), Des & Jan cleanly $0
      expect(jan2027Empty.points.map((p) => p.val)).toEqual([
        3449,
        3286,
        3000,
        0,
        0,
      ]);
      expect(jan2027Empty.momDelta).toBeNull();
    });
  });

  describe('TASK 6: Silky-Smooth Radial Glow PNG Generator (Cover & Terima Kasih Closing)', () => {
    it('generates a valid 200x200 RGBA PNG data URI with authentic signature, dimensions, and memoized caching', () => {
      const uri = buildSmoothRadialGlowPngDataUri('#7E5A79');
      expect(uri.startsWith('data:image/png;base64,')).toBe(true);

      // Cached instance returns identical string
      expect(buildSmoothRadialGlowPngDataUri('7e5a79')).toBe(uri);

      const base64 = uri.slice('data:image/png;base64,'.length);
      const buf = Buffer.from(base64, 'base64');

      // Authentic PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
      expect(Array.from(buf.subarray(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);

      // IHDR chunk at offset 12..28: width = 200, height = 200, bitDepth = 8, colorType = 6 (RGBA)
      expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect(buf.readUInt32BE(16)).toBe(200);
      expect(buf.readUInt32BE(20)).toBe(200);
      expect(buf[24]).toBe(8);
      expect(buf[25]).toBe(6);

      // Trailing IEND chunk present
      expect(buf.subarray(buf.length - 8, buf.length - 4).toString('ascii')).toBe(
        'IEND'
      );
    });
  });

  describe('TASK 7: Pre-Launch Official MRG Precedence (Jul–Okt) + Full Weekly Report Deck Mode (W1–W4)', () => {
    it('resolves exact official Jul–Okt 2026 MRG for all 4 Santer units even when store/DB contains non-zero stale pre-merge seeds, while 2026-11 and 2026-12 strictly use live revenue', () => {
      // Simulate contaminated pre-merge seed values in 2026-07..2026-10 + real live 2026-11 & 2026-12
      const contaminatedLiveMap: Record<string, Record<string, number>> = {
        '2026-07': {
          synestra: 306.75,
          clove: 1940.2,
          imajiro: 111,
          graviora: 99,
        },
        '2026-08': {
          synestra: 306.75,
          clove: 1940.2,
          imajiro: 150,
          graviora: 120,
        },
        '2026-09': {
          synestra: 306.75,
          clove: 1940.2,
          imajiro: 180,
          graviora: 140,
        },
        '2026-10': {
          synestra: 306.75,
          clove: 1940.2,
          imajiro: 212,
          graviora: 248,
        },
        '2026-11': {
          synestra: 2450,
          clove: 5120,
          imajiro: 2744,
          graviora: 2150,
        },
        '2026-12': {
          synestra: 1200,
          clove: 3400,
          imajiro: 980,
          graviora: 0,
        },
      };

      // Every single one of the 4 Santer units must return exact official Jul–Okt values
      for (const [slug, official] of Object.entries(OFFICIAL_STUDIO_MRG_2026)) {
        const novSeries = buildStudioRollingMrgSeries({
          studioSlug: slug,
          activePeriodKey: '2026-11',
          activeMonthUsd: contaminatedLiveMap['2026-11']?.[slug] ?? 1000,
          liveRevenueByPeriodAndStudio: contaminatedLiveMap,
        });

        expect(novSeries.points.slice(0, 4).map((p) => p.val)).toEqual([
          official.jul,
          official.agu,
          official.sep,
          official.okt,
        ]);
        // Slot 5 (2026-11) MUST use live revenue (zero static override)
        expect(novSeries.points[4].val).toBe(
          contaminatedLiveMap['2026-11']?.[slug] ?? 1000
        );
      }

      // Check December 2026 specifically on aliases (`Synestra Studio`, `clove`, `graviora`)
      const synestraDec = buildStudioRollingMrgSeries({
        studioSlug: 'Synestra Studio',
        activePeriodKey: '2026-12',
        activeMonthUsd: 1200,
        liveRevenueByPeriodAndStudio: contaminatedLiveMap,
      });
      expect(synestraDec.points.map((p) => [p.label, p.val])).toEqual([
        ['Agu', 3124],
        ['Sep', 2623],
        ['Okt', 2203],
        ['Nov', 2450],
        ['Des', 1200],
      ]);

      const gravioraDec = buildStudioRollingMrgSeries({
        studioSlug: 'graviora',
        activePeriodKey: '2026-12',
        activeMonthUsd: 0,
        liveRevenueByPeriodAndStudio: contaminatedLiveMap,
      });
      expect(gravioraDec.points.map((p) => [p.label, p.val])).toEqual([
        ['Agu', 2973],
        ['Sep', 2639],
        ['Okt', 1870],
        ['Nov', 2150],
        ['Des', 0],
      ]);
    });

    it('computes Weekly Report W1..W4 totals, % WoW (including W1 vs prev month W4), Week <N> market breakdown, weekly notes fallback, and dynamic PDF filenames', () => {
      expect(REPORT_DECK_CADENCE_STORAGE_KEY).toBe('sw_report_deck_cadence');
      expect(resolveReportDeckCadence('weekly')).toBe('weekly');
      expect(resolveReportDeckCadence('monthly')).toBe('monthly');
      expect(resolveReportDeckCadence(null)).toBe('monthly');

      // WIB week mapping: day 1-7 -> W1, 8-14 -> W2, 15-21 -> W3, 22-31 -> W4
      expect(
        resolveDefaultWibWeekForPeriod('2026-12', new Date('2026-12-01T05:00:00Z'))
      ).toBe(1);
      expect(
        resolveDefaultWibWeekForPeriod('2026-12', new Date('2026-12-10T05:00:00Z'))
      ).toBe(2);
      expect(
        resolveDefaultWibWeekForPeriod('2026-12', new Date('2026-12-18T05:00:00Z'))
      ).toBe(3);
      expect(
        resolveDefaultWibWeekForPeriod('2026-12', new Date('2026-12-28T05:00:00Z'))
      ).toBe(4);

      expect(getWeekUsdFromValues({ w1: 100, w2: 200, w3: 300, w4: 400 }, 3)).toBe(
        300
      );

      // W3 vs W2 % WoW
      const w3Series = buildStudioWeeklySeries({
        w1Usd: 800,
        w2Usd: 1000,
        w3Usd: 1250,
        w4Usd: 0,
        selectedWeek: 3,
      });
      expect(w3Series.activeWeekUsd).toBe(1250);
      expect(w3Series.points.map((p) => [p.label, p.val, p.active])).toEqual([
        ['W1', 800, false],
        ['W2', 1000, false],
        ['W3', 1250, true],
        ['W4', 0, false],
      ]);
      expect(w3Series.wowDelta).toMatchObject({
        label: '+25% WoW',
        positive: true,
        pct: 25,
        prevLabel: 'W2',
      });

      // W1 vs previous month's W4 % WoW
      const prevW4Map = aggregatePrevMonthW4FromWeeklyRows([
        {
          period_key: '2026-11',
          studio_id: 'Synestra Studio',
          week_1_usd: 900,
          week_2_usd: 1100,
          week_3_usd: 1200,
          week_4_usd: 1000,
        },
      ]);
      expect(prevW4Map['2026-11']?.synestra).toBe(1000);

      const w1Series = buildStudioWeeklySeries({
        w1Usd: 850,
        w2Usd: 0,
        w3Usd: 0,
        w4Usd: 0,
        selectedWeek: 1,
        prevMonthW4Usd: prevW4Map['2026-11']?.synestra,
      });
      expect(w1Series.wowDelta).toMatchObject({
        label: '-15% WoW',
        positive: false,
        pct: -15,
        prevLabel: 'W4 (Bln Lalu)',
      });

      // Week 2 Market Breakdown strictly sums Week 2 account values
      const units = [
        {
          weeklyAccounts: [
            { id: 'a1', name: 'Pipi', platform: 'VGen', w1: 400, w2: 600, w3: 0, w4: 0 },
            { id: 'a2', name: 'Ren', platform: 'Fiverr', w1: 200, w2: 200, w3: 0, w4: 0 },
          ],
        },
        {
          weeklyAccounts: [
            { id: 'a3', name: 'Mikeru', platform: 'VGen', w1: 300, w2: 200, w3: 0, w4: 0 },
          ],
        },
      ];
      const w2Markets = computeWeeklyMarketBreakdown({
        units,
        selectedWeek: 2,
      });
      expect(w2Markets).toEqual([
        { market: 'VGen', usd: 800, pct: 80, accountCount: 2 },
        { market: 'Fiverr', usd: 200, pct: 20, accountCount: 1 },
      ]);

      // Weekly revenue streams per studio account
      const w2Streams = buildWeeklyRevenueStreamsForStudio({
        weeklyAccounts: units[0].weeklyAccounts,
        selectedWeek: 2,
        fxRate: 17000,
      });
      expect(w2Streams).toEqual([
        { id: 'a1', name: 'Pipi', platform: 'VGen', usd: 600, idr: 10_200_000 },
        { id: 'a2', name: 'Ren', platform: 'Fiverr', usd: 200, idr: 3_400_000 },
      ]);

      // Weekly notes prefer live weekly notes, falling back cleanly to monthly notes
      expect(
        resolveWeeklyStudioNotes({
          weeklyNotes: ['Fokus delivery batch W2'],
          fallbackMonthlyNotes: ['Catatan bulanan'],
        })
      ).toEqual(['Fokus delivery batch W2']);
      expect(
        resolveWeeklyStudioNotes({
          weeklyNotes: ['   '],
          fallbackMonthlyNotes: ['Catatan bulanan'],
        })
      ).toEqual(['Catatan bulanan']);

      // Filenames for Monthly vs Weekly
      expect(
        formatDeckPdfFilename({
          cadence: 'monthly',
          activeMonth: 'Desember 2026',
          selectedWeek: 1,
          templateId: 'helios',
          fontMode: 'auto',
        })
      ).toBe('Santher_Monthly_Report_Desember_2026.pdf');
      expect(
        formatDeckPdfFilename({
          cadence: 'weekly',
          activeMonth: 'Desember 2026',
          selectedWeek: 1,
          templateId: 'helios',
          fontMode: 'auto',
        })
      ).toBe('Santher_Weekly_Report_Desember_2026_W1.pdf');
    });
  });
});
