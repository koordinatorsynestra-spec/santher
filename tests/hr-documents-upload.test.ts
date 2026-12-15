import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractAllHrMetaStorageRefs,
  HR_VAULT_BUCKET,
  MAX_HR_DOC_BYTES,
  mergeHrDocumentsMap,
  parseHrDocumentSlot,
  validateHrDocumentFile,
} from '@/lib/hr-documents-utils';

interface MockUserRow {
  id: string;
  auth_user_id: string;
  email: string;
  full_name: string;
  role_label: string;
  division: string | null;
  tier: 1 | 2 | 3 | 4;
  studio_ids: string[];
  finance_studio_ids: string[];
  assigned_account_ids: string[];
  avatar_url: string | null;
  is_active: boolean;
  session_revoked_at: string | null;
  hr_meta: Record<string, unknown>;
}

interface MockTalentRow {
  id: string;
  studio_id: string;
  full_name: string;
  role_label: string;
  division: string | null;
  is_active: boolean;
  avatar_url: string | null;
  hr_meta: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
}

interface MockState {
  authUser: {
    id: string;
    email: string;
    last_sign_in_at: string;
  } | null;
  users: MockUserRow[];
  talents: MockTalentRow[];
  accounts: Array<{ id: string; studio_id: string }>;
  buckets: Map<string, { id: string; name: string; public: boolean }>;
  storageObjects: Map<
    string,
    Map<string, { data: Uint8Array; contentType: string }>
  >;
  removedObjects: Array<{ bucket: string; paths: string[] }>;
  simulateUsersUpdateError: string | null;
  simulateUploadError: string | null;
}

let mockState: MockState;

function createStatefulMockSupabaseAdmin() {
  const clone = <T>(val: T): T => JSON.parse(JSON.stringify(val)) as T;

  return {
    storage: {
      async getBucket(name: string) {
        const b = mockState.buckets.get(name);
        if (!b) return { data: null, error: { message: 'Bucket not found' } };
        return { data: b, error: null };
      },
      async createBucket(name: string, opts: { public?: boolean } = {}) {
        const record = { id: name, name, public: Boolean(opts.public) };
        mockState.buckets.set(name, record);
        if (!mockState.storageObjects.has(name)) {
          mockState.storageObjects.set(name, new Map());
        }
        return { data: record, error: null };
      },
      from(bucket: string) {
        return {
          async upload(
            path: string,
            data: Uint8Array,
            opts: { contentType?: string } = {}
          ) {
            if (mockState.simulateUploadError) {
              return {
                data: null,
                error: { message: mockState.simulateUploadError },
              };
            }
            if (!mockState.storageObjects.has(bucket)) {
              mockState.storageObjects.set(bucket, new Map());
            }
            mockState.storageObjects.get(bucket)!.set(path, {
              data,
              contentType: opts.contentType || 'application/octet-stream',
            });
            return { data: { path }, error: null };
          },
          async remove(paths: string[]) {
            const store = mockState.storageObjects.get(bucket);
            if (store) {
              for (const p of paths) {
                store.delete(p);
              }
            }
            mockState.removedObjects.push({ bucket, paths: [...paths] });
            return { data: paths.map((name) => ({ name })), error: null };
          },
          async createSignedUrl(path: string, expiresIn: number) {
            return {
              data: {
                signedUrl: `https://mock.supabase.local/storage/v1/object/sign/${bucket}/${path}?token=sig&exp=${expiresIn}`,
              },
              error: null,
            };
          },
          async createSignedUrls(paths: string[], expiresIn: number) {
            return {
              data: paths.map((p) => ({
                path: p,
                signedUrl: `https://mock.supabase.local/storage/v1/object/sign/${bucket}/${p}?token=sig&exp=${expiresIn}`,
                error: null,
              })),
              error: null,
            };
          },
        };
      },
    },
    from(table: string) {
      let pendingUpdate: Record<string, unknown> | null = null;
      const eqFilters: Array<[string, unknown]> = [];
      let inFilter: { col: string; vals: Set<string> } | null = null;
      let notEmailIlike: string | null = null;
      let orClause: string | null = null;
      let limitVal: number | null = null;
      const orders: Array<{ col: string; ascending: boolean }> = [];

      const executeQuery = (): {
        data: unknown;
        error: { message: string } | null;
      } => {
        if (pendingUpdate) {
          if (table === 'users') {
            if (mockState.simulateUsersUpdateError) {
              return {
                data: null,
                error: { message: mockState.simulateUsersUpdateError },
              };
            }
            const idFilter = eqFilters.find(([c]) => c === 'id')?.[1];
            const idx = mockState.users.findIndex((u) => u.id === idFilter);
            if (idx < 0) {
              return { data: null, error: { message: 'User not found' } };
            }
            mockState.users[idx] = {
              ...mockState.users[idx]!,
              ...(clone(pendingUpdate) as Partial<MockUserRow>),
            };
            return { data: clone(mockState.users[idx]), error: null };
          }
          if (table === 'studio_talents') {
            const idFilter = eqFilters.find(([c]) => c === 'id')?.[1];
            const idx = mockState.talents.findIndex((t) => t.id === idFilter);
            if (idx < 0) {
              return { data: null, error: { message: 'Talent not found' } };
            }
            mockState.talents[idx] = {
              ...mockState.talents[idx]!,
              ...(clone(pendingUpdate) as Partial<MockTalentRow>),
            };
            return { data: clone(mockState.talents[idx]), error: null };
          }
        }

        let rows: Array<Record<string, unknown>> = [];
        if (table === 'users') {
          rows = clone(mockState.users) as unknown as Record<string, unknown>[];
        } else if (table === 'studio_talents') {
          rows = clone(mockState.talents) as unknown as Record<string, unknown>[];
        } else if (table === 'accounts') {
          rows = clone(mockState.accounts);
        }

        if (notEmailIlike) {
          const suffix = notEmailIlike.replace(/^%/, '').toLowerCase();
          rows = rows.filter(
            (r) => !String(r.email ?? '').toLowerCase().endsWith(suffix)
          );
        }

        if (orClause) {
          const authMatch = orClause.match(/auth_user_id\.eq\.([^,]+)/);
          const emailMatch = orClause.match(/email\.eq\.([^,]+)/);
          const targetAuthId = authMatch?.[1];
          const targetEmail = emailMatch?.[1]?.toLowerCase();
          rows = rows.filter(
            (r) =>
              (targetAuthId && r.auth_user_id === targetAuthId) ||
              (targetEmail && String(r.email ?? '').toLowerCase() === targetEmail)
          );
        }

        for (const [col, val] of eqFilters) {
          rows = rows.filter((r) => r[col] === val);
        }

        if (inFilter) {
          rows = rows.filter((r) =>
            inFilter!.vals.has(String(r[inFilter!.col] ?? ''))
          );
        }

        if (orders.length > 0) {
          rows.sort((a, b) => {
            for (const ord of orders) {
              const av = String(a[ord.col] ?? '');
              const bv = String(b[ord.col] ?? '');
              if (av !== bv) {
                return ord.ascending
                  ? av.localeCompare(bv)
                  : bv.localeCompare(av);
              }
            }
            return 0;
          });
        }

        if (limitVal !== null) {
          rows = rows.slice(0, limitVal);
        }

        return { data: rows, error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        update(patch: Record<string, unknown>) {
          pendingUpdate = patch;
          return builder;
        },
        eq(col: string, val: unknown) {
          eqFilters.push([col, val]);
          return builder;
        },
        in(col: string, vals: string[]) {
          inFilter = { col, vals: new Set(vals) };
          return builder;
        },
        not(col: string, _op: string, pattern: string) {
          if (col === 'email') notEmailIlike = pattern;
          return builder;
        },
        or(clause: string) {
          orClause = clause;
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orders.push({ col, ascending: opts?.ascending !== false });
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        async maybeSingle() {
          const res = executeQuery();
          if (res.error) return { data: null, error: res.error };
          const arr = Array.isArray(res.data) ? res.data : [];
          return { data: arr[0] ?? null, error: null };
        },
        async single() {
          const res = executeQuery();
          if (res.error) return { data: null, error: res.error };
          const row = Array.isArray(res.data) ? res.data[0] : res.data;
          return row
            ? { data: row, error: null }
            : { data: null, error: { message: 'Row not found' } };
        },
        then(
          onFulfilled?: (val: {
            data: unknown;
            error: { message: string } | null;
          }) => unknown,
          onRejected?: (err: unknown) => unknown
        ) {
          return Promise.resolve(executeQuery()).then(onFulfilled, onRejected);
        },
      };

      return builder;
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      async getUser() {
        return {
          data: { user: mockState.authUser },
          error: mockState.authUser ? null : { message: 'Unauthorized' },
        };
      },
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => createStatefulMockSupabaseAdmin(),
}));

import {
  DELETE as deleteHrDocument,
  POST as postHrDocument,
} from '@/app/api/hr/documents/route';
import {
  GET as getHrMembers,
  PATCH as patchHrMember,
} from '@/app/api/hr/members/route';
import {
  GET as getHrTalents,
  PATCH as patchHrTalent,
} from '@/app/api/hr/talents/route';
import { POST as postSignProofs } from '@/app/api/storage/sign-proofs/route';

function setCallerByUserId(userId: string) {
  const user = mockState.users.find((u) => u.id === userId)!;
  mockState.authUser = {
    id: user.auth_user_id,
    email: user.email,
    last_sign_in_at: new Date().toISOString(),
  };
}

function makeUploadRequest(params: {
  file?: File;
  targetType?: string;
  targetId?: string;
  docKey?: string;
}): NextRequest {
  const fd = new FormData();
  if (params.file) fd.append('file', params.file);
  if (params.targetType !== undefined) fd.append('targetType', params.targetType);
  if (params.targetId !== undefined) fd.append('targetId', params.targetId);
  if (params.docKey !== undefined) fd.append('docKey', params.docKey);
  return new NextRequest('http://localhost/api/hr/documents', {
    method: 'POST',
    body: fd,
  });
}

describe('HR Vault Server-Side Document Upload, Delete, Merge & Signing', () => {
  beforeEach(() => {
    const nowIso = new Date().toISOString();
    mockState = {
      authUser: {
        id: 'auth-t1',
        email: 'tanyafendiardha@gmail.com',
        last_sign_in_at: nowIso,
      },
      users: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          auth_user_id: 'auth-t1',
          email: 'tanyafendiardha@gmail.com',
          full_name: 'Fendi Ardha',
          role_label: 'Super Admin',
          division: 'Executive',
          tier: 1,
          studio_ids: ['synestra', 'clove', 'imajiro'],
          finance_studio_ids: [],
          assigned_account_ids: [],
          avatar_url: null,
          is_active: true,
          session_revoked_at: null,
          hr_meta: {},
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          auth_user_id: 'auth-t2-ru',
          email: 'manajemen@santer.local',
          full_name: 'Manajemen Unit',
          role_label: 'Manajemen',
          division: 'Manajemen',
          tier: 2,
          studio_ids: ['synestra', 'clove'],
          finance_studio_ids: [],
          assigned_account_ids: [],
          avatar_url: null,
          is_active: true,
          session_revoked_at: null,
          hr_meta: {},
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          auth_user_id: 'auth-t3-syn',
          email: 'koordinator.syn@santer.local',
          full_name: 'Koordinator Synestra',
          role_label: 'Koordinator',
          division: 'Operasional',
          tier: 3,
          studio_ids: ['synestra'],
          finance_studio_ids: [],
          assigned_account_ids: [],
          avatar_url: null,
          is_active: true,
          session_revoked_at: null,
          hr_meta: {},
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          auth_user_id: 'auth-t4-syn',
          email: 'admin1@santer.local',
          full_name: 'Admin Satu',
          role_label: 'Admin Marketing',
          division: 'Marketing',
          tier: 4,
          studio_ids: ['synestra'],
          finance_studio_ids: [],
          assigned_account_ids: ['acc-syn-1'],
          avatar_url: null,
          is_active: true,
          session_revoked_at: null,
          hr_meta: {
            phone: '081234567890',
            notes: 'Admin senior',
            display_order: 2,
            documents: {
              nda: {
                path: 'member/44444444-4444-4444-8444-444444444444/nda-1700000000000.pdf',
                bucket: 'hr-vault',
                fileName: 'nda-admin1.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 2048,
                uploadedAt: '2026-11-01T00:00:00.000Z',
              },
            },
          },
        },
        {
          id: '55555555-5555-4555-8555-555555555555',
          auth_user_id: 'auth-t4-imajiro',
          email: 'budi.imajiro@santer.local',
          full_name: 'Budi Imajiro',
          role_label: 'Admin Marketing',
          division: 'Marketing',
          tier: 4,
          studio_ids: ['imajiro'],
          finance_studio_ids: [],
          assigned_account_ids: ['acc-ima-1'],
          avatar_url: null,
          is_active: true,
          session_revoked_at: null,
          hr_meta: {},
        },
      ],
      talents: [
        {
          id: 'aaaa1111-1111-4111-8111-aaaaaaaa1111',
          studio_id: 'synestra',
          full_name: 'Rina Ilustrator',
          role_label: 'Ilustrator',
          division: 'Produksi',
          is_active: true,
          avatar_url: null,
          hr_meta: {
            phone: '089988776655',
            documents: {
              skbb: 'hr-vault/abcdef12/1700000000-legacy.png',
            },
          },
        },
        {
          id: 'bbbb2222-2222-4222-8222-bbbbbbbb2222',
          studio_id: 'imajiro',
          full_name: 'Sinta Imajiro',
          role_label: 'Rigger',
          division: 'Produksi',
          is_active: true,
          avatar_url: null,
          hr_meta: {},
        },
      ],
      accounts: [
        { id: 'acc-syn-1', studio_id: 'synestra' },
        { id: 'acc-ima-1', studio_id: 'imajiro' },
      ],
      buckets: new Map([
        ['proofs', { id: 'proofs', name: 'proofs', public: false }],
      ]),
      storageObjects: new Map([['proofs', new Map()]]),
      removedObjects: [],
      simulateUsersUpdateError: null,
      simulateUploadError: null,
    };
  });

  it('validates file MIME, extension, empty size, and 10 MB limit with clear Indonesian error messages', async () => {
    const exeFile = new File([new Uint8Array([1, 2, 3])], 'malware.exe', {
      type: 'application/x-msdownload',
    });
    const txtRes = await postHrDocument(
      makeUploadRequest({
        file: exeFile,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'ktp',
      })
    );
    expect(txtRes.status).toBe(400);
    const txtJson = (await txtRes.json()) as { ok: boolean; error: string };
    expect(txtJson.ok).toBe(false);
    expect(txtJson.error).toContain('tidak didukung');

    const bigFile = new File(
      [new Uint8Array(MAX_HR_DOC_BYTES + 1)],
      'ktp-huge.png',
      { type: 'image/png' }
    );
    const bigRes = await postHrDocument(
      makeUploadRequest({
        file: bigFile,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'ktp',
      })
    );
    expect(bigRes.status).toBe(400);
    const bigJson = (await bigRes.json()) as { ok: boolean; error: string };
    expect(bigJson.ok).toBe(false);
    expect(bigJson.error).toContain('melebihi batas maksimal 10 MB');

    expect(
      validateHrDocumentFile({ name: 'blank.pdf', type: 'application/pdf', size: 0 })
    ).toEqual({
      ok: false,
      error: 'File dokumen kosong (0 byte). Pilih file yang valid.',
    });
    expect(
      validateHrDocumentFile({ name: 'scan.webp', type: 'image/webp', size: 1024 })
    ).toMatchObject({ ok: true, ext: 'webp', mimeType: 'image/webp' });
  });

  it('auto-creates private hr-vault bucket, uploads to targetType/targetId/docKey-ts.ext, and non-destructively merges hr_meta.documents for both members and talents', async () => {
    expect(mockState.buckets.has(HR_VAULT_BUCKET)).toBe(false);

    // Tier 3 Koordinator Synestra uploads Foto KTP for Synestra member Admin Satu
    setCallerByUserId('33333333-3333-4333-8333-333333333333');
    const ktpFile = new File([new Uint8Array([10, 20, 30, 40])], 'KTP Admin1.png', {
      type: 'image/png',
    });
    const res = await postHrDocument(
      makeUploadRequest({
        file: ktpFile,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'ktp',
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      document: {
        path: string;
        bucket: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
      };
      signedUrl: string | null;
      hr_meta: Record<string, unknown>;
      member: MockUserRow;
    };
    expect(json.ok).toBe(true);
    expect(json.document.bucket).toBe('hr-vault');
    expect(json.document.path).toMatch(
      /^member\/44444444-4444-4444-8444-444444444444\/ktp-\d+\.png$/
    );
    expect(json.document.fileName).toBe('KTP Admin1.png');
    expect(json.document.mimeType).toBe('image/png');
    expect(json.signedUrl).toContain('hr-vault');

    // Bucket auto-created privately
    const createdBucket = mockState.buckets.get(HR_VAULT_BUCKET);
    expect(createdBucket).toBeDefined();
    expect(createdBucket?.public).toBe(false);

    // Binary stored in hr-vault
    expect(mockState.storageObjects.get(HR_VAULT_BUCKET)?.has(json.document.path)).toBe(
      true
    );

    // Existing hr_meta fields and existing NDA slot MUST be preserved
    expect(json.hr_meta.phone).toBe('081234567890');
    expect(json.hr_meta.notes).toBe('Admin senior');
    expect(json.hr_meta.display_order).toBe(2);
    const docsMap = json.hr_meta.documents as Record<string, unknown>;
    expect(docsMap.nda).toMatchObject({ fileName: 'nda-admin1.pdf' });
    expect(docsMap.ktp).toMatchObject({
      path: json.document.path,
      bucket: 'hr-vault',
      fileName: 'KTP Admin1.png',
    });

    // Subsequent profile PATCH sending boolean documents: { ktp: true } MUST NOT wipe stored document object
    const patchRes = await patchHrMember(
      new NextRequest('http://localhost/api/hr/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: '44444444-4444-4444-8444-444444444444',
          hr_meta: {
            phone: '081299998888',
            documents: { ktp: true, nda: true },
          },
        }),
      })
    );
    expect(patchRes.status).toBe(200);
    const patchedJson = (await patchRes.json()) as {
      ok: boolean;
      member: MockUserRow;
    };
    const afterPatchDocs = patchedJson.member.hr_meta.documents as Record<
      string,
      unknown
    >;
    expect(afterPatchDocs.ktp).toMatchObject({
      path: json.document.path,
      bucket: 'hr-vault',
      fileName: 'KTP Admin1.png',
    });
    expect(afterPatchDocs.nda).toMatchObject({ fileName: 'nda-admin1.pdf' });

    // Talent upload (Kontrak NDA PDF) preserves legacy skbb string slot + phone
    const ndaPdf = new File([new Uint8Array([37, 80, 68, 70])], 'Kontrak_Rina.pdf', {
      type: 'application/pdf',
    });
    const tRes = await postHrDocument(
      makeUploadRequest({
        file: ndaPdf,
        targetType: 'talent',
        targetId: 'aaaa1111-1111-4111-8111-aaaaaaaa1111',
        docKey: 'nda',
      })
    );
    expect(tRes.status).toBe(200);
    const tJson = (await tRes.json()) as {
      ok: boolean;
      document: { path: string; mimeType: string };
      talent: MockTalentRow & { studio_slug: string };
    };
    expect(tJson.document.path).toMatch(
      /^talent\/aaaa1111-1111-4111-8111-aaaaaaaa1111\/nda-\d+\.pdf$/
    );
    expect(tJson.document.mimeType).toBe('application/pdf');
    expect(tJson.talent.studio_slug).toBe('synestra');
    expect(tJson.talent.hr_meta.phone).toBe('089988776655');
    expect((tJson.talent.hr_meta.documents as Record<string, unknown>).skbb).toBe(
      'hr-vault/abcdef12/1700000000-legacy.png'
    );

    // Talent profile PATCH sending boolean documents preserves rich NDA object & legacy SKBB
    const tPatchRes = await patchHrTalent(
      new NextRequest('http://localhost/api/hr/talents', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'aaaa1111-1111-4111-8111-aaaaaaaa1111',
          hr_meta: {
            notes: 'Artist aktif',
            documents: { nda: true, skbb: true },
          },
        }),
      })
    );
    expect(tPatchRes.status).toBe(200);
    const tPatched = (await tPatchRes.json()) as { talent: MockTalentRow };
    expect((tPatched.talent.hr_meta.documents as Record<string, unknown>).nda).toMatchObject({
      path: tJson.document.path,
      fileName: 'Kontrak_Rina.pdf',
    });
    expect(tPatched.talent.hr_meta.notes).toBe('Artist aktif');

    // GET /api/hr/members & GET /api/hr/talents reflect both object and legacy formats cleanly
    const getMemRes = await getHrMembers();
    const getMemJson = (await getMemRes.json()) as { members: MockUserRow[] };
    const adminOneRow = getMemJson.members.find(
      (m) => m.id === '44444444-4444-4444-8444-444444444444'
    )!;
    expect(
      (adminOneRow.hr_meta.documents as Record<string, unknown>).ktp
    ).toMatchObject({ fileName: 'KTP Admin1.png' });

    const getTalRes = await getHrTalents(
      new NextRequest('http://localhost/api/hr/talents?studioId=synestra')
    );
    const getTalJson = (await getTalRes.json()) as { talents: MockTalentRow[] };
    expect(getTalJson.talents[0]?.hr_meta.documents).toMatchObject({
      nda: { fileName: 'Kontrak_Rina.pdf' },
      skbb: 'hr-vault/abcdef12/1700000000-legacy.png',
    });
  });

  it('enforces strict HR RBAC across Tier 1, Tier 2 RU, Tier 3 Koordinator, and Tier 4 self-only', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'rekening.jpg', {
      type: 'image/jpeg',
    });

    // 1. Unauthenticated -> 401
    mockState.authUser = null;
    const unauthRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'bankBook',
      })
    );
    expect(unauthRes.status).toBe(401);

    // 2. Tier 4 (Admin Satu) can upload to OWN member row
    setCallerByUserId('44444444-4444-4444-8444-444444444444');
    const selfRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'bankBook',
      })
    );
    expect(selfRes.status).toBe(200);

    // 3. Tier 4 CANNOT upload to another member or any talent -> 403
    const otherMemRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '55555555-5555-4555-8555-555555555555',
        docKey: 'bankBook',
      })
    );
    expect(otherMemRes.status).toBe(403);

    const tier4TalentRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'talent',
        targetId: 'aaaa1111-1111-4111-8111-aaaaaaaa1111',
        docKey: 'bankBook',
      })
    );
    expect(tier4TalentRes.status).toBe(403);

    // 4. Tier 3 Koordinator Synestra CANNOT edit Imajiro member or Imajiro talent -> 403
    setCallerByUserId('33333333-3333-4333-8333-333333333333');
    const crossStudioMemberRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '55555555-5555-4555-8555-555555555555',
        docKey: 'ktp',
      })
    );
    expect(crossStudioMemberRes.status).toBe(403);

    const crossStudioTalentRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'talent',
        targetId: 'bbbb2222-2222-4222-8222-bbbbbbbb2222',
        docKey: 'ktp',
      })
    );
    expect(crossStudioTalentRes.status).toBe(403);

    // 5. Tier 2 RU (Manajemen Unit, ['synestra', 'clove']) CANNOT edit Tier 1 Fendi -> 403
    setCallerByUserId('22222222-2222-4222-8222-222222222222');
    const t2OnT1Res = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '11111111-1111-4111-8111-111111111111',
        docKey: 'ktp',
      })
    );
    expect(t2OnT1Res.status).toBe(403);

    // 6. Tier 1 (Fendi) CAN upload to Imajiro member & Imajiro talent -> 200
    setCallerByUserId('11111111-1111-4111-8111-111111111111');
    const t1Res = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'talent',
        targetId: 'bbbb2222-2222-4222-8222-bbbbbbbb2222',
        docKey: 'ktp',
      })
    );
    expect(t1Res.status).toBe(200);
  });

  it('rolls back newly uploaded storage object on DB failure and cleans up storage on DELETE', async () => {
    setCallerByUserId('33333333-3333-4333-8333-333333333333');
    const file = new File([new Uint8Array([5, 6, 7])], 'ktp.webp', {
      type: 'image/webp',
    });

    // Simulate DB failure after Storage upload
    mockState.simulateUsersUpdateError = 'Simulated DB constraint failure';
    const failRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'ktp',
      })
    );
    expect(failRes.status).toBe(500);
    const failJson = (await failRes.json()) as { ok: boolean; error: string };
    expect(failJson.ok).toBe(false);
    expect(failJson.error).toContain('Simulated DB constraint failure');
    // Rollback deleted uploaded object from hr-vault
    expect(mockState.storageObjects.get(HR_VAULT_BUCKET)?.size ?? 0).toBe(0);
    expect(mockState.removedObjects.some((r) => r.bucket === HR_VAULT_BUCKET)).toBe(
      true
    );

    // Restore DB, upload succeed, then DELETE cleans up both hr_meta and Storage
    mockState.simulateUsersUpdateError = null;
    const okRes = await postHrDocument(
      makeUploadRequest({
        file,
        targetType: 'member',
        targetId: '44444444-4444-4444-8444-444444444444',
        docKey: 'ktp',
      })
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { document: { path: string } };
    expect(
      mockState.storageObjects.get(HR_VAULT_BUCKET)?.has(okJson.document.path)
    ).toBe(true);

    const delRes = await deleteHrDocument(
      new NextRequest('http://localhost/api/hr/documents', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'member',
          targetId: '44444444-4444-4444-8444-444444444444',
          docKey: 'ktp',
        }),
      })
    );
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as {
      ok: boolean;
      hr_meta: Record<string, unknown>;
    };
    expect(delJson.ok).toBe(true);
    expect((delJson.hr_meta.documents as Record<string, unknown>).ktp).toBeUndefined();
    expect((delJson.hr_meta.documents as Record<string, unknown>).nda).toBeDefined();
    expect(
      mockState.storageObjects.get(HR_VAULT_BUCKET)?.has(okJson.document.path)
    ).toBe(false);
  });

  it('signs both new hr-vault object paths and legacy proofs/hr-vault paths via /api/storage/sign-proofs with strict RBAC', async () => {
    const adminNdaPath =
      'member/44444444-4444-4444-8444-444444444444/nda-1700000000000.pdf';
    const rinaLegacyPath = 'hr-vault/abcdef12/1700000000-legacy.png';
    const imajiroSecretPath =
      'member/55555555-5555-4555-8555-555555555555/ktp-1700000000000.png';

    // Tier 4 Admin Satu can sign own NDA path in hr-vault, but NOT Rina talent or Imajiro member
    setCallerByUserId('44444444-4444-4444-8444-444444444444');
    const t4SignRes = await postSignProofs(
      new NextRequest('http://localhost/api/storage/sign-proofs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bucket: 'hr-vault',
          paths: [adminNdaPath, rinaLegacyPath, imajiroSecretPath],
        }),
      })
    );
    expect(t4SignRes.status).toBe(200);
    const t4Signed = (await t4SignRes.json()) as {
      ok: boolean;
      signedUrls: Record<string, string>;
    };
    expect(t4Signed.signedUrls[adminNdaPath]).toContain('/hr-vault/');
    expect(t4Signed.signedUrls[rinaLegacyPath]).toBeUndefined();
    expect(t4Signed.signedUrls[imajiroSecretPath]).toBeUndefined();

    // Tier 3 Koordinator Synestra can sign Synestra member (hr-vault) AND Synestra talent legacy (proofs)
    setCallerByUserId('33333333-3333-4333-8333-333333333333');
    const t3SignRes = await postSignProofs(
      new NextRequest('http://localhost/api/storage/sign-proofs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paths: [adminNdaPath, rinaLegacyPath, imajiroSecretPath],
        }),
      })
    );
    expect(t3SignRes.status).toBe(200);
    const t3Signed = (await t3SignRes.json()) as {
      ok: boolean;
      signedUrls: Record<string, string>;
    };
    expect(t3Signed.signedUrls[adminNdaPath]).toContain('/hr-vault/');
    expect(t3Signed.signedUrls[rinaLegacyPath]).toContain('/proofs/');
    expect(t3Signed.signedUrls[imajiroSecretPath]).toBeUndefined();
  });

  it('normalizes both new object format and legacy string/boolean document formats cleanly in pure helpers', () => {
    const objSlot = parseHrDocumentSlot({
      path: 'member/u1/ktp-1.png',
      bucket: 'hr-vault',
      fileName: 'ktp-u1.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
      uploadedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(objSlot.present).toBe(true);
    expect(objSlot.file).toMatchObject({
      path: 'member/u1/ktp-1.png',
      bucket: 'hr-vault',
      fileName: 'ktp-u1.png',
    });

    const strSlot = parseHrDocumentSlot('hr-vault/abcdef12/170000-skbb.pdf');
    expect(strSlot.present).toBe(true);
    expect(strSlot.file).toMatchObject({
      path: 'hr-vault/abcdef12/170000-skbb.pdf',
      bucket: 'proofs',
      fileName: '170000-skbb.pdf',
      mimeType: 'application/pdf',
    });

    const merged = mergeHrDocumentsMap(
      { ktp: { path: 'member/u1/ktp-1.png', bucket: 'hr-vault', fileName: 'ktp.png', mimeType: 'image/png', sizeBytes: 10, uploadedAt: '2026-12-01' } },
      { ktp: true, bankBook: false }
    );
    expect(merged.ktp).toMatchObject({ path: 'member/u1/ktp-1.png' });
    expect(merged.bankBook).toBe(false);

    const refs = extractAllHrMetaStorageRefs({
      documents: {
        ktp: { path: 'member/u1/ktp-1.png', bucket: 'hr-vault' },
        nda: 'hr-vault/abcdef12/nda.pdf',
      },
    });
    expect(refs).toEqual([
      { bucket: 'hr-vault', path: 'member/u1/ktp-1.png' },
      { bucket: 'proofs', path: 'hr-vault/abcdef12/nda.pdf' },
    ]);
  });
});
