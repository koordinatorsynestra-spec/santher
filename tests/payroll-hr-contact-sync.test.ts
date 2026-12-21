import { describe, expect, it } from 'vitest';
import {
  applyHrContactFields,
  extractHrContactFields,
  getDefaultStudioPayrollDatabase,
  mergeHrContactIntoMembers,
  reconcilePayrollDatabaseWithHr,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';

type Member = StudioPayrollDatabase['members'][number];

function baseMember(overrides: Partial<Member>): Member {
  const db = getDefaultStudioPayrollDatabase('graviora');
  return {
    ...(db.members[0] ?? ({} as Member)),
    id: 'm-1',
    name: 'Tri Rahmawati',
    email: 'tri@example.com',
    status: 'Karyawan',
    role: 'Admin',
    phone: '',
    bankAccount: '',
    bankHolder: 'Tri Rahmawati',
    address: '',
    baseSalaryIdr: 1_500_000,
    ...overrides,
  };
}

describe('HR Data Diri -> Database Gaji (WA, rekening, alamat)', () => {
  it('extracts HR aliases (whatsapp/phone, bank_account/bankAccountNumber)', () => {
    expect(
      extractHrContactFields({
        phone: '0812',
        bankAccountNumber: 'BCA 123',
        bank_holder: ' Tri ',
        address: 'Muntilan',
      })
    ).toMatchObject({ phone: '0812', bankAccount: 'BCA 123', bankHolder: 'Tri', address: 'Muntilan' });
    expect(extractHrContactFields({ whatsapp: '62812', phone: '0812' }).phone).toBe('62812');
    expect(extractHrContactFields(null)).toEqual({
      phone: '',
      bankAccount: '',
      bankHolder: '',
      address: '',
      gender: '',
      joinDate: '',
      birthDate: '',
      status: '',
    });
  });

  it('fills empty payroll fields and replaces outdated ones with HR values', () => {
    const out = applyHrContactFields(
      baseMember({ phone: '', bankAccount: 'lama 999', address: 'alamat lama' }),
      { phone: '0819 0150 3422', bank_account: '104 050 5853', address: 'Somoketro Salam Magelang' }
    );
    expect(out.phone).toBe('0819 0150 3422');
    expect(out.bankAccount).toBe('104 050 5853');
    expect(out.address).toBe('Somoketro Salam Magelang');
    expect(out.baseSalaryIdr).toBe(1_500_000);
  });

  it('never clears payroll values when HR is empty', () => {
    const out = applyHrContactFields(
      baseMember({ phone: '0812', bankAccount: 'BRI 1', address: 'Magelang' }),
      { phone: '', bank_account: '', address: '' }
    );
    expect(out.phone).toBe('0812');
    expect(out.bankAccount).toBe('BRI 1');
    expect(out.address).toBe('Magelang');
  });

  it('uses HR bank holder full name, but keeps payroll holder when only letter case differs', () => {
    expect(
      applyHrContactFields(baseMember({ bankHolder: 'Ibnu Maulana' }), {
        bank_holder: 'Ibnu Maulana Ramadhan',
      }).bankHolder
    ).toBe('Ibnu Maulana Ramadhan');
    expect(
      applyHrContactFields(baseMember({ bankHolder: 'Ahmad Fauzi Ramadhan' }), {
        bank_holder: 'Ahmad fauzi Ramadhan',
      }).bankHolder
    ).toBe('Ahmad Fauzi Ramadhan');
  });

  it('reconcile syncs matched HR users and talents, including appended rows', () => {
    const db = getDefaultStudioPayrollDatabase('graviora');
    db.members = [baseMember({})];
    const out = reconcilePayrollDatabaseWithHr(
      db,
      [
        {
          id: 'u-tri',
          full_name: 'Tri Rahmawati',
          email: 'tri@example.com',
          role_label: 'Admin',
          tier: 4,
          studio_ids: ['graviora'],
          is_active: true,
          hr_meta: { whatsapp: '0819', bank_account: '104', address: 'Salam' },
        },
      ],
      [
        {
          id: 't-kyara',
          full_name: 'Kyara',
          role_label: 'Illustrator',
          is_active: true,
          hr_meta: { phone: '0877', bank_account: '105', bank_holder: 'Kyara A', address: 'Santren' },
        },
      ]
    );
    const tri = out.members.find((m) => m.name === 'Tri Rahmawati')!;
    expect([tri.phone, tri.bankAccount, tri.address]).toEqual(['0819', '104', 'Salam']);
    const kyara = out.members.find((m) => m.name === 'Kyara')!;
    expect([kyara.phone, kyara.bankAccount, kyara.bankHolder, kyara.address]).toEqual([
      '0877',
      '105',
      'Kyara A',
      'Santren',
    ]);
  });
});

describe('tombol Singkronkan: mergeHrContactIntoMembers', () => {
  it('copies only contact & bank fields, keeps salaries and unsaved edits', () => {
    const current = [
      baseMember({ id: 'm-1', baseSalaryIdr: 2_222_000, role: 'Edit Belum Disimpan' }),
      baseMember({ id: 'm-2', name: 'Kyara', email: '', phone: '0800', address: 'Lama' }),
    ];
    const fresh = [
      baseMember({ id: 'm-1', phone: '0819', bankAccount: '104', bankHolder: 'Tri R', address: 'Salam', baseSalaryIdr: 1 }),
      baseMember({ id: 'm-2', name: 'Kyara', email: '', phone: '', address: 'Santren' }),
    ];
    const { members, changedCount } = mergeHrContactIntoMembers(current, fresh);
    expect(changedCount).toBe(2);
    expect(members[0]).toMatchObject({
      phone: '0819',
      bankAccount: '104',
      bankHolder: 'Tri R',
      address: 'Salam',
      baseSalaryIdr: 2_222_000,
      role: 'Edit Belum Disimpan',
    });
    // empty fresh value never clears
    expect(members[1].phone).toBe('0800');
    expect(members[1].address).toBe('Santren');
  });

  it('reports zero changes when already in sync, and skips unmatched rows', () => {
    const current = [baseMember({ id: 'm-1', phone: '0819' }), baseMember({ id: 'm-x', name: 'Orang Lain', email: 'x@y' })];
    const fresh = [baseMember({ id: 'm-1', phone: '0819' })];
    const res = mergeHrContactIntoMembers(current, fresh);
    expect(res.changedCount).toBe(0);
    expect(res.members[1]).toBe(current[1]);
  });
});

describe('sinkron kolom HR tambahan: L/P, tanggal masuk, tanggal lahir, status', () => {
  it('normalizes and applies gender, dates and status from HR', () => {
    const out = applyHrContactFields(
      baseMember({ gender: '', joinDate: '', birthDate: '', status: 'Karyawan' }),
      {
        gender: 'Perempuan',
        join_date: '2025-07-01',
        birth_date: '2000-04-30',
        employment_status: 'magang kerja',
      }
    );
    expect(out).toMatchObject({
      gender: 'P',
      joinDate: '2025-07-01',
      birthDate: '2000-04-30',
      status: 'Magang Kerja',
    });
    expect(applyHrContactFields(baseMember({ gender: '' }), { gender: 'L' }).gender).toBe('L');
  });

  it('ignores future birth dates, invalid dates and unknown status/gender', () => {
    const out = applyHrContactFields(
      baseMember({ gender: 'L', joinDate: '2024-01-01', birthDate: '1999-01-01', status: 'Karyawan' }),
      { gender: 'x', joinDate: '01/02/2024', birth_date: '2999-01-25', employment_status: 'Freelance' }
    );
    expect(out).toMatchObject({
      gender: 'L',
      joinDate: '2024-01-01',
      birthDate: '1999-01-01',
      status: 'Karyawan',
    });
  });

  it('never overwrites a Pendamping row status with the HR status', () => {
    const out = applyHrContactFields(baseMember({ status: 'Pendamping' }), {
      employment_status: 'Karyawan',
      gender: 'P',
    });
    expect(out.status).toBe('Pendamping');
    expect(out.gender).toBe('P');
    const merged = mergeHrContactIntoMembers(
      [baseMember({ id: 'm-1', status: 'Pendamping' })],
      [baseMember({ id: 'm-1', status: 'Karyawan' })]
    );
    expect(merged.members[0].status).toBe('Pendamping');
  });

  it('Singkronkan merge also copies gender, dates and status', () => {
    const { members, changedCount } = mergeHrContactIntoMembers(
      [baseMember({ id: 'm-1', gender: '', joinDate: '', birthDate: '', status: 'Karyawan' })],
      [baseMember({ id: 'm-1', gender: 'P', joinDate: '2025-07-01', birthDate: '2000-04-30', status: 'Magang Sekolah' })]
    );
    expect(changedCount).toBe(1);
    expect(members[0]).toMatchObject({
      gender: 'P',
      joinDate: '2025-07-01',
      birthDate: '2000-04-30',
      status: 'Magang Sekolah',
    });
  });
});
