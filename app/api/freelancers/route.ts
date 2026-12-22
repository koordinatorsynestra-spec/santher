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
  getStudioDbCandidates,
  normalizeFocusTagList,
  normalizeFreelanceStudioSlug,
  normalizeWhatsappUrl,
  VALID_FREELANCE_STUDIO_SLUGS,
  validateAndBuildFreelancerInsertPayload,
} from '@/lib/freelance-utils';
import { formatPersistenceDbError } from '@/lib/persistence-audit-utils';

const VALID_STUDIO_SLUGS = VALID_FREELANCE_STUDIO_SLUGS;

interface CallerProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  tier: number;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
  assigned_account_ids: string[] | null;
  is_active: boolean;
  session_revoked_at: string | null;
}

async function verifyActiveCaller() {
  const bypassSession = await getTestAdminServerSession();
  if (bypassSession) {
    return {
      ok: true as const,
      supabaseAdmin: createAdminClient(),
      callerProfile: { ...TEST_ADMIN_USER_PROFILE } as CallerProfile,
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
      'id, auth_user_id, email, tier, studio_ids, finance_studio_ids, assigned_account_ids, is_active, session_revoked_at'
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
      error: 'Gagal memverifikasi sesi pengguna.',
    };
  }

  const callerProfile = (candidates?.find((u) => u.auth_user_id === authUser.id) ??
    candidates?.find((u) => u.email.toLowerCase() === callerEmail) ??
    null) as CallerProfile | null;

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

function getCallerStudioSlugs(
  profile: CallerProfile,
  includeFinance = false
): Set<string> {
  const out = new Set<string>();
  for (const s of profile.studio_ids ?? []) {
    const slug = normalizeFreelanceStudioSlug(s);
    if (VALID_STUDIO_SLUGS.has(slug)) out.add(slug);
  }
  if (includeFinance) {
    for (const s of profile.finance_studio_ids ?? []) {
      const slug = normalizeFreelanceStudioSlug(s);
      if (VALID_STUDIO_SLUGS.has(slug)) out.add(slug);
    }
  }
  return out;
}

function canCallerAccessStudio(
  profile: CallerProfile,
  studioSlug: string,
  includeFinance = false
): boolean {
  if (Number(profile.tier) === 1) return true;
  return getCallerStudioSlugs(profile, includeFinance).has(
    normalizeFreelanceStudioSlug(studioSlug)
  );
}

function canCallerWriteAccount(
  profile: CallerProfile,
  studioSlug: string,
  accountId: string,
  accountName?: string | null
): boolean {
  const tier = Number(profile.tier);
  if (tier === 1) return true;
  if (!canCallerAccessStudio(profile, studioSlug, false)) return false;
  if (tier === 2 || tier === 3) return true;
  if (tier === 4) {
    const assigned = (profile.assigned_account_ids ?? [])
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean);
    const accIdLow = accountId.trim().toLowerCase();
    const accNameLow = (accountName ?? '').trim().toLowerCase();
    return (
      (Boolean(accIdLow) && assigned.includes(accIdLow)) ||
      (Boolean(accNameLow) && assigned.includes(accNameLow))
    );
  }
  return false;
}

function isMissingSchemaError(
  err: { message?: string; code?: string } | null,
  keyword: string
): boolean {
  if (!err) return false;
  // A missing COLUMN (42703 / PGRST204) is not a missing table: let
  // formatPersistenceDbError report it with the real column name instead of
  // telling the user to re-run the whole schema migration.
  if (err.code === '42703' || err.code === 'PGRST204') return false;
  const msg = (err.message ?? '').toLowerCase();
  if (msg.includes('column')) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    (msg.includes(keyword.toLowerCase()) &&
      (msg.includes('does not exist') ||
        msg.includes('could not find the table') ||
        msg.includes('schema cache')))
  );
}

async function verifyAccountBelongsToStudio(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  studioSlug: string,
  accountId: string
): Promise<{ ok: true; id: string; name: string } | { ok: false }> {
  const targetSlug = normalizeFreelanceStudioSlug(studioSlug);
  const { data } = await supabaseAdmin
    .from('accounts')
    .select('id, name, studio_id')
    .eq('id', accountId)
    .maybeSingle();
  if (!data?.id) return { ok: false };
  if (normalizeFreelanceStudioSlug(String(data.studio_id ?? '')) !== targetSlug) {
    return { ok: false };
  }
  return {
    ok: true,
    id: String(data.id),
    name: String(data.name ?? ''),
  };
}

/**
 * GET /api/freelancers?studioId=<slug>&accountId=<optional>
 * Strictly returns freelancers matching `(studio_id, account_id)` within caller RBAC,
 * plus the studio's persisted `custom_focus_tags` & `niche`.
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
    const studioSlug = normalizeFreelanceStudioSlug(
      searchParams.get('studioId') ?? ''
    );
    const requestedAccountId = (searchParams.get('accountId') ?? '').trim();

    if (!studioSlug || !VALID_STUDIO_SLUGS.has(studioSlug)) {
      return NextResponse.json(
        { ok: false, error: 'Parameter studioId tidak valid.' },
        { status: 400 }
      );
    }

    if (!canCallerAccessStudio(auth.callerProfile, studioSlug, true)) {
      return NextResponse.json(
        { ok: false, error: 'Akses ditolak ke studio tersebut.' },
        { status: 403 }
      );
    }

    const studioCandidates = getStudioDbCandidates(studioSlug);

    // Fetch studio niche & custom_focus_tags (with graceful fallback if column not migrated yet)
    let customFocusTags: string[] = [];
    let studioNiche = '';
    const studioRes = await auth.supabaseAdmin
      .from('studios')
      .select('id, niche, custom_focus_tags')
      .in('id', studioCandidates)
      .maybeSingle();

    if (studioRes.error && isMissingSchemaError(studioRes.error, 'custom_focus_tags')) {
      const fallbackStudio = await auth.supabaseAdmin
        .from('studios')
        .select('id, niche')
        .in('id', studioCandidates)
        .maybeSingle();
      studioNiche = (fallbackStudio.data?.niche as string) ?? '';
    } else if (studioRes.data) {
      studioNiche = (studioRes.data.niche as string) ?? '';
      customFocusTags = normalizeFocusTagList(
        studioRes.data.custom_focus_tags as string[] | null
      );
    }

    // Fetch strictly scoped freelancers
    let query = auth.supabaseAdmin
      .from('studio_freelancers')
      .select(
        'id, studio_id, account_id, name, category, whatsapp_url, products, focus_tags, rating, notes, created_at, updated_at'
      )
      .in('studio_id', studioCandidates)
      .order('name', { ascending: true });

    const callerTier = Number(auth.callerProfile.tier);
    if (callerTier === 4) {
      const assignedRefs = (auth.callerProfile.assigned_account_ids ?? [])
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean);
      if (assignedRefs.length === 0) {
        return NextResponse.json({
          ok: true,
          freelancers: [],
          customFocusTags,
          studioNiche,
        });
      }
      const { data: studioAccounts } = await auth.supabaseAdmin
        .from('accounts')
        .select('id, name')
        .in('studio_id', studioCandidates);
      const assignedSet = new Set(assignedRefs);
      const resolvedAccountIds = Array.from(
        new Set([
          ...(studioAccounts ?? [])
            .filter((acc) => {
              const idLow = String(acc.id ?? '').trim().toLowerCase();
              const nameLow = String(acc.name ?? '').trim().toLowerCase();
              return (
                (Boolean(idLow) && assignedSet.has(idLow)) ||
                (Boolean(nameLow) && assignedSet.has(nameLow))
              );
            })
            .map((acc) => String(acc.id)),
          ...((auth.callerProfile.assigned_account_ids ?? [])
            .map((a) => a.trim())
            .filter(Boolean)),
        ])
      );
      if (requestedAccountId) {
        const reqLow = requestedAccountId.toLowerCase();
        const hasReq = resolvedAccountIds.some(
          (id) => id.toLowerCase() === reqLow
        );
        if (!hasReq) {
          return NextResponse.json({
            ok: true,
            freelancers: [],
            customFocusTags,
            studioNiche,
          });
        }
        const canonicalReq =
          (studioAccounts ?? []).find(
            (acc) =>
              String(acc.id ?? '').trim().toLowerCase() === reqLow ||
              String(acc.name ?? '').trim().toLowerCase() === reqLow
          )?.id ?? requestedAccountId;
        query = query.eq('account_id', String(canonicalReq));
      } else {
        query = query.in('account_id', resolvedAccountIds);
      }
    } else if (requestedAccountId) {
      query = query.eq('account_id', requestedAccountId);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingSchemaError(error, 'studio_freelancers')) {
        return NextResponse.json({
          ok: true,
          freelancers: [],
          customFocusTags,
          studioNiche,
          migrationPending: true,
        });
      }
      const formatted = formatPersistenceDbError(error, 'studio_freelancers');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const normalized = (data ?? []).map((row) => ({
      ...row,
      studio_slug: normalizeFreelanceStudioSlug(row.studio_id),
      products: Array.isArray(row.products) ? row.products : [],
      focus_tags: normalizeFocusTagList(row.focus_tags),
      rating: Math.min(5, Math.max(1, Number(row.rating) || 5)) as
        | 1
        | 2
        | 3
        | 4
        | 5,
    }));

    return NextResponse.json({
      ok: true,
      freelancers: normalized,
      customFocusTags,
      studioNiche,
    });
  } catch (err) {
    const formatted = formatPersistenceDbError(
      err instanceof Error ? { message: err.message } : null,
      'studio_freelancers'
    );
    return NextResponse.json(
      { ok: false, error: formatted.error },
      { status: formatted.status }
    );
  }
}

/**
 * POST /api/freelancers
 * Creates a freelancer strictly bound to `(studio_id, account_id)`.
 * Unlocked for Tier 1, Tier 2/3 in studio, and Tier 4 Admin on own assigned_account_ids
 * regardless of accounting month lock.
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
      account_id?: string;
      name?: string;
      category?: string;
      whatsapp_url?: string;
      products?: string[];
      focus_tags?: string[];
      rating?: number;
      notes?: string | null;
    };

    const built = validateAndBuildFreelancerInsertPayload({
      ...body,
      created_by: auth.callerProfile.id,
    });
    if (!built.ok) {
      return NextResponse.json(
        { ok: false, error: built.error },
        { status: 400 }
      );
    }

    const { studioSlug, payload } = built;
    const accountId = payload.account_id;

    const accountCheck = await verifyAccountBelongsToStudio(
      auth.supabaseAdmin,
      studioSlug,
      accountId
    );
    if (!accountCheck.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Akun market yang dipilih tidak terdaftar di studio aktif ini.',
        },
        { status: 400 }
      );
    }

    if (
      !canCallerWriteAccount(
        auth.callerProfile,
        studioSlug,
        accountCheck.id,
        accountCheck.name
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Anda tidak memiliki izin menambahkan freelancer pada akun tersebut.',
        },
        { status: 403 }
      );
    }

    const { specialties: legacySpecialties, ...modernPayload } = payload;

    let { data, error } = await auth.supabaseAdmin
      .from('studio_freelancers')
      .insert(modernPayload)
      .select(
        'id, studio_id, account_id, name, category, whatsapp_url, products, focus_tags, rating, notes, created_at, updated_at'
      )
      .single();

    // Only fall back to legacy `specialties` column when an older schema enforces NOT NULL on it
    if (
      error &&
      error.code === '23502' &&
      String(error.message ?? '').toLowerCase().includes('specialties')
    ) {
      const retry = await auth.supabaseAdmin
        .from('studio_freelancers')
        .insert({ ...modernPayload, specialties: legacySpecialties })
        .select(
          'id, studio_id, account_id, name, category, whatsapp_url, products, focus_tags, rating, notes, created_at, updated_at'
        )
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      if (isMissingSchemaError(error, 'studio_freelancers')) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Tabel public.studio_freelancers belum dibuat. Jalankan migrasi supabase/migrations/001_santer_schema.sql di Supabase.',
          },
          { status: 503 }
        );
      }
      const formatted = formatPersistenceDbError(error, 'studio_freelancers');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    return NextResponse.json({
      ok: true,
      freelancer: {
        ...data,
        studio_slug: normalizeFreelanceStudioSlug(data.studio_id),
      },
    });
  } catch (err) {
    const formatted = formatPersistenceDbError(
      err instanceof Error ? { message: err.message } : null,
      'studio_freelancers'
    );
    return NextResponse.json(
      { ok: false, error: formatted.error },
      { status: formatted.status }
    );
  }
}

/**
 * PATCH /api/freelancers
 * - Mode 1 (`action === 'update_studio_tags'`): persists `public.studios.custom_focus_tags`.
 * - Mode 2 (default): updates an existing freelancer row within caller's `(studio_id, account_id)` scope.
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
      action?: string;
      id?: string;
      studio_id?: string;
      account_id?: string;
      name?: string;
      category?: string;
      whatsapp_url?: string;
      products?: string[];
      focus_tags?: string[];
      rating?: number;
      notes?: string | null;
      custom_focus_tags?: string[];
    };

    // Mode 1: Update per-studio custom_focus_tags palette
    if (body.action === 'update_studio_tags') {
      const studioSlug = normalizeFreelanceStudioSlug(body.studio_id ?? '');
      if (!studioSlug || !VALID_STUDIO_SLUGS.has(studioSlug)) {
        return NextResponse.json(
          { ok: false, error: 'Studio tidak valid.' },
          { status: 400 }
        );
      }
      if (!canCallerAccessStudio(auth.callerProfile, studioSlug, false)) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Anda tidak memiliki izin mengubah daftar tag studio ini.',
          },
          { status: 403 }
        );
      }
      const cleanTags = normalizeFocusTagList(body.custom_focus_tags);
      const studioCandidates = [studioSlug];

      const { error } = await auth.supabaseAdmin
        .from('studios')
        .update({ custom_focus_tags: cleanTags })
        .in('id', studioCandidates);

      if (error) {
        if (isMissingSchemaError(error, 'custom_focus_tags')) {
          return NextResponse.json({
            ok: true,
            customFocusTags: cleanTags,
            migrationPending: true,
          });
        }
        const formatted = formatPersistenceDbError(error, 'studios');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }

      return NextResponse.json({ ok: true, customFocusTags: cleanTags });
    }

    // Mode 2: Update freelancer record
    const id = (body.id ?? '').trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'ID freelancer wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('studio_freelancers')
      .select('id, studio_id, account_id')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      const formatted = formatPersistenceDbError(
        fetchErr,
        'studio_freelancers'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }
    if (!existing) {
      return NextResponse.json(
        { ok: false, error: 'Data freelancer tidak ditemukan.' },
        { status: 404 }
      );
    }

    const existingStudioSlug = normalizeFreelanceStudioSlug(existing.studio_id);
    const { data: existingAccRow } = await auth.supabaseAdmin
      .from('accounts')
      .select('name')
      .eq('id', existing.account_id)
      .maybeSingle();
    if (
      !canCallerWriteAccount(
        auth.callerProfile,
        existingStudioSlug,
        existing.account_id,
        (existingAccRow?.name as string | undefined) ?? null
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Anda tidak memiliki izin mengubah data freelancer ini.',
        },
        { status: 403 }
      );
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (body.account_id !== undefined) {
      const nextAccountId = body.account_id.trim();
      if (!nextAccountId) {
        return NextResponse.json(
          { ok: false, error: 'Akun market tidak boleh kosong.' },
          { status: 400 }
        );
      }
      const nextBelongs = await verifyAccountBelongsToStudio(
        auth.supabaseAdmin,
        existingStudioSlug,
        nextAccountId
      );
      if (!nextBelongs.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Akun tujuan bukan bagian dari studio ini.',
          },
          { status: 400 }
        );
      }
      if (
        !canCallerWriteAccount(
          auth.callerProfile,
          existingStudioSlug,
          nextBelongs.id,
          nextBelongs.name
        )
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Anda tidak memiliki izin memindahkan freelancer ke akun ini.',
          },
          { status: 403 }
        );
      }
      patch.account_id = nextAccountId;
    }

    if (body.name !== undefined) {
      const cleanName = body.name.trim();
      if (!cleanName) {
        return NextResponse.json(
          { ok: false, error: 'Nama freelancer tidak boleh kosong.' },
          { status: 400 }
        );
      }
      patch.name = cleanName;
    }

    if (body.category !== undefined) {
      patch.category =
        body.category === 'Dalam (Studio)' ? 'Dalam (Studio)' : 'Luar (Personal)';
    }

    if (body.whatsapp_url !== undefined) {
      patch.whatsapp_url = normalizeWhatsappUrl(body.whatsapp_url);
    }

    if (body.products !== undefined) {
      const cleanProducts = Array.isArray(body.products)
        ? body.products.map((p) => String(p ?? '').trim()).filter(Boolean)
        : [];
      patch.products = cleanProducts;
    }

    if (body.focus_tags !== undefined) {
      patch.focus_tags = normalizeFocusTagList(body.focus_tags);
    }

    if (body.rating !== undefined) {
      patch.rating = Math.min(5, Math.max(1, Math.round(Number(body.rating) || 5)));
    }

    if (body.notes !== undefined) {
      patch.notes = typeof body.notes === 'string' ? body.notes.trim() : '';
    }

    const { data, error } = await auth.supabaseAdmin
      .from('studio_freelancers')
      .update(patch)
      .eq('id', id)
      .select(
        'id, studio_id, account_id, name, category, whatsapp_url, products, focus_tags, rating, notes, created_at, updated_at'
      )
      .single();

    if (error || !data) {
      const formatted = formatPersistenceDbError(error, 'studio_freelancers');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    return NextResponse.json({
      ok: true,
      freelancer: {
        ...data,
        studio_slug: normalizeFreelanceStudioSlug(data.studio_id),
      },
    });
  } catch (err) {
    const formatted = formatPersistenceDbError(
      err instanceof Error ? { message: err.message } : null,
      'studio_freelancers'
    );
    return NextResponse.json(
      { ok: false, error: formatted.error },
      { status: formatted.status }
    );
  }
}

/**
 * DELETE /api/freelancers?id=<uuid>
 * Deletes a freelancer row strictly within caller's `(studio_id, account_id)` scope.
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
        { ok: false, error: 'ID freelancer wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('studio_freelancers')
      .select('id, studio_id, account_id')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      const formatted = formatPersistenceDbError(
        fetchErr,
        'studio_freelancers'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }
    if (!existing) {
      return NextResponse.json(
        { ok: false, error: 'Data freelancer tidak ditemukan.' },
        { status: 404 }
      );
    }

    const { data: delAccRow } = await auth.supabaseAdmin
      .from('accounts')
      .select('name')
      .eq('id', existing.account_id)
      .maybeSingle();
    if (
      !canCallerWriteAccount(
        auth.callerProfile,
        normalizeFreelanceStudioSlug(existing.studio_id),
        existing.account_id,
        (delAccRow?.name as string | undefined) ?? null
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Anda tidak memiliki izin menghapus data freelancer ini.',
        },
        { status: 403 }
      );
    }

    const { error } = await auth.supabaseAdmin
      .from('studio_freelancers')
      .delete()
      .eq('id', id);

    if (error) {
      const formatted = formatPersistenceDbError(error, 'studio_freelancers');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const formatted = formatPersistenceDbError(
      err instanceof Error ? { message: err.message } : null,
      'studio_freelancers'
    );
    return NextResponse.json(
      { ok: false, error: formatted.error },
      { status: formatted.status }
    );
  }
}
