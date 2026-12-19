/**
 * Pure Freelancer scoping & dynamic per-studio Focus Tag utilities.
 * Zero React/Supabase runtime imports so both API routes, client UI, and
 * automated Vitest regression tests share one source of truth.
 */

import { normalizeStudioSlug } from './rbac-scope';

export const DEFAULT_MUSIC_FOCUS_TAGS = [
  'Composition',
  'Arrangement',
  'Mixing',
  'Mastering',
  'Vocal',
  'BGM',
  'SFX',
  'Instrumental',
] as const;

export const DEFAULT_ILLUSTRATION_FOCUS_TAGS = [
  'Sketch',
  'Line Art',
  'Base Color',
  'Rigging',
  'VBridger',
  'Cutting',
  'Full',
] as const;

export interface ScopedFreelancerLike {
  id: string;
  studio_id: string;
  account_id: string;
  name: string;
  category: 'Dalam (Studio)' | 'Luar (Personal)';
  whatsapp_url: string;
  products: string[];
  focus_tags: string[];
  rating: 1 | 2 | 3 | 4 | 5;
  notes?: string | null;
}

export interface ScopedAccountLike {
  id: string;
  name: string;
  platform?: string;
}

export const VALID_FREELANCE_STUDIO_SLUGS = new Set([
  'synestra',
  'imajiro',
  'clove',
  'graviora',
]);

export function normalizeFreelanceStudioSlug(raw: string): string {
  return normalizeStudioSlug(raw);
}

export function toDbFreelanceStudioId(raw: string): string {
  return normalizeFreelanceStudioSlug(raw);
}

/**
 * Returns DB `studio_id` candidates for a canonical Santer unit slug.
 */
export function getStudioDbCandidates(raw: string): string[] {
  const slug = normalizeFreelanceStudioSlug(raw);
  if (!slug) return [];
  return [slug];
}

export interface FreelancerWriteInput {
  studio_id?: string;
  account_id?: string;
  name?: string;
  category?: string;
  whatsapp_url?: string;
  products?: readonly string[];
  focus_tags?: readonly string[];
  rating?: number;
  notes?: string | null;
  created_by?: string | null;
}

/**
 * Normalizes a freelancer WhatsApp input into `https://wa.me/62XXXXXXXXX`.
 * Accepts raw phone numbers (`0896...`, `896...`, `+62 896-...`) as well as
 * `wa.me/...` / `api.whatsapp.com/send?phone=...` links written in local format.
 * - A leading `0` becomes `62` (wa.me requires the country code).
 * - Placeholder-only input such as the form default `https://wa.me/628`
 *   (too few digits to be a real number) is stored as `''` instead of a broken link.
 * - Any other non-WhatsApp URL is kept as typed.
 */
export function normalizeWhatsappUrl(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';

  const isUrl = /^https?:\/\//i.test(value) || /^(wa\.me|api\.whatsapp\.com)\//i.test(value);
  let numberPart = value;
  if (isUrl) {
    const waMatch = value.match(/wa\.me\/([^?#]*)/i);
    const apiMatch = value.match(/[?&]phone=([^&#]*)/i);
    if (waMatch) numberPart = waMatch[1];
    else if (apiMatch) numberPart = apiMatch[1];
    else return value; // not a WhatsApp link — leave untouched
  }

  let digits = numberPart.replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `62${digits}`;

  // Indonesian mobile numbers are at least 10 digits incl. country code; anything
  // shorter is an unfilled placeholder (e.g. "628").
  if (digits.length < 10) return '';
  return `https://wa.me/${digits}`;
}

export interface FreelancerInsertPayload {
  studio_id: string;
  account_id: string;
  name: string;
  category: 'Dalam (Studio)' | 'Luar (Personal)';
  whatsapp_url: string;
  products: string[];
  specialties: string;
  focus_tags: string[];
  rating: number;
  notes: string;
  created_by: string | null;
}

/**
 * Validates and builds a schema-safe `public.studio_freelancers` insert payload.
 * Guarantees:
 * - `studio_id` normalized cleanly across all 4 Santer units (`synestra`, `imajiro`, `clove`, `graviora`).
 * - `notes` is ALWAYS a non-null string (`''` when empty) to satisfy live `NOT NULL DEFAULT ''` constraint.
 * - Both `products` (`text[]`) AND `specialties` (`text`, comma-joined) are populated for 100% schema parity.
 */
export function validateAndBuildFreelancerInsertPayload(
  input: FreelancerWriteInput
):
  | { ok: true; studioSlug: string; payload: FreelancerInsertPayload }
  | { ok: false; error: string } {
  const studioSlug = normalizeFreelanceStudioSlug(input.studio_id ?? '');
  const accountId = (input.account_id ?? '').trim();
  const name = (input.name ?? '').trim();

  if (!studioSlug || !VALID_FREELANCE_STUDIO_SLUGS.has(studioSlug)) {
    return { ok: false, error: 'Studio tidak valid.' };
  }
  if (!accountId) {
    return { ok: false, error: 'Akun market tujuan wajib dipilih.' };
  }
  if (!name) {
    return { ok: false, error: 'Nama freelancer wajib diisi.' };
  }

  const category: 'Dalam (Studio)' | 'Luar (Personal)' =
    input.category === 'Dalam (Studio)' ? 'Dalam (Studio)' : 'Luar (Personal)';
  const whatsappUrl = normalizeWhatsappUrl(input.whatsapp_url);
  const products = Array.isArray(input.products)
    ? input.products.map((p) => String(p ?? '').trim()).filter(Boolean)
    : [];
  const focusTags = normalizeFocusTagList(input.focus_tags);
  const rating = Math.min(5, Math.max(1, Math.round(Number(input.rating) || 5)));
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';

  return {
    ok: true,
    studioSlug,
    payload: {
      studio_id: toDbFreelanceStudioId(studioSlug),
      account_id: accountId,
      name,
      category,
      whatsapp_url: whatsappUrl,
      products,
      specialties: products.join(', '),
      focus_tags: focusTags,
      rating,
      notes,
      created_by: input.created_by ?? null,
    },
  };
}

/**
 * Returns starter focus tags appropriate for a studio's niche when
 * `public.studios.custom_focus_tags` is empty.
 */
export function getDefaultFocusTagsForStudio(
  studioSlugOrId: string,
  niche?: string | null
): string[] {
  const slug = normalizeFreelanceStudioSlug(studioSlugOrId);
  const nicheLower = (niche ?? '').trim().toLowerCase();
  if (
    nicheLower.includes('music') ||
    nicheLower.includes('musik') ||
    nicheLower.includes('audio')
  ) {
    return [...DEFAULT_MUSIC_FOCUS_TAGS];
  }
  return [...DEFAULT_ILLUSTRATION_FOCUS_TAGS];
}

/**
 * Deduplicates and normalizes a tag array while preserving insertion order.
 */
export function normalizeFocusTagList(tags?: readonly string[] | null): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/**
 * Resolves the active Focus Tag palette for a studio:
 * - Uses persisted `custom_focus_tags` whenever non-empty.
 * - Falls back to niche starter suggestions ONLY when `custom_focus_tags` is empty.
 */
export function resolveStudioFocusTagPalette(
  studioSlugOrId: string,
  customFocusTags?: readonly string[] | null,
  niche?: string | null
): string[] {
  const custom = normalizeFocusTagList(customFocusTags);
  if (custom.length > 0) return custom;
  return getDefaultFocusTagsForStudio(studioSlugOrId, niche);
}

/**
 * Adds any custom focus tag (e.g., "Mixing", "Mastering", "Acoustic Guitar")
 * freely without restricting to the 7 illustration tags.
 */
export function addFocusTagToPalette(
  currentTags: readonly string[],
  rawTag: string
): { tags: string[]; addedTag: string | null } {
  const clean = String(rawTag ?? '').trim().replace(/\s+/g, ' ');
  const normalized = normalizeFocusTagList(currentTags);
  if (!clean) return { tags: normalized, addedTag: null };

  const existing = normalized.find(
    (t) => t.toLowerCase() === clean.toLowerCase()
  );
  if (existing) {
    return { tags: normalized, addedTag: existing };
  }
  return { tags: [...normalized, clean], addedTag: clean };
}

/**
 * Removes a tag from a palette or freelancer tag list cleanly (case-insensitive).
 */
export function removeFocusTagFromPalette(
  currentTags: readonly string[],
  tagToRemove: string
): string[] {
  const target = String(tagToRemove ?? '').trim().toLowerCase();
  if (!target) return normalizeFocusTagList(currentTags);
  return normalizeFocusTagList(currentTags).filter(
    (t) => t.toLowerCase() !== target
  );
}

/**
 * Strictly isolates freelancers to a specific `(studio_id, account_id)` scope.
 * Never leaks freelancers across studios or across accounts within the same studio.
 */
export function filterFreelancersForStudioAccount<T extends ScopedFreelancerLike>(
  freelancers: readonly T[],
  studioSlugOrId: string,
  accountId: string
): T[] {
  const targetStudio = normalizeFreelanceStudioSlug(studioSlugOrId);
  const targetAccount = (accountId ?? '').trim().toLowerCase();
  if (!targetStudio || !targetAccount) return [];

  return freelancers.filter((f) => {
    const fStudio = normalizeFreelanceStudioSlug(f.studio_id);
    const fAccount = (f.account_id ?? '').trim().toLowerCase();
    return fStudio === targetStudio && fAccount === targetAccount;
  });
}

/**
 * Filters a list of freelancers strictly to `(studio_id, allowedAccountIds)`.
 */
export function filterFreelancersForVisibleAccounts<
  T extends ScopedFreelancerLike,
>(
  freelancers: readonly T[],
  studioSlugOrId: string,
  allowedAccountIds: readonly string[]
): T[] {
  const targetStudio = normalizeFreelanceStudioSlug(studioSlugOrId);
  const allowedSet = new Set(
    allowedAccountIds.map((id) => (id ?? '').trim().toLowerCase()).filter(Boolean)
  );
  if (!targetStudio || allowedSet.size === 0) return [];

  return freelancers.filter((f) => {
    const fStudio = normalizeFreelanceStudioSlug(f.studio_id);
    const fAccount = (f.account_id ?? '').trim().toLowerCase();
    return fStudio === targetStudio && allowedSet.has(fAccount);
  });
}

/**
 * Groups visible accounts of a studio with their strictly isolated freelancers.
 */
export function groupFreelancersByVisibleAccounts<
  A extends ScopedAccountLike,
  F extends ScopedFreelancerLike,
>(
  accounts: readonly A[],
  studioSlugOrId: string,
  freelancers: readonly F[]
): Array<{ account: A; freelancers: F[] }> {
  return accounts.map((account) => ({
    account,
    freelancers: filterFreelancersForStudioAccount(
      freelancers,
      studioSlugOrId,
      account.id
    ),
  }));
}
