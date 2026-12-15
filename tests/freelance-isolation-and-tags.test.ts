import { describe, expect, it } from 'vitest';
import {
  addFocusTagToPalette,
  DEFAULT_ILLUSTRATION_FOCUS_TAGS,
  DEFAULT_MUSIC_FOCUS_TAGS,
  filterFreelancersForStudioAccount,
  filterFreelancersForVisibleAccounts,
  groupFreelancersByVisibleAccounts,
  removeFocusTagFromPalette,
  resolveStudioFocusTagPalette,
  type ScopedFreelancerLike,
} from '@/lib/freelance-utils';

describe('FIX 1: Strict (studio_id, account_id) Freelancer Isolation & Zero Dummy Leakage', () => {
  const sampleFreelancers: ScopedFreelancerLike[] = [
    {
      id: 'fl-alpha-1',
      studio_id: 'synestra',
      account_id: 'acc-alpha',
      name: 'Nadia Art',
      category: 'Luar (Personal)',
      whatsapp_url: 'https://wa.me/628111111111',
      products: ['Character Sheet'],
      focus_tags: ['Sketch', 'Line Art'],
      rating: 5,
    },
    {
      id: 'fl-beta-1',
      studio_id: 'synestra',
      account_id: 'acc-beta',
      name: 'Sora Draw',
      category: 'Dalam (Studio)',
      whatsapp_url: 'https://wa.me/628222222222',
      products: ['Chibi Emote'],
      focus_tags: ['Base Color'],
      rating: 4,
    },
    {
      id: 'fl-clove-1',
      studio_id: 'clove',
      account_id: 'clove-vgen',
      name: 'Raka Sound',
      category: 'Luar (Personal)',
      whatsapp_url: 'https://wa.me/628333333333',
      products: ['BGM Loop', 'Vocal Mix'],
      focus_tags: ['Mixing', 'Mastering', 'Acoustic Guitar'],
      rating: 5,
    },
  ];

  it('guarantees freelancers under (synestra, acc-alpha) NEVER appear under (synestra, acc-beta), (clove, ...), or (imajiro, ...)', () => {
    const alphaRows = filterFreelancersForStudioAccount(
      sampleFreelancers,
      'synestra',
      'acc-alpha'
    );
    expect(alphaRows.map((f) => f.id)).toEqual(['fl-alpha-1']);

    const betaRows = filterFreelancersForStudioAccount(
      sampleFreelancers,
      'synestra',
      'acc-beta'
    );
    expect(betaRows.map((f) => f.id)).toEqual(['fl-beta-1']);
    expect(betaRows.some((f) => f.account_id === 'acc-alpha')).toBe(false);

    const cloveRows = filterFreelancersForVisibleAccounts(
      sampleFreelancers,
      'clove',
      ['clove-vgen', 'acc-alpha']
    );
    expect(cloveRows.map((f) => f.id)).toEqual(['fl-clove-1']);

    const imajiroGrouped = groupFreelancersByVisibleAccounts(
      [{ id: 'imajiro-main', name: 'Imajiro Shop', platform: 'VGen' }],
      'imajiro',
      sampleFreelancers
    );
    expect(imajiroGrouped).toHaveLength(1);
    expect(imajiroGrouped[0].freelancers).toEqual([]);
  });

  it('normalizes Synestra display name and slug consistently without leaking across accounts', () => {
    const grouped = groupFreelancersByVisibleAccounts(
      [
        { id: 'acc-alpha', name: 'Synestra Alpha', platform: 'VGen' },
        { id: 'acc-beta', name: 'Synestra Beta', platform: 'VGen' },
      ],
      'Synestra',
      sampleFreelancers
    );
    expect(grouped[0].freelancers.map((f) => f.name)).toEqual(['Nadia Art']);
    expect(grouped[1].freelancers.map((f) => f.name)).toEqual(['Sora Draw']);
  });
});

describe('FIX 2: Dynamic Per-Studio Niche & Custom Focus Tags (Zero 7-Tag Cap)', () => {
  it('provides Music starter tags when studio niche is Music and Illustration starter tags by default when custom_focus_tags is empty', () => {
    expect(resolveStudioFocusTagPalette('clove', [], 'Music Production')).toEqual([
      ...DEFAULT_MUSIC_FOCUS_TAGS,
    ]);
    expect(resolveStudioFocusTagPalette('imajiro', [])).toEqual([
      ...DEFAULT_ILLUSTRATION_FOCUS_TAGS,
    ]);
  });

  it('allows freely adding and removing custom tags (e.g., Mixing, Mastering, Acoustic Guitar) beyond the 7 illustration tags', () => {
    let palette = resolveStudioFocusTagPalette('clove', [], 'Music');

    const addedGuitar = addFocusTagToPalette(palette, 'Acoustic Guitar');
    expect(addedGuitar.addedTag).toBe('Acoustic Guitar');
    palette = addedGuitar.tags;
    expect(palette).toContain('Mixing');
    expect(palette).toContain('Mastering');
    expect(palette).toContain('Acoustic Guitar');

    const duplicateTry = addFocusTagToPalette(palette, 'acoustic guitar');
    expect(duplicateTry.tags).toHaveLength(palette.length);

    let illusPalette = resolveStudioFocusTagPalette('imajiro', []);
    illusPalette = addFocusTagToPalette(illusPalette, '3D Modeling').tags;
    illusPalette = addFocusTagToPalette(illusPalette, 'Motion Graphics').tags;
    expect(illusPalette).toHaveLength(9);
    expect(illusPalette).toContain('3D Modeling');
    expect(illusPalette).toContain('Motion Graphics');

    palette = removeFocusTagFromPalette(palette, 'SFX');
    palette = removeFocusTagFromPalette(palette, 'acoustic guitar');
    expect(palette).not.toContain('SFX');
    expect(palette).not.toContain('Acoustic Guitar');
    expect(palette).toContain('Mixing');
    expect(palette).toContain('Mastering');

    expect(resolveStudioFocusTagPalette('imajiro', ['Mixing', 'Mastering', 'Acoustic Guitar'])).toEqual([
      'Mixing',
      'Mastering',
      'Acoustic Guitar',
    ]);
  });
});
