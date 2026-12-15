import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findHouseholdRowOwnershipConflict,
  formatPersistenceDbError,
  resolveHydratedHouseholdJournalFields,
  toServerSafeDeterministicUuid,
} from '@/lib/persistence-audit-utils';

const mocks = vi.hoisted(() => {
  interface MockAppSetting {
    key: string;
    value: unknown;
    updated_by?: string | null;
    updated_at?: string | null;
  }

  interface MockHouseholdJournalRow {
    id: string;
    period_key: string;
    rumah_usaha_id: string;
    entry_date: string;
    pos_category: string;
    description: string;
    debet_idr: number;
    kredit_idr: number;
    proof_url: string | null;
    created_by: string | null;
    created_at: string;
  }

  interface MockHouseholdFfRow {
    id: string;
    period_key: string;
    rumah_usaha_id: string;
    section_type: string;
    payload: Record<string, unknown> | null;
    updated_at?: string | null;
  }

  interface MockSopRow {
    id: string;
    studio_id: string | null;
    title: string;
    category: string;
    content: string;
    updated_at: string;
  }

  const callerState = {
    profile: {
      id: 'user-tier2-santer',
      auth_user_id: 'auth-tier2-santer',
      email: 'manajemen@santer.local',
      full_name: 'Manajemen Santer',
      tier: 2,
      studio_ids: ['synestra', 'imajiro'],
      finance_studio_ids: ['synestra', 'imajiro'],
      household_access: ['santer'],
      is_active: true,
      session_revoked_at: null as string | null,
    },
    lastSignInAt: new Date().toISOString(),
  };

  const state = {
    periodStatuses: new Map<string, 'OPEN' | 'LOCKED'>(),
    appSettings: new Map<string, MockAppSetting>(),
    householdFf: [] as MockHouseholdFfRow[],
    householdJournals: [] as MockHouseholdJournalRow[],
    sopDocs: [] as MockSopRow[],
    operations: [] as string[],
    forcedErrors: {
      householdFfUpsert: null as { code?: string; message: string } | null,
      sopUpsert: null as { code?: string; message: string } | null,
      sopSelect: null as { code?: string; message: string } | null,
    },
  };

  const resetFixtures = () => {
    callerState.profile = {
      id: 'user-tier2-santer',
      auth_user_id: 'auth-tier2-santer',
      email: 'manajemen@santer.local',
      full_name: 'Manajemen Santer',
      tier: 2,
      studio_ids: ['synestra', 'imajiro'],
      finance_studio_ids: ['synestra', 'imajiro'],
      household_access: ['santer'],
      is_active: true,
      session_revoked_at: null,
    };
    callerState.lastSignInAt = new Date().toISOString();

    state.periodStatuses.clear();
    state.periodStatuses.set('2026-10', 'LOCKED');
    state.periodStatuses.set('2026-11', 'OPEN');
    state.periodStatuses.set('2026-12', 'OPEN');

    state.appSettings.clear();
    state.householdFf = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        period_key: '2026-12',
        rumah_usaha_id: 'external-unit',
        section_type: 'state',
        payload: { kasAwalRumahTangga: 2_000_000 },
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ];
    state.householdJournals = [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        period_key: '2026-12',
        rumah_usaha_id: 'external-unit',
        entry_date: '2026-12-01',
        pos_category: 'Saldo Awal',
        description: 'Kas Unit Lain Rahasia',
        debet_idr: 5_000_000,
        kredit_idr: 0,
        proof_url: null,
        created_by: null,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        period_key: '2026-10',
        rumah_usaha_id: 'santer',
        entry_date: '2026-10-15',
        pos_category: 'Biaya Konsumsi',
        description: 'Locked Santer Oct Row',
        debet_idr: 0,
        kredit_idr: 300_000,
        proof_url: null,
        created_by: null,
        created_at: '2026-10-15T00:00:00.000Z',
      },
    ];
    state.sopDocs = [
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        studio_id: null,
        title: 'SOP Lama',
        category: 'aturan_studio',
        content: JSON.stringify({ tag: 'SOP', content: 'Isi lama', bullets: [] }),
        updated_at: '2026-11-01T00:00:00.000Z',
      },
    ];
    state.operations = [];
    state.forcedErrors = {
      householdFfUpsert: null,
      sopUpsert: null,
      sopSelect: null,
    };
  };

  const makeAdminClient = () => ({
    from: (table: string) => {
      if (table === 'users') {
        const chain: {
          or: () => typeof chain;
          limit: () => Promise<{ data: unknown[]; error: null }>;
        } = {
          or: () => chain,
          limit: async () => ({ data: [callerState.profile], error: null }),
        };
        return {
          select: () => chain,
        };
      }

      if (table === 'monthly_periods') {
        return {
          select: () => ({
            eq: (_col: string, pk: string) => ({
              maybeSingle: async () => {
                const st = state.periodStatuses.get(pk);
                return {
                  data: st ? { status: st } : null,
                  error: null,
                };
              },
            }),
          }),
        };
      }

      if (table === 'app_settings') {
        return {
          select: () => ({
            eq: (_col: string, key: string) => ({
              maybeSingle: async () => ({
                data: state.appSettings.get(key) ?? null,
                error: null,
              }),
            }),
          }),
          upsert: async (row: MockAppSetting) => {
            state.operations.push(`upsert:app_settings:${row.key}`);
            state.appSettings.set(row.key, row);
            return { error: null };
          },
        };
      }

      if (table === 'household_ff_items') {
        return {
          select: () => {
            const filters: { ids?: string[]; periodKey?: string; unit?: string } = {};
            const exec = () => {
              let rows = [...state.householdFf];
              if (filters.ids) {
                rows = rows.filter((r) => filters.ids!.includes(r.id));
              }
              if (filters.periodKey) {
                rows = rows.filter((r) => r.period_key === filters.periodKey);
              }
              if (filters.unit) {
                rows = rows.filter((r) => r.rumah_usaha_id === filters.unit);
              }
              return { data: rows, error: null };
            };
            const chain: {
              in: (_col: string, ids: string[]) => Promise<{ data: MockHouseholdFfRow[]; error: null }>;
              eq: (col: string, val: string) => typeof chain;
              then: (resolve: (v: { data: MockHouseholdFfRow[]; error: null }) => unknown) => Promise<unknown>;
            } = {
              in: async (_col, ids) => {
                filters.ids = ids;
                return exec();
              },
              eq: (col, val) => {
                if (col === 'period_key') filters.periodKey = val;
                if (col === 'rumah_usaha_id') filters.unit = val;
                return chain;
              },
              then: (resolve) => Promise.resolve(exec()).then(resolve),
            };
            return chain;
          },
          upsert: async (row: Omit<MockHouseholdFfRow, 'id'> & { id?: string }) => {
            if (state.forcedErrors.householdFfUpsert) {
              return { error: state.forcedErrors.householdFfUpsert };
            }
            state.operations.push(`upsert:household_ff_items:${row.rumah_usaha_id}`);
            const idx = state.householdFf.findIndex(
              (r) =>
                r.period_key === row.period_key &&
                r.rumah_usaha_id === row.rumah_usaha_id &&
                r.section_type === row.section_type
            );
            const nextRow: MockHouseholdFfRow = {
              id: row.id ?? `ff-${row.period_key}-${row.rumah_usaha_id}`,
              ...row,
            };
            if (idx >= 0) state.householdFf[idx] = nextRow;
            else state.householdFf.push(nextRow);
            return { error: null };
          },
        };
      }

      if (table === 'household_journals') {
        return {
          select: () => {
            const filters: { ids?: string[]; periodKey?: string; unit?: string } = {};
            const exec = () => {
              let rows = [...state.householdJournals];
              if (filters.ids) {
                rows = rows.filter((r) => filters.ids!.includes(r.id));
              }
              if (filters.periodKey) {
                rows = rows.filter((r) => r.period_key === filters.periodKey);
              }
              if (filters.unit) {
                rows = rows.filter((r) => r.rumah_usaha_id === filters.unit);
              }
              return { data: rows, error: null };
            };
            const chain: {
              in: (_col: string, ids: string[]) => Promise<{ data: MockHouseholdJournalRow[]; error: null }>;
              eq: (col: string, val: string) => typeof chain;
              order: () => Promise<{ data: MockHouseholdJournalRow[]; error: null }>;
            } = {
              in: async (_col, ids) => {
                filters.ids = ids;
                return exec();
              },
              eq: (col, val) => {
                if (col === 'period_key') filters.periodKey = val;
                if (col === 'rumah_usaha_id') filters.unit = val;
                return chain;
              },
              order: async () => exec(),
            };
            return chain;
          },
          upsert: async (rows: MockHouseholdJournalRow[]) => {
            state.operations.push(`upsert:household_journals:${rows.length}`);
            for (const row of rows) {
              const idx = state.householdJournals.findIndex((r) => r.id === row.id);
              const normalized: MockHouseholdJournalRow = {
                ...row,
                created_by: row.created_by ?? null,
                created_at: row.created_at ?? new Date().toISOString(),
              };
              if (idx >= 0) state.householdJournals[idx] = normalized;
              else state.householdJournals.push(normalized);
            }
            return { error: null };
          },
          delete: () => {
            const filters: { id?: string; periodKey?: string; unit?: string } = {};
            const chain: {
              eq: (col: string, val: string) => typeof chain;
              then: (resolve: (v: { error: null }) => unknown) => Promise<unknown>;
            } = {
              eq: (col, val) => {
                if (col === 'id') filters.id = val;
                if (col === 'period_key') filters.periodKey = val;
                if (col === 'rumah_usaha_id') filters.unit = val;
                return chain;
              },
              then: (resolve) => {
                state.operations.push(`delete:household_journals:${filters.id}`);
                state.householdJournals = state.householdJournals.filter(
                  (r) =>
                    !(
                      r.id === filters.id &&
                      r.period_key === filters.periodKey &&
                      r.rumah_usaha_id === filters.unit
                    )
                );
                return Promise.resolve({ error: null }).then(resolve);
              },
            };
            return chain;
          },
        };
      }

      if (table === 'sop_docs') {
        return {
          select: () => {
            const execSelect = () => {
              if (state.forcedErrors.sopSelect) {
                return { data: null, error: state.forcedErrors.sopSelect };
              }
              return { data: [...state.sopDocs], error: null };
            };
            return {
              order: async () => execSelect(),
              then: (
                resolve: (v: { data: MockSopRow[] | null; error: unknown }) => unknown
              ) => Promise.resolve(execSelect()).then(resolve),
            };
          },
          upsert: async (rows: MockSopRow[]) => {
            state.operations.push(`upsert:sop_docs:${rows.length}`);
            if (state.forcedErrors.sopUpsert) {
              return { error: state.forcedErrors.sopUpsert };
            }
            for (const row of rows) {
              const idx = state.sopDocs.findIndex((r) => r.id === row.id);
              if (idx >= 0) state.sopDocs[idx] = row;
              else state.sopDocs.push(row);
            }
            return { error: null };
          },
          delete: () => ({
            in: async (_col: string, ids: string[]) => {
              state.operations.push(`delete:sop_docs:${ids.join(',')}`);
              state.sopDocs = state.sopDocs.filter((r) => !ids.includes(r.id));
              return { error: null };
            },
          }),
        };
      }

      return {};
    },
  });

  const makeServerClient = () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: callerState.profile.auth_user_id,
            email: callerState.profile.email,
            last_sign_in_at: callerState.lastSignInAt,
          },
        },
        error: null,
      }),
    },
  });

  return {
    callerState,
    state,
    resetFixtures,
    makeAdminClient,
    makeServerClient,
  };
});

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mocks.makeServerClient(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mocks.makeAdminClient(),
}));

import {
  GET as getHousehold,
  PUT as putHousehold,
} from '@/app/api/finance/rumah-tangga/route';
import { GET as getSop, PUT as putSop } from '@/app/api/ops/sop/route';

describe('Audit Batch 5 — Household Security/Metadata & SOP Upsert-Before-Delete', () => {
  beforeEach(() => {
    mocks.resetFixtures();
  });

  // -------------------------------------------------------------------------
  // Kritis #8 — Prevent Cross-Unit Overwrite & Period-Lock Bypass
  // -------------------------------------------------------------------------
  describe('Kritis #8: Cross-Unit Overwrite & Locked-Period Guard in Rumah Tangga', () => {
    it('detects cross-unit and locked-period ownership conflicts in pure helper', () => {
      const lockMap = new Map<string, 'OPEN' | 'LOCKED'>([['2026-10', 'LOCKED']]);

      expect(
        findHouseholdRowOwnershipConflict({
          existingRows: [
            {
              id: 'row-1',
              rumah_usaha_id: 'external-unit',
              period_key: '2026-12',
            },
          ],
          expectedUnit: 'santer',
          expectedPeriodKey: '2026-12',
          periodLockStatusByKey: lockMap,
        })
      ).toMatchObject({ ok: false, reason: 'cross_unit', conflictingId: 'row-1' });

      expect(
        findHouseholdRowOwnershipConflict({
          existingRows: [
            {
              id: 'row-2',
              rumah_usaha_id: 'santer',
              period_key: '2026-10',
            },
          ],
          expectedUnit: 'santer',
          expectedPeriodKey: '2026-12',
          periodLockStatusByKey: lockMap,
        })
      ).toMatchObject({ ok: false, reason: 'locked_period', conflictingId: 'row-2' });
    });

    it('rejects (403) journal upsert targeting another unit row ID without mutating target unit row', async () => {
      const otherUnitRowId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const req = new NextRequest('http://localhost/api/finance/rumah-tangga', {
        method: 'PUT',
        body: JSON.stringify({
          periodKey: '2026-12',
          unit: 'santer',
          journal: [
            {
              id: otherUnitRowId,
              tgl: '02',
              uraian: 'Cross-Unit Overwrite Attempt',
              posting: 'Biaya Lain-lain',
              akun: 'Tunai',
              debet: 0,
              kredit: 999_000,
              verified: true,
            },
          ],
        }),
      });
      const res = await putHousehold(req);
      expect(res.status).toBe(403);
      const untouched = mocks.state.householdJournals.find(
        (r) => r.id === otherUnitRowId
      );
      expect(untouched?.rumah_usaha_id).toBe('external-unit');
      expect(untouched?.description).toBe('Kas Unit Lain Rahasia');
    });

    it('rejects (403) journal upsert targeting a LOCKED period row ID via OPEN period endpoint', async () => {
      const lockedRowId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const req = new NextRequest('http://localhost/api/finance/rumah-tangga', {
        method: 'PUT',
        body: JSON.stringify({
          periodKey: '2026-12',
          unit: 'santer',
          journal: [
            {
              id: lockedRowId,
              tgl: '15',
              uraian: 'Overwrite Locked Row',
              posting: 'Biaya Konsumsi',
              akun: 'Jenius',
              debet: 0,
              kredit: 1,
            },
          ],
        }),
      });
      const res = await putHousehold(req);
      expect(res.status).toBe(403);
      const untouched = mocks.state.householdJournals.find(
        (r) => r.id === lockedRowId
      );
      expect(untouched?.period_key).toBe('2026-10');
      expect(untouched?.kredit_idr).toBe(300_000);
    });

    it('rejects (403) deleteJournalId & ffStateId referencing another unit row ID', async () => {
      const delRes = await putHousehold(
        new NextRequest('http://localhost/api/finance/rumah-tangga', {
          method: 'PUT',
          body: JSON.stringify({
            periodKey: '2026-12',
            unit: 'santer',
            deleteJournalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          }),
        })
      );
      expect(delRes.status).toBe(403);
      expect(
        mocks.state.householdJournals.some(
          (r) => r.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
        )
      ).toBe(true);

      const ffRes = await putHousehold(
        new NextRequest('http://localhost/api/finance/rumah-tangga', {
          method: 'PUT',
          body: JSON.stringify({
            periodKey: '2026-12',
            unit: 'santer',
            ffState: {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              kasAwalRumahTangga: 0,
            },
          }),
        })
      );
      expect(ffRes.status).toBe(403);
      expect(mocks.state.householdFf[0].rumah_usaha_id).toBe('external-unit');
    });
  });

  // -------------------------------------------------------------------------
  // Kritis #13 — Persist Tunai/Jenius Account & Manual verified Status
  // -------------------------------------------------------------------------
  describe('Kritis #13: Tunai/Jenius Account & Manual verified Round-Trip', () => {
    it('persists Tunai + manual verified without proof photo across ffState updates and GET reload', async () => {
      const tunaiClientRowId = 'vis-tunai-manual-1';
      const jeniusClientRowId = 'vis-jenius-unverified-2';

      // 1. Save journal with Tunai + verified:true (NO proofUrl) & Jenius + verified:false (WITH proofUrl)
      const putJournalRes = await putHousehold(
        new NextRequest('http://localhost/api/finance/rumah-tangga', {
          method: 'PUT',
          body: JSON.stringify({
            periodKey: '2026-12',
            unit: 'santer',
            journal: [
              {
                id: tunaiClientRowId,
                tgl: '03',
                uraian: 'Beli Galon Cash',
                posting: 'Biaya Utilitas & Tagihan Rumah',
                akun: 'Tunai',
                debet: 0,
                kredit: 40_000,
                verified: true,
                proofUrl: null,
              },
              {
                id: jeniusClientRowId,
                tgl: '04',
                uraian: 'Transfer Listrik',
                posting: 'Biaya Utilitas & Tagihan Rumah',
                akun: 'Jenius',
                debet: 0,
                kredit: 500_000,
                verified: false,
                proofUrl: 'https://cdn.example.com/receipt.webp',
              },
            ],
          }),
        })
      );
      expect(putJournalRes.status).toBe(200);

      // 2. Subsequent PUT saving ONLY ffState MUST preserve existing journalMeta
      const putFfRes = await putHousehold(
        new NextRequest('http://localhost/api/finance/rumah-tangga', {
          method: 'PUT',
          body: JSON.stringify({
            periodKey: '2026-12',
            unit: 'santer',
            ffState: { kasAwalRumahTangga: 1_500_000, tunai: 250_000 },
          }),
        })
      );
      expect(putFfRes.status).toBe(200);

      // 3. Reload via GET and verify both fields hydrate accurately
      const getRes = await getHousehold(
        new NextRequest(
          'http://localhost/api/finance/rumah-tangga?periodKey=2026-12&unit=santer',
          { method: 'GET' }
        )
      );
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as {
        ok: boolean;
        journalMeta: Record<string, { akun: 'Jenius' | 'Tunai'; verified: boolean }>;
        journals: Array<{
          id: string;
          description: string;
          akun: 'Jenius' | 'Tunai';
          verified: boolean;
          proof_url: string | null;
        }>;
      };

      const tunaiRow = getJson.journals.find(
        (r) => r.description === 'Beli Galon Cash'
      )!;
      const jeniusRow = getJson.journals.find(
        (r) => r.description === 'Transfer Listrik'
      )!;

      expect(tunaiRow.akun).toBe('Tunai');
      expect(tunaiRow.verified).toBe(true);
      expect(tunaiRow.proof_url).toBeNull();

      expect(jeniusRow.akun).toBe('Jenius');
      expect(jeniusRow.verified).toBe(false);

      // UI hydration helper matches identical round-trip semantics
      expect(
        resolveHydratedHouseholdJournalFields({
          id: tunaiRow.id,
          proofUrl: tunaiRow.proof_url,
          rowAkun: tunaiRow.akun,
          rowVerified: tunaiRow.verified,
          journalMeta: getJson.journalMeta,
        })
      ).toEqual({ akun: 'Tunai', verified: true });
    });
  });

  // -------------------------------------------------------------------------
  // Sedang #13 — SOP Safe Upsert-Before-Delete & Explicit 500/503 Schema Errors
  // -------------------------------------------------------------------------
  describe('Sedang #13: SOP Upsert-Before-Delete & Explicit Missing Schema Errors', () => {
    it('upserts updated/new SOP rows FIRST before deleting removed SOP IDs', async () => {
      const keepNewUuid = toServerSafeDeterministicUuid('sop-block-new');
      const res = await putSop(
        new NextRequest('http://localhost/api/ops/sop', {
          method: 'PUT',
          body: JSON.stringify({
            blocks: [
              {
                id: 'block-new',
                section: 'aturan_studio',
                title: 'SOP Baru Q4',
                tag: 'SOP',
                content: 'Aturan baru studio',
                bullets: ['Tepat waktu'],
              },
            ],
          }),
        })
      );

      expect(res.status).toBe(200);
      const upsertIdx = mocks.state.operations.findIndex((op) =>
        op.startsWith('upsert:sop_docs:')
      );
      const deleteIdx = mocks.state.operations.findIndex((op) =>
        op.startsWith('delete:sop_docs:')
      );
      expect(upsertIdx).toBeGreaterThanOrEqual(0);
      expect(deleteIdx).toBeGreaterThan(upsertIdx);
      expect(mocks.state.sopDocs.map((r) => r.id)).toEqual([keepNewUuid]);
    });

    it('never deletes existing SOPs when sop_docs upsert fails and returns explicit 503 on missing schema', async () => {
      mocks.state.forcedErrors.sopUpsert = {
        code: '42P01',
        message: 'relation "public.sop_docs" does not exist',
      };

      const res = await putSop(
        new NextRequest('http://localhost/api/ops/sop', {
          method: 'PUT',
          body: JSON.stringify({
            blocks: [
              {
                id: 'block-new',
                section: 'aturan_studio',
                title: 'SOP Baru',
                tag: 'SOP',
                content: 'Konten baru',
                bullets: [],
              },
            ],
          }),
        })
      );

      expect(res.status).toBe(503);
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toContain('sop_docs');
      // Existing SOP MUST still be intact and delete MUST NOT have been called
      expect(
        mocks.state.operations.some((op) => op.startsWith('delete:sop_docs'))
      ).toBe(false);
      expect(mocks.state.sopDocs).toHaveLength(1);
    });

    it('surfaces explicit HTTP 503 on GET /api/ops/sop & PUT /api/finance/rumah-tangga when required schema/column is missing', async () => {
      mocks.state.forcedErrors.sopSelect = {
        code: 'PGRST205',
        message: "Could not find the table 'public.sop_docs' in the schema cache",
      };
      const sopGetRes = await getSop();
      expect(sopGetRes.status).toBe(503);

      mocks.state.forcedErrors.householdFfUpsert = {
        code: '42703',
        message: 'column household_ff_items.payload does not exist',
      };
      const hhPutRes = await putHousehold(
        new NextRequest('http://localhost/api/finance/rumah-tangga', {
          method: 'PUT',
          body: JSON.stringify({
            periodKey: '2026-12',
            unit: 'santer',
            ffState: { kasAwalRumahTangga: 1_000_000 },
          }),
        })
      );
      expect(hhPutRes.status).toBe(503);
      const hhJson = (await hhPutRes.json()) as { ok: boolean; error: string };
      expect(hhJson.error).toContain('household_ff_items');

      expect(
        formatPersistenceDbError({ code: '23505', message: 'duplicate' }, 'sop_docs')
      ).toEqual({ status: 500, error: 'duplicate' });
    });
  });
});
