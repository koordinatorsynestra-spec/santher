import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CANONICAL_STUDIO_SLUGS } from '@/lib/rbac-scope';
import {
  STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE,
  STUDIO_STATUSES_SETTINGS_KEY,
  filterActiveOperationalStudios,
  filterActiveStudios,
  getActiveStudioIds,
  getArchivedStudioSlugs,
  getHrMemberArchiveState,
  getHrTalentArchiveState,
  isStudioArchived,
  isUserHeldByArchivedStudio,
  normalizeStudioStatus,
  normalizeStudioStatusMap,
  type StudioStatusMap,
} from '@/lib/studio-archive-guard';
import {
  STUDIO_LIST,
  STUDIO_SLUG_LIST,
  buildDefaultWorkspaceStore,
  formatIDR,
  mergeDbStudiosIntoState,
  resolveClampedStudioForViewer,
  safeIDR,
  type ViewerProfile,
} from '@/lib/workspace-store';
import {
  buildExecutiveUnitsFromStore,
  buildGeneralReportExportPackage,
} from '@/lib/executive-report-engine';
import { computeLiveHrTotalTeamMembers } from '@/lib/hr-roster-utils';
import { computeOverviewScaleSummary } from '@/lib/monthly-deck-templates';
import type { DbStudioRow } from '@/lib/supabase/live-sync';

interface MockAuthDbState {
  authUser: {
    id: string;
    email: string;
    last_sign_in_at: string;
  } | null;
  users: Array<Record<string, unknown>>;
  studioStatuses: StudioStatusMap;
  verifyOtpCalls: number;
}

const mockHolder = vi.hoisted(() => ({
  state: null as MockAuthDbState | null,
}));

function makeMockSupabaseClient() {
  const getState = () => mockHolder.state!;
  return {
    auth: {
      async getUser() {
        const s = getState();
        if (!s.authUser) {
          return { data: { user: null }, error: { message: 'No session' } };
        }
        return { data: { user: s.authUser }, error: null };
      },
      async verifyOtp({ email }: { email: string }) {
        const s = getState();
        s.verifyOtpCalls += 1;
        const matched = s.users.find(
          (u) => String(u.email ?? '').toLowerCase() === email.toLowerCase()
        );
        if (!matched) {
          return { data: { user: null }, error: { message: 'Invalid OTP' } };
        }
        return {
          data: {
            user: {
              id: String(matched.auth_user_id ?? `auth-${matched.id}`),
              email,
              last_sign_in_at: new Date().toISOString(),
            },
          },
          error: null,
        };
      },
      async signOut() {
        return { error: null };
      },
    },
    from(table: string) {
      let eqCol = '';
      let eqVal: unknown = null;
      let orExpr = '';

      const execute = async () => {
        const s = getState();
        if (table === 'app_settings') {
          if (eqCol === 'key' && eqVal === STUDIO_STATUSES_SETTINGS_KEY) {
            return {
              data: {
                key: STUDIO_STATUSES_SETTINGS_KEY,
                value: s.studioStatuses,
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }

        if (table === 'users') {
          const rows = s.users.filter((row) => {
            if (eqCol) return row[eqCol] === eqVal;
            if (orExpr) {
              const emailMatch = orExpr.match(/email\.eq\.([^,]+)/);
              const authMatch = orExpr.match(/auth_user_id\.eq\.([^,]+)/);
              const byEmail =
                emailMatch &&
                String(row.email ?? '').toLowerCase() ===
                  emailMatch[1].toLowerCase();
              const byAuth =
                authMatch && String(row.auth_user_id ?? '') === authMatch[1];
              return Boolean(byEmail || byAuth);
            }
            return true;
          });
          return { data: rows, error: null };
        }

        return { data: [], error: null };
      };

      const chain = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          eqCol = col;
          eqVal = val;
          return chain;
        },
        or(expr: string) {
          orExpr = expr;
          return chain;
        },
        limit() {
          return execute();
        },
        maybeSingle() {
          return execute().then((res) => ({
            data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
            error: res.error,
          }));
        },
        update() {
          return chain;
        },
        single() {
          return execute().then((res) => ({
            data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
            error: res.error,
          }));
        },
      };
      return chain;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => makeMockSupabaseClient(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => makeMockSupabaseClient(),
}));

import { POST as requestOtpPost } from '@/app/api/auth/request-otp/route';
import { POST as verifyOtpPost } from '@/app/api/auth/verify-otp/route';
import { GET as authMeGet } from '@/app/api/auth/me/route';

describe('Studio Archive Persistence, Cascading HR & Login Hold Guard', () => {
  beforeEach(() => {
    const recentIso = new Date().toISOString();
    mockHolder.state = {
      verifyOtpCalls: 0,
      studioStatuses: {
        synestra: 'Arsip',
      },
      authUser: {
        id: 'auth-held-1',
        email: 'admin.synestra@santer.local',
        last_sign_in_at: recentIso,
      },
      users: [
        {
          id: 'usr-tier1',
          auth_user_id: 'auth-tier1',
          email: 'tanyafendiardha@gmail.com',
          full_name: 'Fendi Ardha',
          role_label: 'Super Admin',
          division: 'Manajemen',
          tier: 1,
          studio_ids: [...CANONICAL_STUDIO_SLUGS],
          finance_studio_ids: [...CANONICAL_STUDIO_SLUGS],
          assigned_account_ids: [],
          is_active: true,
          session_revoked_at: null,
        },
        {
          id: 'usr-held-synestra',
          auth_user_id: 'auth-held-1',
          email: 'admin.synestra@santer.local',
          full_name: 'Admin Synestra',
          role_label: 'Admin',
          division: 'Operasional',
          tier: 4,
          studio_ids: ['synestra'],
          finance_studio_ids: [],
          assigned_account_ids: ['acc-syn-1'],
          is_active: true,
          session_revoked_at: null,
        },
        {
          id: 'usr-multi-active',
          auth_user_id: 'auth-multi-1',
          email: 'finance.multi@santer.local',
          full_name: 'Finance Multi',
          role_label: 'Finance',
          division: 'Keuangan',
          tier: 4,
          studio_ids: ['synestra', 'imajiro', 'clove'],
          finance_studio_ids: ['synestra', 'imajiro', 'clove'],
          assigned_account_ids: [],
          is_active: true,
          session_revoked_at: null,
        },
      ],
    };
  });

  it('persists Arsip status cleanly across DbStudioRow & store hydration without reverting to Aktif', () => {
    expect(normalizeStudioStatus('Arsip')).toBe('Arsip');
    expect(normalizeStudioStatus('archived')).toBe('Arsip');
    expect(normalizeStudioStatus(false)).toBe('Arsip');
    expect(normalizeStudioStatus('Aktif')).toBe('Aktif');

    const normalizedMap = normalizeStudioStatusMap({
      Graviora: 'Arsip',
      imajiro: 'Aktif',
      Synestra: 'Arsip',
    });
    expect(normalizedMap).toEqual({
      graviora: 'Arsip',
      imajiro: 'Aktif',
      synestra: 'Arsip',
    });

    const baseState = buildDefaultWorkspaceStore();
    expect(baseState.studioProfiles['Synestra']?.status).toBe('Aktif');
    expect(baseState.studioProfiles['Graviora']?.status).toBe('Aktif');

    const dbStudios: DbStudioRow[] = [
      {
        id: 'synestra',
        name: 'Synestra',
        unit_type: 'Studio',
        rumah_usaha: 'Santer',
        niche: 'Illustration',
        markets: ['VGen'],
        coordinator_name: 'Aqila Nofal Aflakhi',
        logo_url: null,
        status: 'Arsip',
      },
      {
        id: 'imajiro',
        name: 'Imajiro',
        unit_type: 'Studio',
        rumah_usaha: 'Santer',
        niche: 'Live2D',
        markets: ['VGen'],
        coordinator_name: 'Dewansyah Putra',
        logo_url: null,
        status: 'Aktif',
      },
    ];

    const statusMap: StudioStatusMap = {
      synestra: 'Arsip',
      imajiro: 'Aktif',
      clove: 'Aktif',
      graviora: 'Arsip',
    };

    const hydratedState = mergeDbStudiosIntoState(baseState, dbStudios, statusMap);

    // Explicitly hydrated DB studios & seed-merged Santer units retain Arsip/Aktif
    expect(hydratedState.studioProfiles['Synestra']?.status).toBe('Arsip');
    expect(hydratedState.studioProfiles['Graviora']?.status).toBe('Arsip');
    expect(hydratedState.studioProfiles['Imajiro']?.status).toBe('Aktif');
    expect(hydratedState.studioProfiles['Clove']?.status).toBe('Aktif');

    // Re-hydrating even with empty dbStudios array + live statusMap still preserves Arsip
    const rehydratedEmptyDb = mergeDbStudiosIntoState(baseState, [], statusMap);
    expect(rehydratedEmptyDb.studioProfiles['Synestra']?.status).toBe('Arsip');
    expect(getArchivedStudioSlugs(rehydratedEmptyDb.studioProfiles)).toEqual([
      'graviora',
      'synestra',
    ]);
  });

  it('cascades archived studios to exclusive HR staff & talents and holds login', () => {
    const statusMap: StudioStatusMap = {
      synestra: 'Arsip',
      imajiro: 'Aktif',
    };

    const exclusiveAdmin = {
      tier: 4,
      roleLabel: 'Admin',
      division: 'Operasional',
      studioSlugs: ['synestra'],
      financeSlugs: [],
      assignedAccounts: ['acc-syn-1'],
      isActive: true,
    };

    const exclusiveKoor = {
      tier: 3,
      role_label: 'Koordinator',
      division: 'Operasional',
      studio_ids: ['synestra'],
      finance_studio_ids: [],
      is_active: true,
    };

    expect(isStudioArchived('Synestra', statusMap)).toBe(true);
    expect(isStudioArchived('Imajiro', statusMap)).toBe(false);
    expect(isUserHeldByArchivedStudio(exclusiveAdmin, statusMap)).toBe(true);
    expect(isUserHeldByArchivedStudio(exclusiveKoor, statusMap)).toBe(true);

    expect(getHrMemberArchiveState(exclusiveAdmin, statusMap)).toEqual({
      isArchived: true,
      reason: 'studio_archived',
      archivedStudioSlugs: ['synestra'],
    });

    expect(
      getHrTalentArchiveState(
        { studio_id: 'synestra', is_active: true },
        statusMap
      )
    ).toEqual({
      isArchived: true,
      reason: 'studio_archived',
      archivedStudioSlugs: ['synestra'],
    });

    expect(
      getHrTalentArchiveState(
        { studio_id: 'imajiro', is_active: true },
        statusMap
      )
    ).toEqual({
      isArchived: false,
      reason: 'active',
      archivedStudioSlugs: [],
    });
  });

  it('never locks out Tier 1 Super Admins, global Manajemen, or multi-studio users with >= 1 active studio', () => {
    const allArchived: StudioStatusMap = Object.fromEntries(
      CANONICAL_STUDIO_SLUGS.map((slug) => [slug, 'Arsip' as const])
    );

    const tier1SuperAdmin = {
      tier: 1,
      role_label: 'Super Admin',
      division: 'Manajemen',
      studio_ids: [...CANONICAL_STUDIO_SLUGS],
      finance_studio_ids: [...CANONICAL_STUDIO_SLUGS],
      is_active: true,
    };
    const tier2GlobalManajemen = {
      tier: 2,
      role_label: 'Manajemen',
      division: 'Executive',
      studio_ids: [...CANONICAL_STUDIO_SLUGS],
      finance_studio_ids: [],
      is_active: true,
    };

    expect(isUserHeldByArchivedStudio(tier1SuperAdmin, allArchived)).toBe(false);
    expect(isUserHeldByArchivedStudio(tier2GlobalManajemen, allArchived)).toBe(
      false
    );
    expect(
      getHrMemberArchiveState(tier1SuperAdmin, allArchived).isArchived
    ).toBe(false);
    expect(
      getHrMemberArchiveState(tier2GlobalManajemen, allArchived).isArchived
    ).toBe(false);

    // Multi-studio Finance PIC with 1 archived + 2 active studios stays allowed & active list hides archived unit
    const partialStatusMap: StudioStatusMap = {
      synestra: 'Arsip',
      imajiro: 'Aktif',
      clove: 'Aktif',
    };
    const multiFinanceUser = {
      tier: 4,
      role_label: 'Finance',
      division: 'Keuangan',
      studio_ids: ['synestra', 'imajiro', 'clove'],
      finance_studio_ids: ['synestra', 'imajiro', 'clove'],
      is_active: true,
    };

    expect(isUserHeldByArchivedStudio(multiFinanceUser, partialStatusMap)).toBe(
      false
    );
    expect(
      filterActiveOperationalStudios(
        ['synestra', 'imajiro', 'clove'],
        partialStatusMap
      )
    ).toEqual(['imajiro', 'clove']);

    // Manajemen Santer: allowed when >= 1 studio active, held ONLY when ALL 4 Santer units are Arsip
    const kepalaUnitSanter = {
      tier: 2,
      role_label: 'Kepala Unit Santer',
      division: 'Manajemen',
      studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
      finance_studio_ids: [],
      is_active: true,
    };

    const threeArchivedStatus: StudioStatusMap = {
      synestra: 'Arsip',
      imajiro: 'Arsip',
      clove: 'Arsip',
      graviora: 'Aktif',
    };
    expect(isUserHeldByArchivedStudio(kepalaUnitSanter, threeArchivedStatus)).toBe(
      false
    );
    expect(
      filterActiveOperationalStudios(
        ['synestra', 'imajiro', 'clove', 'graviora'],
        threeArchivedStatus
      )
    ).toEqual(['graviora']);

    const fourArchivedStatus: StudioStatusMap = {
      synestra: 'Arsip',
      imajiro: 'Arsip',
      clove: 'Arsip',
      graviora: 'Arsip',
    };
    expect(isUserHeldByArchivedStudio(kepalaUnitSanter, fourArchivedStatus)).toBe(
      true
    );
  });

  it('restores studio-held staff on unarchive without reactivating individually resigned/inactive people', () => {
    const activeStaff = {
      tier: 4,
      roleLabel: 'Admin',
      studioSlugs: ['synestra'],
      isActive: true,
    };
    const resignedStaff = {
      tier: 4,
      roleLabel: 'Admin',
      studioSlugs: ['synestra'],
      isActive: false,
    };
    const activeTalent = { studio_id: 'synestra', is_active: true };
    const resignedTalent = { studio_id: 'synestra', is_active: false };

    const archivedMap: StudioStatusMap = { synestra: 'Arsip' };
    expect(getHrMemberArchiveState(activeStaff, archivedMap).reason).toBe(
      'studio_archived'
    );
    expect(getHrMemberArchiveState(resignedStaff, archivedMap).reason).toBe(
      'manual_inactive'
    );
    expect(getHrTalentArchiveState(activeTalent, archivedMap).reason).toBe(
      'studio_archived'
    );
    expect(getHrTalentArchiveState(resignedTalent, archivedMap).reason).toBe(
      'manual_inactive'
    );

    // Unarchive Synestra -> activeStaff & activeTalent return to 'active';
    // resignedStaff & resignedTalent stay 'manual_inactive'!
    const unarchivedMap: StudioStatusMap = { synestra: 'Aktif' };
    expect(getHrMemberArchiveState(activeStaff, unarchivedMap)).toEqual({
      isArchived: false,
      reason: 'active',
      archivedStudioSlugs: [],
    });
    expect(isUserHeldByArchivedStudio(activeStaff, unarchivedMap)).toBe(false);

    expect(getHrMemberArchiveState(resignedStaff, unarchivedMap)).toEqual({
      isArchived: true,
      reason: 'manual_inactive',
      archivedStudioSlugs: [],
    });
    expect(getHrTalentArchiveState(activeTalent, unarchivedMap)).toEqual({
      isArchived: false,
      reason: 'active',
      archivedStudioSlugs: [],
    });
    expect(getHrTalentArchiveState(resignedTalent, unarchivedMap)).toEqual({
      isArchived: true,
      reason: 'manual_inactive',
      archivedStudioSlugs: [],
    });
  });

  it('enforces studio_archived login hold & active session revocation across /api/auth/* routes', async () => {
    // 1. POST /api/auth/request-otp blocks studio-held user with 403 before sending OTP
    const reqOtpRes = await requestOtpPost(
      new NextRequest('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin.synestra@santer.local' }),
      })
    );
    expect(reqOtpRes.status).toBe(403);
    const reqOtpJson = await reqOtpRes.json();
    expect(reqOtpJson.code).toBe('studio_archived');
    expect(reqOtpJson.error).toBe(STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE);

    // 2. POST /api/auth/verify-otp blocks studio-held user with 403 BEFORE verifyOtp() executes
    const verifyHeldRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin.synestra@santer.local',
          token: '123456',
        }),
      })
    );
    expect(verifyHeldRes.status).toBe(403);
    const verifyHeldJson = await verifyHeldRes.json();
    expect(verifyHeldJson.code).toBe('studio_archived');
    expect(verifyHeldJson.error).toBe(STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE);
    expect(mockHolder.state!.verifyOtpCalls).toBe(0);

    // 3. Multi-studio user with active studios CAN verify OTP & receives active studios first
    const verifyMultiRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'finance.multi@santer.local',
          token: '123456',
        }),
      })
    );
    expect(verifyMultiRes.status).toBe(200);
    const verifyMultiJson = await verifyMultiRes.json();
    expect(verifyMultiJson.ok).toBe(true);
    expect(verifyMultiJson.user.studio_ids).toEqual(['imajiro', 'clove']);

    // 4. GET /api/auth/me revokes active session (HTTP 401 code: studio_archived) for studio-held user
    const meHeldRes = await authMeGet();
    expect(meHeldRes.status).toBe(401);
    const meHeldJson = await meHeldRes.json();
    expect(meHeldJson.code).toBe('studio_archived');
    expect(meHeldJson.error).toBe(STUDIO_ARCHIVED_LOGIN_HOLD_MESSAGE);

    // 5. GET /api/auth/me permits Tier 1 Super Admin even when studios are archived
    mockHolder.state!.authUser = {
      id: 'auth-tier1',
      email: 'tanyafendiardha@gmail.com',
      last_sign_in_at: new Date().toISOString(),
    };
    const meTier1Res = await authMeGet();
    expect(meTier1Res.status).toBe(200);
    const meTier1Json = await meTier1Res.json();
    expect(meTier1Json.ok).toBe(true);
  });

  it('strictly excludes archived studios for ALL roles (including Tier 1) across helpers, auto-fallback & navigation chrome, while keeping /dashboard/admin unfiltered', () => {
    const statusMap: StudioStatusMap = {
      synestra: 'Arsip',
      graviora: 'Arsip',
    };

    const activeSlugs = getActiveStudioIds(statusMap);
    expect(activeSlugs).toHaveLength(2);
    expect(activeSlugs).not.toContain('synestra');
    expect(activeSlugs).not.toContain('graviora');
    expect(activeSlugs).toEqual(['imajiro', 'clove']);

    const activeNames = filterActiveStudios(STUDIO_LIST, statusMap);
    expect(activeNames).toHaveLength(2);
    expect(activeNames).not.toContain('Synestra');
    expect(activeNames).not.toContain('Graviora');
    expect(activeNames).toEqual(['Imajiro', 'Clove']);

    const tier1Viewer: ViewerProfile = {
      id: 'tier1-test',
      label: 'Super Admin',
      roles: ['Super Admin'],
      role: 'Super Admin',
      name: 'Fendi Ardha',
      allowedStudios: [...STUDIO_SLUG_LIST],
      isCustomTier: 1,
    };

    // Tier 1 cached on an archived studio immediately falls back to the first active studio ('imajiro', never 'synestra')
    const clampedTier1Studio = resolveClampedStudioForViewer(
      tier1Viewer,
      'synestra',
      statusMap
    );
    expect(clampedTier1Studio).toBe('imajiro');
    expect(clampedTier1Studio).toBe(
      filterActiveStudios(STUDIO_SLUG_LIST, statusMap)[0]
    );
    expect(clampedTier1Studio).not.toBe('synestra');

    // Dynamic Island & Dashboard Layout never bypass archive filtering via includeArchived
    const dynamicIslandSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/dynamic-island-toolbar.tsx'),
      'utf8'
    );
    const layoutSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/dashboard/layout.tsx'),
      'utf8'
    );
    const adminSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/dashboard/admin/page.tsx'),
      'utf8'
    );

    expect(dynamicIslandSrc).not.toContain('includeArchived');
    expect(dynamicIslandSrc).not.toContain('opt.isArchived');
    expect(layoutSrc).not.toContain('includeArchived');
    // Super Admin panel keeps full STUDIO_LIST visibility for unarchiving
    expect(adminSrc).toContain('STUDIO_LIST');
  });

  it('excludes archived studios from executive units, overview scale, live headcount & full report exports while preserving DB seed integrity', () => {
    const statusMap: StudioStatusMap = {
      synestra: 'Arsip',
      graviora: 'Arsip',
    };

    const baseState = buildDefaultWorkspaceStore();
    const stateWithArchive = mergeDbStudiosIntoState(baseState, [], statusMap);

    // Super Admin still has all 4 units in studioProfiles for unarchiving
    expect(Object.keys(stateWithArchive.studioProfiles)).toHaveLength(4);
    expect(stateWithArchive.studioProfiles['Synestra']?.status).toBe('Arsip');

    // Executive units builder excludes archived units cleanly
    const activeUnits = buildExecutiveUnitsFromStore({
      studioIds: STUDIO_LIST,
      records: stateWithArchive.records,
      activeMonth: stateWithArchive.activeMonth,
      fxRate: stateWithArchive.fxRate,
      renstraByStudio: stateWithArchive.renstraByStudio,
      studioProfiles: stateWithArchive.studioProfiles,
    });
    expect(activeUnits).toHaveLength(2);
    expect(activeUnits.map((u) => u.studioId)).not.toContain('Synestra');
    expect(activeUnits.map((u) => u.studioId)).not.toContain('Graviora');

    // Unfiltered 4-unit baseline for equity/revenue comparison
    const all4Units = buildExecutiveUnitsFromStore({
      studioIds: STUDIO_LIST,
      records: stateWithArchive.records,
      activeMonth: stateWithArchive.activeMonth,
      fxRate: stateWithArchive.fxRate,
      renstraByStudio: stateWithArchive.renstraByStudio,
    });
    expect(all4Units).toHaveLength(4);

    // Live HR headcount omits exclusive archived-studio staff & talents
    const liveHeadcount = computeLiveHrTotalTeamMembers({
      members: [
        {
          id: 'u-tier1',
          email: 'tanyafendiardha@gmail.com',
          full_name: 'Fendi Ardha',
          tier: 1,
          role_label: 'Super Admin',
          division: 'Manajemen',
          studio_ids: [...CANONICAL_STUDIO_SLUGS],
          is_active: true,
        },
        {
          id: 'u-active-ima',
          email: 'admin.imajiro@santer.local',
          full_name: 'Admin Imajiro',
          tier: 4,
          role_label: 'Admin',
          studio_ids: ['imajiro'],
          is_active: true,
        },
        {
          id: 'u-arch-syn',
          email: 'admin.synestra@santer.local',
          full_name: 'Admin Synestra',
          tier: 4,
          role_label: 'Admin',
          studio_ids: ['synestra'],
          is_active: true,
        },
      ],
      talents: [
        {
          id: 't-active-ima',
          studio_id: 'imajiro',
          full_name: 'Talent Imajiro',
          is_active: true,
        },
        {
          id: 't-arch-grav',
          studio_id: 'graviora',
          full_name: 'Talent Graviora',
          is_active: true,
        },
      ],
      studioProfiles: stateWithArchive.studioProfiles,
    });
    expect(liveHeadcount).toBe(3);

    const activeEquitySum = safeIDR(
      activeUnits.reduce((s, u) => s + u.totalEquity, 0)
    );
    const activeCpmSum = safeIDR(activeUnits.reduce((s, u) => s + u.cpmIdr, 0));

    const overviewScale = computeOverviewScaleSummary({
      units: activeUnits,
      totalKasEkuitasIdr: activeEquitySum,
      totalCpmIdr: activeCpmSum,
      totalTeamMembers: liveHeadcount,
    });
    expect(overviewScale.totalUnits).toBe(2);
    expect(overviewScale.studioCount).toBe(2);
    expect(overviewScale.projectCount).toBe(0);
    expect(overviewScale.splitBadgeLabel).toBe('2 Studio');

    // Defensive filtering in buildGeneralReportExportPackage even if raw 4 units were passed
    const exportPkg = buildGeneralReportExportPackage({
      selectedModules: [
        'cover_global',
        'omset_rekap',
        'kas_ekuitas',
        'studio_ff_notes',
      ],
      units: all4Units,
      activeMonth: stateWithArchive.activeMonth,
      fxRate: stateWithArchive.fxRate,
      viewerName: 'Fendi Ardha',
      viewerRole: 'Super Admin',
      studioProfiles: stateWithArchive.studioProfiles,
      totalTeamMembers: liveHeadcount,
    });

    // CSV contains 2 active studio rows + 1 TOTAL row, ZERO archived units
    expect(exportPkg.csvRows).toHaveLength(3);
    const csvUnitNames = exportPkg.csvRows.map((r) => String(r.Unit));
    expect(csvUnitNames).not.toContain('Synestra');
    expect(csvUnitNames).not.toContain('Graviora');

    // Studio slides strictly match 2 active units
    const studioDetailSlides = exportPkg.slides.filter(
      (s) => s.layout === 'studio_detail'
    );
    expect(studioDetailSlides).toHaveLength(2);

    // Overview slide reflects 2 active units & filtered headcount
    const overviewSlide = exportPkg.slides.find((s) => s.id === 'overview-page');
    expect(overviewSlide?.overviewData?.bottomCards[0]?.badge).toBe('2 Unit');
    expect(overviewSlide?.overviewData?.bottomCards[1]?.value).toBe('3 Anggota');

    // Kas + Ekuitas slide excludes archived studios from rows and total
    const kasSlide = exportPkg.slides.find((s) => s.id === 'kas-equity-summary');
    expect(kasSlide?.tables?.[0]?.rows).toHaveLength(2);
    expect(kasSlide?.heroCards?.[0]?.value).toBe(formatIDR(activeEquitySum));
  });
});
