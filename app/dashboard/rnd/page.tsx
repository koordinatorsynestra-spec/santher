'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatIDR,
  formatUSD,
  STUDIO_UNIT_TYPES,
  useWorkspaceStore,
  type StudioId as StudioName,
} from '@/lib/workspace-store';
import {
  buildExecutiveUnitsFromStore,
  buildSingleStudioDetailSlide,
} from '@/lib/executive-report-engine';
import { GlobalCommandSearchTrigger } from '@/components/dynamic-island-toolbar';
import { uploadCompressedWebpToStorage } from '@/lib/storage-upload';
import { StudioAvatar } from '@/components/studio-avatar';
import { UserAvatar } from '@/components/user-avatar';
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache';
import { normalizeAppSettingsStudioId } from '@/lib/persistence-audit-utils';

type SaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error';

function formatWibHHmm(iso?: string | null): string {
  const dt = iso ? new Date(iso) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  })
    .format(dt)
    .replace('.', ':');
}

type CardLabel = 'R&D' | 'Objektif' | 'Marketing' | 'DND';

interface KanbanCard {
  id: string;
  title: string;
  description: string;
  label: CardLabel;
  pic: string;
  dueDate: string;
  hasCoverStrip?: boolean;
}

interface KanbanColumn {
  id: string;
  title: string;
  cards: KanbanCard[];
}

interface StrategicIdea {
  id: string;
  text: string;
  author: string;
  createdAt: string;
}

interface StudioRenstraState {
  thesis: string;
  coverImage: string | null;
  ideas: StrategicIdea[];
  columns: KanbanColumn[];
}

const STUDIOS: StudioName[] = [
  'Synestra',
  'Imajiro',
  'Clove',
  'Graviora',
];

const LABEL_BADGE_STYLE: Record<CardLabel, string> = {
  'R&D': 'bg-[#845E7D]/15 text-[#845E7D] dark:text-[#C8A2C0] border-[#845E7D]/30',
  Objektif: 'bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 border-transparent',
  Marketing: 'bg-[#D4B499]/15 text-[#967052] dark:text-[#D4B499] border-[#D4B499]/30',
  DND: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const LABEL_OPTIONS: CardLabel[] = ['R&D', 'Objektif', 'Marketing', 'DND'];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function buildColumnsForStudio(studio: StudioName): KanbanColumn[] {
  const customFirstCard: Record<StudioName, KanbanCard> = {
    Synestra: {
      id: 'syn-rd-1',
      title: 'Real-Time Motion Typography Rig Templates',
      description:
        'Create modular kinetic lyric rigs with auto-BPM markers for faster English & Japanese MV editing.',
      label: 'R&D',
      pic: 'Aqila Nofal Aflakhi',
      dueDate: '2026-12-02',
      hasCoverStrip: true,
    },
    Imajiro: {
      id: 'ima-rd-1',
      title: 'Compact Character Sheet Expressive Pose Bank',
      description:
        'Curate 40 reusable silhouette thumbnails for rapid turnaround concept sketching before client lineart lock.',
      label: 'R&D',
      pic: 'Dewansyah Putra',
      dueDate: '2026-12-10',
      hasCoverStrip: true,
    },
    Clove: {
      id: 'clv-rd-1',
      title: 'Warm Storybook Chibi & Emote Bundle Workflow',
      description:
        'Standardize pastel shading palettes and 112px/56px Discord/Twitch emote export presets.',
      label: 'R&D',
      pic: 'Ibnu Maulana',
      dueDate: '2026-12-12',
      hasCoverStrip: true,
    },
    Graviora: {
      id: 'gra-rd-1',
      title: 'GFS Illustration Pipeline & LTK/VGen Slot Velocity',
      description:
        'Standardize GFS lighting & character rendering templates across Graviora project deliverables for LTK & VGen.',
      label: 'R&D',
      pic: 'Fendi Ardha',
      dueDate: '2026-12-10',
      hasCoverStrip: true,
    },
  };

  const slug = studio.toLowerCase().replace(/\s+/g, '-');

  return [
    {
      id: `${slug}-col-rd`,
      title: 'Produksi & R&D',
      cards: [
        customFirstCard[studio],
        {
          id: `${slug}-rd-2`,
          title: 'Automated QC Checklist & File Handoff Spec',
          description:
            'Verify layered PSD/CMO3 naming conventions and 300 DPI color profiles prior to client delivery.',
          label: 'R&D',
          pic: 'Fendi Pratama',
          dueDate: '2026-12-12',
        },
      ],
    },
    {
      id: `${slug}-col-mkt`,
      title: 'Marketing & SEO',
      cards: [
        {
          id: `${slug}-mkt-1`,
          title: 'X / Twitter Showcase Thread + Before/After Reel',
          description:
            'Publish high-retention 18-second process timelapse paired with open commission slot link on VGen.',
          label: 'Marketing',
          pic: 'Admin',
          dueDate: '2026-11-22',
        },
        {
          id: `${slug}-mkt-2`,
          title: 'Seasonal Holiday YCH Bundle Campaign',
          description:
            'Launch limited 12-slot tier package across Fiverr Pro and Etsy storefront with bundled emote add-ons.',
          label: 'Marketing',
          pic: 'Rara',
          dueDate: '2026-12-05',
        },
      ],
    },
    {
      id: `${slug}-col-obj`,
      title: 'Finance & Objektif',
      cards: [
        {
          id: `${slug}-obj-1`,
          title: 'Hit $6,500 Monthly Recurring Studio Billing',
          description:
            'Maintain 85% utilization across core roster while keeping average turnaround SLA below 14 business days.',
          label: 'Objektif',
          pic: 'Koordinator',
          dueDate: '2026-12-31',
          hasCoverStrip: true,
        },
        {
          id: `${slug}-obj-2`,
          title: 'Zero Late Weekly Financial Reporting',
          description:
            'Submit Friday equity snapshots, bank proof screenshots, and USD payout logs before 14:00 WIB cutoff.',
          label: 'Objektif',
          pic: 'Nadia Kusuma',
          dueDate: '2026-11-29',
        },
      ],
    },
    {
      id: `${slug}-col-dnd`,
      title: "SDM & DND (Do's & Don'ts)",
      cards: [
        {
          id: `${slug}-dnd-1`,
          title: "Do's: Lock Milestone Approval Before Shading",
          description:
            'Never proceed to full render or rigging physics before written client sign-off on flat color sheet.',
          label: 'DND',
          pic: 'ArtDirector',
          dueDate: '2026-12-31',
        },
        {
          id: `${slug}-dnd-2`,
          title: "Don'ts: Unverified Off-Platform Direct Scope",
          description:
            'Avoid accepting scope additions via Discord DM without logging an addendum line item in the ledger.',
          label: 'DND',
          pic: 'Adinda Tassya',
          dueDate: '2026-12-31',
        },
      ],
    },
  ];
}

function buildInitialStudioData(): Record<StudioName, StudioRenstraState> {
  const theses: Record<StudioName, string> = {
    Synestra:
      'Deliver studio-grade motion graphics, lore trailers, and kinetic lyric PVs with predictable frame-budget templates.',
    Imajiro:
      'Grow agile character design & mascot branding commissions with fast concept-to-sheet iteration and high repeat client retention.',
    Clove:
      'Scale charming pastel chibi, YCH, and creator emote packs with sub-72-hour turnaround and predictable weekly slot velocity.',
    Graviora:
      'Build Project Graviora (Ilustrasi - GFS) into a consistent LTK & VGen powerhouse led by Fendi Ardha with disciplined turnaround and healthy CPM coverage.',
  };

  const result = {} as Record<StudioName, StudioRenstraState>;
  for (const studio of STUDIOS) {
    result[studio] = {
      thesis: theses[studio],
      coverImage: null,
      ideas: [
        {
          id: `${studio}-idea-1`,
          text: `Prioritize repeatable high-margin tiers on VGen before expanding custom bespoke packages for ${studio}.`,
          author: 'Fendi Pratama',
          createdAt: '2026-11-04',
        },
        {
          id: `${studio}-idea-2`,
          text: 'Archive top 3 client case studies monthly into standardized pitch decks for agency outreach.',
          author: 'Koordinator',
          createdAt: '2026-11-10',
        },
      ],
      columns: buildColumnsForStudio(studio),
    };
  }
  return result;
}

export default function RenstraPage() {
  const {
    store,
    hydrated,
    allowedStudioIds,
    isStudioLocked,
    activePeriodKey,
    ensureModuleLoaded,
    setActiveStudio,
    updateStudioRenstraProfile,
  } = useWorkspaceStore();
  const selectedStudio: StudioName = store.activeStudio;
  const canonicalStudioSlug = useMemo(
    () => normalizeAppSettingsStudioId(selectedStudio),
    [selectedStudio]
  );
  const activeMonth = store.activeMonth;
  const fxRate = store.fxRate;

  // Ensure Renstra profiles are hydrated from Supabase on mount / period switch
  useEffect(() => {
    if (!hydrated) return;
    void ensureModuleLoaded('renstra');
  }, [hydrated, activePeriodKey, ensureModuleLoaded]);

  // Live 1-Page-per-Studio Profile Data (auto-synced with General Report PDF slides!)
  const activeUnit = useMemo(() => {
    const list = buildExecutiveUnitsFromStore({
      studioIds: [selectedStudio],
      records: store.records,
      activeMonth,
      fxRate,
      renstraByStudio: store.renstraByStudio,
    });
    return list[0];
  }, [selectedStudio, store.records, activeMonth, fxRate, store.renstraByStudio]);

  const singleStudioSlide = useMemo(
    () => (activeUnit ? buildSingleStudioDetailSlide(activeUnit, activeMonth) : null),
    [activeUnit, activeMonth]
  );

  const [newActionPlanText, setNewActionPlanText] = useState<string>('');
  const [newRenstraNoteText, setNewRenstraNoteText] = useState<string>('');

  const [studioMap, setStudioMap] = useState<
    Record<StudioName, StudioRenstraState>
  >(buildInitialStudioData);

  // Server persistence state for R&D Thesis / Cover / Ideas / Kanban
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [lastSavedWib, setLastSavedWib] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const loadSeqRef = useRef<number>(0);
  const saveSeqRef = useRef<number>(0);
  const pendingRetryRef = useRef<{
    studioSlug: string;
    state: StudioRenstraState;
  } | null>(null);

  useEffect(() => {
    if (!hydrated || !canonicalStudioSlug) return;
    const myLoadSeq = ++loadSeqRef.current;
    const controller = new AbortController();
    setSaveStatus('loading');
    setSaveError(null);
    pendingRetryRef.current = null;

    void fetch(
      `/api/ops/rnd?studioId=${encodeURIComponent(canonicalStudioSlug)}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          persisted?: boolean;
          state?: StudioRenstraState | null;
          updatedAt?: string | null;
        };
        if (loadSeqRef.current !== myLoadSeq) return;
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal memuat workspace R&D (HTTP ${res.status}).`
          );
        }
        if (json.persisted && json.state) {
          setStudioMap((prev) => ({
            ...prev,
            [selectedStudio]: json.state as StudioRenstraState,
          }));
        }
        if (json.updatedAt) {
          setLastSavedWib(formatWibHHmm(json.updatedAt));
          setSaveStatus('saved');
        } else {
          setLastSavedWib('');
          setSaveStatus('idle');
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || loadSeqRef.current !== myLoadSeq) return;
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data workspace R&D dari server.'
        );
      });

    return () => {
      controller.abort();
    };
  }, [hydrated, selectedStudio, canonicalStudioSlug, reloadNonce]);

  const executeRndPut = useCallback(
    async (studioSlug: string, nextState: StudioRenstraState) => {
      const seq = ++saveSeqRef.current;
      pendingRetryRef.current = { studioSlug, state: nextState };
      setSaveStatus('saving');
      setSaveError(null);

      try {
        const res = await fetch('/api/ops/rnd', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ studioId: studioSlug, state: nextState }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          updatedAt?: string;
        };
        if (!res.ok || !json.ok) {
          throw new Error(
            json.error || `Gagal menyimpan workspace R&D (HTTP ${res.status}).`
          );
        }
        if (saveSeqRef.current === seq) {
          invalidateClientFetchCache('/api/ops/rnd');
          pendingRetryRef.current = null;
          setLastSavedWib(formatWibHHmm(json.updatedAt));
          setSaveStatus('saved');
          setSaveError(null);
        }
      } catch (err: unknown) {
        if (saveSeqRef.current === seq) {
          setSaveStatus('error');
          setSaveError(
            err instanceof Error
              ? err.message
              : 'Gagal menyimpan workspace R&D ke database.'
          );
        }
      }
    },
    []
  );

  const mutateActiveStudioState = useCallback(
    (updater: (prev: StudioRenstraState) => StudioRenstraState) => {
      setStudioMap((prev) => {
        const current = prev[selectedStudio];
        const nextStudioState = updater(current);
        if (nextStudioState === current) return prev;
        if (canonicalStudioSlug) {
          void executeRndPut(canonicalStudioSlug, nextStudioState);
        }
        return {
          ...prev,
          [selectedStudio]: nextStudioState,
        };
      });
    },
    [selectedStudio, canonicalStudioSlug, executeRndPut]
  );

  const handleRetryRnd = useCallback(() => {
    if (pendingRetryRef.current) {
      const { studioSlug, state } = pendingRetryRef.current;
      void executeRndPut(studioSlug, state);
      return;
    }
    setReloadNonce((n) => n + 1);
  }, [executeRndPut]);

  const [isEditingThesis, setIsEditingThesis] = useState<boolean>(false);
  const [thesisDraft, setThesisDraft] = useState<string>('');

  const [newIdeaText, setNewIdeaText] = useState<string>('');
  const [newIdeaAuthor, setNewIdeaAuthor] = useState<string>('Koordinator');

  const [addingCardColId, setAddingCardColId] = useState<string | null>(null);
  const [newCardTitle, setNewCardTitle] = useState<string>('');
  const [newCardLabel, setNewCardLabel] = useState<CardLabel>('R&D');
  const [newCardPic, setNewCardPic] = useState<string>('Koordinator');

  const [isAddingList, setIsAddingList] = useState<boolean>(false);
  const [newListTitle, setNewListTitle] = useState<string>('');

  const [dragState, setDragState] = useState<{
    cardId: string;
    sourceColId: string;
  } | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  const [activeCardModal, setActiveCardModal] = useState<{
    colId: string;
    card: KanbanCard;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentStudio = studioMap[selectedStudio];

  useEffect(() => {
    setIsEditingThesis(false);
    setAddingCardColId(null);
    setIsAddingList(false);
    setActiveCardModal(null);
  }, [selectedStudio]);

  const handleStudioChange = (studio: StudioName) => {
    setActiveStudio(studio);
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadCompressedWebpToStorage({
        file,
        bucket: 'proofs',
        studioId: store.activeStudioId || 'global',
        periodKey: 'renstra',
        profile: 'proof',
      });
      mutateActiveStudioState((prev) => ({
        ...prev,
        coverImage: uploaded.url,
      }));
    } catch (err: unknown) {
      setSaveStatus('error');
      setSaveError(
        err instanceof Error ? err.message : 'Gagal mengunggah cover R&D.'
      );
    }
  };

  const handleResetCover = () => {
    mutateActiveStudioState((prev) => ({
      ...prev,
      coverImage: null,
    }));
  };

  const handleStartEditThesis = () => {
    setThesisDraft(currentStudio.thesis);
    setIsEditingThesis(true);
  };

  const handleSaveThesis = () => {
    const trimmed = thesisDraft.trim();
    if (trimmed) {
      mutateActiveStudioState((prev) => ({
        ...prev,
        thesis: trimmed,
      }));
    }
    setIsEditingThesis(false);
  };

  const handleAddIdea = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newIdeaText.trim();
    if (!trimmed) return;
    const newIdea: StrategicIdea = {
      id: `idea-${Date.now()}`,
      text: trimmed,
      author: newIdeaAuthor.trim() || 'Koordinator',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    mutateActiveStudioState((prev) => ({
      ...prev,
      ideas: [newIdea, ...prev.ideas],
    }));
    setNewIdeaText('');
  };

  const handleDeleteIdea = (ideaId: string) => {
    mutateActiveStudioState((prev) => ({
      ...prev,
      ideas: prev.ideas.filter((item) => item.id !== ideaId),
    }));
  };

  const handleAddCard = (colId: string, e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = newCardTitle.trim();
    if (!trimmedTitle) return;
    const newCard: KanbanCard = {
      id: `card-${Date.now()}`,
      title: trimmedTitle,
      description: 'Draft action item ready for tactical execution and owner alignment.',
      label: newCardLabel,
      pic: newCardPic.trim() || 'Koordinator',
      dueDate: '2026-12-15',
    };
    mutateActiveStudioState((prev) => ({
      ...prev,
      columns: prev.columns.map((col) =>
        col.id === colId ? { ...col, cards: [...col.cards, newCard] } : col
      ),
    }));
    setNewCardTitle('');
    setAddingCardColId(null);
  };

  const handleAddList = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newListTitle.trim();
    if (!trimmed) return;
    const newCol: KanbanColumn = {
      id: `col-${Date.now()}`,
      title: trimmed,
      cards: [],
    };
    mutateActiveStudioState((prev) => ({
      ...prev,
      columns: [...prev.columns, newCol],
    }));
    setNewListTitle('');
    setIsAddingList(false);
  };

  const moveCardBetweenColumns = (
    cardId: string,
    sourceColId: string,
    targetColId: string
  ) => {
    if (sourceColId === targetColId) return;
    mutateActiveStudioState((studioData) => {
      let movedCard: KanbanCard | undefined;

      const withoutSource = studioData.columns.map((col) => {
        if (col.id !== sourceColId) return col;
        const found = col.cards.find((c) => c.id === cardId);
        if (found) movedCard = found;
        return {
          ...col,
          cards: col.cards.filter((c) => c.id !== cardId),
        };
      });

      if (!movedCard) return studioData;

      const updatedColumns = withoutSource.map((col) => {
        if (col.id !== targetColId) return col;
        return {
          ...col,
          cards: [...col.cards, movedCard as KanbanCard],
        };
      });

      return {
        ...studioData,
        columns: updatedColumns,
      };
    });
  };

  const handleStepMoveCard = (
    cardId: string,
    currentColId: string,
    direction: -1 | 1
  ) => {
    const cols = currentStudio.columns;
    const idx = cols.findIndex((c) => c.id === currentColId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= cols.length) return;
    moveCardBetweenColumns(cardId, currentColId, cols[targetIdx].id);
  };

  const handleDragStart = (
    e: React.DragEvent<HTMLDivElement>,
    cardId: string,
    sourceColId: string
  ) => {
    setDragState({ cardId, sourceColId });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', cardId);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>, colId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverColId !== colId) {
      setDragOverColId(colId);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, targetColId: string) => {
    e.preventDefault();
    if (dragState) {
      moveCardBetweenColumns(dragState.cardId, dragState.sourceColId, targetColId);
    }
    setDragState(null);
    setDragOverColId(null);
  };

  const handleDragEnd = () => {
    setDragState(null);
    setDragOverColId(null);
  };

  const handleSaveModalCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCardModal) return;
    const { colId, card } = activeCardModal;
    mutateActiveStudioState((prev) => ({
      ...prev,
      columns: prev.columns.map((col) =>
        col.id === colId
          ? {
              ...col,
              cards: col.cards.map((c) => (c.id === card.id ? card : c)),
            }
          : col
      ),
    }));
    setActiveCardModal(null);
  };

  const handleDeleteModalCard = () => {
    if (!activeCardModal) return;
    const { colId, card } = activeCardModal;
    mutateActiveStudioState((prev) => ({
      ...prev,
      columns: prev.columns.map((col) =>
        col.id === colId
          ? {
              ...col,
              cards: col.cards.filter((c) => c.id !== card.id),
            }
          : col
      ),
    }));
    setActiveCardModal(null);
  };

  const totalCardsCount = currentStudio.columns.reduce(
    (sum, col) => sum + col.cards.length,
    0
  );

  const handleAddActionPlanItem = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newActionPlanText.trim();
    if (!text) return;
    updateStudioRenstraProfile(selectedStudio, (prev) => ({
      ...prev,
      actionPlan: [...prev.actionPlan, text],
    }));
    setNewActionPlanText('');
  };

  const handleRemoveActionPlanItem = (index: number) => {
    updateStudioRenstraProfile(selectedStudio, (prev) => ({
      ...prev,
      actionPlan: prev.actionPlan.filter((_, idx) => idx !== index),
    }));
  };

  const handleAddRenstraNote = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newRenstraNoteText.trim();
    if (!text) return;
    updateStudioRenstraProfile(selectedStudio, (prev) => ({
      ...prev,
      strategicNotes: [text, ...prev.strategicNotes],
    }));
    setNewRenstraNoteText('');
  };

  const handleRemoveRenstraNote = (index: number) => {
    updateStudioRenstraProfile(selectedStudio, (prev) => ({
      ...prev,
      strategicNotes: prev.strategicNotes.filter((_, idx) => idx !== index),
    }));
  };

  const isSelectedProject = STUDIO_UNIT_TYPES[selectedStudio] === 'project';
  const uniqueTeamNames = activeUnit
    ? Array.from(
        new Set([
          activeUnit.coordinator,
          ...activeUnit.adminMarketing,
          ...activeUnit.talentProduksi,
        ])
      )
    : [];

  return (
    <div className="pb-16 text-zinc-900 dark:text-zinc-100">
      <div className="max-w-[1600px] mx-auto px-0 py-4 md:px-6 md:py-6 space-y-5 md:space-y-6">
        {/* ================= CLEAN HEADER ================= */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="sw-greeting text-2xl font-semibold tracking-tight">
              Renstra &amp; Studio Profile
            </h1>
            <span className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300 tabular-nums">
              {selectedStudio} ({isSelectedProject ? 'Project' : 'Studio'}) ·{' '}
              {totalCardsCount} Initiatives
            </span>
            {saveStatus === 'loading' && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                Memuat...
              </span>
            )}
            {saveStatus === 'saving' && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#845E7D]/30 bg-[#845E7D]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#7E5A79] dark:text-[#C8A2C0]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#845E7D] animate-pulse" />
                Menyimpan...
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#7CA982]/35 bg-[#5E9E7E]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                Tersimpan ✓{lastSavedWib ? ` ${lastSavedWib} WIB` : ''}
              </span>
            )}
            {saveStatus === 'error' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                Gagal Sinkronisasi
              </span>
            )}
          </div>

          <GlobalCommandSearchTrigger
            activeStudioId={selectedStudio}
            onSelectStudio={(s) => handleStudioChange(s as StudioName)}
            showMonthSelector
            periodLabel={`${activeMonth} · Renstra`}
            exportConfig={
              singleStudioSlide && activeUnit
                ? {
                    fileNamePrefix: `Santher_Renstra_${selectedStudio.replace(/\s+/g, '_')}_${activeMonth.replace(/\s+/g, '_')}`,
                    docTitle: `${activeUnit.name} — Laporan & Renstra (${activeMonth})`,
                    docSubtitle: `${activeUnit.niche} · PIC: ${activeUnit.coordinator}`,
                    executiveSlides: [singleStudioSlide],
                    docSections: [
                      {
                        heading: `Profil & Ringkasan ${activeUnit.name} (${activeMonth})`,
                        metrics: [
                          { label: 'Total Omzet ($)', value: formatUSD(activeUnit.activeMonthUsd) },
                          { label: 'Kas + Equity', value: formatIDR(activeUnit.totalEquity) },
                          { label: 'CPM Bulan Ini', value: formatIDR(activeUnit.cpmIdr) },
                          { label: 'Jumlah Tim', value: `${activeUnit.teamCount} Anggota` },
                        ],
                        notes: [
                          `Goal Bulan Ini: ${activeUnit.monthlyGoal}`,
                          ...activeUnit.actionPlan.map((a) => `Action Plan: ${a}`),
                          ...activeUnit.notes,
                        ],
                      },
                    ],
                  }
                : undefined
            }
          />
        </header>

        {saveError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-rose-700 dark:text-rose-200">
              <strong className="font-semibold">
                Sinkronisasi Workspace R&amp;D Gagal:
              </strong>{' '}
              {saveError}
            </div>
            <button
              type="button"
              onClick={handleRetryRnd}
              className="rounded-full bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-1 text-[11px] font-semibold transition-colors shrink-0"
            >
              Coba Simpan Ulang
            </button>
          </div>
        )}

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
                  onClick={() => handleStudioChange(stId)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors border ${
                    active
                      ? 'bg-[#7E5A79] dark:bg-[#8E6889] text-white border-transparent shadow-sm'
                      : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border-zinc-200/80 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:text-zinc-200 dark:border-white/10'
                  }`}
                >
                  <StudioAvatar
                    studioId={stId}
                    sizeClass="w-6 h-6"
                    roundedClass="rounded-lg"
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

        {/* ================= 1-PAGE-PER-STUDIO PROFILE & DATA SHEET (SYNCED TO PDF) ================= */}
        {activeUnit && (
          <section className="glass-card p-4 sm:p-6 space-y-5 sm:space-y-6">
            {/* 1. Studio Identity Bar */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200/70 dark:border-white/[0.06] pb-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <StudioAvatar
                  studioId={selectedStudio}
                  sizeClass="w-14 h-14"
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
                    <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
                      {activeUnit.name}
                    </h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                        isSelectedProject
                          ? 'bg-[#D4B499]/20 text-[#8A6544] dark:text-[#D4B499] border border-[#D4B499]/35'
                          : 'bg-[#845E7D]/15 text-[#7E5A79] dark:text-[#C8A2C0] border border-[#845E7D]/25'
                      }`}
                    >
                      {isSelectedProject ? 'Project' : 'Studio'}
                    </span>
                    <span className="rounded-full bg-[#5E9E7E]/15 border border-[#7CA982]/30 px-2.5 py-0.5 text-[10px] font-semibold text-[#4E7A56] dark:text-[#7CA982]">
                      Auto-Sync ke 1-Page PDF
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">
                    <span>{activeUnit.niche}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <UserAvatar
                        name={activeUnit.coordinator}
                        size="sm"
                        className="!w-6 !h-6 !text-[9px]"
                      />
                      <span>PIC Koordinator:</span>
                      <strong className="text-zinc-900 dark:text-zinc-100">
                        {activeUnit.coordinator}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mr-1">
                  Market Focus:
                </span>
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

            {/* 2. Key Monthly Snapshot (4 Clean Cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
              <div className="sw-hero-card min-w-0 p-4 space-y-1">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Total Omzet ({activeMonth})
                </span>
                <div className="sw-metric text-xl sm:text-2xl leading-none truncate">
                  {formatUSD(activeUnit.activeMonthUsd)}
                </div>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                  USD Only · W1–W4
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-1">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Kas + Equity
                </span>
                <div className="text-lg sm:text-xl font-bold tabular-nums text-[#4E7A56] dark:text-[#7CA982] truncate">
                  {formatIDR(activeUnit.totalEquity)}
                </div>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums truncate">
                  Kas {formatIDR(activeUnit.kasTabungan)}
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-1">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  CPM Bulan Ini
                </span>
                <div className="text-lg sm:text-xl font-bold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0] truncate">
                  {formatIDR(activeUnit.cpmIdr)}
                </div>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                  Beban FF Bulanan
                </span>
              </div>

              <div className="min-w-0 rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-1">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Jumlah Tim
                </span>
                <div className="text-lg sm:text-xl font-bold tabular-nums text-zinc-900 dark:text-white truncate">
                  {activeUnit.teamCount} Anggota
                </div>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {uniqueTeamNames.slice(0, 3).join(', ')}
                  {uniqueTeamNames.length > 3 ? ` +${uniqueTeamNames.length - 3}` : ''}
                </span>
              </div>
            </div>

            {/* 3. Omzet per Market ($ Only) + Tim Kerja | 4. Synced Monthly Goal, Action Plan & Notes */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left 5 cols: Omzet per Market ($ Only) & Tim Kerja */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                      Omzet per Market ($ Only)
                    </h3>
                    <span className="text-[11px] font-bold tabular-nums text-[#7E5A79] dark:text-[#C8A2C0]">
                      {formatUSD(activeUnit.activeMonthUsd)}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {activeUnit.marketBreakdownUsd.length === 0 ? (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Belum ada data omzet market pada bulan ini.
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
                                ({m.pct.toFixed(1)}%)
                              </span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-white/[0.08]">
                            <div
                              className="h-full rounded-full bg-[#7E5A79] dark:bg-[#C8A2C0]"
                              style={{ width: `${Math.max(5, Math.min(100, m.pct))}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                    Tim Kerja ({activeUnit.teamCount} Anggota)
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {uniqueTeamNames.map((member, idx) => (
                      <span
                        key={member}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                          idx === 0
                            ? 'bg-[#7E5A79] dark:bg-[#8E6889] text-white font-semibold'
                            : 'bg-zinc-100 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.06] dark:text-zinc-200 dark:border-white/10'
                        }`}
                      >
                        {member}
                        {idx === 0 ? ' (PIC)' : ''}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right 7 cols: Monthly Goal, Renstra Action Plan & Strategic Notes (Synced to PDF Slide) */}
              <div className="lg:col-span-7 rounded-2xl border border-zinc-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-[#161419] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Monthly Goal, Renstra Action Plan &amp; Strategic Notes
                    </h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Perubahan di sini otomatis tersinkron ke halaman 1-Page PDF{' '}
                      {activeUnit.name}.
                    </p>
                  </div>
                </div>

                {/* Editable Monthly Goal */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#7E5A79] dark:text-[#C8A2C0]">
                    Target &amp; Fokus Bulan Ini ({activeMonth})
                  </label>
                  <input
                    type="text"
                    value={activeUnit.monthlyGoal}
                    onChange={(e) =>
                      updateStudioRenstraProfile(selectedStudio, (prev) => ({
                        ...prev,
                        monthlyGoal: e.target.value,
                      }))
                    }
                    placeholder="Tulis target utama studio/project bulan ini..."
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-2 text-xs font-medium text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#7E5A79]"
                  />
                </div>

                {/* Editable Action Plan List */}
                <div className="space-y-2">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Renstra Action Plan ({activeUnit.actionPlan.length})
                  </span>
                  <div className="space-y-1.5">
                    {activeUnit.actionPlan.map((step, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/70 dark:border-white/[0.07] bg-zinc-50/90 dark:bg-[#1C1920] px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
                          <span className="font-bold text-[#4E7A56] dark:text-[#7CA982]">
                            ✓
                          </span>
                          <span>{step}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveActionPlanItem(idx)}
                          className="text-zinc-400 hover:text-rose-500 text-xs font-bold px-1"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={handleAddActionPlanItem}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newActionPlanText}
                      onChange={(e) => setNewActionPlanText(e.target.value)}
                      placeholder="+ Tambah langkah Renstra Action Plan..."
                      className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-1.5 text-xs focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-full bg-[#7E5A79] hover:bg-[#6D4C68] dark:bg-[#8E6889] text-white px-3.5 py-1.5 text-xs font-semibold transition-colors"
                    >
                      + Tambah
                    </button>
                  </form>
                </div>

                {/* Editable Strategic Notes Update */}
                <div className="space-y-2 pt-2 border-t border-zinc-200/60 dark:border-white/[0.06]">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Strategic Notes Update ({activeUnit.notes.length})
                  </span>
                  <div className="space-y-1.5">
                    {activeUnit.notes.map((note, idx) => (
                      <div
                        key={idx}
                        className="flex items-start justify-between gap-2 border-l-2 border-[#7E5A79] pl-3 py-1 text-xs text-zinc-700 dark:text-zinc-300"
                      >
                        <span>{note}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveRenstraNote(idx)}
                          className="text-zinc-400 hover:text-rose-500 text-xs font-bold px-1 shrink-0"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={handleAddRenstraNote}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newRenstraNoteText}
                      onChange={(e) => setNewRenstraNoteText(e.target.value)}
                      placeholder="+ Tambah catatan update untuk laporan bulanan..."
                      className="flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#1C1920] px-3 py-1.5 text-xs focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:text-zinc-200 dark:border-white/10 px-3.5 py-1.5 text-xs font-semibold transition-colors"
                    >
                      + Catatan
                    </button>
                  </form>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Top Section: Cover Thesis + Core Strategic Ideas */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel: Studio Thesis */}
          <div className="relative flex min-h-[240px] flex-col justify-between overflow-hidden glass-card p-6 lg:col-span-7">
            {currentStudio.coverImage && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={currentStudio.coverImage}
                alt={`${selectedStudio} strategic cover artwork`}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20 dark:opacity-25"
              />
            )}

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="glass-pill text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                {selectedStudio} · 2026–2027
              </span>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCoverUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/80 dark:bg-zinc-800/80 px-3.5 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-100 transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100"
                >
                  Upload Cover
                </button>
                {currentStudio.coverImage && (
                  <button
                    type="button"
                    onClick={handleResetCover}
                    className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/80 dark:bg-zinc-800/80 px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 transition-colors hover:bg-red-500 hover:text-white"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="relative z-10 mt-8 space-y-2.5">
              <h2 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                Rencana Strategis — {selectedStudio}
              </h2>

              {isEditingThesis ? (
                <div className="space-y-2.5 pt-1">
                  <textarea
                    value={thesisDraft}
                    onChange={(e) => setThesisDraft(e.target.value)}
                    rows={3}
                    className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/90 dark:bg-zinc-900/90 px-3.5 py-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveThesis}
                      className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold"
                    >
                      Save Thesis
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingThesis(false)}
                      className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
                  <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {currentStudio.thesis}
                  </p>
                  <button
                    type="button"
                    onClick={handleStartEditThesis}
                    className="shrink-0 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    Edit Thesis
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Core Strategic Ideas & Notes */}
          <div className="flex flex-col justify-between glass-card p-6 lg:col-span-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-3">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Core Strategic Ideas
                </h3>
                <span className="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                  {currentStudio.ideas.length} notes
                </span>
              </div>

              <ul className="max-h-[155px] divide-y divide-zinc-200/60 dark:divide-white/[0.06] overflow-y-auto pr-1">
                {currentStudio.ideas.length === 0 ? (
                  <li className="py-4 text-xs text-zinc-500 dark:text-zinc-400">
                    Belum ada catatan strategis untuk {selectedStudio}.
                  </li>
                ) : (
                  currentStudio.ideas.map((idea) => (
                    <li
                      key={idea.id}
                      className="group flex items-start justify-between gap-3 py-2.5"
                    >
                      <div className="space-y-1">
                        <p className="text-xs leading-snug text-zinc-800 dark:text-zinc-200">
                          {idea.text}
                        </p>
                        <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                            {idea.author}
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">{idea.createdAt}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteIdea(idea.id)}
                        aria-label="Delete idea"
                        className="rounded-full px-2 py-0.5 text-xs text-zinc-400 transition-colors hover:bg-red-500/15 hover:text-red-600"
                      >
                        &times;
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </div>

            <form
              onSubmit={handleAddIdea}
              className="mt-4 space-y-2 border-t border-zinc-200/60 dark:border-white/[0.06] pt-3"
            >
              <label
                htmlFor="new-strategic-idea"
                className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
              >
                Tambah Catatan Strategis
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="new-strategic-idea"
                  type="text"
                  value={newIdeaText}
                  onChange={(e) => setNewIdeaText(e.target.value)}
                  placeholder={`Catatan untuk ${selectedStudio}...`}
                  className="h-9 flex-1 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-3 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-zinc-900 dark:focus:border-white"
                />
                <input
                  type="text"
                  value={newIdeaAuthor}
                  onChange={(e) => setNewIdeaAuthor(e.target.value)}
                  placeholder="PIC"
                  className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/70 dark:bg-[#161419] px-3 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-zinc-900 dark:focus:border-white sm:w-28"
                />
                <button
                  type="submit"
                  className="h-9 shrink-0 rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 text-xs font-semibold hover:opacity-90 transition-opacity"
                >
                  Submit
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* Horizontal Kanban Board */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Execution Board
            </h2>
            <span className="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
              {currentStudio.columns.length} Pillars
            </span>
          </div>

          <div className="flex items-start gap-4 overflow-x-auto pb-6">
            {currentStudio.columns.map((column, colIndex) => {
              const isDropTarget = dragOverColId === column.id;
              return (
                <div
                  key={column.id}
                  onDragOver={(e) => handleDragOver(e, column.id)}
                  onDrop={(e) => handleDrop(e, column.id)}
                  className={`w-80 shrink-0 glass-card p-4 transition-colors ${
                    isDropTarget ? 'ring-2 ring-zinc-900/30 dark:ring-white/30 bg-white/85 dark:bg-zinc-900/85' : ''
                  }`}
                >
                  {/* Column Header */}
                  <div className="mb-3.5 flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] pb-2.5">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {column.title}
                    </h3>
                    <span className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums">
                      {column.cards.length}
                    </span>
                  </div>

                  {/* Column Cards */}
                  <div className="space-y-3">
                    {column.cards.map((card) => (
                      <div
                        key={card.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, card.id, column.id)}
                        onDragEnd={handleDragEnd}
                        onClick={() =>
                          setActiveCardModal({ colId: column.id, card })
                        }
                        className="group cursor-pointer overflow-hidden rounded-xl border border-white/80 dark:border-white/10 bg-white/75 dark:bg-zinc-800/70 transition-all hover:-translate-y-0.5 hover:bg-white dark:hover:bg-zinc-800 shadow-sm"
                      >
                        <div className="space-y-2.5 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                                LABEL_BADGE_STYLE[card.label]
                              }`}
                            >
                              {card.label}
                            </span>

                            {/* Quick Move Controls */}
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
                                title="Move left"
                                className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/90 dark:bg-zinc-900/90 px-2 py-0.5 text-[11px] text-zinc-800 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white disabled:opacity-30"
                              >
                                &larr;
                              </button>
                              <button
                                type="button"
                                disabled={
                                  colIndex === currentStudio.columns.length - 1
                                }
                                onClick={() =>
                                  handleStepMoveCard(card.id, column.id, 1)
                                }
                                title="Move right"
                                className="rounded-full border border-zinc-200/80 dark:border-white/15 bg-white/90 dark:bg-zinc-900/90 px-2 py-0.5 text-[11px] text-zinc-800 dark:text-zinc-200 hover:bg-[#845E7D] hover:text-white disabled:opacity-30"
                              >
                                &rarr;
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <h4 className="text-sm font-semibold leading-snug text-zinc-900 dark:text-zinc-100">
                              {card.title}
                            </h4>
                            <p className="line-clamp-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                              {card.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between border-t border-zinc-200/60 dark:border-white/[0.06] pt-2">
                            <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {card.dueDate}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                                {card.pic}
                              </span>
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 text-[10px] font-bold">
                                {getInitials(card.pic)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Inline + Add a card */}
                  <div className="mt-3">
                    {addingCardColId === column.id ? (
                      <form
                        onSubmit={(e) => handleAddCard(column.id, e)}
                        className="space-y-2 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 p-3"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={newCardTitle}
                          onChange={(e) => setNewCardTitle(e.target.value)}
                          placeholder="Initiative title..."
                          className="h-8 w-full rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            value={newCardLabel}
                            onChange={(e) =>
                              setNewCardLabel(e.target.value as CardLabel)
                            }
                            className="h-8 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                          >
                            {LABEL_OPTIONS.map((lbl) => (
                              <option key={lbl} value={lbl}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={newCardPic}
                            onChange={(e) => setNewCardPic(e.target.value)}
                            placeholder="PIC"
                            className="h-8 rounded-lg border border-zinc-200/80 dark:border-white/10 bg-white dark:bg-[#161419] px-2 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                          />
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="submit"
                            className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3 py-1 text-[11px] font-semibold"
                          >
                            Add Card
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAddingCardColId(null);
                              setNewCardTitle('');
                            }}
                            className="px-2 py-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAddingCardColId(column.id)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-zinc-300 dark:border-white/15 bg-white/60 dark:bg-[#1C1920] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100 hover:border-transparent"
                      >
                        <span>+</span>
                        <span>Add Card</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Add Another List Column */}
            <div className="w-72 shrink-0">
              {isAddingList ? (
                <form
                  onSubmit={handleAddList}
                  className="space-y-2.5 glass-card p-4"
                >
                  <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    New Column Name
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={newListTitle}
                    onChange={(e) => setNewListTitle(e.target.value)}
                    placeholder="e.g. Q1 Backlog"
                    className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-3 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-3.5 py-1.5 text-xs font-semibold"
                    >
                      Add List
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingList(false);
                        setNewListTitle('');
                      }}
                      className="px-2.5 py-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingList(true)}
                  className="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-zinc-300 dark:border-white/15 bg-white/60 dark:bg-[#1C1920] backdrop-blur-md text-xs font-medium text-zinc-700 dark:text-zinc-300 transition-colors hover:bg-[#845E7D] hover:text-white dark:hover:bg-[#845E7D] dark:hover:text-zinc-100"
                >
                  <span>+</span>
                  <span>Add Pillar</span>
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Card Detail & Edit Modal */}
      {activeCardModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-sm"
          onClick={() => setActiveCardModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/80 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-200/60 dark:border-white/[0.06] px-6 py-4">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    LABEL_BADGE_STYLE[activeCardModal.card.label]
                  }`}
                >
                  {activeCardModal.card.label}
                </span>
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {selectedStudio}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveCardModal(null)}
                className="rounded-full px-2.5 py-1 text-sm text-zinc-500 hover:bg-zinc-900/5 dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveModalCard} className="space-y-4 p-6">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Title
                </label>
                <input
                  type="text"
                  value={activeCardModal.card.title}
                  onChange={(e) =>
                    setActiveCardModal({
                      ...activeCardModal,
                      card: { ...activeCardModal.card, title: e.target.value },
                    })
                  }
                  className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100 outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Operational Specification
                </label>
                <textarea
                  rows={4}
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
                  className="w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Category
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
                    className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  >
                    {LABEL_OPTIONS.map((lbl) => (
                      <option key={lbl} value={lbl}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    PIC Owner
                  </label>
                  <input
                    type="text"
                    value={activeCardModal.card.pic}
                    onChange={(e) =>
                      setActiveCardModal({
                        ...activeCardModal,
                        card: { ...activeCardModal.card, pic: e.target.value },
                      })
                    }
                    className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2.5 text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Target Date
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
                    className="h-9 w-full rounded-xl border border-zinc-200/80 dark:border-white/10 bg-white/80 dark:bg-zinc-800/80 px-2.5 text-xs tabular-nums text-zinc-900 dark:text-zinc-100 outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-zinc-200/60 dark:border-white/[0.06] pt-4">
                <button
                  type="button"
                  onClick={handleDeleteModalCard}
                  className="rounded-full border border-red-500/40 px-3.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 transition-colors hover:bg-red-600 hover:text-white"
                >
                  Delete Card
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveCardModal(null)}
                    className="glass-pill text-xs font-medium text-zinc-600 dark:text-zinc-300"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="rounded-full bg-[#845E7D] text-white hover:bg-[#9B7093] dark:bg-[#845E7D] dark:text-zinc-100 px-4 py-1.5 text-xs font-semibold"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
