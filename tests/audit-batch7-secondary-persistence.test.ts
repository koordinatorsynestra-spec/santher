import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearInvoiceDraftFromSession,
  clearPayslipDraftFromSession,
  INVOICE_FORM_DRAFT_SESSION_KEY,
  loadPayslipDraftFromSession,
  PAYSLIP_FORM_DRAFT_SESSION_KEY,
  PENDING_LTK_INVOICE_DRAFT_KEY_SHARED,
  resetStudioExtrasClientSequences,
  resolveInitialInvoiceDraftFromSession,
  saveInvoiceDraftToSession,
  savePayslipDraftToSession,
  saveStudioExtrasToServer,
  type SessionStorageLike,
} from '@/lib/workspace-store';

const mocks = vi.hoisted(() => {
  interface MockAppSetting {
    key: string;
    value: unknown;
    updated_by?: string | null;
    updated_at?: string | null;
  }

  const callerState = {
    authenticated: true,
    profile: {
      id: 'user-tier2-santer',
      auth_user_id: 'auth-tier2-santer',
      email: 'manajemen@santer.local',
      full_name: 'Manajemen Santer',
      tier: 2,
      studio_ids: ['imajiro', 'clove'],
      finance_studio_ids: ['imajiro', 'clove'],
      household_access: ['santer'],
      is_active: true,
      session_revoked_at: null as string | null,
    },
    lastSignInAt: new Date().toISOString(),
  };

  const state = {
    periodStatuses: new Map<string, 'OPEN' | 'LOCKED'>(),
    appSettings: new Map<string, MockAppSetting>(),
    operations: [] as string[],
  };

  const resetFixtures = () => {
    callerState.authenticated = true;
    callerState.profile = {
      id: 'user-tier2-santer',
      auth_user_id: 'auth-tier2-santer',
      email: 'manajemen@santer.local',
      full_name: 'Manajemen Santer',
      tier: 2,
      studio_ids: ['imajiro', 'clove'],
      finance_studio_ids: ['imajiro', 'clove'],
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
    state.operations = [];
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
            in: async (_col: string, keys: string[]) => ({
              data: keys
                .map((k) => state.appSettings.get(k))
                .filter((v): v is MockAppSetting => Boolean(v)),
              error: null,
            }),
          }),
          upsert: async (rows: MockAppSetting | MockAppSetting[]) => {
            const list = Array.isArray(rows) ? rows : [rows];
            for (const row of list) {
              state.operations.push(`upsert:app_settings:${row.key}`);
              state.appSettings.set(row.key, row);
            }
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table queried in test mock: ${table}`);
    },
  });

  const makeServerClient = () => ({
    auth: {
      getUser: async () =>
        callerState.authenticated
          ? {
              data: {
                user: {
                  id: callerState.profile.auth_user_id,
                  email: callerState.profile.email,
                  last_sign_in_at: callerState.lastSignInAt,
                },
              },
              error: null,
            }
          : {
              data: { user: null },
              error: { message: 'Auth session missing' },
            },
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

import { GET, PUT } from '@/app/api/ops/studio-extras/route';

function makeJsonPutRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/ops/studio-extras', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeGetRequest(periodKey: string, studioId: string): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/ops/studio-extras?periodKey=${encodeURIComponent(
      periodKey
    )}&studioId=${encodeURIComponent(studioId)}`,
    { method: 'GET' }
  );
}

function createMemorySessionStorage(): SessionStorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(Array.from(map.entries())),
  };
}

describe('Batch 7 — Secondary Persistence, Studio Extras API & Draft Retention', () => {
  beforeEach(() => {
    mocks.resetFixtures();
    resetStudioExtrasClientSequences();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('enforces auth (401), strict input validation (400), and canonical alias parity', async () => {
    mocks.callerState.authenticated = false;
    const unauthRes = await GET(makeGetRequest('2026-11', 'imajiro'));
    expect(unauthRes.status).toBe(401);

    mocks.callerState.authenticated = true;
    const badPeriodRes = await GET(makeGetRequest('November 2026', 'imajiro'));
    expect(badPeriodRes.status).toBe(400);

    const badStudioRes = await GET(makeGetRequest('2026-11', 'studio-palsu'));
    expect(badStudioRes.status).toBe(400);

    // Canonical normalization parity: display name/case `Clove` resolves to `clove` cleanly
    const putAliasRes = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-11',
        studioId: 'Clove',
        extras: {
          ffAdditionalNotes: [{ id: 'n1', text: 'Catatan Clove via alias' }],
        },
      })
    );
    expect(putAliasRes.status).toBe(200);
    const putJson = (await putAliasRes.json()) as {
      ok: boolean;
      studioId: string;
    };
    expect(putJson.studioId).toBe('clove');
    expect(
      mocks.state.appSettings.has('studio_extras:2026-11:clove')
    ).toBe(true);

    // Tier 1 reading via `Synestra` display name resolves to `synestra`
    mocks.callerState.profile.tier = 1;
    const putSynRes = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-11',
        studioId: 'Synestra',
        extras: {
          ffAdditionalNotes: [{ id: 'n-syn', text: 'Catatan Synestra' }],
        },
      })
    );
    expect(putSynRes.status).toBe(200);
    const getSynRes = await GET(makeGetRequest('2026-11', 'synestra'));
    const getSynJson = (await getSynRes.json()) as {
      studioId: string;
      extras: { ffAdditionalNotes?: Array<{ id: string; text: string }> };
    };
    expect(getSynJson.studioId).toBe('synestra');
    expect(getSynJson.extras.ffAdditionalNotes?.[0]?.text).toBe(
      'Catatan Synestra'
    );
  });

  it('enforces 4-tier RBAC and finance_studio_ids boundaries on GET and PUT', async () => {
    // Tier 2 Manajemen manages imajiro & clove; synestra is denied 403
    const crossGet = await GET(makeGetRequest('2026-11', 'synestra'));
    expect(crossGet.status).toBe(403);

    const crossPut = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-11',
        studioId: 'synestra',
        extras: { nominalIdrOverrides: { acc1: 12_000_000 } },
      })
    );
    expect(crossPut.status).toBe(403);

    // Regular Tier 4 (no finance_studio_ids) can GET own studio, denied 403 on PUT
    mocks.callerState.profile = {
      ...mocks.callerState.profile,
      id: 'user-tier4-admin',
      tier: 4,
      studio_ids: ['imajiro'],
      finance_studio_ids: [],
    };
    const t4Get = await GET(makeGetRequest('2026-11', 'imajiro'));
    expect(t4Get.status).toBe(200);

    const t4Put = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-11',
        studioId: 'imajiro',
        extras: { nominalIdrOverrides: { acc1: 99_000_000 } },
      })
    );
    expect(t4Put.status).toBe(403);

    // Tier 4 WITH finance_studio_ids allowed PUT on that finance-scoped studio
    mocks.callerState.profile.finance_studio_ids = ['clove'];
    const t4FinancePut = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-11',
        studioId: 'clove',
        extras: { nominalIdrOverrides: { accClove: 18_500_000 } },
      })
    );
    expect(t4FinancePut.status).toBe(200);
  });

  it('fails closed on LOCKED or missing monthly_periods for non-Tier-1 callers', async () => {
    // 2026-10 is LOCKED
    const lockedPut = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-10',
        studioId: 'imajiro',
        extras: { ffAdditionalNotes: [{ id: 'x', text: 'Bypass lock' }] },
      })
    );
    expect(lockedPut.status).toBe(403);
    expect(mocks.state.operations).toHaveLength(0);

    // Missing period 2027-01 fails closed as LOCKED
    const missingPut = await PUT(
      makeJsonPutRequest({
        periodKey: '2027-01',
        studioId: 'imajiro',
        extras: { dailyParams: { monthlyTargetUsd: 5000 } },
      })
    );
    expect(missingPut.status).toBe(403);
    expect(mocks.state.operations).toHaveLength(0);

    // Tier 1 can still save administrative adjustments on LOCKED period
    mocks.callerState.profile.tier = 1;
    const t1LockedPut = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-10',
        studioId: 'imajiro',
        extras: { ffAdditionalNotes: [{ id: 'n-t1', text: 'Audit OK' }] },
      })
    );
    expect(t1LockedPut.status).toBe(200);
  });

  it('persists and non-destructively merges all 6 secondary inputs + studio_custom_platforms', async () => {
    // 1. FF Notes + nominalIdrOverrides
    const res1 = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-12',
        studioId: 'imajiro',
        extras: {
          ffAdditionalNotes: [
            { id: 'note-1', text: 'Tagihan software masuk termin 2' },
          ],
          nominalIdrOverrides: {
            'acc-ima-1': 24_500_000,
          },
        },
      })
    );
    expect(res1.status).toBe(200);

    // 2. Daily Sheet: overtimeLogs (isApproved toggle), adminPerformance + artistPerformance (notes & rating), dailyParams
    const res2 = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-12',
        studioId: 'imajiro',
        extras: {
          overtimeLogs: [
            {
              id: 'ot-1',
              studioId: 'Imajiro',
              memberName: 'Nadia',
              role: 'Artist',
              date: '2026-12-03',
              hours: 4,
              projectNote: 'Rigging Rush',
              ratePerHourIDR: 50000,
              totalOvertimeIDR: 200000,
              isApproved: false,
            },
          ],
          adminPerformance: [
            {
              id: 'adm-perf-ima-1',
              studioId: 'Imajiro',
              adminName: 'Rara',
              accountId: 'acc-ima-1',
              accountName: 'Imajiro VGen',
              targetUSD: 1500,
              bonusPoolIDR: 2_000_000,
              sharePct: 60,
              notes: 'Respons inbox cepat',
              rating: 5,
            },
          ],
          artistPerformance: [
            {
              id: 'art-perf-ima-1',
              studioId: 'Imajiro',
              artistName: 'Nadia',
              role: 'Lead Illustrator',
              targetUSD: 900,
              bonusPoolIDR: 1_500_000,
              sharePct: 50,
              notes: 'Kualitas rendering stabil',
              rating: 4,
            },
          ],
          dailyParams: {
            monthlyTargetUsd: 3500,
            commissionRatePct: 7.5,
            perfKursOverride: 16850,
          },
        },
      })
    );
    expect(res2.status).toBe(200);

    // 3. Monthly Report: monthlyHistoricalOverrides + customPlatforms
    const res3 = await PUT(
      makeJsonPutRequest({
        periodKey: '2026-12',
        studioId: 'imajiro',
        extras: {
          monthlyHistoricalOverrides: {
            '2026-09': { 'acc-ima-1': 1420.5 },
            '2026-10': { 'acc-ima-1': 1680.25 },
          },
        },
        customPlatforms: ['Gumroad', 'Booth.pm', 'gumroad'],
      })
    );
    expect(res3.status).toBe(200);

    // GET back full round-trip and confirm ZERO sections were clobbered!
    const getRes = await GET(makeGetRequest('2026-12', 'imajiro'));
    expect(getRes.status).toBe(200);
    const payload = (await getRes.json()) as {
      ok: boolean;
      persisted: boolean;
      extras: {
        ffAdditionalNotes: Array<{ id: string; text: string }>;
        nominalIdrOverrides: Record<string, number>;
        overtimeLogs: Array<{ id: string; isApproved: boolean }>;
        adminPerformance: Array<{ id: string; notes?: string; rating?: number }>;
        artistPerformance: Array<{ id: string; notes?: string; rating?: number }>;
        dailyParams: {
          monthlyTargetUsd: number;
          commissionRatePct: number;
          perfKursOverride: number | null;
        };
        monthlyHistoricalOverrides: Record<string, Record<string, number>>;
      };
      customPlatforms: string[];
    };

    expect(payload.ok).toBe(true);
    expect(payload.persisted).toBe(true);
    expect(payload.extras.ffAdditionalNotes).toEqual([
      { id: 'note-1', text: 'Tagihan software masuk termin 2' },
    ]);
    expect(payload.extras.nominalIdrOverrides).toEqual({
      'acc-ima-1': 24_500_000,
    });
    expect(payload.extras.overtimeLogs[0]?.isApproved).toBe(false);
    expect(payload.extras.adminPerformance[0]).toMatchObject({
      notes: 'Respons inbox cepat',
      rating: 5,
    });
    expect(payload.extras.artistPerformance[0]).toMatchObject({
      notes: 'Kualitas rendering stabil',
      rating: 4,
    });
    expect(payload.extras.dailyParams).toEqual({
      monthlyTargetUsd: 3500,
      commissionRatePct: 7.5,
      perfKursOverride: 16850,
    });
    expect(payload.extras.monthlyHistoricalOverrides).toEqual({
      '2026-09': { 'acc-ima-1': 1420.5 },
      '2026-10': { 'acc-ima-1': 1680.25 },
    });
    expect(payload.customPlatforms).toEqual(['Gumroad', 'Booth.pm']);
  });

  it('marks older out-of-order save responses stale via monotonic sequence guard', async () => {
    let resolveFirst!: (val: Response) => void;
    let callCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              periodKey: '2026-12',
              studioId: 'synestra',
              persisted: true,
              extras: { ffAdditionalNotes: [{ id: 'n2', text: 'Edit Newer' }] },
              customPlatforms: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      })
    );

    const p1 = saveStudioExtrasToServer({
      periodKey: '2026-12',
      studioId: 'Synestra',
      patch: { ffAdditionalNotes: [{ id: 'n1', text: 'Edit Older' }] },
    });
    const p2 = saveStudioExtrasToServer({
      periodKey: '2026-12',
      studioId: 'Synestra',
      patch: { ffAdditionalNotes: [{ id: 'n2', text: 'Edit Newer' }] },
    });

    const res2 = await p2;
    expect(res2.ok).toBe(true);
    expect(res2.stale).toBe(false);

    resolveFirst(
      new Response(
        JSON.stringify({
          ok: true,
          periodKey: '2026-12',
          studioId: 'synestra',
          persisted: true,
          extras: { ffAdditionalNotes: [{ id: 'n1', text: 'Edit Older' }] },
          customPlatforms: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res1 = await p1;
    expect(res1.ok).toBe(true);
    expect(res1.stale).toBe(true);
  });

  it('preserves Invoice LTK & Payslip drafts across refresh and clears ONLY on export or Reset Draft', () => {
    const storage = createMemorySessionStorage();
    const ltkPayload = {
      studioId: 'Graviora',
      accountId: 'acc-grav-ltk',
      accountName: 'Graviora LTK',
      periodKey: '2026-12',
      periodLabel: 'Desember 2026',
      currency: 'IDR' as const,
      fxRate: 16500,
      recipientName: 'PT Studio Klien',
      projectRef: 'Bundle LTK Des',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-08',
      items: [
        {
          id: 'item-1',
          description: 'Fullbody Rigging',
          briefName: 'Client A',
          qty: 1,
          unitPrice: 2_500_000,
          unitPriceUsd: 151.52,
          source: 'order' as const,
          sourceRowId: 'ord-1',
          clientName: 'Client A',
        },
      ],
    };

    storage.setItem(
      PENDING_LTK_INVOICE_DRAFT_KEY_SHARED,
      JSON.stringify(ltkPayload)
    );

    // Initial mount loads LTK handoff WITHOUT deleting PENDING_LTK_INVOICE_DRAFT_KEY_SHARED
    const firstMount = resolveInitialInvoiceDraftFromSession(storage);
    expect(firstMount.source).toBe('ltk_handoff');
    expect(storage.getItem(PENDING_LTK_INVOICE_DRAFT_KEY_SHARED)).not.toBeNull();

    if (firstMount.source === 'ltk_handoff') {
      saveInvoiceDraftToSession(
        {
          invoice: {
            invoiceNumber: 'INV-LTK-2026',
            projectName: firstMount.ltkDraft.projectRef,
            senderStudio: 'Graviora Studio',
            senderEmail: 'billing@graviora.santer.local',
            invoiceDate: firstMount.ltkDraft.invoiceDate,
            dueDate: firstMount.ltkDraft.dueDate,
            recipientCustom: 'PT Studio Klien Edited',
            recipientEmail: 'ap@klien.id',
            currency: 'IDR',
            taxPercent: 0,
            bankName: 'BCA',
            bankAccountNumber: '1234567890',
            bankAccountHolder: 'Santer Workspace',
            notes: 'Catatan tambahan invoice',
            items: firstMount.ltkDraft.items.map((it) => ({
              id: it.id,
              description: it.description,
              briefName: it.briefName,
              qty: it.qty,
              unitPrice: it.unitPrice,
            })),
          },
          ltkSourceSignature: firstMount.ltkSourceSignature,
          updatedAt: '2026-12-02T01:00:00.000Z',
        },
        storage
      );
    }

    // Refresh / second mount preserves edited draft instead of wiping
    const afterRefresh = resolveInitialInvoiceDraftFromSession(storage);
    expect(afterRefresh.source).toBe('session_draft');
    if (afterRefresh.source === 'session_draft') {
      expect(afterRefresh.draft.invoice.recipientCustom).toBe(
        'PT Studio Klien Edited'
      );
      expect(afterRefresh.draft.invoice.invoiceNumber).toBe('INV-LTK-2026');
    }

    // Payslip draft also survives refresh cleanly
    savePayslipDraftToSession(
      {
        studioId: 'Imajiro',
        period: 'Desember 2026',
        activePresetId: 'staff-1',
        form: {
          name: 'Nadia',
          role: 'Lead Artist',
          studio: 'Imajiro',
          period: 'Desember 2026',
        },
        payslipItems: [
          {
            id: 'gaji-pokok',
            label: 'Gaji Pokok',
            amount: 4_500_000,
            type: 'earning',
            enabled: true,
          },
        ],
        recipientBankInfo: 'BCA 0987654321 a.n Nadia',
        slipCityDate: 'Yogyakarta, 02 Desember 2026',
        updatedAt: '2026-12-02T01:05:00.000Z',
      },
      storage
    );
    const restoredPayslip = loadPayslipDraftFromSession(storage);
    expect(restoredPayslip?.form.name).toBe('Nadia');
    expect(restoredPayslip?.payslipItems[0]?.amount).toBe(4_500_000);

    // Explicit Export or Reset Draft clears stored draft completely
    clearInvoiceDraftFromSession(storage);
    expect(storage.getItem(INVOICE_FORM_DRAFT_SESSION_KEY)).toBeNull();
    expect(storage.getItem(PENDING_LTK_INVOICE_DRAFT_KEY_SHARED)).toBeNull();

    clearPayslipDraftFromSession(storage);
    expect(storage.getItem(PAYSLIP_FORM_DRAFT_SESSION_KEY)).toBeNull();
  });
});
