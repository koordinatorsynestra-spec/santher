import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  isSessionExpiredByWeeklyReset,
  isSessionRevoked,
} from '@/lib/auth/session-guard';
import { TEST_ADMIN_USER_PROFILE } from '@/lib/auth/test-admin-bypass';
import { getTestAdminServerSession } from '@/lib/auth/test-admin-server';
import {
  hasStoragePathTraversal,
  isStorageProofObjectPath,
} from '@/lib/equity-proof-utils';
import {
  extractAllHrMetaStorageRefs,
  HR_VAULT_BUCKET,
  isHrVaultObjectPath,
  stripHrVaultBucketPrefix,
} from '@/lib/hr-documents-utils';
import {
  getMemberHomeStudios,
  normalizeStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

function isHrVaultScopedPath(
  rawPath: string,
  requestedBucket: 'proofs' | 'hr-vault'
): boolean {
  if (requestedBucket === 'hr-vault') return true;
  const firstSegment = (rawPath.split('/')[0] ?? '').trim().toLowerCase();
  return (
    firstSegment === 'hr-vault' ||
    firstSegment === 'member' ||
    firstSegment === 'talent'
  );
}

function resolveDefaultBucketForPath(
  rawPath: string,
  requestedBucket: 'proofs' | 'hr-vault'
): 'hr-vault' | 'proofs' {
  if (requestedBucket === 'hr-vault') return 'hr-vault';
  const clean = rawPath.trim().replace(/^\/+/, '').toLowerCase();
  if (
    clean.startsWith('member/') ||
    clean.startsWith('talent/') ||
    clean.startsWith('hr-vault/member/') ||
    clean.startsWith('hr-vault/talent/')
  ) {
    return 'hr-vault';
  }
  return 'proofs';
}

/**
 * POST /api/storage/sign-proofs
 * Generates fresh signed URLs for `proofs` & `hr-vault` bucket object paths with strict caller RBAC:
 * - Rejects any path containing `..`, `\`, or URL-encoded traversal sequences (400)
 * - Tier 1: all valid paths
 * - Tier 2/3: paths under their studio_ids, finance_studio_ids, or HR vault paths belonging
 *   STRICTLY to non-Tier-1 members/talents inside caller's studio_ids (plus self)
 * - Tier 4: paths under their finance_studio_ids + own HR vault documents (`self`)
 */
export async function POST(request: NextRequest) {
  try {
    const bypassSession = await getTestAdminServerSession();
    const supabaseAdmin = createAdminClient();
    let callerProfile: {
      id: string;
      auth_user_id: string | null;
      email: string;
      tier: number;
      studio_ids: string[] | null;
      finance_studio_ids: string[] | null;
      is_active: boolean;
      session_revoked_at: string | null;
    } | null = null;

    if (bypassSession) {
      callerProfile = { ...TEST_ADMIN_USER_PROFILE };
    } else {
      const supabase = await createClient();
      const {
        data: { user: authUser },
        error: authErr,
      } = await supabase.auth.getUser();

      if (authErr || !authUser) {
        return NextResponse.json(
          { ok: false, error: 'Sesi tidak valid.' },
          { status: 401 }
        );
      }

      const callerEmail = (authUser.email ?? '').trim().toLowerCase();

      const { data: candidates, error: lookupErr } = await supabaseAdmin
        .from('users')
        .select(
          'id, auth_user_id, email, tier, studio_ids, finance_studio_ids, is_active, session_revoked_at'
        )
        .or(
          callerEmail
            ? `auth_user_id.eq.${authUser.id},email.eq.${callerEmail}`
            : `auth_user_id.eq.${authUser.id}`
        )
        .limit(2);

      if (lookupErr) {
        return NextResponse.json(
          { ok: false, error: 'Gagal memverifikasi sesi.' },
          { status: 500 }
        );
      }

      const foundProfile =
        candidates?.find((u) => u.auth_user_id === authUser.id) ??
        candidates?.find((u) => u.email.toLowerCase() === callerEmail) ??
        null;

      if (
        !foundProfile ||
        foundProfile.is_active !== true ||
        isSessionRevoked(
          authUser.last_sign_in_at,
          foundProfile.session_revoked_at
        ) ||
        isSessionExpiredByWeeklyReset(authUser.last_sign_in_at)
      ) {
        return NextResponse.json(
          { ok: false, error: 'Sesi Anda tidak aktif atau telah kedaluwarsa.' },
          { status: 401 }
        );
      }
      callerProfile = foundProfile;
    }

    const body = (await request.json()) as {
      paths?: unknown;
      bucket?: unknown;
      expiresIn?: unknown;
    };

    const requestedBucket: 'proofs' | 'hr-vault' =
      body.bucket === HR_VAULT_BUCKET ? 'hr-vault' : 'proofs';

    const rawPaths = Array.isArray(body.paths) ? body.paths : [];
    const trimmedStringPaths = rawPaths
      .filter((p): p is string => typeof p === 'string')
      .map((p) => p.trim())
      .filter(Boolean);

    if (trimmedStringPaths.some((p) => hasStoragePathTraversal(p))) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Path tidak valid (karakter path traversal ditolak).',
        },
        { status: 400 }
      );
    }

    const uniquePaths = Array.from(
      new Set(
        trimmedStringPaths.filter(
          (p) => isStorageProofObjectPath(p) || isHrVaultObjectPath(p)
        )
      )
    ).slice(0, 200);

    if (uniquePaths.length === 0) {
      return NextResponse.json({ ok: true, signedUrls: {} });
    }

    const tier = Number(callerProfile.tier ?? 4);
    const authorizedEntries: Array<{
      originalPath: string;
      storageBucket: 'hr-vault' | 'proofs';
      storagePath: string;
    }> = [];

    if (tier === 1) {
      for (const p of uniquePaths) {
        const storageBucket = resolveDefaultBucketForPath(p, requestedBucket);
        const storagePath =
          storageBucket === 'hr-vault' ? stripHrVaultBucketPrefix(p) : p;
        authorizedEntries.push({
          originalPath: p,
          storageBucket,
          storagePath,
        });
      }
    } else {
      const allowedStudioFolders = new Set<string>();
      for (const s of callerProfile.finance_studio_ids ?? []) {
        const norm = normalizeStudioSlug(String(s));
        if (norm) allowedStudioFolders.add(norm);
      }
      if (tier === 2 || tier === 3) {
        for (const s of callerProfile.studio_ids ?? []) {
          const norm = normalizeStudioSlug(String(s));
          if (norm) allowedStudioFolders.add(norm);
        }
      }

      const studioAuthorized: string[] = [];
      const hrVaultPaths: string[] = [];

      for (const p of uniquePaths) {
        if (isHrVaultScopedPath(p, requestedBucket)) {
          hrVaultPaths.push(p);
        } else {
          const firstSegment = (p.split('/')[0] ?? '').toLowerCase();
          if (allowedStudioFolders.has(normalizeStudioSlug(firstSegment))) {
            studioAuthorized.push(p);
          }
        }
      }

      for (const sp of studioAuthorized) {
        authorizedEntries.push({
          originalPath: sp,
          storageBucket: 'proofs',
          storagePath: sp,
        });
      }

      if (tier >= 2 && hrVaultPaths.length > 0) {
        const callerOpStudios = new Set(
          tier === 2 || tier === 3
            ? normalizeStudioSlugList(callerProfile.studio_ids)
            : []
        );

        type ScopedUserRow = {
          id: string;
          email?: string | null;
          tier?: number | null;
          studio_ids?: string[] | null;
          assigned_account_ids?: string[] | null;
          hr_meta?: unknown;
        };

        const [usersPrimaryRes, accountsRes, talentsRes] = await Promise.all([
          supabaseAdmin
            .from('users')
            .select('id, email, tier, studio_ids, assigned_account_ids, hr_meta'),
          supabaseAdmin.from('accounts').select('id, studio_id'),
          supabaseAdmin.from('studio_talents').select('id, studio_id, hr_meta'),
        ]);

        let userRows = usersPrimaryRes.data as ScopedUserRow[] | null;
        if (
          usersPrimaryRes.error &&
          usersPrimaryRes.error.message.includes('hr_meta')
        ) {
          const fallbackUsers = await supabaseAdmin
            .from('users')
            .select('id, email, tier, studio_ids, assigned_account_ids');
          userRows = fallbackUsers.data as ScopedUserRow[] | null;
        }

        const accountStudioMap = new Map<string, string>();
        for (const acc of accountsRes.data ?? []) {
          if (acc.id && acc.studio_id) {
            accountStudioMap.set(String(acc.id), String(acc.studio_id));
          }
        }

        const allowedExactRefs = new Map<string, 'hr-vault' | 'proofs'>();
        const forbiddenExactPaths = new Set<string>();
        const allowedMemberIds = new Set<string>();
        const forbiddenMemberIds = new Set<string>();
        const allowedTalentIds = new Set<string>();
        const forbiddenTalentIds = new Set<string>();
        const allowedLegacyFolders = new Set<string>();
        const forbiddenLegacyFolders = new Set<string>();

        for (const slug of Array.from(callerOpStudios)) {
          const prefix = slug.slice(0, 8).toLowerCase();
          if (prefix) allowedLegacyFolders.add(prefix);
        }

        const registerKeys = (raw: string, bucket: 'hr-vault' | 'proofs') => {
          allowedExactRefs.set(raw, bucket);
          allowedExactRefs.set(raw.toLowerCase(), bucket);
          const stripped = stripHrVaultBucketPrefix(raw);
          allowedExactRefs.set(stripped, bucket);
          allowedExactRefs.set(stripped.toLowerCase(), bucket);
        };

        const registerForbiddenKeys = (raw: string) => {
          forbiddenExactPaths.add(raw);
          forbiddenExactPaths.add(raw.toLowerCase());
          const stripped = stripHrVaultBucketPrefix(raw);
          forbiddenExactPaths.add(stripped);
          forbiddenExactPaths.add(stripped.toLowerCase());
        };

        for (const u of userRows ?? []) {
          const uTier = Number(u.tier ?? 4);
          const fullId = String(u.id ?? '').trim().toLowerCase();
          const idPrefix = fullId.slice(0, 8);
          const isSelf = u.id === callerProfile.id;
          const homeStudios = getMemberHomeStudios(u, accountStudioMap);
          const isInCallerStudio =
            !isSelf &&
            (tier === 2 || tier === 3) &&
            callerOpStudios.size > 0 &&
            uTier !== 1 &&
            homeStudios.some((s) => callerOpStudios.has(s));
          const isAllowedOwner = isSelf || isInCallerStudio;

          const refs = extractAllHrMetaStorageRefs(u.hr_meta);
          if (isAllowedOwner) {
            if (fullId) allowedMemberIds.add(fullId);
            if (idPrefix) allowedLegacyFolders.add(idPrefix);
            if (fullId) allowedLegacyFolders.add(fullId);
            for (const ref of refs) registerKeys(ref.path, ref.bucket);
          } else {
            if (fullId) forbiddenMemberIds.add(fullId);
            if (idPrefix) forbiddenLegacyFolders.add(idPrefix);
            if (fullId) forbiddenLegacyFolders.add(fullId);
            for (const ref of refs) registerForbiddenKeys(ref.path);
          }
        }

        if (!talentsRes.error && Array.isArray(talentsRes.data)) {
          for (const t of talentsRes.data as Array<{
            id?: string;
            studio_id?: string | null;
            hr_meta?: unknown;
          }>) {
            const tSlug = normalizeStudioSlug(String(t.studio_id ?? ''));
            const tFullId = String(t.id ?? '').trim().toLowerCase();
            const tPrefix = tFullId.slice(0, 8);
            const refs = extractAllHrMetaStorageRefs(t.hr_meta);
            const isAllowedTalent =
              (tier === 2 || tier === 3) &&
              Boolean(tSlug) &&
              callerOpStudios.has(tSlug);

            if (isAllowedTalent) {
              if (tFullId) allowedTalentIds.add(tFullId);
              if (tPrefix) allowedLegacyFolders.add(tPrefix);
              if (tFullId) allowedLegacyFolders.add(tFullId);
              for (const ref of refs) registerKeys(ref.path, ref.bucket);
            } else {
              if (tFullId) forbiddenTalentIds.add(tFullId);
              if (tPrefix) forbiddenLegacyFolders.add(tPrefix);
              if (tFullId) forbiddenLegacyFolders.add(tFullId);
              for (const ref of refs) registerForbiddenKeys(ref.path);
            }
          }
        }

        for (const p of hrVaultPaths) {
          const stripped = stripHrVaultBucketPrefix(p);
          const pLow = p.toLowerCase();
          const strippedLow = stripped.toLowerCase();

          if (
            forbiddenExactPaths.has(pLow) ||
            forbiddenExactPaths.has(strippedLow)
          ) {
            continue;
          }

          const matchedBucket =
            allowedExactRefs.get(p) ??
            allowedExactRefs.get(pLow) ??
            allowedExactRefs.get(stripped) ??
            allowedExactRefs.get(strippedLow);

          if (matchedBucket) {
            authorizedEntries.push({
              originalPath: p,
              storageBucket: matchedBucket,
              storagePath: matchedBucket === 'hr-vault' ? stripped : p,
            });
            continue;
          }

          const segments = stripped.split('/');
          const seg0 = (segments[0] ?? '').trim().toLowerCase();
          const seg1 = (segments[1] ?? '').trim().toLowerCase();

          if (
            seg0 === 'member' &&
            seg1 &&
            allowedMemberIds.has(seg1) &&
            !forbiddenMemberIds.has(seg1)
          ) {
            authorizedEntries.push({
              originalPath: p,
              storageBucket: 'hr-vault',
              storagePath: stripped,
            });
            continue;
          }

          if (
            seg0 === 'talent' &&
            seg1 &&
            allowedTalentIds.has(seg1) &&
            !forbiddenTalentIds.has(seg1)
          ) {
            authorizedEntries.push({
              originalPath: p,
              storageBucket: 'hr-vault',
              storagePath: stripped,
            });
            continue;
          }

          const origSegs = p.split('/');
          const origSeg0 = (origSegs[0] ?? '').trim().toLowerCase();
          const origSeg1 = (origSegs[1] ?? '').trim().toLowerCase();
          if (
            origSeg0 === 'hr-vault' &&
            origSeg1 &&
            allowedLegacyFolders.has(origSeg1) &&
            !forbiddenLegacyFolders.has(origSeg1)
          ) {
            const storageBucket = resolveDefaultBucketForPath(p, requestedBucket);
            authorizedEntries.push({
              originalPath: p,
              storageBucket,
              storagePath: storageBucket === 'hr-vault' ? stripped : p,
            });
          }
        }
      }
    }

    if (authorizedEntries.length === 0) {
      return NextResponse.json({ ok: true, signedUrls: {} });
    }

    const parsedExpires = Number(body.expiresIn);
    const expiresIn =
      Number.isFinite(parsedExpires) && parsedExpires >= 60 && parsedExpires <= 86400
        ? Math.round(parsedExpires)
        : 7200;

    const signedUrls: Record<string, string> = {};

    const signBucketEntries = async (
      bucketName: 'hr-vault' | 'proofs',
      entries: typeof authorizedEntries
    ) => {
      if (entries.length === 0) return;
      const pathsToSign = Array.from(new Set(entries.map((e) => e.storagePath)));
      const byStoragePath = new Map<string, string>();

      const { data: batchSigned, error: batchErr } = await supabaseAdmin.storage
        .from(bucketName)
        .createSignedUrls(pathsToSign, expiresIn);

      if (!batchErr && Array.isArray(batchSigned)) {
        for (const item of batchSigned) {
          if (item.path && item.signedUrl) {
            byStoragePath.set(item.path, item.signedUrl);
          }
        }
      }

      const missing = pathsToSign.filter((sp) => !byStoragePath.has(sp));
      if (missing.length > 0 && missing.length <= 25) {
        await Promise.all(
          missing.map(async (sp) => {
            const { data } = await supabaseAdmin.storage
              .from(bucketName)
              .createSignedUrl(sp, expiresIn);
            if (data?.signedUrl) {
              byStoragePath.set(sp, data.signedUrl);
            }
          })
        );
      }

      for (const entry of entries) {
        const url = byStoragePath.get(entry.storagePath);
        if (url) {
          signedUrls[entry.originalPath] = url;
        }
      }
    };

    await Promise.all([
      signBucketEntries(
        'proofs',
        authorizedEntries.filter((e) => e.storageBucket === 'proofs')
      ),
      signBucketEntries(
        HR_VAULT_BUCKET,
        authorizedEntries.filter((e) => e.storageBucket === 'hr-vault')
      ),
    ]);

    return NextResponse.json({ ok: true, signedUrls });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menandatangani URL bukti screenshot.',
      },
      { status: 500 }
    );
  }
}
