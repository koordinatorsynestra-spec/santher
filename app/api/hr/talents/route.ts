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
  expandCanonicalStudioDbAliases,
  normalizeCanonicalStudioSlug,
} from '@/lib/rbac-scope';
import { mergeHrDocumentsMap } from '@/lib/hr-documents-utils';

const VALID_STUDIO_SLUGS = new Set([
  'synestra',
  'imajiro',
  'clove',
  'graviora',
]);

function normalizeSlug(raw: string): string {
  return normalizeCanonicalStudioSlug(raw) ?? (raw ?? '').trim().toLowerCase();
}

function toDbStudioId(slug: string): string {
  return normalizeSlug(slug);
}

async function resolveLiveDbStudioId(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  studioSlug: string
): Promise<string> {
  const aliases = expandCanonicalStudioDbAliases(studioSlug);
  const candidates = aliases.length > 0 ? aliases : [toDbStudioId(studioSlug)];
  const { data: studioMatches } = await supabaseAdmin
    .from('studios')
    .select('id')
    .in('id', candidates)
    .limit(1);
  return studioMatches?.[0]?.id ?? toDbStudioId(studioSlug);
}

function normalizeSlugList(raw?: string[] | null): string[] {
  const out: string[] = [];
  for (const item of raw ?? []) {
    const slug = normalizeSlug(item);
    if (VALID_STUDIO_SLUGS.has(slug) && !out.includes(slug)) {
      out.push(slug);
    }
  }
  return out;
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

function getCallerReadableSlugs(profile: {
  tier: number;
  studio_ids?: string[] | null;
  finance_studio_ids?: string[] | null;
}): Set<string> | 'ALL' {
  if (Number(profile.tier) === 1) return 'ALL';
  const combined = new Set<string>([
    ...normalizeSlugList(profile.studio_ids),
    ...normalizeSlugList(profile.finance_studio_ids),
  ]);
  return combined;
}

function canCallerWriteStudio(
  profile: { tier: number; studio_ids?: string[] | null },
  targetSlug: string
): boolean {
  const tier = Number(profile.tier);
  if (tier === 1) return true;
  if (tier !== 2 && tier !== 3) return false;
  const allowed = normalizeSlugList(profile.studio_ids);
  return allowed.includes(normalizeSlug(targetSlug));
}

function isMissingTableError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  // Missing column (42703 / PGRST204) is not a missing table.
  if (err.code === '42703' || err.code === 'PGRST204') return false;
  const msg = (err.message ?? '').toLowerCase();
  if (msg.includes('column')) return false;
  return (
    err.code === '42P01' ||
    msg.includes('studio_talents') &&
      (msg.includes('does not exist') ||
        msg.includes('could not find the table') ||
        msg.includes('schema cache'))
  );
}

/**
 * GET /api/hr/talents?studioId=<slug>&activeOnly=1
 * Lists studio production talents/artists (non-login HR records) scoped to the caller.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await verifyActiveCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { searchParams } = new URL(request.url);
    const requestedStudioRaw = (searchParams.get('studioId') ?? '').trim();
    const activeOnly = searchParams.get('activeOnly') === '1';
    const readable = getCallerReadableSlugs(auth.callerProfile);

    let query = auth.supabaseAdmin
      .from('studio_talents')
      .select(
        'id, studio_id, full_name, role_label, division, is_active, avatar_url, hr_meta, created_at, updated_at'
      )
      .order('full_name', { ascending: true });

    if (activeOnly) {
      query = query.eq('is_active', true);
    }

    if (requestedStudioRaw) {
      const slug = normalizeSlug(requestedStudioRaw);
      if (!VALID_STUDIO_SLUGS.has(slug)) {
        return NextResponse.json(
          { ok: false, error: 'Studio tidak valid.' },
          { status: 400 }
        );
      }
      if (readable !== 'ALL' && !readable.has(slug)) {
        return NextResponse.json({ ok: true, talents: [] });
      }
      const candidates = expandCanonicalStudioDbAliases(slug);
      query = query.in('studio_id', candidates.length > 0 ? candidates : [slug]);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json({
          ok: true,
          talents: [],
          migrationPending: true,
        });
      }
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    const rows = (data ?? []) as Array<{
      id: string;
      studio_id: string;
      full_name: string;
      role_label: string;
      division: string | null;
      is_active: boolean;
      avatar_url: string | null;
      hr_meta?: Record<string, unknown> | null;
      created_at?: string;
      updated_at?: string;
    }>;

    const scoped = rows
      .filter((row) => {
        if (readable === 'ALL') return true;
        return readable.has(normalizeSlug(row.studio_id));
      })
      .map((row) => ({
        ...row,
        studio_slug: normalizeSlug(row.studio_id),
      }));

    return NextResponse.json({ ok: true, talents: scoped });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar talent studio.',
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/hr/talents
 * Creates a new studio production talent/artist (Tier 1, Tier 2 RU, Tier 3 Koordinator).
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

    const body = (await request.json()) as {
      studio_id?: string;
      full_name?: string;
      role_label?: string;
      division?: string;
      is_active?: boolean;
      avatar_url?: string | null;
      hr_meta?: Record<string, unknown>;
    };

    const studioSlug = normalizeSlug(body.studio_id ?? '');
    const fullName = (body.full_name ?? '').trim();
    const roleLabel = (body.role_label ?? '').trim() || 'Artist / Talent';
    const division = (body.division ?? '').trim() || 'Produksi';

    if (!VALID_STUDIO_SLUGS.has(studioSlug)) {
      return NextResponse.json(
        { ok: false, error: 'Studio tidak valid.' },
        { status: 400 }
      );
    }

    if (!fullName) {
      return NextResponse.json(
        { ok: false, error: 'Nama lengkap talent wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canCallerWriteStudio(auth.callerProfile, studioSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Hanya Tier 1, Kepala RU, atau Koordinator studio terkait yang dapat menambahkan talent.',
        },
        { status: 403 }
      );
    }

    const cleanAvatar =
      typeof body.avatar_url === 'string' &&
      body.avatar_url.trim() &&
      !body.avatar_url.trim().startsWith('data:') &&
      !body.avatar_url.trim().startsWith('blob:')
        ? body.avatar_url.trim()
        : null;

    const resolvedDbStudioId = await resolveLiveDbStudioId(
      auth.supabaseAdmin,
      studioSlug
    );

    const { data, error } = await auth.supabaseAdmin
      .from('studio_talents')
      .insert({
        studio_id: resolvedDbStudioId,
        full_name: fullName,
        role_label: roleLabel,
        division,
        is_active: body.is_active !== false,
        avatar_url: cleanAvatar,
        hr_meta:
          body.hr_meta && typeof body.hr_meta === 'object' ? body.hr_meta : {},
        created_by: auth.callerProfile.id,
      })
      .select(
        'id, studio_id, full_name, role_label, division, is_active, avatar_url, hr_meta, created_at, updated_at'
      )
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Tabel public.studio_talents belum dibuat di database. Jalankan migrasi supabase/migrations/001_santer_schema.sql di Supabase.',
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      talent: {
        ...data,
        studio_slug: normalizeSlug(data.studio_id),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menambahkan talent.',
      },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/hr/talents
 * Updates an existing studio talent record (name, role, division, active status, avatar, hr_meta).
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
      studio_id?: string;
      full_name?: string;
      role_label?: string;
      division?: string;
      is_active?: boolean;
      avatar_url?: string | null;
      hr_meta?: Record<string, unknown>;
      display_order?: number | null;
    };

    const id = (body.id ?? '').trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'ID talent wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('studio_talents')
      .select('id, studio_id, hr_meta')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json(
        { ok: false, error: fetchErr.message },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { ok: false, error: 'Data talent tidak ditemukan.' },
        { status: 404 }
      );
    }

    const existingSlug = normalizeSlug(existing.studio_id);
    if (!canCallerWriteStudio(auth.callerProfile, existingSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Anda tidak memiliki izin mengubah talent pada studio ini.',
        },
        { status: 403 }
      );
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (body.studio_id !== undefined) {
      const nextSlug = normalizeSlug(body.studio_id);
      if (!VALID_STUDIO_SLUGS.has(nextSlug)) {
        return NextResponse.json(
          { ok: false, error: 'Studio tujuan tidak valid.' },
          { status: 400 }
        );
      }
      if (!canCallerWriteStudio(auth.callerProfile, nextSlug)) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Anda tidak memiliki izin memindahkan talent ke studio tersebut.',
          },
          { status: 403 }
        );
      }
      patch.studio_id = await resolveLiveDbStudioId(auth.supabaseAdmin, nextSlug);
    }

    if (body.full_name !== undefined) {
      const cleanName = body.full_name.trim();
      if (!cleanName) {
        return NextResponse.json(
          { ok: false, error: 'Nama lengkap tidak boleh kosong.' },
          { status: 400 }
        );
      }
      patch.full_name = cleanName;
    }

    if (body.role_label !== undefined) {
      patch.role_label = body.role_label.trim() || 'Artist / Talent';
    }

    if (body.division !== undefined) {
      patch.division = body.division.trim() || 'Produksi';
    }

    if (body.is_active !== undefined) {
      patch.is_active = Boolean(body.is_active);
    }

    if (body.avatar_url !== undefined) {
      patch.avatar_url =
        typeof body.avatar_url === 'string' &&
        body.avatar_url.trim() &&
        !body.avatar_url.trim().startsWith('data:') &&
        !body.avatar_url.trim().startsWith('blob:')
          ? body.avatar_url.trim()
          : null;
    }

    const hasMetaPatch =
      (body.hr_meta !== undefined &&
        body.hr_meta !== null &&
        typeof body.hr_meta === 'object' &&
        !Array.isArray(body.hr_meta)) ||
      body.display_order !== undefined;

    if (hasMetaPatch) {
      const currentMeta =
        existing.hr_meta &&
        typeof existing.hr_meta === 'object' &&
        !Array.isArray(existing.hr_meta)
          ? (existing.hr_meta as Record<string, unknown>)
          : {};
      const incomingMeta =
        body.hr_meta &&
        typeof body.hr_meta === 'object' &&
        !Array.isArray(body.hr_meta)
          ? body.hr_meta
          : {};

      // Non-destructive deep merge preserving existing Vault documents & files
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
      patch.hr_meta = mergedMeta;
    }

    const { data, error } = await auth.supabaseAdmin
      .from('studio_talents')
      .update(patch)
      .eq('id', id)
      .select(
        'id, studio_id, full_name, role_label, division, is_active, avatar_url, hr_meta, created_at, updated_at'
      )
      .single();

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      talent: {
        ...data,
        studio_slug: normalizeSlug(data.studio_id),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal memperbarui talent.',
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/hr/talents?id=<uuid>
 * Permanently removes a studio talent record (Tier 1, Tier 2 RU, Tier 3 Koordinator).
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
    const id = (searchParams.get('id') ?? '').trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'ID talent wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('studio_talents')
      .select('id, studio_id')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json(
        { ok: false, error: fetchErr.message },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { ok: false, error: 'Data talent tidak ditemukan.' },
        { status: 404 }
      );
    }

    if (
      !canCallerWriteStudio(auth.callerProfile, normalizeSlug(existing.studio_id))
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Anda tidak memiliki izin menghapus talent pada studio ini.',
        },
        { status: 403 }
      );
    }

    const { error } = await auth.supabaseAdmin
      .from('studio_talents')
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
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menghapus talent.',
      },
      { status: 500 }
    );
  }
}
