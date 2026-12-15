import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SIGNATURE_PATHS,
  STUDIO_HR_DEFAULTS,
  buildFFExpensesFromPayrollDatabase,
  canAccessPayrollDatabase,
  computeAgeYears,
  computeCareerYears,
  computeMemberTotalIdr,
  computeShuDistribution,
  findMemberMatchingShuAmountIdr,
  getDefaultStudioPayrollDatabase,
  mergePayrollFFGroupsPreservingManualLainnya,
  reconcilePayrollDatabaseWithHr,
  resolveDefaultSignatureUrl,
  resolveSalaryBaseLabel,
  type StudioPayrollDatabase,
} from '@/lib/payroll-database';
import {
  computeFFBottomSummary,
  type StudioEquityItem,
} from '@/lib/workspace-store';

function buildSyntheticSanterPayrollDb(
  studioId: 'synestra' | 'imajiro' | 'clove' | 'graviora' = 'synestra'
): StudioPayrollDatabase {
  return {
    studioId,
    studioName:
      studioId === 'synestra'
        ? 'Synestra'
        : studioId === 'imajiro'
          ? 'Imajiro'
          : studioId === 'clove'
            ? 'Clove'
            : 'Graviora',
    studioNiche: 'Santer Workspace Creative Unit',
    studioAddress: 'Jl. Santer Kreatif No. 10',
    studioCity: 'Magelang',
    koordinatorName: 'Aqila Nofal Aflakhi',
    koordinatorTitle: 'Koordinator Studio',
    koordinatorSignatureUrl: null,
    financePicName: 'Najma',
    financePicTitle: 'PIC Keuangan',
    financePicSignatureUrl: null,
    members: [
      {
        id: 'm-1',
        name: 'Aqila Nofal Aflakhi',
        gender: 'L',
        status: 'Karyawan',
        role: 'Koordinator',
        address: 'Magelang',
        email: 'aqilanaufal45@gmail.com',
        phone: '0811111111',
        bankAccount: '1234567890',
        bankHolder: 'Aqila Nofal Aflakhi',
        joinDate: '2024-01-10',
        birthDate: '2000-05-01',
        baseSalaryIdr: 5_000_000,
        bonusIdr: 500_000,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 500_000,
        allowanceLunchIdr: 300_000,
        allowanceCommIdr: 100_000,
        allowanceTransportIdr: 100_000,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 9_999_999, // MUST be excluded from computeMemberTotalIdr & Tabel 1!
        signatureUrl: null,
        isActive: true,
      },
      {
        id: 'm-2',
        name: 'Dewi Pratama',
        gender: 'P',
        status: 'Magang Kerja',
        role: 'Admin',
        address: 'Magelang',
        email: 'dewi@santer.workspace',
        phone: '0822222222',
        bankAccount: '0987654321',
        bankHolder: 'Dewi Pratama',
        joinDate: '2025-02-01',
        birthDate: '2002-08-12',
        baseSalaryIdr: 2_500_000,
        bonusIdr: 0,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 0,
        signatureUrl: null,
        isActive: true,
      },
      {
        id: 'm-3',
        name: 'Mentor Pendamping',
        gender: 'L',
        status: 'Pendamping',
        role: 'Pendamping / Mentor',
        address: 'Yogyakarta',
        email: 'mentor@santer.workspace',
        phone: '0833333333',
        bankAccount: '1122334455',
        bankHolder: 'Mentor Pendamping',
        joinDate: '2024-06-01',
        birthDate: '1997-03-20',
        baseSalaryIdr: 1_500_000,
        bonusIdr: 0,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 500_000, // Ignored
        signatureUrl: null,
        isActive: true,
      },
      {
        id: 'm-4-zero-pendamping',
        name: 'Mentor Unpaid',
        gender: 'L',
        status: 'Pendamping',
        role: 'Pendamping / Mentor',
        address: 'Yogyakarta',
        email: 'mentor0@santer.workspace',
        phone: '0833333334',
        bankAccount: '1122334456',
        bankHolder: 'Mentor Unpaid',
        joinDate: '2024-06-01',
        birthDate: '1997-03-20',
        baseSalaryIdr: 0,
        bonusIdr: 0,
        commissionIdr: 0,
        overtimeIdr: 0,
        allowanceKosIdr: 0,
        allowanceLunchIdr: 0,
        allowanceCommIdr: 0,
        allowanceTransportIdr: 0,
        allowanceHealthIdr: 0,
        allowanceRiceIdr: 0,
        manualShuIdr: 0,
        signatureUrl: null,
        isActive: true,
      },
    ],
    fixedExpenses: [
      {
        id: 'fe-1',
        category: 'Support System',
        label: 'Listrik & Internet Studio',
        qty: 1,
        unitPriceIdr: 1_500_000,
      },
      {
        id: 'fe-2',
        category: 'Support System',
        label: 'Sewa Tempat Bulanan',
        qty: 1,
        unitPriceIdr: 2_300_000,
      },
      {
        id: 'fe-3',
        category: 'Subscription / Langganan',
        label: 'Adobe Creative Cloud',
        qty: 1,
        unitPriceIdr: 210_000,
      },
    ],
    shuPoolIdr: 5_000_000,
    shuShares: [
      { id: 'shu-1', name: 'Aqila Nofal Aflakhi', percentage: 40, bankAccount: '1234567890' },
      { id: 'shu-2', name: 'Dewi Pratama', percentage: 35, bankAccount: '0987654321' },
      { id: 'shu-3', name: 'Kas Unit Santer', percentage: 25, bankAccount: '5566778899' },
    ],
  };
}

describe('Studio Payroll Database Template Loader & Calculators', () => {
  it('returns clean empty editable templates for all 4 Santer units when DB rows do not exist yet', () => {
    const santerUnits = ['synestra', 'imajiro', 'clove', 'graviora'] as const;

    for (const unitSlug of santerUnits) {
      const db = getDefaultStudioPayrollDatabase(unitSlug);
      expect(db.studioId).toBe(unitSlug);
      expect(db.members).toEqual([]);
      expect(db.fixedExpenses).toEqual([]);
      expect(db.shuShares).toEqual([]);
      expect(db.shuPoolIdr).toBe(0);
    }

    // Alias 'Synestra Studio' resolves cleanly to synestra
    const synAlias = getDefaultStudioPayrollDatabase('Synestra Studio');
    expect(synAlias.studioId).toBe('synestra');
    expect(synAlias.koordinatorName).toBe('Aqila Nofal Aflakhi');
  });

  it('verifies SHU tables sum strictly to 100% and compute exact Pool x % amounts', () => {
    const db = buildSyntheticSanterPayrollDb('synestra');
    const dist = computeShuDistribution(10_000_000, db.shuShares);
    expect(dist.rows.length).toBe(3);
    expect(dist.totalPercentage).toBe(100);
    expect(dist.isExact100).toBe(true);
    for (const row of dist.rows) {
      expect(row.amountIdr).toBe(Math.round(10_000_000 * (row.percentage / 100)));
    }

    // Pool SHU (Rp 5.000.000) exact distribution
    const poolDist = computeShuDistribution(db.shuPoolIdr, db.shuShares);
    expect(poolDist.shuPoolIdr).toBe(5_000_000);
    expect(poolDist.totalPercentage).toBe(100);
    expect(poolDist.totalAmountIdr).toBe(5_000_000);
  });

  it('computes career years, age years, and Uang Saku vs Gaji Pokok labels cleanly', () => {
    const refDate = new Date('2026-11-28T00:00:00Z');
    expect(computeCareerYears('2024-10-19', refDate)).toBe('2');
    expect(computeAgeYears('1998-08-03', refDate)).toBe('28');
    expect(computeCareerYears('', refDate)).toBe('-');
    expect(computeAgeYears('', refDate)).toBe('-');

    expect(resolveSalaryBaseLabel('Magang Kerja')).toBe('Uang Saku');
    expect(resolveSalaryBaseLabel('Magang Sekolah')).toBe('Uang Saku');
    expect(resolveSalaryBaseLabel('Karyawan')).toBe('Gaji Pokok');
    expect(resolveSalaryBaseLabel('Pendamping')).toBe('Gaji Pokok');
  });

  it('builds clean grouped FF expense rows (all isPaid: false) and preserves manual Lainnya rows', () => {
    const synestra = buildSyntheticSanterPayrollDb('synestra');
    const built = buildFFExpensesFromPayrollDatabase(synestra);

    expect(built.rows.length).toBeGreaterThan(0);
    expect(built.rows.every((r) => r.isPaid === false)).toBe(true);
    expect(
      built.groups.every((g) => g.items.every((it) => it.is_paid === false))
    ).toBe(true);

    // SHU pool = 5,000,000 -> SHU rows must be generated with "SHU <name>"
    const shuRows = built.rows.filter((r) => r.category === 'SHU');
    expect(shuRows.length).toBe(3);
    expect(shuRows.every((r) => r.label.startsWith('SHU '))).toBe(true);
    expect(shuRows.reduce((s, r) => s + r.idrAmount, 0)).toBe(5_000_000);

    // Magang Kerja -> labeled 'Uang Saku'
    expect(built.rows.some((r) => r.label === 'Uang Saku')).toBe(true);

    // Pendamping with 0 baseSalaryIdr must be skipped in Pendamping / Mentor rows
    const pendampingRows = built.rows.filter(
      (r) => r.category === 'Pendamping / Mentor'
    );
    expect(pendampingRows).toHaveLength(1);
    expect(pendampingRows.every((r) => r.idrAmount > 0)).toBe(true);

    // Preserves existing manual Lainnya group during merge
    const merged = mergePayrollFFGroupsPreservingManualLainnya(
      [
        {
          id: 'ff-cat-lainnya',
          title: '5. Lainnya',
          isOpen: true,
          items: [
            {
              id: 'manual-row-1',
              name: 'Biaya Event Tambahan',
              amount: 250_000,
              is_paid: true,
              subGroup: 'Manual',
            },
          ],
        },
      ],
      built.groups
    );

    const lastGroup = merged[merged.length - 1];
    expect(lastGroup.title).toContain('Lainnya');
    expect(lastGroup.items[0].name).toBe('Biaya Event Tambahan');
    expect(lastGroup.items[0].amount).toBe(250_000);
  });

  it('strictly denies non-finance Tier 4 Admins (including LTK Invoice-Only Admins) while allowing Tier 1-3 & PIC Keuangan', () => {
    const tier4LtkAdmin = {
      tier: 4,
      studio_ids: ['imajiro'],
      finance_studio_ids: [],
    };
    const tier4FinancePic = {
      tier: 4,
      studio_ids: [],
      finance_studio_ids: ['imajiro', 'clove'],
    };
    const tier3Koordinator = {
      tier: 3,
      studio_ids: ['synestra'],
      finance_studio_ids: [],
    };
    const tier1Super = {
      tier: 1,
      studio_ids: [],
      finance_studio_ids: [],
    };

    expect(canAccessPayrollDatabase(tier4LtkAdmin, 'imajiro')).toBe(false);
    expect(canAccessPayrollDatabase(tier4LtkAdmin, 'clove')).toBe(false);

    expect(canAccessPayrollDatabase(tier4FinancePic, 'imajiro')).toBe(true);
    expect(canAccessPayrollDatabase(tier4FinancePic, 'clove')).toBe(true);
    expect(canAccessPayrollDatabase(tier4FinancePic, 'graviora')).toBe(false);

    expect(canAccessPayrollDatabase(tier3Koordinator, 'Synestra Studio')).toBe(true);
    expect(canAccessPayrollDatabase(tier3Koordinator, 'synestra')).toBe(true);
    expect(canAccessPayrollDatabase(tier3Koordinator, 'clove')).toBe(false);

    expect(canAccessPayrollDatabase(tier1Super, 'graviora')).toBe(true);
  });

  it('returns null by default for resolveDefaultSignatureUrl and resolves SHU matching helper deterministically', () => {
    // Zero legacy static signature files
    expect(DEFAULT_SIGNATURE_PATHS).toEqual([]);
    expect(resolveDefaultSignatureUrl('Aqila Nofal Aflakhi')).toBeNull();
    expect(resolveDefaultSignatureUrl('')).toBeNull();

    // Matching SHU amount helper resolves pool share cleanly (Aqila: 40% of 5,000,000 = 2,000,000)
    const syn = buildSyntheticSanterPayrollDb('synestra');
    const aqila = syn.members.find((m) =>
      m.name.toLowerCase().includes('aqila')
    );
    expect(aqila).toBeDefined();
    expect(findMemberMatchingShuAmountIdr(syn, aqila!)).toBe(2_000_000);
  });

  it('matches live HR Koordinator defaults across all 4 Santer units and reconciles stale DB rows cleanly', () => {
    expect(Object.keys(STUDIO_HR_DEFAULTS)).toEqual([
      'synestra',
      'imajiro',
      'clove',
      'graviora',
    ]);

    const synestra = getDefaultStudioPayrollDatabase('synestra');
    expect(synestra.koordinatorName).toBe('Aqila Nofal Aflakhi');
    const imajiro = getDefaultStudioPayrollDatabase('imajiro');
    expect(imajiro.koordinatorName).toBe('Dewansyah Putra');
    const clove = getDefaultStudioPayrollDatabase('clove');
    expect(clove.koordinatorName).toBe('Ibnu Maulana');
    const graviora = getDefaultStudioPayrollDatabase('graviora');
    expect(graviora.koordinatorName).toBe('Fendi Ardha');

    // Reconcile outdated saved DB row (old Koordinator name + member role) against live HR:
    // updates Koordinator + role, preserves saved salaries & Pendamping rows,
    // and appends missing active HR staff & studio talents with Rp 0 starter salaries.
    const staleSynestra = buildSyntheticSanterPayrollDb('synestra');
    staleSynestra.koordinatorName = 'Koordinator Lama';
    staleSynestra.koordinatorSignatureUrl = null;
    const aqilaBefore = staleSynestra.members.find((m) =>
      m.name.toLowerCase().includes('aqila')
    )!;
    aqilaBefore.role = 'Second Line';
    const savedAqilaSalary = aqilaBefore.baseSalaryIdr;
    expect(savedAqilaSalary).toBeGreaterThan(0);

    const reconciled = reconcilePayrollDatabaseWithHr(
      staleSynestra,
      [
        {
          id: 'u-aqila',
          full_name: 'Aqila Nofal Aflakhi',
          email: 'aqilanaufal45@gmail.com',
          role_label: 'Koordinator',
          tier: 3,
          studio_ids: ['synestra'],
          is_active: true,
        },
        {
          id: 'u-mentor',
          full_name: 'Mentor Pendamping',
          email: 'mentor@santer.workspace',
          role_label: 'Pendamping / Mentor',
          tier: 2,
          studio_ids: ['synestra', 'clove'],
          is_active: true,
        },
        {
          id: 'u-new-admin',
          full_name: 'Budi Santoso',
          email: 'budi@santer.workspace',
          role_label: 'Admin',
          tier: 4,
          studio_ids: ['synestra'],
          is_active: true,
        },
      ],
      [
        {
          id: 't-new-artist',
          full_name: 'Siti Rahma',
          role_label: 'Illustrator',
          is_active: true,
        },
      ],
      [
        {
          id: 'u-najma',
          full_name: 'Najma',
          role_label: 'PIC Keuangan',
          tier: 4,
          finance_studio_ids: ['synestra'],
          is_active: true,
        },
      ]
    );

    expect(reconciled.koordinatorName).toBe('Aqila Nofal Aflakhi');
    expect(reconciled.financePicName).toBe('Najma');

    // Aqila's role updated to Koordinator while saved salary preserved 100%
    const aqilaAfter = reconciled.members.find((m) =>
      m.name.toLowerCase().includes('aqila')
    )!;
    expect(aqilaAfter.role).toBe('Koordinator');
    expect(aqilaAfter.baseSalaryIdr).toBe(savedAqilaSalary);
    expect(aqilaAfter.email).toBe('aqilanaufal45@gmail.com');

    // Pendamping rows preserved intact
    const mentorPendamping = reconciled.members.find((m) =>
      m.name.toLowerCase().includes('mentor pendamping')
    )!;
    expect(mentorPendamping.status).toBe('Pendamping');

    // Missing active HR staff & studio talents appended cleanly with Rp 0 starter salaries
    const addedAdmin = reconciled.members.find((m) => m.name === 'Budi Santoso');
    expect(addedAdmin).toBeDefined();
    expect(addedAdmin?.role).toBe('Admin');
    expect(addedAdmin?.baseSalaryIdr).toBe(0);

    const addedTalent = reconciled.members.find((m) => m.name === 'Siti Rahma');
    expect(addedTalent).toBeDefined();
    expect(addedTalent?.role).toBe('Illustrator');
    expect(addedTalent?.baseSalaryIdr).toBe(0);
  });

  it('computes FF Bottom Summary equations accurately (Estimasi Laba, Transferred, Target Ladder, Total Asset, Total Kas Awal Tabungan, Total Kekayaan, Estimasi Kas Akhir Bulan)', () => {
    const expenseGroups = [
      {
        items: [
          { amount: 12_000_000, is_paid: true },
          { amount: 8_000_000, is_paid: true },
          { amount: 6_000_000, is_paid: false },
        ],
      },
      {
        items: [
          { amount: 2_500_000, is_paid: true },
          { amount: 1_500_000, is_paid: false },
        ],
      },
    ];
    // Total CPM = 30,000,000; Transferred (Paid) = 22,500,000; Unpaid = 7,500,000
    // Total Revenue = 42,000,000 -> Estimasi Laba = +12,000,000
    const equityItems: StudioEquityItem[] = [
      {
        id: 'eq-vgen',
        category: 'market_hold',
        institutionName: 'VGen Payment',
        amountUSD: 500,
        amountIDR: 8_500_000,
        proofImageUrl: null,
        updatedAt: '2026-12-01',
      },
      {
        id: 'eq-paypal',
        category: 'market_hold',
        institutionName: 'PayPal',
        amountUSD: 200,
        amountIDR: 3_400_000,
        proofImageUrl: null,
        updatedAt: '2026-12-01',
      },
      {
        id: 'eq-piutang',
        category: 'receivable',
        institutionName: 'Piutang LTK',
        amountUSD: 0,
        amountIDR: 2_100_000,
        proofImageUrl: null,
        updatedAt: '2026-12-01',
      },
      {
        id: 'eq-bca',
        category: 'bank',
        institutionName: 'Bank BCA',
        amountIDR: 25_000_000,
        proofImageUrl: null,
        updatedAt: '2026-12-01',
      },
      {
        id: 'eq-krom',
        category: 'safety_fund',
        institutionName: 'Krom Bank / Penjagaan Aset',
        amountIDR: 15_000_000,
        proofImageUrl: null,
        updatedAt: '2026-12-01',
      },
    ];

    const summary = computeFFBottomSummary({
      expenseGroups,
      totalRevenueIdr: 42_000_000,
      equityItems,
    });

    // Core FF equations
    expect(summary.totalPengeluaranIdr).toBe(30_000_000);
    expect(summary.totalPendapatanIdr).toBe(42_000_000);
    expect(summary.estimasiLabaIdr).toBe(12_000_000);
    expect(summary.transferredIdr).toBe(22_500_000);
    expect(summary.unpaidPengeluaranIdr).toBe(7_500_000);

    // Notes Koordinator target ladder
    expect(summary.targetMinimalThresholdIdr).toBe(30_000_000);
    expect(summary.targetMinimalGapIdr).toBe(summary.estimasiLabaIdr);
    expect(summary.targetAdminThresholdIdr).toBe(37_500_000);
    expect(summary.targetAdminGapIdr).toBe(4_500_000);
    expect(summary.targetUsahaThresholdIdr).toBe(45_000_000);
    expect(summary.targetUsahaGapIdr).toBe(-3_000_000);

    // Total Kas Studio equations
    expect(summary.labaDitahanItems.map((i) => i.label)).toEqual([
      'VGen Payment',
      'PayPal',
      'Piutang LTK',
    ]);
    expect(summary.labaDitahanItems[0].amountUsd).toBe(500);
    expect(summary.totalAssetIdr).toBe(14_000_000);

    expect(summary.kasTabunganItems.map((i) => i.label)).toEqual([
      'Bank BCA',
      'Krom Bank / Penjagaan Aset',
    ]);
    expect(summary.totalKasAwalTabunganIdr).toBe(40_000_000);

    // Total Kekayaan = Total Asset + Total Kas Awal Tabungan
    expect(summary.totalKekayaanIdr).toBe(
      summary.totalAssetIdr + summary.totalKasAwalTabunganIdr
    );
    expect(summary.totalKekayaanIdr).toBe(54_000_000);

    // Estimasi Kas Akhir Bulan = Total Kekayaan + Estimasi Laba
    expect(summary.estimasiKasAkhirBulanIdr).toBe(
      summary.totalKekayaanIdr + summary.estimasiLabaIdr
    );
    expect(summary.estimasiKasAkhirBulanIdr).toBe(66_000_000);
  });

  it('strictly excludes legacy manualShuIdr from computeMemberTotalIdr and prevents double-counting SHU in FF sync', () => {
    const memberWithLegacyShu = {
      id: 'm-shu-check',
      name: 'Aqila Nofal Aflakhi',
      gender: 'L',
      status: 'Karyawan',
      role: 'Koordinator',
      address: '',
      email: '',
      phone: '',
      bankAccount: '',
      bankHolder: '',
      joinDate: '',
      birthDate: '',
      baseSalaryIdr: 4_000_000,
      bonusIdr: 500_000,
      commissionIdr: 250_000,
      overtimeIdr: 150_000,
      allowanceKosIdr: 500_000,
      allowanceLunchIdr: 300_000,
      allowanceCommIdr: 100_000,
      allowanceTransportIdr: 100_000,
      allowanceHealthIdr: 100_000,
      allowanceRiceIdr: 50_000,
      manualShuIdr: 9_999_999, // MUST be strictly ignored!
      signatureUrl: null,
      isActive: true,
    };

    // Exact sum of the 10 Tabel 1 payroll & allowance columns = 6,050,000 (ignores 9,999,999 manualShuIdr)
    expect(computeMemberTotalIdr(memberWithLegacyShu)).toBe(6_050_000);

    // Synestra fixture has legacy manualShuIdr on Tim Inti + Pendamping rows AND shuPoolIdr = 5,000,000 in Tabel 3
    const synestra = buildSyntheticSanterPayrollDb('synestra');
    const built = buildFFExpensesFromPayrollDatabase(synestra);

    // Categories 1 (Tim Inti) & 2 (Pendamping / Mentor) MUST contain ZERO SHU rows
    const cat1Rows = built.rows.filter((r) => r.category === 'Tim Inti');
    const cat2Rows = built.rows.filter(
      (r) => r.category === 'Pendamping / Mentor'
    );
    expect(cat1Rows.some((r) => r.label.toLowerCase().includes('shu'))).toBe(
      false
    );
    expect(cat2Rows.some((r) => r.label.toLowerCase().includes('shu'))).toBe(
      false
    );

    // Category 3 (SHU) comes 100% strictly from Tabel 3 (Pool 5,000,000 x % = 5,000,000)
    const cat3Rows = built.rows.filter((r) => r.category === 'SHU');
    expect(cat3Rows).toHaveLength(3);
    expect(cat3Rows.reduce((s, r) => s + r.idrAmount, 0)).toBe(5_000_000);

    // Categories 4 (Support System) & 5 (Subscription / Langganan) split cleanly with exact Q x Satuan totals
    const supportRows = built.rows.filter(
      (r) => r.category === 'Support System'
    );
    const subRows = built.rows.filter(
      (r) => r.category === 'Subscription / Langganan'
    );
    // Tabel 2: Support System = 1,500,000 + 2,300,000 = 3,800,000
    expect(supportRows.reduce((s, r) => s + r.idrAmount, 0)).toBe(3_800_000);
    // Tabel 2: Subscription = 210,000
    expect(subRows.reduce((s, r) => s + r.idrAmount, 0)).toBe(210_000);

    // Grand total invariant: sum(groups) === sum(rows) === built.summary.totalIdr (ZERO drift)
    const sumAcrossGroups = built.groups.reduce(
      (gSum, grp) =>
        gSum + grp.items.reduce((iSum, item) => iSum + item.amount, 0),
      0
    );
    expect(sumAcrossGroups).toBe(built.summary.totalIdr);
    expect(built.rows.reduce((s, r) => s + r.idrAmount, 0)).toBe(
      built.summary.totalIdr
    );

    // Merging preserves manual Lainnya + revenue intact, and computeFFBottomSummary agrees 100%
    const manualLainnyaGroup = {
      id: 'ff-cat-lainnya',
      title: '6. Lainnya',
      isOpen: true,
      items: [
        {
          id: 'manual-freelance-1',
          name: 'Freelance Background Batch 4',
          amount: 1_250_000,
          is_paid: false,
          subGroup: 'Manual',
        },
        {
          id: 'manual-bank-1',
          name: 'Admin Bank',
          amount: 50_000,
          is_paid: true,
          subGroup: 'Manual',
        },
      ],
    };
    const mergedGroups = mergePayrollFFGroupsPreservingManualLainnya(
      [manualLainnyaGroup],
      built.groups
    );

    expect(mergedGroups).toHaveLength(6);
    expect(mergedGroups[0].title).toBe('1. Tim Inti');
    expect(mergedGroups[1].title).toBe('2. Pendamping / Mentor');
    expect(mergedGroups[2].title).toBe('3. SHU');
    expect(mergedGroups[3].title).toBe('4. Support System');
    expect(mergedGroups[4].title).toBe('5. Subscription / Langganan');
    expect(mergedGroups[5].title).toBe('6. Lainnya');
    expect(mergedGroups[5].items).toHaveLength(2);

    const expectedTotalWithLainnya = built.summary.totalIdr + 1_300_000;
    const totalRevenueIdr = 65_000_000;
    const ffBottom = computeFFBottomSummary({
      expenseGroups: mergedGroups,
      totalRevenueIdr,
      equityItems: [
        {
          id: 'eq-bank',
          category: 'bank',
          institutionName: 'BCA',
          amountIDR: 20_000_000,
          proofImageUrl: null,
          updatedAt: '2026-12-01',
        },
      ],
    });

    expect(ffBottom.totalPengeluaranIdr).toBe(expectedTotalWithLainnya);
    expect(ffBottom.transferredIdr).toBe(50_000);
    expect(ffBottom.unpaidPengeluaranIdr).toBe(
      expectedTotalWithLainnya - 50_000
    );
    expect(ffBottom.estimasiLabaIdr).toBe(
      totalRevenueIdr - expectedTotalWithLainnya
    );
    expect(ffBottom.totalKekayaanIdr).toBe(20_000_000);
    expect(ffBottom.estimasiKasAkhirBulanIdr).toBe(
      20_000_000 + (totalRevenueIdr - expectedTotalWithLainnya)
    );
  });
});
