import { describe, expect, it } from 'vitest';
import {
  getDefaultStudioPayrollDatabase,
  reconcilePayrollDatabaseWithHr,
  resolveAdminStudioCoordinatorName,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';

/**
 * Regression: Synestra payroll / slip gaji showed "Ahmad Fauzi Ramadhan" as
 * Koordinator Studio although Administrasi Studio (`studios.coordinator_name`)
 * says "Aqila Nofal Aflakhi". Aqila is Tier 1 Super Admin, so HR-only logic
 * fell back to the first Tier 3 studio user (Ahmad, Project Manager).
 */
const synestraHrUsers = [
  {
    id: 'u-aqila',
    full_name: 'Aqila Nofal Aflakhi',
    email: 'aqilanaufal45@gmail.com',
    role_label: 'Super Admin',
    tier: 1,
    studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
    is_active: true,
  },
  {
    id: 'u-fauzi',
    full_name: 'Ahmad Fauzi Ramadhan',
    email: 'ahmadfauzi@example.com',
    role_label: 'Project Manager',
    tier: 3,
    studio_ids: ['synestra'],
    is_active: true,
  },
];

function synestraDbWithFauziAsKoordinator(): StudioPayrollDatabase {
  const db = getDefaultStudioPayrollDatabase('synestra');
  db.koordinatorName = 'Ahmad Fauzi Ramadhan';
  db.koordinatorSignatureUrl = null;
  db.members = [
    {
      ...(db.members[0] ?? ({} as StudioPayrollDatabase['members'][number])),
      id: 'm-aqila',
      name: 'Aqila Nofal Aflakhi',
      email: 'aqilanaufal45@gmail.com',
      role: 'Super Admin',
      status: 'Karyawan',
      baseSalaryIdr: 1_000_000,
    },
    {
      ...(db.members[0] ?? ({} as StudioPayrollDatabase['members'][number])),
      id: 'm-fauzi',
      name: 'Ahmad Fauzi Ramadhan',
      email: 'ahmadfauzi@example.com',
      role: 'Koordinator',
      status: 'Karyawan',
      baseSalaryIdr: 2_000_000,
    },
  ];
  return db;
}

describe('payroll Koordinator follows Administrasi Studio (studios.coordinator_name)', () => {
  it('without a studio coordinator, keeps the old HR fallback (Tier 3 user)', () => {
    const out = reconcilePayrollDatabaseWithHr(
      synestraDbWithFauziAsKoordinator(),
      synestraHrUsers
    );
    expect(out.koordinatorName).toBe('Ahmad Fauzi Ramadhan');
  });

  it('uses Aqila when Administrasi Studio names her, and Ahmad reverts to his HR role', () => {
    const out = reconcilePayrollDatabaseWithHr(
      synestraDbWithFauziAsKoordinator(),
      synestraHrUsers,
      [],
      [],
      'Aqila Nofal Aflakhi'
    );
    expect(out.koordinatorName).toBe('Aqila Nofal Aflakhi');
    const aqila = out.members.find((m) => m.id === 'm-aqila')!;
    const fauzi = out.members.find((m) => m.id === 'm-fauzi')!;
    expect(aqila.role).toBe('Koordinator');
    expect(fauzi.role).toBe('Project Manager');
    // Salaries are preserved
    expect(aqila.baseSalaryIdr).toBe(1_000_000);
    expect(fauzi.baseSalaryIdr).toBe(2_000_000);
  });

  it('uses the Administrasi Studio name even when no HR user matches it', () => {
    const out = reconcilePayrollDatabaseWithHr(
      synestraDbWithFauziAsKoordinator(),
      synestraHrUsers,
      [],
      [],
      'Koordinator Baru'
    );
    expect(out.koordinatorName).toBe('Koordinator Baru');
  });

  it('ignores Graviora legacy "Bahar Sukoco" and blank values', () => {
    expect(resolveAdminStudioCoordinatorName('graviora', 'Bahar Sukoco')).toBe('');
    expect(resolveAdminStudioCoordinatorName('graviora', ' bahar ')).toBe('');
    expect(resolveAdminStudioCoordinatorName('synestra', '  ')).toBe('');
    expect(resolveAdminStudioCoordinatorName('synestra', '-')).toBe('');
    expect(resolveAdminStudioCoordinatorName('clove', ' Ibnu  Maulana ')).toBe(
      'Ibnu Maulana'
    );
    expect(resolveAdminStudioCoordinatorName('synestra', 'Bahar Sukoco')).toBe(
      'Bahar Sukoco'
    );
  });
});

describe('payroll Koordinator signature falls back to the Koordinator member signature', () => {
  it('fills koordinatorSignatureUrl from Aqila member row when empty', () => {
    const db = synestraDbWithFauziAsKoordinator();
    db.members[0].signatureUrl = 'data:image/png;base64,AQILA';
    db.members[1].signatureUrl = 'data:image/png;base64,FAUZI';
    const out = reconcilePayrollDatabaseWithHr(
      db,
      synestraHrUsers,
      [],
      [],
      'Aqila Nofal Aflakhi'
    );
    expect(out.koordinatorSignatureUrl).toBe('data:image/png;base64,AQILA');
  });

  it('keeps an existing Koordinator signature for the same Koordinator', () => {
    const db = synestraDbWithFauziAsKoordinator();
    db.koordinatorName = 'Aqila Nofal Aflakhi';
    db.koordinatorSignatureUrl = 'data:image/png;base64,CUSTOM';
    db.members[0].signatureUrl = 'data:image/png;base64,AQILA';
    const out = reconcilePayrollDatabaseWithHr(
      db,
      synestraHrUsers,
      [],
      [],
      'Aqila Nofal Aflakhi'
    );
    expect(out.koordinatorSignatureUrl).toBe('data:image/png;base64,CUSTOM');
  });

  it('never uses another person signature as Koordinator signature', () => {
    const db = synestraDbWithFauziAsKoordinator();
    db.members[0].signatureUrl = '';
    db.members[1].signatureUrl = 'data:image/png;base64,FAUZI';
    const out = reconcilePayrollDatabaseWithHr(
      db,
      synestraHrUsers,
      [],
      [],
      'Aqila Nofal Aflakhi'
    );
    expect(out.koordinatorSignatureUrl).not.toBe('data:image/png;base64,FAUZI');
  });
});
