import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = () => null;
  return {
    Circle: passthrough,
    Document: passthrough,
    Font: {
      register: vi.fn(),
      registerHyphenationCallback: vi.fn(),
    },
    Image: passthrough,
    Line: passthrough,
    Page: passthrough,
    Path: passthrough,
    Rect: passthrough,
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
    },
    Svg: passthrough,
    Text: passthrough,
    View: passthrough,
    pdf: vi.fn(() => ({
      toBlob: async () => new Blob(),
    })),
  };
});

vi.mock('react-dom/client', () => ({
  createRoot: vi.fn(() => ({
    render: vi.fn(),
    unmount: vi.fn(),
  })),
}));

import {
  capFFCategoryCardsForPdf,
  capFFCoordinatorNotesForPdf,
  capFFDonutSlicesForPdf,
  capFFRankedItemsForPdf,
  PDF_FF_MAX_CARD_ITEMS,
  PDF_FF_MAX_CATEGORY_CARDS,
  PDF_FF_MAX_COORDINATOR_NOTES,
  PDF_FF_MAX_DONUT_SLICES,
  PDF_FF_MAX_NOTE_CHARS,
  PDF_FF_MAX_REVENUE_ROWS,
} from '@/components/reports/ff-visual-export';
import {
  capEquityDonutSlicesForPdf,
  capEquityRankedBalancesForPdf,
  PDF_EQUITY_MAX_DONUT_SLICES,
  PDF_EQUITY_MAX_RANKED_ROWS,
} from '@/components/reports/equity-visual-export';
import {
  capDailyProportionSegmentsForPdf,
  capDailyRankedItemsForPdf,
  PDF_DAILY_MAX_RAIL_SEGMENTS,
  PDF_DAILY_MAX_RANKED_ROWS,
} from '@/components/reports/daily-visual-export';
import type {
  DonutSliceDatum,
  FFCategorySummaryCardDatum,
  ProportionSegmentDatum,
  RankedBarDatum,
} from '@/lib/visual-export-data';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractPageOpenTags(src: string): string[] {
  const tags: string[] = [];
  let cursor = 0;
  while (true) {
    const start = src.indexOf('<Page', cursor);
    if (start < 0) break;
    const nextChar = src[start + 5];
    if (nextChar && !/[\s>]/.test(nextChar)) {
      cursor = start + 5;
      continue;
    }
    let braceDepth = 0;
    let inString: '"' | "'" | '`' | null = null;
    let escaped = false;
    let end = start + 5;
    while (end < src.length) {
      const ch = src[end]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === inString) {
          inString = null;
        }
      } else {
        if (ch === '"' || ch === "'" || ch === '`') {
          inString = ch;
        } else if (ch === '{') {
          braceDepth += 1;
        } else if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
        } else if (ch === '>' && braceDepth === 0) {
          end += 1;
          break;
        }
      }
      end += 1;
    }
    tags.push(src.slice(start, end));
    cursor = end;
  }
  return tags;
}

describe('Batch 9 — Anti-Ghost-Page Visual PDFs & SQL Hardening', () => {
  describe('Sedang #11: Every <Page> on 3 secondary visual PDFs enforces wrap={false} & overflow: hidden', () => {
    it('enforces wrap={false} and overflow: hidden on all <Page> elements in ff, equity, and daily PDFs', () => {
      const files: Array<{ path: string; expectedPages: number }> = [
        { path: 'components/reports/ff-visual-export.tsx', expectedPages: 2 },
        { path: 'components/reports/equity-visual-export.tsx', expectedPages: 1 },
        { path: 'components/reports/daily-visual-export.tsx', expectedPages: 1 },
      ];

      for (const file of files) {
        const src = readProjectFile(file.path);
        const pageTags = extractPageOpenTags(src);
        expect(pageTags.length).toBe(file.expectedPages);
        for (const tag of pageTags) {
          expect(tag).toContain('wrap={false}');
          expect(tag).toContain("overflow: 'hidden'");
        }
      }
    });

    it('keeps the 3 main PDF decks protected and untouched on <Page> overflow guards', () => {
      for (const mainPath of [
        'components/reports/monthly-report-pdf.tsx',
        'components/reports/studio-weekly-report-pdf.tsx',
        'components/reports/studio-monthly-report-pdf.tsx',
      ]) {
        const src = readProjectFile(mainPath);
        const pageTags = extractPageOpenTags(src);
        expect(pageTags.length).toBeGreaterThanOrEqual(1);
        for (const tag of pageTags) {
          expect(tag).toContain('wrap={false}');
        }
      }
    });
  });

  describe('Sedang #11: Stress capping & "+N lainnya" overflow indicators', () => {
    it('caps FF coordinator notes to 2 items <= 100 chars and reports overflow count', () => {
      const stressNotes = Array.from({ length: 10 }, (_, idx) =>
        `Catatan ke-${idx + 1}: `.concat('evaluasi operasional studio sangat panjang '.repeat(5))
      );

      const { visibleNotes, overflowCount } =
        capFFCoordinatorNotesForPdf(stressNotes);

      expect(visibleNotes).toHaveLength(PDF_FF_MAX_COORDINATOR_NOTES);
      expect(overflowCount).toBe(8);
      for (const note of visibleNotes) {
        expect(note.length).toBeLessThanOrEqual(PDF_FF_MAX_NOTE_CHARS);
        expect(note.endsWith('…')).toBe(true);
      }
    });

    it('caps FF category cards to 6 cards and 3 items per card with overflow count', () => {
      const stressCards: FFCategorySummaryCardDatum[] = Array.from(
        { length: 10 },
        (_, catIdx) => ({
          category: 'Tim Internal',
          totalIdr: (10 - catIdx) * 1_000_000,
          paidIdr: 500_000,
          unpaidIdr: (10 - catIdx) * 1_000_000 - 500_000,
          sharePct: 10,
          paidPct: 50,
          itemCount: 8,
          paidCount: 4,
          color: '#7E5A79',
          topItems: Array.from({ length: 8 }, (__, itemIdx) => ({
            label: `Pos Pengeluaran ${catIdx + 1}-${itemIdx + 1}`,
            amountIdr: 100_000 * (8 - itemIdx),
            isPaid: itemIdx % 2 === 0,
          })),
        })
      );

      const { visibleCards, overflowCardsCount } =
        capFFCategoryCardsForPdf(stressCards);

      expect(visibleCards).toHaveLength(PDF_FF_MAX_CATEGORY_CARDS);
      expect(overflowCardsCount).toBe(4);
      for (const card of visibleCards) {
        expect(card.visibleTopItems).toHaveLength(PDF_FF_MAX_CARD_ITEMS);
        expect(card.overflowItemsCount).toBe(5);
      }
    });

    it('caps FF ranked revenue rows & donut slices while preserving exact totals', () => {
      const stressRanked: RankedBarDatum[] = Array.from(
        { length: 12 },
        (_, idx) => ({
          label: `Akun ${idx + 1}`,
          valueUsd: 1_000_000 * (12 - idx),
          sharePct: 8,
        })
      );
      const cappedRanked = capFFRankedItemsForPdf(stressRanked);
      expect(cappedRanked).toHaveLength(PDF_FF_MAX_REVENUE_ROWS);
      expect(cappedRanked[PDF_FF_MAX_REVENUE_ROWS - 1]?.label).toBe('+9 lainnya');
      expect(cappedRanked[PDF_FF_MAX_REVENUE_ROWS - 1]?.isOthersAggregate).toBe(
        true
      );
      const originalRankedSum = stressRanked.reduce((s, r) => s + r.valueUsd, 0);
      const cappedRankedSum = cappedRanked.reduce((s, r) => s + r.valueUsd, 0);
      expect(cappedRankedSum).toBe(originalRankedSum);

      const stressSlices: DonutSliceDatum[] = Array.from(
        { length: 9 },
        (_, idx) => ({
          label: `Kategori Sangat Panjang Nomor ${idx + 1}`,
          valueUsd: 500_000 * (9 - idx),
          sharePct: 11,
          color: '#7E5A79',
        })
      );
      const cappedSlices = capFFDonutSlicesForPdf(stressSlices);
      expect(cappedSlices).toHaveLength(PDF_FF_MAX_DONUT_SLICES);
      expect(cappedSlices[PDF_FF_MAX_DONUT_SLICES - 1]?.label).toBe('+4 lainnya');
      const originalSliceSum = stressSlices.reduce((s, r) => s + r.valueUsd, 0);
      const cappedSliceSum = cappedSlices.reduce((s, r) => s + r.valueUsd, 0);
      expect(cappedSliceSum).toBe(originalSliceSum);
    });

    it('caps Equity donut slices & ranked balances with "+N lainnya" preserving exact IDR sums', () => {
      const stressAssets: DonutSliceDatum[] = Array.from(
        { length: 12 },
        (_, idx) => ({
          label: `Bank / Wallet ${idx + 1}`,
          valueUsd: 2_000_000 * (12 - idx),
          sharePct: 8,
          color: '#3B82F6',
        })
      );
      const cappedAssets = capEquityDonutSlicesForPdf(stressAssets);
      expect(cappedAssets).toHaveLength(PDF_EQUITY_MAX_DONUT_SLICES);
      expect(cappedAssets[PDF_EQUITY_MAX_DONUT_SLICES - 1]?.label).toBe(
        '+7 lainnya'
      );
      expect(cappedAssets.reduce((s, x) => s + x.valueUsd, 0)).toBe(
        stressAssets.reduce((s, x) => s + x.valueUsd, 0)
      );

      const stressBalances: RankedBarDatum[] = Array.from(
        { length: 15 },
        (_, idx) => ({
          label: `Pos Saldo ${idx + 1}`,
          valueUsd: 1_500_000 * (15 - idx),
          sharePct: 6,
        })
      );
      const cappedBalances = capEquityRankedBalancesForPdf(stressBalances);
      expect(cappedBalances).toHaveLength(PDF_EQUITY_MAX_RANKED_ROWS);
      expect(cappedBalances[PDF_EQUITY_MAX_RANKED_ROWS - 1]?.label).toBe(
        '+11 lainnya'
      );
      expect(
        cappedBalances[PDF_EQUITY_MAX_RANKED_ROWS - 1]?.isOthersAggregate
      ).toBe(true);
      expect(cappedBalances.reduce((s, x) => s + x.valueUsd, 0)).toBe(
        stressBalances.reduce((s, x) => s + x.valueUsd, 0)
      );
    });

    it('caps Daily ranked items & payment rail segments with "+N lainnya" preserving exact USD sums', () => {
      const stressAccounts: RankedBarDatum[] = Array.from(
        { length: 10 },
        (_, idx) => ({
          label: `Storefront ${idx + 1}`,
          valueUsd: 100 * (10 - idx),
          sharePct: 10,
        })
      );
      const cappedRanked = capDailyRankedItemsForPdf(stressAccounts);
      expect(cappedRanked).toHaveLength(PDF_DAILY_MAX_RANKED_ROWS);
      expect(cappedRanked[PDF_DAILY_MAX_RANKED_ROWS - 1]?.label).toBe(
        '+7 lainnya'
      );
      expect(
        cappedRanked[PDF_DAILY_MAX_RANKED_ROWS - 1]?.isOthersAggregate
      ).toBe(true);
      expect(cappedRanked.reduce((s, x) => s + x.valueUsd, 0)).toBe(
        stressAccounts.reduce((s, x) => s + x.valueUsd, 0)
      );

      const stressRails: ProportionSegmentDatum[] = Array.from(
        { length: 8 },
        (_, idx) => ({
          label: `Market Rail ${idx + 1}`,
          value: 50 * (8 - idx),
          displayValue: `$${50 * (8 - idx)}`,
          color: '#7E5A79',
          pct: 12,
        })
      );
      const cappedRails = capDailyProportionSegmentsForPdf(stressRails);
      expect(cappedRails).toHaveLength(PDF_DAILY_MAX_RAIL_SEGMENTS);
      expect(cappedRails[PDF_DAILY_MAX_RAIL_SEGMENTS - 1]?.label).toBe(
        '+5 lainnya'
      );
      expect(cappedRails.reduce((s, x) => s + x.value, 0)).toBe(
        stressRails.reduce((s, x) => s + x.value, 0)
      );
    });
  });

  describe('SQL Hardening Migration (Kritis #12 & Sedang #12)', () => {
    it('safely deduplicates weekly_reports before creating partial unique index', () => {
      const sql = readProjectFile(
        'supabase/migrations/001_santer_schema.sql'
      );

      const dedupePos = sql.indexOf('ROW_NUMBER() OVER');
      const deletePos = sql.indexOf('DELETE FROM public.weekly_reports');
      const indexPos = sql.indexOf(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_reports_period_studio_account'
      );

      expect(dedupePos).toBeGreaterThan(-1);
      expect(deletePos).toBeGreaterThan(dedupePos);
      expect(indexPos).toBeGreaterThan(deletePos);

      expect(sql).toMatch(
        /PARTITION BY\s+period_key,\s*studio_id,\s*account_id/i
      );
      expect(sql).toMatch(/ORDER BY\s+updated_at DESC/i);
      expect(sql).toMatch(
        /ON public\.weekly_reports\s*\(period_key,\s*studio_id,\s*account_id\)\s*WHERE account_id IS NOT NULL/i
      );
    });

    it('re-asserts is_my_account_active() and enforces session_revoked_at across all 6 policies on newer tables', () => {
      const sql = readProjectFile(
        'supabase/migrations/001_santer_schema.sql'
      );

      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.is_my_account_active()');
      expect(sql).toContain('u.session_revoked_at');
      expect(sql).toContain("auth.jwt() ->> 'iat'");

      const expectedPolicies = [
        { name: '"studio_talents_select_scoped"', table: 'public.studio_talents' },
        { name: '"studio_talents_write_tier1_3"', table: 'public.studio_talents' },
        { name: '"studio_freelancers_select_scoped"', table: 'public.studio_freelancers' },
        { name: '"studio_freelancers_write_scoped"', table: 'public.studio_freelancers' },
        { name: 'studio_payroll_databases_select_policy', table: 'public.studio_payroll_databases' },
        { name: 'studio_payroll_databases_write_policy', table: 'public.studio_payroll_databases' },
      ];

      for (const pol of expectedPolicies) {
        const dropToken = `DROP POLICY IF EXISTS ${pol.name}`;
        const createToken = `CREATE POLICY ${pol.name}`;
        const dropIdx = sql.indexOf(dropToken);
        const createIdx = sql.indexOf(createToken);
        expect(dropIdx).toBeGreaterThan(-1);
        expect(createIdx).toBeGreaterThan(dropIdx);

        const nextCreateIdx = sql.indexOf('CREATE POLICY ', createIdx + 10);
        const policyBody =
          nextCreateIdx > -1
            ? sql.slice(createIdx, nextCreateIdx)
            : sql.slice(createIdx);
        expect(policyBody).toContain(pol.table);
        expect(policyBody).toContain('TO authenticated');
        expect(policyBody).toContain('public.is_my_account_active()');
        expect(policyBody).toContain('session_revoked_at');
      }

      // Idempotency invariant: every CREATE POLICY in this migration is paired with DROP POLICY IF EXISTS
      const createPolicyCount = (sql.match(/CREATE POLICY\s+/g) ?? []).length;
      const dropPolicyCount = (sql.match(/DROP POLICY IF EXISTS\s+/g) ?? []).length;
      expect(createPolicyCount).toBeGreaterThanOrEqual(6);
      expect(dropPolicyCount).toBe(createPolicyCount);
    });
  });
});
