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
  canViewerSeeHrMember,
  getMemberHomeStudios,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';
import { mergeHrDocumentsMap } from '@/lib/hr-documents-utils';

const HR_SELECT_COLS =
  'id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, avatar_url, is_active, hr_meta';

const HR_SELECT_COLS_FALLBACK =
  'id, email, full_name, role_label, division, tier, studio_ids, finance_studio_ids, assigned_account_ids, avatar_url, is_active';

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
    return { ok: false as const, status: 500, error: 'Gagal memverifikasi sesi.' };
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

/**
 * GET /api/hr/members
 * Hydrates HR & Database 100% live from public.users (all 39 real personnel, zero mock rows).
 */
export async function GET() {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    let queryData: unknown[] | null = null;
    let queryError: { message: string } | null = null;

    const primaryRes = await auth.supabaseAdmin
      .from('users')
      .select(HR_SELECT_COLS)
      .order('tier', { ascending: true })
      .order('full_name', { ascending: true });

    queryData = primaryRes.data;
    queryError = primaryRes.error;

    // Graceful fallback if hr_meta migration hasn't been executed yet
    if (queryError && queryError.message.includes('hr_meta')) {
      const fallbackRes = await auth.supabaseAdmin
        .from('users')
        .select(HR_SELECT_COLS_FALLBACK)
        .order('tier', { ascending: true })
        .order('full_name', { ascending: true });
      queryData = fallbackRes.data;
      queryError = fallbackRes.error;
    }

    if (queryError) {
      return NextResponse.json(
        { ok: false, error: queryError.message },
        { status: 500 }
      );
    }

    const allRows = (queryData ?? []) as Array<Record<string, unknown>>;
    const { data: accountRows } = await auth.supabaseAdmin
      .from('accounts')
      .select('id, studio_id');
    const accountStudioMap = new Map<string, string>();
    for (const acc of accountRows ?? []) {
      if (acc.id && acc.studio_id) {
        accountStudioMap.set(String(acc.id), String(acc.studio_id));
      }
    }

    const callerTier = Number(auth.callerProfile.tier);
    const callerScope = {
      id: auth.callerProfile.id,
      email: auth.callerProfile.email,
      tier: callerTier,
      studio_ids: (auth.callerProfile.studio_ids as string[] | null) ?? [],
      finance_studio_ids:
        (auth.callerProfile.finance_studio_ids as string[] | null) ?? [],
    };

    const visibleRows =
      callerTier === 1
        ? allRows
        : allRows.filter((row) =>
            canViewerSeeHrMember(
              callerScope,
              {
                id: String(row.id ?? ''),
                email: String(row.email ?? ''),
                tier: Number(row.tier ?? 4),
                studio_ids: (row.studio_ids as string[] | null) ?? [],
                finance_studio_ids:
                  (row.finance_studio_ids as string[] | null) ?? [],
                assigned_account_ids:
                  (row.assigned_account_ids as string[] | null) ?? [],
              },
              accountStudioMap
            )
          );

    return NextResponse.json({ ok: true, members: visibleRows });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memuat database HR.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/hr/members
 * Persists editable HR fields (hr_meta JSONB + optional avatar_url) to public.users
 * so Super Admin and HR & Database stay 100% synced two-way.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as {
      id?: string;
      hr_meta?: Record<string, unknown>;
      display_order?: number | null;
      avatar_url?: string | null;
      full_name?: string;
      role_label?: string;
    };

    const targetId = typeof body.id === 'string' ? body.id.trim() : '';
    if (!targetId) {
      return NextResponse.json(
        { ok: false, error: 'Parameter id wajib diisi.' },
        { status: 400 }
      );
    }

    const callerTier = Number(auth.callerProfile.tier);
    const isSelf = targetId === auth.callerProfile.id;
    if (callerTier > 3 && !isSelf) {
      return NextResponse.json(
        { ok: false, error: 'Akses edit HR ditolak untuk tier Anda.' },
        { status: 403 }
      );
    }

    type TargetUserRow = {
      id: string;
      email: string | null;
      tier: number | null;
      studio_ids: string[] | null;
      finance_studio_ids: string[] | null;
      assigned_account_ids: string[] | null;
      hr_meta?: unknown;
    };

    let targetRow: TargetUserRow | null = null;
    let targetLookupErr: { message: string } | null = null;

    const primaryTargetRes = await auth.supabaseAdmin
      .from('users')
      .select(
        'id, email, tier, studio_ids, finance_studio_ids, assigned_account_ids, hr_meta'
      )
      .eq('id', targetId)
      .maybeSingle();

    targetRow = primaryTargetRes.data as TargetUserRow | null;
    targetLookupErr = primaryTargetRes.error;

    if (targetLookupErr && targetLookupErr.message.includes('hr_meta')) {
      const fallbackTargetRes = await auth.supabaseAdmin
        .from('users')
        .select(
          'id, email, tier, studio_ids, finance_studio_ids, assigned_account_ids'
        )
        .eq('id', targetId)
        .maybeSingle();
      targetRow = fallbackTargetRes.data as TargetUserRow | null;
      targetLookupErr = fallbackTargetRes.error;
    }

    if (targetLookupErr) {
      return NextResponse.json(
        { ok: false, error: targetLookupErr.message },
        { status: 500 }
      );
    }

    if (!targetRow) {
      return NextResponse.json(
        { ok: false, error: 'Anggota HR tidak ditemukan.' },
        { status: 404 }
      );
    }

    if (callerTier !== 1 && !isSelf) {
      const targetDbTier = Number(targetRow.tier ?? 4);
      if (targetDbTier === 1) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Tier 2/3 tidak dapat mengubah data pengguna Tier 1.',
          },
          { status: 403 }
        );
      }

      const callerOpStudios = new Set(
        normalizeStudioSlugList(auth.callerProfile.studio_ids)
      );
      if (callerOpStudios.size === 0) {
        return NextResponse.json(
          { ok: false, error: 'Akses edit HR ditolak untuk lingkup studio Anda.' },
          { status: 403 }
        );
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
        studio_ids: targetRow.studio_ids ?? [],
        finance_studio_ids: targetRow.finance_studio_ids ?? [],
        assigned_account_ids: targetRow.assigned_account_ids ?? [],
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
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Anggota berada di luar lingkup studio yang Anda kelola.',
          },
          { status: 403 }
        );
      }
    }

    const updatePayload: Record<string, unknown> = {};
    const hasMetaPatch =
      (body.hr_meta !== undefined &&
        body.hr_meta !== null &&
        typeof body.hr_meta === 'object' &&
        !Array.isArray(body.hr_meta)) ||
      body.display_order !== undefined;

    if (hasMetaPatch) {
      const currentMeta =
        targetRow.hr_meta &&
        typeof targetRow.hr_meta === 'object' &&
        !Array.isArray(targetRow.hr_meta)
          ? (targetRow.hr_meta as Record<string, unknown>)
          : {};

      const incomingMeta =
        body.hr_meta &&
        typeof body.hr_meta === 'object' &&
        !Array.isArray(body.hr_meta)
          ? body.hr_meta
          : {};

      // Non-destructive deep merge for documents/documentFiles so existing Vault data is never wiped
      const currentDocs =
        currentMeta.documents &&
        typeof currentMeta.documents === 'object' &&
        !Array.isArray(currentMeta.documents)
          ? (currentMeta.documents as Record<string, unknown>)
          : undefined;
      const incomingDocs =
        incomingMeta.documents &&
        typeof incomingMeta.documents === 'object' &&
        !Array.isArray(incomingMeta.documents)
          ? (incomingMeta.documents as Record<string, unknown>)
          : undefined;

      const currentDocFiles =
        currentMeta.documentFiles &&
        typeof currentMeta.documentFiles === 'object' &&
        !Array.isArray(currentMeta.documentFiles)
          ? (currentMeta.documentFiles as Record<string, unknown>)
          : undefined;
      const incomingDocFiles =
        incomingMeta.documentFiles &&
        typeof incomingMeta.documentFiles === 'object' &&
        !Array.isArray(incomingMeta.documentFiles)
          ? (incomingMeta.documentFiles as Record<string, unknown>)
          : undefined;

      const mergedMeta: Record<string, unknown> = {
        ...currentMeta,
        ...incomingMeta,
        ...(currentDocs || incomingDocs
          ? { documents: mergeHrDocumentsMap(currentDocs, incomingDocs) }
          : {}),
        ...(incomingDocFiles !== undefined
          ? { documentFiles: incomingDocFiles }
          : currentDocFiles !== undefined
            ? { documentFiles: currentDocFiles }
            : {}),
      };

      // Keep phone / whatsapp / whatsapp_url / bank / join_date aliases synchronized cleanly
      const rawPhone =
        typeof mergedMeta.phone === 'string' && mergedMeta.phone.trim()
          ? mergedMeta.phone.trim()
          : typeof mergedMeta.whatsapp === 'string' && mergedMeta.whatsapp.trim()
            ? mergedMeta.whatsapp.trim()
            : '';
      if (rawPhone && !mergedMeta.whatsapp_url) {
        const digits = rawPhone.replace(/[^0-9]/g, '');
        if (digits) {
          const intl = digits.startsWith('0')
            ? `62${digits.slice(1)}`
            : digits.startsWith('62')
              ? digits
              : `62${digits}`;
          mergedMeta.whatsapp_url = `https://wa.me/${intl}`;
        }
      }

      const rawDisplayOrder =
        body.display_order !== undefined
          ? body.display_order
          : incomingMeta.display_order;

      if (rawDisplayOrder !== undefined) {
        if (rawDisplayOrder === null) {
          delete mergedMeta.display_order;
        } else {
          const parsedOrder = Number(rawDisplayOrder);
          if (Number.isFinite(parsedOrder)) {
            mergedMeta.display_order = Math.max(0, Math.round(parsedOrder));
          }
        }
      }

      updatePayload.hr_meta = mergedMeta;
    }
    if (body.avatar_url !== undefined) {
      const clean =
        typeof body.avatar_url === 'string' &&
        body.avatar_url.trim() &&
        !body.avatar_url.startsWith('data:') &&
        !body.avatar_url.startsWith('blob:')
          ? body.avatar_url.trim()
          : null;
      updatePayload.avatar_url = clean;
    }
    if (callerTier === 1 && typeof body.full_name === 'string' && body.full_name.trim()) {
      updatePayload.full_name = body.full_name.trim();
    }
    if (callerTier === 1 && typeof body.role_label === 'string' && body.role_label.trim()) {
      updatePayload.role_label = body.role_label.trim();
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Tidak ada field yang diperbarui.' },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabaseAdmin
      .from('users')
      .update(updatePayload)
      .eq('id', targetId)
      .select(HR_SELECT_COLS)
      .single();

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, member: data });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menyimpan data HR.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
