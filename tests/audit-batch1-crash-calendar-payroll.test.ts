import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureMonthRecordsBucket,
  getSafeStudioMonthlyRecord,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  STUDIO_LIST,
  subscribeWorkspaceStore,
  switchWorkspacePeriod,
  writeWorkspaceStore,
  type MonthKey,
  type StudioId,
  type StudioMonthlyRecord,
} from '@/lib/workspace-store';

// ---------------------------------------------------------------------------
// Hoisted mocks for API routes (Kritis #3 & Kritis #5)
// ---------------------------------------------------------------------------
const mocks = vi.hoisted(() => {
  type PeriodStatus = 'OPEN' | 'LOCKED';

  const appSettingsStore = new Map<
    string,
    { key: string; value: unknown; updated_by?: string | null; updated_at?: string | null }
  >();
  const periodStatuses = new Map<string, PeriodStatus>();

  const callerState = {
    profile: {
      id: 'user-pic-fin-1',
      auth_user_id: 'auth-pic-fin-1',
      email: 'pic.keuangan@santer.local',
      full_name: 'PIC Keuangan',
      tier: 4,
      studio_ids: [] as string[],
      finance_studio_ids: ['graviora', 'synestra'] as string[],
      household_access: [] as string[],
      is_active: true,
      session_revoked_at: null as string | null,
    },
    authLastSignInAt: new Date().toISOString(),
  };

  const talentsState = {
    rows: [
      {
        id: 'talent-1',
        studio_id: 'graviora',
        full_name: 'Rina Artist',
        role_label: 'Senior Illustrator',
        division: 'Produksi',
        is_active: true,
      },
      {
        id: 'talent-2',
        studio_id: 'graviora',
        full_name: 'Budi Colorist',
        role_label: 'Colorist',
        division: 'Produksi',
        is_active: true,
      },
    ],
    selectedColumnsHistory: [] as string[],
    forcedError: null as { code?: string; message: string } | null,
  };

  const usersState = {
    rows: [
      {
        id: 'user-koor-grav',
        auth_user_id: 'auth-koor-grav',
        email: 'bahar@santer.local',
        full_name: 'Bahar Sukoco',
        role_label: 'Koordinator',
        division: 'Graviora',
        tier: 3,
        studio_ids: ['graviora'],
        finance_studio_ids: [],
        assigned_account_ids: [],
        is_active: true,
        session_revoked_at: null,
      },
    ],
  };

  const makeAdminClient = () => ({
    from: (table: string) => {
      if (table === 'app_settings') {
        return {
          select: (_cols: string) => ({
            in: async (_col: string, keys: string[]) => ({
              data: keys
                .map((k) => appSettingsStore.get(k))
                .filter((row): row is NonNullable<typeof row> => Boolean(row)),
              error: null,
            }),
            eq: (_col: string, key: string) => ({
              maybeSingle: async () => ({
                data: appSettingsStore.get(key) ?? null,
                error: null,
              }),
            }),
            like: async (_col: string, pattern: string) => {
              const prefix = pattern.split('%')[0] ?? '';
              const matched = Array.from(appSettingsStore.values()).filter((r) =>
                r.key.startsWith(prefix)
              );
              return { data: matched, error: null };
            },
          }),
          upsert: async (
            rows:
              | { key: string; value: unknown; updated_by?: string | null; updated_at?: string | null }
              | Array<{ key: string; value: unknown; updated_by?: string | null; updated_at?: string | null }>
          ) => {
            const list = Array.isArray(rows) ? rows : [rows];
            for (const row of list) {
              appSettingsStore.set(row.key, row);
            }
            return { error: null };
          },
        };
      }

      if (table === 'monthly_periods') {
        return {
          select: () => ({
            eq: (_col: string, pk: string) => ({
              maybeSingle: async () => ({
                data: { status: periodStatuses.get(pk) ?? 'OPEN' },
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === 'users') {
        const makeUsersChain = (filters: { activeOnly?: boolean; orRaw?: string }) => {
          const resolveRows = () => {
            if (filters.orRaw) {
              return [callerState.profile];
            }
            return usersState.rows.filter((u) =>
              filters.activeOnly ? u.is_active === true : true
            );
          };
          const chain: {
            eq: (col: string, val: unknown) => typeof chain;
            or: (expr: string) => typeof chain;
            limit: (_n: number) => Promise<{ data: unknown[]; error: null }>;
            then: (
              resolve: (val: { data: unknown[]; error: null }) => unknown
            ) => Promise<unknown>;
          } = {
            eq: (col: string, val: unknown) => {
              if (col === 'is_active') filters.activeOnly = Boolean(val);
              return chain;
            },
            or: (expr: string) => {
              filters.orRaw = expr;
              return chain;
            },
            limit: async () => ({ data: resolveRows(), error: null }),
            then: (resolve) =>
              Promise.resolve({ data: resolveRows(), error: null }).then(resolve),
          };
          return chain;
        };
        return {
          select: (_cols: string) => makeUsersChain({}),
        };
      }

      if (table === 'studio_payroll_databases') {
        const chain: {
          in: () => typeof chain;
          limit: () => Promise<{ data: unknown[]; error: null }>;
          then: (
            resolve: (val: { data: unknown[]; error: null }) => unknown
          ) => Promise<unknown>;
        } = {
          in: () => chain,
          limit: async () => ({ data: [], error: null }),
          then: (resolve) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return { select: () => chain };
      }

      if (table === 'accounts') {
        const chain: {
          in: () => Promise<{ data: unknown[]; error: null }>;
          then: (
            resolve: (val: { data: unknown[]; error: null }) => unknown
          ) => Promise<unknown>;
        } = {
          in: async () => ({ data: [], error: null }),
          then: (resolve) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return { select: () => chain };
      }

      if (table === 'studio_talents') {
        return {
          select: (cols: string) => {
            talentsState.selectedColumnsHistory.push(cols);
            const filters: { studioKeys?: string[]; activeOnly?: boolean } = {};
            const exec = () => {
              // Simulate real Postgres schema: studio_talents has NO `email` column
              if (/\bemail\b/i.test(cols)) {
                return {
                  data: null,
                  error: {
                    code: '42703',
                    message: 'column studio_talents.email does not exist',
                  },
                };
              }
              if (talentsState.forcedError) {
                return {
                  data: null,
                  error: talentsState.forcedError,
                };
              }
              const data = talentsState.rows.filter((row) => {
                if (filters.activeOnly && row.is_active !== true) return false;
                if (filters.studioKeys && !filters.studioKeys.includes(row.studio_id)) {
                  return false;
                }
                return true;
              });
              return { data, error: null };
            };
            const chain: {
              in: (_col: string, vals: string[]) => typeof chain;
              eq: (col: string, val: unknown) => typeof chain;
              then: (
                resolve: (val: {
                  data: unknown;
                  error: { code?: string; message: string } | null;
                }) => unknown
              ) => Promise<unknown>;
            } = {
              in: (_col: string, vals: string[]) => {
                filters.studioKeys = vals;
                return chain;
              },
              eq: (col: string, val: unknown) => {
                if (col === 'is_active') filters.activeOnly = Boolean(val);
                return chain;
              },
              then: (resolve) => Promise.resolve(exec()).then(resolve),
            };
            return chain;
          },
        };
      }

      if (table === 'studios') {
        // Administrasi Studio Koordinator (legacy Graviora value must be ignored by payroll)
        return {
          select: async (_cols: string) => ({
            data: [{ id: 'graviora', coordinator_name: 'Bahar Sukoco' }],
            error: null,
          }),
        };
      }

      throw new Error(`Unexpected mocked table: ${table}`);
    },
  });

  return {
    appSettingsStore,
    periodStatuses,
    callerState,
    talentsState,
    usersState,
    makeAdminClient,
  };
});

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: mocks.callerState.profile.auth_user_id,
            email: mocks.callerState.profile.email,
            last_sign_in_at: mocks.callerState.authLastSignInAt,
          },
        },
        error: null,
      }),
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mocks.makeAdminClient(),
}));

vi.mock('@/lib/api-caller-auth', () => ({
  verifyActiveApiCaller: async () => ({
    ok: true as const,
    supabaseAdmin: mocks.makeAdminClient(),
    callerProfile: mocks.callerState.profile,
    actorLabel: mocks.callerState.profile.full_name,
  }),
  readPeriodLockStatus: async (_admin: unknown, periodKey: string) =>
    mocks.periodStatuses.get(periodKey) ?? 'OPEN',
}));

import { PATCH as patchCalendarRoute } from '@/app/api/finance/calendar/route';
import { GET as getPayrollDatabaseRoute } from '@/app/api/payroll-database/route';

// ---------------------------------------------------------------------------
// Kritis #2 Tests
// ---------------------------------------------------------------------------
describe('Kritis #2 — Crash-safe period switching & Weekly Report record access', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
  });

  it('returns safe StudioMonthlyRecord via getSafeStudioMonthlyRecord for uninitialized Desember 2026 and Januari 2027', () => {
    const base = readWorkspaceStore();
    expect(base.records['Desember 2026' as MonthKey]).toBeUndefined();
    expect(base.records['Januari 2027' as MonthKey]).toBeUndefined();

    const decRecord = getSafeStudioMonthlyRecord(
      base,
      'Desember 2026' as MonthKey,
      'Graviora'
    );
    const janRecord = getSafeStudioMonthlyRecord(
      base,
      'Januari 2027' as MonthKey,
      'Synestra'
    );

    expect(decRecord.studioId).toBe('Graviora');
    expect(decRecord.month).toBe('Desember 2026');
    expect(Array.isArray(decRecord.accounts)).toBe(true);
    expect(janRecord.studioId).toBe('Synestra');
    expect(janRecord.month).toBe('Januari 2027');
    expect(Array.isArray(janRecord.accounts)).toBe(true);
  });

  it('initializes all 12 studios in records[targetMonth] BEFORE/WHEN activeMonth flips in switchWorkspacePeriod (2026-12 and 2027-01)', async () => {
    const emissions: Array<{
      activeMonth: MonthKey;
      activeStudio: StudioId;
      hasBucket: boolean;
      hasStudio: boolean;
    }> = [];

    const unsubscribe = subscribeWorkspaceStore((state) => {
      const bucket = state.records?.[state.activeMonth];
      emissions.push({
        activeMonth: state.activeMonth,
        activeStudio: state.activeStudio,
        hasBucket: Boolean(bucket),
        hasStudio: Boolean(bucket?.[state.activeStudio]),
      });
    });

    try {
      await switchWorkspacePeriod('2026-12');
      const decState = readWorkspaceStore();
      expect(decState.activeMonth).toBe('Desember 2026');
      for (const stId of STUDIO_LIST) {
        expect(decState.records['Desember 2026' as MonthKey]?.[stId]).toBeDefined();
      }

      await switchWorkspacePeriod('2027-01');
      const janState = readWorkspaceStore();
      expect(janState.activeMonth).toBe('Januari 2027');
      for (const stId of STUDIO_LIST) {
        expect(janState.records['Januari 2027' as MonthKey]?.[stId]).toBeDefined();
      }

      // Every intermediate store emission must have a valid bucket and active studio record
      expect(emissions.length).toBeGreaterThanOrEqual(2);
      for (const snap of emissions) {
        expect(snap.hasBucket).toBe(true);
        expect(snap.hasStudio).toBe(true);
      }
    } finally {
      unsubscribe();
    }
  });

  it('auto-initializes missing target month records in writeWorkspaceStore via normalizeFastStateTransition & fills partial buckets in ensureMonthRecordsBucket', () => {
    const updated = writeWorkspaceStore((prev) => ({
      ...prev,
      activeMonth: 'Januari 2027' as MonthKey,
    }));
    expect(updated.records['Januari 2027' as MonthKey]).toBeDefined();
    expect(
      updated.records['Januari 2027' as MonthKey]?.[updated.activeStudio]
    ).toBeDefined();

    // Partial bucket containing only 1 studio gets filled for all 12 studios
    const partialRecords = {
      ...updated.records,
      'Februari 2027': {
        Graviora: updated.records['Januari 2027' as MonthKey]!['Graviora'],
      } as Record<StudioId, StudioMonthlyRecord>,
    } as Record<MonthKey, Record<StudioId, StudioMonthlyRecord>>;

    const filled = ensureMonthRecordsBucket(
      partialRecords,
      'Februari 2027' as MonthKey,
      17000
    );
    for (const stId of STUDIO_LIST) {
      expect(filled[stId]).toBeDefined();
      expect(filled[stId].studioId).toBe(stId);
    }
  });
});

// ---------------------------------------------------------------------------
// Kritis #3 Tests
// ---------------------------------------------------------------------------
describe('Kritis #3 — Atomic cross-month date move in Payment Calendar API', () => {
  beforeEach(() => {
    mocks.appSettingsStore.clear();
    mocks.periodStatuses.clear();
    mocks.callerState.profile = {
      id: 'user-pic-fin-1',
      auth_user_id: 'auth-pic-fin-1',
      email: 'pic.keuangan@santer.local',
      full_name: 'PIC Keuangan',
      tier: 4,
      studio_ids: [],
      finance_studio_ids: ['graviora', 'synestra'],
      household_access: [],
      is_active: true,
      session_revoked_at: null,
    };

    mocks.appSettingsStore.set('payment_calendar:2026-11:graviora', {
      key: 'payment_calendar:2026-11:graviora',
      value: {
        items: [
          {
            id: 'pay-nov-1',
            date: '2026-11-05',
            title: 'Sewa VPS November',
            category: 'Subscription',
            amount: 500000,
            status: 'Paid',
          },
          {
            id: 'pay-nov-move',
            date: '2026-11-28',
            title: 'Honor Freelance Illustrator',
            category: 'Freelance',
            amount: 2500000,
            status: 'Pending',
          },
        ],
        updatedAt: '2026-11-20T10:00:00.000Z',
        updatedBy: 'PIC Keuangan',
      },
    });

    mocks.appSettingsStore.set('payment_calendar:2026-12:graviora', {
      key: 'payment_calendar:2026-12:graviora',
      value: {
        items: [
          {
            id: 'pay-dec-1',
            date: '2026-12-02',
            title: 'Gaji Tim Desember',
            category: 'Operasional',
            amount: 14000000,
            status: 'Pending',
          },
          {
            id: 'pay-dec-2',
            date: '2026-12-15',
            title: 'Adobe CC Desember',
            category: 'Subscription',
            amount: 950000,
            status: 'Pending',
          },
        ],
        updatedAt: '2026-11-25T10:00:00.000Z',
        updatedBy: 'PIC Keuangan',
      },
    });
  });

  function makePatchReq(body: Record<string, unknown>) {
    return new NextRequest('http://localhost/api/finance/calendar', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('moves an item from 2026-11 to 2026-12 while preserving ALL existing items in 2026-12', async () => {
    const res = await patchCalendarRoute(
      makePatchReq({
        studioId: 'Graviora',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        item: {
          id: 'pay-nov-move',
          date: '2026-12-08',
          title: 'Honor Freelance Illustrator (Digeser)',
          category: 'Freelance',
          amount: 2500000,
          status: 'Pending',
        },
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      sourceItems: Array<{ id: string }>;
      targetItems: Array<{ id: string; date: string; title: string }>;
    };
    expect(json.ok).toBe(true);
    expect(json.sourceItems.map((i) => i.id)).toEqual(['pay-nov-1']);
    expect(json.targetItems.map((i) => i.id)).toEqual([
      'pay-dec-1',
      'pay-nov-move',
      'pay-dec-2',
    ]);

    const storedDec = mocks.appSettingsStore.get(
      'payment_calendar:2026-12:graviora'
    )?.value as { items: Array<{ id: string }> };
    expect(storedDec.items).toHaveLength(3);
  });

  it('rejects move into a LOCKED target period for non-Tier-1 without touching either month', async () => {
    mocks.periodStatuses.set('2026-12', 'LOCKED');

    const res = await patchCalendarRoute(
      makePatchReq({
        studioId: 'graviora',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        item: {
          id: 'pay-nov-move',
          date: '2026-12-08',
          title: 'Honor Freelance Illustrator',
          category: 'Freelance',
          amount: 2500000,
          status: 'Pending',
        },
      })
    );

    expect(res.status).toBe(403);
    const novAfter = mocks.appSettingsStore.get(
      'payment_calendar:2026-11:graviora'
    )?.value as { items: Array<{ id: string }> };
    const decAfter = mocks.appSettingsStore.get(
      'payment_calendar:2026-12:graviora'
    )?.value as { items: Array<{ id: string }> };
    expect(novAfter.items.map((i) => i.id)).toEqual(['pay-nov-1', 'pay-nov-move']);
    expect(decAfter.items.map((i) => i.id)).toEqual(['pay-dec-1', 'pay-dec-2']);
  });

  it('rejects move from a LOCKED source period for Tier 3 without mutating either month', async () => {
    mocks.callerState.profile = {
      ...mocks.callerState.profile,
      tier: 3,
      studio_ids: ['graviora'],
      finance_studio_ids: [],
    };
    mocks.periodStatuses.set('2026-11', 'LOCKED');

    const res = await patchCalendarRoute(
      makePatchReq({
        studioId: 'graviora',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        item: {
          id: 'pay-nov-move',
          date: '2026-12-08',
          title: 'Honor Freelance Illustrator',
          category: 'Freelance',
          amount: 2500000,
          status: 'Pending',
        },
      })
    );

    expect(res.status).toBe(403);
    const novAfter = mocks.appSettingsStore.get(
      'payment_calendar:2026-11:graviora'
    )?.value as { items: Array<{ id: string }> };
    expect(novAfter.items).toHaveLength(2);
  });

  it('allows Tier 1 to move into a LOCKED target period and preserves existing target rows + rapid sequential moves', async () => {
    mocks.callerState.profile = {
      ...mocks.callerState.profile,
      tier: 1,
      studio_ids: ['graviora'],
      finance_studio_ids: ['graviora'],
    };
    mocks.periodStatuses.set('2026-12', 'LOCKED');

    const res1 = await patchCalendarRoute(
      makePatchReq({
        studioId: 'graviora',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        item: {
          id: 'pay-nov-move',
          date: '2026-12-08',
          title: 'Honor Freelance Illustrator',
          category: 'Freelance',
          amount: 2500000,
          status: 'Pending',
        },
      })
    );
    expect(res1.status).toBe(200);

    // Rapid sequential edit on another item in 2026-11 moved into 2026-12
    const res2 = await patchCalendarRoute(
      makePatchReq({
        studioId: 'graviora',
        sourcePeriodKey: '2026-11',
        targetPeriodKey: '2026-12',
        item: {
          id: 'pay-nov-1',
          date: '2026-12-20',
          title: 'Sewa VPS Dipindah',
          category: 'Subscription',
          amount: 500000,
          status: 'Paid',
        },
      })
    );
    expect(res2.status).toBe(200);

    const json2 = (await res2.json()) as {
      sourceItems: Array<{ id: string }>;
      targetItems: Array<{ id: string }>;
    };
    expect(json2.sourceItems).toEqual([]);
    expect(json2.targetItems.map((i) => i.id)).toEqual([
      'pay-dec-1',
      'pay-nov-move',
      'pay-dec-2',
      'pay-nov-1',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Kritis #5 Tests
// ---------------------------------------------------------------------------
describe('Kritis #5 — Restore non-login studio_talents in Payroll Database API', () => {
  beforeEach(() => {
    mocks.talentsState.selectedColumnsHistory = [];
    mocks.talentsState.forcedError = null;
    mocks.callerState.authLastSignInAt = new Date().toISOString();
    mocks.callerState.profile = {
      id: 'user-tier1',
      auth_user_id: 'auth-tier1',
      email: 'tanyafendiardha@gmail.com',
      full_name: 'Fendi Ardha',
      tier: 1,
      studio_ids: ['graviora'],
      finance_studio_ids: ['graviora'],
      household_access: ['santer'],
      is_active: true,
      session_revoked_at: null,
    };
  });

  it('loads non-login studio_talents cleanly in single-studio GET without querying non-existent email column', async () => {
    const req = new NextRequest(
      'http://localhost/api/payroll-database?studioId=graviora'
    );
    const res = await getPayrollDatabaseRoute(req);
    expect(res.status).toBe(200);

    const json = (await res.json()) as {
      ok: boolean;
      hrSynced: boolean;
      warnings?: string[];
      database: {
        members: Array<{ name: string; role: string }>;
      };
    };

    expect(json.ok).toBe(true);
    expect(json.hrSynced).toBe(true);
    expect(json.warnings).toBeUndefined();
    expect(mocks.talentsState.selectedColumnsHistory.length).toBeGreaterThan(0);
    for (const cols of mocks.talentsState.selectedColumnsHistory) {
      expect(/\bemail\b/i.test(cols)).toBe(false);
    }

    const memberNames = json.database.members.map((m) => m.name);
    expect(memberNames).toContain('Rina Artist');
    expect(memberNames).toContain('Budi Colorist');
  });

  it('loads studio_talents in consolidated ?studioId=ALL mode without 42703 column error', async () => {
    const req = new NextRequest(
      'http://localhost/api/payroll-database?studioId=ALL'
    );
    const res = await getPayrollDatabaseRoute(req);
    expect(res.status).toBe(200);

    const json = (await res.json()) as {
      ok: boolean;
      warnings?: string[];
      summaries: Record<string, { cpmIdr: number; koordinatorName: string }>;
    };

    expect(json.ok).toBe(true);
    expect(json.warnings).toBeUndefined();
    expect(json.summaries.graviora).toBeDefined();
    expect(json.summaries.graviora.koordinatorName).toBe('Bahar Sukoco');
    for (const cols of mocks.talentsState.selectedColumnsHistory) {
      expect(/\bemail\b/i.test(cols)).toBe(false);
    }
  });

  it('logs and surfaces query errors in warnings instead of silently swallowing them', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.talentsState.forcedError = {
      code: '42501',
      message: 'permission denied for relation studio_talents',
    };

    try {
      const req = new NextRequest(
        'http://localhost/api/payroll-database?studioId=graviora'
      );
      const res = await getPayrollDatabaseRoute(req);
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        ok: boolean;
        hrSynced: boolean;
        warnings?: string[];
      };

      expect(json.ok).toBe(true);
      expect(json.hrSynced).toBe(false);
      expect(json.warnings).toEqual([
        'studio_talents: permission denied for relation studio_talents',
      ]);
      expect(errSpy).toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });
});
