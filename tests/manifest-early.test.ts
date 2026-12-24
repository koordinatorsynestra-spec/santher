import { describe, expect, it } from 'vitest';
import {
  buildEarlyManifestKey,
  earlyManifestStoreToRows,
  parseEarlyManifestStore,
} from '@/lib/manifest-early';
import { evaluateMonthlyGate, isManifestFilled } from '@/lib/monthly-gate';

describe('Manifestasi diisi lebih awal', () => {
  const raw = {
    entries: {
      imajiro: { content: 'Bismillah Januari', submitted_by: 'u1', submitted_at: '2026-12-26T03:00:00Z' },
      clove: { content: '   ', submitted_by: 'u2', submitted_at: '2026-12-26T03:00:00Z' },
      bad: 'x',
    },
  };

  it('key & parsing: entri kosong / rusak dibuang', () => {
    expect(buildEarlyManifestKey('2027-01')).toBe('manifest_early:2027-01');
    const store = parseEarlyManifestStore(raw);
    expect(Object.keys(store)).toEqual(['imajiro']);
    expect(parseEarlyManifestStore(null)).toEqual({});
  });

  it('dihitung sebagai Manifestasi terisi oleh gerbang bulanan', () => {
    const rows = earlyManifestStoreToRows(parseEarlyManifestStore(raw), '2027-01');
    expect(isManifestFilled(rows, 'imajiro', '2027-01')).toBe(true);
    expect(isManifestFilled(rows, 'clove', '2027-01')).toBe(false);
    const d = evaluateMonthlyGate({
      periodKey: '2027-01',
      user: { full_name: 'Oktavia Ajeng Prawesti', tier: 4, studio_ids: ['imajiro'] },
      studios: [{ id: 'imajiro', name: 'Imajiro', coordinator_name: 'Dewansyah Putra', status: 'Aktif' }],
      renstraRows: [{ studio_id: 'imajiro', period_key: '2027-01', status: 'Active', title: 'Renstra Januari' }],
      manifestRows: rows,
    });
    expect(d.mode).toBe('open');
  });
});
