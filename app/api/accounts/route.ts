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
  isMemberOfStudio,
  normalizeStudioSlug,
  normalizeStudioSlugList,
} from '@/lib/rbac-scope';
import { normalizePlatformDisplay } from '@/lib/finance-engine';
import {
  filterAssignableAccountUsers,
  getDbPlatformFallbackCandidates,
  isAccountsPlatformCheckError,
} from '@/lib/account-platform-utils';

const ALLOWED_PLATFORMS = new Set([
  'VGen',
  'Website',
  'Fiverr',
  'Etsy',
  'LTK',
  'Ko-fi',
  'Lain-lain',
  'Lainnya',
  'Other',
  'Open Market',
  'Draw Market',
  'PayPal',
  'Paypal',
  'Stripe',
  'Direct',
]);

const ALLOWED_STATUSES = new Set([
  'Active',
  'Development',
  'Suspended',
  'Migrated',
]);

function toDbStudioId(slugOrId: string): string {
  return normalizeStudioSlug(slugOrId);
}

function slugifyPart(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'akun'
  );
}

interface CallerProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  tier: number;
  studio_ids: string[] | null;
  finance_studio_ids: string[] | null;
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
      'id, auth_user_id, email, tier, studio_ids, finance_studio_ids, is_active, session_revoked_at'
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
      error: 'Gagal memverifikasi otorisasi pengguna.',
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

function canManageStudioAccounts(
  caller: CallerProfile,
  studioSlug: string
): boolean {
  const tier = Number(caller.tier);
  if (tier === 1) return true;
  if (tier !== 2 && tier !== 3) return false;
  const targetSlug = normalizeStudioSlug(studioSlug);
  const callerSlugs = (caller.studio_ids ?? []).map(normalizeStudioSlug);
  return callerSlugs.includes(targetSlug);
}

function expandStudioDbAliases(slugs: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of slugs) {
    const clean = normalizeStudioSlug(raw);
    if (clean) out.add(clean);
  }
  return Array.from(out);
}

async function verifyAssignablePicForStudio(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  caller: CallerProfile,
  picUserId: string,
  dbStudioSlug: string
): Promise<
  | { ok: true }
  | { ok: false; status: 400 | 403 | 500; error: string }
> {
  const { data: picUser, error: picErr } = await supabaseAdmin
    .from('users')
    .select('id, email, tier, studio_ids, assigned_account_ids, is_active')
    .eq('id', picUserId)
    .maybeSingle();

  if (picErr) {
    return {
      ok: false,
      status: 500,
      error: picErr.message || 'Gagal memverifikasi pengguna PIC.',
    };
  }

  if (!picUser || picUser.is_active !== true) {
    return {
      ok: false,
      status: 400,
      error: 'Pengguna PIC tidak ditemukan atau berstatus non-aktif.',
    };
  }

  const callerTier = Number(caller.tier);
  const picTier = Number(picUser.tier ?? 4);
  const picSlugs = normalizeStudioSlugList(picUser.studio_ids);

  if (callerTier === 1) {
    if (picTier === 1 || picSlugs.includes(dbStudioSlug)) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 403,
      error:
        'Akses ditolak. Pengguna PIC berada di luar lingkup studio akun ini.',
    };
  }

  if (picTier === 1) {
    return {
      ok: false,
      status: 403,
      error:
        'Akses ditolak. Tier 2/3 tidak dapat menugaskan pengguna Tier 1 sebagai PIC.',
    };
  }

  if (!picSlugs.includes(dbStudioSlug)) {
    return {
      ok: false,
      status: 403,
      error:
        'Akses ditolak. Pengguna PIC berada di luar lingkup studio akun ini.',
    };
  }

  return { ok: true };
}

async function syncAccountPicAssignment(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  accountId: string,
  picUserId: string | null | undefined,
  _studioSlug: string
) {
  if (picUserId === undefined) return [];

  const { data: allUsers } = await supabaseAdmin
    .from('users')
    .select('id, email, full_name, role_label, division, tier, studio_ids, assigned_account_ids, avatar_url, is_active');

  const updatedUsers: Array<Record<string, unknown>> = [];
  for (const row of allUsers ?? []) {
    const currentAssigned = Array.isArray(row.assigned_account_ids)
      ? (row.assigned_account_ids as string[])
      : [];
    const hasAccount = currentAssigned.includes(accountId);
    const isSelectedPic = Boolean(picUserId && row.id === picUserId);

    if (isSelectedPic) {
      if (!hasAccount) {
        const nextAssigned = [...currentAssigned, accountId];
        const { data: updated } = await supabaseAdmin
          .from('users')
          .update({ assigned_account_ids: nextAssigned })
          .eq('id', row.id)
          .select(
            'id, email, full_name, role_label, division, tier, studio_ids, assigned_account_ids, avatar_url, is_active'
          )
          .single();
        if (updated) updatedUsers.push(updated);
      }
    } else if (hasAccount) {
      const nextAssigned = currentAssigned.filter((id) => id !== accountId);
      const { data: updated } = await supabaseAdmin
        .from('users')
        .update({ assigned_account_ids: nextAssigned })
        .eq('id', row.id)
        .select(
          'id, email, full_name, role_label, division, tier, studio_ids, assigned_account_ids, avatar_url, is_active'
        )
        .single();
      if (updated) updatedUsers.push(updated);
    }
  }
  return updatedUsers;
}

/**
 * GET /api/accounts?studioId=<slug>
 * Returns live public.accounts rows and real public.users studio personnel
 * for the requested studio (read-allowed for all active Tiers 1-4 within scope).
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

    const rawStudio = request.nextUrl.searchParams.get('studioId') ?? '';
    const studioSlug = normalizeStudioSlug(rawStudio);
    const dbStudioId = studioSlug ? toDbStudioId(studioSlug) : '';

    const callerTier = Number(auth.callerProfile.tier);
    const callerAllSlugs = new Set([
      ...(auth.callerProfile.studio_ids ?? []).map(normalizeStudioSlug),
      ...(auth.callerProfile.finance_studio_ids ?? []).map(
        normalizeStudioSlug
      ),
    ]);

    if (callerTier !== 1) {
      if (studioSlug && !callerAllSlugs.has(studioSlug)) {
        return NextResponse.json(
          { ok: false, error: 'Akses ditolak ke studio tersebut.' },
          { status: 403 }
        );
      }
      if (!studioSlug && callerAllSlugs.size === 0) {
        return NextResponse.json({ ok: true, accounts: [], studioUsers: [] });
      }
    }

    let accQuery = auth.supabaseAdmin
      .from('accounts')
      .select('id, studio_id, name, platform, status, monthly_target_usd, notes')
      .order('name', { ascending: true });

    if (dbStudioId) {
      const studioAliases = expandStudioDbAliases([studioSlug]);
      accQuery =
        studioAliases.length > 1
          ? accQuery.in('studio_id', studioAliases)
          : accQuery.eq('studio_id', dbStudioId);
    } else if (callerTier !== 1) {
      const allowedAliases = expandStudioDbAliases(Array.from(callerAllSlugs));
      accQuery = accQuery.in('studio_id', allowedAliases);
    }

    const [{ data: accRows, error: accErr }, { data: userRows, error: userErr }] =
      await Promise.all([
        accQuery,
        auth.supabaseAdmin
          .from('users')
          .select(
            'id, email, full_name, role_label, division, tier, studio_ids, assigned_account_ids, avatar_url, is_active'
          )
          .order('tier', { ascending: true })
          .order('full_name', { ascending: true }),
      ]);

    if (accErr) {
      return NextResponse.json(
        { ok: false, error: accErr.message },
        { status: 500 }
      );
    }
    if (userErr) {
      return NextResponse.json(
        { ok: false, error: userErr.message },
        { status: 500 }
      );
    }

    const scopedAccRows =
      callerTier === 1
        ? (accRows ?? [])
        : (accRows ?? []).filter((acc) =>
            callerAllSlugs.has(
              normalizeStudioSlug(String(acc.studio_id ?? ''))
            )
          );

    const accountStudioMap = new Map<string, string>();
    for (const acc of scopedAccRows) {
      if (acc.id && acc.studio_id) {
        accountStudioMap.set(String(acc.id), String(acc.studio_id));
      }
    }

    const mappedUsers = (userRows ?? []).map((u) => ({
      ...u,
      studio_ids: (u.studio_ids as string[] | null) ?? [],
      assigned_account_ids:
        (u.assigned_account_ids as string[] | null) ?? [],
    }));

    const studioUsers = studioSlug
      ? filterAssignableAccountUsers(
          mappedUsers,
          studioSlug,
          accountStudioMap
        )
      : callerTier === 1
        ? filterAssignableAccountUsers(mappedUsers, '', accountStudioMap)
        : filterAssignableAccountUsers(
            mappedUsers.filter(
              (u) =>
                u.id === auth.callerProfile.id ||
                Array.from(callerAllSlugs).some((slug) =>
                  isMemberOfStudio(u, slug, accountStudioMap)
                )
            ),
            '',
            accountStudioMap
          );

    const normalizedAccounts = scopedAccRows.map((acc) => ({
      ...acc,
      platform: normalizePlatformDisplay(String(acc.platform ?? 'VGen')),
    }));

    return NextResponse.json({
      ok: true,
      accounts: normalizedAccounts,
      studioUsers,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memuat daftar akun studio.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/accounts
 * Creates a new market account in public.accounts (unlocked for Tier 1 global,
 * Tier 2 within RU, Tier 3 Koordinator within own studio regardless of accounting period lock).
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
      studioId?: string;
      name?: string;
      platform?: string;
      status?: string;
      monthlyTargetUsd?: number;
      picUserId?: string | null;
      notes?: string | null;
    };

    const studioSlug = normalizeStudioSlug(body.studioId ?? '');
    if (!studioSlug) {
      return NextResponse.json(
        { ok: false, error: 'Parameter studioId wajib diisi.' },
        { status: 400 }
      );
    }
    if (!canManageStudioAccounts(auth.callerProfile, studioSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Koordinator, Kepala RU, atau Super Admin studio ini yang dapat menambah akun.',
        },
        { status: 403 }
      );
    }

    const name = (body.name ?? '').trim();
    if (!name) {
      return NextResponse.json(
        { ok: false, error: 'Nama akun wajib diisi.' },
        { status: 400 }
      );
    }

    const rawPlatformInput = (body.platform ?? 'VGen').trim() || 'VGen';
    const displayPlatform = normalizePlatformDisplay(rawPlatformInput);
    const platformCandidates = getDbPlatformFallbackCandidates(rawPlatformInput);
    const rawStatus = (body.status ?? 'Active').trim();
    const status = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : 'Active';
    const monthlyTargetUsd = Math.max(0, Number(body.monthlyTargetUsd) || 1000);
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim()
        : null;

    const cleanPicUserId =
      typeof body.picUserId === 'string' && body.picUserId.trim()
        ? body.picUserId.trim()
        : null;
    if (cleanPicUserId) {
      const picCheck = await verifyAssignablePicForStudio(
        auth.supabaseAdmin,
        auth.callerProfile,
        cleanPicUserId,
        studioSlug
      );
      if (!picCheck.ok) {
        return NextResponse.json(
          { ok: false, error: picCheck.error },
          { status: picCheck.status }
        );
      }
    }

    // Resolve authoritative studio_id row in public.studios
    const { data: studioMatches } = await auth.supabaseAdmin
      .from('studios')
      .select('id')
      .in('id', expandStudioDbAliases([studioSlug]))
      .limit(1);
    const dbStudioId = studioMatches?.[0]?.id ?? toDbStudioId(studioSlug);

    const suffix = Math.random().toString(36).slice(2, 6);
    const id = `acc-${slugifyPart(studioSlug)}-${slugifyPart(name)}-${suffix}`;

    let created: Record<string, unknown> | null = null;
    let insertErr: { code?: string; message?: string } | null = null;

    for (const candidatePlatform of platformCandidates) {
      const res = await auth.supabaseAdmin
        .from('accounts')
        .insert({
          id,
          studio_id: dbStudioId,
          name,
          platform: candidatePlatform,
          status,
          monthly_target_usd: monthlyTargetUsd,
          notes,
        })
        .select('id, studio_id, name, platform, status, monthly_target_usd, notes')
        .single();
      created = res.data as Record<string, unknown> | null;
      insertErr = res.error;
      if (!insertErr && created) break;
      if (!isAccountsPlatformCheckError(insertErr)) break;
    }

    if (insertErr || !created) {
      return NextResponse.json(
        { ok: false, error: insertErr?.message ?? 'Gagal membuat akun baru.' },
        { status: 500 }
      );
    }

    const updatedUsers = await syncAccountPicAssignment(
      auth.supabaseAdmin,
      String(created.id),
      body.picUserId ?? null,
      studioSlug
    );

    return NextResponse.json({
      ok: true,
      account: {
        ...created,
        platform: ALLOWED_PLATFORMS.has(displayPlatform)
          ? displayPlatform
          : normalizePlatformDisplay(String(created.platform ?? 'VGen')),
      },
      updatedUsers,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal membuat akun baru.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/accounts
 * Updates an existing market account and syncs PIC Admin in public.users.assigned_account_ids.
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
      studioId?: string;
      name?: string;
      platform?: string;
      status?: string;
      monthlyTargetUsd?: number;
      picUserId?: string | null;
      notes?: string | null;
    };

    const id = (body.id ?? '').trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'Parameter id akun wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('accounts')
      .select('id, studio_id, name, platform, status, monthly_target_usd, notes')
      .eq('id', id)
      .single();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { ok: false, error: 'Akun tidak ditemukan.' },
        { status: 404 }
      );
    }

    const dbStudioSlug = normalizeStudioSlug(String(existing.studio_id ?? ''));
    if (!dbStudioSlug || !canManageStudioAccounts(auth.callerProfile, dbStudioSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin mengubah akun di studio ini.',
        },
        { status: 403 }
      );
    }

    const cleanPicUserId =
      typeof body.picUserId === 'string' && body.picUserId.trim()
        ? body.picUserId.trim()
        : null;
    if (cleanPicUserId) {
      const picCheck = await verifyAssignablePicForStudio(
        auth.supabaseAdmin,
        auth.callerProfile,
        cleanPicUserId,
        dbStudioSlug
      );
      if (!picCheck.ok) {
        return NextResponse.json(
          { ok: false, error: picCheck.error },
          { status: picCheck.status }
        );
      }
    }

    const updatePayload: Record<string, unknown> = {};
    let requestedPlatformRaw: string | null = null;
    if (typeof body.name === 'string' && body.name.trim()) {
      updatePayload.name = body.name.trim();
    }
    if (typeof body.platform === 'string' && body.platform.trim()) {
      requestedPlatformRaw = body.platform.trim();
      const normalizedPlat = normalizePlatformDisplay(requestedPlatformRaw);
      updatePayload.platform = ALLOWED_PLATFORMS.has(normalizedPlat)
        ? normalizedPlat
        : requestedPlatformRaw;
    }
    if (typeof body.status === 'string' && ALLOWED_STATUSES.has(body.status.trim())) {
      updatePayload.status = body.status.trim();
    }
    if (
      typeof body.monthlyTargetUsd === 'number' &&
      Number.isFinite(body.monthlyTargetUsd)
    ) {
      updatePayload.monthly_target_usd = Math.max(0, body.monthlyTargetUsd);
    }
    if (body.notes !== undefined) {
      updatePayload.notes =
        typeof body.notes === 'string' && body.notes.trim()
          ? body.notes.trim()
          : null;
    }

    let updatedRow: Record<string, unknown> = existing as Record<string, unknown>;
    if (Object.keys(updatePayload).length > 0) {
      const candidates = requestedPlatformRaw
        ? getDbPlatformFallbackCandidates(requestedPlatformRaw)
        : [null];
      let updData: Record<string, unknown> | null = null;
      let updErr: { code?: string; message?: string } | null = null;

      for (const candidatePlatform of candidates) {
        const payloadForTry =
          candidatePlatform !== null
            ? { ...updatePayload, platform: candidatePlatform }
            : updatePayload;
        const res = await auth.supabaseAdmin
          .from('accounts')
          .update(payloadForTry)
          .eq('id', id)
          .select('id, studio_id, name, platform, status, monthly_target_usd, notes')
          .single();
        updData = res.data as Record<string, unknown> | null;
        updErr = res.error;
        if (!updErr && updData) break;
        if (candidatePlatform === null || !isAccountsPlatformCheckError(updErr)) {
          break;
        }
      }

      if (updErr || !updData) {
        return NextResponse.json(
          { ok: false, error: updErr?.message ?? 'Gagal memperbarui akun.' },
          { status: 500 }
        );
      }
      updatedRow = updData;
    }

    const updatedUsers =
      body.picUserId !== undefined
        ? await syncAccountPicAssignment(
            auth.supabaseAdmin,
            id,
            cleanPicUserId,
            dbStudioSlug
          )
        : [];

    return NextResponse.json({
      ok: true,
      account: {
        ...updatedRow,
        platform: normalizePlatformDisplay(
          requestedPlatformRaw ?? String(updatedRow.platform ?? 'VGen')
        ),
      },
      updatedUsers,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memperbarui akun.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/accounts?id=<accountId>
 * Removes an account from public.accounts and cleans assigned_account_ids references.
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

    const id = (request.nextUrl.searchParams.get('id') ?? '').trim();
    if (!id) {
      return NextResponse.json(
        { ok: false, error: 'Parameter id akun wajib diisi.' },
        { status: 400 }
      );
    }

    const { data: existing, error: fetchErr } = await auth.supabaseAdmin
      .from('accounts')
      .select('id, studio_id')
      .eq('id', id)
      .single();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { ok: false, error: 'Akun tidak ditemukan.' },
        { status: 404 }
      );
    }

    const dbStudioSlug = normalizeStudioSlug(String(existing.studio_id ?? ''));
    if (!dbStudioSlug || !canManageStudioAccounts(auth.callerProfile, dbStudioSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin menghapus akun di studio ini.',
        },
        { status: 403 }
      );
    }

    const { error: delErr } = await auth.supabaseAdmin
      .from('accounts')
      .delete()
      .eq('id', id);

    if (delErr) {
      return NextResponse.json(
        { ok: false, error: delErr.message },
        { status: 500 }
      );
    }

    await syncAccountPicAssignment(auth.supabaseAdmin, id, null, dbStudioSlug);

    return NextResponse.json({ ok: true, deletedId: id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal menghapus akun.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
