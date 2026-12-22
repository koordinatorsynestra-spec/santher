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
  ALLOWED_HR_DOC_MIME_TYPES,
  buildHrVaultObjectPath,
  HR_VAULT_BUCKET,
  isValidHrDocKey,
  MAX_HR_DOC_BYTES,
  mergeHrDocumentIntoMeta,
  parseHrDocumentSlot,
  validateHrDocumentFile,
  type HrDocKey,
  type HrStoredDocumentObject,
} from '@/lib/hr-documents-utils';
import {
  canViewerSeeHrMember,
  getMemberHomeStudios,
  normalizeCanonicalStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

type TargetType = 'member' | 'talent';

const MEMBER_SELECT_COLS =
  'id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, avatar_url, is_active, hr_meta';

const TALENT_SELECT_COLS =
  'id, studio_id, full_name, role_label, division, is_active, avatar_url, hr_meta, created_at, updated_at';

function normalizeSlug(raw: string): string {
  return normalizeCanonicalStudioSlug(raw) ?? (raw ?? '').trim().toLowerCase();
}

async function verifyActiveCaller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE },
    };
  }

  const supabase = await createClient();
  const {
    data: { user: authUser },
    error: authErr,
  } = await supabase.auth.getUser();

  if (authErr || !authUser) {
    return { ok: false as const, status: 401, error: 'Sesi tidak valid.' };
  }

  const supabaseAdmin = createAdminClient();
  const callerEmail = (authUser.email ?? '').trim().toLowerCase();

  const { data: candidates, error: lookupErr } = await supabaseAdmin
    .from('users')
    .select(
      'id, auth_user_id, email, role_label, tier, studio_ids, finance_studio_ids, is_active, session_revoked_at'
    )
    .or(
      callerEmail
        ? `auth_user_id.eq.${authUser.id},email.eq.${callerEmail}`
        : `auth_user_id.eq.${authUser.id}`
    )
    .limit(2);

  if (lookupErr) {
    return {
      ok: false as const,
      status: 500,
      error: 'Gagal memverifikasi sesi.',
    };
  }

  const callerProfile =
    candidates?.find((u) => u.auth_user_id === authUser.id) ??
    candidates?.find((u) => u.email.toLowerCase() === callerEmail) ??
    null;

  if (
    !callerProfile ||
    callerProfile.is_active !== true ||
    isSessionRevoked(
      authUser.last_sign_in_at,
      callerProfile.session_revoked_at
    ) ||
    isSessionExpiredByWeeklyReset(authUser.last_sign_in_at)
  ) {
    return {
      ok: false as const,
      status: 401,
      error: 'Sesi Anda tidak aktif atau telah kedaluwarsa.',
    };
  }

  return { ok: true as const, supabaseAdmin, callerProfile };
}

type VerifiedCaller = Extract<
  Awaited<ReturnType<typeof verifyActiveCaller>>,
  { ok: true }
>;

interface TargetAuthorizationResult {
  ok: true;
  targetType: TargetType;
  targetId: string;
  currentMeta: Record<string, unknown>;
}

interface TargetAuthorizationFailure {
  ok: false;
  status: number;
  error: string;
}

async function authorizeTarget(
  auth: VerifiedCaller,
  targetType: TargetType,
  targetId: string
): Promise<TargetAuthorizationResult | TargetAuthorizationFailure> {
  const callerTier = Number(auth.callerProfile.tier ?? 4);

  if (targetType === 'member') {
    const isSelf = targetId === auth.callerProfile.id;
    if (callerTier > 3 && !isSelf) {
      return {
        ok: false,
        status: 403,
        error: 'Akses edit dokumen HR ditolak untuk tier Anda.',
      };
    }

    const { data: targetRow, error: lookupErr } = await auth.supabaseAdmin
      .from('users')
      .select(
        'id, email, tier, studio_ids, finance_studio_ids, assigned_account_ids, hr_meta'
      )
      .eq('id', targetId)
      .maybeSingle();

    if (lookupErr) {
      return { ok: false, status: 500, error: lookupErr.message };
    }

    if (!targetRow) {
      return {
        ok: false,
        status: 404,
        error: 'Anggota HR tidak ditemukan.',
      };
    }

    if (callerTier !== 1 && !isSelf) {
      const targetDbTier = Number(targetRow.tier ?? 4);
      if (targetDbTier === 1) {
        return {
          ok: false,
          status: 403,
          error:
            'Akses ditolak. Tier 2/3 tidak dapat mengubah dokumen pengguna Tier 1.',
        };
      }

      const callerOpStudios = new Set(
        normalizeStudioSlugList(auth.callerProfile.studio_ids)
      );
      if (callerOpStudios.size === 0) {
        return {
          ok: false,
          status: 403,
          error: 'Akses edit dokumen HR ditolak untuk lingkup studio Anda.',
        };
      }

      const { data: accountRows } = await auth.supabaseAdmin
        .from('accounts')
        .select('id, studio_id');
      const accountStudioMap = new Map<string, string>();
      for (const acc of accountRows ?? []) {
        if (acc.id && acc.studio_id) {
          accountStudioMap.set(String(acc.id), String(acc.studio_id));
        }
      }

      const targetScopeInput = {
        id: targetRow.id,
        email: targetRow.email,
        tier: targetDbTier,
        studio_ids: (targetRow.studio_ids as string[] | null) ?? [],
        finance_studio_ids:
          (targetRow.finance_studio_ids as string[] | null) ?? [],
        assigned_account_ids:
          (targetRow.assigned_account_ids as string[] | null) ?? [],
      };

      const targetHomeStudios = getMemberHomeStudios(
        targetScopeInput,
        accountStudioMap
      );
      const callerScope = {
        id: auth.callerProfile.id,
        email: auth.callerProfile.email,
        tier: callerTier,
        studio_ids: (auth.callerProfile.studio_ids as string[] | null) ?? [],
        finance_studio_ids:
          (auth.callerProfile.finance_studio_ids as string[] | null) ?? [],
      };

      const inCallerStudio = targetHomeStudios.some((slug) =>
        callerOpStudios.has(slug)
      );
      if (
        !inCallerStudio ||
        !canViewerSeeHrMember(callerScope, targetScopeInput, accountStudioMap)
      ) {
        return {
          ok: false,
          status: 403,
          error:
            'Akses ditolak. Anggota berada di luar lingkup studio yang Anda kelola.',
        };
      }
    }

    const currentMeta =
      targetRow.hr_meta &&
      typeof targetRow.hr_meta === 'object' &&
      !Array.isArray(targetRow.hr_meta)
        ? (targetRow.hr_meta as Record<string, unknown>)
        : {};

    return { ok: true, targetType, targetId, currentMeta };
  }

  // targetType === 'talent'
  const { data: existingTalent, error: talentErr } = await auth.supabaseAdmin
    .from('studio_talents')
    .select('id, studio_id, hr_meta')
    .eq('id', targetId)
    .maybeSingle();

  if (talentErr) {
    return { ok: false, status: 500, error: talentErr.message };
  }

  if (!existingTalent) {
    return {
      ok: false,
      status: 404,
      error: 'Data talent tidak ditemukan.',
    };
  }

  const talentSlug = normalizeSlug(String(existingTalent.studio_id ?? ''));
  const canWriteTalent =
    callerTier === 1 ||
    ((callerTier === 2 || callerTier === 3) &&
      normalizeStudioSlugList(auth.callerProfile.studio_ids).includes(
        talentSlug
      ));

  if (!canWriteTalent) {
    return {
      ok: false,
      status: 403,
      error: 'Anda tidak memiliki izin mengubah dokumen talent pada studio ini.',
    };
  }

  const currentMeta =
    existingTalent.hr_meta &&
    typeof existingTalent.hr_meta === 'object' &&
    !Array.isArray(existingTalent.hr_meta)
      ? (existingTalent.hr_meta as Record<string, unknown>)
      : {};

  return { ok: true, targetType, targetId, currentMeta };
}

async function ensureHrVaultBucket(
  supabaseAdmin: VerifiedCaller['supabaseAdmin']
): Promise<void> {
  const { data: existingBucket, error: getErr } =
    await supabaseAdmin.storage.getBucket(HR_VAULT_BUCKET);

  if (!getErr && existingBucket) {
    return;
  }

  const { error: createErr } = await supabaseAdmin.storage.createBucket(
    HR_VAULT_BUCKET,
    {
      public: false,
      fileSizeLimit: MAX_HR_DOC_BYTES,
      allowedMimeTypes: [...ALLOWED_HR_DOC_MIME_TYPES],
    }
  );

  if (createErr) {
    const msg = (createErr.message ?? '').toLowerCase();
    if (msg.includes('already exists') || msg.includes('duplicate')) {
      return;
    }
    throw new Error(
      `Gagal menyiapkan private storage bucket "${HR_VAULT_BUCKET}": ${createErr.message}`
    );
  }
}

interface UploadLikeFile {
  name?: string;
  type?: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

function isUploadLikeFile(val: unknown): val is UploadLikeFile {
  return (
    val !== null &&
    val !== undefined &&
    typeof val === 'object' &&
    typeof (val as { arrayBuffer?: unknown }).arrayBuffer === 'function' &&
    typeof (val as { size?: unknown }).size === 'number'
  );
}

/**
 * POST /api/hr/documents
 * Server-side authenticated multipart upload into private bucket `hr-vault` via `supabaseAdmin`,
 * followed by atomic non-destructive `hr_meta.documents[docKey]` merge on `public.users` or `public.studio_talents`.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Payload upload harus menggunakan multipart FormData.' },
        { status: 400 }
      );
    }

    const rawTargetType = String(formData.get('targetType') ?? '').trim();
    const targetId = String(formData.get('targetId') ?? '').trim();
    const rawDocKey = String(formData.get('docKey') ?? '').trim();
    const fileEntry = formData.get('file');

    if (rawTargetType !== 'member' && rawTargetType !== 'talent') {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter targetType tidak valid (wajib "member" atau "talent").',
        },
        { status: 400 }
      );
    }

    if (!targetId) {
      return NextResponse.json(
        { ok: false, error: 'Parameter targetId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!isValidHrDocKey(rawDocKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter docKey tidak valid (ktp, nda, skbb, atau bankBook).',
        },
        { status: 400 }
      );
    }
    const docKey: HrDocKey = rawDocKey;

    if (!isUploadLikeFile(fileEntry)) {
      return NextResponse.json(
        { ok: false, error: 'File dokumen wajib disertakan.' },
        { status: 400 }
      );
    }

    const validation = validateHrDocumentFile({
      name: fileEntry.name,
      type: fileEntry.type,
      size: fileEntry.size,
    });
    if (!validation.ok) {
      return NextResponse.json(
        { ok: false, error: validation.error },
        { status: 400 }
      );
    }

    const targetAuth = await authorizeTarget(auth, rawTargetType, targetId);
    if (!targetAuth.ok) {
      return NextResponse.json(
        { ok: false, error: targetAuth.error },
        { status: targetAuth.status }
      );
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_HR_DOC_BYTES) {
      const byteValidation = validateHrDocumentFile({
        name: fileEntry.name,
        type: fileEntry.type,
        size: bytes.byteLength,
      });
      return NextResponse.json(
        {
          ok: false,
          error: !byteValidation.ok
            ? byteValidation.error
            : 'Ukuran file melebihi batas maksimal 10 MB.',
        },
        { status: 400 }
      );
    }

    await ensureHrVaultBucket(auth.supabaseAdmin);

    const objectPath = buildHrVaultObjectPath(
      rawTargetType,
      targetId,
      docKey,
      validation.ext
    );

    const { error: uploadErr } = await auth.supabaseAdmin.storage
      .from(HR_VAULT_BUCKET)
      .upload(objectPath, bytes, {
        contentType: validation.mimeType,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json(
        {
          ok: false,
          error: `Gagal mengunggah file ke HR Vault (${uploadErr.message}).`,
        },
        { status: 500 }
      );
    }

    const currentDocs =
      targetAuth.currentMeta.documents &&
      typeof targetAuth.currentMeta.documents === 'object' &&
      !Array.isArray(targetAuth.currentMeta.documents)
        ? (targetAuth.currentMeta.documents as Record<string, unknown>)
        : {};
    const currentDocFiles =
      targetAuth.currentMeta.documentFiles &&
      typeof targetAuth.currentMeta.documentFiles === 'object' &&
      !Array.isArray(targetAuth.currentMeta.documentFiles)
        ? (targetAuth.currentMeta.documentFiles as Record<string, unknown>)
        : {};
    const previousFile = parseHrDocumentSlot(
      currentDocs[docKey],
      currentDocFiles[docKey]
    ).file;

    const documentObj: HrStoredDocumentObject = {
      path: objectPath,
      bucket: HR_VAULT_BUCKET,
      fileName: validation.safeFileName,
      mimeType: validation.mimeType,
      sizeBytes: bytes.byteLength,
      uploadedAt: new Date().toISOString(),
      uploadedBy: auth.callerProfile.id,
    };

    const mergedMeta = mergeHrDocumentIntoMeta(
      targetAuth.currentMeta,
      docKey,
      documentObj
    );

    if (rawTargetType === 'member') {
      const { data: updatedMember, error: updateErr } = await auth.supabaseAdmin
        .from('users')
        .update({ hr_meta: mergedMeta })
        .eq('id', targetId)
        .select(MEMBER_SELECT_COLS)
        .single();

      if (updateErr || !updatedMember) {
        await auth.supabaseAdmin.storage
          .from(HR_VAULT_BUCKET)
          .remove([objectPath])
          .catch(() => undefined);
        return NextResponse.json(
          {
            ok: false,
            error: `Gagal menyimpan metadata dokumen ke database: ${
              updateErr?.message ?? 'Unknown error'
            }`,
          },
          { status: 500 }
        );
      }

      if (
        previousFile &&
        (previousFile.bucket === 'hr-vault' || previousFile.bucket === 'proofs') &&
        previousFile.path !== objectPath
      ) {
        await auth.supabaseAdmin.storage
          .from(previousFile.bucket)
          .remove([previousFile.path])
          .catch(() => undefined);
      }

      const { data: signedData } = await auth.supabaseAdmin.storage
        .from(HR_VAULT_BUCKET)
        .createSignedUrl(objectPath, 7200);

      return NextResponse.json({
        ok: true,
        document: documentObj,
        signedUrl: signedData?.signedUrl ?? null,
        hr_meta: updatedMember.hr_meta,
        member: updatedMember,
      });
    }

    const { data: updatedTalent, error: updateTalentErr } =
      await auth.supabaseAdmin
        .from('studio_talents')
        .update({
          hr_meta: mergedMeta,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetId)
        .select(TALENT_SELECT_COLS)
        .single();

    if (updateTalentErr || !updatedTalent) {
      await auth.supabaseAdmin.storage
        .from(HR_VAULT_BUCKET)
        .remove([objectPath])
        .catch(() => undefined);
      return NextResponse.json(
        {
          ok: false,
          error: `Gagal menyimpan metadata dokumen talent ke database: ${
            updateTalentErr?.message ?? 'Unknown error'
          }`,
        },
        { status: 500 }
      );
    }

    if (
      previousFile &&
      (previousFile.bucket === 'hr-vault' || previousFile.bucket === 'proofs') &&
      previousFile.path !== objectPath
    ) {
      await auth.supabaseAdmin.storage
        .from(previousFile.bucket)
        .remove([previousFile.path])
        .catch(() => undefined);
    }

    const { data: signedData } = await auth.supabaseAdmin.storage
      .from(HR_VAULT_BUCKET)
      .createSignedUrl(objectPath, 7200);

    return NextResponse.json({
      ok: true,
      document: documentObj,
      signedUrl: signedData?.signedUrl ?? null,
      hr_meta: updatedTalent.hr_meta,
      talent: {
        ...updatedTalent,
        studio_slug: normalizeSlug(String(updatedTalent.studio_id ?? '')),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal mengunggah dokumen HR.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/hr/documents
 * Removes a single HR document slot atomically from `hr_meta.documents` + `hr_meta.documentFiles`
 * and cleans up the backing Storage object from `hr-vault` / legacy `proofs`.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { searchParams } = new URL(request.url);
    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      }
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Payload JSON tidak valid.' },
        { status: 400 }
      );
    }

    const rawTargetType = String(
      body.targetType ?? searchParams.get('targetType') ?? ''
    ).trim();
    const targetId = String(
      body.targetId ?? searchParams.get('targetId') ?? ''
    ).trim();
    const rawDocKey = String(
      body.docKey ?? searchParams.get('docKey') ?? ''
    ).trim();

    if (rawTargetType !== 'member' && rawTargetType !== 'talent') {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter targetType tidak valid (wajib "member" atau "talent").',
        },
        { status: 400 }
      );
    }

    if (!targetId) {
      return NextResponse.json(
        { ok: false, error: 'Parameter targetId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!isValidHrDocKey(rawDocKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter docKey tidak valid (ktp, nda, skbb, atau bankBook).',
        },
        { status: 400 }
      );
    }
    const docKey: HrDocKey = rawDocKey;

    const targetAuth = await authorizeTarget(auth, rawTargetType, targetId);
    if (!targetAuth.ok) {
      return NextResponse.json(
        { ok: false, error: targetAuth.error },
        { status: targetAuth.status }
      );
    }

    const currentDocs =
      targetAuth.currentMeta.documents &&
      typeof targetAuth.currentMeta.documents === 'object' &&
      !Array.isArray(targetAuth.currentMeta.documents)
        ? (targetAuth.currentMeta.documents as Record<string, unknown>)
        : {};
    const currentDocFiles =
      targetAuth.currentMeta.documentFiles &&
      typeof targetAuth.currentMeta.documentFiles === 'object' &&
      !Array.isArray(targetAuth.currentMeta.documentFiles)
        ? (targetAuth.currentMeta.documentFiles as Record<string, unknown>)
        : {};
    const previousFile = parseHrDocumentSlot(
      currentDocs[docKey],
      currentDocFiles[docKey]
    ).file;

    const mergedMeta = mergeHrDocumentIntoMeta(
      targetAuth.currentMeta,
      docKey,
      null
    );

    if (rawTargetType === 'member') {
      const { data: updatedMember, error: updateErr } = await auth.supabaseAdmin
        .from('users')
        .update({ hr_meta: mergedMeta })
        .eq('id', targetId)
        .select(MEMBER_SELECT_COLS)
        .single();

      if (updateErr || !updatedMember) {
        return NextResponse.json(
          {
            ok: false,
            error: `Gagal menghapus dokumen dari database: ${
              updateErr?.message ?? 'Unknown error'
            }`,
          },
          { status: 500 }
        );
      }

      if (
        previousFile &&
        (previousFile.bucket === 'hr-vault' || previousFile.bucket === 'proofs')
      ) {
        await auth.supabaseAdmin.storage
          .from(previousFile.bucket)
          .remove([previousFile.path])
          .catch(() => undefined);
      }

      return NextResponse.json({
        ok: true,
        docKey,
        hr_meta: updatedMember.hr_meta,
        member: updatedMember,
      });
    }

    const { data: updatedTalent, error: updateTalentErr } =
      await auth.supabaseAdmin
        .from('studio_talents')
        .update({
          hr_meta: mergedMeta,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetId)
        .select(TALENT_SELECT_COLS)
        .single();

    if (updateTalentErr || !updatedTalent) {
      return NextResponse.json(
        {
          ok: false,
          error: `Gagal menghapus dokumen talent dari database: ${
            updateTalentErr?.message ?? 'Unknown error'
          }`,
        },
        { status: 500 }
      );
    }

    if (
      previousFile &&
      (previousFile.bucket === 'hr-vault' || previousFile.bucket === 'proofs')
    ) {
      await auth.supabaseAdmin.storage
        .from(previousFile.bucket)
        .remove([previousFile.path])
        .catch(() => undefined);
    }

    return NextResponse.json({
      ok: true,
      docKey,
      hr_meta: updatedTalent.hr_meta,
      talent: {
        ...updatedTalent,
        studio_slug: normalizeSlug(String(updatedTalent.studio_id ?? '')),
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menghapus dokumen HR.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
