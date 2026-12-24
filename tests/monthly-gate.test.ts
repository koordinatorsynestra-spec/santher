import { describe, expect, it } from 'vitest';
import {
  canFillStudioRenstraManifest,
  evaluateMonthlyGate,
  isManifestFilled,
  isMonthlyGateActiveForPeriod,
  isPathAllowedForCoordinatorGate,
  isRenstraFilled,
  isStudioCoordinator,
  type MonthlyGateManifestRow,
  type MonthlyGateRenstraRow,
} from '@/lib/monthly-gate';

const P = '2027-01';
const STUDIOS = [
  { id: 'synestra', name: 'Synestra', coordinator_name: 'Aqila Nofal Aflakhi', status: 'Aktif' },
  { id: 'imajiro', name: 'Imajiro', coordinator_name: 'Dewansyah Putra', status: 'Aktif' },
  { id: 'clove', name: 'Clove', coordinator_name: 'Ibnu Maulana', status: 'Aktif' },
  { id: 'graviora', name: 'Graviora', coordinator_name: 'Bahar Sukoco', status: 'Aktif' },
];
const U = {
  aqila: { full_name: 'Aqila Nofal Aflakhi', tier: 1, role_label: 'Super Admin', studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'] },
  fendi: { full_name: 'Fendi Ardha', tier: 1, role_label: 'Super Admin', studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'] },
  dewansyah: { full_name: 'Dewansyah Putra', tier: 3, role_label: 'Koordinator', studio_ids: ['imajiro'] },
  ibnu: { full_name: 'Ibnu Maulana', tier: 3, role_label: 'Koordinator', studio_ids: ['clove'] },
  bahar: { full_name: 'Bahar Sukoco', tier: 3, role_label: 'Second Line', studio_ids: ['graviora'] },
  erista: { full_name: 'Erista Setyo Wulansari', tier: 3, role_label: 'Secondline', studio_ids: ['graviora'] },
  anisa: { full_name: 'Anisa Nurhariya Laila', tier: 4, role_label: 'Admin', studio_ids: ['synestra'] },
  oktavia: { full_name: 'Oktavia Ajeng Prawesti', tier: 4, role_label: 'Admin', studio_ids: ['imajiro'] },
  khalyana: { full_name: 'Khalyana Shira', tier: 3, role_label: 'Admin', studio_ids: ['clove'] },
  najma: { full_name: 'Najma', tier: 4, role_label: 'Admin Keuangan', studio_ids: [], finance_studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'] },
};

const renstra = (studio: string): MonthlyGateRenstraRow => ({
  studio_id: studio,
  period_key: P,
  status: 'Active',
  title: `Rencana Strategis ${studio}`,
  target_usd: 3000,
});
const manifest = (studio: string): MonthlyGateManifestRow => ({
  studio_id: studio,
  period_key: P,
  content: 'Bismillah lancar',
  submitted_at: '2027-01-01T02:00:00Z',
});
const filledAll = {
  renstraRows: STUDIOS.map((s) => renstra(s.id)),
  manifestRows: STUDIOS.map((s) => manifest(s.id)),
};
const gate = (user: object, data: { renstraRows: MonthlyGateRenstraRow[]; manifestRows: MonthlyGateManifestRow[] }, periodKey = P) =>
  evaluateMonthlyGate({ periodKey, user: user as never, studios: STUDIOS, ...data });

describe('monthly gate: periode berlaku', () => {
  it('mulai Januari 2027, Desember 2026 tidak terkena', () => {
    expect(isMonthlyGateActiveForPeriod('2026-12')).toBe(false);
    expect(isMonthlyGateActiveForPeriod('2027-01')).toBe(true);
    expect(isMonthlyGateActiveForPeriod('2027-02')).toBe(true);
    expect(gate(U.anisa, { renstraRows: [], manifestRows: [] }, '2026-12').mode).toBe('open');
  });
});

describe('monthly gate: belum diisi', () => {
  const empty = { renstraRows: [], manifestRows: [] };

  it('Super Admin (Synestra Koordinator, Fendi) tetap bisa akses', () => {
    expect(gate(U.aqila, empty).mode).toBe('open');
    expect(gate(U.fendi, empty).mode).toBe('open');
  });

  it('member Synestra diblokir walau Koordinator-nya Super Admin', () => {
    const d = gate(U.anisa, empty);
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') expect(d.pendingStudios.map((s) => s.studioId)).toEqual(['synestra']);
  });

  it('Koordinator studio diarahkan ke Renstra & Manifestasi', () => {
    expect(gate(U.dewansyah, empty).mode).toBe('coordinator');
    expect(gate(U.ibnu, empty).mode).toBe('coordinator');
  });

  it('Graviora: Bahar = Koordinator; Erista (Secondline) diblokir', () => {
    expect(gate(U.bahar, empty).mode).toBe('coordinator');
    expect(gate(U.erista, empty).mode).toBe('blocked');
  });

  it('member biasa (Imajiro, Clove) diblokir', () => {
    expect(gate(U.oktavia, empty).mode).toBe('blocked');
    expect(gate(U.khalyana, empty).mode).toBe('blocked');
  });

  it('Finance (Najma, hanya finance_studio_ids) tetap akses seperti biasa', () => {
    expect(gate(U.najma, empty).mode).toBe('open');
  });

  it('member studio yang juga pegang finance (Tri, Graviora) tetap ikut aturan studio', () => {
    const tri = { full_name: 'Tri Rahmawati', tier: 4, role_label: 'Admin LTK & Finance Graviora', studio_ids: ['graviora'], finance_studio_ids: ['graviora'] };
    expect(gate(tri, empty).mode).toBe('blocked');
  });
});

describe('monthly gate: sebagian / sudah diisi', () => {
  it('Manifestasi saja belum cukup, harus dua-duanya', () => {
    const onlyManifest = { renstraRows: [], manifestRows: [manifest('imajiro')] };
    expect(gate(U.oktavia, onlyManifest).mode).toBe('blocked');
    expect(gate(U.dewansyah, onlyManifest).mode).toBe('coordinator');
  });

  it('setelah Renstra + Manifestasi diisi semua terbuka', () => {
    for (const u of Object.values(U)) expect(gate(u, filledAll).mode).toBe('open');
  });

  it('studio yang sudah lengkap tidak memblokir member studio itu', () => {
    const imajiroDone = { renstraRows: [renstra('imajiro')], manifestRows: [manifest('imajiro')] };
    expect(gate(U.oktavia, imajiroDone).mode).toBe('open');
    expect(gate(U.anisa, imajiroDone).mode).toBe('blocked');
  });
});

describe('monthly gate: definisi "sudah diisi"', () => {
  it('Renstra: baris strategi berisi, atau Board dengan kartu; Board kosong tidak dihitung', () => {
    expect(isRenstraFilled([renstra('clove')], 'clove', P)).toBe(true);
    const emptyBoard = { studio_id: 'clove', period_key: P, status: 'Board', title: '__RENSTRA_BOARD_V1__', action_plan: '{"version":1,"columns":[{"id":"a","cards":[]}]}' };
    const fullBoard = { ...emptyBoard, action_plan: '{"version":1,"columns":[{"id":"a","cards":[{"id":"c1"}]}]}' };
    expect(isRenstraFilled([emptyBoard], 'clove', P)).toBe(false);
    expect(isRenstraFilled([fullBoard], 'clove', P)).toBe(true);
    expect(isRenstraFilled([{ ...renstra('clove'), period_key: '2026-12' }], 'clove', P)).toBe(false);
  });

  it('Manifestasi: harus disubmit dan berisi', () => {
    expect(isManifestFilled([manifest('graviora')], 'graviora', P)).toBe(true);
    expect(isManifestFilled([{ ...manifest('graviora'), content: '   ' }], 'graviora', P)).toBe(false);
    expect(isManifestFilled([{ ...manifest('graviora'), submitted_at: null }], 'graviora', P)).toBe(false);
  });
});

describe('halaman yang boleh dibuka Koordinator', () => {
  it('hanya Renstra & Manifestasi', () => {
    expect(isPathAllowedForCoordinatorGate('/dashboard/ops/renstra')).toBe(true);
    expect(isPathAllowedForCoordinatorGate('/dashboard/ops/manifest')).toBe(true);
    expect(isPathAllowedForCoordinatorGate('/dashboard/manifest')).toBe(true);
    expect(isPathAllowedForCoordinatorGate('/dashboard/ops/daily')).toBe(false);
    expect(isPathAllowedForCoordinatorGate('/dashboard/ops/renstra-x')).toBe(false);
    expect(isPathAllowedForCoordinatorGate('/dashboard')).toBe(false);
  });
});

describe('Graviora: yang boleh mengisi hanya Fendi atau Bahar', () => {
  it('Fendi & Bahar boleh; Erista & Tri tidak; studio lain tidak berubah', () => {
    expect(canFillStudioRenstraManifest(U.fendi, 'graviora')).toBe(true);
    expect(canFillStudioRenstraManifest(U.bahar, 'Graviora')).toBe(true);
    expect(canFillStudioRenstraManifest(U.erista, 'graviora')).toBe(false);
    expect(canFillStudioRenstraManifest({ full_name: 'Tri Rahmawati', tier: 4 }, 'graviora')).toBe(false);
    expect(canFillStudioRenstraManifest(U.khalyana, 'clove')).toBe(true);
    expect(isStudioCoordinator(U.bahar, STUDIOS[3])).toBe(true);
    expect(isStudioCoordinator(U.erista, STUDIOS[3])).toBe(false);
    expect(isStudioCoordinator(U.ibnu, STUDIOS[2])).toBe(true);
    expect(isStudioCoordinator(U.khalyana, STUDIOS[2])).toBe(false);
  });
});
