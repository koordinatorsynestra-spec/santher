import { NextResponse, type NextRequest } from 'next/server';
import { verifyActiveApiCaller } from '@/lib/api-caller-auth';
import {
  buildRndSettingsKey,
  canAccessRndStudio,
  normalizeAppSettingsStudioId,
  sanitizeRndWorkspaceState,
} from '@/lib/persistence-audit-utils';

/**
 * GET /api/ops/rnd?studioId=...
 * Enforces Tier 1–3 studio scope RBAC (Tier 4 denied).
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

    const rawStudioId = (
      request.nextUrl.searchParams.get('studioId') ?? ''
    ).trim();
    const canonicalStudio = normalizeAppSettingsStudioId(rawStudioId);
    if (!canonicalStudio) {
      return NextResponse.json(
        { ok: false, error: 'Parameter studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessRndStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Workspace R&D hanya dapat diakses oleh Tier 1–3 untuk studio terkait.',
        },
        { status: 403 }
      );
    }

    const settingsKey = buildRndSettingsKey(canonicalStudio);
    const { data, error } = await auth.supabaseAdmin
      .from('app_settings')
      .select('value, updated_at')
      .eq('key', settingsKey)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    const rawVal = data?.value as
      | { state?: unknown; updatedAt?: string; updatedBy?: string }
      | undefined;
    const sanitizedState = rawVal
      ? sanitizeRndWorkspaceState(rawVal.state ?? rawVal)
      : null;

    return NextResponse.json(
      {
        ok: true,
        studioId: canonicalStudio,
        persisted: Boolean(data && sanitizedState),
        state: sanitizedState,
        updatedAt: rawVal?.updatedAt ?? data?.updated_at ?? null,
        updatedBy: rawVal?.updatedBy ?? null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal memuat workspace R&D.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ops/rnd
 * Body: { studioId: string, state: RndWorkspaceStatePayload }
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
      studioId?: string;
      state?: unknown;
    };
    const canonicalStudio = normalizeAppSettingsStudioId(body.studioId);
    if (!canonicalStudio) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessRndStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin menyimpan workspace R&D studio ini.',
        },
        { status: 403 }
      );
    }

    const sanitizedState = sanitizeRndWorkspaceState(body.state);
    if (!sanitizedState) {
      return NextResponse.json(
        { ok: false, error: 'Payload state R&D tidak valid.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const settingsKey = buildRndSettingsKey(canonicalStudio);
    const valuePayload = {
      state: sanitizedState,
      updatedAt: nowIso,
      updatedBy: auth.actorLabel,
    };

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        {
          key: settingsKey,
          value: valuePayload,
          updated_by: auth.callerProfile.id,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );

    if (upsertErr) {
      return NextResponse.json(
        { ok: false, error: upsertErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        studioId: canonicalStudio,
        persisted: true,
        state: sanitizedState,
        updatedAt: nowIso,
        updatedBy: auth.actorLabel,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Gagal menyimpan workspace R&D.',
      },
      { status: 500 }
    );
  }
}
