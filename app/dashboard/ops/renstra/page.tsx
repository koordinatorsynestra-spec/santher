'use client';

import { canFillStudioRenstraManifest } from '@/lib/monthly-gate';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createEmptyRenstraByStudioMap,
  flushPendingSupabaseSync,
  formatIDR,
  formatUSD,
  STUDIO_ID_TO_SLUG,
  STUDIO_UNIT_TYPES,
  useWorkspaceStore,
  type StudioId as StudioName,
  type StudioRenstraProfile,
} from '@/lib/workspace-store';
import {
  addRenstraPillar,
  buildEmptyRenstraBoardColumns,
  deleteRenstraPillar,
  renameRenstraPillar,
  reorderRenstraPillars,
  buildRenstraPicOptionGroups,
  type RenstraBoardCard,
  type RenstraBoardColumn,
  type RenstraCardLabel,
} from '@/lib/renstra-board-utils';
import {
  buildStudioTimKerjaFromHr,
  type StudioTimKerjaGroup,
  type StudioTimKerjaMember,
  type StudioTimKerjaMemberInput,
  type StudioTimKerjaTalentInput,
} from '@/lib/hr-roster-utils';
import { resolveLiveStudioCoordinator } from '@/lib/overview-sync-utils';
import {
  canEditRenstraForPeriod,
  formatPeriodKeyToIndonesianLabel,
} from '@/lib/period-utils';
import { monthLabelToPeriodKey } from '@/lib/supabase/live-sync';
import { fetchJsonCached, getCachedJson } from '@/lib/client-fetch-cache';
import {
  buildExecutiveUnitsFromStore,
  buildSingleStudioDetailSlide,
} from '@/lib/executive-report-engine';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { useSubmitLock } from '@/lib/hooks/use-submit-lock';

type CardLabel = RenstraCardLabel;
type KanbanCard = RenstraBoardCard;
type KanbanColumn = RenstraBoardColumn;

interface HrMembersApiResponse {
  ok?: boolean;
  members?: StudioTimKerjaMemberInput[];
}

interface HrTalentsApiResponse {
  ok?: boolean;
  talents?: StudioTimKerjaTalentInput[];
}

const EMPTY_RENSTRA_PROFILE: StudioRenstraProfile = {
  monthlyGoal: '',
  actionPlan: [],
  strategicNotes: [],
};

const LABEL_BADGE_STYLE: Record<CardLabel, string> = {
  'R&D': 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0] border-[#845E7D]/30',
  Objektif:
    'bg-[#845E7D] text-white dark:bg-[#845E7D] dark:text-zinc-100 border-transparent',
  Marketing:
    'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30',
  DND: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const TEAM_GROUP_PILL_STYLE: Record<StudioTimKerjaGroup, string> = {
  Koordinator:
    'bg-[#7E5A79]/15 text-[#6D4764] dark:bg-[#8E6889]/25 dark:text-[#DFC5DA] border-[#7E5A79]/30',
  'Second Line':
    'bg-[#D4B499]/20 text-[#8A6544] dark:bg-[#D4B499]/15 dark:text-[#E2C7AE] border-[#D4B499]/35',
  Admin:
    'bg-[#5E9E7E]/15 text-[#3F6B54] dark:bg-[#5E9E7E]/20 dark:text-[#8FC6A8] border-[#5E9E7E]/30',
  Probation:
    'bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200 border-amber-500/30',
  'Talent Produksi':
    'bg-zinc-100 text-zinc-700 dark:bg-white/[0.07] dark:text-zinc-300 border-zinc-200/80 dark:border-white/10',
};

const LABEL_OPTIONS: CardLabel[] = ['R&D', 'Objektif', 'Marketing', 'DND'];

/** PIC dropdown sourced from the active studio's HR Tim Kerja roster. */
function RenstraPicSelect({
  value,
  onChange,
  members,
  coordinatorName,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  members: ReadonlyArray<StudioTimKerjaMember>;
  coordinatorName?: string | null;
  className: string;
}) {
  const groups = useMemo(
    () =>
      buildRenstraPicOptionGroups({
        members,
        coordinatorName,
        currentPic: value,
      }),
    [members, coordinatorName, value]
  );
  return (
    <select
      value={value.trim()}
      onChange={(e) => onChange(e.target.value)}
      className={className}
      aria-label="PIC"
    >
      {!value.trim() && <option value="">Pilih PIC…</option>}
      {groups.map((g) => (
        <optgroup key={g.group} label={g.group}>
          {g.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export default function RenstraPage() {
  const {
    store,
    activePeriodKey,
    monthlyPeriods,
    renstraEarlyOpenPeriodKey,
    viewerTier,
    allowedStudioIds,
    isStudioLocked,
    setActiveStudio,
    switchActivePeriod,
    ensureModuleLoaded,
    updateStudioRenstraProfile,
  } = useWorkspaceStore();
  const selectedStudio: StudioName = store.activeStudio;
  const activeStudioSlug = STUDIO_ID_TO_SLUG[selectedStudio] ?? 'synestra';
  const activeMonth = store.activeMonth;
  const fxRate = store.fxRate;
  const currentRenstraPeriodKey =
    activePeriodKey || monthLabelToPeriodKey(activeMonth);
  const isViewingEarlyRenstraPeriod = Boolean(
    renstraEarlyOpenPeriodKey &&
      currentRenstraPeriodKey === renstraEarlyOpenPeriodKey &&
      !monthlyPeriods.some((p) => p.period_key === currentRenstraPeriodKey)
  );
  const canEditBoard =
    canEditRenstraForPeriod(
      currentRenstraPeriodKey,
      monthlyPeriods,
      viewerTier,
      undefined,
      renstraEarlyOpenPeriodKey ? [renstraEarlyOpenPeriodKey] : []
    ) &&
    // Graviora: only Fendi Ardha / Bahar Sukoco (or Tier 1) may fill the Renstra.
    canFillStudioRenstraManifest(
      { full_name: store.currentViewer.name, tier: viewerTier },
      selectedStudio
    );

  // Ensure active period's Renstra rows are always freshly loaded from Supabase when opening or switching months
  const [loadedRenstraPeriodKey, setLoadedRenstraPeriodKey] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    const targetPeriod = activePeriodKey || monthLabelToPeriodKey(activeMonth);
    setLoadedRenstraPeriodKey('');
    void ensureModuleLoaded('renstra').then(() => {
      if (!cancelled) {
        setLoadedRenstraPeriodKey(targetPeriod);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activePeriodKey, activeMonth, ensureModuleLoaded]);

  // Live HR & Database roster (Stale-While-Revalidate via fetchJsonCached, zero blocking skeleton)
  const talentsUrl = `/api/hr/talents?studioId=${encodeURIComponent(activeStudioSlug)}&activeOnly=1`;
  const [liveHrMembers, setLiveHrMembers] = useState<StudioTimKerjaMemberInput[]>(
    () => getCachedJson<HrMembersApiResponse>('/api/hr/members')?.members ?? []
  );
  const [liveHrTalentsBySlug, setLiveHrTalentsBySlug] = useState<
    Record<string, StudioTimKerjaTalentInput[]>
  >(() => {
    const cached = getCachedJson<HrTalentsApiResponse>(talentsUrl)?.talents;
    return cached ? { [activeStudioSlug]: cached } : {};
  });
  const [hrRosterHydrated, setHrRosterHydrated] = useState<boolean>(() =>
    Boolean(
      getCachedJson<HrMembersApiResponse>('/api/hr/members')?.ok ||
        getCachedJson<HrTalentsApiResponse>(talentsUrl)?.ok
    )
  );

  useEffect(() => {
    let cancelled = false;
    const cachedMembers =
      getCachedJson<HrMembersApiResponse>('/api/hr/members');
    const cachedTalents = getCachedJson<HrTalentsApiResponse>(talentsUrl);
    if (cachedMembers?.ok && Array.isArray(cachedMembers.members)) {
      setLiveHrMembers(cachedMembers.members);
      setHrRosterHydrated(true);
    }
    if (cachedTalents?.ok && Array.isArray(cachedTalents.talents)) {
      setLiveHrTalentsBySlug((prev) => ({
        ...prev,
        [activeStudioSlug]: cachedTalents.talents!,
      }));
      setHrRosterHydrated(true);
    }

    void Promise.all([
      fetchJsonCached<HrMembersApiResponse>('/api/hr/members'),
      fetchJsonCached<HrTalentsApiResponse>(talentsUrl),
    ]).then(([membersRes, talentsRes]) => {
      if (cancelled) return;
      let anyLoaded = false;
      if (membersRes?.ok && Array.isArray(membersRes.members)) {
        setLiveHrMembers(membersRes.members);
        anyLoaded = true;
      }
      if (talentsRes?.ok && Array.isArray(talentsRes.talents)) {
        setLiveHrTalentsBySlug((prev) => ({
          ...prev,
          [activeStudioSlug]: talentsRes.talents!,
        }));
        anyLoaded = true;
      }
      if (anyLoaded) {
        setHrRosterHydrated(true);
      }
    }).catch(() => {
      // Fail safely without blocking Renstra board when offline or auth switches
    });

    return () => {
      cancelled = true;
    };
  }, [activeStudioSlug, talentsUrl]);

  // Strict per-month Renstra profile keyed by (activePeriodKey, selectedStudio).
  // Immediately resets to EMPTY_RENSTRA_PROFILE on month switch until the active period's rows hydrate.
  const activeRenstraProfile = useMemo<StudioRenstraProfile>(() => {
    const targetPeriod = activePeriodKey || monthLabelToPeriodKey(activeMonth);
    const periodMap = store.renstraByPeriod?.[targetPeriod];
    if (periodMap) {
      return periodMap[selectedStudio] ?? EMPTY_RENSTRA_PROFILE;
    }
    if (
      loadedRenstraPeriodKey === targetPeriod &&
      monthLabelToPeriodKey(store.activeMonth) === targetPeriod
    ) {
      return store.renstraByStudio?.[selectedStudio] ?? EMPTY_RENSTRA_PROFILE;
    }
    return EMPTY_RENSTRA_PROFILE;
  }, [
    activePeriodKey,
    activeMonth,
    store.activeMonth,
    store.renstraByPeriod,
    store.renstraByStudio,
    selectedStudio,
    loadedRenstraPeriodKey,
  ]);

  // Authoritative account -> studio map across all studios for primary home studio resolution
  const accountStudioMap = useMemo(() => {
    const map = new Map<string, string>();
    const monthOrder: string[] = ['Oktober 2026', 'November 2026'];
    for (const mKey of Object.keys(store.records)) {
      if (!monthOrder.includes(mKey) && mKey !== activeMonth) {
        monthOrder.push(mKey);
      }
    }
    monthOrder.push(activeMonth);
    for (const mKey of monthOrder) {
      const monthBucket =
        store.records[mKey as keyof typeof store.records];
      if (!monthBucket) continue;
      for (const [stId, rec] of Object.entries(monthBucket)) {
        const slug = STUDIO_ID_TO_SLUG[stId as StudioName];
        if (!slug || !rec?.accounts) continue;
        for (const acc of rec.accounts) {
          if (acc.id) map.set(acc.id, slug);
        }
      }
    }
    return map;
  }, [store.records, activeMonth]);

  // Live 100%-synced HR & Database Tim Kerja (exact same 1-person-1-primary-studio grouping as HR & Database;
  // excludes Tier 1 execs, Tier 2 Kepala Unit / Manajemen, Pendamping, and unrelated studio coordinators
  const humanTeamMembers = useMemo<StudioTimKerjaMember[]>(() => {
    const recordAccounts =
      store.records[activeMonth]?.[selectedStudio]?.accounts ?? [];
    const accountNamesBlacklist = recordAccounts
      .map((acc) => acc.name ?? '')
      .filter(Boolean);

    const studioTalents = liveHrTalentsBySlug[activeStudioSlug] ?? [];
    return buildStudioTimKerjaFromHr({
      studioSlug: activeStudioSlug,
      members: liveHrMembers,
      talents: studioTalents,
      accountStudioMap,
      accountNamesBlacklist,
    });
  }, [
    store.records,
    activeMonth,
    selectedStudio,
    activeStudioSlug,
    liveHrMembers,
    liveHrTalentsBySlug,
    accountStudioMap,
  ]);

  // Authoritative Studio Header PIC — Priority #1 = Administrasi Studio & Project (`public.studios.coordinator_name`)
  const authoritativeCoordinator = useMemo(
    () =>
      resolveLiveStudioCoordinator({
        studioId: selectedStudio,
        studioProfiles: store.studioProfiles,
        hrUsers: liveHrMembers.map((m) => ({
          id: m.id,
          full_name: m.full_name ?? m.name,
          email: m.email,
          role_label: m.role_label ?? m.roleLabel,
          division: m.division,
          tier: m.tier,
          is_active: m.is_active ?? m.isActive,
          studio_ids: Array.isArray(m.studio_ids)
            ? [...m.studio_ids]
            : Array.isArray(m.studioSlugs)
              ? [...m.studioSlugs]
              : [],
          assigned_account_ids: Array.isArray(m.assigned_account_ids)
            ? [...m.assigned_account_ids]
            : Array.isArray(m.assignedAccountIds)
              ? [...m.assignedAccountIds]
              : [],
        })),
        fallbackCoordinator:
          store.records[activeMonth]?.[selectedStudio]?.coordinator,
        accountStudioMap,
      }),
    [
      selectedStudio,
      store.studioProfiles,
      store.records,
      activeMonth,
      liveHrMembers,
      accountStudioMap,
    ]
  );

  const liveCoordinatorMember = useMemo(() => {
    const coordLower = authoritativeCoordinator.trim().toLowerCase();
    if (coordLower && coordLower !== '-') {
      const exactTeamMatch = humanTeamMembers.find(
        (m) =>
          m.name.trim().toLowerCase() === coordLower ||
          m.name.trim().toLowerCase().includes(coordLower) ||
          coordLower.includes(m.name.trim().toLowerCase())
      );
      if (exactTeamMatch) return exactTeamMatch;
    }
    return (
      humanTeamMembers.find((m) => m.group === 'Koordinator') ??
      humanTeamMembers[0] ??
      null
    );
  }, [authoritativeCoordinator, humanTeamMembers]);

  // Live 1-Page-per-Studio Profile Data (auto-synced with active month Renstra & live HR Tim Kerja)
  const activeUnit = useMemo(() => {
    const strictRenstraMap = {
      ...createEmptyRenstraByStudioMap(),
      [selectedStudio]: activeRenstraProfile,
    };
    const list = buildExecutiveUnitsFromStore({
      studioIds: [selectedStudio],
      records: store.records,
      activeMonth,
      fxRate,
      renstraByStudio: strictRenstraMap,
    });
    const baseUnit = list[0];
    if (!baseUnit) return undefined;
    const liveAdmins = humanTeamMembers
      .filter(
        (m) =>
          m.group === 'Admin' ||
          m.group === 'Second Line' ||
          m.group === 'Probation'
      )
      .map((m) => m.name);
    const liveTalents = humanTeamMembers
      .filter((m) => m.group === 'Talent Produksi')
      .map((m) => m.name);
    return {
      ...baseUnit,
      coordinator:
        authoritativeCoordinator && authoritativeCoordinator !== '-'
          ? authoritativeCoordinator
          : baseUnit.coordinator,
      adminMarketing: hrRosterHydrated ? liveAdmins : baseUnit.adminMarketing,
      talentProduksi: hrRosterHydrated ? liveTalents : baseUnit.talentProduksi,
      teamCount: hrRosterHydrated ? humanTeamMembers.length : baseUnit.teamCount,
      monthlyGoal: activeRenstraProfile.monthlyGoal,
      actionPlan: activeRenstraProfile.actionPlan,
      notes: activeRenstraProfile.strategicNotes,
    };
  }, [
    selectedStudio,
    store.records,
    activeMonth,
    fxRate,
    humanTeamMembers,
    authoritativeCoordinator,
    hrRosterHydrated,
    activeRenstraProfile,
  ]);

  const singleStudioSlide = useMemo(
    () =>
      activeUnit ? buildSingleStudioDetailSlide(activeUnit, activeMonth) : null,
    [activeUnit, activeMonth]
  );

  useEffect(() => {
    return () => {
      void flushPendingSupabaseSync();
    };
  }, []);

  const [newActionPlanText, setNewActionPlanText] = useState<string>('');
  const [newRenstraNoteText, setNewRenstraNoteText] = useState<string>('');

  const [addingCardColId, setAddingCardColId] = useState<string | null>(null);
  const [newCardTitle, setNewCardTitle] = useState<string>('');
  const [newCardLabel, setNewCardLabel] = useState<CardLabel>('R&D');
  const [newCardPic, setNewCardPic] = useState<string>('Koordinator');

  const [isAddingList, setIsAddingList] = useState<boolean>(false);
  const [newListTitle, setNewListTitle] = useState<string>('');

  // Pillar inline edit, reorder drag, & delete confirmation state
  const [editingPillarId, setEditingPillarId] = useState<string | null>(null);
  const [editingPillarTitle, setEditingPillarTitle] = useState<string>('');
  const [dragPillarIndex, setDragPillarIndex] = useState<number | null>(null);
  const [dragOverPillarId, setDragOverPillarId] = useState<string | null>(null);
  const [deletePillarModal, setDeletePillarModal] = useState<{
    colId: string;
    title: string;
    cardCount: number;
    moveTargetColId: string;
  } | null>(null);
  const [boardSyncBanner, setBoardSyncBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const { isBusy: isMutatingRenstra, runLocked: runRenstraMutationLocked } =
    useSubmitLock();

  const [dragState, setDragState] = useState<{
    cardId: string;
    sourceColId: string;
  } | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  const [activeCardModal, setActiveCardModal] = useState<{
    colId: string;
    card: KanbanCard;
  } | null>(null);

  // Authoritative Execution Board columns persisted per (period_key, studio_id) in public.renstra_items.
  // When a new month has no saved board rows yet, starts strictly with 4 clean empty pillars (0 cards).
  const currentColumns = useMemo<KanbanColumn[]>(() => {
    const persisted = activeRenstraProfile.boardColumns;
    if (Array.isArray(persisted)) {
      return persisted;
    }
    return buildEmptyRenstraBoardColumns(selectedStudio);
  }, [activeRenstraProfile.boardColumns, selectedStudio]);

  const commitBoardColumns = useCallback(
    (
      recipe: (prevCols: KanbanColumn[]) => KanbanColumn[],
      successMsg?: string
    ): Promise<void> => {
      if (!canEditBoard) return Promise.resolve();
      updateStudioRenstraProfile(selectedStudio, (prev) => {
        const baseCols = Array.isArray(prev.boardColumns)
          ? prev.boardColumns
          : buildEmptyRenstraBoardColumns(selectedStudio);
        return {
          ...prev,
          boardColumns: recipe(baseCols),
        };
      });
      return flushPendingSupabaseSync().then((res) => {
        if (!res.ok) {
          setBoardSyncBanner({
            type: 'error',
            message: `Gagal menyimpan perubahan Board Renstra ke Supabase: ${res.error ?? 'Unknown error'}`,
          });
        } else if (successMsg) {
          setBoardSyncBanner({
            type: 'success',
            message: successMsg,
          });
        }
      });
    },
    [canEditBoard, selectedStudio, updateStudioRenstraProfile]
  );

  useEffect(() => {
    if (!boardSyncBanner) return;
    const ms = boardSyncBanner.type === 'error' ? 7000 : 3000;
    const t = window.setTimeout(() => setBoardSyncBanner(null), ms);
    return () => window.clearTimeout(t);
  }, [boardSyncBanner]);

  useEffect(() => {
    setNewActionPlanText('');
    setNewRenstraNoteText('');
    setNewCardTitle('');
    setNewListTitle('');
    setAddingCardColId(null);
    setIsAddingList(false);
    setActiveCardModal(null);
    setEditingPillarId(null);
    setEditingPillarTitle('');
    setDeletePillarModal(null);
    setDragPillarIndex(null);
    setDragOverPillarId(null);
  }, [selectedStudio, activePeriodKey, activeMonth]);

  const handleAddCard = (colId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditBoard) return;
    const trimmedTitle = newCardTitle.trim();
    if (!trimmedTitle) return;
    const targetCol = currentColumns.find((c) => c.id === colId);
    const defaultDueDate = /^\d{4}-\d{2}$/.test(activePeriodKey)
      ? `${activePeriodKey}-15`
      : '2026-12-15';
    const newCard: KanbanCard = {
      id: `card-${Date.now()}`,
      title: trimmedTitle,
      description: 'Inisiatif siap dieksekusi oleh PIC terkait.',
      label: newCardLabel,
      pic:
        newCardPic.trim() ||
        humanTeamMembers[0]?.name ||
        activeUnit?.coordinator ||
        'Koordinator',
      dueDate: defaultDueDate,
      pillarTitle: targetCol?.title,
    };
    void runRenstraMutationLocked(async () => {
      setNewCardTitle('');
      setAddingCardColId(null);
      await commitBoardColumns((cols) =>
        cols.map((col) =>
          col.id === colId ? { ...col, cards: [...col.cards, newCard] } : col
        )
      );
    });
  };

  const handleAddList = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditBoard) return;
    const trimmed = newListTitle.trim();
    if (!trimmed) return;
    void runRenstraMutationLocked(async () => {
      setNewListTitle('');
      setIsAddingList(false);
      await commitBoardColumns(
        (cols) => addRenstraPillar(cols, trimmed, `col-${Date.now()}`),
        `Pilar "${trimmed}" ditambahkan & tersimpan ke Supabase.`
      );
    });
  };

  const handleStartRenamePillar = (col: KanbanColumn) => {
    if (!canEditBoard) return;
    setEditingPillarId(col.id);
    setEditingPillarTitle(col.title);
  };

  const handleCommitRenamePillar = (colId: string) => {
    if (!canEditBoard) return;
    const clean = editingPillarTitle.trim();
    setEditingPillarId(null);
    if (!clean) return;
    const existing = currentColumns.find((c) => c.id === colId);
    if (!existing || existing.title === clean) return;
    commitBoardColumns(
      (cols) => renameRenstraPillar(cols, colId, clean),
      `Nama pilar diperbarui menjadi "${clean}" & tersimpan.`
    );
  };

  const handleMovePillar = (fromIndex: number, toIndex: number) => {
    if (!canEditBoard) return;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= currentColumns.length ||
      toIndex >= currentColumns.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    commitBoardColumns((cols) => reorderRenstraPillars(cols, fromIndex, toIndex));
  };

  const handleOpenDeletePillar = (col: KanbanColumn) => {
    if (!canEditBoard) return;
    const otherCol = currentColumns.find((c) => c.id !== col.id);
    setDeletePillarModal({
      colId: col.id,
      title: col.title,
      cardCount: col.cards.length,
      moveTargetColId: otherCol?.id ?? '',
    });
  };

  const handleConfirmDeletePillar = (mode: 'move' | 'delete_all') => {
    if (!deletePillarModal || !canEditBoard) return;
    const { colId, title, cardCount, moveTargetColId } = deletePillarModal;
    const targetTitle =
      mode === 'move' && moveTargetColId
        ? currentColumns.find((c) => c.id === moveTargetColId)?.title
        : null;
    void runRenstraMutationLocked(async () => {
      setDeletePillarModal(null);
      await commitBoardColumns(
        (cols) =>
          deleteRenstraPillar(cols, colId, {
            moveCardsToColId: mode === 'move' ? moveTargetColId : null,
          }),
        cardCount > 0 && targetTitle
          ? `Pilar "${title}" dihapus & ${cardCount} kartu dipindahkan ke "${targetTitle}".`
          : `Pilar "${title}" dihapus permanen dari Supabase.`
      );
    });
  };

  const moveCardBetweenColumns = (
    cardId: string,
    sourceColId: string,
    targetColId: string
  ) => {
    if (!canEditBoard || sourceColId === targetColId) return;
    commitBoardColumns((cols) => {
      let movedCard: KanbanCard | undefined;
      const withoutSource = cols.map((col) => {
        if (col.id !== sourceColId) return col;
        const found = col.cards.find((c) => c.id === cardId);
        if (found) movedCard = found;
        return { ...col, cards: col.cards.filter((c) => c.id !== cardId) };
      });
      if (!movedCard) return cols;
      return withoutSource.map((col) =>
        col.id === targetColId
          ? {
              ...col,
              cards: [
                ...col.cards,
                { ...(movedCard as KanbanCard), pillarTitle: col.title },
              ],
            }
          : col
      );
    });
  };

  const handleStepMoveCard = (
    cardId: string,
    currentColId: string,
    direction: -1 | 1
  ) => {
    if (!canEditBoard) return;
    const idx = currentColumns.findIndex((c) => c.id === currentColId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= currentColumns.length) return;
    moveCardBetweenColumns(cardId, currentColId, currentColumns[targetIdx].id);
  };

  const handleSaveModalCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCardModal || !canEditBoard) return;
    const { colId, card } = activeCardModal;
    void runRenstraMutationLocked(async () => {
      setActiveCardModal(null);
      await commitBoardColumns((cols) =>
        cols.map((col) =>
          col.id === colId
            ? {
                ...col,
                cards: col.cards.map((c) =>
                  c.id === card.id ? { ...card, pillarTitle: col.title } : c
                ),
              }
            : col
        )
      );
    });
  };

  const handleDeleteModalCard = () => {
    if (!activeCardModal || !canEditBoard) return;
    const { colId, card } = activeCardModal;
    void runRenstraMutationLocked(async () => {
      setActiveCardModal(null);
      await commitBoardColumns((cols) =>
        cols.map((col) =>
          col.id === colId
            ? { ...col, cards: col.cards.filter((c) => c.id !== card.id) }
            : col
        )
      );
    });
  };

  const totalCardsCount = currentColumns.reduce(
    (sum, col) => sum + col.cards.length,
    0
  );

  const handleAddActionPlanItem = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newActionPlanText.trim();
    if (!text || !canEditBoard) return;
    void runRenstraMutationLocked(async () => {
      updateStudioRenstraProfile(selectedStudio, (prev) => ({
        ...prev,
        actionPlan: [...prev.actionPlan, text],
      }));
      setNewActionPlanText('');
      await flushPendingSupabaseSync();
    });
  };

  const handleRemoveActionPlanItem = (index: number) => {
    if (!canEditBoard) return;
    void runRenstraMutationLocked(async () => {
      updateStudioRenstraProfile(selectedStudio, (prev) => ({
        ...prev,
        actionPlan: prev.actionPlan.filter((_, idx) => idx !== index),
      }));
      await flushPendingSupabaseSync();
    });
  };

  const handleAddRenstraNote = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newRenstraNoteText.trim();
    if (!text || !canEditBoard) return;
    void runRenstraMutationLocked(async () => {
      updateStudioRenstraProfile(selectedStudio, (prev) => ({
        ...prev,
        strategicNotes: [text, ...prev.strategicNotes],
      }));
      setNewRenstraNoteText('');
      await flushPendingSupabaseSync();
    });
  };

  const handleRemoveRenstraNote = (index: number) => {
    if (!canEditBoard) return;
    void runRenstraMutationLocked(async () => {
      updateStudioRenstraProfile(selectedStudio, (prev) => ({
        ...prev,
        strategicNotes: prev.strategicNotes.filter((_, idx) => idx !== index),
      }));
      await flushPendingSupabaseSync();
    });
  };

  const isSelectedProject = STUDIO_UNIT_TYPES[selectedStudio] === 'project';

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5">
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              Renstra
            </h1>
            <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300 tabular-nums">
              {selectedStudio} ({isSelectedProject ? 'Project' : 'Studio'}) ·{' '}
              {totalCardsCount} Inisiatif
            </span>
            {renstraEarlyOpenPeriodKey && (
              <button
                type="button"
                onClick={() => void switchActivePeriod(renstraEarlyOpenPeriodKey)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  isViewingEarlyRenstraPeriod
                    ? 'border-transparent bg-[#7E5A79] text-white shadow-sm dark:bg-[#8E6889]'
                    : 'border-[#845E7D]/35 bg-[#845E7D]/12 text-[#7E5A79] hover:bg-[#845E7D] hover:text-white dark:bg-[#8E6889]/20 dark:text-[#DFC5DA] dark:hover:bg-[#8E6889] dark:hover:text-white'
                }`}
              >
                Renstra{' '}
                {formatPeriodKeyToIndonesianLabel(renstraEarlyOpenPeriodKey)}{' '}
                (Dibuka Tgl 23 · Setor Tgl 25)
              </button>
            )}
          </div>

          <GlobalCommandSearchTrigger
            activeStudioId={selectedStudio}
            onSelectStudio={(s) => setActiveStudio(s as StudioName)}
            showMonthSelector
            periodLabel={`${activeMonth} · Renstra`}
            exportConfig={
              singleStudioSlide && activeUnit
                ? {
                    fileNamePrefix: `Santher_Renstra_${selectedStudio.replace(/\s+/g, '_')}_${activeMonth.replace(/\s+/g, '_')}`,
                    docTitle: `${activeUnit.name} — Renstra (${activeMonth})`,
                    docSubtitle: `${activeUnit.niche} · PIC: ${activeUnit.coordinator}`,
                    executiveSlides: [singleStudioSlide],
                    docSections: [
                      {
                        heading: `Profil & Ringkasan ${activeUnit.name} (${activeMonth})`,
                        metrics: [
                          {
                            label: 'Total Omzet ($)',
                            value: formatUSD(activeUnit.activeMonthUsd),
                          },
                          {
                            label: 'Kas + Equity',
                            value: formatIDR(activeUnit.totalEquity),
                          },
                          {
                            label: 'CPM Bulan Ini',
                            value: formatIDR(activeUnit.cpmIdr),
                          },
                          {
                            label: 'Tim Kerja',
                            value: `${humanTeamMembers.length} Anggota`,
                          },
                        ],
                        notes: [
                          ...(activeRenstraProfile.monthlyGoal.trim()
                            ? [
                                `Goal Bulan Ini: ${activeRenstraProfile.monthlyGoal.trim()}`,
                              ]
                            : []),
                          ...activeRenstraProfile.actionPlan.map(
                            (a) => `Action Plan: ${a}`
                          ),
                          ...activeRenstraProfile.strategicNotes,
                        ],
                      },
                    ],
                  }
                : undefined
            }
          />
        </header>

        {/* Studio / Project Selector Strip (RBAC-filtered) */}
        {!isStudioLocked && allowedStudioIds.length > 1 && (
          <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 sm:gap-1.5 whitespace-nowrap pb-1">
            {allowedStudioIds.map((stId) => {
              const active = stId === selectedStudio;
              const isProj = STUDIO_UNIT_TYPES[stId] === 'project';
              return (
                <button
                  key={stId}
                  type="button"
                  onClick={() => setActiveStudio(stId)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                    active
                      ? 'bg-[#7E5A79] dark:bg-[#8E6889] text-white border-transparent shadow-sm'
                      : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                  }`}
                >
                  <StudioAvatar
                    studioId={stId}
                    sizeClass="w-5 h-5"
                    roundedClass="rounded-md"
                    textClass="text-[8px] font-bold"
                    fallbackClass={
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#845E7D]/15 text-[#6D4764] dark:bg-white/10 dark:text-[#C99EC2]'
                    }
                  />
                  <span>{stId}</span>
                  {isProj && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[#D4B499]/25 text-[#8A6544] dark:text-[#D4B499]'
                      }`}
                    >
                      Project
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {isViewingEarlyRenstraPeriod && (
          <div className="rounded-2xl border border-[#845E7D]/30 bg-[#845E7D]/[0.08] dark:bg-[#8E6889]/[0.14] px-4 py-2.5 text-xs text-[#6D4764] dark:text-[#DFC5DA] flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Persiapan Awal Renstra ({activeMonth}):</strong> Papan
              Renstra dibuka mulai tanggal 23 WIB (jadwal setor tgl 25). Halaman{' '}
              <strong>Daily Sheet, Weekly, Monthly &amp; Finance</strong> tetap
              terkunci ke bulan berjalan hingga pergantian bulan resmi.
            </span>
          </div>
        )}

        {/* ================= UNIFIED STUDIO SNAPSHOT + MONTHLY GOAL & ACTION PLAN (ZERO DEADSPACE) ================= */}
        {activeUnit && (
          <section className="glass-card p-4 sm:p-5 space-y-5">
            {/* Compact Identity Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/70 dark:border-white/[0.06] pb-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <StudioAvatar
                  studioId={selectedStudio}
                  sizeClass="w-12 h-12"
                  roundedClass="rounded-xl"
                  textClass="text-sm font-bold"
                  fallbackClass={
                    isSelectedProject
                      ? 'bg-[#B0835A] text-white'
                      : 'bg-[#7E5A79] text-white dark:bg-[#8E6889]'
                  }
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
                      {activeUnit.name}
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        isSelectedProject
                          ? 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] border border-[#D4B499]/35'
                          : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0] border border-[#845E7D]/25'
                      }`}
                    >
                      {isSelectedProject ? 'Project' : 'Studio'}
                    </span>
                    <span className="rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/30 px-2 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                      Synced 1-Page PDF
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    <span>{activeUnit.niche}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <UserAvatar
                        name={activeUnit.coordinator}
                        email={liveCoordinatorMember?.email}
                        userId={liveCoordinatorMember?.id}
                        role={liveCoordinatorMember?.role}
                        avatarUrl={liveCoordinatorMember?.avatarUrl}
                        size="sm"
                        className="!w-5 !h-5 !text-[8px]"
                      />
                      <strong className="text-zinc-900 dark:text-zinc-100">
                        {activeUnit.coordinator}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeUnit.markets.map((mkt) => (
                  <span
                    key={mkt}
                    className="rounded-full border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-[#161419] px-2.5 py-0.5 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200"
                  >
                    {mkt}
                  </span>
                ))}
              </div>
            </div>

            {/* Balanced 2-Column Core Grid (items-start, h-fit — Zero Deadspace) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left 5 Cols: Omzet per Market -> Tim Kerja (h-fit) -> Strategic Notes */}
              <div className="lg:col-span-5 space-y-4 min-w-0">
                <div className="h-fit rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                      Omzet per Market ($)
                    </h3>
                    <span className="text-[11px] font-bold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                      {formatUSD(activeUnit.activeMonthUsd)}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {activeUnit.marketBreakdownUsd.length === 0 ? (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Belum ada omzet market bulan ini.
                      </p>
                    ) : (
                      activeUnit.marketBreakdownUsd.map((m) => (
                        <div key={m.market} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {m.market}
                            </span>
                            <span className="font-bold tabular-nums text-zinc-900 dark:text-white">
                              {formatUSD(m.usd)}{' '}
                              <span className="text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                                ({m.pct.toFixed(0)}%)
                              </span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-white/[0.08]">
                            <div
                              className="h-full rounded-full bg-[#7E5A79] dark:bg-[#C8A2C0]"
                              style={{
                                width: `${Math.max(5, Math.min(100, m.pct))}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Tim Kerja — Compact h-fit card (Zero internal deadspace, 100% Live HR Sync) */}
                <div className="h-fit rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                      Tim Kerja ({humanTeamMembers.length} Anggota)
                    </h3>
                    <span className="rounded-full bg-[#5E9E7E]/12 border border-[#5E9E7E]/25 px-2 py-0.5 text-[10px] font-semibold text-[#3F6B54] dark:text-[#8FC6A8]">
                      Live HR Sync
                    </span>
                  </div>

                  {humanTeamMembers.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3 py-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
                      {hrRosterHydrated
                        ? 'Belum ada anggota aktif terdaftar di HR & Database untuk studio ini.'
                        : 'Menyinkronkan daftar Tim Kerja dari HR & Database...'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {humanTeamMembers.map((member) => (
                        <div
                          key={`${member.source}-${member.id}`}
                          className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                            member.isPic
                              ? 'border-[#845E7D]/35 bg-[#845E7D]/[0.08] dark:bg-[#845E7D]/[0.14]'
                              : 'border-zinc-200/70 dark:border-white/[0.07] bg-white/75 dark:bg-white/[0.025]'
                          }`}
                        >
                          <UserAvatar
                            name={member.name}
                            email={member.email}
                            userId={member.id}
                            role={member.role}
                            avatarUrl={member.avatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                              {member.name}
                            </p>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex max-w-full items-center truncate rounded-full border px-1.5 py-0.2 text-[10px] font-medium ${
                                  TEAM_GROUP_PILL_STYLE[member.group]
                                }`}
                                title={member.role}
                              >
                                {member.role}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Strategic Notes — Directly beneath Tim Kerja for balanced 2-column density */}
                <div className="h-fit rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-2.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Strategic Notes ({activeRenstraProfile.strategicNotes.length})
                  </span>
                  <div className="space-y-1.5">
                    {activeRenstraProfile.strategicNotes.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3 py-2.5 text-xs text-zinc-400 dark:text-zinc-500">
                        Belum ada catatan strategis untuk {activeMonth}.
                      </p>
                    ) : (
                      activeRenstraProfile.strategicNotes.map((note, idx) => (
                        <div
                          key={`${activePeriodKey}-note-${idx}`}
                          className="flex items-start justify-between gap-2 border-l-2 border-[#7E5A79] pl-3 py-1 text-xs text-zinc-700 dark:text-zinc-300"
                        >
                          <span>{note}</span>
                          {canEditBoard && (
                            <button
                              type="button"
                              disabled={isMutatingRenstra}
                              onClick={() => handleRemoveRenstraNote(idx)}
                              className="text-zinc-400 hover:text-rose-500 text-xs font-bold px-1 shrink-0 disabled:opacity-40"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {canEditBoard && (
                    <form
                      onSubmit={handleAddRenstraNote}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newRenstraNoteText}
                        onChange={(e) => setNewRenstraNoteText(e.target.value)}
                        placeholder="+ Tambah catatan strategis..."
                        className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-1.5 text-xs focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isMutatingRenstra}
                        className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:text-zinc-200 dark:border-white/10 px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        + Catatan
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Right 7 Cols: Monthly Goal + Action Plan (Strict Per-Month Isolation) */}
              <div className="lg:col-span-7 space-y-4 min-w-0">
                {/* Monthly Goal */}
                <div className="h-fit rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 sm:p-5 space-y-2">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                    Monthly Goal ({activeMonth})
                  </label>
                  <input
                    type="text"
                    value={activeRenstraProfile.monthlyGoal}
                    disabled={!canEditBoard}
                    onChange={(e) =>
                      updateStudioRenstraProfile(selectedStudio, (prev) => ({
                        ...prev,
                        monthlyGoal: e.target.value,
                      }))
                    }
                    onBlur={() => void flushPendingSupabaseSync()}
                    placeholder={`Target utama ${selectedStudio} untuk ${activeMonth}...`}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#7E5A79] disabled:opacity-60"
                  />
                </div>

                {/* Action Plan */}
                <div className="h-fit rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 sm:p-5 space-y-2.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Action Plan ({activeRenstraProfile.actionPlan.length})
                  </span>
                  <div className="space-y-1.5">
                    {activeRenstraProfile.actionPlan.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-zinc-200/80 dark:border-white/10 px-3 py-2.5 text-xs text-zinc-400 dark:text-zinc-500">
                        Belum ada Action Plan untuk {activeMonth}.
                      </p>
                    ) : (
                      activeRenstraProfile.actionPlan.map((step, idx) => (
                        <div
                          key={`${activePeriodKey}-ap-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/70 dark:border-white/[0.07] bg-zinc-50/90 dark:bg-[#1C1920] px-3 py-2 text-xs"
                        >
                          <span className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
                            <span className="font-bold text-[#4E7A56] dark:text-[#7CA982]">
                              ✓
                            </span>
                            <span>{step}</span>
                          </span>
                          {canEditBoard && (
                            <button
                              type="button"
                              disabled={isMutatingRenstra}
                              onClick={() => handleRemoveActionPlanItem(idx)}
                              className="text-zinc-400 hover:text-rose-500 text-xs font-bold px-1 shrink-0 disabled:opacity-40"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {canEditBoard && (
                    <form
                      onSubmit={handleAddActionPlanItem}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newActionPlanText}
                        onChange={(e) => setNewActionPlanText(e.target.value)}
                        placeholder="+ Tambah langkah Action Plan..."
                        className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-1.5 text-xs focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isMutatingRenstra}
                        className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] text-white px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        + Tambah
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================= EXECUTION BOARD ================= */}
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Execution Board
            </h2>
            <span className="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
              {currentColumns.length} Pilar · {totalCardsCount} Kartu
            </span>
          </div>

          {boardSyncBanner && (
            <div
              role={boardSyncBanner.type === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border px-3.5 py-2 text-xs font-medium flex items-center justify-between gap-2 ${
                boardSyncBanner.type === 'error'
                  ? 'border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200'
                  : 'border-[#1F7A5A]/30 bg-[#ECF8F3] dark:bg-[#1F7A5A]/15 text-[#1F7A5A] dark:text-[#7CA982]'
              }`}
            >
              <span>{boardSyncBanner.message}</span>
              <button
                type="button"
                onClick={() => setBoardSyncBanner(null)}
                className="opacity-70 hover:opacity-100 shrink-0"
              >
                &times;
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
            {currentColumns.map((column, colIndex) => {
              const isDropTarget =
                dragOverColId === column.id || dragOverPillarId === column.id;
              const isEditingThisPillar = editingPillarId === column.id;
              return (
                <div
                  key={column.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragPillarIndex !== null) {
                      if (dragOverPillarId !== column.id) {
                        setDragOverPillarId(column.id);
                      }
                    } else if (dragOverColId !== column.id) {
                      setDragOverColId(column.id);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragPillarIndex !== null) {
                      handleMovePillar(dragPillarIndex, colIndex);
                      setDragPillarIndex(null);
                      setDragOverPillarId(null);
                      return;
                    }
                    if (dragState) {
                      moveCardBetweenColumns(
                        dragState.cardId,
                        dragState.sourceColId,
                        column.id
                      );
                    }
                    setDragState(null);
                    setDragOverColId(null);
                  }}
                  className={`glass-card p-4 transition-colors ${
                    isDropTarget
                      ? 'ring-2 ring-[#845E7D]/40 bg-white/85 dark:bg-zinc-900/85'
                      : ''
                  } ${dragPillarIndex === colIndex ? 'opacity-60' : ''}`}
                >
                  <div
                    draggable={canEditBoard && !isEditingThisPillar}
                    onDragStart={(e) => {
                      if (!canEditBoard || isEditingThisPillar) return;
                      setDragPillarIndex(colIndex);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', `pillar:${column.id}`);
                    }}
                    onDragEnd={() => {
                      setDragPillarIndex(null);
                      setDragOverPillarId(null);
                    }}
                    className={`mb-3 border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5 space-y-2 ${
                      canEditBoard && !isEditingThisPillar ? 'cursor-grab active:cursor-grabbing' : ''
                    }`}
                  >
                    {isEditingThisPillar ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleCommitRenamePillar(column.id);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingPillarTitle}
                          onChange={(e) => setEditingPillarTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setEditingPillarId(null);
                            }
                          }}
                          placeholder="Nama pilar..."
                          className="min-w-0 flex-1 rounded-lg border border-[#845E7D]/50 bg-white dark:bg-[#161419] px-2 py-1 text-xs font-semibold text-zinc-900 dark:text-zinc-100 outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-full bg-[#845E7D] text-white px-2.5 py-1 text-[10.5px] font-semibold shrink-0"
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPillarId(null)}
                          className="rounded-full bg-zinc-200/70 dark:bg-white/10 px-2 py-1 text-[10.5px] text-zinc-600 dark:text-zinc-300 shrink-0"
                        >
                          Batal
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <h3
                            onClick={() => {
                              if (canEditBoard) handleStartRenamePillar(column);
                            }}
                            title={
                              canEditBoard
                                ? 'Klik untuk ubah nama pilar atau seret untuk geser urutan'
                                : column.title
                            }
                            className={`text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate ${
                              canEditBoard ? 'hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] cursor-text' : ''
                            }`}
                          >
                            {column.title}
                          </h3>
                          <span className="shrink-0 rounded-full bg-[#845E7D] text-white px-2 py-0.5 text-[10.5px] font-semibold tabular-nums">
                            {column.cards.length}
                          </span>
                        </div>

                        {canEditBoard && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={colIndex === 0}
                              onClick={() => handleMovePillar(colIndex, colIndex - 1)}
                              title="Geser pilar ke kiri"
                              aria-label={`Geser pilar ${column.title} ke kiri`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-[11px] text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50 hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] disabled:opacity-30 transition-colors"
                            >
                              &larr;
                            </button>
                            <button
                              type="button"
                              disabled={colIndex === currentColumns.length - 1}
                              onClick={() => handleMovePillar(colIndex, colIndex + 1)}
                              title="Geser pilar ke kanan"
                              aria-label={`Geser pilar ${column.title} ke kanan`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-[11px] text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50 hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] disabled:opacity-30 transition-colors"
                            >
                              &rarr;
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartRenamePillar(column)}
                              title="Edit nama pilar"
                              aria-label={`Edit nama pilar ${column.title}`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-[11px] text-zinc-600 dark:text-zinc-300 hover:border-[#845E7D]/50 hover:text-[#7E5A79] dark:hover:text-[#DFC5DA] transition-colors"
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenDeletePillar(column)}
                              title="Hapus pilar"
                              aria-label={`Hapus pilar ${column.title}`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] text-[11px] text-zinc-500 dark:text-zinc-400 hover:border-rose-400/50 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300 transition-colors"
                            >
                              🗑
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {column.cards.length === 0 && (
                      <p className="rounded-xl border border-dashed border-zinc-200/75 dark:border-white/10 px-3 py-3 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
                        Belum ada kartu inisiatif.
                      </p>
                    )}
                    {column.cards.map((card) => (
                      <div
                        key={card.id}
                        draggable
                        onDragStart={(e) => {
                          setDragState({
                            cardId: card.id,
                            sourceColId: column.id,
                          });
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', card.id);
                        }}
                        onDragEnd={() => {
                          setDragState(null);
                          setDragOverColId(null);
                        }}
                        onClick={() =>
                          setActiveCardModal({ colId: column.id, card })
                        }
                        className="group cursor-pointer overflow-hidden rounded-xl border border-white/80 dark:border-white/10 bg-white/75 dark:bg-zinc-800/70 transition-all hover:-translate-y-0.5 hover:bg-white dark:hover:bg-zinc-800 shadow-sm p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                              LABEL_BADGE_STYLE[card.label]
                            }`}
                          >
                            {card.label}
                          </span>
                          <div
                            className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={colIndex === 0}
                              onClick={() =>
                                handleStepMoveCard(card.id, column.id, -1)
                              }
                              title="Geser kiri"
                              className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/90 dark:bg-zinc-900/90 px-1.5 py-0.5 text-[10px] text-zinc-800 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white disabled:opacity-30"
                            >
                              &larr;
                            </button>
                            <button
                              type="button"
                              disabled={colIndex === currentColumns.length - 1}
                              onClick={() =>
                                handleStepMoveCard(card.id, column.id, 1)
                              }
                              title="Geser kanan"
                              className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/90 dark:bg-zinc-900/90 px-1.5 py-0.5 text-[10px] text-zinc-800 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white disabled:opacity-30"
                            >
                              &rarr;
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <h4 className="text-xs font-semibold leading-snug text-zinc-900 dark:text-zinc-100">
                            {card.title}
                          </h4>
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                            {card.description}
                          </p>
                        </div>

                        <div className="flex items-center justify-between border-t border-zinc-200/60 dark:border-white/[0.06] pt-2">
                          <span className="text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {card.dueDate}
                          </span>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[10.5px] font-medium text-zinc-700 dark:text-zinc-300 truncate max-w-[110px]">
                              {card.pic}
                            </span>
                            <UserAvatar
                              name={card.pic}
                              size="sm"
                              className="!w-5 !h-5 !text-[9px]"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Add Card Inline */}
                  {canEditBoard && (
                    <div className="mt-3">
                      {addingCardColId === column.id ? (
                        <form
                          onSubmit={(e) => handleAddCard(column.id, e)}
                          className="space-y-2 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 p-2.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newCardTitle}
                            onChange={(e) => setNewCardTitle(e.target.value)}
                            placeholder="Judul inisiatif..."
                            className="h-8 w-full rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 text-xs outline-none"
                          />
                          <div className="grid grid-cols-2 gap-1.5">
                            <select
                              value={newCardLabel}
                              onChange={(e) =>
                                setNewCardLabel(e.target.value as CardLabel)
                              }
                              className="h-7 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 text-[11px] outline-none"
                            >
                              {LABEL_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                            <RenstraPicSelect
                              value={newCardPic}
                              onChange={setNewCardPic}
                              members={humanTeamMembers}
                              coordinatorName={authoritativeCoordinator}
                              className="h-7 min-w-0 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 text-[11px] outline-none"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="submit"
                              disabled={isMutatingRenstra}
                              className="flex-1 rounded-full bg-[#845E7D] text-white py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddingCardColId(null)}
                              className="rounded-full bg-zinc-200/70 dark:bg-white/10 px-2.5 py-1 text-[11px]"
                            >
                              Batal
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingCardColId(column.id);
                            setNewCardPic(
                              liveCoordinatorMember?.name ??
                                humanTeamMembers[0]?.name ??
                                (authoritativeCoordinator.trim() &&
                                authoritativeCoordinator.trim() !== '-'
                                  ? authoritativeCoordinator.trim()
                                  : '')
                            );
                          }}
                          className="w-full rounded-xl border border-dashed border-zinc-300/80 dark:border-white/15 py-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:border-[#845E7D]/50 hover:text-[#845E7D] dark:hover:text-[#C8A2C0] transition-colors"
                        >
                          + Tambah Kartu
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Column Trigger */}
          {canEditBoard && (
            <div className="flex justify-end">
              {isAddingList ? (
                <form
                  onSubmit={handleAddList}
                  className="inline-flex items-center gap-2 glass-card px-3 py-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newListTitle}
                    onChange={(e) => setNewListTitle(e.target.value)}
                    placeholder="Nama pilar baru..."
                    className="rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 py-1 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isMutatingRenstra}
                    className="rounded-full bg-[#845E7D] text-white px-3 py-1 text-xs font-semibold disabled:opacity-50"
                  >
                    Tambah
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddingList(false)}
                    className="text-xs text-zinc-500 px-1"
                  >
                    Batal
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingList(true)}
                  className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-[#845E7D] dark:hover:text-[#C8A2C0]"
                >
                  + Tambah Pilar Board
                </button>
              )}
            </div>
          )}
        </section>

        {/* Delete Pillar Confirmation Modal */}
        {deletePillarModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
            onClick={() => setDeletePillarModal(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="sw-modal-surface w-full max-w-md rounded-2xl border p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/10 pb-2.5">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Hapus Pilar &ldquo;{deletePillarModal.title}&rdquo;?
                </h3>
                <button
                  type="button"
                  onClick={() => setDeletePillarModal(null)}
                  className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white text-base"
                >
                  &times;
                </button>
              </div>

              {deletePillarModal.cardCount === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  Pilar ini tidak memiliki kartu inisiatif (0 kartu). Pilar akan
                  dihapus permanen dan langsung disinkronkan ke database.
                </p>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    Pilar <strong>{deletePillarModal.title}</strong> masih
                    memiliki{' '}
                    <strong>{deletePillarModal.cardCount} kartu inisiatif</strong>.
                    Anda dapat memindahkan seluruh kartu ke pilar lain agar data
                    tidak hilang, atau menghapus pilar beserta kartunya.
                  </p>
                  {currentColumns.filter((c) => c.id !== deletePillarModal.colId)
                    .length > 0 && (
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                        Pindahkan kartu ke pilar:
                      </label>
                      <select
                        value={deletePillarModal.moveTargetColId}
                        onChange={(e) =>
                          setDeletePillarModal((prev) =>
                            prev
                              ? { ...prev, moveTargetColId: e.target.value }
                              : prev
                          )
                        }
                        className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs outline-none"
                      >
                        {currentColumns
                          .filter((c) => c.id !== deletePillarModal.colId)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title} ({c.cards.length} kartu)
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-200/60 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setDeletePillarModal(null)}
                  className="rounded-full border border-zinc-200/80 dark:border-white/10 px-3.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200"
                >
                  Batal
                </button>
                {deletePillarModal.cardCount > 0 &&
                  deletePillarModal.moveTargetColId && (
                    <button
                      type="button"
                      disabled={isMutatingRenstra}
                      onClick={() => handleConfirmDeletePillar('move')}
                      className="rounded-full bg-[#845E7D] hover:bg-[#6E4D68] text-white px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      Pindahkan Kartu &amp; Hapus Pilar
                    </button>
                  )}
                <button
                  type="button"
                  disabled={isMutatingRenstra}
                  onClick={() => handleConfirmDeletePillar('delete_all')}
                  className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {deletePillarModal.cardCount > 0
                    ? 'Hapus Pilar & Kartu'
                    : 'Hapus Pilar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Card Edit Modal */}
        {activeCardModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 backdrop-blur-md p-4"
            onClick={() => setActiveCardModal(null)}
          >
            <form
              onSubmit={handleSaveModalCard}
              onClick={(e) => e.stopPropagation()}
              className="sw-modal-surface w-full max-w-md rounded-2xl border p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/10 pb-2.5">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  Edit Inisiatif
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveCardModal(null)}
                  className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white text-base"
                >
                  &times;
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Judul
                  </label>
                  <input
                    type="text"
                    required
                    value={activeCardModal.card.title}
                    onChange={(e) =>
                      setActiveCardModal({
                        ...activeCardModal,
                        card: { ...activeCardModal.card, title: e.target.value },
                      })
                    }
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Deskripsi
                  </label>
                  <textarea
                    rows={3}
                    value={activeCardModal.card.description}
                    onChange={(e) =>
                      setActiveCardModal({
                        ...activeCardModal,
                        card: {
                          ...activeCardModal.card,
                          description: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-3 py-1.5 text-xs outline-none"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Label
                    </label>
                    <select
                      value={activeCardModal.card.label}
                      onChange={(e) =>
                        setActiveCardModal({
                          ...activeCardModal,
                          card: {
                            ...activeCardModal.card,
                            label: e.target.value as CardLabel,
                          },
                        })
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2 py-1.5 text-xs outline-none"
                    >
                      {LABEL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      PIC
                    </label>
                    <RenstraPicSelect
                      value={activeCardModal.card.pic}
                      onChange={(pic) =>
                        setActiveCardModal({
                          ...activeCardModal,
                          card: { ...activeCardModal.card, pic },
                        })
                      }
                      members={humanTeamMembers}
                      coordinatorName={authoritativeCoordinator}
                      className="w-full min-w-0 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2 py-1.5 text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Due Date
                    </label>
                    <input
                      type="date"
                      value={activeCardModal.card.dueDate}
                      onChange={(e) =>
                        setActiveCardModal({
                          ...activeCardModal,
                          card: {
                            ...activeCardModal.card,
                            dueDate: e.target.value,
                          },
                        })
                      }
                      className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1E1B24] px-2 py-1.5 text-xs outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-zinc-200/60 dark:border-white/10">
                <button
                  type="button"
                  disabled={isMutatingRenstra}
                  onClick={handleDeleteModalCard}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-50"
                >
                  Hapus
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveCardModal(null)}
                    className="rounded-full border border-zinc-200/80 dark:border-white/10 px-3.5 py-1.5 text-xs"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isMutatingRenstra}
                    className="rounded-full bg-[#845E7D] text-white px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    Simpan
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
