import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeAdminSharePercentages,
  filterGroupedAdminTargetsForViewer,
  groupAdminTargetsByPerson,
  resolveTargetForAccountView,
  sumUniqueAdminTargets,
  updateAdminPersonTarget,
  type GroupedAdminTargetRow,
} from '@/lib/admin-target-sync';
import {
  buildDefaultWorkspaceStore,
  computeZeroRefPerformance,
  getSafeStudioMonthlyRecord,
  type InboxProgressEntry,
  type OrderProgressEntry,
  type StudioAccount,
} from '@/lib/workspace-store';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const mockVerifyActiveApiCaller = vi.fn();
const mockReadPeriodLockStatus = vi.fn();
const mockCreateAdminClient = vi.fn();

vi.mock('@/lib/api-caller-auth', () => ({
  verifyActiveApiCaller: () => mockVerifyActiveApiCaller(),
  readPeriodLockStatus: (...args: unknown[]) => mockReadPeriodLockStatus(...args),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}));

import { GET as getAdminMaintenance } from '@/app/api/admin/maintenance/route';
import { PUT as putStudioExtras } from '@/app/api/ops/studio-extras/route';

function makeMockSupabaseAdmin(
  initialRows: Array<{ key: string; value: unknown }> = []
) {
  const upserts: Array<{
    table: string;
    rows: Array<{ key: string; value: unknown; updated_by: string | null }>;
  }> = [];

  const supabaseAdmin = {
    from(table: string) {
      return {
        select() {
          return {
            in() {
              return Promise.resolve({ data: initialRows, error: null });
            },
          };
        },
        upsert(
          rows: Array<{ key: string; value: unknown; updated_by: string | null }>
        ) {
          upserts.push({ table, rows });
          return Promise.resolve({ error: null });
        },
      };
    },
  };

  return { supabaseAdmin, upserts };
}

function makePutRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/ops/studio-extras', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Admin Per-Person Target Sync, UUID updated_by & Strict Tier <= 3 RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadPeriodLockStatus.mockResolvedValue('OPEN');
  });

  it('Task 1: PUT /api/ops/studio-extras writes a valid UUID (or null) to app_settings.updated_by and NEVER caller full_name', async () => {
    const { supabaseAdmin, upserts } = makeMockSupabaseAdmin();
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Aqila Nofal Aflakhi',
      callerProfile: {
        id: '11111111-1111-4111-8111-111111111111',
        auth_user_id: '22222222-2222-4222-8222-222222222222',
        email: 'aqilanaufal45@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        tier: 1,
        studio_ids: ['all'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    const req = makePutRequest({
      periodKey: '2026-12',
      studioId: 'synestra',
      extras: {
        dailyParams: { monthlyTargetUsd: 3500 },
        adminPerformance: [
          {
            id: 'adm-perf-synestra-ajeng',
            studioId: 'Synestra',
            personKey: 'user:ajeng-id',
            adminName: 'Ajeng Dwi Manggiasih',
            accountId: 'acc-pinkkurina',
            accountName: 'Pinkkurina, Tasyakura',
            accountIds: ['acc-pinkkurina', 'acc-tasyakura'],
            accountNames: ['Pinkkurina', 'Tasyakura'],
            targetUSD: 2000,
            bonusPoolIDR: 1650000,
            sharePct: 50,
          },
        ],
      },
      customPlatforms: ['VGen', 'Ko-fi'],
    });

    const res = await putStudioExtras(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok?: boolean;
      extras?: { adminPerformance?: Array<{ accountIds?: string[] }> };
    };
    expect(json.ok).toBe(true);
    expect(json.extras?.adminPerformance?.[0]?.accountIds).toEqual([
      'acc-pinkkurina',
      'acc-tasyakura',
    ]);

    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.table).toBe('app_settings');
    for (const row of upserts[0]?.rows ?? []) {
      expect(row.updated_by).not.toBe('Aqila Nofal Aflakhi');
      expect(UUID_PATTERN.test(String(row.updated_by))).toBe(true);
    }

    // Fallback check: non-UUID id/auth_user_id must fall back cleanly to null (never full_name)
    upserts.length = 0;
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Aqila Nofal Aflakhi',
      callerProfile: {
        id: 'not-a-uuid',
        auth_user_id: null,
        email: 'aqilanaufal45@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        tier: 1,
        studio_ids: ['all'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    const resFallback = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: { dailyParams: { monthlyTargetUsd: 3500 } },
      })
    );
    expect(resFallback.status).toBe(200);
    expect(upserts[0]?.rows[0]?.updated_by).toBeNull();
  });

  it('Task 4: PUT /api/ops/studio-extras denies Tier 4 (even Finance PIC) from editing targets/performance (403) while allowing Tier 3 (200)', async () => {
    const { supabaseAdmin, upserts } = makeMockSupabaseAdmin();
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Ajeng Dwi Manggiasih',
      callerProfile: {
        id: '33333333-3333-4333-8333-333333333333',
        auth_user_id: '44444444-4444-4444-8444-444444444444',
        email: 'ajeng@santer.workspace',
        full_name: 'Ajeng Dwi Manggiasih',
        tier: 4,
        studio_ids: ['synestra'],
        finance_studio_ids: ['synestra'],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    // Tier 4 attempting to mutate adminPerformance -> 403 Forbidden
    const resAdminPerf = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          adminPerformance: [
            {
              id: 'adm-1',
              studioId: 'Synestra',
              adminName: 'Ajeng Dwi Manggiasih',
              accountId: 'acc-pinkkurina',
              accountName: 'Pinkkurina',
              targetUSD: 500,
              bonusPoolIDR: 1650000,
            },
          ],
        },
      })
    );
    expect(resAdminPerf.status).toBe(403);
    expect(upserts).toHaveLength(0);

    // Tier 4 attempting to mutate dailyParams.monthlyTargetUsd -> 403 Forbidden
    const resTarget = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: { dailyParams: { monthlyTargetUsd: 900 } },
      })
    );
    expect(resTarget.status).toBe(403);
    expect(upserts).toHaveLength(0);

    // Tier 4 attempting to mutate artistPerformance -> 403 Forbidden
    const resArtist = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          artistPerformance: [
            {
              id: 'art-1',
              studioId: 'Synestra',
              artistName: 'Artist A',
              role: 'Artist',
              targetUSD: 400,
              bonusPoolIDR: 1000000,
            },
          ],
        },
      })
    );
    expect(resArtist.status).toBe(403);
    expect(upserts).toHaveLength(0);

    // Tier 4 logging overtimeLogs in assigned studio -> 200 OK
    const resOvertime = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          overtimeLogs: [
            {
              id: 'ot-1',
              studioId: 'Synestra',
              memberName: 'Ajeng Dwi Manggiasih',
              role: 'Admin',
              date: '2026-12-03',
              hours: 2,
              projectNote: 'Rush client',
              ratePerHourIDR: 50000,
              totalOvertimeIDR: 100000,
              isApproved: false,
            },
          ],
        },
      })
    );
    expect(resOvertime.status).toBe(200);
    expect(upserts).toHaveLength(1);

    // Tier 3 (Second Line / Koordinator) updating adminPerformance + dailyParams -> 200 OK
    upserts.length = 0;
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Koordinator Synestra',
      callerProfile: {
        id: '55555555-5555-4555-8555-555555555555',
        auth_user_id: '66666666-6666-4666-8666-666666666666',
        email: 'koor@santer.workspace',
        full_name: 'Koordinator Synestra',
        tier: 3,
        studio_ids: ['synestra'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    const resTier3 = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          dailyParams: { monthlyTargetUsd: 3500 },
          adminPerformance: [
            {
              id: 'adm-ajeng',
              studioId: 'Synestra',
              personKey: 'user:ajeng',
              adminName: 'Ajeng Dwi Manggiasih',
              accountId: 'acc-pinkkurina',
              accountName: 'Pinkkurina, Tasyakura',
              accountIds: ['acc-pinkkurina', 'acc-tasyakura'],
              accountNames: ['Pinkkurina', 'Tasyakura'],
              targetUSD: 2000,
              bonusPoolIDR: 1650000,
              sharePct: 50,
            },
          ],
        },
      })
    );
    expect(resTier3.status).toBe(200);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.rows[0]?.updated_by).toBe(
      '55555555-5555-4555-8555-555555555555'
    );
  });

  it('Task 4 (Anti-Domino): Tier 4 Admin saving overtimeLogs with echoed unchanged adminPerformance/dailyParams returns 200 and preserves DB targets', async () => {
    const persistedAdminPerf = [
      {
        id: 'adm-perf-synestra-ajeng',
        studioId: 'Synestra',
        personKey: 'user:33333333-3333-4333-8333-333333333333',
        adminUserId: '33333333-3333-4333-8333-333333333333',
        adminName: 'Ajeng Dwi Manggiasih',
        accountId: 'acc-pinkkurina',
        accountName: 'Pinkkurina, Tasyakura',
        accountIds: ['acc-pinkkurina', 'acc-tasyakura'],
        accountNames: ['Pinkkurina', 'Tasyakura'],
        targetUSD: 2000,
        bonusPoolIDR: 1650000,
        sharePct: 50,
      },
    ];
    const persistedDailyParams = {
      monthlyTargetUsd: 3500,
      commissionRatePct: 5,
    };

    const { supabaseAdmin, upserts } = makeMockSupabaseAdmin([
      {
        key: 'studio_extras:2026-12:synestra',
        value: {
          adminPerformance: persistedAdminPerf,
          dailyParams: persistedDailyParams,
        },
      },
    ]);

    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Ajeng Dwi Manggiasih',
      callerProfile: {
        id: '33333333-3333-4333-8333-333333333333',
        auth_user_id: '44444444-4444-4444-8444-444444444444',
        email: 'ajeng@santer.workspace',
        full_name: 'Ajeng Dwi Manggiasih',
        tier: 4,
        studio_ids: ['synestra'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    const res = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          overtimeLogs: [
            {
              id: 'ot-tier4-1',
              studioId: 'Synestra',
              memberName: 'Ajeng Dwi Manggiasih',
              role: 'Admin',
              date: '2026-12-03',
              hours: 3,
              projectNote: 'Follow-up client malam',
              ratePerHourIDR: 50000,
              totalOvertimeIDR: 150000,
              isApproved: false,
            },
          ],
          // Echoing exact persisted restricted fields must NOT trigger false 403
          adminPerformance: persistedAdminPerf,
          dailyParams: { monthlyTargetUsd: 3500 },
        },
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok?: boolean;
      extras?: {
        overtimeLogs?: Array<{ id: string }>;
        adminPerformance?: Array<{ targetUSD: number }>;
        dailyParams?: { monthlyTargetUsd?: number; commissionRatePct?: number };
      };
    };
    expect(json.ok).toBe(true);
    expect(json.extras?.overtimeLogs).toHaveLength(1);
    expect(json.extras?.adminPerformance?.[0]?.targetUSD).toBe(2000);
    expect(json.extras?.dailyParams?.monthlyTargetUsd).toBe(3500);
    expect(json.extras?.dailyParams?.commissionRatePct).toBe(5);
    expect(upserts).toHaveLength(1);
  });

  it('Task 4 (Anti-Domino): Tier 4 Finance PIC saving ffAdditionalNotes & nominalIdrOverrides returns 200, while modifying adminPerformance target returns 403', async () => {
    const persistedAdminPerf = [
      {
        id: 'adm-perf-synestra-ajeng',
        studioId: 'Synestra',
        personKey: 'user:33333333-3333-4333-8333-333333333333',
        adminName: 'Ajeng Dwi Manggiasih',
        accountId: 'acc-pinkkurina',
        accountName: 'Pinkkurina, Tasyakura',
        accountIds: ['acc-pinkkurina', 'acc-tasyakura'],
        accountNames: ['Pinkkurina', 'Tasyakura'],
        targetUSD: 2000,
        bonusPoolIDR: 1650000,
        sharePct: 50,
      },
    ];

    const { supabaseAdmin, upserts } = makeMockSupabaseAdmin([
      {
        key: 'studio_extras:2026-12:synestra',
        value: {
          adminPerformance: persistedAdminPerf,
          dailyParams: { monthlyTargetUsd: 2000 },
        },
      },
    ]);

    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Najma Keuangan',
      callerProfile: {
        id: '77777777-7777-4777-8777-777777777777',
        auth_user_id: '88888888-8888-4888-8888-888888888888',
        email: 'najma@santer.workspace',
        full_name: 'Najma Keuangan',
        tier: 4,
        studio_ids: [],
        finance_studio_ids: ['synestra'],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    const resAllowed = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          ffAdditionalNotes: [{ id: 'note-1', text: 'Rekonsiliasi bank selesai' }],
          nominalIdrOverrides: { 'acc-pinkkurina': 21000000 },
          adminPerformance: persistedAdminPerf,
        },
      })
    );
    expect(resAllowed.status).toBe(200);
    const allowedJson = (await resAllowed.json()) as {
      ok?: boolean;
      extras?: {
        ffAdditionalNotes?: Array<{ id: string; text: string }>;
        nominalIdrOverrides?: Record<string, number>;
        adminPerformance?: Array<{ targetUSD: number }>;
      };
    };
    expect(allowedJson.ok).toBe(true);
    expect(allowedJson.extras?.ffAdditionalNotes?.[0]?.text).toBe(
      'Rekonsiliasi bank selesai'
    );
    expect(allowedJson.extras?.nominalIdrOverrides?.['acc-pinkkurina']).toBe(
      21000000
    );
    expect(allowedJson.extras?.adminPerformance?.[0]?.targetUSD).toBe(2000);
    expect(upserts).toHaveLength(1);

    // Attempting to alter adminPerformance targetUSD from 2000 -> 999 MUST return 403
    upserts.length = 0;
    const resDenied = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          ffAdditionalNotes: [{ id: 'note-1', text: 'Rekonsiliasi bank selesai' }],
          adminPerformance: [
            {
              ...persistedAdminPerf[0],
              targetUSD: 999,
            },
          ],
        },
      })
    );
    expect(resDenied.status).toBe(403);
    expect(upserts).toHaveLength(0);
  });

  it('Task 2: groups Performa Admin Marketing strictly 1 row per person (Ajeng = Pinkkurina+Tasyakura, Citra = Ravier+Viora) with combined revenue & non-duplicated Share %', () => {
    const store = buildDefaultWorkspaceStore();
    const baseRecord = getSafeStudioMonthlyRecord(
      store,
      'November 2026',
      'Synestra'
    );

    const accounts: StudioAccount[] = [
      {
        ...baseRecord.accounts[0]!,
        id: 'acc-pinkkurina',
        name: 'Pinkkurina / Ajeng',
        platform: 'VGen',
        adminName: 'Ajeng Dwi Manggiasih',
        picUserId: 'user-ajeng',
        w1: 600,
        w2: 600,
        w3: 0,
        w4: 0,
      },
      {
        ...baseRecord.accounts[0]!,
        id: 'acc-tasyakura',
        name: 'Tasyakura / Ajeng',
        platform: 'VGen',
        adminName: 'Ajeng Dwi Manggiasih',
        picUserId: 'user-ajeng',
        w1: 500,
        w2: 600,
        w3: 0,
        w4: 0,
      },
      {
        ...baseRecord.accounts[0]!,
        id: 'acc-ravier',
        name: 'Ravier / Citra',
        platform: 'VGen',
        adminName: 'Citra Kirana',
        picUserId: 'user-citra',
        w1: 400,
        w2: 300,
        w3: 0,
        w4: 0,
      },
      {
        ...baseRecord.accounts[0]!,
        id: 'acc-viora',
        name: 'Viora / Citra',
        platform: 'Ko-fi',
        adminName: 'Citra Kirana',
        picUserId: 'user-citra',
        w1: 250,
        w2: 250,
        w3: 0,
        w4: 0,
      },
    ];

    const studioUsers = [
      {
        id: 'user-ajeng',
        full_name: 'Ajeng Dwi Manggiasih',
        assigned_account_ids: ['acc-pinkkurina', 'acc-tasyakura'],
        is_active: true,
      },
      {
        id: 'user-citra',
        full_name: 'Citra Kirana',
        assigned_account_ids: ['acc-ravier', 'acc-viora'],
        is_active: true,
      },
    ];

    // Legacy saved per-account targets must collapse cleanly into 1 row per PIC
    const grouped = groupAdminTargetsByPerson({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      accounts,
      studioUsers,
      savedTargets: [
        {
          id: 'legacy-1',
          studioId: 'Synestra',
          adminName: 'Ajeng Dwi Manggiasih',
          accountId: 'acc-pinkkurina',
          accountName: 'Pinkkurina',
          targetUSD: 2000,
          bonusPoolIDR: 1650000,
          sharePct: 50,
        },
        {
          id: 'legacy-2',
          studioId: 'Synestra',
          adminName: 'Ajeng Dwi Manggiasih',
          accountId: 'acc-tasyakura',
          accountName: 'Tasyakura',
          targetUSD: 2000,
          bonusPoolIDR: 1650000,
          sharePct: 50,
        },
      ],
    });

    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.adminName).toBe('Ajeng Dwi Manggiasih');
    expect(grouped[0]?.accountIds).toEqual(['acc-pinkkurina', 'acc-tasyakura']);
    expect(grouped[0]?.accountNames).toEqual(['Pinkkurina', 'Tasyakura']);
    expect(grouped[0]?.targetUSD).toBe(2000);

    expect(grouped[1]?.adminName).toBe('Citra Kirana');
    expect(grouped[1]?.accountIds).toEqual(['acc-ravier', 'acc-viora']);
    expect(grouped[1]?.accountNames).toEqual(['Ravier', 'Viora']);

    const totalShare = grouped.reduce((s, r) => s + r.sharePct, 0);
    expect(totalShare).toBe(100);

    const inboxEntries: InboxProgressEntry[] = [
      {
        id: 'inb-1',
        studioId: 'Synestra',
        accountId: 'acc-pinkkurina',
        week: 1,
        date: '2026-11-05',
        clientName: 'Client P1',
        product: 'Art',
        agreedValueUSD: 1200,
        realValueUSD: 1200,
        feePct: 0,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
      {
        id: 'inb-2',
        studioId: 'Synestra',
        accountId: 'acc-tasyakura',
        week: 2,
        date: '2026-11-12',
        clientName: 'Client T1',
        product: 'Rig',
        agreedValueUSD: 1100,
        realValueUSD: 1100,
        feePct: 0,
        status: 'Place Order',
        paymentMethod: 'VGen Payments',
      },
    ];
    const orderEntries: OrderProgressEntry[] = [];

    const perf = computeZeroRefPerformance({
      record: { ...baseRecord, accounts },
      orderEntries,
      inboxEntries,
      adminTargets: grouped,
      artistTargets: [],
      fxRate: 17000,
      commissionRatePct: 5,
    });

    expect(perf.adminRows).toHaveLength(2);
    // Ajeng combined revenue = Pinkkurina ($1,200) + Tasyakura ($1,100) = $2,300 vs single $2,000 target
    expect(perf.adminRows[0]?.revenueUSD).toBe(2300);
    expect(perf.adminRows[0]?.bonusQualified).toBe(true);
    expect(perf.adminRows[0]?.bonusIDR).toBe(Math.round(1650000 * 0.5));
    expect(perf.adminRows[0]?.komisiQualified).toBe(true);
    // Komisi = (2300 - 2000) * 5% * 17000 = 255,000 IDR
    expect(perf.adminRows[0]?.komisiIDR).toBe(255000);
    // Citra combined revenue = Ravier ($700) + Viora ($500) = $1,200
    expect(perf.adminRows[1]?.revenueUSD).toBe(1200);
  });

  it('Task 3: Single Source of Truth resolves Ajeng $2,000 on Pinkkurina & Tasyakura individually while counting $2,000 ONCE in Studio Total', () => {
    const accounts = [
      {
        id: 'acc-pinkkurina',
        name: 'Pinkkurina',
        platform: 'VGen',
        adminName: 'Ajeng Dwi Manggiasih',
        picUserId: 'user-ajeng',
      },
      {
        id: 'acc-tasyakura',
        name: 'Tasyakura',
        platform: 'VGen',
        adminName: 'Ajeng Dwi Manggiasih',
        picUserId: 'user-ajeng',
      },
      {
        id: 'acc-ravier',
        name: 'Ravier',
        platform: 'VGen',
        adminName: 'Citra Kirana',
        picUserId: 'user-citra',
      },
      {
        id: 'acc-viora',
        name: 'Viora',
        platform: 'VGen',
        adminName: 'Citra Kirana',
        picUserId: 'user-citra',
      },
    ];

    const groupedInitial = groupAdminTargetsByPerson({
      studioId: 'Synestra',
      studioSlug: 'synestra',
      accounts,
    });

    const afterAjengEdit = updateAdminPersonTarget(
      groupedInitial,
      'acc-pinkkurina',
      2000
    );
    const afterCitraEdit = updateAdminPersonTarget(
      afterAjengEdit,
      'acc-ravier',
      1500
    );

    const pinkkurinaTarget = resolveTargetForAccountView({
      accountId: 'acc-pinkkurina',
      accounts,
      groupedTargets: afterCitraEdit,
    });
    const tasyakuraTarget = resolveTargetForAccountView({
      accountId: 'acc-tasyakura',
      accounts,
      groupedTargets: afterCitraEdit,
    });
    const studioTotalTarget = resolveTargetForAccountView({
      accountId: 'ALL',
      accounts,
      groupedTargets: afterCitraEdit,
    });

    expect(pinkkurinaTarget.targetUsd).toBe(2000);
    expect(pinkkurinaTarget.accountCount).toBe(2);
    expect(pinkkurinaTarget.badgeLabel).toContain('Ajeng Dwi Manggiasih');
    expect(pinkkurinaTarget.badgeLabel).toContain('2 akun');

    // Synced automatically to second account managed by Ajeng!
    expect(tasyakuraTarget.targetUsd).toBe(2000);
    expect(tasyakuraTarget.accountCount).toBe(2);

    // Studio total counts Ajeng ($2,000) + Citra ($1,500) = $3,500 (NEVER $7,000 / double-counted)
    expect(studioTotalTarget.targetUsd).toBe(3500);
    expect(sumUniqueAdminTargets(afterCitraEdit)).toBe(3500);
  });

  it('Guards: Daily Sheet UI enforces Tier <= 3 for Target Bulanan and uses grouped targets across Weekly & Monthly views', () => {
    const dailySrc = fs.readFileSync(
      path.join(process.cwd(), 'app/dashboard/ops/daily/page.tsx'),
      'utf8'
    );
    const weeklySrc = fs.readFileSync(
      path.join(process.cwd(), 'app/dashboard/finance/weekly/page.tsx'),
      'utf8'
    );
    const monthlySrc = fs.readFileSync(
      path.join(process.cwd(), 'app/dashboard/finance/monthly/page.tsx'),
      'utf8'
    );

    expect(dailySrc).toContain('canEditTargets');
    expect(dailySrc).toContain('viewerTier <= 3');
    expect(dailySrc).toContain('groupAdminTargetsByPerson');
    expect(dailySrc).toContain('resolveTargetForAccountView');
    expect(dailySrc).toContain('computeAdminSharePercentages');
    expect(dailySrc).toContain('Target Studio');
    expect(weeklySrc).toContain('groupAdminTargetsByPerson');
    expect(weeklySrc).toContain('resolveTargetForAccountView');
    expect(weeklySrc).toContain('studioTargetUSDByStudio');
    expect(monthlySrc).toContain('groupAdminTargetsByPerson');
    expect(monthlySrc).toContain('resolveTargetForAccountView');
    expect(monthlySrc).toContain('studioTargetUSDByStudio');
  });

  it('Task 1 (Auto-Share & Studio Target): calculates % Share = Admin Target / Studio Target, detects under/over delta, and syncs studio ALL view', () => {
    const admins: GroupedAdminTargetRow[] = [
      {
        id: 'adm-1',
        studioId: 'Imajiro',
        personKey: 'user:adm-1',
        adminUserId: 'adm-1',
        adminName: 'Admin 1',
        accountId: 'acc-1',
        accountName: 'Acc 1',
        accountIds: ['acc-1'],
        accountNames: ['Acc 1'],
        targetUSD: 1000,
        bonusPoolIDR: 1650000,
        sharePct: 0,
      },
      {
        id: 'adm-2',
        studioId: 'Imajiro',
        personKey: 'user:adm-2',
        adminUserId: 'adm-2',
        adminName: 'Admin 2',
        accountId: 'acc-2',
        accountName: 'Acc 2',
        accountIds: ['acc-2'],
        accountNames: ['Acc 2'],
        targetUSD: 2000,
        bonusPoolIDR: 1650000,
        sharePct: 0,
      },
      {
        id: 'adm-3',
        studioId: 'Imajiro',
        personKey: 'user:adm-3',
        adminUserId: 'adm-3',
        adminName: 'Admin 3',
        accountId: 'acc-3',
        accountName: 'Acc 3',
        accountIds: ['acc-3'],
        accountNames: ['Acc 3'],
        targetUSD: 2400,
        bonusPoolIDR: 1650000,
        sharePct: 0,
      },
      {
        id: 'adm-4',
        studioId: 'Imajiro',
        personKey: 'user:adm-4',
        adminUserId: 'adm-4',
        adminName: 'Admin 4',
        accountId: 'acc-4',
        accountName: 'Acc 4',
        accountIds: ['acc-4'],
        accountNames: ['Acc 4'],
        targetUSD: 1000,
        bonusPoolIDR: 1650000,
        sharePct: 0,
      },
    ];

    const matched = computeAdminSharePercentages(admins, 6400);
    expect(matched.rows.map((r) => r.sharePct)).toEqual([15.6, 31.3, 37.5, 15.6]);
    expect(matched.totalSharePct).toBe(100);
    expect(matched.sumAdminTargetsUsd).toBe(6400);
    expect(matched.deltaUsd).toBe(0);
    expect(matched.status).toBe('matched');

    // Raising Studio Target to $7,000 dynamically lowers shares and flags -600 shortfall
    const under = computeAdminSharePercentages(admins, 7000);
    expect(under.rows.map((r) => r.sharePct)).toEqual([14.3, 28.6, 34.3, 14.3]);
    expect(under.status).toBe('under');
    expect(under.deltaUsd).toBe(-600);

    // Raising Admin 1 target to $1,400 dynamically updates shares and flags +400 excess vs $6,400
    const updatedAdmins = updateAdminPersonTarget(admins, 'acc-1', 1400);
    const over = computeAdminSharePercentages(updatedAdmins, 6400);
    expect(over.rows.map((r) => r.sharePct)).toEqual([21.9, 31.3, 37.5, 15.6]);
    expect(over.status).toBe('over');
    expect(over.deltaUsd).toBe(400);

    // Explicit Studio Target ($6,400) wins for ALL view when > 0, and falls back to admin sum ($6,800) when 0
    const studioExplicit = resolveTargetForAccountView({
      accountId: 'ALL',
      accounts: [{ id: 'acc-1', name: 'Acc 1' }],
      groupedTargets: updatedAdmins,
      studioTargetUsd: 6400,
    });
    expect(studioExplicit.targetUsd).toBe(6400);

    const studioFallback = resolveTargetForAccountView({
      accountId: 'ALL',
      accounts: [{ id: 'acc-1', name: 'Acc 1' }],
      groupedTargets: updatedAdmins,
      studioTargetUsd: 0,
    });
    expect(studioFallback.targetUsd).toBe(6800);

    // Zero denominator guard: never produces NaN or Infinity
    const zeroRows = admins.map((a) => ({ ...a, targetUSD: 0 }));
    const zeroCalc = computeAdminSharePercentages(zeroRows, 0);
    expect(zeroCalc.rows.every((r) => r.sharePct === 0)).toBe(true);
    expect(zeroCalc.status).toBe('unset');
  });

  it('Task 1 (Tier-4 Security Hardening): blocks same-first-name collision (Anisa Rahma vs Anisa Putri)', () => {
    const rows: GroupedAdminTargetRow[] = [
      {
        id: 'adm-anisa-r',
        studioId: 'Synestra',
        personKey: 'user:anisa-rahma',
        adminUserId: 'uid-anisa-r',
        adminName: 'Anisa Rahma',
        accountId: 'acc-anisa-r',
        accountName: 'Akun A',
        accountIds: ['acc-anisa-r'],
        accountNames: ['Akun A'],
        targetUSD: 1500,
        bonusPoolIDR: 1650000,
        sharePct: 50,
      },
      {
        id: 'adm-anisa-p',
        studioId: 'Synestra',
        personKey: 'user:anisa-putri',
        adminUserId: 'uid-anisa-p',
        adminName: 'Anisa Putri',
        accountId: 'acc-anisa-p',
        accountName: 'Akun B',
        accountIds: ['acc-anisa-p'],
        accountNames: ['Akun B'],
        targetUSD: 1500,
        bonusPoolIDR: 1650000,
        sharePct: 50,
      },
    ];

    const filtered = filterGroupedAdminTargetsForViewer(
      rows,
      { name: 'Anisa Rahma', email: 'anisa.rahma@santer.workspace', id: 'uid-anisa-r' },
      new Set(['acc-anisa-r']),
      true
    );

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.adminName).toBe('Anisa Rahma');

    // Even matched strictly by full name (without account ID overlap), Anisa Putri is NEVER returned for Anisa Rahma
    const byNameOnly = filterGroupedAdminTargetsForViewer(
      rows,
      { name: 'Anisa Rahma', id: 'other-id' },
      new Set(),
      true
    );
    expect(byNameOnly.map((r) => r.adminName)).toEqual(['Anisa Rahma']);
  });

  it('Task 3 (Audit Sweep): validates adminUserId UUID, reports persisted: false on no-op PUT, and omits updatedBy from public GET /api/admin/maintenance', async () => {
    const { supabaseAdmin, upserts } = makeMockSupabaseAdmin();
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin,
      actorLabel: 'Aqila Nofal Aflakhi',
      callerProfile: {
        id: '11111111-1111-4111-8111-111111111111',
        auth_user_id: '22222222-2222-4222-8222-222222222222',
        email: 'aqilanaufal45@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        tier: 1,
        studio_ids: ['all'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });

    // 1. Non-UUID adminUserId coerced to undefined, valid UUID preserved
    const validUuid = '33333333-3333-4333-8333-333333333333';
    const uuidRes = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {
          adminPerformance: [
            {
              id: 'adm-invalid-uid',
              studioId: 'Synestra',
              personKey: 'name:bad',
              adminUserId: 'not-a-uuid',
              adminName: 'Admin Bad Id',
              accountId: 'acc-1',
              accountName: 'Acc 1',
              targetUSD: 1000,
              bonusPoolIDR: 0,
              sharePct: 50,
            },
            {
              id: 'adm-valid-uid',
              studioId: 'Synestra',
              personKey: `user:${validUuid}`,
              adminUserId: validUuid,
              adminName: 'Admin Valid Id',
              accountId: 'acc-2',
              accountName: 'Acc 2',
              targetUSD: 1000,
              bonusPoolIDR: 0,
              sharePct: 50,
            },
          ],
        },
      })
    );
    expect(uuidRes.status).toBe(200);
    const uuidJson = (await uuidRes.json()) as {
      ok?: boolean;
      persisted?: boolean;
      extras?: {
        adminPerformance?: Array<{ id: string; adminUserId?: string | null }>;
      };
    };
    expect(uuidJson.persisted).toBe(true);
    expect(
      uuidJson.extras?.adminPerformance?.find((r) => r.id === 'adm-invalid-uid')
        ?.adminUserId
    ).toBeUndefined();
    expect(
      uuidJson.extras?.adminPerformance?.find((r) => r.id === 'adm-valid-uid')
        ?.adminUserId
    ).toBe(validUuid);

    // 2. Empty payload (no extras keys & no customPlatforms) still returns 400
    upserts.length = 0;
    const emptyRes = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: {},
      })
    );
    expect(emptyRes.status).toBe(400);
    expect(upserts).toHaveLength(0);

    // 2b. Real no-op PUT (Tier 4 echoing unchanged restricted adminPerformance with no permitted diff) returns 200 persisted: false & 0 upserts
    const existingAdminPerf = [
      {
        id: 'adm-valid-uid',
        studioId: 'Synestra',
        personKey: `user:${validUuid}`,
        adminUserId: validUuid,
        adminName: 'Admin Valid Id',
        accountId: 'acc-2',
        accountName: 'Acc 2',
        targetUSD: 1000,
        bonusPoolIDR: 0,
        sharePct: 50,
      },
    ];
    const { supabaseAdmin: noopAdmin, upserts: noopUpserts } =
      makeMockSupabaseAdmin([
        {
          key: 'studio_extras:2026-12:synestra',
          value: { adminPerformance: existingAdminPerf },
        },
      ]);
    mockVerifyActiveApiCaller.mockResolvedValue({
      ok: true,
      supabaseAdmin: noopAdmin,
      actorLabel: 'Admin Tier 4 Synestra',
      callerProfile: {
        id: '55555555-5555-4555-8555-555555555555',
        auth_user_id: '66666666-6666-4666-8666-666666666666',
        email: 'tier4@santer.workspace',
        full_name: 'Admin Tier 4 Synestra',
        tier: 4,
        studio_ids: ['synestra'],
        finance_studio_ids: [],
        household_access: [],
        is_active: true,
        session_revoked_at: null,
      },
    });
    const noopRes = await putStudioExtras(
      makePutRequest({
        periodKey: '2026-12',
        studioId: 'synestra',
        extras: { adminPerformance: existingAdminPerf },
      })
    );
    expect(noopRes.status).toBe(200);
    const noopJson = (await noopRes.json()) as {
      ok?: boolean;
      persisted?: boolean;
    };
    expect(noopJson.ok).toBe(true);
    expect(noopJson.persisted).toBe(false);
    expect(noopUpserts).toHaveLength(0);

    // 3. GET /api/admin/maintenance omits updatedBy from public JSON response
    mockCreateAdminClient.mockReturnValue({
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle() {
                    return Promise.resolve({
                      data: {
                        value: {
                          enabled: true,
                          title: 'Maintenance Terjadwal',
                          message: 'Update sistem',
                          estimatedEnd: '15 Menit',
                          updatedBy: 'aqilanaufal45@gmail.com',
                          updatedAt: '2026-12-04T00:00:00.000Z',
                        },
                      },
                      error: null,
                    });
                  },
                };
              },
            };
          },
        };
      },
    });

    const maintRes = await getAdminMaintenance();
    expect(maintRes.status).toBe(200);
    const maintJson = (await maintRes.json()) as {
      ok?: boolean;
      maintenance?: Record<string, unknown>;
    };
    expect(maintJson.ok).toBe(true);
    expect(maintJson.maintenance?.enabled).toBe(true);
    expect('updatedBy' in (maintJson.maintenance ?? {})).toBe(false);
  });
});
