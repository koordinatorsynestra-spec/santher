import { canFillStudioRenstraManifest } from '@/lib/monthly-gate';
import { NextResponse, type NextRequest } from 'next/server';
import {
  readPeriodLockStatus,
  verifyActiveApiCaller,
} from '@/lib/api-caller-auth';
import {
  canReadManifestStudio,
  canWriteManifestStudio,
  canWriteToPeriodStatus,
  isValidCalendarPeriodKey,
  normalizeAppSettingsStudioId,
} from '@/lib/persistence-audit-utils';

function expandDbStudioAliases(canonicalSlug: string): string[] {
  return [canonicalSlug];
}

async function resolveDbStudioIdForWrite(
  supabaseAdmin: ReturnType<
    typeof import('@/lib/supabase/admin').createAdminClient
  >,
  canonicalSlug: string
): Promise<string> {
  const aliases = expandDbStudioAliases(canonicalSlug);
  const { data } = await supabaseAdmin
    .from('studios')
    .select('id')
    .in('id', aliases)
    .limit(1);
  const found = (data as Array<{ id: string }> | null)?.[0]?.id;
  return found ?? canonicalSlug;
}

/**
 * GET /api/ops/manifest?periodKey=YYYY-MM
 * Returns all persisted manifests for `periodKey` visible to the caller's RBAC scope,
 * resolving `submitted_by` UUIDs cleanly to user display names.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const periodKey = (
      request.nextUrl.searchParams.get('periodKey') ?? ''
    ).trim();
    if (!isValidCalendarPeriodKey(periodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter periodKey wajib berformat YYYY-MM.',
        },
        { status: 400 }
      );
    }

    const [manifestsRes, usersRes] = await Promise.all([
      auth.supabaseAdmin
        .from('manifests')
        .select('id, period_key, studio_id, content, submitted_by, submitted_at')
        .eq('period_key', periodKey),
      auth.supabaseAdmin.from('users').select('id, full_name, email'),
    ]);

    if (manifestsRes.error) {
      return NextResponse.json(
        { ok: false, error: manifestsRes.error.message },
        { status: 500 }
      );
    }

    const userNameById = new Map<string, string>();
    for (const u of (usersRes.data ?? []) as Array<{
      id: string;
      full_name?: string | null;
      email?: string | null;
    }>) {
      if (u.id) {
        userNameById.set(
          u.id,
          (u.full_name ?? '').trim() || (u.email ?? '').trim() || 'Koordinator'
        );
      }
    }

    const entries = (
      (manifestsRes.data ?? []) as Array<{
        id: string;
        period_key: string;
        studio_id: string;
        content: string;
        submitted_by: string | null;
        submitted_at: string;
      }>
    )
      .filter((row) =>
        canReadManifestStudio(auth.callerProfile, row.studio_id)
      )
      .map((row) => {
        const canonicalSlug = normalizeAppSettingsStudioId(row.studio_id);
        const submittedByName =
          (row.submitted_by && userNameById.get(row.submitted_by)) ||
          (row.submitted_by &&
          !/^[0-9a-f-]{32,}$/i.test(row.submitted_by.trim())
            ? row.submitted_by.trim()
            : 'Koordinator');
        return {
          id: row.id,
          periodKey: row.period_key,
          studioSlug: canonicalSlug,
          content: row.content ?? '',
          submittedBy: submittedByName,
          submittedAt: row.submitted_at,
        };
      });

    return NextResponse.json(
      { ok: true, periodKey, entries },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal memuat data Manifest.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ops/manifest
 * Body: { periodKey: "YYYY-MM", studioId: string, content: string }
 * Enforces Tier 1–3 studio scope RBAC + LOCKED period write protection.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json()) as {
      periodKey?: string;
      studioId?: string;
      content?: string;
    };
    const periodKey = String(body.periodKey ?? '').trim();
    const canonicalSlug = normalizeAppSettingsStudioId(body.studioId);
    const content = String(body.content ?? '').trim();

    if (!isValidCalendarPeriodKey(periodKey)) {
      return NextResponse.json(
        { ok: false, error: 'periodKey wajib berformat YYYY-MM.' },
        { status: 400 }
      );
    }
    if (!canonicalSlug) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }
    if (!content) {
      return NextResponse.json(
        { ok: false, error: 'Isi manifestasi tidak boleh kosong.' },
        { status: 400 }
      );
    }

    if (!canWriteManifestStudio(auth.callerProfile, canonicalSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1–3 studio terkait yang dapat mengirim Manifest.',
        },
        { status: 403 }
      );
    }

    if (!canFillStudioRenstraManifest(auth.callerProfile, canonicalSlug)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Manifestasi Graviora hanya dapat diisi oleh Fendi Ardha atau Bahar Sukoco.',
        },
        { status: 403 }
      );
    }

    const periodStatus = await readPeriodLockStatus(
      auth.supabaseAdmin,
      periodKey
    );
    if (!canWriteToPeriodStatus(auth.callerProfile.tier, periodStatus)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat mengubah Manifest.',
        },
        { status: 403 }
      );
    }

    const dbStudioId = await resolveDbStudioIdForWrite(
      auth.supabaseAdmin,
      canonicalSlug
    );
    const nowIso = new Date().toISOString();

    const { data, error } = await auth.supabaseAdmin
      .from('manifests')
      .upsert(
        {
          period_key: periodKey,
          studio_id: dbStudioId,
          content,
          submitted_by: auth.callerProfile.id,
          submitted_at: nowIso,
        },
        { onConflict: 'period_key,studio_id' }
      )
      .select('id, period_key, studio_id, content, submitted_at')
      .single();

    if (error || !data) {
      return NextResponse.json(
        { ok: false, error: error?.message || 'Gagal menyimpan Manifest.' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        entry: {
          id: data.id,
          periodKey: data.period_key,
          studioSlug: canonicalSlug,
          content: data.content,
          submittedBy: auth.actorLabel,
          submittedAt: data.submitted_at ?? nowIso,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menyimpan Manifest.',
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/ops/manifest?periodKey=YYYY-MM&studioId=...
 * Strictly Tier 1 Super Access ONLY — removes persisted manifest row cleanly.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    if (Number(auth.callerProfile.tier) !== 1) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Hanya Tier 1 Super Access yang dapat mereset status submit Manifest.',
        },
        { status: 403 }
      );
    }

    const periodKey = (
      request.nextUrl.searchParams.get('periodKey') ?? ''
    ).trim();
    const canonicalSlug = normalizeAppSettingsStudioId(
      request.nextUrl.searchParams.get('studioId') ?? ''
    );
    if (!isValidCalendarPeriodKey(periodKey) || !canonicalSlug) {
      return NextResponse.json(
        { ok: false, error: 'Parameter periodKey dan studioId wajib valid.' },
        { status: 400 }
      );
    }

    const aliases = expandDbStudioAliases(canonicalSlug);
    const { error } = await auth.supabaseAdmin
      .from('manifests')
      .delete()
      .eq('period_key', periodKey)
      .in('studio_id', aliases);

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { ok: true, periodKey, studioSlug: canonicalSlug },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menghapus Manifest.',
      },
      { status: 500 }
    );
  }
}
