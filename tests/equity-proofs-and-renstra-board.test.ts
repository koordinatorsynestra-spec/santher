import { describe, expect, it } from 'vitest';
import {
  extractProofStoragePath,
  isStorageProofObjectPath,
  isValidEquityProofRef,
  normalizeEquityProofShots,
  toCanonicalProofStorageStudioId,
} from '@/lib/equity-proof-utils';
import {
  addRenstraPillar,
  decodeRenstraBoardColumns,
  deleteRenstraPillar,
  encodeRenstraBoardColumns,
  isRenstraBoardDbRow,
  renameRenstraPillar,
  reorderRenstraPillars,
  RENSTRA_BOARD_ROW_STATUS,
  RENSTRA_BOARD_ROW_TITLE,
  type RenstraBoardColumn,
} from '@/lib/renstra-board-utils';
import { liveDbRowBuilders } from '@/lib/supabase/live-sync';
import { buildDailyVisualExportData } from '@/lib/visual-export-data';

describe('FIX 1: Equity Multi-Proof Normalization (proof_urls + proof_url fallback + canonical storage folder)', () => {
  it('maps Santer unit display names and slugs cleanly for Storage RLS parity', () => {
    expect(toCanonicalProofStorageStudioId('synestra')).toBe('synestra');
    expect(toCanonicalProofStorageStudioId('Synestra')).toBe('synestra');
    expect(toCanonicalProofStorageStudioId('Imajiro')).toBe('imajiro');
    expect(toCanonicalProofStorageStudioId('Clove')).toBe('clove');
    expect(toCanonicalProofStorageStudioId('Graviora')).toBe('graviora');
  });

  it('retains raw Storage paths and signed URLs in normalizeEquityProofShots (never dropping to 0 File on sign timeout)', () => {
    const rawPath = 'synestra/2026-11/1795841909506-0cabcf43-5782-4f6a-972b-6b2fa6d3d3e8.webp';
    expect(isStorageProofObjectPath(rawPath)).toBe(true);
    expect(isValidEquityProofRef(rawPath)).toBe(true);
    expect(isValidEquityProofRef('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isValidEquityProofRef('blob:https://workspace.santer.local/abc-123')).toBe(true);

    // Case 1: proof_urls contains raw Storage object path (when signProofPaths timed out)
    const fromRawPath = normalizeEquityProofShots([{ url: rawPath, caption: 'Bank Jago' }], null);
    expect(fromRawPath).toHaveLength(1);
    expect(fromRawPath[0]?.url).toBe(rawPath);
    expect(fromRawPath[0]?.path).toBe(rawPath);
    expect(fromRawPath[0]?.caption).toBe('Bank Jago');

    // Case 2: legacy proof_url fallback when proof_urls is empty []
    const fromLegacy = normalizeEquityProofShots([], rawPath);
    expect(fromLegacy).toHaveLength(1);
    expect(fromLegacy[0]?.url).toBe(rawPath);
    expect(fromLegacy[0]?.path).toBe(rawPath);

    // Case 3: extracts canonical path from Supabase signed URL and deduplicates
    const signedUrl = `https://afbyltpiguydfnyitlno.supabase.co/storage/v1/object/sign/proofs/${rawPath}?token=abc123`;
    expect(extractProofStoragePath(signedUrl)).toBe(rawPath);
    const deduped = normalizeEquityProofShots(
      [
        { url: signedUrl, caption: 'Signed Copy' },
        { url: rawPath, caption: 'Duplicate Raw' },
      ],
      rawPath
    );
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.url).toBe(signedUrl);
    expect(deduped[0]?.path).toBe(rawPath);
  });

  it('persists canonical storage path in both proof_urls and legacy proof_url via liveDbRowBuilders.buildEquityRows', () => {
    const rawPath = 'synestra/2026-11/1795900000000-bca.webp';
    const signedUrl = `https://afbyltpiguydfnyitlno.supabase.co/storage/v1/object/sign/proofs/${rawPath}?token=xyz`;

    const rows = liveDbRowBuilders.buildEquityRows({
      periodKey: '2026-11',
      dbStudioId: 'synestra',
      fxRate: 17000,
      items: [
        {
          id: 'eq-opt-1',
          category: 'bank',
          institutionName: 'Bank BCA',
          amountIDR: 25_000_000,
          proofImageUrl: signedUrl,
          proofUrls: [{ url: signedUrl, path: rawPath, caption: 'Mutasi BCA' }],
          isVerified: true,
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.proof_url).toBe(rawPath);
    expect(rows[0]?.proof_urls).toEqual([
      { url: rawPath, caption: 'Mutasi BCA' },
    ]);
    expect(rows[0]?.is_verified).toBe(true);
  });
});

describe('FIX 4: Daily Sheet Visual Export drops Milestone pill and shows 2 spacious pills (Partial & Boost / Tip)', () => {
  it('returns exactly Partial and Boost / Tip in secondaryPills while preserving computeAutoCounter backward compatibility', () => {
    const visual = buildDailyVisualExportData({
      studioId: 'Imajiro',
      activeMonth: 'November 2026',
      fxRate: 17000,
      monthlyTargetUsd: 3000,
      accountId: 'ALL',
      visibleAccounts: [{ id: 'a1', name: 'Imajiro VGen', platform: 'VGen' }],
      inboxEntries: [
        {
          accountId: 'a1',
          product: 'Milestone 50%',
          status: 'Place Order',
          realValueUSD: 200,
          paymentMethod: 'VGen Payments',
        },
      ],
      orderEntries: [
        {
          accountId: 'a1',
          product: 'Fullbody Rig',
          status: 'WIP',
          isDone: false,
          realValueUSD: 500,
          partialUSD: 150,
          boostTipUSD: 35,
          paymentMethod: 'VGen Payments',
        },
      ],
    });

    expect(visual.secondaryPills.map((p) => p.label)).toEqual([
      'Partial',
      'Boost / Tip',
    ]);
    // computeAutoCounter still keeps milestoneUsd intact for backward compatibility
    expect(visual.counter.milestoneUsd).toBe(200);
  });
});

describe('FIX 5: Renstra Pillar Rename, Reorder, Delete & Round-Trip Persistence', () => {
  const sampleColumns: RenstraBoardColumn[] = [
    {
      id: 'col-rd',
      title: 'Produksi & R&D',
      cards: [
        {
          id: 'c1',
          title: 'Pipeline Live2D',
          description: 'Standardisasi shader',
          label: 'R&D',
          pic: 'Fendi Ardha',
          dueDate: '2026-12-01',
        },
      ],
    },
    {
      id: 'col-mkt',
      title: 'Marketing & SEO',
      cards: [
        {
          id: 'c2',
          title: 'X Thread Showcase',
          description: 'Timelapse 18 detik',
          label: 'Marketing',
          pic: 'Aqila Nofal Aflakhi',
          dueDate: '2026-12-05',
        },
      ],
    },
    {
      id: 'col-test-haa',
      title: 'haa',
      cards: [],
    },
  ];

  it('renames a pillar and syncs card pillarTitle references cleanly', () => {
    const renamed = renameRenstraPillar(
      sampleColumns,
      'col-rd',
      'Produksi, QA & R&D'
    );
    expect(renamed[0]?.title).toBe('Produksi, QA & R&D');
    expect(renamed[0]?.cards[0]?.pillarTitle).toBe('Produksi, QA & R&D');
  });

  it('reorders pillars cleanly via left/right step or drag-drop index swap', () => {
    const moved = reorderRenstraPillars(sampleColumns, 1, 0);
    expect(moved.map((c) => c.id)).toEqual([
      'col-mkt',
      'col-rd',
      'col-test-haa',
    ]);
  });

  it('deletes empty test pillar (haa) cleanly and relocates cards when deleting non-empty pillar', () => {
    // 1. Delete empty pillar `haa`
    const afterEmptyDelete = deleteRenstraPillar(sampleColumns, 'col-test-haa');
    expect(afterEmptyDelete.map((c) => c.title)).toEqual([
      'Produksi & R&D',
      'Marketing & SEO',
    ]);

    // 2. Delete non-empty pillar while moving its cards safely to another pillar
    const afterMoveDelete = deleteRenstraPillar(afterEmptyDelete, 'col-mkt', {
      moveCardsToColId: 'col-rd',
    });
    expect(afterMoveDelete).toHaveLength(1);
    expect(afterMoveDelete[0]?.cards.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(afterMoveDelete[0]?.cards[1]?.pillarTitle).toBe('Produksi & R&D');
  });

  it('encodes & decodes Board state losslessly for public.renstra_items Board row persistence (no resurrection after reload)', () => {
    expect(
      isRenstraBoardDbRow({
        title: RENSTRA_BOARD_ROW_TITLE,
        status: RENSTRA_BOARD_ROW_STATUS,
      })
    ).toBe(true);
    expect(isRenstraBoardDbRow({ title: 'Target Nov', status: 'Active' })).toBe(
      false
    );

    let board = addRenstraPillar(sampleColumns, 'Operasional Harian', 'col-ops');
    board = renameRenstraPillar(board, 'col-ops', 'Operasional & SLA');
    board = deleteRenstraPillar(board, 'col-test-haa');
    board = reorderRenstraPillars(board, 2, 0);

    const encoded = encodeRenstraBoardColumns(board);
    const decoded = decodeRenstraBoardColumns(encoded);

    expect(decoded).not.toBeNull();
    expect(decoded!.map((c) => c.title)).toEqual([
      'Operasional & SLA',
      'Produksi & R&D',
      'Marketing & SEO',
    ]);
    // Deleted test pillar `haa` MUST NOT return after reload!
    expect(decoded!.some((c) => c.title === 'haa')).toBe(false);
  });
});
