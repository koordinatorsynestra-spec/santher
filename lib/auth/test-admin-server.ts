import { cookies } from 'next/headers';
import {
  getTestAdminSessionFromCookies,
  type TestAdminCookiePayload,
} from '@/lib/auth/test-admin-bypass';

/**
 * Node Server Component / Route Handler helper that reads the HTTP-only `sw_test_admin`
 * bypass cookie via `next/headers`. Returns `null` safely if unavailable or invalid.
 */
export async function getTestAdminServerSession(): Promise<TestAdminCookiePayload | null> {
  try {
    const cookieStore = await cookies();
    return await getTestAdminSessionFromCookies(cookieStore);
  } catch {
    return null;
  }
}
