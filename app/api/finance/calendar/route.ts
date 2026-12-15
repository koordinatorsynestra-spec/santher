import { NextResponse, type NextRequest } from 'next/server';
import {
  readPeriodLockStatus,
  verifyActiveApiCaller,
} from '@/lib/api-caller-auth';
import {
  buildPaymentCalendarSettingsKey,
  canAccessPaymentCalendarStudio,
  canWriteToPeriodStatus,
  isValidCalendarPeriodKey,
  normalizeAppSettingsStudioId,
  parsePaymentCalendarPayload,
  sanitizePaymentCalendarItems,
  type ScheduledPaymentItem,
} from '@/lib/persistence-audit-utils';

/**
 * GET /api/finance/calendar?periodKey=YYYY-MM&studioId=...
 * Also supports `?year=YYYY&studioId=...` for Annual View aggregation across all 12 months.
 * Enforces strict 4-Tier + PIC Keuangan RBAC.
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

    if (!canAccessPaymentCalendarStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin Keuangan / Studio untuk Kalender Pembayaran unit ini.',
        },
        { status: 403 }
      );
    }

    const rawYear = (request.nextUrl.searchParams.get('year') ?? '').trim();
    const rawPeriodKey = (
      request.nextUrl.searchParams.get('periodKey') ?? ''
    ).trim();

    if (/^\d{4}$/.test(rawYear) && !rawPeriodKey) {
      const pattern = `payment_calendar:${rawYear}-%:${canonicalStudio}`;
      const { data, error } = await auth.supabaseAdmin
        .from('app_settings')
        .select('key, value, updated_at')
        .like('key', pattern);

      if (error) {
        return NextResponse.json(
          { ok: false, error: error.message },
          { status: 500 }
        );
      }

      const items: ScheduledPaymentItem[] = [];
      let latestUpdatedAt: string | null = null;
      let latestUpdatedBy: string | null = null;

      for (const row of data ?? []) {
        const keyStr = String(row.key ?? '');
        const pkPart = keyStr.split(':')[1];
        const parsed = parsePaymentCalendarPayload(row.value, pkPart);
        items.push(...parsed.items);
        if (
          parsed.updatedAt &&
          (!latestUpdatedAt || parsed.updatedAt > latestUpdatedAt)
        ) {
          latestUpdatedAt = parsed.updatedAt;
          latestUpdatedBy = parsed.updatedBy;
        }
      }

      items.sort(
        (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)
      );

      return NextResponse.json(
        {
          ok: true,
          year: Number(rawYear),
          studioId: canonicalStudio,
          persisted: (data ?? []).length > 0,
          items,
          updatedAt: latestUpdatedAt,
          updatedBy: latestUpdatedBy,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!isValidCalendarPeriodKey(rawPeriodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Parameter periodKey wajib berformat YYYY-MM (cth: 2026-11).',
        },
        { status: 400 }
      );
    }

    const settingsKey = buildPaymentCalendarSettingsKey(
      rawPeriodKey,
      canonicalStudio
    );
    const [settingsRes, periodStatus] = await Promise.all([
      auth.supabaseAdmin
        .from('app_settings')
        .select('value, updated_at')
        .eq('key', settingsKey)
        .maybeSingle(),
      readPeriodLockStatus(auth.supabaseAdmin, rawPeriodKey),
    ]);

    if (settingsRes.error) {
      return NextResponse.json(
        { ok: false, error: settingsRes.error.message },
        { status: 500 }
      );
    }

    const parsed = parsePaymentCalendarPayload(
      settingsRes.data?.value,
      rawPeriodKey
    );

    return NextResponse.json(
      {
        ok: true,
        periodKey: rawPeriodKey,
        studioId: canonicalStudio,
        periodStatus,
        persisted: Boolean(settingsRes.data),
        items: parsed.items,
        updatedAt: parsed.updatedAt ?? settingsRes.data?.updated_at ?? null,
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
            : 'Gagal memuat Kalender Pembayaran.',
      },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/finance/calendar
 * Body: { periodKey: "YYYY-MM", studioId: string, items: ScheduledPaymentItem[] }
 * Enforces strict 4-Tier + PIC Keuangan RBAC + LOCKED period write protection.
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
      items?: unknown;
    };

    const periodKey = String(body.periodKey ?? '').trim();
    const canonicalStudio = normalizeAppSettingsStudioId(body.studioId);

    if (!isValidCalendarPeriodKey(periodKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'periodKey wajib berformat YYYY-MM (cth: 2026-11).',
        },
        { status: 400 }
      );
    }
    if (!canonicalStudio) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (!canAccessPaymentCalendarStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin menulis Kalender Pembayaran untuk studio ini.',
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
            'Periode ini berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat mengubah jadwal pembayaran.',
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

    const sanitizedItems = sanitizePaymentCalendarItems(body.items, periodKey);
    const nowIso = new Date().toISOString();
    const settingsKey = buildPaymentCalendarSettingsKey(
      periodKey,
      canonicalStudio
    );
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
        periodKey,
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
            : 'Gagal menyimpan Kalender Pembayaran.',
      },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/finance/calendar
 * Atomic single-item update / cross-month move.
 * Body: { studioId: string, sourcePeriodKey: "YYYY-MM", targetPeriodKey: "YYYY-MM", item: ScheduledPaymentItem }
 * Reads both source & target months from server before writing so existing items in targetPeriodKey are NEVER wiped.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await verifyActiveApiCaller();
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      studioId?: string;
      sourcePeriodKey?: string;
      targetPeriodKey?: string;
      item?: unknown;
    } | null;

    const canonicalStudio = normalizeAppSettingsStudioId(body?.studioId);
    const sourcePeriodKey = String(body?.sourcePeriodKey ?? '').trim();
    const targetPeriodKey = String(body?.targetPeriodKey ?? '').trim();

    if (!canonicalStudio) {
      return NextResponse.json(
        { ok: false, error: 'studioId wajib diisi.' },
        { status: 400 }
      );
    }

    if (
      !isValidCalendarPeriodKey(sourcePeriodKey) ||
      !isValidCalendarPeriodKey(targetPeriodKey)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'sourcePeriodKey dan targetPeriodKey wajib berformat YYYY-MM (cth: 2026-11).',
        },
        { status: 400 }
      );
    }

    if (!canAccessPaymentCalendarStudio(auth.callerProfile, canonicalStudio)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Akses ditolak. Anda tidak memiliki izin menulis Kalender Pembayaran untuk studio ini.',
        },
        { status: 403 }
      );
    }

    const rawItem = body?.item;
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return NextResponse.json(
        { ok: false, error: 'Payload item wajib berupa objek jadwal.' },
        { status: 400 }
      );
    }

    const rawObj = rawItem as Record<string, unknown>;
    const rawId = String(rawObj.id ?? '').trim();
    const rawDate = String(rawObj.date ?? '').trim();
    if (!rawId) {
      return NextResponse.json(
        { ok: false, error: 'item.id wajib diisi.' },
        { status: 400 }
      );
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(rawDate) ||
      rawDate.slice(0, 7) !== targetPeriodKey
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Tanggal item wajib berformat YYYY-MM-DD dan berada di bulan targetPeriodKey.',
        },
        { status: 400 }
      );
    }

    const sanitizedMoved = sanitizePaymentCalendarItems(
      [{ ...rawObj, id: rawId, date: rawDate }],
      targetPeriodKey
    );
    if (sanitizedMoved.length !== 1) {
      return NextResponse.json(
        { ok: false, error: 'Judul/detail item jadwal tidak valid.' },
        { status: 400 }
      );
    }
    const movedItem = sanitizedMoved[0];

    const isCrossMonth = sourcePeriodKey !== targetPeriodKey;
    const [sourcePeriodStatus, targetPeriodStatus] = await Promise.all([
      readPeriodLockStatus(auth.supabaseAdmin, sourcePeriodKey),
      isCrossMonth
        ? readPeriodLockStatus(auth.supabaseAdmin, targetPeriodKey)
        : Promise.resolve(null),
    ]);

    if (!canWriteToPeriodStatus(auth.callerProfile.tier, sourcePeriodStatus)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Periode asal berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat memindahkan jadwal pembayaran.',
        },
        { status: 403 }
      );
    }

    if (
      isCrossMonth &&
      !canWriteToPeriodStatus(auth.callerProfile.tier, targetPeriodStatus)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Periode tujuan berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Access yang dapat menerima pindahan jadwal ke periode tersebut.',
        },
        { status: 403 }
      );
    }

    const sourceKey = buildPaymentCalendarSettingsKey(
      sourcePeriodKey,
      canonicalStudio
    );
    const targetKey = buildPaymentCalendarSettingsKey(
      targetPeriodKey,
      canonicalStudio
    );
    const keysToFetch = isCrossMonth ? [sourceKey, targetKey] : [sourceKey];

    const { data: existingRows, error: fetchErr } = await auth.supabaseAdmin
      .from('app_settings')
      .select('key, value')
      .in('key', keysToFetch);

    if (fetchErr) {
      return NextResponse.json(
        { ok: false, error: fetchErr.message },
        { status: 500 }
      );
    }

    const rowByKey = new Map<string, unknown>();
    for (const row of existingRows ?? []) {
      rowByKey.set(String(row.key ?? ''), row.value);
    }

    const existingSource = parsePaymentCalendarPayload(
      rowByKey.get(sourceKey),
      sourcePeriodKey
    ).items;
    const nowIso = new Date().toISOString();

    if (!isCrossMonth) {
      const hasMatch = existingSource.some((p) => p.id === movedItem.id);
      const nextSource = sanitizePaymentCalendarItems(
        hasMatch
          ? existingSource.map((p) => (p.id === movedItem.id ? movedItem : p))
          : [...existingSource, movedItem],
        sourcePeriodKey
      );

      const { error: upsertErr } = await auth.supabaseAdmin
        .from('app_settings')
        .upsert(
          {
            key: sourceKey,
            value: {
              items: nextSource,
              updatedAt: nowIso,
              updatedBy: auth.actorLabel,
            },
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
          sourcePeriodKey,
          targetPeriodKey,
          sourceItems: nextSource,
          targetItems: nextSource,
          movedItem,
          updatedAt: nowIso,
          updatedBy: auth.actorLabel,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const existingTarget = parsePaymentCalendarPayload(
      rowByKey.get(targetKey),
      targetPeriodKey
    ).items;

    const nextSource = sanitizePaymentCalendarItems(
      existingSource.filter((p) => p.id !== movedItem.id),
      sourcePeriodKey
    );
    const nextTarget = sanitizePaymentCalendarItems(
      [...existingTarget.filter((p) => p.id !== movedItem.id), movedItem],
      targetPeriodKey
    );

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        [
          {
            key: sourceKey,
            value: {
              items: nextSource,
              updatedAt: nowIso,
              updatedBy: auth.actorLabel,
            },
            updated_by: auth.callerProfile.id,
            updated_at: nowIso,
          },
          {
            key: targetKey,
            value: {
              items: nextTarget,
              updatedAt: nowIso,
              updatedBy: auth.actorLabel,
            },
            updated_by: auth.callerProfile.id,
            updated_at: nowIso,
          },
        ],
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
        sourcePeriodKey,
        targetPeriodKey,
        sourceItems: nextSource,
        targetItems: nextTarget,
        movedItem,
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
            : 'Gagal memindahkan jadwal Kalender Pembayaran.',
      },
      { status: 500 }
    );
  }
}
