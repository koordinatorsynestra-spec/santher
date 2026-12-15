import { NextResponse, type NextRequest } from 'next/server';
import { verifyActiveApiCaller } from '@/lib/api-caller-auth';
import {
  canEditSopDocs,
  dedupeServerRowsByKey,
  formatPersistenceDbError,
  isServerSafeUuid,
  sanitizeSopBlocks,
  SOP_DOCS_SETTINGS_KEY,
  toServerSafeDeterministicUuid,
  type PersistedSopBlock,
  type PersistedSopSectionId,
} from '@/lib/persistence-audit-utils';

function parseSopDocRow(row: {
  id: string;
  title: string;
  category: string;
  content: string;
  updated_at?: string | null;
}): PersistedSopBlock {
  let parsed: {
    tag?: string;
    content?: string;
    bullets?: string[];
    updatedBy?: string;
    originalId?: string;
  } = {};
  try {
    parsed = JSON.parse(row.content) as typeof parsed;
  } catch {
    parsed = { content: row.content };
  }
  const section: PersistedSopSectionId =
    row.category === 'admin_koordinator' ||
    row.category === 'menjalankan_akun' ||
    row.category === 'aturan_studio'
      ? row.category
      : 'aturan_studio';

  return {
    id: row.id,
    section,
    title: row.title,
    tag: parsed.tag?.trim() || 'SOP',
    content: parsed.content ?? row.content ?? '',
    bullets: Array.isArray(parsed.bullets)
      ? parsed.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
      : [],
    updatedAt:
      row.updated_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
    updatedBy: parsed.updatedBy?.trim() || 'Tim Manajemen Santer Workspace',
  };
}

/**
 * GET /api/ops/sop
 * Authenticated Tier 1–4 read. Prefers `public.app_settings` (`sop_docs_global`)
 * when persisted (preserves exact empty/deleted state cleanly) and falls back to `public.sop_docs`.
 */
export async function GET() {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const [settingsRes, sopTableRes] = await Promise.allSettled([
      auth.supabaseAdmin
        .from('app_settings')
        .select('value, updated_at')
        .eq('key', SOP_DOCS_SETTINGS_KEY)
        .maybeSingle(),
      auth.supabaseAdmin
        .from('sop_docs')
        .select('id, title, category, content, updated_at')
        .order('updated_at', { ascending: true }),
    ]);

    if (settingsRes.status === 'rejected') {
      return NextResponse.json(
        {
          ok: false,
          error:
            settingsRes.reason instanceof Error
              ? settingsRes.reason.message
              : 'Gagal membaca SOP dari app_settings.',
        },
        { status: 500 }
      );
    }
    if (settingsRes.value.error) {
      const formatted = formatPersistenceDbError(
        settingsRes.value.error,
        'app_settings'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    if (sopTableRes.status === 'rejected') {
      return NextResponse.json(
        {
          ok: false,
          error:
            sopTableRes.reason instanceof Error
              ? sopTableRes.reason.message
              : 'Gagal membaca tabel sop_docs.',
        },
        { status: 500 }
      );
    }
    if (sopTableRes.value.error) {
      const formatted = formatPersistenceDbError(
        sopTableRes.value.error,
        'sop_docs'
      );
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const settingsData = settingsRes.value.data;
    if (settingsData?.value && typeof settingsData.value === 'object') {
      const val = settingsData.value as {
        blocks?: unknown;
        updatedAt?: string;
        updatedBy?: string;
      };
      if (Array.isArray(val.blocks)) {
        return NextResponse.json(
          {
            ok: true,
            persisted: true,
            source: 'app_settings',
            blocks: sanitizeSopBlocks(val.blocks),
            updatedAt: val.updatedAt ?? settingsData.updated_at ?? null,
            updatedBy: val.updatedBy ?? null,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    const sopRows = Array.isArray(sopTableRes.value.data)
      ? (sopTableRes.value.data as Array<{
          id: string;
          title: string;
          category: string;
          content: string;
          updated_at?: string | null;
        }>)
      : [];

    if (sopRows.length > 0) {
      return NextResponse.json(
        {
          ok: true,
          persisted: true,
          source: 'sop_docs',
          blocks: sopRows.map(parseSopDocRow),
          updatedAt: sopRows[sopRows.length - 1]?.updated_at ?? null,
          updatedBy: null,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        persisted: false,
        source: 'seed',
        blocks: [],
        updatedAt: null,
        updatedBy: null,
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
            : 'Gagal memuat SOP & Aturan Studio.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ops/sop
 * Strictly Tier 1–3 (Tier 4 rejected with 403).
 * Syncs full `blocks` list to `public.sop_docs` (including explicit deletes of removed rows)
 * AND persists atomically to `public.app_settings` (`sop_docs_global`).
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

    if (!canEditSopDocs(auth.callerProfile)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Hanya Tier 1–3 yang dapat mengubah SOP & Aturan Studio.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as { blocks?: unknown };
    if (!Array.isArray(body.blocks)) {
      return NextResponse.json(
        { ok: false, error: 'Payload blocks wajib berupa array.' },
        { status: 400 }
      );
    }

    const blocks = sanitizeSopBlocks(body.blocks);
    const nowIso = new Date().toISOString();

    // 1. Persist canonical JSONB array into public.app_settings
    const { error: settingsErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        {
          key: SOP_DOCS_SETTINGS_KEY,
          value: {
            blocks,
            updatedAt: nowIso,
            updatedBy: auth.actorLabel,
          },
          updated_by: auth.callerProfile.id,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );

    if (settingsErr) {
      const formatted = formatPersistenceDbError(settingsErr, 'app_settings');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    // 2. Sync public.sop_docs safely: ALWAYS upsert active/updated rows FIRST,
    // and ONLY delete obsolete IDs AFTER upsert confirms success cleanly.
    const nextRows = dedupeServerRowsByKey(
      blocks.map((blk) => {
        const dbId = isServerSafeUuid(blk.id)
          ? blk.id.toLowerCase()
          : toServerSafeDeterministicUuid(`sop-${blk.id}`);
        return {
          id: dbId,
          studio_id: null,
          title: blk.title,
          category: blk.section,
          content: JSON.stringify({
            tag: blk.tag,
            content: blk.content,
            bullets: blk.bullets,
            updatedBy: blk.updatedBy,
            originalId: blk.id,
          }),
          updated_at: nowIso,
        };
      }),
      ['id']
    );

    if (nextRows.length > 0) {
      const { error: upsertErr } = await auth.supabaseAdmin
        .from('sop_docs')
        .upsert(nextRows, { onConflict: 'id' });
      if (upsertErr) {
        const formatted = formatPersistenceDbError(upsertErr, 'sop_docs');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }
    }

    const { data: existingRows, error: selectErr } = await auth.supabaseAdmin
      .from('sop_docs')
      .select('id');

    if (selectErr) {
      const formatted = formatPersistenceDbError(selectErr, 'sop_docs');
      return NextResponse.json(
        { ok: false, error: formatted.error },
        { status: formatted.status }
      );
    }

    const nextIdSet = new Set(nextRows.map((r) => r.id));
    const idsToDelete = ((existingRows ?? []) as Array<{ id: string }>)
      .map((r) => r.id)
      .filter((id) => Boolean(id) && !nextIdSet.has(id));

    if (idsToDelete.length > 0) {
      const { error: delErr } = await auth.supabaseAdmin
        .from('sop_docs')
        .delete()
        .in('id', idsToDelete);
      if (delErr) {
        const formatted = formatPersistenceDbError(delErr, 'sop_docs');
        return NextResponse.json(
          { ok: false, error: formatted.error },
          { status: formatted.status }
        );
      }
    }

    return NextResponse.json(
      {
        ok: true,
        persisted: true,
        blocks,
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
            : 'Gagal menyimpan SOP & Aturan Studio.',
      },
      { status: 500 }
    );
  }
}
