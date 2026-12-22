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
  DEFAULT_MODULE_VISIBILITY,
  normalizeModuleVisibility,
  VALID_MODULE_VISIBILITY_KEYS,
  type ModuleVisibilityConfig,
  type ModuleVisibilityKey,
} from '@/lib/module-visibility';

const SETTINGS_KEY = 'module_visibility';

// In-memory fallback cache so toggles work cleanly even if `public.app_settings` migration has not been run yet
let memoryFallbackVisibility: ModuleVisibilityConfig = {
  ...DEFAULT_MODULE_VISIBILITY,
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
    .select('id, auth_user_id, email, tier, is_active, session_revoked_at')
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

/**
 * GET /api/admin/module-visibility
 * Returns global module visibility flags (HTTP 200 always, safely falling back to
 * `{ rumah_usaha: false, ...defaults }` if `public.app_settings` has not been migrated yet).
 */
export async function GET() {
  try {
    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', SETTINGS_KEY)
      .maybeSingle();

    if (error) {
      if (isMissingAppSettingsTableError(error)) {
        return NextResponse.json({
          ok: true,
          visibility: memoryFallbackVisibility,
          persisted: false,
          migrationPending: true,
        });
      }
      return NextResponse.json({
        ok: true,
        visibility: memoryFallbackVisibility,
        persisted: false,
      });
    }

    const visibility = data?.value
      ? normalizeModuleVisibility(data.value)
      : { ...DEFAULT_MODULE_VISIBILITY };
    memoryFallbackVisibility = visibility;

    return NextResponse.json({
      ok: true,
      visibility,
      persisted: Boolean(data?.value),
      migrationPending: false,
    });
  } catch {
    return NextResponse.json({
      ok: true,
      visibility: memoryFallbackVisibility,
      persisted: false,
    });
  }
}

/**
 * PATCH /api/admin/module-visibility (Tier 1 Super Admin ONLY)
 * Updates one or more module visibility toggles globally in `public.app_settings`.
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
            'Hanya Tier 1 Super Admin yang dapat mengubah visibilitas modul.',
        },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      visibility?: Record<string, unknown>;
      key?: string;
      enabled?: boolean;
    };

    const patch: Partial<ModuleVisibilityConfig> = {};
    if (
      typeof body.key === 'string' &&
      VALID_MODULE_VISIBILITY_KEYS.has(body.key as ModuleVisibilityKey) &&
      typeof body.enabled === 'boolean'
    ) {
      patch[body.key as ModuleVisibilityKey] = body.enabled;
    }
    if (body.visibility && typeof body.visibility === 'object') {
      for (const [k, v] of Object.entries(body.visibility)) {
        if (
          VALID_MODULE_VISIBILITY_KEYS.has(k as ModuleVisibilityKey) &&
          typeof v === 'boolean'
        ) {
          patch[k as ModuleVisibilityKey] = v;
        }
      }
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json(
        { ok: false, error: 'Tidak ada perubahan visibilitas modul yang valid.' },
        { status: 400 }
      );
    }

    // Load current persisted state if available
    let baseConfig: ModuleVisibilityConfig = { ...memoryFallbackVisibility };
    const existingRes = await auth.supabaseAdmin
      .from('app_settings')
      .select('value')
      .eq('key', SETTINGS_KEY)
      .maybeSingle();

    if (!existingRes.error && existingRes.data?.value) {
      baseConfig = normalizeModuleVisibility(existingRes.data.value);
    }

    const merged: ModuleVisibilityConfig = normalizeModuleVisibility({
      ...baseConfig,
      ...patch,
    });
    memoryFallbackVisibility = merged;

    const { error: upsertErr } = await auth.supabaseAdmin
      .from('app_settings')
      .upsert(
        {
          key: SETTINGS_KEY,
          value: merged,
          updated_by: auth.callerProfile.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

    if (upsertErr) {
      if (isMissingAppSettingsTableError(upsertErr)) {
        return NextResponse.json({
          ok: true,
          visibility: merged,
          persisted: false,
          migrationPending: true,
        });
      }
      return NextResponse.json(
        { ok: false, error: upsertErr.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      visibility: merged,
      persisted: true,
      migrationPending: false,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan visibilitas modul.',
      },
      { status: 500 }
    );
  }
}
