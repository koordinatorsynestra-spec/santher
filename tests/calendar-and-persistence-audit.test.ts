import { describe, expect, it } from 'vitest';
import {
  buildHouseholdStateSettingsKey,
  buildInventorySettingsKey,
  buildPaymentCalendarSettingsKey,
  buildRndSettingsKey,
  canAccessHouseholdUnit,
  canAccessInventoryStudio,
  canAccessPaymentCalendarStudio,
  canAccessRndStudio,
  canEditSopDocs,
  canReadManifestStudio,
  canWriteManifestStudio,
  canWriteToPeriodStatus,
  dedupeServerRowsByKey,
  isServerSafeUuid,
  isValidCalendarPeriodKey,
  normalizeAppSettingsStudioId,
  parseInventoryPayload,
  parsePaymentCalendarPayload,
  resolveServerSafeDbRowUuid,
  sanitizeInventoryItems,
  sanitizePaymentCalendarItems,
  sanitizeRndWorkspaceState,
  sanitizeServerSafeUrl,
  sanitizeSopBlocks,
  SOP_DOCS_SETTINGS_KEY,
  type ApiCallerProfile,
  type ScheduledPaymentItem,
} from '@/lib/persistence-audit-utils';

function makeCaller(overrides: Partial<ApiCallerProfile> = {}): ApiCallerProfile {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    tier: 4,
    is_active: true,
    studio_ids: [],
    finance_studio_ids: [],
    household_access: [],
    ...overrides,
  };
}

describe('Kalender Pembayaran & Persistence Audit — Key Normalization', () => {
  it('normalizes Santer unit slugs and display names consistently', () => {
    expect(normalizeAppSettingsStudioId('synestra')).toBe('synestra');
    expect(normalizeAppSettingsStudioId('Synestra')).toBe('synestra');
    expect(normalizeAppSettingsStudioId('Synestra Studio')).toBe('synestra');
    expect(normalizeAppSettingsStudioId('IMAJIRO')).toBe('imajiro');

    expect(normalizeAppSettingsStudioId('clove')).toBe('clove');
    expect(normalizeAppSettingsStudioId('Clove')).toBe('clove');
    expect(normalizeAppSettingsStudioId('Clove Studio')).toBe('clove');

    expect(normalizeAppSettingsStudioId('Graviora')).toBe('graviora');
    expect(normalizeAppSettingsStudioId('Project Graviora')).toBe('graviora');
    expect(normalizeAppSettingsStudioId('')).toBe('');
  });

  it('builds canonical app_settings keys across aliases so saves and reloads always hit the same row', () => {
    expect(buildPaymentCalendarSettingsKey('2026-11', 'Synestra Studio')).toBe(
      'payment_calendar:2026-11:synestra'
    );
    expect(buildPaymentCalendarSettingsKey('2026-11', 'synestra')).toBe(
      'payment_calendar:2026-11:synestra'
    );
    expect(buildPaymentCalendarSettingsKey('2026-12', 'Clove Studio')).toBe(
      'payment_calendar:2026-12:clove'
    );

    expect(buildInventorySettingsKey('Synestra Studio')).toBe(
      'studio_inventory:synestra'
    );
    expect(buildRndSettingsKey('Clove Studio')).toBe(
      'rnd_workspace:clove'
    );
    expect(buildHouseholdStateSettingsKey('2026-11', 'santer')).toBe(
      'household_state:2026-11:santer'
    );
    expect(SOP_DOCS_SETTINGS_KEY).toBe('sop_docs_global');
  });

  it('validates YYYY-MM period keys strictly', () => {
    expect(isValidCalendarPeriodKey('2026-01')).toBe(true);
    expect(isValidCalendarPeriodKey('2026-12')).toBe(true);
    expect(isValidCalendarPeriodKey('2026-00')).toBe(false);
    expect(isValidCalendarPeriodKey('2026-13')).toBe(false);
    expect(isValidCalendarPeriodKey('2026-11-01')).toBe(false);
    expect(isValidCalendarPeriodKey('November 2026')).toBe(false);
  });
});

describe('Kalender Pembayaran & Persistence Audit — 4-Tier + PIC Keuangan RBAC & Period Lock', () => {
  it('enforces Payment Calendar RBAC for Tier 1, Tier 2/3, PIC Keuangan, and Tier 4 non-finance', () => {
    const tier1 = makeCaller({ tier: 1 });
    const tier2Mgmt = makeCaller({
      tier: 2,
      studio_ids: ['imajiro', 'clove'],
    });
    const tier3Coord = makeCaller({
      tier: 3,
      studio_ids: ['synestra'],
    });
    // PIC Keuangan with dual-role finance_studio_ids
    const tier4PicFinance = makeCaller({
      tier: 4,
      studio_ids: ['clove'],
      finance_studio_ids: ['synestra', 'imajiro'],
    });
    const tier4NonFinance = makeCaller({
      tier: 4,
      studio_ids: ['clove'],
      finance_studio_ids: [],
    });
    const inactiveUser = makeCaller({ tier: 1, is_active: false });

    expect(canAccessPaymentCalendarStudio(tier1, 'graviora')).toBe(true);
    expect(canAccessPaymentCalendarStudio(inactiveUser, 'graviora')).toBe(false);

    // Tier 2 & 3 allowed on their own studios
    expect(canAccessPaymentCalendarStudio(tier2Mgmt, 'clove')).toBe(true);
    expect(canAccessPaymentCalendarStudio(tier2Mgmt, 'synestra')).toBe(false);
    expect(canAccessPaymentCalendarStudio(tier3Coord, 'synestra')).toBe(true);
    expect(canAccessPaymentCalendarStudio(tier3Coord, 'imajiro')).toBe(false);

    // Tier 4 PIC Keuangan allowed ONLY on finance_studio_ids
    expect(canAccessPaymentCalendarStudio(tier4PicFinance, 'synestra')).toBe(true);
    expect(canAccessPaymentCalendarStudio(tier4PicFinance, 'imajiro')).toBe(true);
    expect(canAccessPaymentCalendarStudio(tier4PicFinance, 'clove')).toBe(false);
    expect(canAccessPaymentCalendarStudio(tier4PicFinance, 'graviora')).toBe(false);

    // Tier 4 non-finance strictly denied everywhere
    expect(canAccessPaymentCalendarStudio(tier4NonFinance, 'clove')).toBe(false);
    expect(canAccessPaymentCalendarStudio(tier4NonFinance, 'synestra')).toBe(false);
  });

  it('enforces LOCKED period write protection (rejects non-Tier-1, allows Tier 1)', () => {
    expect(canWriteToPeriodStatus(1, 'LOCKED')).toBe(true);
    expect(canWriteToPeriodStatus(2, 'LOCKED')).toBe(false);
    expect(canWriteToPeriodStatus(3, 'LOCKED')).toBe(false);
    expect(canWriteToPeriodStatus(4, 'LOCKED')).toBe(false);

    expect(canWriteToPeriodStatus(2, 'OPEN')).toBe(true);
    expect(canWriteToPeriodStatus(3, 'OPEN')).toBe(true);
    expect(canWriteToPeriodStatus(4, 'OPEN')).toBe(true);
    expect(canWriteToPeriodStatus(4, null)).toBe(true);
  });

  it('enforces RBAC for Studio Inventory, R&D, SOP, Manifest, and Rumah Tangga', () => {
    const tier1 = makeCaller({ tier: 1 });
    const tier3Santer = makeCaller({
      tier: 3,
      studio_ids: ['synestra'],
      household_access: ['santer'],
    });
    const tier4Admin = makeCaller({
      tier: 4,
      studio_ids: ['imajiro'],
      finance_studio_ids: ['imajiro', 'clove'],
      household_access: [],
    });

    // Inventory: Tier 3 with household_access ['santer'] can access Santer units; Tier 4 without household_access is denied
    expect(canAccessInventoryStudio(tier4Admin, 'imajiro')).toBe(false);
    expect(canAccessInventoryStudio(tier4Admin, 'clove')).toBe(false);
    expect(canAccessInventoryStudio(tier3Santer, 'imajiro')).toBe(true);
    expect(canAccessInventoryStudio(tier3Santer, 'clove')).toBe(true);

    // R&D: Tier 1-3 scoped, Tier 4 denied
    expect(canAccessRndStudio(tier1, 'clove')).toBe(true);
    expect(canAccessRndStudio(tier3Santer, 'synestra')).toBe(true);
    expect(canAccessRndStudio(tier3Santer, 'clove')).toBe(false);
    expect(canAccessRndStudio(tier4Admin, 'imajiro')).toBe(false);

    // SOP: Tier 1-3 can edit, Tier 4 read-only
    expect(canEditSopDocs(tier1)).toBe(true);
    expect(canEditSopDocs(tier3Santer)).toBe(true);
    expect(canEditSopDocs(tier4Admin)).toBe(false);

    // Manifest: Tier 4 can read own studio, cannot write
    expect(canReadManifestStudio(tier4Admin, 'imajiro')).toBe(true);
    expect(canReadManifestStudio(tier4Admin, 'clove')).toBe(false);
    expect(canWriteManifestStudio(tier4Admin, 'imajiro')).toBe(false);
    expect(canWriteManifestStudio(tier3Santer, 'synestra')).toBe(true);

    // Rumah Tangga: household_access enforced ('santer' only)
    expect(canAccessHouseholdUnit(tier1, 'santer')).toBe(true);
    expect(canAccessHouseholdUnit(tier3Santer, 'santer')).toBe(true);
    expect(canAccessHouseholdUnit(tier4Admin, 'santer')).toBe(false);
  });
});

describe('Kalender Pembayaran & Persistence Audit — Save -> Reload Round-Trip Serialization', () => {
  it('round-trips Payment Calendar items (add, inline edit, paid toggle, delete, dedupe, sorting)', () => {
    const initialInput: ScheduledPaymentItem[] = [
      {
        id: 'pay-2',
        date: '2026-11-25',
        title: 'Gaji Tetap & Tunjangan Tim',
        category: 'Operasional',
        amount: 12500000,
        status: 'Pending',
      },
      {
        id: 'pay-1',
        date: '2026-11-05',
        title: 'Retainer Key Animator',
        category: 'Freelance',
        amount: 3500000,
        status: 'Paid',
      },
    ];

    const sanitized = sanitizePaymentCalendarItems(initialInput, '2026-11');
    const persistedJsonb = JSON.parse(
      JSON.stringify({
        items: sanitized,
        updatedAt: '2026-11-15T10:30:00.000Z',
        updatedBy: 'Najma (PIC Keuangan)',
      })
    );

    const reloaded = parsePaymentCalendarPayload(persistedJsonb, '2026-11');
    expect(reloaded.updatedBy).toBe('Najma (PIC Keuangan)');
    expect(reloaded.updatedAt).toBe('2026-11-15T10:30:00.000Z');
    expect(reloaded.items).toHaveLength(2);
    // Sorted chronologically by date
    expect(reloaded.items[0]).toEqual({
      id: 'pay-1',
      date: '2026-11-05',
      title: 'Retainer Key Animator',
      category: 'Freelance',
      amount: 3500000,
      status: 'Paid',
    });
    expect(reloaded.items[1]).toEqual({
      id: 'pay-2',
      date: '2026-11-25',
      title: 'Gaji Tetap & Tunjangan Tim',
      category: 'Operasional',
      amount: 12500000,
      status: 'Pending',
    });

    // Empty delete round-trip (clearing all items stays empty, never resurrects fake seed)
    const afterDeleteAll = parsePaymentCalendarPayload(
      { items: sanitizePaymentCalendarItems([], '2026-11'), updatedAt: '2026-11-15T11:00:00.000Z', updatedBy: 'Najma' },
      '2026-11'
    );
    expect(afterDeleteAll.items).toEqual([]);
  });

  it('round-trips Studio Inventory items with exact valuation math and fallback sanitization', () => {
    const rawItems = [
      {
        id: 'inv-1',
        name: 'Monitor LG 27"',
        category: 'Elektronik',
        qty: 2,
        unitPrice: 3250000,
        condition: 'Masih Bagus',
        location: 'Jogja',
        documented: true,
        notes: 'Meja Produksi 1',
      },
      {
        id: 'inv-2',
        name: 'Kabel Roll',
        category: 'Perkakas',
        qty: '17 M',
        unitPrice: 15000,
        condition: 'Cukup',
        location: 'Gudang',
        documented: false,
        notes: '',
      },
    ];

    const sanitized = sanitizeInventoryItems(rawItems, 'synestra');
    const reloaded = parseInventoryPayload(
      JSON.parse(
        JSON.stringify({
          items: sanitized,
          updatedAt: '2026-11-16T08:00:00.000Z',
          updatedBy: 'Aqila',
        })
      ),
      'synestra'
    );

    expect(reloaded.items).toHaveLength(2);
    expect(reloaded.items[0]).toMatchObject({
      id: 'inv-1',
      studioId: 'synestra',
      totalValue: 6500000,
      documented: true,
    });
    expect(reloaded.items[1]).toMatchObject({
      id: 'inv-2',
      studioId: 'synestra',
      qty: '17 M',
      totalValue: 255000,
      documented: false,
    });
  });

  it('round-trips R&D Workspace state (thesis, cover, ideas, kanban columns & cards)', () => {
    const state = {
      thesis: 'Scale Graviora GFS slot velocity to 20 orders/month.',
      coverImage: 'https://example.supabase.co/storage/v1/object/public/proofs/cover.webp',
      ideas: [
        {
          id: 'idea-1',
          text: 'Test VGen bundle pricing tier',
          author: 'Fendi Ardha',
          createdAt: '2026-11-18',
        },
      ],
      columns: [
        {
          id: 'col-1',
          title: 'Produksi & R&D',
          cards: [
            {
              id: 'card-1',
              title: 'Standardize GFS Shader',
              description: 'Lock lighting pass presets',
              label: 'R&D',
              pic: 'Fendi Ardha',
              dueDate: '2026-12-01',
              hasCoverStrip: true,
            },
          ],
        },
      ],
    };

    const persisted = JSON.parse(
      JSON.stringify(sanitizeRndWorkspaceState(state))
    );
    const reloaded = sanitizeRndWorkspaceState(persisted);
    expect(reloaded).toEqual(state);
  });

  it('round-trips SOP Document Blocks and server-safe UUID/URL helpers', () => {
    const blocks = sanitizeSopBlocks([
      {
        id: 'sop-custom-1',
        section: 'menjalankan_akun',
        title: 'Prosedur Anti-Suspend VGen',
        tag: 'Wajib',
        content: 'Selalu kirim progress WIP di chat resmi.',
        bullets: ['Jangan bagikan link luar', 'Simpan bukti pengiriman'],
        updatedAt: '2026-11-20',
        updatedBy: 'Fendi Pratama',
      },
    ]);

    const reloaded = sanitizeSopBlocks(JSON.parse(JSON.stringify(blocks)));
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toMatchObject({
      id: 'sop-custom-1',
      section: 'menjalankan_akun',
      title: 'Prosedur Anti-Suspend VGen',
      bullets: ['Jangan bagikan link luar', 'Simpan bukti pengiriman'],
    });

    // Server-safe deterministic UUID & URL sanitization
    const uuid = resolveServerSafeDbRowUuid('non-uuid-id', 'seed-key');
    expect(isServerSafeUuid(uuid)).toBe(true);
    expect(resolveServerSafeDbRowUuid(uuid, 'other')).toBe(uuid);

    expect(sanitizeServerSafeUrl('https://cdn.example.com/a.webp')).toBe(
      'https://cdn.example.com/a.webp'
    );
    expect(sanitizeServerSafeUrl('data:image/png;base64,AAA')).toBeNull();
    expect(sanitizeServerSafeUrl('blob:http://localhost/123')).toBeNull();

    const deduped = dedupeServerRowsByKey(
      [
        { id: '1', v: 'old' },
        { id: '1', v: 'new' },
        { id: '2', v: 'keep' },
      ],
      ['id']
    );
    expect(deduped).toEqual([
      { id: '1', v: 'new' },
      { id: '2', v: 'keep' },
    ]);
  });
});
