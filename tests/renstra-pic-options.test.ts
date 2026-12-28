import { describe, expect, it } from 'vitest';
import { buildRenstraPicOptionGroups } from '@/lib/renstra-board-utils';

const members = [
  { name: 'Nadia Putri', group: 'Koordinator' },
  { name: 'Ahmad Fauzi', group: 'Talent Produksi' },
  { name: 'Rina', group: 'Admin' },
  { name: 'ahmad fauzi', group: 'Admin' },
];

describe('buildRenstraPicOptionGroups', () => {
  it('groups HR roster names and drops case-insensitive duplicates', () => {
    const groups = buildRenstraPicOptionGroups({ members, currentPic: 'Ahmad Fauzi' });
    expect(groups.map((g) => g.group)).toEqual(['Koordinator', 'Talent Produksi', 'Admin']);
    const all = groups.flatMap((g) => g.options.map((o) => o.value));
    expect(all).toEqual(['Nadia Putri', 'Ahmad Fauzi', 'Rina']);
  });

  it('adds the studio coordinator first when missing from the roster', () => {
    const groups = buildRenstraPicOptionGroups({
      members: [{ name: 'Rina', group: 'Admin' }],
      coordinatorName: 'Fendi Ardha',
    });
    expect(groups[0]).toEqual({
      group: 'Koordinator',
      options: [{ value: 'Fendi Ardha', label: 'Fendi Ardha' }],
    });
  });

  it('does not duplicate the coordinator or add placeholder names', () => {
    const a = buildRenstraPicOptionGroups({ members, coordinatorName: 'nadia putri' });
    expect(a.flatMap((g) => g.options)).toHaveLength(3);
    const b = buildRenstraPicOptionGroups({ members: [], coordinatorName: '-' });
    expect(b).toEqual([]);
  });

  it('keeps an older free-text PIC that is not in HR so saving does not change it', () => {
    const groups = buildRenstraPicOptionGroups({ members, currentPic: 'Koordinator' });
    const last = groups[groups.length - 1];
    expect(last.group).toBe('PIC saat ini (tidak ada di HR)');
    expect(last.options).toEqual([{ value: 'Koordinator', label: 'Koordinator' }]);
  });
});
