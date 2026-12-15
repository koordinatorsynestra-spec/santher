import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPeriodLockStatus } from '@/lib/api-caller-auth';
import {
  hasStoragePathTraversal,
  isStorageProofObjectPath,
} from '@/lib/equity-proof-utils';

const mocks = vi.hoisted(() => {
  interface MockUser {
    id: string;
    auth_user_id: string | null;
    email: string;
    full_name: string;
    role_label: string;
    division: string;
    tier: number;
    studio_ids: string[];
    finance_studio_ids: string[];
    assigned_account_ids: string[];
    household_access: string[];
    avatar_url: string | null;
    is_active: boolean;
    session_revoked_at: string | null;
    hr_meta?: Record<string, unknown> | null;
  }

  interface MockAccount {
    id: string;
    studio_id: string;
    name: string;
    platform: string;
    status: string;
    monthly_target_usd: number;
    notes: string | null;
  }

  interface MockTalent {
    id: string;
    studio_id: string;
    hr_meta?: Record<string, unknown> | null;
  }

  interface MockHubPost {
    id: string;
    title: string;
    category: string;
    target_scope: string;
    target_studio?: string;
    is_pinned: boolean;
    description: string;
    drive_links: unknown[];
    attachments: unknown[];
    created_by: string;
    created_by_name: string;
    created_at: string;
    updated_at: string;
  }

  const callerState = {
    authUserId: 'auth-koor-grav',
    email: 'bahar@santer.local',
    lastSignInAt: new Date().toISOString(),
  };

  const state = {
    users: [] as MockUser[],
    accounts: [] as MockAccount[],
    talents: [] as MockTalent[],
    hubPosts: [] as MockHubPost[],
  };

  const resetFixtures = () => {
    callerState.authUserId = 'auth-koor-grav';
    callerState.email = 'bahar@santer.local';
    callerState.lastSignInAt = new Date().toISOString();

    state.users = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        auth_user_id: 'auth-tier1-fendi',
        email: 'tanyafendiardha@gmail.com',
        full_name: 'Fendi Ardha',
        role_label: 'Super Admin',
        division: 'Executive',
        tier: 1,
        studio_ids: ['synestra', 'graviora', 'imajiro', 'clove'],
        finance_studio_ids: [],
        assigned_account_ids: [],
        household_access: ['santer'],
        avatar_url: null,
        is_active: true,
        session_revoked_at: null,
        hr_meta: {
          documentFiles: {
            ktp: {
              fileName: 'ktp-fendi.pdf',
              dataUrl: 'hr-vault/11111111/ktp-fendi.pdf',
            },
          },
        },
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        auth_user_id: 'auth-tier2-mgmt',
        email: 'manajemen@santer.local',
        full_name: 'Manajemen Unit',
        role_label: 'Manajemen',
        division: 'Imajiro & Clove',
        tier: 2,
        studio_ids: ['imajiro', 'clove'],
        finance_studio_ids: [],
        assigned_account_ids: [],
        household_access: ['santer'],
        avatar_url: null,
        is_active: true,
        session_revoked_at: null,
        hr_meta: {},
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        auth_user_id: 'auth-koor-grav',
        email: 'bahar@santer.local',
        full_name: 'Bahar Sukoco',
        role_label: 'Koordinator',
        division: 'Graviora',
        tier: 3,
        studio_ids: ['graviora'],
        finance_studio_ids: [],
        assigned_account_ids: [],
        household_access: [],
        avatar_url: null,
        is_active: true,
        session_revoked_at: null,
        hr_meta: {},
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        auth_user_id: 'auth-adm-grav',
        email: 'admingrav@santer.local',
        full_name: 'Admin Graviora',
        role_label: 'Admin',
        division: 'Graviora',
        tier: 4,
        studio_ids: ['graviora'],
        finance_studio_ids: [],
        assigned_account_ids: ['acc-grav-1'],
        household_access: [],
        avatar_url: null,
        is_active: true,
        session_revoked_at: null,
        hr_meta: {
          documentFiles: {
            ktp: {
              fileName: 'ktp-grav.pdf',
              dataUrl: 'hr-vault/44444444/ktp-grav.pdf',
            },
          },
        },
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        auth_user_id: 'auth-adm-imajiro',
        email: 'adminimajiro@santer.local',
        full_name: 'Admin Imajiro',
        role_label: 'Admin',
        division: 'Imajiro',
        tier: 4,
        studio_ids: ['imajiro'],
        finance_studio_ids: [],
        assigned_account_ids: ['acc-imajiro-1'],
        household_access: [],
        avatar_url: null,
        is_active: true,
        session_revoked_at: null,
        hr_meta: {
          documentFiles: {
            ktp: {
              fileName: 'ktp-imajiro.pdf',
              dataUrl: 'hr-vault/55555555/ktp-imajiro.pdf',
            },
          },
        },
      },
    ];

    state.accounts = [
      {
        id: 'acc-grav-1',
        studio_id: 'graviora',
        name: 'Graviora VGen 1',
        platform: 'VGen',
        status: 'Active',
        monthly_target_usd: 1000,
        notes: null,
      },
      {
        id: 'acc-imajiro-1',
        studio_id: 'imajiro',
        name: 'Imajiro VGen 1',
        platform: 'VGen',
        status: 'Active',
        monthly_target_usd: 1500,
        notes: null,
      },
    ];

    state.talents = [
      {
        id: '66666666-6666-4666-8666-666666666666',
        studio_id: 'graviora',
        hr_meta: {
          documentFiles: {
            nda: {
              fileName: 'nda-grav-talent.pdf',
              dataUrl: 'hr-vault/66666666/nda-grav-talent.pdf',
            },
          },
        },
      },
      {
        id: '77777777-7777-4777-8777-777777777777',
        studio_id: 'imajiro',
        hr_meta: {
          documentFiles: {
            nda: {
              fileName: 'nda-imajiro-talent.pdf',
              dataUrl: 'hr-vault/77777777/nda-imajiro-talent.pdf',
            },
          },
        },
      },
    ];

    state.hubPosts = [
      {
        id: 'hub-global-1',
        title: 'Kebijakan Global Santer Workspace',
        category: 'Pengumuman',
        target_scope: 'global',
        target_studio: 'global',
        is_pinned: true,
        description: 'Info global',
        drive_links: [],
        attachments: [],
        created_by: '11111111-1111-4111-8111-111111111111',
        created_by_name: 'Fendi Ardha',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T00:00:00.000Z',
      },
      {
        id: 'hub-grav-1',
        title: 'Internal Graviora',
        category: 'Pengumuman',
        target_scope: 'graviora',
        target_studio: 'graviora',
        is_pinned: false,
        description: 'Info graviora',
        drive_links: [],
        attachments: [],
        created_by: '11111111-1111-4111-8111-111111111111',
        created_by_name: 'Fendi Ardha',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T00:00:00.000Z',
      },
      {
        id: 'hub-clv-1',
        title: 'Internal Clove',
        category: 'Pengumuman',
        target_scope: 'clove',
        target_studio: 'clove',
        is_pinned: false,
        description: 'Info clove',
        drive_links: [],
        attachments: [],
        created_by: '22222222-2222-4222-8222-222222222222',
        created_by_name: 'Manajemen Unit',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T00:00:00.000Z',
      },
    ];
  };

  const makeAdminClient = () => ({
    storage: {
      from: (_bucket: string) => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({
            path,
            signedUrl: `https://signed.local/proofs/${path}`,
          })),
          error: null,
        }),
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://signed.local/proofs/${path}` },
          error: null,
        }),
      }),
    },
    from: (table: string) => {
      if (table === 'users') {
        const execSelect = (filters: {
          id?: string;
          orRaw?: string;
          notEmailPattern?: string;
        }) => {
          let rows = [...state.users];
          if (filters.orRaw) {
            rows = rows.filter(
              (u) =>
                u.auth_user_id === callerState.authUserId ||
                u.email.toLowerCase() === callerState.email.toLowerCase()
            );
          }
          if (filters.id !== undefined) {
            rows = rows.filter((u) => u.id === filters.id);
          }
          if (filters.notEmailPattern) {
            const needle = filters.notEmailPattern.replace(/%/g, '').toLowerCase();
            rows = rows.filter((u) => !u.email.toLowerCase().includes(needle));
          }
          return rows;
        };

        const makeSelectChain = (filters: {
          id?: string;
          orRaw?: string;
          notEmailPattern?: string;
        }) => {
          const chain: {
            eq: (col: string, val: unknown) => typeof chain;
            or: (raw: string) => typeof chain;
            not: (col: string, op: string, val: string) => typeof chain;
            order: () => typeof chain;
            limit: (n: number) => Promise<{ data: MockUser[]; error: null }>;
            maybeSingle: () => Promise<{ data: MockUser | null; error: null }>;
            then: (
              resolve: (v: { data: MockUser[]; error: null }) => unknown
            ) => Promise<unknown>;
          } = {
            eq: (col, val) => {
              if (col === 'id') filters.id = String(val);
              return chain;
            },
            or: (raw) => {
              filters.orRaw = raw;
              return chain;
            },
            not: (_col, _op, val) => {
              filters.notEmailPattern = val;
              return chain;
            },
            order: () => chain,
            limit: async (n) => ({
              data: execSelect(filters).slice(0, n),
              error: null,
            }),
            maybeSingle: async () => ({
              data: execSelect(filters)[0] ?? null,
              error: null,
            }),
            then: (resolve) =>
              Promise.resolve({ data: execSelect(filters), error: null }).then(
                resolve
              ),
          };
          return chain;
        };

        return {
          select: () => makeSelectChain({}),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, idVal: string) => ({
              select: () => ({
                single: async () => {
                  const idx = state.users.findIndex((u) => u.id === idVal);
                  if (idx < 0) {
                    return { data: null, error: { message: 'User not found' } };
                  }
                  const updated = { ...state.users[idx], ...payload } as MockUser;
                  state.users[idx] = updated;
                  return { data: updated, error: null };
                },
              }),
            }),
          }),
        };
      }

      if (table === 'accounts') {
        const makeSelectChain = (filters: {
          id?: string;
          studioEq?: string;
          studioIn?: string[];
        }) => {
          const exec = () => {
            let rows = [...state.accounts];
            if (filters.id !== undefined) {
              rows = rows.filter((a) => a.id === filters.id);
            }
            if (filters.studioEq !== undefined) {
              rows = rows.filter((a) => a.studio_id === filters.studioEq);
            }
            if (filters.studioIn !== undefined) {
              rows = rows.filter((a) => filters.studioIn!.includes(a.studio_id));
            }
            return rows;
          };
          const chain: {
            eq: (col: string, val: unknown) => typeof chain;
            in: (col: string, vals: string[]) => typeof chain;
            order: () => typeof chain;
            single: () => Promise<{
              data: MockAccount | null;
              error: { message: string } | null;
            }>;
            then: (
              resolve: (v: { data: MockAccount[]; error: null }) => unknown
            ) => Promise<unknown>;
          } = {
            eq: (col, val) => {
              if (col === 'id') filters.id = String(val);
              if (col === 'studio_id') filters.studioEq = String(val);
              return chain;
            },
            in: (_col, vals) => {
              filters.studioIn = vals;
              return chain;
            },
            order: () => chain,
            single: async () => {
              const found = exec()[0] ?? null;
              return {
                data: found,
                error: found ? null : { message: 'Account not found' },
              };
            },
            then: (resolve) =>
              Promise.resolve({ data: exec(), error: null }).then(resolve),
          };
          return chain;
        };

        return {
          select: () => makeSelectChain({}),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, idVal: string) => ({
              select: () => ({
                single: async () => {
                  const idx = state.accounts.findIndex((a) => a.id === idVal);
                  if (idx < 0) {
                    return { data: null, error: { message: 'Account not found' } };
                  }
                  const updated = { ...state.accounts[idx], ...payload } as MockAccount;
                  state.accounts[idx] = updated;
                  return { data: updated, error: null };
                },
              }),
            }),
          }),
          delete: () => ({
            eq: async (_col: string, idVal: string) => {
              state.accounts = state.accounts.filter((a) => a.id !== idVal);
              return { error: null };
            },
          }),
        };
      }

      if (table === 'studio_talents') {
        return {
          select: async () => ({
            data: [...state.talents],
            error: null,
          }),
        };
      }

      if (table === 'management_hub_items') {
        return {
          select: () => ({
            eq: (_col: string, idVal: string) => ({
              maybeSingle: async () => ({
                data: state.hubPosts.find((p) => p.id === idVal) ?? null,
                error: null,
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, idVal: string) => ({
              select: () => ({
                single: async () => {
                  const idx = state.hubPosts.findIndex((p) => p.id === idVal);
                  if (idx < 0) {
                    return { data: null, error: { message: 'Not found' } };
                  }
                  const updated = { ...state.hubPosts[idx], ...payload } as MockHubPost;
                  state.hubPosts[idx] = updated;
                  return { data: updated, error: null };
                },
              }),
            }),
          }),
          delete: () => ({
            eq: async (_col: string, idVal: string) => {
              state.hubPosts = state.hubPosts.filter((p) => p.id !== idVal);
              return { error: null };
            },
          }),
        };
      }

      if (table === 'app_settings' || table === 'studios') {
        const makeMetaChain = () => {
          const chain: {
            eq: (col: string, val: unknown) => typeof chain;
            in: (col: string, vals: unknown[]) => typeof chain;
            order: () => typeof chain;
            limit: () => Promise<{ data: unknown[]; error: null }>;
            maybeSingle: () => Promise<{ data: null; error: null }>;
            then: (
              resolve: (v: { data: unknown[]; error: null }) => unknown
            ) => Promise<unknown>;
          } = {
            eq: () => chain,
            in: () => chain,
            order: () => chain,
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
            then: (resolve) =>
              Promise.resolve({ data: [], error: null }).then(resolve),
          };
          return chain;
        };
        return {
          select: () => makeMetaChain(),
        };
      }

      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
            then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve),
          }),
          then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(resolve),
        }),
      };
    },
  });

  const makeServerClient = () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: callerState.authUserId,
            email: callerState.email,
            last_sign_in_at: callerState.lastSignInAt,
          },
        },
        error: null,
      }),
      exchangeCodeForSession: async () => ({ error: null }),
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

import { PATCH as patchHrMember } from '@/app/api/hr/members/route';
import { POST as postSignProofs } from '@/app/api/storage/sign-proofs/route';
import {
  DELETE as deleteAccount,
  GET as getAccounts,
  PATCH as patchAccount,
} from '@/app/api/accounts/route';
import { GET as getAuthMe } from '@/app/api/auth/me/route';
import {
  DELETE as deleteHubPost,
  PATCH as patchHubPost,
} from '@/app/api/hub/route';
import { GET as getAuthCallback } from '@/app/auth/callback/route';

describe('Audit Batch 4 — API Security, HR Vault, Accounts, Hub & Auth', () => {
  beforeEach(() => {
    mocks.resetFixtures();
  });

  // -------------------------------------------------------------------------
  // Kritis #6 — HR Members & hr-vault Signing
  // -------------------------------------------------------------------------
  describe('Kritis #6: HR Members PATCH & hr-vault Path Traversal / Scoping', () => {
    it('rejects Tier 2/3 PATCH /api/hr/members targeting ANY Tier 1 user (403)', async () => {
      const req = new NextRequest('http://localhost/api/hr/members', {
        method: 'PATCH',
        body: JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          hr_meta: { phone: '08123456789' },
        }),
      });
      const res = await patchHrMember(req);
      expect(res.status).toBe(403);
    });

    it('rejects Tier 2/3 PATCH /api/hr/members targeting a member outside allowed studio_ids (403)', async () => {
      const req = new NextRequest('http://localhost/api/hr/members', {
        method: 'PATCH',
        body: JSON.stringify({
          id: '55555555-5555-4555-8555-555555555555',
          hr_meta: { notes: 'Hijack note' },
        }),
      });
      const res = await patchHrMember(req);
      expect(res.status).toBe(403);
    });

    it('allows Tier 3 PATCH /api/hr/members targeting a non-Tier-1 member inside allowed studio_ids (200)', async () => {
      const req = new NextRequest('http://localhost/api/hr/members', {
        method: 'PATCH',
        body: JSON.stringify({
          id: '44444444-4444-4444-8444-444444444444',
          hr_meta: { notes: 'Evaluasi Q4 selesai' },
        }),
      });
      const res = await patchHrMember(req);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    });

    it('detects raw, backslash, and URL-encoded path traversal sequences strictly', () => {
      expect(hasStoragePathTraversal('graviora/2026-11/proof.webp')).toBe(false);
      expect(isStorageProofObjectPath('graviora/2026-11/proof.webp')).toBe(true);

      const badPaths = [
        'graviora/2026-11/../../hr-vault/11111111/ktp.pdf',
        'graviora/2026-11/%2e%2e/secret.pdf',
        'graviora/2026-11/%2E%2E%2Fsecret.pdf',
        'graviora\\2026-11\\proof.png',
        'graviora/2026-11/%5csecret.png',
        'graviora/2026-11/%252e%252e/secret.pdf',
      ];
      for (const bad of badPaths) {
        expect(hasStoragePathTraversal(bad)).toBe(true);
        expect(isStorageProofObjectPath(bad)).toBe(false);
      }
    });

    it('rejects sign-proofs requests containing path traversal (400) and blocks out-of-scope / Tier-1 hr-vault files', async () => {
      const traversalReq = new NextRequest('http://localhost/api/storage/sign-proofs', {
        method: 'POST',
        body: JSON.stringify({
          paths: ['graviora/2026-11/%2e%2e/hr-vault/11111111/ktp-fendi.pdf'],
        }),
      });
      const traversalRes = await postSignProofs(traversalReq);
      expect(traversalRes.status).toBe(400);

      const vaultReq = new NextRequest('http://localhost/api/storage/sign-proofs', {
        method: 'POST',
        body: JSON.stringify({
          paths: [
            'hr-vault/11111111/ktp-fendi.pdf', // Tier 1 -> forbidden even if studio overlaps
            'hr-vault/55555555/ktp-imajiro.pdf', // Imajiro member -> forbidden for Graviora caller
            'hr-vault/77777777/nda-imajiro-talent.pdf', // Imajiro talent -> forbidden
            'hr-vault/44444444/ktp-grav.pdf', // In-scope Graviora member -> allowed
            'hr-vault/66666666/nda-grav-talent.pdf', // In-scope Graviora talent -> allowed
          ],
        }),
      });
      const vaultRes = await postSignProofs(vaultReq);
      expect(vaultRes.status).toBe(200);
      const vaultJson = (await vaultRes.json()) as {
        ok: boolean;
        signedUrls: Record<string, string>;
      };
      expect(vaultJson.ok).toBe(true);
      expect(vaultJson.signedUrls['hr-vault/11111111/ktp-fendi.pdf']).toBeUndefined();
      expect(vaultJson.signedUrls['hr-vault/55555555/ktp-imajiro.pdf']).toBeUndefined();
      expect(vaultJson.signedUrls['hr-vault/77777777/nda-imajiro-talent.pdf']).toBeUndefined();
      expect(vaultJson.signedUrls['hr-vault/44444444/ktp-grav.pdf']).toContain('signed.local');
      expect(vaultJson.signedUrls['hr-vault/66666666/nda-grav-talent.pdf']).toContain('signed.local');
    });
  });

  // -------------------------------------------------------------------------
  // Kritis #7 — Server-Verified Studio Ownership on /api/accounts
  // -------------------------------------------------------------------------
  describe('Kritis #7: /api/accounts Studio Scoping & PIC Validation', () => {
    it('enforces allowed studio_ids on GET /api/accounts even when studioId query param is omitted', async () => {
      const req = new NextRequest('http://localhost/api/accounts', {
        method: 'GET',
      });
      const res = await getAccounts(req);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        ok: boolean;
        accounts: Array<{ id: string; studio_id: string }>;
        studioUsers: Array<{ id: string }>;
      };
      expect(json.ok).toBe(true);
      expect(json.accounts.map((a) => a.id)).toEqual(['acc-grav-1']);
      const returnedUserIds = json.studioUsers.map((u) => u.id);
      expect(returnedUserIds).not.toContain('55555555-5555-4555-8555-555555555555');
    });

    it('validates PATCH /api/accounts against DB studio_id (ignoring spoofed client studioId) and validates PIC studio scope', async () => {
      // Spoofed studioId='graviora' against DB account belonging to 'imajiro' -> 403
      const spoofedReq = new NextRequest('http://localhost/api/accounts', {
        method: 'PATCH',
        body: JSON.stringify({
          id: 'acc-imajiro-1',
          studioId: 'graviora',
          name: 'Hacked Account',
        }),
      });
      const spoofedRes = await patchAccount(spoofedReq);
      expect(spoofedRes.status).toBe(403);
      expect(
        mocks.state.accounts.find((a) => a.id === 'acc-imajiro-1')?.name
      ).toBe('Imajiro VGen 1');

      // Reassigning PIC of Graviora account to an Imajiro user -> 403
      const badPicReq = new NextRequest('http://localhost/api/accounts', {
        method: 'PATCH',
        body: JSON.stringify({
          id: 'acc-grav-1',
          picUserId: '55555555-5555-4555-8555-555555555555',
        }),
      });
      const badPicRes = await patchAccount(badPicReq);
      expect(badPicRes.status).toBe(403);
      expect(
        mocks.state.users.find((u) => u.id === '55555555-5555-4555-8555-555555555555')
          ?.assigned_account_ids
      ).toEqual(['acc-imajiro-1']);
    });

    it('rejects DELETE /api/accounts when DB account belongs outside caller studio_ids (403)', async () => {
      const req = new NextRequest('http://localhost/api/accounts?id=acc-imajiro-1', {
        method: 'DELETE',
      });
      const res = await deleteAccount(req);
      expect(res.status).toBe(403);
      expect(mocks.state.accounts.some((a) => a.id === 'acc-imajiro-1')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Kritis #9 — Fail-Closed Period Lock & Session Validation on /api/auth/me
  // -------------------------------------------------------------------------
  describe('Kritis #9: Fail-Closed Period Lock & /api/auth/me Session Checks', () => {
    it('fails closed (LOCKED) on DB errors, missing rows, thrown errors, or unexpected status', async () => {
      const makeMockAdmin = (fn: () => Promise<unknown>) =>
        ({
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: fn,
              }),
            }),
          }),
        }) as unknown as Parameters<typeof readPeriodLockStatus>[0];

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => ({ data: null, error: { message: 'db down' } })),
          '2026-11'
        )
      ).toBe('LOCKED');

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => ({ data: null, error: null })),
          '2026-11'
        )
      ).toBe('LOCKED');

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => {
            throw new Error('network timeout');
          }),
          '2026-11'
        )
      ).toBe('LOCKED');

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => ({ data: { status: 'UNKNOWN' }, error: null })),
          '2026-11'
        )
      ).toBe('LOCKED');

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => ({ data: { status: 'OPEN' }, error: null })),
          'invalid-period'
        )
      ).toBe('LOCKED');

      expect(
        await readPeriodLockStatus(
          makeMockAdmin(async () => ({ data: { status: 'OPEN' }, error: null })),
          '2026-11'
        )
      ).toBe('OPEN');
    });

    it('returns 401 on GET /api/auth/me when user is inactive, revoked, or past weekly reset', async () => {
      // Inactive user -> 401
      const targetUser = mocks.state.users.find(
        (u) => u.id === '33333333-3333-4333-8333-333333333333'
      )!;
      targetUser.is_active = false;
      const inactiveRes = await getAuthMe();
      expect(inactiveRes.status).toBe(401);

      // Reactivate, set session_revoked_at newer than lastSignInAt -> 401
      targetUser.is_active = true;
      mocks.callerState.lastSignInAt = new Date(Date.now() - 60_000).toISOString();
      targetUser.session_revoked_at = new Date().toISOString();
      const revokedRes = await getAuthMe();
      expect(revokedRes.status).toBe(401);

      // Clear revocation, set lastSignInAt old (before Monday 07:00 WIB reset) -> 401
      targetUser.session_revoked_at = null;
      mocks.callerState.lastSignInAt = '2020-01-01T00:00:00.000Z';
      const expiredRes = await getAuthMe();
      expect(expiredRes.status).toBe(401);

      // Fresh sign-in -> 200
      mocks.callerState.lastSignInAt = new Date().toISOString();
      const okRes = await getAuthMe();
      expect(okRes.status).toBe(200);
    });
  });

  // -------------------------------------------------------------------------
  // Sedang #12 — Hub Tier 2 Scoping & Callback Open Redirect Protection
  // -------------------------------------------------------------------------
  describe('Sedang #12: Hub Tier 2 Scoping & Auth Callback Open Redirect', () => {
    it('restricts Tier 2 PATCH & DELETE /api/hub strictly to their allowed studio_ids', async () => {
      // Switch caller to Tier 2 Manajemen (imajiro, clove)
      mocks.callerState.authUserId = 'auth-tier2-mgmt';
      mocks.callerState.email = 'manajemen@santer.local';

      // Cannot edit global post -> 403
      const editGlobalRes = await patchHubPost(
        new NextRequest('http://localhost/api/hub', {
          method: 'PATCH',
          body: JSON.stringify({ id: 'hub-global-1', title: 'Hijacked' }),
        })
      );
      expect(editGlobalRes.status).toBe(403);

      // Cannot delete another studio's post -> 403
      const delGravRes = await deleteHubPost(
        new NextRequest('http://localhost/api/hub?id=hub-grav-1', {
          method: 'DELETE',
        })
      );
      expect(delGravRes.status).toBe(403);

      // Cannot move own Clove post into global -> 403
      const escalateScopeRes = await patchHubPost(
        new NextRequest('http://localhost/api/hub', {
          method: 'PATCH',
          body: JSON.stringify({
            id: 'hub-clv-1',
            target_scope: 'global',
          }),
        })
      );
      expect(escalateScopeRes.status).toBe(403);

      // Can edit and delete own Clove post -> 200
      const editOwnRes = await patchHubPost(
        new NextRequest('http://localhost/api/hub', {
          method: 'PATCH',
          body: JSON.stringify({
            id: 'hub-clv-1',
            title: 'Update Clove',
          }),
        })
      );
      expect(editOwnRes.status).toBe(200);

      const delOwnRes = await deleteHubPost(
        new NextRequest('http://localhost/api/hub?id=hub-clv-1', {
          method: 'DELETE',
        })
      );
      expect(delOwnRes.status).toBe(200);
    });

    it('blocks external & protocol-relative next redirects on /auth/callback and falls back to /dashboard', async () => {
      const evilCases = [
        '//evil.com/steal',
        '/\\evil.com',
        'https://evil.com/phish',
        'javascript:alert(1)',
        '///evil.com',
      ];
      for (const badNext of evilCases) {
        const res = await getAuthCallback(
          new Request(
            `https://santer.workspace.local/auth/callback?code=ok&next=${encodeURIComponent(
              badNext
            )}`
          )
        );
        expect(res.status).toBe(307);
        expect(res.headers.get('location')).toBe(
          'https://santer.workspace.local/dashboard'
        );
      }

      const validRes = await getAuthCallback(
        new Request(
          'https://santer.workspace.local/auth/callback?code=ok&next=%2Fdashboard%2Ffinance'
        )
      );
      expect(validRes.status).toBe(307);
      expect(validRes.headers.get('location')).toBe(
        'https://santer.workspace.local/dashboard/finance'
      );
    });
  });
});
