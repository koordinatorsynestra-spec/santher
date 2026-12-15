import { NextResponse, type NextRequest } from 'next/server';
import { verifyActiveApiCaller } from '@/lib/api-caller-auth';
import {
  buildInventorySettingsKey,
  canAccessInventoryStudio,
  normalizeAppSettingsStudioId,
  parseInventoryPayload,
  sanitizeInventoryItems,
} from '@/lib/persistence-audit-utils';

/**
 * GET /api/finance/inventory?studioId=...
 * Enforces Rumah Usaha (`household_access`) RBAC (Tier 1 all 12 studios).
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

    if (!canAccessInventoryStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Inventaris Studio dibatasi sesuai akses Rumah Usaha Anda.',
        },
        { status: 403 }
      );
    }

    const settingsKey = buildInventorySettingsKey(canonicalStudio);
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

    const parsed = parseInventoryPayload(data?.value, canonicalStudio);

    return NextResponse.json(
      {
        ok: true,
        studioId: canonicalStudio,
        persisted: Boolean(data),
        items: parsed.items,
        updatedAt: parsed.updatedAt ?? data?.updated_at ?? null,
        updatedBy: parsed.updatedBy,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memuat Inventaris Studio.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/finance/inventory
 * Body: { studioId: string, items: StudioInventoryItem[] }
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
      items?: unknown;
    };
    const canonicalStudio = normalizeAppSettingsStudioId(body.studioId);
    if (!canonicalStudio) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessInventoryStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin mengubah Inventaris Studio ini.',
        },
        { status: 403 }
      );
    }

    if (!Array.isArray(body.items)) {
      return NextResponse.json(
        { ok: false, error: 'Payload items wajib berupa array.' },
        { status: 400 }
      );
    }

    const sanitizedItems = sanitizeInventoryItems(body.items, canonicalStudio);
    const nowIso = new Date().toISOString();
    const settingsKey = buildInventorySettingsKey(canonicalStudio);
    const valuePayload = {
      items: sanitizedItems,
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
        items: sanitizedItems,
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
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan Inventaris Studio.',
      },
      { status: 500 }
    );
  }
}
