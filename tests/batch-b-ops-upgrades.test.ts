import { describe, expect, it } from 'vitest';
import {
  computeFixedExpenseRowTotalIdr,
  getDefaultStudioPayrollDatabase,
  sanitizeStudioPayrollDatabase,
} from '@/lib/payroll-database';
import {
  buildCarryOverOrderRows,
  decodeOrderNotesMeta,
  encodeOrderNotesWithMeta,
} from '@/lib/daily-carryover';
import {
  addWeeklyKpiCard,
  addWeeklyKpiPillar,
  buildWeeklyAccountMetaPayload,
  decodeWeeklyNotesMeta,
  deleteWeeklyKpiCard,
  deleteWeeklyKpiPillar,
  encodeWeeklyNotesWithMeta,
  flattenWeeklyKpiPillarsToChecklist,
  moveWeeklyKpiCardAcrossPillars,
  normalizeWeeklyKpiPillars,
  renameWeeklyKpiPillar,
  reorderWeeklyKpiCard,
  reorderWeeklyKpiPillars,
  toggleWeeklyKpiCard,
  updateWeeklyKpiCard,
} from '@/lib/persistence-meta';
import { liveDbRowBuilders } from '@/lib/supabase/live-sync';
import {
  applyCorePeriodPayloadToStore,
  applyLazyModulePayloadToStore,
  computeZeroRefPerformance,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  syncStudioAccountsFromApiDirect,
  type OrderProgressEntry,
} from '@/lib/workspace-store';

describe('Batch B — TASK 1 (#1): Database Studio Tabel 2 (dueDate, bankAccount, bankHolder)', () => {
  it('preserves dueDate, bankAccount, and bankHolder on fixedExpenses alongside exact Q × Satuan math', () => {
    const baseDb = getDefaultStudioPayrollDatabase('synestra');
    const originalTotal = baseDb.fixedExpenses.reduce(
      (sum, row) => sum + computeFixedExpenseRowTotalIdr(row),
      0
    );

    // Existing rows default cleanly to empty strings without changing totals
    for (const row of baseDb.fixedExpenses) {
      expect(typeof row.dueDate).toBe('string');
      expect(typeof row.bankAccount).toBe('string');
      expect(typeof row.bankHolder).toBe('string');
    }

    const updatedPayload = {
      ...baseDb,
      fixedExpenses: [
        ...baseDb.fixedExpenses,
        {
          id: 'synestra-fe-custom-1',
          category: 'Support System',
          label: 'Adobe Creative Cloud Studio',
          dueDate: 'Tgl 15',
          bankAccount: 'BCA 8610-4422-11',
          bankHolder: 'PT Santer Kreatif',
          qty: 3,
          unitPriceIdr: 350000,
        },
      ],
    };

    const sanitized = sanitizeStudioPayrollDatabase(updatedPayload, 'synestra');
    const customRow = sanitized.fixedExpenses.find(
      (r) => r.id === 'synestra-fe-custom-1'
    );
    expect(customRow).toBeDefined();
    expect(customRow?.dueDate).toBe('Tgl 15');
    expect(customRow?.bankAccount).toBe('BCA 8610-4422-11');
    expect(customRow?.bankHolder).toBe('PT Santer Kreatif');
    expect(computeFixedExpenseRowTotalIdr(customRow!)).toBe(1050000);

    const newTotal = sanitized.fixedExpenses.reduce(
      (sum, row) => sum + computeFixedExpenseRowTotalIdr(row),
      0
    );
    expect(newTotal).toBe(originalTotal + 1050000);
  });

  it('defaults missing Tabel 2 payment metadata cleanly across all 4 Santer units', () => {
    const santerSlugs = [
      'synestra',
      'imajiro',
      'clove',
      'graviora',
    ];
    for (const slug of santerSlugs) {
      const db = getDefaultStudioPayrollDatabase(slug);
      const legacyRaw = {
        ...db,
        fixedExpenses: db.fixedExpenses.map((row) => ({
          id: row.id,
          category: row.category,
          label: row.label,
          qty: row.qty,
          unitPriceIdr: row.unitPriceIdr,
        })),
      };
      const rehydrated = sanitizeStudioPayrollDatabase(legacyRaw, slug);
      expect(rehydrated.fixedExpenses.length).toBe(db.fixedExpenses.length);
      for (let i = 0; i < rehydrated.fixedExpenses.length; i += 1) {
        expect(rehydrated.fixedExpenses[i].dueDate).toBe('');
        expect(rehydrated.fixedExpenses[i].bankAccount).toBe('');
        expect(rehydrated.fixedExpenses[i].bankHolder).toBe('');
        expect(computeFixedExpenseRowTotalIdr(rehydrated.fixedExpenses[i])).toBe(
          computeFixedExpenseRowTotalIdr(db.fixedExpenses[i])
        );
      }
    }
  });
});

describe('Batch B — TASK 2 (#4): Order Progress 3 Talents (Persist, Carry-Over & Artist Performance)', () => {
  it('round-trips talent1, talent2, and talent3 through encodeOrderNotesWithMeta, buildOrderRows, and applyLazyModulePayloadToStore', () => {
    const encoded = encodeOrderNotesWithMeta('Rush delivery', {
      partialUSD: 150,
      deadlineDate: '2026-12-20',
      talent1: 'Ravier',
      talent2: 'Mika',
      talent3: 'Sora',
      executorType: 'Team',
    });
    expect(encoded).toContain('Rush delivery');
    expect(encoded).toContain('"t1":"Ravier"');
    expect(encoded).toContain('"t2":"Mika"');
    expect(encoded).toContain('"t3":"Sora"');

    const decoded = decodeOrderNotesMeta(encoded);
    expect(decoded.notes).toBe('Rush delivery');
    expect(decoded.meta.talent1).toBe('Ravier');
    expect(decoded.meta.talent2).toBe('Mika');
    expect(decoded.meta.talent3).toBe('Sora');

    resetWorkspaceStoreForTest({ periodKey: '2026-10', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-1',
        studio_id: 'synestra',
        name: 'Synestra Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const base = readWorkspaceStore();
    const accId = base.records['Oktober 2026']['Synestra'].accounts[0].id;
    const rows = liveDbRowBuilders.buildOrderRows({
      periodKey: '2026-12',
      dbStudioId: 'synestra',
      orders: [
        {
          id: 'ord-3t-1',
          accountId: accId,
          week: 2,
          clientName: 'LunaVT',
          product: 'Live2D Fullbody + Rig + Cutting',
          executorType: 'Team',
          talent1: 'Ravier',
          talent2: 'Mika',
          talent3: 'Sora',
          orderInDate: '2026-12-08',
          deadlineDate: '2026-12-22',
          realValueUSD: 600,
          partialUSD: 300,
          status: 'WIP',
          boostTipUSD: 0,
          paymentMethod: 'VGen Payments',
          notes: 'Complex physics',
        },
        {
          id: 'ord-legacy-2t',
          accountId: accId,
          week: 1,
          clientName: 'Kuro',
          product: 'Character Sheet',
          executorType: 'Team',
          talent1: 'Ravier',
          talent2: 'Mika',
          orderInDate: '2026-12-02',
          deadlineDate: '2026-12-10',
          realValueUSD: 200,
          partialUSD: 0,
          status: 'Done',
          boostTipUSD: 20,
          paymentMethod: 'PayPal',
        },
      ],
      accountPlatforms: new Map([[accId, 'VGen']]),
      knownDbAccountIds: new Set([accId]),
    });

    const hydrated = applyLazyModulePayloadToStore(
      base,
      {
        periodKey: '2026-12',
        module: 'daily',
        inboxEntries: [],
        orderEntries: rows.map((r) => ({
          id: String(r.id),
          period_key: String(r.period_key),
          studio_id: String(r.studio_id),
          account_id: (r.account_id as string | null) ?? null,
          week_number: Number(r.week_number),
          client_name: String(r.client_name),
          item_title: String(r.item_title),
          platform: String(r.platform),
          payment_method: String(r.payment_method),
          status: String(r.status),
          agreed_usd: Number(r.agreed_usd),
          net_real_usd: Number(r.net_real_usd),
          boost_tip_usd: Number(r.boost_tip_usd),
          order_date: (r.order_date as string | null) ?? null,
          done_date: (r.done_date as string | null) ?? null,
          notes: (r.notes as string | null) ?? null,
        })),
        outsourceProjects: [],
      },
      17000
    );

    const hydratedThree = hydrated.orderEntries['Synestra'].find(
      (o) => o.clientName === 'LunaVT'
    );
    expect(hydratedThree).toBeDefined();
    expect(hydratedThree?.talent1).toBe('Ravier');
    expect(hydratedThree?.talent2).toBe('Mika');
    expect(hydratedThree?.talent3).toBe('Sora');

    const hydratedLegacyTwo = hydrated.orderEntries['Synestra'].find(
      (o) => o.clientName === 'Kuro'
    );
    expect(hydratedLegacyTwo?.talent1).toBe('Ravier');
    expect(hydratedLegacyTwo?.talent2).toBe('Mika');
    expect(hydratedLegacyTwo?.talent3).toBe('');
  });

  it('carries over all 3 talents cleanly across months in buildCarryOverOrderRows', () => {
    const encodedNotes = encodeOrderNotesWithMeta('Need expression pack', {
      partialUSD: 250,
      deadlineDate: '2026-12-28',
      talent1: 'Ravier',
      talent2: 'Mika',
      talent3: 'Sora',
    });

    const carried = buildCarryOverOrderRows(
      [
        {
          id: 'prev-ord-1',
          period_key: '2026-11',
          studio_id: 'synestra',
          account_id: 'acc-1',
          week_number: 3,
          client_name: 'AoiVT',
          item_title: 'VTuber Full Bundle',
          status: 'WIP',
          is_done: false,
          agreed_usd: 900,
          net_real_usd: 810,
          boost_tip_usd: 50,
          order_date: '2026-11-18',
          notes: encodedNotes,
        },
      ],
      '2026-12',
      []
    );

    expect(carried).toHaveLength(1);
    expect(carried[0].talent1).toBe('Ravier');
    expect(carried[0].talent2).toBe('Mika');
    expect(carried[0].talent3).toBe('Sora');
    expect(carried[0].boost_tip_usd).toBe(0);
    expect(carried[0].partial_usd).toBe(250);

    const decodedCarry = decodeOrderNotesMeta(carried[0].notes);
    expect(decodedCarry.notes).toContain('[Carry-Over 2026-11]');
    expect(decodedCarry.meta.talent1).toBe('Ravier');
    expect(decodedCarry.meta.talent2).toBe('Mika');
    expect(decodedCarry.meta.talent3).toBe('Sora');
  });

  it('counts talent3 in Artist Performance aggregation with equal 3-way split and zero double-counting', () => {
    resetWorkspaceStoreForTest({ periodKey: '2026-10', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-1',
        studio_id: 'synestra',
        name: 'Synestra Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const base = readWorkspaceStore();
    const record = base.records['Oktober 2026']['Synestra'];
    const accId = record.accounts[0].id;

    const orders: OrderProgressEntry[] = [
      {
        id: 'o1',
        studioId: 'Synestra',
        accountId: accId,
        clientName: 'Client A',
        product: 'Full Model',
        executorType: 'Team',
        talent1: 'Ravier',
        talent2: 'Mika',
        talent3: 'Sora',
        orderInDate: '2026-12-01',
        deadlineDate: '2026-12-15',
        realValueUSD: 300,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'VGen Payments',
      },
      // Duplicate artist in talent1 and talent3 must be counted ONCE, not twice
      {
        id: 'o2',
        studioId: 'Synestra',
        accountId: accId,
        clientName: 'Client B',
        product: 'Chibi Pack',
        executorType: 'Team',
        talent1: 'Sora',
        talent2: 'Mika',
        talent3: 'sora',
        orderInDate: '2026-12-02',
        deadlineDate: '2026-12-12',
        realValueUSD: 200,
        status: 'Done',
        isDone: true,
        partialUSD: 0,
        boostTipUSD: 0,
        paymentMethod: 'PayPal',
      },
    ];

    const perf = computeZeroRefPerformance({
      record,
      orderEntries: orders,
      adminTargets: [],
      artistTargets: [
        {
          id: 'art-1',
          studioId: 'Synestra',
          artistName: 'Ravier',
          role: 'Illustrator',
          targetUSD: 500,
          bonusPoolIDR: 1_000_000,
        },
        {
          id: 'art-2',
          studioId: 'Synestra',
          artistName: 'Mika',
          role: 'Rigger',
          targetUSD: 500,
          bonusPoolIDR: 1_000_000,
        },
        {
          id: 'art-3',
          studioId: 'Synestra',
          artistName: 'Sora',
          role: 'Colorist',
          targetUSD: 500,
          bonusPoolIDR: 1_000_000,
        },
      ],
      fxRate: 17000,
      commissionRatePct: 3,
    });

    const ravier = perf.artistRows.find((a) => a.artistName === 'Ravier');
    const mika = perf.artistRows.find((a) => a.artistName === 'Mika');
    const sora = perf.artistRows.find((a) => a.artistName === 'Sora');

    expect(ravier?.orderCount).toBe(1);
    expect(ravier?.revenueUSD).toBe(100); // 300 / 3

    expect(mika?.orderCount).toBe(2);
    expect(mika?.revenueUSD).toBe(200); // 100 + 200 / 2

    expect(sora?.orderCount).toBe(2); // NOT 3 (zero double counting)
    expect(sora?.revenueUSD).toBe(200); // 100 + 200 / 2
  });
});

describe('Batch B — TASK 3 (#5): Weekly Report Per-Account Editable & Reorderable Renstra / KPI Pillars & Cards', () => {
  it('hydrates legacy flat kpiChecklist cleanly into 4 default pillars', () => {
    const legacy = [
      {
        id: 'k1',
        category: 'Produksi',
        title: 'SLA <= 10 hari',
        targetMetric: '100% On-Time',
        completed: true,
      },
      {
        id: 'k2',
        category: 'Marketing',
        title: 'Konten X 4x/minggu',
        targetMetric: '16 post/bln',
        completed: false,
      },
      {
        id: 'k3',
        category: 'Finance',
        title: 'Target $2000',
        targetMetric: '$2000',
        completed: false,
      },
    ];

    const pillars = normalizeWeeklyKpiPillars(undefined, legacy);
    expect(pillars.map((p) => p.title)).toEqual([
      'Produksi',
      'Marketing',
      'Finance',
      'SDM',
    ]);
    expect(pillars[0].cards).toHaveLength(1);
    expect(pillars[1].cards).toHaveLength(1);
    expect(pillars[2].cards).toHaveLength(1);
    expect(pillars[3].cards).toHaveLength(0);
  });

  it('supports pillar add/rename/reorder/delete and card add/edit/toggle/reorder/cross-pillar move with lossless persistence round-trip', () => {
    let pillars = normalizeWeeklyKpiPillars(undefined, [
      {
        id: 'c1',
        category: 'Produksi',
        title: 'Rigging 2.0 Showcase',
        targetMetric: 'W2',
        completed: false,
      },
      {
        id: 'c2',
        category: 'Produksi',
        title: 'QA Checklist Pipeline',
        targetMetric: 'Zero Bug',
        completed: true,
      },
    ]);

    // 1. Add custom pillar
    pillars = addWeeklyKpiPillar(pillars, 'Partnership', 'pillar-partner');
    expect(pillars.map((p) => p.title)).toContain('Partnership');

    // 2. Rename pillar
    pillars = renameWeeklyKpiPillar(
      pillars,
      'pillar-partner',
      'Partnership & Kolaborasi'
    );
    expect(pillars.find((p) => p.id === 'pillar-partner')?.title).toBe(
      'Partnership & Kolaborasi'
    );

    // 3. Reorder pillar (move last pillar to index 0)
    pillars = reorderWeeklyKpiPillars(pillars, pillars.length - 1, 0);
    expect(pillars[0].id).toBe('pillar-partner');

    // 4. Add & edit card + toggle completion
    pillars = addWeeklyKpiCard(pillars, 'pillar-partner', {
      id: 'c-partner-1',
      title: 'Pitch 5 Agensi VTuber',
      targetMetric: '2 Deal',
    });
    pillars = updateWeeklyKpiCard(pillars, 'pillar-partner', 'c-partner-1', {
      title: 'Pitch 10 Agensi VTuber JP/EN',
      targetMetric: '3 Deal',
    });
    pillars = toggleWeeklyKpiCard(pillars, 'pillar-partner', 'c-partner-1');
    expect(pillars[0].cards[0]).toMatchObject({
      id: 'c-partner-1',
      title: 'Pitch 10 Agensi VTuber JP/EN',
      targetMetric: '3 Deal',
      completed: true,
    });

    // 5. Reorder cards within 'Produksi'
    pillars = reorderWeeklyKpiCard(pillars, 'pillar-produksi', 0, 1);
    const prodPillar = pillars.find((p) => p.id === 'pillar-produksi')!;
    expect(prodPillar.cards.map((c) => c.id)).toEqual(['c2', 'c1']);

    // 6. Move card across pillars ('c1' from Produksi -> Partnership)
    pillars = moveWeeklyKpiCardAcrossPillars(
      pillars,
      'pillar-produksi',
      'c1',
      'pillar-partner'
    );
    expect(
      pillars.find((p) => p.id === 'pillar-produksi')?.cards.map((c) => c.id)
    ).toEqual(['c2']);
    expect(
      pillars.find((p) => p.id === 'pillar-partner')?.cards.map((c) => c.id)
    ).toEqual(['c-partner-1', 'c1']);

    // 7. Delete a pillar while relocating its cards
    pillars = deleteWeeklyKpiPillar(pillars, 'pillar-produksi', {
      moveCardsToPillarId: 'pillar-marketing',
    });
    expect(pillars.some((p) => p.id === 'pillar-produksi')).toBe(false);
    expect(
      pillars.find((p) => p.id === 'pillar-marketing')?.cards.map((c) => c.id)
    ).toContain('c2');

    // 8. Delete single card
    pillars = deleteWeeklyKpiCard(pillars, 'pillar-marketing', 'c2');
    expect(
      pillars.find((p) => p.id === 'pillar-marketing')?.cards
    ).toHaveLength(0);

    // 9. Round-trip through buildWeeklyAccountMetaPayload + encodeWeeklyNotesWithMeta + decodeWeeklyNotesMeta
    const metaPayload = buildWeeklyAccountMetaPayload({
      kpiPillars: pillars,
    });
    expect(metaPayload.kpiPillars).toEqual(pillars);
    expect(metaPayload.kpiChecklist).toEqual(
      flattenWeeklyKpiPillarsToChecklist(pillars)
    );

    // Test notes fallback encoding/decoding (when DB meta column is null)
    const encodedNotes = encodeWeeklyNotesWithMeta('SlotUtama', metaPayload);
    const decodedFromNotes = decodeWeeklyNotesMeta(encodedNotes, null);
    expect(decodedFromNotes.accountLabel).toBe('SlotUtama');
    expect(decodedFromNotes.meta?.kpiPillars).toEqual(pillars);

    // Test full store hydration via applyCorePeriodPayloadToStore + buildWeeklyReportRows
    resetWorkspaceStoreForTest({ periodKey: '2026-12', fxRate: 17000 });
    syncStudioAccountsFromApiDirect('Synestra', [
      {
        id: 'acc-syn-1',
        studio_id: 'synestra',
        name: 'Synestra Main',
        platform: 'VGen',
        status: 'Active',
      },
    ]);
    const base = readWorkspaceStore();
    const targetAcc = base.records['Oktober 2026']['Synestra'].accounts[0];
    const weeklyRows = liveDbRowBuilders.buildWeeklyReportRows({
      periodKey: '2026-12',
      dbStudioId: 'synestra',
      accounts: [
        {
          id: targetAcc.id,
          name: targetAcc.name,
          platform: targetAcc.platform,
          w1: 250,
          w2: 300,
          w3: 0,
          w4: 0,
          ordersDetail: targetAcc.ordersDetail,
          last7Days: targetAcc.last7Days,
          kpiChecklist: flattenWeeklyKpiPillarsToChecklist(pillars),
          kpiPillars: pillars,
        },
      ],
      knownDbAccountIds: new Set([targetAcc.id]),
    });

    const hydratedStore = applyCorePeriodPayloadToStore(
      base,
      {
        periodKey: '2026-12',
        snapshots: [],
        weeklyReports: weeklyRows.map((r) => ({
          id: String(r.id),
          period_key: String(r.period_key),
          studio_id: String(r.studio_id),
          account_id: (r.account_id as string | null) ?? null,
          week_1_usd: Number(r.week_1_usd),
          week_2_usd: Number(r.week_2_usd),
          week_3_usd: Number(r.week_3_usd),
          week_4_usd: Number(r.week_4_usd),
          notes: (r.notes as string | null) ?? null,
          meta: (r.meta as Record<string, unknown> | null) ?? null,
        })),
        ffItems: [],
        equityRecords: [],
      },
      {
        period_key: '2026-12',
        label: 'Desember 2026',
        status: 'OPEN',
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      }
    );

    const hydratedAcc = hydratedStore.records['Desember 2026'][
      'Synestra'
    ].accounts.find((a) => a.id === targetAcc.id);
    expect(hydratedAcc?.kpiPillars).toEqual(pillars);
    expect(hydratedAcc?.kpiChecklist).toEqual(
      flattenWeeklyKpiPillarsToChecklist(pillars)
    );
  });
});
