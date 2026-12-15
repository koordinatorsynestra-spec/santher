import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyLazyModulePayloadToStore,
  canViewerAccessRoute,
  createEmptyRenstraByStudioMap,
  isRenstraEarlyOnlyPeriod,
  readWorkspaceStore,
  resetWorkspaceStoreForTest,
  switchWorkspacePeriod,
  writeWorkspaceStore,
  type InboxProgressEntry,
} from '@/lib/workspace-store';
import {
  canEditRenstraForPeriod,
  getNextPeriodKeyFromKey,
  getRenstraEarlyOpenPeriodKey,
} from '@/lib/period-utils';
import {
  getMemberHomeStudios,
  normalizeCanonicalStudioSlug,
} from '@/lib/rbac-scope';
import {
  buildEmptyRenstraBoardColumns,
  encodeRenstraBoardColumns,
  RENSTRA_BOARD_ROW_STATUS,
  RENSTRA_BOARD_ROW_TITLE,
  type RenstraBoardColumn,
} from '@/lib/renstra-board-utils';
import {
  buildRenstraTeamRosterFromHr,
  isPendampingRole,
  type RenstraHrMemberInput,
  type RenstraHrTalentInput,
} from '@/lib/renstra-team-utils';
import {
  buildStudioTimKerjaFromHr,
  type StudioTimKerjaMemberInput,
  type StudioTimKerjaTalentInput,
} from '@/lib/hr-roster-utils';
import { resolveLiveStudioCoordinator } from '@/lib/overview-sync-utils';
import type {
  DbRenstraItemRow,
  LiveLazyModulePayload,
} from '@/lib/supabase/live-sync';

describe('Renstra Section 4 (#8 Per-Month Reset/Isolation & #10 Live HR Tim Kerja Sync)', () => {
  beforeEach(() => {
    resetWorkspaceStoreForTest({ periodKey: '2026-11' });
  });

  it('#8: strictly isolates Renstra Monthly Goal, Action Plan, Strategic Notes & Execution Board Cards across 2026-11 <-> 2026-12 with clean zero-state on empty new months', async () => {
    // 1. Fresh November 2026 starts clean (zero October seed bleed)
    const initialNov = readWorkspaceStore();
    expect(initialNov.renstraByStudio.Synestra.monthlyGoal).toBe('');
    expect(initialNov.renstraByStudio.Synestra.actionPlan).toEqual([]);
    expect(initialNov.renstraByStudio.Synestra.strategicNotes).toEqual([]);
    expect(initialNov.renstraByStudio.Synestra.boardColumns).toBeUndefined();

    // 2. Hydrate November 2026 saved profile + 4 Board cards from Supabase payload
    const novBoardCols: RenstraBoardColumn[] = [
      {
        id: 'synestra-col-rd',
        title: 'Produksi & R&D',
        cards: [
          {
            id: 'nov-c1',
            title: 'Audit Rig Kinetic MV',
            description: 'Standarisasi template AE',
            label: 'R&D',
            pic: 'Aqila Nofal Aflakhi',
            dueDate: '2026-11-18',
          },
          {
            id: 'nov-c2',
            title: 'QC Export 60fps',
            description: 'Checklist audio/video sync',
            label: 'R&D',
            pic: 'Aqila Nofal Aflakhi',
            dueDate: '2026-11-24',
          },
        ],
      },
      {
        id: 'synestra-col-mkt',
        title: 'Marketing & SEO',
        cards: [
          {
            id: 'nov-c3',
            title: 'Showcase Reel VGen',
            description: 'Upload 3 reel promo November',
            label: 'Marketing',
            pic: 'Admin Synestra',
            dueDate: '2026-11-20',
          },
        ],
      },
      {
        id: 'synestra-col-fin',
        title: 'Finance & Ops',
        cards: [
          {
            id: 'nov-c4',
            title: 'Rekap Weekly Tepat Waktu',
            description: 'Submit setiap Jumat 17:00 WIB',
            label: 'Objektif',
            pic: 'Aqila Nofal Aflakhi',
            dueDate: '2026-11-29',
          },
        ],
      },
      {
        id: 'synestra-col-sdm',
        title: 'SDM & Culture',
        cards: [],
      },
    ];

    const novRows: DbRenstraItemRow[] = [
      {
        id: 'ren-nov-syn-profile',
        period_key: '2026-11',
        studio_id: 'synestra',
        title: 'Tembus $5,400 Omzet November 2026',
        target_usd: 5400,
        action_plan: 'Buka 10 slot MV batch\nPeningkatan listing VGen',
        monthly_notes: 'Fokus turnaround < 12 hari\nReview utilisasi animator',
        status: 'Active',
        updated_at: '2026-11-10T09:00:00Z',
      },
      {
        id: 'ren-nov-syn-board',
        period_key: '2026-11',
        studio_id: 'synestra',
        title: RENSTRA_BOARD_ROW_TITLE,
        target_usd: 0,
        action_plan: encodeRenstraBoardColumns(novBoardCols),
        monthly_notes: null,
        status: RENSTRA_BOARD_ROW_STATUS,
        updated_at: '2026-11-10T09:05:00Z',
      },
    ];

    const novPayload: LiveLazyModulePayload = {
      periodKey: '2026-11',
      module: 'renstra',
      renstraItems: novRows,
    };
    const hydratedNov = applyLazyModulePayloadToStore(
      readWorkspaceStore(),
      novPayload,
      17000
    );
    writeWorkspaceStore(hydratedNov);

    const afterNov = readWorkspaceStore();
    expect(afterNov.renstraByStudio.Synestra.monthlyGoal).toBe(
      'Tembus $5,400 Omzet November 2026'
    );
    expect(afterNov.renstraByStudio.Synestra.actionPlan).toEqual([
      'Buka 10 slot MV batch',
      'Peningkatan listing VGen',
    ]);
    expect(afterNov.renstraByStudio.Synestra.strategicNotes).toEqual([
      'Fokus turnaround < 12 hari',
      'Review utilisasi animator',
    ]);
    const novCardCount = (
      afterNov.renstraByStudio.Synestra.boardColumns ?? []
    ).reduce((sum, col) => sum + col.cards.length, 0);
    expect(novCardCount).toBe(4);

    // 3. Switch to new/blank December 2026 -> MUST immediately zero out (ZERO November bleed!)
    await switchWorkspacePeriod('2026-12');
    const immediateDec = readWorkspaceStore();
    expect(immediateDec.activeMonth).toBe('Desember 2026');
    expect(immediateDec.renstraByStudio.Synestra.monthlyGoal).toBe('');
    expect(immediateDec.renstraByStudio.Synestra.actionPlan).toEqual([]);
    expect(immediateDec.renstraByStudio.Synestra.strategicNotes).toEqual([]);
    expect(immediateDec.renstraByStudio.Synestra.boardColumns).toBeUndefined();

    // 4. Lazy Supabase load returns 0 rows for December 2026 -> stays 100% clean zero-state
    const decEmptyPayload: LiveLazyModulePayload = {
      periodKey: '2026-12',
      module: 'renstra',
      renstraItems: [],
    };
    const hydratedDec = applyLazyModulePayloadToStore(
      readWorkspaceStore(),
      decEmptyPayload,
      17000
    );
    writeWorkspaceStore(hydratedDec);

    expect(hydratedDec.renstraByStudio.Synestra.monthlyGoal).toBe('');
    expect(hydratedDec.renstraByStudio.Synestra.actionPlan).toEqual([]);
    expect(hydratedDec.renstraByStudio.Synestra.strategicNotes).toEqual([]);
    expect(hydratedDec.renstraByStudio.Synestra.boardColumns).toBeUndefined();

    // Default empty Execution Board columns have 4 clean pillars & STRICTLY 0 cards
    const emptyBoard = buildEmptyRenstraBoardColumns('Synestra');
    expect(emptyBoard.map((c) => c.title)).toEqual([
      'Produksi & R&D',
      'Marketing & SEO',
      'Finance & Ops',
      'SDM & Culture',
    ]);
    expect(emptyBoard.every((c) => c.cards.length === 0)).toBe(true);

    // 5. User adds a December-only goal & 1 card
    const decEditedCols = emptyBoard.map((col, idx) =>
      idx === 0
        ? {
            ...col,
            cards: [
              {
                id: 'dec-c1',
                title: 'Holiday Promo Bundle Desember',
                description: 'Khusus Desember 2026',
                label: 'Marketing' as const,
                pic: 'Aqila Nofal Aflakhi',
                dueDate: '2026-12-15',
              },
            ],
          }
        : col
    );
    writeWorkspaceStore({
      ...readWorkspaceStore(),
      renstraByStudio: {
        ...createEmptyRenstraByStudioMap(),
        Synestra: {
          monthlyGoal: 'Target Akhir Tahun Desember $6,000',
          actionPlan: ['Promo Natal & Tahun Baru'],
          strategicNotes: ['Tutup buku lebih awal 28 Des'],
          boardColumns: decEditedCols,
        },
      },
    });

    // 6. Switch back to November 2026 -> ALL November data restored intact with ZERO December bleed
    await switchWorkspacePeriod('2026-11');
    const restoredNov = readWorkspaceStore();
    expect(restoredNov.activeMonth).toBe('November 2026');
    expect(restoredNov.renstraByStudio.Synestra.monthlyGoal).toBe(
      'Tembus $5,400 Omzet November 2026'
    );
    expect(restoredNov.renstraByStudio.Synestra.actionPlan).toEqual([
      'Buka 10 slot MV batch',
      'Peningkatan listing VGen',
    ]);
    expect(restoredNov.renstraByStudio.Synestra.strategicNotes).toEqual([
      'Fokus turnaround < 12 hari',
      'Review utilisasi animator',
    ]);
    const restoredNovCards = (
      restoredNov.renstraByStudio.Synestra.boardColumns ?? []
    ).flatMap((c) => c.cards);
    expect(restoredNovCards).toHaveLength(4);
    expect(restoredNovCards.some((c) => c.id === 'dec-c1')).toBe(false);

    // 7. Switch back to December 2026 -> December edits still intact with ZERO November bleed
    await switchWorkspacePeriod('2026-12');
    const restoredDec = readWorkspaceStore();
    expect(restoredDec.renstraByStudio.Synestra.monthlyGoal).toBe(
      'Target Akhir Tahun Desember $6,000'
    );
    const restoredDecCards = (
      restoredDec.renstraByStudio.Synestra.boardColumns ?? []
    ).flatMap((c) => c.cards);
    expect(restoredDecCards.map((c) => c.id)).toEqual(['dec-c1']);
  });

  it('#10: builds live Tim Kerja strictly from HR members + studio talents, excludes Pendamping & marketplace brands, preserves avatars, and orders by role hierarchy', () => {
    expect(isPendampingRole('Pendamping', null)).toBe(true);
    expect(isPendampingRole('pendamping studio', 'Operasional')).toBe(true);
    expect(isPendampingRole('Staff', 'Divisi Pendamping')).toBe(true);
    expect(isPendampingRole('Koordinator Studio', 'Manajemen')).toBe(false);

    const accountStudioMap = new Map<string, string>([
      ['acc-imajiro-jobbusikeru', 'imajiro'],
      ['acc-imajiro-minttara', 'imajiro'],
      ['acc-clove-mikeru', 'clove'],
    ]);

    const members: RenstraHrMemberInput[] = [
      // Tier 1 Executive (no home studio -> must NEVER leak into Imajiro!)
      {
        id: 'u-ceo',
        email: 'executive@santer.workspace',
        full_name: 'Eksekutif Santer',
        role_label: 'Super Access',
        tier: 1,
        studio_ids: ['synestra', 'imajiro', 'clove'],
        avatar_url: 'https://cdn.example.com/ceo.jpg',
        is_active: true,
      },
      // Tier 2 Kepala Unit (must NOT leak into Imajiro)
      {
        id: 'u-ru',
        email: 'kepala@santer.workspace',
        full_name: 'Kepala Unit Santer',
        role_label: 'Business Development',
        tier: 2,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        avatar_url: 'https://cdn.example.com/ru.jpg',
        is_active: true,
      },
      // Admin Imajiro (derived from assigned_account_ids)
      {
        id: 'u-admin-1',
        email: 'anggiwave35@gmail.com',
        full_name: 'Anggi Wanda',
        role_label: 'Admin Marketing',
        tier: 4,
        studio_ids: ['imajiro'],
        assigned_account_ids: ['acc-imajiro-jobbusikeru', 'acc-imajiro-minttara'],
        avatar_url: 'https://cdn.example.com/anggi.jpg',
        is_active: true,
      },
      // Second Line Imajiro
      {
        id: 'u-sl-1',
        email: 'secondline.imajiro@santer.workspace',
        full_name: 'Nadia Secondline',
        role_label: 'Second Line',
        tier: 3,
        studio_ids: ['imajiro'],
        avatar_url: 'https://cdn.example.com/nadia.jpg',
        is_active: true,
      },
      // Koordinator Imajiro (intentionally placed after Admin to test sorting!)
      {
        id: 'u-koor-1',
        email: 'dewansyah.imajiro@santer.workspace',
        full_name: 'Dewansyah Putra',
        role_label: 'Koordinator Studio',
        tier: 3,
        studio_ids: ['imajiro'],
        avatar_url: 'https://cdn.example.com/dewansyah.jpg',
        is_active: true,
      },
      // Pendamping in Imajiro -> MUST BE STRICTLY EXCLUDED
      {
        id: 'u-pendamping-1',
        email: 'pendamping.imajiro@santer.workspace',
        full_name: 'Budi Pendamping',
        role_label: 'Pendamping',
        tier: 3,
        studio_ids: ['imajiro'],
        is_active: true,
      },
      // Inactive Admin in Imajiro -> MUST BE EXCLUDED
      {
        id: 'u-inactive',
        email: 'resigned@santer.workspace',
        full_name: 'Ex Admin Resign',
        role_label: 'Admin',
        tier: 4,
        studio_ids: ['imajiro'],
        is_active: false,
      },
      // Admin from Clove -> MUST NOT leak into Imajiro
      {
        id: 'u-clove-admin',
        email: 'salmaxmilatina@gmail.com',
        full_name: 'Salma Milatina',
        role_label: 'Admin',
        tier: 4,
        studio_ids: ['clove'],
        assigned_account_ids: ['acc-clove-mikeru'],
        is_active: true,
      },
    ];

    const talents: RenstraHrTalentInput[] = [
      // Production talent with display_order = 2
      {
        id: 't-2',
        studio_id: 'imajiro',
        full_name: 'Zara Concept Artist',
        role_label: 'Concept Artist',
        division: 'Produksi',
        avatar_url: 'https://cdn.example.com/zara.jpg',
        is_active: true,
        hr_meta: { display_order: 2 },
      },
      // Production talent with display_order = 1 (should sort before Zara)
      {
        id: 't-1',
        studio_id: 'imajiro',
        full_name: 'Arif Illustrator',
        role_label: 'Illustrator',
        division: 'Produksi',
        avatar_url: 'https://cdn.example.com/arif.jpg',
        is_active: true,
        hr_meta: { display_order: 1 },
      },
      // Probation non-login staff -> sorts after Admin, before Talent Produksi
      {
        id: 't-prob',
        studio_id: 'imajiro',
        full_name: 'Dina Probation',
        role_label: 'Probation Admin',
        division: 'Marketing',
        avatar_url: null,
        is_active: true,
      },
      // Pendamping talent -> MUST BE STRICTLY EXCLUDED
      {
        id: 't-pendamping',
        studio_id: 'imajiro',
        full_name: 'Siti Pendamping',
        role_label: 'Pendamping Produksi',
        division: 'Pendamping',
        is_active: true,
      },
      // Duplicate of Dewansyah in talents -> MUST BE DEDUPLICATED
      {
        id: 't-dup-koor',
        studio_id: 'imajiro',
        full_name: 'Dewansyah Putra',
        role_label: 'Illustrator',
        is_active: true,
      },
      // Marketplace shop name mistakenly entered as talent -> MUST BE EXCLUDED
      {
        id: 't-shop-1',
        studio_id: 'imajiro',
        full_name: 'Jobbusikeru',
        role_label: 'Talent',
        is_active: true,
      },
      {
        id: 't-shop-2',
        studio_id: 'imajiro',
        full_name: 'Ravier',
        role_label: 'Talent',
        is_active: true,
      },
      // Inactive talent -> MUST BE EXCLUDED
      {
        id: 't-inactive',
        studio_id: 'imajiro',
        full_name: 'Ex Artist',
        role_label: 'Illustrator',
        is_active: false,
      },
      // Talent from another studio -> MUST BE EXCLUDED
      {
        id: 't-other-studio',
        studio_id: 'synestra',
        full_name: 'Animator Synestra',
        role_label: 'Animator',
        is_active: true,
      },
    ];

    const roster = buildRenstraTeamRosterFromHr({
      studioSlug: 'imajiro',
      members,
      talents,
      accountStudioMap,
      accountNamesBlacklist: ['Jobbusikeru (Etsy)', 'Minttara / Ko-fi'],
    });

    // Exact expected order: Koordinator -> Second Line -> Admin -> Probation -> Talent Produksi (ordered by display_order)
    expect(roster.map((m) => m.name)).toEqual([
      'Dewansyah Putra',
      'Nadia Secondline',
      'Anggi Wanda',
      'Dina Probation',
      'Arif Illustrator',
      'Zara Concept Artist',
    ]);
    expect(roster.map((m) => m.group)).toEqual([
      'Koordinator',
      'Second Line',
      'Admin',
      'Probation',
      'Talent Produksi',
      'Talent Produksi',
    ]);

    // Live avatars preserved from BOTH users & studio_talents
    expect(roster[0].avatarUrl).toBe('https://cdn.example.com/dewansyah.jpg');
    expect(roster[0].isPic).toBe(true);
    expect(roster[2].avatarUrl).toBe('https://cdn.example.com/anggi.jpg');
    expect(roster[4].avatarUrl).toBe('https://cdn.example.com/arif.jpg');
    expect(roster[5].avatarUrl).toBe('https://cdn.example.com/zara.jpg');

    // Strict exclusions verified
    const names = roster.map((m) => m.name);
    expect(names).not.toContain('Budi Pendamping');
    expect(names).not.toContain('Siti Pendamping');
    expect(names).not.toContain('Eksekutif Santer');
    expect(names).not.toContain('Kepala Unit Santer');
    expect(names).not.toContain('Salma Milatina');
    expect(names).not.toContain('Ex Admin Resign');
    expect(names).not.toContain('Ex Artist');
    expect(names).not.toContain('Jobbusikeru');
    expect(names).not.toContain('Ravier');
    expect(names).not.toContain('Animator Synestra');
    expect(roster).toHaveLength(6);
  });

  it('#8 (Clove 2026-11 -> 2026-12): resets monthlyGoal, 5 actionPlan, 6 strategicNotes & execution cards strictly to 0 on empty 2026-12 and restores all November data on switch back', async () => {
    const novCloveBoard: RenstraBoardColumn[] = [
      {
        id: 'clove-col-rd',
        title: 'Produksi & R&D',
        cards: [
          {
            id: 'clv-c1',
            title: 'Master BGM Pack Vol. 4',
            description: 'Quality check loudness -14 LUFS',
            label: 'R&D',
            pic: 'Ibnu Maulana',
            dueDate: '2026-11-15',
          },
          {
            id: 'clv-c2',
            title: 'Vocal Mixing Preset Update',
            description: 'Template mixing VTuber cover',
            label: 'Objektif',
            pic: 'Ibnu Maulana',
            dueDate: '2026-11-22',
          },
        ],
      },
      {
        id: 'clove-col-mkt',
        title: 'Marketing & SEO',
        cards: [
          {
            id: 'clv-c3',
            title: 'VGen Audio Reel Showcase',
            description: 'Publish 4 preview tracks',
            label: 'Marketing',
            pic: 'Anisa Ulfa Rahmawati',
            dueDate: '2026-11-25',
          },
        ],
      },
      { id: 'clove-col-fin', title: 'Finance & Ops', cards: [] },
      { id: 'clove-col-sdm', title: 'SDM & Culture', cards: [] },
    ];

    const novActionPlan = [
      'Rilis 3 paket BGM VTuber baru',
      'Peningkatan thumbnail & audio preview VGen',
      'Jaga SLA mixing di bawah 7 hari',
      'Audit utilisasi slot arranger mingguan',
      'Follow-up repeat client Q4',
    ];
    const novNotes = [
      'Catatan 1: Permintaan BGM horror meningkat',
      'Catatan 2: Buffer revisi vokal 2 hari',
      'Catatan 3: Evaluasi tarif komersial',
      'Catatan 4: Upgrade plugin mastering',
      'Catatan 5: Koordinasi admin shift malam',
      'Catatan 6: Review margin November',
    ];

    const novPayload: LiveLazyModulePayload = {
      periodKey: '2026-11',
      module: 'renstra',
      renstraItems: [
        {
          id: 'ren-nov-clove-profile',
          period_key: '2026-11',
          studio_id: 'clove',
          title: 'Tembus $6,300 Omzet Clove November 2026',
          target_usd: 6300,
          action_plan: novActionPlan.join('\n'),
          monthly_notes: novNotes.join('\n'),
          status: 'Active',
          updated_at: '2026-11-12T10:00:00Z',
        },
        {
          id: 'ren-nov-clove-board',
          period_key: '2026-11',
          studio_id: 'clove',
          title: RENSTRA_BOARD_ROW_TITLE,
          target_usd: 0,
          action_plan: encodeRenstraBoardColumns(novCloveBoard),
          monthly_notes: null,
          status: RENSTRA_BOARD_ROW_STATUS,
          updated_at: '2026-11-12T10:05:00Z',
        },
      ],
    };

    writeWorkspaceStore(
      applyLazyModulePayloadToStore(readWorkspaceStore(), novPayload, 17000)
    );

    const inNov = readWorkspaceStore();
    expect(inNov.renstraByPeriod?.['2026-11']?.Clove.monthlyGoal).toBe(
      'Tembus $6,300 Omzet Clove November 2026'
    );
    expect(inNov.renstraByStudio.Clove.actionPlan).toHaveLength(5);
    expect(inNov.renstraByStudio.Clove.strategicNotes).toHaveLength(6);
    expect(
      (inNov.renstraByStudio.Clove.boardColumns ?? []).reduce(
        (sum, c) => sum + c.cards.length,
        0
      )
    ).toBe(3);

    // Switch to empty 2026-12 -> ALL 4 fields MUST reset strictly to '' / [] / 0
    await switchWorkspacePeriod('2026-12');
    const inDec = readWorkspaceStore();
    expect(inDec.renstraByStudio.Clove.monthlyGoal).toBe('');
    expect(inDec.renstraByStudio.Clove.actionPlan).toEqual([]);
    expect(inDec.renstraByStudio.Clove.strategicNotes).toEqual([]);
    expect(inDec.renstraByStudio.Clove.boardColumns).toBeUndefined();
    expect(inDec.renstraByPeriod?.['2026-12']?.Clove.monthlyGoal).toBe('');
    expect(inDec.renstraByPeriod?.['2026-12']?.Clove.actionPlan).toEqual([]);
    expect(inDec.renstraByPeriod?.['2026-12']?.Clove.strategicNotes).toEqual([]);

    // Hydrating 2026-12 with cross-month row accidentally included MUST still ignore non-2026-12 rows
    const decPayloadWithStrayNovRow: LiveLazyModulePayload = {
      periodKey: '2026-12',
      module: 'renstra',
      renstraItems: novPayload.renstraItems, // period_key = '2026-11'
    };
    const afterDecHydrate = applyLazyModulePayloadToStore(
      readWorkspaceStore(),
      decPayloadWithStrayNovRow,
      17000
    );
    expect(afterDecHydrate.renstraByStudio.Clove.monthlyGoal).toBe('');
    expect(afterDecHydrate.renstraByStudio.Clove.actionPlan).toEqual([]);
    expect(afterDecHydrate.renstraByStudio.Clove.strategicNotes).toEqual([]);
    expect(afterDecHydrate.renstraByStudio.Clove.boardColumns).toBeUndefined();

    // Switch back to 2026-11 -> November data restored intact
    await switchWorkspacePeriod('2026-11');
    const backToNov = readWorkspaceStore();
    expect(backToNov.renstraByStudio.Clove.monthlyGoal).toBe(
      'Tembus $6,300 Omzet Clove November 2026'
    );
    expect(backToNov.renstraByStudio.Clove.actionPlan).toEqual(novActionPlan);
    expect(backToNov.renstraByStudio.Clove.strategicNotes).toEqual(novNotes);
    expect(
      (backToNov.renstraByStudio.Clove.boardColumns ?? []).reduce(
        (sum, c) => sum + c.cards.length,
        0
      )
    ).toBe(3);
  });

  it('#9 (Graviora HR & Administrasi Studio Sync): header PIC resolves to Fendi Ardha (while Bahar Sukoco is Second Line) and TIM KERJA strictly excludes Aqila Nofal Aflakhi (Synestra)', () => {
    const gravioraStudioProfiles = {
      Graviora: {
        id: 'Graviora',
        slug: 'graviora',
        name: 'Graviora',
        coordinator: 'Bahar Sukoco',
      },
      Synestra: {
        id: 'Synestra',
        slug: 'synestra',
        name: 'Synestra',
        coordinator: 'Aqila Nofal Aflakhi',
      },
    };

    const hrMembers: StudioTimKerjaMemberInput[] = [
      // Tier 2 Kepala Unit — MUST BE EXCLUDED from Graviora TIM KERJA & Header PIC!
      {
        id: 'u-fendi',
        email: 'tanyafendiardha@gmail.com',
        full_name: 'Fendi Ardha',
        role_label: 'Super Admin',
        division: 'Rumah Usaha Santer',
        tier: 2,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        avatar_url: 'https://cdn.example.com/fendi.jpg',
        is_active: true,
      },
      // Cross-studio Koordinator Synestra supervising Graviora — home studio is Synestra, MUST BE EXCLUDED from Graviora!
      {
        id: 'u-aqila',
        email: 'aqila@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        role_label: 'Koordinator Synestra',
        division: 'Synestra Motion Lead',
        tier: 3,
        studio_ids: ['graviora', 'synestra'],
        avatar_url: 'https://cdn.example.com/aqila.jpg',
        is_active: true,
      },
      // Pendamping — MUST BE EXCLUDED
      {
        id: 'u-pendamping-grav',
        email: 'mentor.santer@gmail.com',
        full_name: 'Mentor Santer',
        role_label: 'Pendamping Studio',
        division: 'Pendamping',
        tier: 3,
        studio_ids: ['graviora'],
        is_active: true,
      },
      // Real Graviora operational staff
      {
        id: 'u-bahar',
        email: 'bahar@gmail.com',
        full_name: 'Bahar Sukoco',
        role_label: 'Koordinator Graviora',
        division: 'Project Graviora',
        tier: 3,
        studio_ids: ['graviora'],
        avatar_url: 'https://cdn.example.com/bahar.jpg',
        is_active: true,
      },
      {
        id: 'u-tri',
        email: 'tri@gmail.com',
        full_name: 'Tri Rahmawati',
        role_label: 'Admin Marketing - LTK',
        division: 'Project Graviora',
        tier: 4,
        studio_ids: ['graviora'],
        avatar_url: 'https://cdn.example.com/tri.jpg',
        is_active: true,
      },
    ];

    const gravioraTalents: StudioTimKerjaTalentInput[] = [
      {
        id: 'tal-erista',
        studio_id: 'graviora',
        full_name: 'Erista Setyo Wulansari',
        role_label: 'Talent Produksi - Illustrator',
        avatar_url: 'https://cdn.example.com/erista.jpg',
        is_active: true,
      },
      {
        id: 'tal-diki',
        studio_id: 'graviora',
        full_name: 'Diki Abi Aufa',
        role_label: 'Talent Produksi - Rigger',
        avatar_url: 'https://cdn.example.com/diki.jpg',
        is_active: true,
      },
    ];

    // 1. Studio Header PIC resolves strictly to Fendi Ardha (even when stored coordinator is legacy Bahar Sukoco or empty),
    // while still respecting any future manual non-Bahar coordinator edit in Administrasi Studio
    const headerPic = resolveLiveStudioCoordinator({
      studioId: 'Graviora',
      studioProfiles: gravioraStudioProfiles,
      hrUsers: hrMembers.map((m) => ({
        id: m.id,
        full_name: m.full_name,
        email: m.email,
        role_label: m.role_label,
        division: m.division,
        tier: m.tier,
        is_active: m.is_active,
        studio_ids: m.studio_ids ? [...m.studio_ids] : [],
      })),
      fallbackCoordinator: 'Bahar Sukoco',
    });
    expect(headerPic).toBe('Fendi Ardha');

    const emptyPic = resolveLiveStudioCoordinator({
      studioId: 'graviora',
      adminCoordinator: '',
      studioProfiles: {},
    });
    expect(emptyPic).toBe('Fendi Ardha');

    const customFuturePic = resolveLiveStudioCoordinator({
      studioId: 'graviora',
      adminCoordinator: 'Dewi Saputri',
      studioProfiles: {},
    });
    expect(customFuturePic).toBe('Dewi Saputri');

    // 2. Graviora TIM KERJA includes Fendi Ardha (Koordinator, rank 0) first on the left,
    // followed by Bahar Sukoco (Second Line, rank 1), then Admin & Talents — while strictly
    // excluding Aqila Nofal Aflakhi (Synestra) and Pendamping!
    const gravioraRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'graviora',
      members: hrMembers,
      talents: gravioraTalents,
    });
    const gravioraNames = gravioraRoster.map((m) => m.name);
    expect(gravioraNames).toEqual([
      'Fendi Ardha',
      'Bahar Sukoco',
      'Tri Rahmawati',
      'Diki Abi Aufa',
      'Erista Setyo Wulansari',
    ]);
    expect(gravioraNames).not.toContain('Aqila Nofal Aflakhi');
    expect(gravioraNames).not.toContain('Mentor Santer');
    expect(gravioraRoster[0]).toMatchObject({
      name: 'Fendi Ardha',
      group: 'Koordinator',
      role: 'Koordinator',
      isPic: true,
      avatarUrl: 'https://cdn.example.com/fendi.jpg',
    });
    expect(gravioraRoster[1]).toMatchObject({
      name: 'Bahar Sukoco',
      group: 'Second Line',
      role: 'Second Line',
      isPic: false,
      avatarUrl: 'https://cdn.example.com/bahar.jpg',
    });

    // 3. Fendi Ardha is STRICTLY excluded from Synestra, Imajiro, and Clove (anti-leak!)
    const synestraRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'synestra',
      members: hrMembers,
      talents: [],
    });
    expect(synestraRoster.map((m) => m.name)).toEqual(['Aqila Nofal Aflakhi']);
    expect(synestraRoster.map((m) => m.name)).not.toContain('Fendi Ardha');

    const imajiroRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'imajiro',
      members: hrMembers,
      talents: [],
    });
    expect(imajiroRoster.map((m) => m.name)).not.toContain('Fendi Ardha');

    const cloveRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'clove',
      members: hrMembers,
      talents: [],
    });
    expect(cloveRoster.map((m) => m.name)).not.toContain('Fendi Ardha');
  });

  it('#11 (Dual-Role Tier 1 Leaders in Renstra TIM KERJA): includes Fendi Ardha + Bahar Sukoco (Graviora) and Aqila Nofal Aflakhi (Synestra) with zero cross-studio leaks', () => {
    const allHrMembers: StudioTimKerjaMemberInput[] = [
      // Tier 1 Super Admin — Dual-role Koordinator ONLY on Graviora
      {
        id: 'u-fendi',
        email: 'tanyafendiardha@gmail.com',
        full_name: 'Fendi Ardha',
        role_label: 'Super Admin',
        division: 'Santer Workspace',
        tier: 1,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        avatar_url: 'https://cdn.example.com/fendi.jpg',
        is_active: true,
      },
      // Tier 1 Super Admin — Dual-role Koordinator ONLY on Synestra
      {
        id: 'u-aqila',
        email: 'aqilanaufal45@gmail.com',
        full_name: 'Aqila Nofal Aflakhi',
        role_label: 'Super Admin',
        division: 'Santer Workspace',
        tier: 1,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        avatar_url: 'https://cdn.example.com/aqila.jpg',
        is_active: true,
      },
      // Generic Tier 2 Manajemen without dual-role -> strictly excluded from all studio TIM KERJA
      {
        id: 'u-mgmt-t2',
        email: 'manajemen@santer.workspace',
        full_name: 'Manajemen Unit',
        role_label: 'Kepala Unit',
        division: 'Manajemen',
        tier: 2,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        is_active: true,
      },
      // Pendamping — ALWAYS strictly excluded everywhere
      {
        id: 'u-pendamping',
        email: 'pendamping@santer.workspace',
        full_name: 'Mentor Pendamping',
        role_label: 'Pendamping Studio',
        division: 'Pendamping',
        tier: 3,
        studio_ids: ['synestra', 'imajiro', 'clove', 'graviora'],
        is_active: true,
      },
      // Regular studio operational staff
      {
        id: 'u-imajiro-koor',
        email: 'dewansyah@santer.workspace',
        full_name: 'Dewansyah Putra',
        role_label: 'Koordinator Imajiro',
        tier: 3,
        studio_ids: ['imajiro'],
        is_active: true,
      },
      {
        id: 'u-clove-koor',
        email: 'ibnu@santer.workspace',
        full_name: 'Ibnu Maulana',
        role_label: 'Koordinator Clove',
        tier: 3,
        studio_ids: ['clove'],
        is_active: true,
      },
      {
        id: 'u-bahar',
        email: 'bahar@santer.workspace',
        full_name: 'Bahar Sukoco',
        role_label: 'Koordinator Graviora',
        tier: 3,
        studio_ids: ['graviora'],
        is_active: true,
      },
      {
        id: 'u-syn-admin',
        email: 'admin.syn@santer.workspace',
        full_name: 'Admin Synestra',
        role_label: 'Admin Marketing',
        tier: 4,
        studio_ids: ['synestra'],
        is_active: true,
      },
    ];

    // 1. Synestra includes Aqila Nofal Aflakhi (Koordinator) + Admin, excludes Fendi & Pendamping
    const synestraRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'synestra',
      members: allHrMembers,
      talents: [],
    });
    expect(synestraRoster.map((m) => [m.name, m.group, m.role])).toEqual([
      ['Aqila Nofal Aflakhi', 'Koordinator', 'Koordinator'],
      ['Admin Synestra', 'Admin', 'Admin Marketing'],
    ]);
    expect(synestraRoster[0].isPic).toBe(true);

    // 2. Imajiro & Clove strictly exclude both Fendi Ardha & Aqila Nofal Aflakhi & Pendamping
    const imajiroRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'imajiro',
      members: allHrMembers,
      talents: [],
    });
    expect(imajiroRoster.map((m) => m.name)).toEqual(['Dewansyah Putra']);

    const cloveRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'clove',
      members: allHrMembers,
      talents: [],
    });
    expect(cloveRoster.map((m) => m.name)).toEqual(['Ibnu Maulana']);

    // 3. Graviora includes Fendi Ardha (Koordinator) + Bahar Sukoco (Second Line) and excludes every other leader
    const gravioraRoster = buildStudioTimKerjaFromHr({
      studioSlug: 'graviora',
      members: allHrMembers,
      talents: [],
    });
    expect(gravioraRoster.map((m) => [m.name, m.group, m.role])).toEqual([
      ['Fendi Ardha', 'Koordinator', 'Koordinator'],
      ['Bahar Sukoco', 'Second Line', 'Second Line'],
    ]);
    for (const forbidden of [
      'Manajemen Unit',
      'Aqila Nofal Aflakhi',
      'Mentor Pendamping',
      'Dewansyah Putra',
      'Ibnu Maulana',
    ]) {
      expect(gravioraRoster.map((m) => m.name)).not.toContain(forbidden);
    }

    for (const otherSanterSlug of ['synestra', 'imajiro', 'clove']) {
      const roster = buildStudioTimKerjaFromHr({
        studioSlug: otherSanterSlug,
        members: allHrMembers,
        talents: [],
      });
      expect(roster.map((m) => m.name)).not.toContain('Fendi Ardha');
    }
  });

  it('#12 (Pure DB-Driven 4-Tier RBAC): Tier 1 Super Admins (Fendi & Nofal) have full access while Tier 2/3/4 remain scoped', () => {
    const fendiSuperAdmin = {
      id: 'u-fendi-tier1',
      name: 'Fendi Ardha',
      email: 'tanyafendiardha@gmail.com',
      roles: ['Super Admin' as const],
      role: 'Super Admin' as const,
      isCustomTier: 1 as const,
      allowedStudios: ['synestra', 'imajiro', 'clove', 'graviora'] as (
        | 'synestra'
        | 'imajiro'
        | 'clove'
        | 'graviora'
      )[],
      householdAccess: ['santer' as const],
    };

    const nofalSuperAdmin = {
      id: 'u-nofal-tier1',
      name: 'Aqila Nofal Aflakhi',
      email: 'aqilanaufal45@gmail.com',
      roles: ['Super Admin' as const],
      role: 'Super Admin' as const,
      isCustomTier: 1 as const,
      allowedStudios: ['synestra', 'imajiro', 'clove', 'graviora'] as (
        | 'synestra'
        | 'imajiro'
        | 'clove'
        | 'graviora'
      )[],
      householdAccess: ['santer' as const],
    };

    const tier2KepalaUnit = {
      id: 'u-t2-unit',
      name: 'Kepala Unit',
      email: 'kepala.unit@santer.workspace',
      roles: ['Kepala Unit' as const],
      role: 'Kepala Unit' as const,
      isCustomTier: 2 as const,
      allowedStudios: ['synestra', 'imajiro'] as ('synestra' | 'imajiro')[],
    };

    const tier3Koordinator = {
      id: 'koor-imajiro',
      name: 'Dewansyah Putra',
      email: 'dewansyah@santer.workspace',
      roles: ['Koordinator' as const],
      role: 'Koordinator' as const,
      isCustomTier: 3 as const,
      allowedStudios: ['imajiro'] as 'imajiro'[],
    };

    // Canonical slug normalization & dual-role home studio scope checks
    expect(normalizeCanonicalStudioSlug('Project Graviora')).toBe('graviora');
    expect(getMemberHomeStudios({ email: fendiSuperAdmin.email, tier: 1 })).toEqual([
      'graviora',
    ]);
    expect(getMemberHomeStudios({ email: nofalSuperAdmin.email, tier: 1 })).toEqual([
      'synestra',
    ]);

    // Tier 1 Super Admins (Fendi & Nofal): ALLOWED on all routes cleanly via DB tier === 1
    for (const sa of [fendiSuperAdmin, nofalSuperAdmin]) {
      expect(canViewerAccessRoute(sa, '/dashboard/leaderboard')).toBe(true);
      expect(canViewerAccessRoute(sa, '/dashboard/overview')).toBe(true);
      expect(canViewerAccessRoute(sa, '/dashboard/admin')).toBe(true);
      expect(canViewerAccessRoute(sa, '/dashboard/reports')).toBe(true);
      expect(canViewerAccessRoute(sa, '/dashboard/finance/household')).toBe(true);
    }

    // Tier 2 & Tier 3: STRICTLY DENIED on Leaderboard, Overview, Admin, Reports, Household (unless granted)
    for (const nonT1 of [tier2KepalaUnit, tier3Koordinator]) {
      expect(canViewerAccessRoute(nonT1, '/dashboard/leaderboard')).toBe(false);
      expect(canViewerAccessRoute(nonT1, '/dashboard/overview')).toBe(false);
      expect(canViewerAccessRoute(nonT1, '/dashboard/admin')).toBe(false);
      expect(canViewerAccessRoute(nonT1, '/dashboard/reports')).toBe(false);
      expect(canViewerAccessRoute(nonT1, '/dashboard/finance/household')).toBe(
        false
      );
    }
  });

  it('Task 1 (Early-Open Renstra 23 WIB): computes next-month Renstra window strictly and gates non-Renstra mutations & Tier 4 writes', () => {
    // 1. Cross-year & same-year next-period key calculations
    expect(getNextPeriodKeyFromKey('2026-12')).toBe('2027-01');
    expect(getNextPeriodKeyFromKey('2026-11')).toBe('2026-12');
    expect(getNextPeriodKeyFromKey('invalid')).toBe('');

    const decOpenOnly = [
      { period_key: '2026-12', status: 'OPEN' as const },
    ];
    const janAlreadyOpen = [
      { period_key: '2026-12', status: 'OPEN' as const },
      { period_key: '2027-01', status: 'OPEN' as const },
    ];
    const janAlreadyLocked = [
      { period_key: '2026-12', status: 'OPEN' as const },
      { period_key: '2027-01', status: 'LOCKED' as const },
    ];

    // Before day 23 WIB -> null unless manually overridden
    expect(
      getRenstraEarlyOpenPeriodKey(decOpenOnly, { year: 2026, month: 12, day: 22 })
    ).toBeNull();
    // Day >= 23 WIB -> returns next month ('2027-01')
    expect(
      getRenstraEarlyOpenPeriodKey(decOpenOnly, { year: 2026, month: 12, day: 23 })
    ).toBe('2027-01');
    // Formal OPEN or LOCKED month disables early-open mode
    expect(
      getRenstraEarlyOpenPeriodKey(janAlreadyOpen, { year: 2026, month: 12, day: 23 })
    ).toBeNull();
    expect(
      getRenstraEarlyOpenPeriodKey(janAlreadyLocked, { year: 2026, month: 12, day: 25 })
    ).toBeNull();
    // Manual early-open override works even before day 23
    expect(
      getRenstraEarlyOpenPeriodKey(
        decOpenOnly,
        { year: 2026, month: 12, day: 10 },
        ['2027-01']
      )
    ).toBe('2027-01');

    // Tier RBAC for canEditRenstraForPeriod
    expect(
      canEditRenstraForPeriod('2027-01', decOpenOnly, 1, { year: 2026, month: 12, day: 23 })
    ).toBe(true);
    expect(
      canEditRenstraForPeriod('2027-01', decOpenOnly, 3, { year: 2026, month: 12, day: 23 })
    ).toBe(true);
    expect(
      canEditRenstraForPeriod('2027-01', decOpenOnly, 4, { year: 2026, month: 12, day: 23 })
    ).toBe(false);
    expect(
      canEditRenstraForPeriod('2027-01', decOpenOnly, 1, { year: 2026, month: 12, day: 22 })
    ).toBe(false);

    // 2. Store write gating while viewing early-open '2027-01'
    const periodsWithDecOnly = [
      {
        period_key: '2026-12',
        label: 'Desember 2026',
        status: 'OPEN' as const,
        fx_rate: 17000,
        locked_at: null,
        locked_by: null,
      },
    ];
    resetWorkspaceStoreForTest({
      periodKey: '2027-01',
      monthlyPeriods: periodsWithDecOnly,
      renstraEarlyOpenPeriodKey: '2027-01',
    });

    expect(
      isRenstraEarlyOnlyPeriod('2027-01', periodsWithDecOnly, '2027-01')
    ).toBe(true);
    expect(
      isRenstraEarlyOnlyPeriod('2026-12', periodsWithDecOnly, '2027-01')
    ).toBe(false);

    // Switch active viewer to Tier 3 Koordinator (allowed to edit Renstra early-open)
    writeWorkspaceStore(
      (prev) => ({
        ...prev,
        currentViewer: {
          id: 'koor-synestra-early',
          label: 'Koordinator Synestra',
          name: 'Aqila Nofal Aflakhi',
          role: 'Koordinator',
          roles: ['Koordinator'],
          isCustomTier: 3,
          allowedStudios: ['synestra'],
        },
        povPreviewReturnViewerId: null,
      }),
      { isSystemHydration: true }
    );

    // Pure Renstra update succeeds
    writeWorkspaceStore((prev) => ({
      ...prev,
      renstraByStudio: {
        ...prev.renstraByStudio,
        Synestra: {
          ...prev.renstraByStudio.Synestra,
          monthlyGoal: 'Target Awal Januari 2027',
        },
      },
    }));
    expect(readWorkspaceStore().renstraByStudio.Synestra.monthlyGoal).toBe(
      'Target Awal Januari 2027'
    );

    // Non-Renstra mutation (inboxEntries) on early-open period MUST be blocked
    const sampleInboxEntry: InboxProgressEntry = {
      id: 'early-blocked-inbox-1',
      studioId: 'Synestra',
      accountId: 'acc-syn-1',
      week: 1,
      date: '2027-01-02',
      clientName: 'Should Be Blocked',
      product: 'Rig',
      agreedValueUSD: 100,
      realValueUSD: 100,
      status: 'Ongoing',
      paymentMethod: 'VGen Payments',
    };
    writeWorkspaceStore((prev) => ({
      ...prev,
      inboxEntries: {
        ...prev.inboxEntries,
        Synestra: [...(prev.inboxEntries.Synestra ?? []), sampleInboxEntry],
      },
    }));
    expect(readWorkspaceStore().inboxEntries.Synestra).toEqual([]);

    // Tier 4 Admin MUST be blocked even for pure Renstra edits on early-open period
    writeWorkspaceStore(
      (prev) => ({
        ...prev,
        currentViewer: {
          id: 'admin-synestra-tier4',
          label: 'Admin Synestra',
          name: 'Tier 4 Admin',
          role: 'Admin',
          roles: ['Admin'],
          isCustomTier: 4,
          allowedStudios: ['synestra'],
        },
      }),
      { isSystemHydration: true }
    );
    writeWorkspaceStore((prev) => ({
      ...prev,
      renstraByStudio: {
        ...prev.renstraByStudio,
        Synestra: {
          ...prev.renstraByStudio.Synestra,
          monthlyGoal: 'Blocked Tier 4 Edit',
        },
      },
    }));
    expect(readWorkspaceStore().renstraByStudio.Synestra.monthlyGoal).toBe(
      'Target Awal Januari 2027'
    );
  });
});
