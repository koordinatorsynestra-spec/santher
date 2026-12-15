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
  normalizeStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';

const ALLOWED_CATEGORIES = new Set([
  'Pengumuman',
  'Event',
  'Kontrak',
  'Dokumen & Drive',
]);

const HUB_SELECT_WITH_STUDIO =
  'id, title, category, target_scope, target_studio, is_pinned, description, drive_links, attachments, created_by, created_by_name, created_at, updated_at';

const HUB_SELECT_SCOPE_ONLY =
  'id, title, category, target_scope, is_pinned, description, drive_links, attachments, created_by, created_by_name, created_at, updated_at';

function normalizeHubRow(raw: Record<string, unknown>) {
  const scope =
    (typeof raw.target_scope === 'string' && raw.target_scope.trim()) ||
    (typeof raw.target_studio === 'string' && raw.target_studio.trim()) ||
    'global';
  const bodyText =
    (typeof raw.description === 'string' ? raw.description : undefined) ??
    (typeof raw.content === 'string' ? raw.content : undefined) ??
    '';
  const authorName =
    (typeof raw.created_by_name === 'string' ? raw.created_by_name : undefined) ??
    (typeof raw.author_name === 'string' ? raw.author_name : undefined) ??
    'Manajemen Santer Workspace';

  return {
    id: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    category: String(raw.category ?? 'Pengumuman'),
    target_scope: scope,
    target_studio: scope,
    is_pinned: Boolean(raw.is_pinned),
    content: bodyText,
    description: bodyText,
    drive_links: Array.isArray(raw.drive_links) ? raw.drive_links : [],
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    created_by: typeof raw.created_by === 'string' ? raw.created_by : null,
    author_name: authorName,
    created_by_name: authorName,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? raw.created_at ?? new Date().toISOString()),
  };
}

function isMissingTargetStudioErr(err: { message?: string } | null): boolean {
  return Boolean(err?.message?.toLowerCase().includes('target_studio'));
}

function canTier2AccessHubScope(
  callerStudioIds: string[] | null | undefined,
  rawScope: string | null | undefined
): boolean {
  const allowed = normalizeStudioSlugList(callerStudioIds);
  const scope = normalizeStudioSlug(String(rawScope ?? ''));
  return Boolean(
    scope && scope !== 'global' && scope !== 'all' && allowed.includes(scope)
  );
}

async function fetchHubPostScope(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  id: string
): Promise<{
  ok: true;
  scope: string;
} | {
  ok: false;
  status: 404 | 500;
  error: string;
}> {
  let { data, error } = await supabaseAdmin
    .from('management_hub_items')
    .select('id, target_scope, target_studio')
    .eq('id', id)
    .maybeSingle();

  if (error && isMissingTargetStudioErr(error)) {
    const retry = await supabaseAdmin
      .from('management_hub_items')
      .select('id, target_scope')
      .eq('id', id)
      .maybeSingle();
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) {
    return { ok: false, status: 500, error: error.message };
  }
  if (!data) {
    return { ok: false, status: 404, error: 'Postingan Hub tidak ditemukan.' };
  }

  const row = data as { target_scope?: string | null; target_studio?: string | null };
  const scope =
    (typeof row.target_scope === 'string' && row.target_scope.trim()) ||
    (typeof row.target_studio === 'string' && row.target_studio.trim()) ||
    'global';
  return { ok: true, scope };
}

async function verifyCaller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE },
    };
  }

  const supabase = createClient();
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
      'id, auth_user_id, email, full_name, tier, studio_ids, is_active, session_revoked_at'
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
 * GET /api/hub — Read all Management Hub items (strictly Tier 1, Tier 2, and Tier 3; blocked for Tier 4).
 */
export async function GET() {
  try {
    const auth = await verifyCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (![1, 2, 3].includes(Number(auth.callerProfile.tier))) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses Info & Dokumen dibatasi khusus untuk Koordinator (Tier 3) ke atas.',
        },
        { status: 403 }
      );
    }

    let { data, error } = await auth.supabaseAdmin
      .from('management_hub_items')
      .select(HUB_SELECT_WITH_STUDIO)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false });

    if (error && isMissingTargetStudioErr(error)) {
      const retry = await auth.supabaseAdmin
        .from('management_hub_items')
        .select(HUB_SELECT_SCOPE_ONLY)
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false });
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      items: (data ?? []).map((row) =>
        normalizeHubRow(row as Record<string, unknown>)
      ),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memuat Info & Dokumen.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/hub — Create a new Management Hub post (Strictly Tier 1 & Tier 2).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await verifyCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (![1, 2].includes(Number(auth.callerProfile.tier))) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1 & Tier 2 Manajemen yang dapat membuat postingan Info & Dokumen.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      return NextResponse.json(
        { ok: false, error: 'Judul wajib diisi.' },
        { status: 400 }
      );
    }

    const rawCategory =
      typeof body.category === 'string' ? body.category.trim() : 'Pengumuman';
    const category = ALLOWED_CATEGORIES.has(rawCategory)
      ? rawCategory
      : 'Pengumuman';

    const resolvedScope =
      (typeof body.target_scope === 'string' && body.target_scope.trim()) ||
      (typeof body.target_studio === 'string' && body.target_studio.trim()) ||
      'global';

    if (
      Number(auth.callerProfile.tier) === 2 &&
      !canTier2AccessHubScope(auth.callerProfile.studio_ids, resolvedScope)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Tier 2 hanya dapat membuat postingan Hub untuk studio yang Anda kelola.',
        },
        { status: 403 }
      );
    }
    const resolvedBody =
      typeof body.description === 'string'
        ? body.description.trim()
        : typeof body.content === 'string'
          ? body.content.trim()
          : '';

    const baseRow = {
      title,
      category,
      target_scope: resolvedScope.toLowerCase(),
      is_pinned: Boolean(body.is_pinned),
      description: resolvedBody,
      drive_links: Array.isArray(body.drive_links) ? body.drive_links : [],
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      created_by: auth.callerProfile.id,
      created_by_name: auth.callerProfile.full_name || auth.callerProfile.email,
    };

    let { data, error } = await auth.supabaseAdmin
      .from('management_hub_items')
      .insert({ ...baseRow, target_studio: resolvedScope.toLowerCase() })
      .select(HUB_SELECT_WITH_STUDIO)
      .single();

    if (error && isMissingTargetStudioErr(error)) {
      const retry = await auth.supabaseAdmin
        .from('management_hub_items')
        .insert(baseRow)
        .select(HUB_SELECT_SCOPE_ONLY)
        .single();
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error || !data) {
      return NextResponse.json(
        { ok: false, error: error?.message || 'Gagal membuat postingan Hub.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      item: normalizeHubRow(data as Record<string, unknown>),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal membuat postingan Hub.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/hub — Edit an existing Management Hub post (Strictly Tier 1 & Tier 2).
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await verifyCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (![1, 2].includes(Number(auth.callerProfile.tier))) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1 & Tier 2 Manajemen yang dapat mengubah postingan.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'Parameter id wajib diisi.' },
        { status: 400 }
      );
    }

    const existingScopeRes = await fetchHubPostScope(auth.supabaseAdmin, id);
    if (!existingScopeRes.ok) {
      return NextResponse.json(
        { ok: false, error: existingScopeRes.error },
        { status: existingScopeRes.status }
      );
    }

    const rawScope =
      (typeof body.target_scope === 'string' && body.target_scope.trim()) ||
      (typeof body.target_studio === 'string' && body.target_studio.trim()) ||
      '';

    if (Number(auth.callerProfile.tier) === 2) {
      if (
        !canTier2AccessHubScope(
          auth.callerProfile.studio_ids,
          existingScopeRes.scope
        ) ||
        (rawScope &&
          !canTier2AccessHubScope(auth.callerProfile.studio_ids, rawScope))
      ) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Akses ditolak. Tier 2 hanya dapat mengubah postingan milik studio Anda.',
          },
          { status: 403 }
        );
      }
    }

    const updatePayload: Record<string, unknown> = {};
    if (typeof body.title === 'string' && body.title.trim()) {
      updatePayload.title = body.title.trim();
    }
    if (
      typeof body.category === 'string' &&
      ALLOWED_CATEGORIES.has(body.category.trim())
    ) {
      updatePayload.category = body.category.trim();
    }
    if (rawScope) {
      updatePayload.target_scope = rawScope.toLowerCase();
      updatePayload.target_studio = rawScope.toLowerCase();
    }
    if (typeof body.is_pinned === 'boolean') {
      updatePayload.is_pinned = body.is_pinned;
    }
    if (typeof body.description === 'string') {
      updatePayload.description = body.description.trim();
    } else if (typeof body.content === 'string') {
      updatePayload.description = body.content.trim();
    }
    if (Array.isArray(body.drive_links)) {
      updatePayload.drive_links = body.drive_links;
    }
    if (Array.isArray(body.attachments)) {
      updatePayload.attachments = body.attachments;
    }

    let { data, error } = await auth.supabaseAdmin
      .from('management_hub_items')
      .update(updatePayload)
      .eq('id', id)
      .select(HUB_SELECT_WITH_STUDIO)
      .single();

    if (error && isMissingTargetStudioErr(error)) {
      const { target_studio: _omit, ...scopeOnlyPayload } = updatePayload;
      const retry = await auth.supabaseAdmin
        .from('management_hub_items')
        .update(scopeOnlyPayload)
        .eq('id', id)
        .select(HUB_SELECT_SCOPE_ONLY)
        .single();
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error || !data) {
      return NextResponse.json(
        {
          ok: false,
          error: error?.message || 'Gagal memperbarui postingan Hub.',
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      item: normalizeHubRow(data as Record<string, unknown>),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memperbarui postingan Hub.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/hub?id=<uuid> — Delete a Management Hub post (Strictly Tier 1 & Tier 2).
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await verifyCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (![1, 2].includes(Number(auth.callerProfile.tier))) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1 & Tier 2 Manajemen yang dapat menghapus postingan.',
        },
        { status: 403 }
      );
    }

    const id = request.nextUrl.searchParams.get('id')?.trim() ?? '';
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'Parameter id wajib diisi.' },
        { status: 400 }
      );
    }

    const existingScopeRes = await fetchHubPostScope(auth.supabaseAdmin, id);
    if (!existingScopeRes.ok) {
      return NextResponse.json(
        { ok: false, error: existingScopeRes.error },
        { status: existingScopeRes.status }
      );
    }

    if (
      Number(auth.callerProfile.tier) === 2 &&
      !canTier2AccessHubScope(
        auth.callerProfile.studio_ids,
        existingScopeRes.scope
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Tier 2 hanya dapat menghapus postingan milik studio Anda.',
        },
        { status: 403 }
      );
    }

    const { error } = await auth.supabaseAdmin
      .from('management_hub_items')
      .delete()
      .eq('id', id);

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menghapus postingan Hub.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
