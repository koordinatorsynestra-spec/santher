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
  DEFAULT_MAINTENANCE_MODE,
  MAINTENANCE_SETTINGS_KEY,
  normalizeMaintenanceMode,
  type MaintenanceModeConfig,
} from '@/lib/maintenance-mode';

let memoryFallbackMaintenance: MaintenanceModeConfig = {
  ...DEFAULT_MAINTENANCE_MODE,
};

function isMissingAppSettingsTableError(
  err: { message?: string; code?: string } | null
): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    (msg.includes('app_settings') &&
      (msg.includes('does not exist') ||
        msg.includes('could not find') ||
        msg.includes('schema cache')))
  );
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
      'id, auth_user_id, email, full_name, tier, is_active, session_revoked_at'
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

function stripMaintenanceAuditFields(
  cfg: MaintenanceModeConfig
): Omit<MaintenanceModeConfig, 'updatedBy'> {
  const { updatedBy: _omitUpdatedBy, ...publicConfig } = cfg;
  void _omitUpdatedBy;
  return publicConfig;
}

/**
 * GET /api/admin/maintenance
 * Public-safe / authenticated read returning `{ ok: true, maintenance }`.
 * Fails open (`enabled: false`) ONLY if the `maintenance_mode` row does not exist yet.
 */
export async function GET() {
  try {
    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', MAINTENANCE_SETTINGS_KEY)
      .maybeSingle();

    if (error) {
      if (isMissingAppSettingsTableError(error)) {
        return NextResponse.json(
          {
            ok: true,
            maintenance: stripMaintenanceAuditFields(memoryFallbackMaintenance),
            persisted: false,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return NextResponse.json(
        {
          ok: true,
          maintenance: stripMaintenanceAuditFields(memoryFallbackMaintenance),
          persisted: false,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const maintenance = data?.value
      ? normalizeMaintenanceMode(data.value)
      : { ...DEFAULT_MAINTENANCE_MODE };
    memoryFallbackMaintenance = maintenance;

    return NextResponse.json(
      {
        ok: true,
        maintenance: stripMaintenanceAuditFields(maintenance),
        persisted: Boolean(data?.value),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      {
        ok: true,
        maintenance: stripMaintenanceAuditFields(memoryFallbackMaintenance),
        persisted: false,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

/**
 * PATCH /api/admin/maintenance (Tier 1 Super Admin ONLY — 403 for Tier 2–4)
 * Updates global maintenance mode configuration in `public.app_settings`.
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
    if (Number(auth.callerProfile.tier) !== 1) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Hanya Tier 1 Super Admin yang dapat mengaktifkan atau mematikan Maintenance Mode.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      enabled?: boolean;
      title?: string;
      message?: string;
      estimatedEnd?: string;
      backgroundGifUrl?: string;
      backgroundBlurPx?: number;
    };

    let currentConfig: MaintenanceModeConfig = { ...memoryFallbackMaintenance };
    const existingRes = await auth.supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', MAINTENANCE_SETTINGS_KEY)
      .maybeSingle();

    if (!existingRes.error && existingRes.data?.value) {
      currentConfig = normalizeMaintenanceMode(existingRes.data.value);
    }

    const nowIso = new Date().toISOString();
    const actorLabel =
      (auth.callerProfile.full_name ?? '').trim() ||
      auth.callerProfile.email ||
      'Super Admin';

    const nextConfig = normalizeMaintenanceMode({
      enabled:
        typeof body.enabled === 'boolean'
          ? body.enabled
          : currentConfig.enabled,
      title:
        typeof body.title === 'string' ? body.title : currentConfig.title,
      message:
        typeof body.message === 'string' ? body.message : currentConfig.message,
      estimatedEnd:
        typeof body.estimatedEnd === 'string'
          ? body.estimatedEnd
          : currentConfig.estimatedEnd,
      backgroundGifUrl:
        typeof body.backgroundGifUrl === 'string'
          ? body.backgroundGifUrl
          : currentConfig.backgroundGifUrl,
      backgroundBlurPx:
        typeof body.backgroundBlurPx === 'number'
          ? body.backgroundBlurPx
          : currentConfig.backgroundBlurPx,
      updatedBy: actorLabel,
      updatedAt: nowIso,
    });

    memoryFallbackMaintenance = nextConfig;

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        {
          key: MAINTENANCE_SETTINGS_KEY,
          value: nextConfig,
          updated_by: auth.callerProfile.id,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );

    if (upsertErr) {
      if (isMissingAppSettingsTableError(upsertErr)) {
        return NextResponse.json(
          {
            ok: true,
            maintenance: nextConfig,
            persisted: false,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return NextResponse.json(
        { ok: false, error: upsertErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        maintenance: nextConfig,
        persisted: true,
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
            : 'Gagal memperbarui status Maintenance Mode.',
      },
      { status: 500 }
    );
  }
}
