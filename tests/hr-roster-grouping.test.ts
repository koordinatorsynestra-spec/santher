import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PERSON_AVATARS,
  isRealAvatarPhotoUrl,
  isStaleLocalAvatarPath,
  resetWorkspaceStoreForTest,
  resolvePersonAvatarUrl,
  VIEWER_PRESETS,
  type ViewerProfile,
} from '@/lib/workspace-store';
import {
  buildHrAvatarLookupMap,
  buildHrDirectoryHierarchy,
  buildStudioTimKerjaFromHr,
  getExecutiveTier,
  getPinnedPrimaryStudioSlug,
  getStudioMemberSortRank,
  isNonStudioFinancePerson,
  reorderCardsWithDisplayOrder,
  resolveHrAvatarUrl,
  resolveHrAvatarUrlForName,
  resolvePrimaryStudioSlug,
  type HrPersonGroupInput,
  type HrTalentGroupInput,
} from '@/lib/hr-roster-utils';

const ALL_4_SANTER_SLUGS = [
  'synestra',
  'imajiro',
  'clove',
  'graviora',
] as const;

const SAMPLE_ROSTER: HrPersonGroupInput[] = [
  // Manajemen (pure DB tier: Tier 1 top, Tier 2 second)
  {
    id: 'u-fendi',
    email: 'tanyafendiardha@gmail.com',
    name: 'Fendi Ardha',
    roleLabel: 'Super Admin',
    tier: 1,
    studioSlugs: ['synestra', 'imajiro', 'clove', 'graviora'],
  },
  {
    id: 'u-nofal',
    email: 'aqilanaufal45@gmail.com',
    name: 'Aqila Nofal Aflakhi',
    roleLabel: 'Super Admin',
    tier: 1,
    studioSlugs: ['synestra', 'imajiro', 'clove', 'graviora'],
  },
  {
    id: 'u-mgmt-t2',
    email: 'manajemen@santer.workspace',
    name: 'Kepala Unit Santer',
    roleLabel: 'Kepala Unit',
    tier: 2,
    studioSlugs: ['imajiro', 'clove'],
  },
  // Non-Studio Finance PICs (studio_ids: [])
  {
    id: 'u-najma',
    email: 'najma@santer.workspace',
    name: 'Najma',
    roleLabel: 'Finance PIC',
    division: 'Finance',
    tier: 4,
    studioSlugs: [],
    financeSlugs: ['synestra', 'graviora'],
  },
  {
    id: 'u-tri',
    email: 'tri@santer.workspace',
    name: 'Tri Rahmawati',
    roleLabel: 'Finance PIC',
    division: 'Keuangan',
    tier: 4,
    studioSlugs: [],
    financeSlugs: ['imajiro', 'clove'],
  },
  // Operational Studio Staff (Synestra & Imajiro & Clove & Graviora)
  {
    id: 'u-syn-koor',
    email: 'koor.syn@santer.workspace',
    name: 'Sari Koordinator',
    roleLabel: 'Koordinator',
    tier: 3,
    studioSlugs: ['synestra', 'clove'],
  },
  {
    id: 'u-syn-second',
    email: 'second.syn@santer.workspace',
    name: 'Rendi Second Line',
    roleLabel: 'FrontEnd Dev · Second Line',
    tier: 3,
    studioSlugs: ['synestra'],
  },
  {
    id: 'u-ima-koor',
    email: 'dewansyah@santer.workspace',
    name: 'Dewansyah Putra',
    roleLabel: 'Koordinator',
    tier: 3,
    studioSlugs: ['imajiro'],
  },
  {
    id: 'u-ima-second',
    email: 'fadhil@santer.workspace',
    name: 'Fadhil',
    roleLabel: 'Second Line',
    tier: 3,
    studioSlugs: ['imajiro'],
  },
  {
    id: 'u-ima-admin',
    email: 'anggi@santer.workspace',
    name: 'Anggi',
    roleLabel: 'Admin',
    tier: 4,
    studioSlugs: ['imajiro'],
  },
  {
    id: 'u-ima-prob',
    email: 'farid@santer.workspace',
    name: 'Farid',
    roleLabel: 'Admin Probation',
    tier: 4,
    studioSlugs: ['imajiro'],
  },
  {
    id: 'u-clove-admin',
    email: 'admin.clove@santer.workspace',
    name: 'Ibnu Maulana',
    roleLabel: 'Koordinator',
    tier: 3,
    studioSlugs: ['clove', 'graviora'],
  },
  {
    id: 'u-grav-second',
    email: 'bahar@santer.workspace',
    name: 'Bahar Sukoco',
    roleLabel: 'Second Line',
    tier: 3,
    studioSlugs: ['graviora'],
  },
];

const SAMPLE_TALENTS: HrTalentGroupInput[] = [
  {
    id: 'tal-1',
    studio_id: 'synestra',
    full_name: 'Nadia Illustrator',
    role_label: 'Illustration Artist',
    division: 'Produksi',
    is_active: true,
  },
  {
    id: 'tal-2',
    studio_id: 'imajiro',
    full_name: 'Raka Live2D Rigger',
    role_label: 'Rigging Artist',
    division: 'Produksi',
    is_active: true,
  },
  {
    id: 'tal-3',
    studio_id: 'clove',
    full_name: 'Bima 3D Artist',
    role_label: '3D Artist',
    division: 'Produksi',
    is_active: true,
  },
];

describe('HR Database Deduplication, Koordinator-First Sorting & Reorder Persistence', () => {
  it('places every user AT MOST ONCE across Manajemen, Finance, and all 4 Santer units (zero duplicates)', () => {
    const result = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const allPlacedUserIds = [
      ...result.executive.orderedMembers.map((m) => m.id),
      ...result.financeMembers.map((m) => m.id),
      ...result.studioGroups.flatMap((g) => g.members.map((m) => m.id)),
    ];

    expect(allPlacedUserIds).toHaveLength(SAMPLE_ROSTER.length);
    expect(new Set(allPlacedUserIds).size).toBe(SAMPLE_ROSTER.length);
    expect(result.uniqueMemberCount).toBe(SAMPLE_ROSTER.length);
  });

  it('places Tier 1 & Tier 2 Manajemen cleanly in executive buckets (topTier/secondTier) and NEVER duplicates them into studios', () => {
    const result = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    expect(getExecutiveTier(SAMPLE_ROSTER[0])).toBe('top');
    expect(getExecutiveTier(SAMPLE_ROSTER[2])).toBe('second');
    expect(getPinnedPrimaryStudioSlug(SAMPLE_ROSTER[0])).toBeNull();
    expect(result.executive.topTier.map((m) => m.id)).toEqual([
      'u-fendi',
      'u-nofal',
    ]);
    expect(result.executive.secondTier.map((m) => m.id)).toEqual([
      'u-mgmt-t2',
    ]);
    expect(result.executive.orderedMembers.map((m) => m.id)).toEqual([
      'u-fendi',
      'u-nofal',
      'u-mgmt-t2',
    ]);

    const allStudioMemberIds = result.studioGroups.flatMap((g) =>
      g.members.map((m) => m.id)
    );
    expect(allStudioMemberIds).not.toContain('u-fendi');
    expect(allStudioMemberIds).not.toContain('u-nofal');
    expect(allStudioMemberIds).not.toContain('u-mgmt-t2');
  });

  it('strictly sorts Koordinator ahead of Second Line / Dev even if Second Line/Dev has lower tier', () => {
    const result = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const synKoor = SAMPLE_ROSTER.find((m) => m.id === 'u-syn-koor')!;
    const synSecond = SAMPLE_ROSTER.find((m) => m.id === 'u-syn-second')!;
    const imaKoor = SAMPLE_ROSTER.find((m) => m.id === 'u-ima-koor')!;
    const fadhil = SAMPLE_ROSTER.find((m) => m.id === 'u-ima-second')!;
    const anggi = SAMPLE_ROSTER.find((m) => m.id === 'u-ima-admin')!;
    const farid = SAMPLE_ROSTER.find((m) => m.id === 'u-ima-prob')!;

    expect(getStudioMemberSortRank(synKoor)).toBe(0); // Koordinator
    expect(getStudioMemberSortRank(imaKoor)).toBe(0); // Koordinator
    expect(getStudioMemberSortRank(synSecond)).toBe(1); // FrontEnd Dev / Second Line -> rank 1 behind Koordinator
    expect(getStudioMemberSortRank(fadhil)).toBe(1); // Second Line -> rank 1 behind Koordinator
    expect(getStudioMemberSortRank(anggi)).toBe(2); // Admin -> rank 2
    expect(getStudioMemberSortRank(farid)).toBe(3); // Probation -> rank 3

    // In Synestra: Koordinator appears ahead of Second Line & Talent
    const synGroup = result.studioGroups.find((g) => g.studioSlug === 'synestra');
    expect(synGroup?.orderedCards.map((c) => c.id)).toEqual([
      'u-syn-koor',
      'u-syn-second',
      'tal-1',
    ]);

    // In Imajiro: Koordinator -> Second Line -> Admin -> Probation -> Talent
    const imaGroup = result.studioGroups.find((g) => g.studioSlug === 'imajiro');
    expect(imaGroup?.orderedCards.map((c) => c.id)).toEqual([
      'u-ima-koor',
      'u-ima-second',
      'u-ima-admin',
      'u-ima-prob',
      'tal-2',
    ]);
  });

  it('resolves primary studio from DB studio_ids cleanly without hardcode pins or cross-studio leaks', () => {
    const result = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const synKoor = SAMPLE_ROSTER.find((m) => m.id === 'u-syn-koor')!;
    const cloveKoor = SAMPLE_ROSTER.find((m) => m.id === 'u-clove-admin')!;

    expect(resolvePrimaryStudioSlug(synKoor)).toBe('synestra');
    expect(resolvePrimaryStudioSlug(cloveKoor)).toBe('clove');

    const cloveGroup = result.studioGroups.find((g) => g.studioSlug === 'clove');
    const gravGroup = result.studioGroups.find((g) => g.studioSlug === 'graviora');

    expect(cloveGroup?.members.map((m) => m.id)).toEqual(['u-clove-admin']);
    expect(cloveGroup?.members.map((m) => m.id)).not.toContain('u-syn-koor');
    expect(gravGroup?.members.map((m) => m.id)).toEqual(['u-grav-second']);
    expect(gravGroup?.members.map((m) => m.id)).not.toContain('u-clove-admin');
  });

  it('places non-studio Finance PICs cleanly into Tim Keuangan', () => {
    const result = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const najma = SAMPLE_ROSTER.find((m) => m.id === 'u-najma')!;
    expect(isNonStudioFinancePerson(najma)).toBe(true);
    expect(result.financeMembers.map((m) => m.id)).toEqual([
      'u-najma',
      'u-tri',
    ]);
  });

  it('reorders mixed staff + talents cleanly via display_order and preserves the exact order after reload', () => {
    const initial = buildHrDirectoryHierarchy({
      members: SAMPLE_ROSTER,
      talents: SAMPLE_TALENTS,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const synestra = initial.studioGroups.find((g) => g.studioSlug === 'synestra')!;
    expect(synestra.orderedCards.map((c) => c.id)).toEqual([
      'u-syn-koor',
      'u-syn-second',
      'tal-1',
    ]);

    // Drag/shift talent 'tal-1' from index 2 -> index 0 (ahead of both staff members!)
    const reordered = reorderCardsWithDisplayOrder(synestra.orderedCards, 2, 0);
    expect(reordered.map((r) => ({ id: r.item.id, order: r.display_order }))).toEqual([
      { id: 'tal-1', order: 0 },
      { id: 'u-syn-koor', order: 1 },
      { id: 'u-syn-second', order: 2 },
    ]);

    // Simulate reload from DB where hr_meta.display_order was persisted for each card
    const orderById = new Map(reordered.map((r) => [r.item.id, r.display_order]));
    const reloadedMembers = SAMPLE_ROSTER.map((m) =>
      orderById.has(m.id)
        ? { ...m, hr_meta: { display_order: orderById.get(m.id)! } }
        : m
    );
    const reloadedTalents = SAMPLE_TALENTS.map((t) =>
      orderById.has(t.id)
        ? { ...t, hr_meta: { display_order: orderById.get(t.id)! } }
        : t
    );

    const afterReload = buildHrDirectoryHierarchy({
      members: reloadedMembers,
      talents: reloadedTalents,
      orderedStudioSlugs: ALL_4_SANTER_SLUGS,
    });

    const reloadedSyn = afterReload.studioGroups.find(
      (g) => g.studioSlug === 'synestra'
    )!;
    expect(reloadedSyn.orderedCards.map((c) => c.id)).toEqual([
      'tal-1',
      'u-syn-koor',
      'u-syn-second',
    ]);
  });
});

describe('HR Avatar Lookup Helper (resolveHrAvatarUrlForName)', () => {
  const LIVE_HR_MEMBERS = [
    {
      full_name: 'Fachri Husaeni',
      avatar_url: 'https://cdn.example.com/avatars/fachri.webp',
      is_active: true,
    },
    {
      full_name: 'Yufendi Arda Heri Saputra',
      avatar_url: 'https://cdn.example.com/avatars/fendi.webp',
      is_active: true,
    },
    {
      full_name: 'Aqila Nofal Aflakhi',
      avatar_url: 'https://cdn.example.com/avatars/nofal.webp',
      is_active: true,
    },
    {
      full_name: 'Fachri Husaeni',
      avatar_url: 'https://cdn.example.com/avatars/fachri-old-inactive.webp',
      is_active: false,
    },
  ];

  it('matches exact and coordinator spelling/alias variants to live HR avatar_url', () => {
    const map = buildHrAvatarLookupMap(LIVE_HR_MEMBERS);

    // Exact match
    expect(resolveHrAvatarUrlForName('Fachri Husaeni', map)).toBe(
      'https://cdn.example.com/avatars/fachri.webp'
    );

    // Indonesian y/i spelling variant: Fachry <-> Fachri
    expect(resolveHrAvatarUrlForName('Fachry Husaeni', map)).toBe(
      'https://cdn.example.com/avatars/fachri.webp'
    );

    // Coordinator nickname/alias variant: Fendi Ardha <-> Yufendi Arda Heri Saputra
    expect(resolveHrAvatarUrlForName('Fendi Ardha', map)).toBe(
      'https://cdn.example.com/avatars/fendi.webp'
    );
    expect(resolveHrAvatarUrlForName('  fendi  ardha. ', map)).toBe(
      'https://cdn.example.com/avatars/fendi.webp'
    );

    expect(resolveHrAvatarUrlForName('Aqila Nofal Aflakhi', map)).toBe(
      'https://cdn.example.com/avatars/nofal.webp'
    );
  });

  it('returns undefined cleanly for unmatched or empty names without false positives', () => {
    const map = buildHrAvatarLookupMap(LIVE_HR_MEMBERS);

    expect(resolveHrAvatarUrlForName('Tidak Dikenal', map)).toBeUndefined();
    expect(resolveHrAvatarUrlForName('', map)).toBeUndefined();
    expect(resolveHrAvatarUrlForName(null, map)).toBeUndefined();
  });
});

describe('Live Supabase Avatar Precedence & Zero Local Seed Leakage', () => {
  const LIVE_SUPABASE_AVATAR_URL =
    'https://demo.supabase.co/storage/v1/object/public/avatars/santer-live-2026.webp';

  it('ensures zero stale local /avatars/* defaults in DEFAULT_PERSON_AVATARS, VIEWER_PRESETS, and fresh empty store', () => {
    expect(DEFAULT_PERSON_AVATARS).toEqual({});
    for (const preset of VIEWER_PRESETS) {
      expect(isStaleLocalAvatarPath(preset.avatarUrl)).toBe(false);
    }

    const freshStore = resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    expect(freshStore.personAvatarsByKey).toEqual({});
    expect(freshStore.hrMembers).toEqual([]);

    // Before live DB/auth hydration, returns undefined (clean monogram) rather than a stale local photo
    expect(
      resolvePersonAvatarUrl(freshStore, {
        name: 'Fendi Ardha',
        email: 'tanyafendiardha@gmail.com',
      })
    ).toBeUndefined();
  });

  it('rejects stale local avatar paths and always prioritizes live Supabase avatar_url', () => {
    expect(isStaleLocalAvatarPath('/avatars/member-placeholder.jpg')).toBe(true);
    expect(isRealAvatarPhotoUrl('/avatars/member-placeholder.jpg')).toBe(false);
    expect(isRealAvatarPhotoUrl(LIVE_SUPABASE_AVATAR_URL)).toBe(true);

    const legacyPollutedStore = resetWorkspaceStoreForTest({ periodKey: '2026-12' });
    legacyPollutedStore.personAvatarsByKey = {
      'email:staff@santer.workspace': '/avatars/member-placeholder.jpg',
      'name:dewansyah putra': '/avatars/member-placeholder.jpg',
    };

    const liveDbUsers: ViewerProfile[] = [
      {
        id: 'db-staff-1',
        dbUserId: 'db-staff-1',
        label: 'Dewansyah Putra',
        roles: ['Koordinator'],
        role: 'Koordinator',
        name: 'Dewansyah Putra',
        email: 'staff@santer.workspace',
        allowedStudios: ['imajiro'],
        avatarUrl: LIVE_SUPABASE_AVATAR_URL,
      },
    ];

    expect(
      resolvePersonAvatarUrl(
        legacyPollutedStore,
        {
          id: 'db-staff-1',
          email: 'staff@santer.workspace',
          name: 'Dewansyah Putra',
        },
        liveDbUsers
      )
    ).toBe(LIVE_SUPABASE_AVATAR_URL);

    // When live DB user has no uploaded photo yet, return undefined (monogram) and NEVER fall back to /avatars/
    const liveDbNoAvatar: ViewerProfile[] = [
      {
        ...liveDbUsers[0]!,
        avatarUrl: undefined,
      },
    ];
    expect(
      resolvePersonAvatarUrl(
        legacyPollutedStore,
        {
          id: 'db-staff-1',
          email: 'staff@santer.workspace',
          name: 'Dewansyah Putra',
        },
        liveDbNoAvatar
      )
    ).toBeUndefined();
  });

  it('ignores stale local avatar paths in HR lookup maps and Tim Kerja rosters', () => {
    const map = buildHrAvatarLookupMap([
      {
        id: 'db-staff-stale',
        full_name: 'Dewansyah Putra',
        email: 'staff@santer.workspace',
        avatar_url: '/avatars/member-placeholder.jpg',
        is_active: true,
      },
      {
        id: 'db-staff-live',
        full_name: 'Dewansyah Putra',
        email: 'staff@santer.workspace',
        avatar_url: LIVE_SUPABASE_AVATAR_URL,
        is_active: true,
      },
    ]);

    expect(
      resolveHrAvatarUrl(
        { name: 'Dewansyah Putra', email: 'staff@santer.workspace' },
        map
      )
    ).toBe(LIVE_SUPABASE_AVATAR_URL);
    expect(resolveHrAvatarUrlForName('Dewansyah Putra', map)).toBe(
      LIVE_SUPABASE_AVATAR_URL
    );

    const imajiroRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'imajiro',
      members: [
        {
          id: 'db-staff-stale',
          full_name: 'Dewansyah Putra',
          email: 'staff@santer.workspace',
          role_label: 'Koordinator Imajiro',
          tier: 3,
          studio_ids: ['imajiro'],
          avatar_url: '/avatars/member-placeholder.jpg',
          is_active: true,
        },
      ],
      talents: [],
    });
    expect(imajiroRoster[0]?.avatarUrl).toBeNull();
  });
});
