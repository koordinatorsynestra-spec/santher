import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFFExpensesFromPayrollDatabase,
  getDefaultStudioPayrollDatabase,
  mergePayrollFFGroupsPreservingManualItems,
  mergePayrollFFGroupsWithStats,
} from '@/lib/payroll-database';
import {
  addCategoryGroup,
  renameCategoryGroup,
  renameCategoryGroupWithResult,
  type FFExpenseGroupLike,
} from '@/lib/ff-utils';
import {
  dedupeRowsByConflictKey,
  executeQueuedDeletesInSupabase,
  queueDeletedRowIds,
  resetDeletedRowQueues,
  resolveEntryWeekNumber,
  type DeletableSyncTable,
  type SupabaseClientLike,
} from '@/lib/supabase/live-sync';
import { getDbPlatformFallbackCandidates } from '@/lib/account-platform-utils';
import { sanitizePaymentCalendarItems } from '@/lib/persistence-audit-utils';
import {
  resolveExplicitInboxWeek,
  toExplicitWeekNumber,
} from '@/lib/persistence-meta';
import { resolveSyncWeekNumber } from '@/lib/weekly-daily-sync';

function buildSamplePayrollDatabase(
  studioId: 'synestra' | 'imajiro' | 'clove' | 'graviora'
) {
  const base = getDefaultStudioPayrollDatabase(studioId);
  return {
    ...base,
    koordinatorName: 'Aqila Nofal Aflakhi',
    members: [
      {
        id: `${studioId}-m-1`,
        name: 'Aqila Nofal Aflakhi',
        gender: 'L',
        status: 'Karyawan',
        role: 'Koordinator',
        address: '',
        email: 'aqilanaufal45@gmail.com',
        phone: '',
        bankAccount: '',
        bankHolder: 'Aqila Nofal Aflakhi',
        joinDate: '2026-07-01',
        birthDate: '',
        baseSalaryIdr: 4_000_000,
        bonusIdr: 500_000,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 0,
        signatureUrl: null,
        isActive: true,
      },
      {
        id: `${studioId}-m-2`,
        name: 'Anggota Tim Satu',
        gender: 'L',
        status: 'Karyawan',
        role: 'Artist',
        address: '',
        email: 'satu@santer.local',
        phone: '',
        bankAccount: '',
        bankHolder: 'Anggota Tim Satu',
        joinDate: '2026-07-01',
        birthDate: '',
        baseSalaryIdr: 3_000_000,
        bonusIdr: 250_000,
        commissionIdr: 100_000,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 0,
        signatureUrl: null,
        isActive: true,
      },
      {
        id: `${studioId}-m-3`,
        name: 'Anggota Tim Dua',
        gender: 'P',
        status: 'Magang Kerja',
        role: 'Junior Artist',
        address: '',
        email: 'dua@santer.local',
        phone: '',
        bankAccount: '',
        bankHolder: 'Anggota Tim Dua',
        joinDate: '2026-08-01',
        birthDate: '',
        baseSalaryIdr: 1_800_000,
        bonusIdr: 0,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 0,
        signatureUrl: null,
        isActive: true,
      },
    ],
    fixedExpenses: [
      {
        id: `${studioId}-fx-1`,
        category: '2. Support System & Tooling',
        label: 'Sewa Workspace Tools',
        dueDate: 'Tgl 5',
        bankAccount: '',
        bankHolder: '',
        qty: 1,
        unitPriceIdr: 500_000,
      },
    ],
  };
}

describe('FF Database Sync Preservation & Checker Hardening (S1–S5, C1–C5)', () => {
  afterEach(() => {
    resetDeletedRowQueues();
    vi.restoreAllMocks();
  });

  it('S1: preserves 100% of manual entries across Freelance, Entertain, Operasional, Lainnya, custom categories & manual rows inside synced groups', () => {
    const synestra = buildSamplePayrollDatabase('synestra');
    const builtFirst = buildFFExpensesFromPayrollDatabase(synestra, {
      periodKey: '2026-12',
    });

    // Build pre-existing FF groups simulating manual rows added across ALL categories
    const timIntiGroup = builtFirst.groups.find((g) =>
      g.title.toLowerCase().includes('tim inti')
    )!;
    const supportGroup = builtFirst.groups.find((g) =>
      g.title.toLowerCase().includes('support system')
    )!;

    const existingGroups: FFExpenseGroupLike[] = [
      {
        ...timIntiGroup,
        items: [
          ...timIntiGroup.items,
          {
            id: 'manual-inside-tim-inti',
            name: 'Reimbursement Tablet Manual',
            amount: 450_000,
            is_paid: true,
            subGroup: 'Aqila Nofal Aflakhi',
            syncSource: 'manual',
          },
        ],
      },
      {
        ...supportGroup,
        items: [
          ...supportGroup.items,
          {
            id: 'manual-inside-support',
            name: 'Servis Meja Manual',
            amount: 175_000,
            is_paid: false,
            subGroup: 'Manual',
            syncSource: 'manual',
          },
        ],
      },
      {
        id: 'ff-cat-freelance',
        title: '3. Freelance',
        isOpen: true,
        items: [
          {
            id: 'manual-freelance-1',
            name: 'Rigger Part-Time Batch Dec',
            amount: 1_800_000,
            is_paid: true,
            subGroup: 'Freelance Luar',
          },
        ],
      },
      {
        id: 'ff-cat-entertain',
        title: '4. Entertain',
        isOpen: true,
        items: [
          {
            id: 'manual-entertain-1',
            name: 'Makan Malam Tim Akhir Tahun',
            amount: 950_000,
            is_paid: false,
            subGroup: 'Team Bonding',
          },
        ],
      },
      {
        id: 'ff-cat-operasional',
        title: '5. Operasional',
        isOpen: true,
        items: [
          {
            id: 'manual-operasional-1',
            name: 'Listrik & Token Studio',
            amount: 600_000,
            is_paid: true,
          },
        ],
      },
      {
        id: 'ff-cat-lainnya',
        title: '6. Lainnya',
        isOpen: true,
        items: [
          {
            id: 'manual-lainnya-1',
            name: 'Biaya Admin Bank Lainnya',
            amount: 35_000,
            is_paid: true,
          },
        ],
      },
      {
        id: 'ff-cat-marketing-kustom',
        title: '7. Marketing Kustom',
        isOpen: true,
        items: [
          {
            id: 'manual-marketing-1',
            name: 'Iklan Meta Desember',
            amount: 1_200_000,
            is_paid: false,
          },
        ],
      },
    ];

    // Re-sync from Payroll DB
    const builtSecond = buildFFExpensesFromPayrollDatabase(synestra, {
      periodKey: '2026-12',
    });
    const merged = mergePayrollFFGroupsPreservingManualItems(
      existingGroups,
      builtSecond.groups
    );

    const flatItems = merged.flatMap((g) => g.items);

    // Every single manual entry across every category must still exist intact
    expect(flatItems.find((i) => i.id === 'manual-inside-tim-inti')).toMatchObject({
      name: 'Reimbursement Tablet Manual',
      amount: 450_000,
      is_paid: true,
    });
    expect(flatItems.find((i) => i.id === 'manual-inside-support')).toMatchObject({
      name: 'Servis Meja Manual',
      amount: 175_000,
      is_paid: false,
    });
    expect(flatItems.find((i) => i.id === 'manual-freelance-1')).toMatchObject({
      name: 'Rigger Part-Time Batch Dec',
      amount: 1_800_000,
      is_paid: true,
    });
    expect(flatItems.find((i) => i.id === 'manual-entertain-1')).toMatchObject({
      name: 'Makan Malam Tim Akhir Tahun',
      amount: 950_000,
      is_paid: false,
    });
    expect(flatItems.find((i) => i.id === 'manual-operasional-1')).toMatchObject({
      name: 'Listrik & Token Studio',
      amount: 600_000,
      is_paid: true,
    });
    expect(flatItems.find((i) => i.id === 'manual-lainnya-1')).toMatchObject({
      name: 'Biaya Admin Bank Lainnya',
      amount: 35_000,
      is_paid: true,
    });
    expect(flatItems.find((i) => i.id === 'manual-marketing-1')).toMatchObject({
      name: 'Iklan Meta Desember',
      amount: 1_200_000,
      is_paid: false,
    });

    // Sequential category titles remain numbered 1..N without collisions
    merged.forEach((grp, idx) => {
      expect(grp.title.startsWith(`${idx + 1}. `)).toBe(true);
    });
  });

  it('S2: re-sync reuses exact row UUIDs, preserves is_paid: true, preserves manual edits, updates unmodified base salary, and handles post-reload stripped metadata', () => {
    const dbInitial = buildSamplePayrollDatabase('imajiro');
    const firstBuild = buildFFExpensesFromPayrollDatabase(dbInitial, {
      periodKey: '2026-12',
    });

    const firstTimInti = firstBuild.groups.find((g) =>
      g.title.toLowerCase().includes('tim inti')
    )!;
    const baseSalaryRows = firstTimInti.items.filter(
      (it) => it.name === 'Gaji Pokok' || it.name === 'Uang Saku'
    );
    expect(baseSalaryRows.length).toBeGreaterThanOrEqual(3);

    const paidRow = baseSalaryRows[0];
    const manualOverrideRow = baseSalaryRows[1];
    const unmodifiedRow = baseSalaryRows[2];

    expect(paidRow).toBeDefined();
    expect(manualOverrideRow).toBeDefined();
    expect(unmodifiedRow).toBeDefined();

    // User marks row 0 Paid, overrides row 1 amount & label, leaves row 2 unmodified Unpaid
    const afterUserEdits: FFExpenseGroupLike[] = firstBuild.groups.map((grp) => ({
      ...grp,
      items: grp.items.map((item) => {
        if (item.id === paidRow.id) {
          return { ...item, is_paid: true };
        }
        if (item.id === manualOverrideRow.id) {
          return {
            ...item,
            name: `${item.name} (Edited Manual)`,
            amount: item.amount + 250_000,
            isManualOverride: true,
          };
        }
        return item;
      }),
    }));

    // Update Payroll DB: increase all active members' bonus/salary & add a brand-new member
    const dbUpdated = buildSamplePayrollDatabase('imajiro');
    dbUpdated.members = dbUpdated.members.map((m) => ({
      ...m,
      baseSalaryIdr: m.baseSalaryIdr + 100_000,
      bonusIdr: m.bonusIdr + 50_000,
      commissionIdr: m.commissionIdr + 50_000,
    }));
    dbUpdated.members.push({
      id: 'imajiro-new-member-dec',
      name: 'Anggota Baru Desember',
      gender: 'L',
      status: 'Karyawan',
      role: 'Illustrator',
      address: '',
      email: 'baru@santer.local',
      phone: '',
      bankAccount: '',
      bankHolder: 'Anggota Baru Desember',
      joinDate: '2026-12-01',
      birthDate: '',
      baseSalaryIdr: 3_500_000,
      bonusIdr: 0,
      commissionIdr: 0,
      overtimeIdr: 0,
      allowanceKosIdr: 0,
      allowanceLunchIdr: 0,
      allowanceCommIdr: 0,
      allowanceTransportIdr: 0,
      allowanceHealthIdr: 0,
      allowanceRiceIdr: 0,
      manualShuIdr: 0,
      signatureUrl: null,
      isActive: true,
    });

    const secondBuild = buildFFExpensesFromPayrollDatabase(dbUpdated, {
      periodKey: '2026-12',
    });
    const { groups: mergedInSession, stats } = mergePayrollFFGroupsWithStats(
      afterUserEdits,
      secondBuild.groups
    );

    expect(stats.addedCount).toBeGreaterThanOrEqual(1);
    expect(stats.preservedPaidCount).toBeGreaterThanOrEqual(1);
    expect(stats.preservedManualOverrideCount).toBeGreaterThanOrEqual(1);

    const flatSecond = mergedInSession.flatMap((g) => g.items);

    // 1. Exact UUID reused and Paid status preserved (NOT reset to Unpaid)
    const keptPaid = flatSecond.find((i) => i.id === paidRow.id);
    expect(keptPaid).toBeDefined();
    expect(keptPaid?.is_paid).toBe(true);
    expect(keptPaid?.amount).toBe(paidRow.amount);

    // 2. Manual override preserved in-place with same UUID
    const keptOverride = flatSecond.find((i) => i.id === manualOverrideRow.id);
    expect(keptOverride).toBeDefined();
    expect(keptOverride?.name).toBe(`${manualOverrideRow.name} (Edited Manual)`);
    expect(keptOverride?.amount).toBe(manualOverrideRow.amount + 250_000);
    expect(keptOverride?.isManualOverride).toBe(true);

    // 3. Unmodified unpaid row updated in-place with exact same UUID & fresh DB amount
    const updatedUnmodified = flatSecond.find((i) => i.id === unmodifiedRow.id);
    expect(updatedUnmodified).toBeDefined();
    expect(updatedUnmodified?.is_paid).toBe(false);
    expect(updatedUnmodified?.amount).toBe(unmodifiedRow.amount + 100_000);

    // 4. Newly added member appended cleanly
    expect(
      flatSecond.some((i) =>
        (i.subGroup ?? '').includes('Anggota Baru Desember')
      )
    ).toBe(true);

    // 5. Simulate full reload from Supabase public.ff_items (syncKey/syncSource/baseline/isManualOverride stripped)
    const reloadedFromDb: FFExpenseGroupLike[] = mergedInSession.map((grp) => ({
      id: grp.id,
      title: grp.title,
      isOpen: true,
      items: grp.items.map((it) => ({
        id: it.id === paidRow.id ? '99999999-aaaa-4bbb-8ccc-111111111111' : it.id,
        name: it.name,
        amount: it.amount,
        is_paid: it.is_paid,
        subGroup: it.subGroup,
        subgroupOrder: it.subgroupOrder,
        sortOrder: it.sortOrder,
      })),
    }));

    // Further raise Payroll DB salary (+200,000) and verify post-reload sync behavior:
    // - is_paid: true row keeps its legacy UUID, is_paid: true & frozen paid amount
    // - is_paid: false unmodified row (syncBaselineAmount === undefined) updates to new DB amount in-place
    const dbThirdRaise = {
      ...dbUpdated,
      members: dbUpdated.members.map((m) => ({
        ...m,
        baseSalaryIdr: m.baseSalaryIdr + 200_000,
      })),
    };
    const thirdBuild = buildFFExpensesFromPayrollDatabase(dbThirdRaise, {
      periodKey: '2026-12',
    });
    const mergedAfterReload = mergePayrollFFGroupsPreservingManualItems(
      reloadedFromDb,
      thirdBuild.groups
    );
    const flatThird = mergedAfterReload.flatMap((g) => g.items);

    const matchedLegacyReloadedPaid = flatThird.find(
      (i) => i.id === '99999999-aaaa-4bbb-8ccc-111111111111'
    );
    expect(matchedLegacyReloadedPaid).toBeDefined();
    expect(matchedLegacyReloadedPaid?.is_paid).toBe(true);
    expect(matchedLegacyReloadedPaid?.amount).toBe(paidRow.amount);
    // No duplicate row generated for that paid item after reload
    expect(
      flatThird.filter(
        (i) =>
          i.subGroup === paidRow.subGroup &&
          i.name === paidRow.name &&
          i.id !== '99999999-aaaa-4bbb-8ccc-111111111111'
      )
    ).toHaveLength(0);

    const updatedPostReloadUnmodified = flatThird.find(
      (i) => i.id === unmodifiedRow.id
    );
    expect(updatedPostReloadUnmodified).toBeDefined();
    expect(updatedPostReloadUnmodified?.is_paid).toBe(false);
    expect(updatedPostReloadUnmodified?.amount).toBe(
      unmodifiedRow.amount + 300_000
    );
  });

  it('C2 & C5: rejects case-insensitive duplicate category rename and duplicate add cleanly with zero seed duplication', () => {
    const initialGroups: FFExpenseGroupLike[] = [
      {
        id: 'ff-cat-tim-inti',
        title: '1. Tim Inti',
        isOpen: true,
        items: [
          {
            id: 'item-tim-1',
            name: 'Gaji Pokok',
            amount: 3_000_000,
            is_paid: false,
            subGroup: 'Budi',
          },
        ],
      },
      {
        id: 'ff-cat-operasional',
        title: '2. Operasional',
        isOpen: true,
        items: [
          {
            id: 'item-ops-1',
            name: 'Internet',
            amount: 500_000,
            is_paid: true,
          },
        ],
      },
    ];

    // Attempt to rename "2. Operasional" -> "tim inti" (case-insensitive & numeric prefix variant)
    const dupRename1 = renameCategoryGroupWithResult(
      initialGroups,
      'ff-cat-operasional',
      'tim inti'
    );
    expect(dupRename1.renamed).toBe(false);
    expect(dupRename1.reason).toBe('duplicate');
    expect(dupRename1.groups).toEqual(initialGroups);

    const dupRename2 = renameCategoryGroup(
      initialGroups,
      'ff-cat-operasional',
      '9. TIM   INTI'
    );
    expect(dupRename2).toEqual(initialGroups);

    // Attempt duplicate category add ("OPERASIONAL")
    const dupAdd = addCategoryGroup(initialGroups, 'OPERASIONAL', 'Item Baru');
    expect(dupAdd.added).toBe(false);
    expect(dupAdd.groups).toHaveLength(2);
    expect(dupAdd.groups.flatMap((g) => g.items)).toHaveLength(2);

    // Valid unique rename still succeeds cleanly and renumbers sequentially
    const validRename = renameCategoryGroupWithResult(
      initialGroups,
      'ff-cat-operasional',
      'Operasional & Peralatan'
    );
    expect(validRename.renamed).toBe(true);
    expect(validRename.groups[1].title).toBe('2. Operasional & Peralatan');
  });

  it('S5: scopes DELETE by period_key across all period-scoped tables while keeping legacy mock compatibility', async () => {
    const tables: DeletableSyncTable[] = [
      'ff_items',
      'inbox_entries',
      'order_entries',
      'outsource_projects',
      'weekly_reports',
      'equity_records',
    ];
    for (const tbl of tables) {
      queueDeletedRowIds('2026-12', tbl, [`${tbl}-row-1`]);
    }

    const eqCalls: Array<{ table: string; col: string; val: string }> = [];
    const inCalls: Array<{ table: string; col: string; vals: string[] }> = [];

    const mockSupabase: SupabaseClientLike = {
      from(table: string) {
        return {
          delete() {
            return {
              in(column: string, values: string[]) {
                inCalls.push({ table, col: column, vals: values });
                type DeleteFilterChain = Promise<{ error: { message?: string } | null }> & {
                  eq: (eqCol: string, eqVal: string) => DeleteFilterChain;
                };
                const makeFilter = (): DeleteFilterChain =>
                  Object.assign(
                    Promise.resolve({ error: null as { message?: string } | null }),
                    {
                      eq(eqCol: string, eqVal: string): DeleteFilterChain {
                        eqCalls.push({ table, col: eqCol, val: eqVal });
                        return makeFilter();
                      },
                    }
                  );
                return makeFilter();
              },
            };
          },
          upsert() {
            return Promise.resolve({ error: null });
          },
        };
      },
    };

    await executeQueuedDeletesInSupabase(mockSupabase, '2026-12', {
      tables,
    });

    for (const tbl of tables) {
      expect(
        inCalls.some((c) => c.table === tbl && c.col === 'id')
      ).toBe(true);
      expect(
        eqCalls.some(
          (c) =>
            c.table === tbl && c.col === 'period_key' && c.val === '2026-12'
        )
      ).toBe(true);
    }

    // Also verifies graceful behavior when a minimal mock omits .eq()
    queueDeletedRowIds('2026-12', 'ff_items', ['legacy-id-only']);
    const legacySupabase: SupabaseClientLike = {
      from() {
        return {
          delete() {
            return {
              in() {
                return Promise.resolve({ error: null });
              },
            };
          },
          upsert() {
            return Promise.resolve({ error: null });
          },
        };
      },
    };
    await expect(
      executeQueuedDeletesInSupabase(legacySupabase, '2026-12', {
        tables: ['ff_items'],
      })
    ).resolves.toBeUndefined();
  });

  it('C1/C3/C4: emits structured console.warn on malformed calendar payloads and week-number fallbacks while staying crash-free', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const sanitized = sanitizePaymentCalendarItems(
      [
        null,
        { id: 'drop-empty', title: '   ', amount: 1000 },
        {
          id: 'coerce-me',
          title: 'Biaya Domain',
          date: 'bukan-tanggal',
          category: 'Kategori Ngawur',
          amount: -500,
          status: 'UnknownStatus',
        },
      ],
      '2026-12'
    );

    expect(sanitized).toEqual([
      {
        id: 'coerce-me',
        date: '2026-12-01',
        title: 'Biaya Domain',
        category: 'Operasional',
        amount: 0,
        status: 'Pending',
      },
    ]);
    expect(warnSpy).toHaveBeenCalled();
    const calendarMsgs = warnSpy.mock.calls.map((c) => String(c[0]));
    expect(
      calendarMsgs.some((m) => m.includes('[sanitizePaymentCalendarItems]'))
    ).toBe(true);

    warnSpy.mockClear();

    expect(toExplicitWeekNumber(9)).toBeUndefined();
    expect(
      resolveExplicitInboxWeek({ weekNumber: 99, entryDate: 'bad-date' })
    ).toBe(1);
    expect(resolveEntryWeekNumber({ week: 0, orderInDate: 'invalid' })).toBe(1);
    expect(
      resolveSyncWeekNumber({ week: 'W99', orderInDate: 'invalid' })
    ).toBe(1);

    const weekWarnMsgs = warnSpy.mock.calls.map((c) => String(c[0]));
    expect(
      weekWarnMsgs.some((m) => m.includes('[toExplicitWeekNumber]'))
    ).toBe(true);
    expect(
      weekWarnMsgs.some((m) => m.includes('[resolveExplicitInboxWeek]'))
    ).toBe(true);
    expect(
      weekWarnMsgs.some((m) => m.includes('[resolveEntryWeekNumber]'))
    ).toBe(true);
    expect(
      weekWarnMsgs.some((m) => m.includes('[resolveSyncWeekNumber]'))
    ).toBe(true);
  });

  it('S3 & modal accuracy: finance/page.tsx confirms individual row removal via window.confirm and documents all-category preservation', () => {
    const financePageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app', 'dashboard', 'finance', 'page.tsx'),
      'utf8'
    );

    const removeStart = financePageSrc.indexOf('const handleRemoveExpenseItem');
    expect(removeStart).toBeGreaterThan(-1);
    const removeSlice = financePageSrc.slice(removeStart, removeStart + 1000);
    expect(removeSlice).toContain('window.confirm(');

    expect(financePageSrc).toContain('semua kategori');
    expect(financePageSrc).toContain('tanpa mengubah UUID');
  });

  it('Task 3 (Audit Sweep): dedupeRowsByConflictKey emits structured warning on collapsed duplicates & unknown platform falls back to Lain-lain (not VGen)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // 1. Unique rows stay silent
    const uniqueOut = dedupeRowsByConflictKey(
      [
        { id: 'row-1', val: 10 },
        { id: 'row-2', val: 20 },
      ],
      ['id']
    );
    expect(uniqueOut).toHaveLength(2);
    expect(warnSpy).not.toHaveBeenCalled();

    // 2. Duplicate rows collapse (keep-last-wins) and emit structured console.warn
    const dedupedOut = dedupeRowsByConflictKey(
      [
        { id: 'row-1', val: 10 },
        { id: 'row-1', val: 99 },
        { id: 'row-2', val: 20 },
      ],
      ['id']
    );
    expect(dedupedOut).toEqual([
      { id: 'row-1', val: 99 },
      { id: 'row-2', val: 20 },
    ]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toBe(
      '[live-sync] dedupeRowsByConflictKey collapsed duplicate rows'
    );
    expect(warnSpy.mock.calls[0]?.[1]).toEqual({
      keyColumns: ['id'],
      inputCount: 3,
      outputCount: 2,
      collapsedCount: 1,
    });

    // 3. Unknown/blank platform falls back cleanly to Lain-lain without forcing VGen
    expect(getDbPlatformFallbackCandidates('')).toEqual([
      'Lain-lain',
      'Draw Market',
      'Other',
      'Open Market',
      'Direct',
      'Website',
    ]);
    const customFallbacks = getDbPlatformFallbackCandidates('UnknownCustom');
    expect(customFallbacks[0]).toBe('Lain-lain');
    expect(customFallbacks).toContain('Lain-lain');
    expect(customFallbacks).not.toContain('VGen');
    expect(getDbPlatformFallbackCandidates('VGen')).toEqual(['VGen']);
  });
});
